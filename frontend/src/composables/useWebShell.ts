import { computed, onBeforeUnmount, watch } from "vue"
import { useRouter } from "vue-router"
import { usePushOpen } from "@/composables/usePushOpen"
import { useWebBack } from "@/composables/useWebBack"
import { isNative } from "@/services/platform"
import { closeNotifications, setAppBadge, webPushSupported } from "@/services/pwa"
import { syncWebPush } from "@/services/webPush"
import { useConfigStore } from "@/stores/config"
import { useTextChatStore } from "@/stores/textChat"
import { useUserStore } from "@/stores/user"

/**
 * Browser / installed web app (PWA) integration, the counterpart of
 * useNativeShell: opens the channel of a tapped Web Push notification,
 * re-registers the push subscription on sign-in, keeps the app icon badge
 * in step with unread channels and clears a channel's notifications once it
 * is read, and turns the back gesture into in-app steps (useWebBack). Call
 * once from App.vue; a no-op in Electron and the Android app.
 */
export function useWebShell() {
  if (isNative()) return

  useWebBack()

  const router = useRouter()
  const configStore = useConfigStore()
  const textChatStore = useTextChatStore()
  const userStore = useUserStore()
  const pushOpen = usePushOpen()

  // A tap with the app closed opens /?open_room=…&open_message=… (sw.js).
  const params = new URLSearchParams(window.location.search)
  const launchRoom = params.get("open_room")
  if (launchRoom) pushOpen.request(launchRoom, params.get("open_message"))
  if (launchRoom || params.has("source")) {
    void router.isReady().then(() => {
      const query = { ...router.currentRoute.value.query }
      delete query.open_room
      delete query.open_message
      delete query.source
      void router.replace({ query })
    })
  }

  // A tap with the app open: the worker focuses this window and posts here.
  const onWorkerMessage = (event: MessageEvent) => {
    const data = event.data as {
      type?: string
      room_id?: string | null
      message_id?: string | null
    }
    if (data?.type === "push-open" && data.room_id) {
      pushOpen.request(data.room_id, data.message_id ?? null)
    }
  }
  if (webPushSupported()) navigator.serviceWorker.addEventListener("message", onWorkerMessage)

  const stopSignInWatch = watch(
    [() => userStore.isAuthenticated, () => configStore.webPushKey],
    ([signedIn, key]) => {
      if (!signedIn) return
      pushOpen.flushPending()
      if (key) void syncWebPush(key)
    },
    { immediate: true },
  )

  // App icon badge: unread channels (muted ones don't count).
  const unreadChannels = computed(() =>
    userStore.isAuthenticated
      ? Object.keys(textChatStore.readState).filter((id) => textChatStore.isUnread(id)).length
      : 0,
  )
  const stopBadgeWatch = watch(unreadChannels, (count) => setAppBadge(count), { immediate: true })

  // Reading a channel here clears its notifications (the backend sends
  // browsers no "read" push; see textchat_push.go).
  const clearActiveChannel = () => {
    const roomId = textChatStore.activeChannelId
    if (roomId && document.visibilityState === "visible") {
      void closeNotifications([roomId, `mention:${roomId}`])
    }
  }
  const stopReadWatch = watch(() => textChatStore.activeChannelId, clearActiveChannel)
  // Notifications that arrived while the app was in the background.
  document.addEventListener("visibilitychange", clearActiveChannel)

  onBeforeUnmount(() => {
    stopSignInWatch()
    stopBadgeWatch()
    stopReadWatch()
    document.removeEventListener("visibilitychange", clearActiveChannel)
    if (webPushSupported()) {
      navigator.serviceWorker.removeEventListener("message", onWorkerMessage)
    }
  })
}
