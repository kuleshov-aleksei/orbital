<template>
  <div
    class="orb-layout app-layout h-full bg-theme-bg-primary text-theme-text-primary flex flex-col lg:flex-row overflow-hidden">
    <!-- Auth View - Blocks entire app until user completes auth -->
    <AuthView v-if="!userStore.hasCompletedAuth" />

    <!-- Main App Content - Only visible after auth -->
    <template v-else>
      <!-- relative: a back swipe lays the open chat over the mobile room list -->
      <div class="relative flex flex-1 overflow-hidden">
        <!-- Desktop Sidebar -->
        <DesktopSidebar
          :active-room-id="roomStore.activeRoomId"
          @room-selected="roomManager.handleRoomSelected"
          @create-room="modalManager.openCreateRoomModal()"
          @create-room-in-category="handleCreateRoomInCategory"
          @rename-category="handleRenameCategory"
          @delete-category="handleDeleteCategory"
          @move-room="handleMoveRoom"
          @edit-room="handleEditRoom"
          @delete-room="handleDeleteRoom"
          @start-screen-share="showScreenShareQualityModal = true"
          @auth-required="handleAuthRequired"
          @leave-room="roomManager.handleLeaveRoom" />

        <!-- Mobile Room List View -->
        <MobileRoomView
          :active-room-id="roomStore.activeRoomId"
          @room-selected-mobile="roomManager.handleRoomSelectedMobile"
          @create-room="modalManager.openCreateRoomModal()"
          @create-room-in-category="handleCreateRoomInCategory"
          @rename-category="handleRenameCategory"
          @delete-category="handleDeleteCategory"
          @move-room="handleMoveRoom"
          @edit-room="handleEditRoom"
          @delete-room="handleDeleteRoom" />

        <!-- Main Content Area -->
        <MainContent
          ref="mainContentRef"
          @room-selected="roomManager.handleRoomSelected"
          @create-room="modalManager.openCreateRoomModal()"
          @leave-room="roomManager.handleLeaveRoom"
          @ping-update="(p) => callControls.handlePingUpdate(p.ping, p.quality)"
          @request-screen-share="showScreenShareQualityModal = true" />

        <!-- User Sidebar (Desktop + Mobile) -->
        <UserSidebarWrapper />
      </div>

      <!-- Overlays (Error, Loading, Mobile) -->
      <AppOverlays />

      <!-- Modal Manager -->
      <ModalManager />

      <!-- Screen Share Quality Modal (combines quality + source selection for Electron) -->
      <ScreenShareQualityModal
        :is-open="showScreenShareQualityModal"
        @select-quality="handleScreenShareQualitySelected"
        @select-electron-source="handleElectronSourceSelected"
        @cancel="showScreenShareQualityModal = false" />

      <!-- Update Notification -->
      <UpdateNotification :visible="showUpdateNotification" @reload="handleReload" />

      <!-- Unverified email of a password account -->
      <EmailVerifyBanner />

      <!-- Terms/Privacy acceptance for accounts that haven't accepted yet -->
      <TermsAcceptanceGate v-if="userStore.needsTermsAcceptance" />
    </template>
  </div>
</template>

<script setup lang="ts">
import { onMounted, onUnmounted, ref, useTemplateRef, watch } from "vue"
import {
  DesktopSidebar,
  MobileRoomView,
  MainContent,
  UserSidebarWrapper,
  AppOverlays,
} from "@/components/layout"
import ModalManager from "@/components/ModalManager.vue"
import ScreenShareQualityModal from "@/components/ScreenShareQualityModal.vue"
import UpdateNotification from "@/components/UpdateNotification.vue"
import AuthView from "@/views/AuthView.vue"
import TermsAcceptanceGate from "@/components/legal/TermsAcceptanceGate.vue"
import EmailVerifyBanner from "@/components/auth/EmailVerifyBanner.vue"
import type { VenmicSource, WinAudioTarget } from "@/types"
import {
  useRoomStore,
  useUserStore,
  useAppStore,
  usePermissionsStore,
  useCustomEmojisStore,
  useTextChatStore,
  useDirectMessagesStore,
  useConfigStore,
} from "@/stores"
import {
  useUserSession,
  useRoomManager,
  useCategoryManager,
  useCallControls,
  useModalManager,
} from "@/composables"
import { useOfflinePersistence } from "@/composables/useOfflinePersistence"
import { createVersionChecker } from "@/services/version"
import { useThemeEditorStore } from "@/stores/themeEditor"
import { isNative } from "@/services/platform"
import { useRoute, useRouter } from "vue-router"
import { useModalStore } from "@/stores/modal"
import { useBotCommandsStore } from "@/stores/botCommands"
import { useBotInteractionsStore } from "@/stores/botInteractions"

// Initialize composables (auto-initialize on mount)
useUserSession()

// Get stores and managers
const userStore = useUserStore()
const permissionsStore = usePermissionsStore()
const customEmojisStore = useCustomEmojisStore()
const textChatStore = useTextChatStore()
const dmStore = useDirectMessagesStore()
const configStore = useConfigStore()
const themeEditorStore = useThemeEditorStore()
const roomStore = useRoomStore()
const appStore = useAppStore()
const roomManager = useRoomManager()
const offline = useOfflinePersistence()
const categoryManager = useCategoryManager()
const callControls = useCallControls()
const modalManager = useModalManager()

// Version checker state
const showUpdateNotification = ref(false)
let versionChecker: ReturnType<typeof createVersionChecker> | null = null

