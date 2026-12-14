<template>
  <!-- Interactive while voice is down (controls, Leave, chat); only the media
       area below is inert until LiveKit connects. -->
  <div class="voice-call-view flex flex-1 min-h-0 relative" data-testid="voice-call-view">
    <!-- Audio Manager - Handles all audio playback centrally -->
    <AudioManager
      :volumes="props.remoteStreamVolumes"
      :is-deafened="isDeafened"
      :muted-users="mutedUsers" />

    <!-- Main Content Area (shrinks when chat sidebar opens on desktop) -->
    <div class="flex-1 flex flex-col min-h-0 relative">
      <!-- Room Header -->
      <RoomHeader
        v-model:screen-share-layout="screenShareLayout"
        :room-name="currentRoom?.name || 'Voice Room'"
        :screen-share-count="screenShareData.length"
        :camera-count="cameraData.length"
        :is-mobile="isMobile"
        @leave-room="$emit('leave-room')"
        @show-room-list="$emit('show-room-list')"
        @toggle-user-sidebar="$emit('toggle-user-sidebar')">
        <!-- Chat Toggle Button in Header -->
        <template #actions>
          <ChatToggleButton />
        </template>
      </RoomHeader>

      <!-- Chat Message Notification -->
      <ChatPreviewNotification
        v-if="chatNotification"
        :visible="chatNotification.visible"
        :sender-name="chatNotification.senderName"
        :sender-id="chatNotification.senderId"
        :message="chatNotification.message"
        @click="handleNotificationClick"
        @dismiss="chatNotification.visible = false" />

      <!-- Screen Share Audio Warning Notification -->
      <Transition name="slide-in">
        <div
          v-if="screenShareAudioNotification"
          class="absolute top-20 right-4 z-40 pointer-events-auto">
          <div
            class="bg-theme-warning-fill text-theme-text-on-fill px-4 py-3 rounded-lg shadow-lg flex items-center gap-3 max-w-xs">
            <PhWarning class="w-5 h-5 flex-shrink-0" />
            <span class="text-sm">{{ screenShareAudioNotification }}</span>
            <button
              type="button"
              class="flex-shrink-0 p-1 hover:bg-theme-warning-fill-hover rounded transition-colors"
              @click="screenShareAudioNotification = null">
              <PhX class="w-4 h-4" />
            </button>
          </div>
        </div>
      </Transition>

      <!-- Joining voice: covers only the call area, never the sidebar or header -->
      <div
        v-if="joining && !connectionFailed"
        class="absolute inset-x-0 top-16 bottom-0 z-30 bg-black/40 flex items-center justify-center"
        data-testid="voice-connecting">
        <div class="bg-theme-bg-secondary rounded-lg px-5 py-4 flex items-center gap-3 shadow-lg">
          <div
            class="animate-spin rounded-full h-5 w-5 border-b-2 border-t-2 border-theme-text-primary"></div>
          <span class="text-theme-text-primary text-sm">Connecting to voice server...</span>
        </div>
      </div>

      <!-- Voice connection failed: the join failed/timed out or reconnection gave up -->
      <Transition name="slide-in">
        <div
          v-if="connectionFailed"
          class="absolute top-20 right-4 left-4 sm:left-auto z-40"
          data-testid="voice-connection-failed">
          <div
            class="bg-theme-danger-fill text-theme-text-on-fill px-4 py-3 rounded-lg shadow-lg flex items-center gap-3 sm:max-w-sm">
            <PhWarning class="w-5 h-5 flex-shrink-0" />
            <span class="text-sm flex-1">Can't connect to voice.</span>
            <button
              type="button"
              class="flex-shrink-0 px-3 py-1 bg-white text-theme-danger text-sm font-medium rounded hover:bg-theme-danger-tint transition-colors disabled:opacity-60"
              :disabled="joining"
              @click="handleRetryConnection">
              {{ joining ? "Retrying..." : "Retry" }}
            </button>
            <button
              type="button"
              class="flex-shrink-0 px-3 py-1 border border-white/70 text-theme-text-on-fill text-sm font-medium rounded hover:bg-theme-danger-fill-hover transition-colors"
              @click="$emit('leave-room')">
              Leave
            </button>
          </div>
        </div>
      </Transition>

      <!-- Screen Share Quality Modal handled by parent -->

      <!-- Main Call Area -->
      <div class="relative flex flex-1 flex-col min-h-0 overflow-hidden pb-20">
        <!-- Use v-show instead of v-if to keep both components mounted and preserve audio elements -->
        <!-- Screen Share Area - Shows users in side panel when screen sharing or camera is active -->
        <ScreenShareArea
          v-show="
            screenShareData.length > 0 || cameraData.length > 0 || availableScreenShares.length > 0
          "
          :screen-shares="screenShareData"
          :available-screen-shares="availableScreenShares"
          :camera-streams="cameraData"
          :layout="screenShareLayout"
          :users="users"
          :remote-stream-volumes="props.remoteStreamVolumes"
          :user-screen-share-states="userScreenShareStates"
          :user-camera-states="userCameraStates"
          :is-deafened="isDeafened"
          :current-user-id="currentUserId"
          :current-user-is-sharing="isScreenSharing"
          :current-user-camera-enabled="isCameraEnabled"
          :room-id="currentRoom.id"
          :get-participant-stats="getParticipantStats"
          class="m-4"
          :class="{ 'pointer-events-none': !isConnected }"
          @update:layout="screenShareLayout = $event"
          @subscribe-screen-share="subscribeToScreenShare"
          @unsubscribe-screen-share="unsubscribeFromScreenShare"
          @stop-own-screen-share="handleStopOwnScreenShare" />

        <!-- User Grid - Only shown when no screen shares or cameras (audio-only mode) -->
        <UserGrid
          v-show="
            screenShareData.length === 0 &&
            cameraData.length === 0 &&
            availableScreenShares.length === 0
          "
          :users="users"
          :remote-stream-volumes="props.remoteStreamVolumes"
          :user-screen-share-states="userScreenShareStates"
          :user-camera-states="userCameraStates"
          :is-deafened="isDeafened"
          :is-visible="
            screenShareData.length === 0 &&
            cameraData.length === 0 &&
            availableScreenShares.length === 0
          "
          :current-user-camera-enabled="isCameraEnabled"
          :get-participant-stats="getParticipantStats"
          :class="{ 'pointer-events-none': !isConnected }" />

        <!-- Christmas 2026: my tree on the right (desktop), a button on mobile -->
        <div class="contents" :class="{ 'pointer-events-none': !isConnected }">
          <TreeOverlay :users="users" :is-mobile="isMobile" />
        </div>

        <!-- Audio Controls: floating pill centered at the bottom on desktop,
             a full-width bar with a pull-up settings sheet on mobile -->
        <div
          class="absolute z-30 lg:z-40"
          :class="isMobile ? 'inset-x-0 bottom-0' : 'bottom-4 left-1/2 -translate-x-1/2'">
          <AudioControls
            ref="audioControlsRef"
            v-model:model-value-muted="isMuted"
            v-model:model-value-deafened="isDeafened"
            v-model:model-value-screen-sharing="isScreenSharing"
            v-model:model-value-camera-enabled="cameraEnabled"
            :is-mobile="isMobile"
            :connected="isConnected"
            @start-screen-share="$emit('request-screen-share')"
            @toggle-camera="handleCameraToggle"
            @flip-camera="handleFlipCamera"
            @auth-required="$emit('show-room-list')"
            @leave-room="$emit('leave-room')" />
        </div>
      </div>
    </div>

    <!-- Desktop Chat Sidebar (shrinks main content) -->
    <ChatWidget v-if="!isMobile" :is-mobile="isMobile" />
  </div>

  <!-- Mobile Chat Modal (overlay, rendered outside flex container) -->
  <ChatWidget v-if="isMobile" :is-mobile="isMobile" />
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent, ref, useTemplateRef, watch } from "vue"
import AudioControls from "@/components/AudioControls.vue"
import RoomHeader from "@/components/RoomHeader.vue"
import ChatWidget from "@/components/ChatWidget.vue"
import ChatToggleButton from "@/components/ChatToggleButton.vue"
import { PhWarning, PhX } from "@phosphor-icons/vue"
import ChatPreviewNotification from "@/components/ChatPreviewNotification.vue"
import TreeOverlay from "@/components/ny2026/TreeOverlay.vue"
import { useLiveKit, useVoiceActivity } from "@/composables"
import { useStatsCollector } from "@/composables/useStatsCollector"
import {
  useAudioSettingsStore,
  useCallStore,
  useUserStore,
  useRoomStore,
  useChatStore,
  useUsersStore,
  useSoundPackStore,
  usePermissionsStore,
} from "@/stores"
import { Permission } from "@/types/permissions"
import { useMuteDeafenToggle } from "@/composables/useMuteDeafenToggle"
import { storeToRefs } from "pinia"
import type { User, ScreenShareQuality, VenmicSource, WinAudioTarget } from "@/types"
import { playRemoteMessage } from "@/services/sounds"

