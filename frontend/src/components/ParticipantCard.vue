<template>
  <div
    ref="cardElement"
    class="orb-voice-tile participant-card overflow-visible relative rounded-lg cursor-pointer transition-all duration-200 border-2"
    :class="cardClasses"
    :data-speaking="isSpeaking || undefined"
    :data-muted="isMuted || undefined"
    :data-soundboard="isPlayingSoundboard || undefined"
    @contextmenu="handleContextMenu"
    @click="handleCardClick"
    @mouseenter="handleMouseEnter"
    @mousemove="handleMouseMove"
    @mouseleave="handleMouseLeave">
    <!-- Stats Tooltip -->
    <Teleport to="body">
      <Transition name="fade">
        <div
          v-if="showStats && hasStats"
          ref="tooltipElement"
          class="orb-tooltip fixed z-[9999] bg-theme-bg-primary border border-theme-border rounded-lg p-3 w-52 shadow-xl pointer-events-none"
          :style="tooltipStyle">
          <div
            class="text-xs font-medium text-theme-text-secondary mb-2 border-b border-theme-border pb-1">
            Connection Stats
          </div>

          <div class="space-y-2">
            <!-- Ping (always shown) -->
            <div class="flex justify-between text-xs">
              <span class="text-theme-text-muted">Ping:</span>

              <span class="text-theme-success">{{ formatNumber(stats.ping) }}ms</span>
            </div>

            <!-- Audio Stats -->
            <template v-if="stats.audio">
              <div
                class="text-xs font-medium text-theme-text-muted mt-2 pt-1 border-t border-theme-border/50">
                Audio
              </div>

              <div class="flex justify-between text-xs">
                <span class="text-theme-text-muted">Jitter:</span>

                <span class="text-theme-info">{{ formatNumber(stats.audio.jitter) }}ms</span>
              </div>

              <div class="flex justify-between text-xs">
                <span class="text-theme-text-muted">Packet Loss:</span>

                <span :class="getPacketLossClass(stats.audio.packetLoss)">
                  {{ formatNumber(stats.audio.packetLoss) }}%
                </span>
              </div>

              <div class="flex justify-between text-xs">
                <span class="text-theme-text-muted">Bitrate:</span>

                <span class="text-theme-text-link">{{ formatBitrate(stats.audio.bitrate) }}</span>
              </div>
            </template>

            <!-- Video Stats -->
            <template v-if="stats.video">
              <div
                class="text-xs font-medium text-theme-text-muted mt-2 pt-1 border-t border-theme-border/50">
                Camera
              </div>

              <!-- Resolution -->
              <div class="flex justify-between text-xs">
                <span class="text-theme-text-muted">Resolution:</span>

                <span class="text-theme-text-link">{{ stats.video.resolution || "–" }}</span>
              </div>

              <!-- Frame Rate -->
              <div class="flex justify-between text-xs">
                <span class="text-theme-text-muted">Frame Rate:</span>

                <span class="text-theme-text-link"
                  >{{ formatNumber(stats.video.fps || 0) }} fps</span
                >
              </div>

              <!-- Codec -->
              <div class="flex justify-between text-xs">
                <span class="text-theme-text-muted">Codec:</span>

                <span class="text-theme-text-link">{{ stats.video.codec || "–" }}</span>
              </div>

              <!-- Jitter -->
              <div class="flex justify-between text-xs">
                <span class="text-theme-text-faint">Jitter:</span>

                <span class="text-theme-info">{{ formatNumber(stats.video.jitter) }}ms</span>
              </div>

              <!-- Packet Loss -->
              <div class="flex justify-between text-xs">
                <span class="text-theme-text-faint">Packet Loss:</span>

                <span :class="getPacketLossClass(stats.video.packetLoss)">
                  {{ formatNumber(stats.video.packetLoss) }}%
                </span>
              </div>

              <!-- Bitrate -->
              <div class="flex justify-between text-xs">
                <span class="text-theme-text-faint">Bitrate:</span>

                <span class="text-theme-text-link">{{ formatBitrate(stats.video.bitrate) }}</span>
              </div>

              <!-- Quality Limitation (only show if present and not "none") -->
              <div
                v-if="
                  stats.video.qualityLimitationReason &&
                  stats.video.qualityLimitationReason !== 'none'
                "
                class="flex justify-between text-xs">
                <span class="text-theme-text-faint">Quality:</span>

                <span class="text-theme-warning">{{ stats.video.qualityLimitationReason }}</span>
              </div>
            </template>

            <!-- Local Video Stats (current user's own camera) -->
            <template v-if="stats.localVideo">
              <div
                class="text-xs font-medium text-theme-warning mt-2 pt-1 border-t border-theme-warning-fill/50">
                My Camera
              </div>

              <!-- Resolution -->
              <div class="flex justify-between text-xs">
                <span class="text-theme-text-faint">Resolution:</span>

                <span class="text-theme-warning">{{ stats.localVideo.resolution || "–" }}</span>
              </div>

              <!-- Frame Rate -->
              <div class="flex justify-between text-xs">
                <span class="text-theme-text-faint">Frame Rate:</span>

                <span class="text-theme-warning"
                  >{{ formatNumber(stats.localVideo.fps || 0) }} fps</span
                >
              </div>

              <!-- Codec -->
              <div class="flex justify-between text-xs">
                <span class="text-theme-text-faint">Codec:</span>

                <span class="text-theme-warning">{{ stats.localVideo.codec || "–" }}</span>
              </div>

              <!-- Bitrate -->
              <div class="flex justify-between text-xs">
                <span class="text-theme-text-faint">Bitrate:</span>

                <span class="text-theme-warning">{{
                  formatBitrate(stats.localVideo.bitrate)
                }}</span>
              </div>
            </template>

            <!-- Screen Share Stats -->
            <template v-if="stats.screenShare">
              <div
                class="text-xs font-medium text-theme-text-link mt-2 pt-1 border-t border-theme-accent/50">
                Screen Share
              </div>

              <!-- Resolution -->
              <div class="flex justify-between text-xs">
                <span class="text-theme-text-faint">Resolution:</span>

                <span class="text-theme-text-link">{{ stats.screenShare.resolution || "–" }}</span>
              </div>

              <!-- Frame Rate -->
              <div class="flex justify-between text-xs">
                <span class="text-theme-text-faint">Frame Rate:</span>

                <span class="text-theme-text-link"
                  >{{ formatNumber(stats.screenShare.fps || 0) }} fps</span
                >
              </div>

              <!-- Codec -->
              <div class="flex justify-between text-xs">
                <span class="text-theme-text-faint">Codec:</span>

                <span class="text-theme-text-link">{{ stats.screenShare.codec || "–" }}</span>
              </div>

              <!-- Jitter -->
              <div class="flex justify-between text-xs">
                <span class="text-theme-text-faint">Jitter:</span>

                <span class="text-theme-info">{{ formatNumber(stats.screenShare.jitter) }}ms</span>
              </div>

              <!-- Packet Loss -->
              <div class="flex justify-between text-xs">
                <span class="text-theme-text-faint">Packet Loss:</span>

                <span :class="getPacketLossClass(stats.screenShare.packetLoss)">
                  {{ formatNumber(stats.screenShare.packetLoss) }}%
                </span>
              </div>

              <!-- Bitrate -->
              <div class="flex justify-between text-xs">
                <span class="text-theme-text-faint">Bitrate:</span>

                <span class="text-theme-text-link">{{
                  formatBitrate(stats.screenShare.bitrate)
                }}</span>
              </div>

              <!-- Frames -->
              <div class="flex justify-between text-xs">
                <span class="text-theme-text-faint">Frames:</span>

                <span class="text-theme-success">
                  {{ stats.screenShare.framesDecoded || 0 }}
                  <span class="text-theme-text-faint">/</span>

                  <span
                    :class="
                      stats.screenShare.framesDropped && stats.screenShare.framesDropped > 0
                        ? 'text-theme-danger'
                        : 'text-theme-success'
                    ">
                    {{ stats.screenShare.framesDropped || 0 }}
                  </span>
                </span>
              </div>

              <!-- Quality Limitation (only show if present and not "none") -->
              <div
                v-if="
                  stats.screenShare.qualityLimitationReason &&
                  stats.screenShare.qualityLimitationReason !== 'none'
                "
                class="flex justify-between text-xs">
                <span class="text-theme-text-faint">Quality:</span>

                <span class="text-theme-warning">{{
                  stats.screenShare.qualityLimitationReason
                }}</span>
              </div>

              <!-- NACK/PLI/FIR Counts (only show if any are present) -->
              <div
                v-if="
                  stats.screenShare.nackCount ||
                  stats.screenShare.pliCount ||
                  stats.screenShare.firCount
                "
                class="flex justify-between text-xs">
                <span class="text-theme-text-faint">Recovery:</span>

                <span class="text-theme-warning">
                  N:{{ stats.screenShare.nackCount || 0 }} P:{{
                    stats.screenShare.pliCount || 0
                  }}
                  F:{{ stats.screenShare.firCount || 0 }}
                </span>
              </div>
            </template>

            <!-- Screen Share Audio Stats -->
            <template v-if="stats.screenShareAudio">
              <div
                class="text-xs font-medium text-theme-info mt-2 pt-1 border-t border-theme-info-fill/50">
                Screen Share Audio
              </div>

              <!-- Codec -->
              <div class="flex justify-between text-xs">
                <span class="text-theme-text-faint">Codec:</span>

                <span class="text-theme-info">{{ stats.screenShareAudio.codec || "–" }}</span>
              </div>

              <!-- Jitter -->
              <div class="flex justify-between text-xs">
                <span class="text-theme-text-faint">Jitter:</span>

                <span class="text-theme-info"
                  >{{ formatNumber(stats.screenShareAudio.jitter) }}ms</span
                >
              </div>

              <!-- Packet Loss -->
              <div class="flex justify-between text-xs">
                <span class="text-theme-text-faint">Packet Loss:</span>

                <span :class="getPacketLossClass(stats.screenShareAudio.packetLoss)">
                  {{ formatNumber(stats.screenShareAudio.packetLoss) }}%
                </span>
              </div>

              <!-- Bitrate -->
              <div class="flex justify-between text-xs">
                <span class="text-theme-text-faint">Bitrate:</span>

                <span class="text-theme-info">{{
                  formatBitrate(stats.screenShareAudio.bitrate)
                }}</span>
              </div>
            </template>
          </div>
        </div>
      </Transition>
    </Teleport>

    <!-- Video Mode: Show video when NOT current user AND NOT being viewed in main AND has any stream -->
    <!-- Current user's own card always shows avatar -->
    <template
      v-if="
        !isCurrentUser &&
        ((isScreenSharing && screenShareStream) || (isCameraEnabled && cameraStream)) &&
        !forceAudioMode
      ">
      <!-- Show the stream that is NOT in the main view, or the only available stream -->
      <div class="relative w-full h-full">
        <!-- Show Screen Share when NOT viewing (camera main by default), OR when viewing AND screen is in main -->
        <video
          v-if="screenShareStream && (!cameraStream || showCameraAsMain)"
          ref="screenVideoElement"
          class="absolute inset-0 w-full h-full object-contain bg-theme-bg-primary rounded-lg pointer-events-none"
          autoplay
          playsinline
          muted
          @loadedmetadata="onScreenVideoLoaded" />

        <!-- Show Camera when NOT viewing (screen main by default), OR when viewing AND camera is in main -->
        <video
          v-if="cameraStream && (!screenShareStream || !showCameraAsMain)"
          ref="cameraVideoElement"
          class="absolute inset-0 w-full h-full object-cover bg-theme-bg-primary rounded-lg pointer-events-none"
          autoplay
          playsinline
          muted
          @loadedmetadata="onCameraVideoLoaded" />

        <!-- Floating nickname overlay -->
        <div class="absolute top-2 left-2 right-2 flex items-center justify-between z-10">
          <div class="flex items-center gap-2">
            <button
              type="button"
              class="block rounded-full"
              :aria-label="`${userNickname} profile`"
              @click.stop="openProfile">
              <UserAvatar
                :user-id="userId"
                :nickname="userNickname"
                :size="24"
                :show-status="false" />
            </button>

            <button
              type="button"
              class="text-theme-text-primary text-sm font-medium bg-theme-bg-primary/70 px-3 py-1 rounded-lg max-w-[140px] truncate"
              :style="nameStyle"
              @click.stop="openProfile">
              {{ userNickname.length > 12 ? userNickname.slice(0, 12) + "..." : userNickname }}
            </button>
            <!-- Mute/Deafen indicators -->
            <div v-if="isMuted || isDeafened" class="flex gap-0.5">
              <PhMicrophoneSlash v-if="isMuted" class="w-3 h-3 text-theme-danger" />
              <PhHeadphones v-if="isDeafened" class="w-3 h-3 text-theme-danger" />
            </div>
          </div>
        </div>
      </div>
    </template>

    <!-- Audio Mode: Avatar centered with nickname at bottom -->
    <template v-else>
      <!-- Avatar centered in card with speaking rings -->
      <div class="absolute inset-0 flex items-center justify-center overflow-hidden">
        <!-- Speaking rings (fades) -->
        <div
          class="absolute w-16 h-16 flex items-center justify-center transition-opacity duration-300"
          :class="isSpeaking ? 'opacity-100' : 'opacity-0'">
          <div
            class="absolute rounded-full border-2 border-theme-speaking animate-breathe bg-theme-speaking/20 opacity-25 w-20 h-20"
            style="animation-delay: 0ms" />
          <div
            class="absolute rounded-full border-2 border-theme-speaking animate-breathe bg-theme-speaking/20 w-16 h-16"
            style="animation-delay: 150ms" />
        </div>
        <!-- Avatar (always visible) -->
        <button
          type="button"
          class="relative block rounded-full"
          :aria-label="`${userNickname} profile`"
          data-testid="participant-avatar"
          @click.stop="openProfile">
          <UserAvatar :user-id="userId" :nickname="userNickname" :size="48" :show-status="false" />
        </button>
      </div>

      <!-- Nickname at bottom center -->
      <div class="absolute bottom-2 left-0 right-0 flex justify-center items-center gap-1">
        <button
          type="button"
          class="text-theme-text-primary font-medium text-sm bg-theme-bg-primary/70 px-3 py-1 rounded-lg max-w-[140px] truncate"
          :style="nameStyle"
          @click.stop="openProfile">
          {{ userNickname.length > 12 ? userNickname.slice(0, 12) + "..." : userNickname }}
        </button>
        <!-- Mute/Deafen indicators -->
        <div v-if="isMuted || isDeafened" class="flex gap-0.5">
          <PhMicrophoneSlash v-if="isMuted" class="w-3 h-3 text-theme-danger" />
          <PhHeadphones v-if="isDeafened" class="w-3 h-3 text-theme-danger" />
        </div>
      </div>

      <!-- Stream Indicators -->
      <div class="absolute top-2 left-2 flex gap-1">
        <div
          v-if="isScreenSharing && !hasAvailableScreenShare"
          class="w-6 h-6 bg-theme-accent rounded-full flex items-center justify-center"
          :title="'Sharing screen'">
          <PhMonitorPlay class="w-3 h-3 text-theme-text-primary" />
        </div>

        <div
          v-if="isCameraEnabled"
          class="w-6 h-6 bg-theme-accent rounded-full flex items-center justify-center"
          :title="'Camera enabled'">
          <PhCamera class="w-3 h-3 text-theme-text-on-accent" />
        </div>

        <!-- Available Screen Share Prompt -->
        <div
          v-if="hasAvailableScreenShare && !isCurrentUser"
          class="w-6 h-6 bg-theme-warning-fill rounded-full flex items-center justify-center"
          title="Screen share available">
          <PhMonitor class="w-3 h-3 text-theme-text-primary" />
        </div>
      </div>

      <!-- Available Screen Share Prompt Button -->
      <div
        v-if="hasAvailableScreenShare && !isCurrentUser"
        class="absolute inset-0 flex items-center justify-center z-20">
        <button
          type="button"
          class="orb-button orb-button-primary px-4 py-2 bg-theme-accent hover:bg-theme-accent-hover rounded-lg text-theme-text-on-accent text-sm font-medium flex items-center transition-colors shadow-lg"
          @click.stop="$emit('subscribe-screen-share', userId)">
          <PhPlay class="w-4 h-4 mr-2" />
          View
        </button>
      </div>
    </template>

    <!-- Context Menu -->
    <UserContextMenu ref="contextMenuRef" :user-id="userId" :room-id="roomId" />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, watch, nextTick, useTemplateRef } from "vue"
