import { runBackHandler } from "@/services/backButton"
import { useAppStore } from "@/stores/app"
import { useTextChatStore } from "@/stores/textChat"
import { debugLog } from "@/utils/debug"

/** What a back press did; "none" means there was nothing left to close. */
export type BackStep = "overlay" | "sidebars" | "room" | "none"

/**
 * The in-app steps of the system back button/gesture, shared by the Android
 * app (useNativeShell) and the installed web app (useWebShell): close an
 * overlay (lightbox), then the drawers, then leave the room view. On "none"
 * the caller decides (minimize the Android app, let the PWA go back).
 */
export function useAppBack(): () => BackStep {
  const appStore = useAppStore()
  const textChatStore = useTextChatStore()

  return function back(): BackStep {
    // Kept in the debug log buffer: which step a back press took (old
    // Android versions sent back through the focused WebView too).
    const state = {
      view: appStore.mobileView,
      panel: textChatStore.composerPanel,
      focus: document.activeElement?.tagName ?? null,
    }
    if (runBackHandler()) {
      debugLog("[Back] overlay handler", state)
      return "overlay"
    }
    if (appStore.mobileUserSidebarOpen || appStore.mobileSidebarOpen) {
      debugLog("[Back] close sidebars", state)
      appStore.closeAllMobileSidebars()
      return "sidebars"
    }
    if (appStore.mobileView === "room") {
      debugLog("[Back] leave room view", state)
      // Same as the header back arrow (TextChannelView backToList): an open
      // text channel must be closed too, or it stays active in the sidebar
      // and tapping it again is ignored.
      textChatStore.closeChannel()
      appStore.showRoomsView()
      return "room"
    }
    debugLog("[Back] nothing to close", state)
    return "none"
  }
}