const props = withDefaults(defineProps<Props>(), {
  isMobile: false,
  modelValueMuted: false,
  modelValueDeafened: false,
  modelValueScreenSharing: false,
  modelValueCameraEnabled: false,
})
const emit = defineEmits<{
  "leave-room": []
  "show-room-list": []
  "toggle-user-sidebar": []
  "update:modelValueMuted": [value: boolean]
  "update:modelValueDeafened": [value: boolean]
  "update:modelValueScreenSharing": [value: boolean]
  "update:modelValueCameraEnabled": [value: boolean]
  "ping-update": [ping: number, quality: "sub-wave" | "excellent" | "good" | "fair" | "poor"]
  "request-screen-share": []
}>()
const AudioManager = defineAsyncComponent(() => import("@/components/AudioManager.vue"))
const ScreenShareArea = defineAsyncComponent(() => import("@/components/ScreenShareArea.vue"))
const UserGrid = defineAsyncComponent(() => import("@/components/UserGrid.vue"))

interface Props {
  roomId: string
  roomName: string
  users: User[]
  remoteStreamVolumes: Map<string, number>
  isMobile?: boolean
  modelValueMuted?: boolean
  modelValueDeafened?: boolean
  modelValueScreenSharing?: boolean
  modelValueCameraEnabled?: boolean
}