import {
  PhMicrophoneSlash,
  PhMonitorPlay,
  PhCamera,
  PhHeadphones,
  PhMonitor,
  PhPlay,
} from "@phosphor-icons/vue"
import {
  useRoomStore,
  useUserProfileStore,
  usePresenceStore,
  useCallStore,
  usePermissionsStore,
  useSoundboardStore,
} from "@/stores"
import UserAvatar from "@/components/UserAvatar.vue"
import UserContextMenu from "@/components/UserContextMenu.vue"
import { useUserContextMenu } from "@/composables/useUserContextMenu"
import type { ScreenShareQuality, ConnectionStats } from "@/types"

import type { RemoteVideoTrack, LocalVideoTrack } from "livekit-client"

interface Props {
  userId: string
  userNickname: string
  roomId: string
  screenShareStream: MediaStream | null
  cameraStream?: MediaStream | null // Camera video stream
  // LiveKit tracks for sidebar attachment (preferred over MediaStream)
  screenShareTrack?: RemoteVideoTrack | LocalVideoTrack | null
  cameraTrack?: RemoteVideoTrack | LocalVideoTrack | null
  initialVolume?: number
  isDeafened?: boolean
  isScreenSharing?: boolean
  isCameraEnabled?: boolean
  screenShareQuality?: ScreenShareQuality
  isCurrentUser?: boolean
  stats?: ConnectionStats
  // Mode control
  forceAudioMode?: boolean // If true, always show audio mode even when screen sharing
  isViewing?: boolean // If true, show "Viewing" overlay instead of video (stream is shown in main area)
  isCompact?: boolean // If true, show compact layout for sidebar
  // View state from store - true = camera in main view, false = screen share in main view
  showCameraAsMain?: boolean // true = camera is main, false = screen is main
  // Available screen share (not subscribed yet)
  hasAvailableScreenShare?: boolean // If true, show "View Screen Share" prompt
}

