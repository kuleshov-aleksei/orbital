<template>
  <div id="app" class="orb-app h-full bg-theme-bg-primary text-theme-text-primary">
    <router-view />
    <CustomEmojiUploadModal
      v-if="customEmojisStore.isUploadOpen"
      @close="customEmojisStore.isUploadOpen = false" />
    <MuteChannelModal
      v-if="textNotifyStore.muteModalRoomId"
      :room-id="textNotifyStore.muteModalRoomId"
      @close="textNotifyStore.closeMuteModal()" />
    <!-- Move/cancel a /remindme: from its card, the action sheet or /reminders. -->
    <EditReminderModal
      v-if="textChatStore.reminderEditor"
      :key="textChatStore.reminderEditor.messageId"
      :target="textChatStore.reminderEditor"
      :confirm-cancel="textChatStore.reminderEditor.confirmCancel" />
    <!-- A form a bot opened in answer to a command or a button (stores/botInteractions.ts). -->
    <BotModal
      v-if="botInteractionsStore.modal"
      :key="botInteractionsStore.modal.interaction_id"
      :modal="botInteractionsStore.modal" />
    <!-- "Leaving Orbital" confirmation for user-posted links (stores/externalLink.ts). -->
    <ExternalLinkModal v-if="externalLinkStore.pending" />
    <!-- Profile card for any avatar or name (stores/userProfile.ts). -->
    <UserProfilePopover
      :user-id="userProfileStore.userId"
      :anchor="userProfileStore.anchor"
      @close="userProfileStore.close()" />
    <!-- Christmas 2026 seasonal update: advent calendar + tree modals. -->
    <NY2026Root />
    <!-- Orbital Wrapped: year-end stats, desktop only (stores/wrapped.ts). -->
    <WrappedRoot />
    <DesktopUpdate v-if="isElectron()" />
    <!-- Android app updates (stores/appUpdate.ts); the prompt waits until no call is active. -->
    <AppOutdatedScreen v-if="appUpdateStore.required" />
    <AppUpdatePrompt v-else-if="appUpdateStore.updateAvailable && !roomStore.isInRoom" />
    <!-- Browser / installed web app: the service worker has a newer build (services/pwa.ts). -->
    <WebUpdateToast
      v-if="pwaUpdateAvailable && !webUpdateDismissed && !roomStore.isInRoom"
      v-model:dismissed="webUpdateDismissed" />
    <!-- Mobile browser tab: suggest installing the web app (services/pwa.ts). -->
    <InstallAppBanner
      v-else-if="suggestInstall && !installDismissed && !roomStore.isInRoom && !onStaticPage"
      v-model:dismissed="installDismissed" />
    <!-- A theme with custom CSS undoes itself unless kept (stores/theme.ts). -->
    <ThemeKeepDialog v-if="themeStore.pendingKeep" />
    <!-- Desktop theme editor, floating over the app so the preview shows (stores/themeEditor.ts). -->
    <FloatingThemeEditor v-if="themeEditorStore.draftId && userStore.isAuthenticated" />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue"
import { useRoute, useRouter } from "vue-router"
import {
  useAppStore,
  useAppUpdateStore,
  useCustomEmojisStore,
  useExternalLinkStore,
  useOtaStore,
  useRoomStore,
  useTextChatStore,
  useTextNotifyStore,
  useThemeEditorStore,
  useThemeStore,
  useUserStore,
  useUserProfileStore,
} from "@/stores"
import CustomEmojiUploadModal from "@/components/emoji/CustomEmojiUploadModal.vue"
import MuteChannelModal from "@/components/textchat/MuteChannelModal.vue"
import EditReminderModal from "@/components/textchat/commands/EditReminderModal.vue"
import BotModal from "@/components/textchat/components/BotModal.vue"
import { useBotInteractionsStore } from "@/stores/botInteractions"
import ExternalLinkModal from "@/components/common/ExternalLinkModal.vue"
import UserProfilePopover from "@/components/UserProfilePopover.vue"
import NY2026Root from "@/components/ny2026/NY2026Root.vue"
import WrappedRoot from "@/components/wrapped/WrappedRoot.vue"
import AppOutdatedScreen from "@/components/appupdate/AppOutdatedScreen.vue"
import DesktopUpdate from "@/components/appupdate/DesktopUpdate.vue"
import AppUpdatePrompt from "@/components/appupdate/AppUpdatePrompt.vue"
import ThemeKeepDialog from "@/components/themes/ThemeKeepDialog.vue"
import FloatingThemeEditor from "@/components/themes/FloatingThemeEditor.vue"
import WebUpdateToast from "@/components/appupdate/WebUpdateToast.vue"
import InstallAppBanner from "@/components/appupdate/InstallAppBanner.vue"
import { updateAvailable as pwaUpdateAvailable, shouldSuggestInstall } from "@/services/pwa"
import { setOnClientOutdated } from "@/services/appVersion"
import { isCapacitor } from "@/services/platform"
import { setupMediaCacheLogRelay } from "@/services/attachments/mediaCache"
import { listenForMessageJumps } from "@/services/attachments/jumps"
import { useKeyboardShortcuts } from "@/composables/useKeyboardShortcuts"
import { useCallNotificationControls, useThumbarButtons, useWebSocketHandlers } from "@/composables"
import { useNativeShell } from "@/composables/useNativeShell"
import { useWebShell } from "@/composables/useWebShell"
import { wsService } from "@/services/websocket"
import { isElectron, onDeepLink, onOAuthToken, setupMainProcessLogRelay } from "@/services/electron"
import {
  setAuthToken,
  apiService,
  getAuthToken,
  isTokenExpired,
  tokenNeedsRefresh,
  tokenHasSession,
  setOnSessionExpired,
} from "@/services/api"

