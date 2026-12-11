import { onBeforeUnmount, watch } from "vue"
import type { PluginListenerHandle } from "@capacitor/core"
import { useAppBack } from "@/composables/useAppBack"
import { usePushOpen } from "@/composables/usePushOpen"
import { isCapacitor } from "@/services/platform"
import { registerPush, setupPush } from "@/services/push"
import { useUserStore } from "@/stores/user"
import { debugWarn } from "@/utils/debug"

/**
 * Android shell integration: system bar styling, hardware back button, app
 * resume, the OAuth deep link and mention push notifications. Call once from App.vue; a no-op outside the
 * Android app.
 */
export function useNativeShell(options: { onResume?: () => void } = {}) {
  if (!isCapacitor()) return

  const userStore = useUserStore()
  const back = useAppBack()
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
      // Back: close overlays (lightbox), then drawers, then leave the room
      // view, then send the app to the background. Never exit: that would
      // drop an active call.
      App.addListener("backButton", () => {
        if (back() === "none") void App.minimizeApp()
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
  const pushOpen = usePushOpen()
  const pushReady = setupPush(pushOpen.request)
  const stopPushWatch = watch(
    () => userStore.isAuthenticated,
    (signedIn) => {
      if (!signedIn) return
      void pushReady.then(registerPush)
      pushOpen.flushPending()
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