// UI State (layout and display preferences)
const screenShareLayout = ref<"grid" | "focus">("focus")
const audioControlsRef = useTemplateRef<InstanceType<typeof AudioControls>>("audioControlsRef")

// Audio settings store
const audioSettingsStore = useAudioSettingsStore()

// Stores
const callStore = useCallStore()
const roomStore = useRoomStore()
const chatStore = useChatStore()
const usersStore = useUsersStore()
const userStore = useUserStore()
const soundPackStore = useSoundPackStore()
const permissionsStore = usePermissionsStore()
const { toggleMute: setMutedWithSound } = useMuteDeafenToggle()

const currentUserId = computed(() => userStore.userId)

const { messageVersion } = storeToRefs(chatStore)

// Track muted users for AudioManager
const mutedUsers = ref<Set<string>>(new Set())

// Chat notification state
interface ChatNotificationState {
  visible: boolean
  senderName: string
  senderId: string
  message: string
}

let notificationTimer: ReturnType<typeof setTimeout> | null = null
const chatNotification = ref<ChatNotificationState | null>(null)

const showChatNotification = (senderName: string, senderId: string, message: string) => {
  console.log("Showing text message from " + senderName)
  if (notificationTimer) {
    clearTimeout(notificationTimer)
  }

  chatNotification.value = {
    visible: true,
    senderName,
    senderId,
    message,
  }

  notificationTimer = setTimeout(() => {
    if (chatNotification.value) {
      chatNotification.value.visible = false
    }
    notificationTimer = null
  }, 10000)
}