const props = withDefaults(defineProps<Props>(), {
  cameraStream: null,
  screenShareTrack: null,
  cameraTrack: null,
  initialVolume: 80,
  isDeafened: false,
  isScreenSharing: false,
  isCameraEnabled: false,
  screenShareQuality: "adaptive",
  isCurrentUser: false,
  stats: () => ({
    ping: 0,
  }),
  forceAudioMode: false,
  isViewing: false,
  isCompact: false,
  showCameraAsMain: false,
  hasAvailableScreenShare: false,
})

const emit = defineEmits<{
  "card-click": [userId: string]
  "toggle-view": [userId: string]
  "subscribe-screen-share": [userId: string]
}>()

// Store
const roomStore = useRoomStore()
const userProfileStore = useUserProfileStore()
const openProfile = (event: Event) => userProfileStore.openFromEvent(props.userId, event)
const presenceStore = usePresenceStore()
const callStore = useCallStore()
const permissionsStore = usePermissionsStore()
const soundboardStore = useSoundboardStore()
// Nickname takes the colour of the user's highest coloured role
const nameStyle = computed(() => permissionsStore.nameStyleOf(props.userId))

// Refs
const screenVideoElement = useTemplateRef<HTMLVideoElement>("screenVideoElement")
const cameraVideoElement = useTemplateRef<HTMLVideoElement>("cameraVideoElement")
const tooltipElement = useTemplateRef<HTMLDivElement>("tooltipElement")
const contextMenuRef = useTemplateRef<InstanceType<typeof UserContextMenu>>("contextMenuRef")