// Handle update availability
const handleUpdateAvailable = (isInCall: boolean) => {
  if (isInCall || themeEditorStore.hasUnsavedChanges) {
    // Show the banner instead: a reload would end the call or drop unsaved theme edits
    showUpdateNotification.value = true
  } else {
    // Auto-reload when not in call
    console.log("[Update] Auto-reloading to apply update...")
    window.location.reload()
  }
}

// Handle reload button click
const handleReload = () => {
  window.location.reload()
}

// Template refs
const mainContentRef = useTemplateRef<InstanceType<typeof MainContent>>("mainContentRef")

// Modal state
const showScreenShareQualityModal = ref(false)

// Event handlers for sidebar actions
const handleCreateRoomInCategory = (payload: { categoryId: string; categoryName: string }) => {
  modalManager.openCreateRoomModal(payload.categoryName)
}

const handleRenameCategory = (payload: { categoryId: string; categoryName: string }) => {
  modalManager.openRenameCategoryModal(payload.categoryId, payload.categoryName)
}

const handleDeleteCategory = (payload: { categoryId: string; categoryName: string }) => {
  const roomCount = categoryManager.countRoomsInCategory(payload.categoryId)
  modalManager.openDeleteCategoryModal(payload.categoryId, payload.categoryName, roomCount)
}

const handleMoveRoom = async (payload: { roomId: string; targetCategoryId: string }) => {
  await roomManager.moveRoomToCategory(payload.roomId, payload.targetCategoryId)
}

const handleEditRoom = (payload: {
  roomId: string
  roomName: string
  maxUsers: number
  type: string
  world: string
}) => {
  modalManager.openEditRoomModal(
    payload.roomId,
    payload.roomName,
    payload.maxUsers,
    payload.type,
    payload.world,
  )
}

const handleDeleteRoom = (payload: { roomId: string; roomName: string; userCount: number }) => {
  modalManager.openDeleteRoomModal(payload.roomId, payload.roomName, payload.userCount)
}

const handleAuthRequired = () => {
  appStore.showRoomsView()
}

const handleScreenShareQualitySelected = async (quality: string) => {
  showScreenShareQualityModal.value = false

  const voiceCallView = mainContentRef.value?.voiceCallViewRef as
    | {
        startScreenShare?: (quality: string) => Promise<void>
      }
    | undefined
  if (voiceCallView?.startScreenShare) {
    await voiceCallView.startScreenShare(quality)
  }
}

const handleElectronSourceSelected = async (
  quality: string,
  sourceId: string,
  audio: boolean,
  audioSources?: VenmicSource[],
  winAudioTarget?: WinAudioTarget,
) => {
  showScreenShareQualityModal.value = false

  const voiceCallView = mainContentRef.value?.voiceCallViewRef as
    | {
        startElectronScreenShare?: (
          quality: string,
          audio: boolean,
          sourceId: string,
          audioSources?: VenmicSource[],
          winAudioTarget?: WinAudioTarget,
        ) => Promise<void>
      }
    | undefined
  if (voiceCallView?.startElectronScreenShare) {
    await voiceCallView.startElectronScreenShare(
      quality,
      audio,
      sourceId,
      audioSources,
      winAudioTarget,
    )
  }
}

// /themes/<id> links land here with ?theme=: show the gallery.
const route = useRoute()
const router = useRouter()
watch(
  () => [route.query.theme, userStore.hasCompletedAuth] as const,
  ([theme, authed]) => {
    if (typeof theme !== "string" || !authed) return
    useModalStore().openUserSettingsModal("appearance", "gallery")
    void router.replace({ query: { ...route.query, theme: undefined } })
  },
  { immediate: true },
)

// Initialize data on mount (only if authenticated)
onMounted(async () => {
  if (userStore.hasCompletedAuth) {
    // Last known rooms/users first: the server may be slow or unreachable.
    await offline.hydrate()
    // Custom emojis can appear anywhere (statuses): load the first page (and
    // the library size) up front; the rest is looked up on demand.
    void customEmojisStore.ensureLoaded()
    await permissionsStore.refresh()
    await roomManager.loadRooms()
    await categoryManager.loadCategories()
  }
  loadTextUnread()

  // Web-only "new version deployed, reload" check. Packaged apps ship their own
  // bundle (a reload can't update it): Electron has its auto-updater, Android the APK updater.
  if (!isNative()) {
    versionChecker = createVersionChecker(handleUpdateAvailable, () => roomStore.isInRoom)
    versionChecker.start()
  }
})

// Unread badges for text channels (only when the server has them enabled).
function loadTextUnread() {
  if (userStore.hasCompletedAuth && configStore.textChannelsEnabled) {
    void textChatStore.loadUnread()
    void dmStore.load()
  }
}
// The config may finish loading after auth.
watch(() => configStore.textChannelsEnabled, loadTextUnread)

// Cleanup on unmount
onUnmounted(() => {
  versionChecker?.stop()
})

// Watch for auth completion and load rooms when user completes auth (e.g., guest login)
watch(
  () => userStore.hasCompletedAuth,
  async (hasCompleted) => {
    if (hasCompleted) {
      await offline.hydrate()
      void customEmojisStore.ensureLoaded()
      await permissionsStore.refresh()
      await roomManager.loadRooms()
      await categoryManager.loadCategories()
      loadTextUnread()
    } else {
      permissionsStore.reset()
      customEmojisStore.reset()
      textChatStore.reset()
      useBotCommandsStore().reset()
      useBotInteractionsStore().reset()
    }
  },
)
</script>

<style scoped>
/* The theme's body font (style.css defaults it to the system stack). */
.app-layout {
  font-family: var(--orb-font-sans);
}
</style>