const handleNotificationClick = () => {
  if (notificationTimer) {
    clearTimeout(notificationTimer)
    notificationTimer = null
  }
  if (chatNotification.value) {
    chatNotification.value.visible = false
  }
  chatStore.openChat()
}

// Screen share audio fallback notification state
let screenShareAudioTimer: ReturnType<typeof setTimeout> | null = null
const screenShareAudioNotification = ref<string | null>(null)

const showScreenShareAudioNotification = (message: string) => {
  if (screenShareAudioTimer) {
    clearTimeout(screenShareAudioTimer)
  }
  screenShareAudioNotification.value = message
  screenShareAudioTimer = setTimeout(() => {
    screenShareAudioNotification.value = null
    screenShareAudioTimer = null
  }, 8000)
}

// Initialize LiveKit composable - destructure for template reactivity
const lk = useLiveKit({
  roomId: props.roomId,
  roomName: props.roomName,
  users: props.users,
  remoteStreamVolumes: props.remoteStreamVolumes,
  onVolumeChange: (userId: string, volume: number) => {
    console.log(`Volume change for ${userId}: ${volume}`)
  },
})

const {
  localStream,
  isConnected,
  connectionFailed,
  isScreenSharing,
  isCameraEnabled,
  userScreenShareStates,
  userCameraStates,
  screenShareData,
  availableScreenShares,
  cameraData,
  handleMuteToggle,
  startScreenShare,
  startElectronScreenShare,
  stopScreenShare,
  startCamera,
  stopCamera,
  flipCamera,
  applyMuteState,
  applyDeafenState,
  reinitializeAudioStream,
  initializeLiveKit,
  retryConnection,
  subscribeToScreenShare,
  unsubscribeFromScreenShare,
  subscribedScreenShares,
  screenShareVersion,
  screenShareAudioWarning,
  cleanup,
  room,
  remoteAudioTracks,
  remoteCameraTracks,
  remoteScreenTracks,
} = lk

// Stats collector - handles RTC stats polling, accumulation, and batch reporting
const {
  startCollecting,
  stopCollecting,
  startPingInterval,
  stopPingInterval,
  getParticipantStats,
} = useStatsCollector({
  room,
  remoteAudioTracks,
  remoteCameraTracks,
  remoteScreenTracks,
  roomId: props.roomId,
  getCurrentUserId: () => userStore.userId,
  onPingUpdate: (ping, quality) => {
    emit("ping-update", ping, quality)
  },
})

// Voice Activity Detection for local user
const { audioLevel } = useVoiceActivity({
  stream: localStream,
  isMuted: computed(() => props.modelValueMuted),
})

// Sync local audio level to store for reactivity
watch(
  audioLevel,
  (level) => {
    roomStore.setLocalAudioLevel(level)
  },
  { immediate: true },
)

// Watch for screen share audio fallback warning
watch(screenShareAudioWarning, (message) => {
  if (message) {
    showScreenShareAudioNotification(message)
    screenShareAudioWarning.value = null
  }
})

// Sync subscribed screen shares with call store watching state
// Use screenShareVersion to trigger reactivity since Set mutations aren't detected by Vue
watch(
  [screenShareVersion, () => Array.from(subscribedScreenShares.value)],
  () => {
    const currentUserId = userStore.userId
    const remoteIds = new Set(
      Array.from(subscribedScreenShares.value).filter((id) => id !== currentUserId),
    )
    callStore.setWatchingUsers(remoteIds)
  },
  { immediate: true },
)

// Watch for input device changes and reinitialize audio stream
let previousInputDeviceId = audioSettingsStore.inputDeviceId
let previousNoiseSuppressionEnabled = audioSettingsStore.noiseSuppressionEnabled
let previousNoiseSuppressionAlgorithm = audioSettingsStore.noiseSuppressionAlgorithm
let previousEchoCancellation = audioSettingsStore.echoCancellationEnabled
let previousAutoGainControl = audioSettingsStore.autoGainControlEnabled

watch(
  () => audioSettingsStore.inputDeviceId,
  async (newDeviceId) => {
    if (isConnected.value && newDeviceId !== previousInputDeviceId) {
      previousInputDeviceId = newDeviceId
      await reinitializeAudioStream()
    }
  },
)