// State
const isMuted = computed(() => {
  if (props.isCurrentUser) {
    return callStore.isMuted
  }
  return roomStore.getUserMuted(props.userId)
})
const isDeafened = computed(() => {
  if (props.isCurrentUser) {
    return callStore.isDeafened
  }
  return roomStore.getUserDeafened(props.userId)
})
const { isUserContextMenuOpen } = useUserContextMenu()
const showStatsInternal = ref(false)
const showStats = computed(() => (isUserContextMenuOpen.value ? false : showStatsInternal.value))
const mousePosition = ref({ x: 0, y: 0 })
const tooltipOffset = { x: 16, y: 16 }

// Camera/Screen share toggle state comes from prop (which gets value from room store)
const showCameraAsMain = computed(() => props.showCameraAsMain)

// Computed for whether video mode is active
const isVideoMode = computed(
  () =>
    !props.isCurrentUser &&
    !props.isViewing &&
    ((props.isScreenSharing && props.screenShareStream) ||
      (props.isCameraEnabled && props.cameraStream)) &&
    !props.forceAudioMode,
)

// Watch for video mode becoming active, then setup streams
watch(isVideoMode, (isActive) => {
  if (isActive) {
    void nextTick(() => {
      setTimeout(() => {
        setupAllVideoStreams()
      }, 50)
    })
  }
})

