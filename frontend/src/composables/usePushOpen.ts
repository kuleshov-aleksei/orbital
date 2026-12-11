import { useAppStore } from "@/stores/app"
import { useTextChatStore } from "@/stores/textChat"
import { useUserStore } from "@/stores/user"

/**
 * Opens the text channel of a tapped push notification (Android app and Web
 * Push). A tap that launched the app can arrive before the session is
 * restored (async, router guard): it is kept until flushPending() runs on
 * sign-in.
 */
export function usePushOpen() {
  const appStore = useAppStore()
  const textChatStore = useTextChatStore()
  const userStore = useUserStore()
  let pending: { roomId: string; messageId: string | null } | null = null

  function open(roomId: string, messageId: string | null) {
    appStore.closeAllMobileSidebars()
    appStore.showRoomView()
    if (messageId) void textChatStore.openChannelAt(roomId, messageId)
    else void textChatStore.openChannel(roomId)
  }

  /** Opens the channel now, or once signed in. */
  function request(roomId: string, messageId: string | null) {
    if (userStore.isAuthenticated) open(roomId, messageId)
    else pending = { roomId, messageId }
  }

  /** Call when the user is signed in: opens a tap that arrived earlier. */
  function flushPending() {
    if (!pending) return
    const { roomId, messageId } = pending
    pending = null
    open(roomId, messageId)
  }

  return { request, flushPending }
}