watch(
  () => audioSettingsStore.noiseSuppressionEnabled,
  async (newValue) => {
    if (isConnected.value && newValue !== previousNoiseSuppressionEnabled) {
      previousNoiseSuppressionEnabled = newValue
      await reinitializeAudioStream()
    }
  },
)

watch(
  () => audioSettingsStore.noiseSuppressionAlgorithm,
  async (newValue) => {
    if (isConnected.value && newValue !== previousNoiseSuppressionAlgorithm) {
      previousNoiseSuppressionAlgorithm = newValue
      await reinitializeAudioStream()
    }
  },
)

watch(
  () => audioSettingsStore.echoCancellationEnabled,
  async (newValue) => {
    if (isConnected.value && newValue !== previousEchoCancellation) {
      previousEchoCancellation = newValue
      await reinitializeAudioStream()
    }
  },
)

watch(
  () => audioSettingsStore.autoGainControlEnabled,
  async (newValue) => {
    if (isConnected.value && newValue !== previousAutoGainControl) {
      previousAutoGainControl = newValue
      await reinitializeAudioStream()
    }
  },
)

// Register the unsubscribe function with the call store so stop-watching works globally
callStore.setUnsubscribeFn(unsubscribeFromScreenShare)

// Handle stopping own screen share from ScreenStream component
const handleStopOwnScreenShare = async () => {
  await stopScreenShare()
}

// Computed properties for v-model support
const isMuted = computed({
  get: () => props.modelValueMuted,
  set: (value) => {
    emit("update:modelValueMuted", value)
    void applyMuteState(value)
  },
})

const isDeafened = computed({
  get: () => props.modelValueDeafened,
  set: (value) => {
    emit("update:modelValueDeafened", value)
    void applyDeafenState(value)
  },
})

const cameraEnabled = computed({
  get: () => props.modelValueCameraEnabled,
  set: (value) => {
    emit("update:modelValueCameraEnabled", value)
    // Note: Camera toggle is handled by @toggle-camera event handler (handleCameraToggle)
    // to avoid duplicate calls from both v-model and the event
  },
})

// Current room info
const currentRoom = computed(() => {
  return {
    name: props.roomName || "Voice Room",
    id: props.roomId,
  }
})

// Track reinitialization state
let isReinitializing = false

// Watch specifically for noise suppression algorithm changes
watch(
  () => audioSettingsStore.noiseSuppressionAlgorithm,
  async (newAlgorithm, oldAlgorithm) => {
    // Only reinitialize if algorithm actually changed and we're in a call
    if (props.roomId && newAlgorithm !== oldAlgorithm && !isReinitializing) {
      console.log(
        `Noise suppression algorithm changed from ${oldAlgorithm} to ${newAlgorithm}, reinitializing audio stream...`,
      )

      isReinitializing = true
      try {
        await reinitializeAudioStream()
      } finally {
        isReinitializing = false
      }
    }
  },
)

// Watch call store mute/deafen state and apply to LiveKit audio
// This ensures sidebar controls affect the actual audio
watch(
  () => callStore.isMuted,
  (newValue) => {
    console.log(`🎤 Call store mute state changed: ${newValue}`)
    void applyMuteState(newValue)
    // Always emit to ensure parent v-model stays in sync
    emit("update:modelValueMuted", newValue)
  },
)

watch(
  () => callStore.isDeafened,
  (newValue) => {
    console.log(`🎧 Call store deafen state changed: ${newValue}`)
    void applyDeafenState(newValue)
    // Always emit to ensure parent v-model stays in sync
    emit("update:modelValueDeafened", newValue)
  },
)

watch(
  () => callStore.isCameraEnabled,
  (newValue) => {
    // Sync with parent v-model if different
    if (props.modelValueCameraEnabled !== newValue) {
      emit("update:modelValueCameraEnabled", newValue)
    }
  },
)

// A LiveKit join in progress (first join or Retry).
const joining = ref(false)