// Watch for video element ref appearing
watch(
  screenVideoElement,
  (el) => {
    if (el && isVideoMode.value && props.screenShareStream) {
      setupVideoStream(el, props.screenShareStream, props.screenShareTrack || undefined)
    }
  },
  { immediate: true },
)

watch(
  cameraVideoElement,
  (el) => {
    if (el && isVideoMode.value && props.cameraStream) {
      setupVideoStream(el, props.cameraStream, props.cameraTrack || undefined)
    }
  },
  { immediate: true },
)

// Computed
const isSpeaking = computed(() => presenceStore.isUserSpeaking(props.userId))

// Highlight (theme token `soundboard`) while this user's soundboard clip is playing.
const isPlayingSoundboard = computed(() => soundboardStore.isUserPlayingSound(props.userId))

const cardClasses = computed(() => {
  const classes: string[] = []

  // Aspect ratio
  if (isVideoMode.value) {
    classes.push("aspect-video bg-theme-bg-primary")
  } else {
    classes.push("aspect-square")
  }

  const showSpeakingBorder = !props.isScreenSharing || props.forceAudioMode

  // Background and border. The soundboard highlight wins over the usual
  // background so the card takes the soundboard color for as long as the clip plays.
  if (isPlayingSoundboard.value) {
    if (!isVideoMode.value) classes.push("bg-theme-soundboard/25")
    classes.push("border-theme-soundboard soundboard-playing")
  } else if (props.isCurrentUser && (!props.isScreenSharing || props.forceAudioMode)) {
    classes.push("bg-theme-accent/30 border-theme-accent")
  } else if (!props.isScreenSharing || props.forceAudioMode) {
    classes.push("bg-theme-bg-secondary border-theme-border")
  }

  // Speaking border (the soundboard border takes precedence)
  if (!isPlayingSoundboard.value && isSpeaking.value && showSpeakingBorder) {
    classes.push(props.isCurrentUser ? "border-theme-accent" : "border-theme-speaking")
  }

  return classes
})