const router = useRouter()
const appStore = useAppStore()
const roomStore = useRoomStore()
const themeStore = useThemeStore()
const themeEditorStore = useThemeEditorStore()
const userStore = useUserStore()
const textNotifyStore = useTextNotifyStore()
const customEmojisStore = useCustomEmojisStore()
const textChatStore = useTextChatStore()
const botInteractionsStore = useBotInteractionsStore()
const appUpdateStore = useAppUpdateStore()
const otaStore = useOtaStore()
const userProfileStore = useUserProfileStore()
const externalLinkStore = useExternalLinkStore()

// Signing out closes the floating theme editor (unsaved edits go with it).
watch(
  () => userStore.isAuthenticated,
  (signedIn) => {
    if (!signedIn) themeEditorStore.close()
  },
)

// The profile card points at an avatar in the view being left.
watch(
  () => [textChatStore.activeChannelId, roomStore.activeRoomId, router.currentRoute.value.path],
  () => userProfileStore.close(),
)

useKeyboardShortcuts()
useThumbarButtons()
useCallNotificationControls()
useWebSocketHandlers()

const SESSION_REFRESH_INTERVAL_MS = 6 * 60 * 60 * 1000
let sessionRefreshInterval: ReturnType<typeof setInterval> | null = null

// Keep an active session alive: slide the JWT forward while it is still valid,
// or drop to the auth view once it has truly expired.
const refreshSessionIfNeeded = async () => {
  if (!getAuthToken()) return
  if (isTokenExpired()) {
    userStore.handleSessionExpired()
    return
  }
  // A token from before per-device sessions is moved onto one, so this device
  // shows up in Settings → Security and can be signed out on its own.
  if (tokenNeedsRefresh() || !tokenHasSession()) {
    try {
      await apiService.refreshToken()
      console.log("[Auth] Session token refreshed")
    } catch (error) {
      console.warn("[Auth] Session refresh failed:", error)
    }
  }
}

const handleVisibilityChange = () => {
  if (document.visibilityState === "visible") void refreshSessionIfNeeded()
}
const handleWindowFocus = () => void refreshSessionIfNeeded()
const handleOnline = () => void refreshSessionIfNeeded()

// Android app: the WebView may sit in the background for hours; on resume,
// re-validate the session and bring dropped sockets back.
useNativeShell({
  onResume: () => {
    void refreshSessionIfNeeded()
    wsService.recoverConnections()
    void appUpdateStore.check()
  },
})

// Browser / installed web app: Web Push taps, app badge.
useWebShell()
const webUpdateDismissed = ref(false)
const suggestInstall = shouldSuggestInstall()
const installDismissed = ref(false)
const route = useRoute()
// The download page has its own install card; legal pages are read, not used.
const onStaticPage = computed(() => route.path === "/download" || route.path.startsWith("/legal"))

// Android: look for a new APK while the app stays in the foreground for long.
const APP_UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000
let appUpdateInterval: ReturnType<typeof setInterval> | null = null

const checkMobile = () => {
  appStore.checkMobile()
}

const handleBeforeUnload = (e: BeforeUnloadEvent) => {
  if (isElectron()) return

  if (roomStore.isInRoom) {
    e.preventDefault()
    e.returnValue = ""
    return
  }
}