// Apply initial mute/deafen state from store when joining a room
watch(
  () => props.roomId,
  async (newRoomId, oldRoomId) => {
    // If leaving the room (newRoomId becomes null), cleanup LiveKit
    if (!newRoomId && oldRoomId) {
      stopCollecting()
      stopPingInterval()
      await cleanup()
      return
    }

    // Only react to actual room changes (not null/undefined)
    if (!newRoomId) return

    // If switching rooms (not initial join), cleanup old LiveKit connection first
    // This handles the case where user clicks a different room card directly
    if (oldRoomId && oldRoomId !== newRoomId && isConnected.value) {
      stopCollecting()
      stopPingInterval()
      await cleanup()
    }

    // Initialize LiveKit connection
    joining.value = true
    try {
      if (await initializeLiveKit()) {
        startCollecting()
        startPingInterval()
      }
    } catch (error) {
      console.error("Error initializing LiveKit:", error)
    } finally {
      joining.value = false
    }

    // Apply deafen state (mute remote audio) - this doesn't affect local tracks
    void applyDeafenState(callStore.isDeafened)

    // Note: applyMuteState is not called here because initializeLiveKit already
    // handles the initial mute state during connection
    // Sync with parent v-model
    if (props.modelValueMuted !== callStore.isMuted) {
      emit("update:modelValueMuted", callStore.isMuted)
    }
    if (props.modelValueDeafened !== callStore.isDeafened) {
      emit("update:modelValueDeafened", callStore.isDeafened)
    }
  },
  { immediate: true },
)

// Manual retry from the "connection lost" banner after the watchdog gave up
const handleRetryConnection = async () => {
  if (joining.value) return
  joining.value = true
  try {
    const connected = await retryConnection()
    if (connected) {
      startCollecting()
      startPingInterval()
    }
  } catch (error) {
    console.error("Error retrying LiveKit connection:", error)
  } finally {
    joining.value = false
  }
}

// Clicking the active room in the sidebar while voice is down retries.
watch(
  () => callStore.retryRequest,
  () => {
    if (connectionFailed.value) void handleRetryConnection()
  },
)

// Watch for screen sharing state changes from UI and call stopScreenShare when needed
watch(
  () => isScreenSharing.value,
  async (newValue, oldValue) => {
    // If changing from true to false, we need to stop the screen share
    if (oldValue === true && newValue === false) {
      try {
        await stopScreenShare()
      } catch (error) {
        console.error("[VoiceCallView] Error stopping screen share:", error)
      }
    }
  },
)

// Watch callStore.isScreenSharing for external stops (e.g., from UserControlPanel)
watch(
  () => callStore.isScreenSharing,
  async (newValue, oldValue) => {
    if (oldValue === true && newValue === false && isScreenSharing.value) {
      try {
        await stopScreenShare()
      } catch (error) {
        console.error("[VoiceCallView] Error stopping screen share from store:", error)
      }
    }
  },
)

// Permissions revoked mid-call: the backend already updated our LiveKit grant
// (and muted disallowed tracks); stop the local tracks so UI and state match.
const activeRoomPerms = computed(() => ({
  speak: permissionsStore.can(Permission.Speak, { roomId: props.roomId }),
  video: permissionsStore.can(Permission.Video, { roomId: props.roomId }),
  screenshare: permissionsStore.can(Permission.Screenshare, { roomId: props.roomId }),
}))
// Also re-checked whenever the mic gets unmuted (hotkey, undeafen restore, ...)
// and on mount, so a user without Speak joins muted instead of seeing a
// voice-activity ring nobody can hear.
watch(
  [activeRoomPerms, () => callStore.isMuted],
  async ([perms], previous) => {
    if (!permissionsStore.loaded) return
    try {
      if (!perms.screenshare && isScreenSharing.value) {
        await stopScreenShare()
      }
      if (!perms.video && isCameraEnabled.value) {
        await stopCamera()
        callStore.setCameraEnabled(false)
      }
      if (!perms.speak && !callStore.isMuted) {
        // Audible feedback only when Speak is revoked mid-call; on join stay quiet.
        if (previous?.[0]?.speak) {
          setMutedWithSound(true)
        } else {
          callStore.setMuted(true)
          roomStore.updateUserStatus(
            userStore.userId,
            { is_muted: true, is_deafened: callStore.isDeafened },
            props.roomId,
          )
        }
      }
    } catch (error) {
      console.error("[VoiceCallView] Failed to apply revoked permissions:", error)
    }
  },
  { immediate: true },
)