const hasStats = computed(() => {
  const s = props.stats
  if (!s) return false
  const hasAudio = s.audio && (s.audio.jitter > 0 || s.audio.packetLoss > 0 || s.audio.bitrate > 0)
  const hasVideo = s.video && (s.video.jitter > 0 || s.video.packetLoss > 0 || s.video.bitrate > 0)
  const hasScreenShare =
    s.screenShare &&
    (s.screenShare.jitter > 0 || s.screenShare.packetLoss > 0 || s.screenShare.bitrate > 0)
  const hasScreenShareAudio =
    s.screenShareAudio &&
    (s.screenShareAudio.jitter > 0 ||
      s.screenShareAudio.packetLoss > 0 ||
      s.screenShareAudio.bitrate > 0)
  const hasLocalVideo =
    s.localVideo &&
    (s.localVideo.jitter > 0 ||
      s.localVideo.packetLoss > 0 ||
      s.localVideo.bitrate > 0 ||
      s.localVideo.resolution)
  return (
    s.ping > 0 || hasAudio || hasVideo || hasScreenShare || hasScreenShareAudio || hasLocalVideo
  )
})

// Calculate tooltip position with viewport boundary detection
const tooltipStyle = computed(() => {
  if (typeof window === "undefined") {
    return { left: "0px", top: "0px" }
  }

  const tooltipWidth = 208 // w-52 = 13rem = 208px
  const tooltipHeight = tooltipElement.value?.offsetHeight || 200
  const padding = 8

  let left = mousePosition.value.x + tooltipOffset.x
  let top = mousePosition.value.y + tooltipOffset.y

  // Check right boundary
  if (left + tooltipWidth > window.innerWidth - padding) {
    left = mousePosition.value.x - tooltipWidth - tooltipOffset.x
  }

  // Check bottom boundary
  if (top + tooltipHeight > window.innerHeight - padding) {
    top = mousePosition.value.y - tooltipHeight - tooltipOffset.y
  }

  // Ensure minimum padding from edges
  left = Math.max(padding, Math.min(left, window.innerWidth - tooltipWidth - padding))
  top = Math.max(padding, Math.min(top, window.innerHeight - tooltipHeight - padding))

  return {
    left: `${left}px`,
    top: `${top}px`,
  }
})