const cleanupOnUnload = () => {
  const roomId = roomStore.activeRoomId
  const userId = userStore.userId

  if (!roomId || !userId) return

  const token = getAuthToken()
  if (token) {
    const data = JSON.stringify({ user_id: userId })
    navigator.sendBeacon(`/api/rooms/${roomId}/leave`, data)
  }

  const ws = window.location.protocol === "https:" ? "wss:" : "ws:"
  const wsUrl = `${ws}//${window.location.host}/ws/${roomId}`
  const wsLeave = new WebSocket(wsUrl)
  wsLeave.onopen = () => {
    const msg = JSON.stringify({ type: "leave_room", data: { user_id: userId } })
    wsLeave.send(msg)
    wsLeave.close()
  }
}

watch(
  () => appStore.isMobile,
  (isMobile) => {
    if (isMobile && roomStore.activeRoomId && appStore.mobileView === "rooms") {
      appStore.showRoomView()
    }
  },
)

let stopMessageJumps: (() => void) | null = null

onMounted(() => {
  // Confirms to the shell that this (possibly over-the-air) bundle booted.
  void otaStore.start()
  checkMobile()
  // "Jump to message" from the storage page (/files) in another tab.
  stopMessageJumps = listenForMessageJumps(
    (roomId, messageId) => {
      if (router.currentRoute.value.query.open_message) void router.replace({ query: {} })
      void textChatStore.openChannelAt(roomId, messageId)
    },
    () => userStore.isAuthenticated && router.currentRoute.value.path === "/",
  )
  window.addEventListener("resize", checkMobile)
  window.addEventListener("beforeunload", handleBeforeUnload)
  window.addEventListener("unload", cleanupOnUnload)
  roomStore.loadUserVolumes()

  // Route 401-driven session loss through the user store so the AuthView
  // reappears with an explanation.
  setOnSessionExpired(() => userStore.handleSessionExpired())

  // The backend refused this app build (426 / WS 4426): block the app.
  setOnClientOutdated((minVersion) => appUpdateStore.markRefused(minVersion))
  if (isCapacitor()) {
    void appUpdateStore.check()
    appUpdateInterval = setInterval(() => void appUpdateStore.check(), APP_UPDATE_CHECK_INTERVAL_MS)
  }

  // Proactive session lifecycle: refresh before expiry, or surface the auth
  // view when the token already lapsed (long sleep / idle / backgrounded tab).
  void refreshSessionIfNeeded()
  document.addEventListener("visibilitychange", handleVisibilityChange)
  window.addEventListener("focus", handleWindowFocus)
  window.addEventListener("online", handleOnline)
  sessionRefreshInterval = setInterval(
    () => void refreshSessionIfNeeded(),
    SESSION_REFRESH_INTERVAL_MS,
  )

  if (isCapacitor()) setupMediaCacheLogRelay()

  if (isElectron()) {
    setupMainProcessLogRelay()

    onDeepLink((url: string) => {
      console.log("[App] Deep link received:", url.substring(0, 30) + "...")
      if (url.startsWith("orbital://auth/callback")) {
        router.push(url.replace("orbital://", "/"))
      }
    })

    onOAuthToken(async (data: { token: string; expires: string }) => {
      console.log("[App] OAuth token received:", data.token.substring(0, 20) + "...")
      try {
        setAuthToken(data.token)
        const user = await apiService.getCurrentUser()
        userStore.handleOAuthCallback(
          data.token,
          {
            id: user.id,
            nickname: user.nickname,
            authProvider: user.auth_provider,
            isGuest: user.is_guest,
            role: user.role,
            email: user.email,
            avatarUrl: user.avatar_url,
          },
          data.expires,
        )
        console.log("[App] OAuth login successful!")
      } catch (error) {
        console.error("[App] OAuth login failed:", error)
      }
    })
  }
})

onUnmounted(() => {
  stopMessageJumps?.()
  setOnClientOutdated(null)
  otaStore.stop()
  if (appUpdateInterval) clearInterval(appUpdateInterval)
  window.removeEventListener("resize", checkMobile)
  window.removeEventListener("beforeunload", handleBeforeUnload)
  window.removeEventListener("unload", cleanupOnUnload)
  document.removeEventListener("visibilitychange", handleVisibilityChange)
  window.removeEventListener("focus", handleWindowFocus)
  window.removeEventListener("online", handleOnline)
  if (sessionRefreshInterval) {
    clearInterval(sessionRefreshInterval)
    sessionRefreshInterval = null
  }
  setOnSessionExpired(null)
})
</script>