// Event handlers

// Watch for mute state changes from context menu (via roomStore)
watch(
  () => roomStore.localMutedUsers,
  (newMutedUsers) => {
    mutedUsers.value = new Set(newMutedUsers)
  },
  { deep: true },
)

// Also watch for specific user mute changes and apply to LiveKit
watch(
  () => Array.from(roomStore.localMutedUsers),
  (currentMuted, previous) => {
    const prevSet = new Set(previous || [])
    const currSet = new Set(currentMuted || [])

    // Find newly muted users
    currSet.forEach((userId) => {
      if (!prevSet.has(userId)) {
        handleMuteToggle(userId, true)
      }
    })

    // Find newly unmuted users
    prevSet.forEach((userId) => {
      if (!currSet.has(userId)) {
        handleMuteToggle(userId, false)
      }
    })
  },
)

// Confirm screen share start through AudioControls (plays sound, syncs store state)
const confirmAudioControlsScreenShare = async () => {
  const audioControls = audioControlsRef.value as unknown as {
    confirmStartScreenShare?: () => Promise<void>
  } | null
  if (audioControls?.confirmStartScreenShare) {
    await audioControls.confirmStartScreenShare()
  }
}

// Start screen share wrapper - called by parent (AppLayout)
const startScreenShareWithQuality = async (quality: string) => {
  try {
    // Start the actual LiveKit screen share
    await startScreenShare(quality as ScreenShareQuality)
    // Tell AudioControls to update state and send WebSocket message
    await confirmAudioControlsScreenShare()
  } catch (error) {
    console.error("Failed to start screen share:", error)
  }
}

// Handle camera toggle from AudioControls
const handleCameraToggle = async (enabled: boolean) => {
  try {
    if (enabled && !isCameraEnabled.value) {
      await startCamera()
    } else if (!enabled && isCameraEnabled.value) {
      await stopCamera()
    }
  } catch (error) {
    console.error("Failed to toggle camera:", error)
  }
}

// Handle camera flip from AudioControls (switch to next available camera)
const handleFlipCamera = async () => {
  try {
    await flipCamera()
  } catch (error) {
    console.error("Failed to flip camera:", error)
  }
}

// Expose methods to parent component
const startElectronScreenShareWithQuality = async (
  quality: string,
  audio: boolean,
  sourceId: string,
  audioSources?: VenmicSource[],
  winAudioTarget?: WinAudioTarget,
) => {
  try {
    await startElectronScreenShare(
      quality as ScreenShareQuality,
      audio,
      sourceId,
      audioSources,
      winAudioTarget,
    )
    // Follow the same unified flow as web start: plays sound and syncs store state
    await confirmAudioControlsScreenShare()
  } catch (error) {
    console.error("Failed to start Electron screen share:", error)
  }
}

// Watch for new chat messages and show notification
watch(messageVersion, () => {
  const messages = chatStore.getMessages(props.roomId)
  if (!messages.length) return

  const newMessage = messages[messages.length - 1]

  if (newMessage.sender_id === currentUserId.value) return

  if (chatStore.isOpen && chatStore.activeRoomId === props.roomId) return

  const senderName = usersStore.knownName(newMessage.sender_id) || "Unknown"

  showChatNotification(senderName, newMessage.sender_id, newMessage.content)
  playRemoteMessage(soundPackStore.getEffectivePack(newMessage.sender_id))
})

defineExpose({
  startScreenShare: startScreenShareWithQuality,
  startElectronScreenShare: startElectronScreenShareWithQuality,
})
</script>