const handleMouseEnter = (event: MouseEvent) => {
  mousePosition.value = { x: event.clientX, y: event.clientY }
  showStatsInternal.value = true
}

// Methods
const formatNumber = (value: number): string => {
  if (value === 0) return "–"
  return value.toFixed(1)
}

const formatBitrate = (value: number): string => {
  if (value === 0) return "–"
  if (value < 1000) return `${value.toFixed(0)} bps`
  if (value < 1000000) return `${(value / 1000).toFixed(1)} kbps`
  return `${(value / 1000000).toFixed(2)} mbps`
}

const getPacketLossClass = (value: number): string => {
  if (value === 0) return "text-theme-success"
  if (value < 1) return "text-theme-warning"
  return "text-theme-danger"
}

const handleContextMenu = (event: MouseEvent) => {
  event.preventDefault()
  event.stopPropagation()
  contextMenuRef.value?.show(event)
}

const handleCardClick = () => {
  // If both screen share and camera are active, emit toggle to let parent handle
  if (
    props.isScreenSharing &&
    props.screenShareStream &&
    props.isCameraEnabled &&
    props.cameraStream
  ) {
    emit("toggle-view", props.userId)
  }
  emit("card-click", props.userId)
}

const handleMouseMove = (event: MouseEvent) => {
  mousePosition.value = { x: event.clientX, y: event.clientY }
}

