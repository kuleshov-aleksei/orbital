import { onBeforeUnmount, watch } from "vue"
import type { PluginListenerHandle } from "@capacitor/core"
import { runBackHandler } from "@/services/backButton"
import { isCapacitor } from "@/services/platform"
import { registerPush, setupPush } from "@/services/push"
import { useAppStore } from "@/stores/app"
import { useTextChatStore } from "@/stores/textChat"
import { useUserStore } from "@/stores/user"
import { debugLog, debugWarn } from "@/utils/debug"

/**
 * Android shell integration: system bar styling, hardware back button, app
 * resume, the OAuth deep link and mention push notifications. Call once from App.vue; a no-op outside the
 * Android app.
 */
export function useNativeShell(options: { onResume?: () => void } = {}) {
  if (!isCapacitor()) return

  const appStore = useAppStore()
  const textChatStore = useTextChatStore()
  const userStore = useUserStore()
  const handles: PluginListenerHandle[] = []
  let disposed = false
  let stopAppOAuth: (() => void) | null = null

  async function setup() {
    // System bars (edge-to-edge, dark icons) are configured in capacitor.config.ts.
    const [{ App }, { SplashScreen }] = await Promise.all([
      import("@capacitor/app"),
      import("@capacitor/splash-screen"),
    ])
    void SplashScreen.hide()

    const listeners = await Promise.all([
      // Back: close overlays (lightbox), then drawers, then leave the room view,
      // then send the app to the background. Never exit: that would drop an
      // active call.
      App.addListener("backButton", () => {
        // Kept in the debug log buffer: which step a back press took (old
        // Android versions sent back through the focused WebView too).
        const state = {
          view: appStore.mobileView,
          panel: textChatStore.composerPanel,
          focus: document.activeElement?.tagName ?? null,
        }
        if (runBackHandler()) {
          debugLog("[NativeShell] back: overlay handler", state)
          return
        }
        if (appStore.mobileUserSidebarOpen || appStore.mobileSidebarOpen) {
          debugLog("[NativeShell] back: close sidebars", state)
          appStore.closeAllMobileSidebars()
        } else if (appStore.mobileView === "room") {
          debugLog("[NativeShell] back: leave room view", state)
          // Same as the header back arrow (TextChannelView backToList): an open
          // text channel must be closed too, or it stays active in the sidebar
          // and tapping it again is ignored.
          textChatStore.closeChannel()
          appStore.showRoomsView()
        } else {
          debugLog("[NativeShell] back: minimize", state)
          void App.minimizeApp()
        }
      }),
      App.addListener("resume", () => options.onResume?.()),
    ])

    if (disposed) {
      listeners.forEach((h) => void h.remove())
    } else {
      handles.push(...listeners)
    }

    // OAuth sign-in comes back through a deep link (services/oauthApp.ts).
    const { setupAppOAuth } = await import("@/services/oauthApp")
    const stopOAuth = await setupAppOAuth()
    if (disposed) stopOAuth()
    else stopAppOAuth = stopOAuth
  }

  void setup().catch((err) => debugWarn("[NativeShell] setup failed", err))

  // Push: listeners first (a tap may have launched the app), then register
  // the device whenever a user is signed in. Logout unregisters (stores/user.ts).
  // A tap that launched or recreated the activity can arrive before the
  // session is restored from storage (async, router guard): keep it until then.
  let pendingOpen: { roomId: string; messageId: string | null } | null = null
  function openFromPush(roomId: string, messageId: string | null) {
    appStore.closeAllMobileSidebars()
    appStore.showRoomView()
    if (messageId) void textChatStore.openChannelAt(roomId, messageId)
    else void textChatStore.openChannel(roomId)
  }
  const pushReady = setupPush((roomId, messageId) => {
    if (userStore.isAuthenticated) openFromPush(roomId, messageId)
    else pendingOpen = { roomId, messageId }
  })
  const stopPushWatch = watch(
    () => userStore.isAuthenticated,
    (signedIn) => {
      if (!signedIn) return
      void pushReady.then(registerPush)
      if (pendingOpen) {
        const { roomId, messageId } = pendingOpen
        pendingOpen = null
        openFromPush(roomId, messageId)
      }
    },
    { immediate: true },
  )

  onBeforeUnmount(() => {
    disposed = true
    stopPushWatch()
    handles.forEach((h) => void h.remove())
    stopAppOAuth?.()
  })
}