const handleMouseLeave = () => {
  showStatsInternal.value = false
}

const onScreenVideoLoaded = () => {
  // Video loaded successfully
}

const onCameraVideoLoaded = () => {
  // Video loaded successfully
}

const setupVideoStream = (
  element: HTMLVideoElement | null,
  stream: MediaStream | null,
  lkTrack?: RemoteVideoTrack | LocalVideoTrack | null,
) => {
  if (!element) return

  // Use LiveKit's attach for proper streaming
  if (lkTrack) {
    try {
      lkTrack.attach(element)
    } catch (e) {
      console.warn(`[ParticipantCard] LiveKit attach failed:`, e)
    }
    return
  }

  // Fallback to MediaStream
  if (!stream) return

  // Check if stream has video tracks and they're active
  const videoTracks = stream.getVideoTracks()
  if (videoTracks.length === 0 || !videoTracks[0].enabled) return

  // Only set srcObject if different to avoid disrupting playing video
  if (element.srcObject !== stream) {
    element.srcObject = stream
  }

  // Play if paused
  if (element.paused) {
    element.play().catch(() => {})
  }
}

const setupAllVideoStreams = () => {
  if (props.screenShareStream && screenVideoElement.value) {
    setupVideoStream(
      screenVideoElement.value,
      props.screenShareStream,
      props.screenShareTrack || undefined,
    )
  }

  if (props.cameraStream && cameraVideoElement.value) {
    setupVideoStream(cameraVideoElement.value, props.cameraStream, props.cameraTrack || undefined)
  }
}

// Watchers

watch(
  () => props.screenShareStream,
  (newStream, oldStream) => {
    if (newStream && newStream !== oldStream && isVideoMode.value) {
      setTimeout(() => {
        void nextTick(() => {
          setupAllVideoStreams()
        })
      }, 100)
    }
  },
  { immediate: true },
)

watch(
  () => props.cameraStream,
  (newStream, oldStream) => {
    if (newStream && newStream !== oldStream && isVideoMode.value) {
      setTimeout(() => {
        void nextTick(() => {
          setupAllVideoStreams()
        })
      }, 100)
    }
  },
  { immediate: true },
)

// Lifecycle
onMounted(() => {
  void nextTick(() => {
    setTimeout(() => {
      setupAllVideoStreams()
    }, 50)
  })
})
</script>

<style scoped>
.participant-card {
  min-height: 100px;
}

@keyframes breathe {
  0%,
  100% {
    transform: scale(1);
  }
  50% {
    transform: scale(1.1);
  }
}

.animate-breathe {
  animation: breathe 2s ease-in-out infinite;
}

@keyframes soundboard-glow {
  0%,
  100% {
    box-shadow: 0 0 0 0 color-mix(in srgb, var(--orb-soundboard) 35%, transparent);
  }
  50% {
    box-shadow: 0 0 16px 2px color-mix(in srgb, var(--orb-soundboard) 55%, transparent);
  }
}

.soundboard-playing {
  animation: soundboard-glow 1.2s ease-in-out infinite;
}

.participant-card input[type="range"]::-webkit-slider-thumb {
  appearance: none;
  width: 12px;
  height: 12px;
  background: var(--orb-success-fill);
  cursor: pointer;
  border-radius: 50%;
}

.participant-card input[type="range"]::-moz-range-thumb {
  appearance: none;
  width: 12px;
  height: 12px;
  background: var(--orb-success-fill);
  cursor: pointer;
  border-radius: 50%;
  border: none;
}

.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.2s ease;
}

.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}
</style>
