<template>
  <div
    class="screen-stream relative bg-theme-bg-primary rounded-lg overflow-hidden border border-theme-border flex flex-col"
    :class="{ 'w-full h-full': fill }"
    @mouseenter="handleMouseEnter"
    @mouseleave="handleMouseLeave">
    <!-- Video Container - maintains actual stream aspect ratio within available space -->
    <div
      ref="videoContainerRef"
      class="stream-video-container relative flex items-center justify-center bg-black w-full h-full"
      :class="{ 'max-h-[70vh]': !fill }"
      @mousemove="onFullscreenMousemove">
      <video
        :id="`screen-${userId}`"
        ref="videoElement"
        class="object-contain w-full max-h-full"
        :class="{ 'h-full': fill }"
        :style="{ aspectRatio: videoAspectRatio }"
        autoplay
        playsinline
        controlsList="nofullscreen nodownload nomedia"
        @loadedmetadata="handleVideoMetadata"
        @resize="handleVideoMetadata" />

      <!-- The stream plays in Orbital's PiP window, not here -->
      <div
        v-if="isPipWindowOpen"
        class="absolute inset-0 flex flex-col items-center justify-center gap-2 text-theme-text-secondary">
        <PhPictureInPicture class="w-8 h-8" />
        <span v-if="!thumb" class="text-sm">Playing in picture-in-picture</span>
      </div>

      <!-- Thumbnail in the strip: name only -->
      <div
        v-if="thumb"
        class="absolute top-0 left-0 right-0 bg-gradient-to-b from-black/70 to-transparent px-2 py-1 flex items-center gap-1 min-w-0">
        <PhMonitorPlay class="w-3 h-3 flex-shrink-0 text-theme-text-secondary" />
        <span class="text-theme-text-primary text-xs font-medium truncate">{{ userNickname }}</span>
        <span
          v-if="isSelfView"
          class="ml-auto flex-none flex items-center gap-0.5 text-xs text-theme-text-secondary"
          :title="viewersTitle"
          data-testid="screen-viewers-count">
          <PhEye class="w-3 h-3" />{{ viewers.length }}
        </span>
      </div>

      <!-- User Info Overlay -->
      <div
        v-else
        class="absolute top-0 left-0 right-0 bg-gradient-to-b from-black/70 to-transparent px-4 py-3 transition-opacity duration-300"
        :class="{ 'opacity-0': isFullscreen && !fullscreenControlsVisible }">
        <div class="flex items-center justify-between">
          <div class="flex items-center">
            <button
              type="button"
              class="block mr-2 rounded-full"
              :aria-label="`${userNickname} profile`"
              @click.stop="openProfile">
              <UserAvatar :user-id="userId" :size="24" :show-status="false" />
            </button>

            <div>
              <div class="flex items-center gap-1">
                <button
                  type="button"
                  class="block text-theme-text-primary font-medium text-sm hover:underline"
                  @click.stop="openProfile">
                  {{ userNickname }}
                </button>
                <BotBadge :user-id="userId" />
              </div>

              <div class="text-xs text-theme-text-secondary flex items-center">
                <PhMonitorPlay class="w-3 h-3 mr-1" />
                {{ qualityLabel }}
              </div>
            </div>
          </div>

          <!-- Own stream: who is watching (tap for the names on touch screens) -->
          <div v-if="isSelfView" class="relative">
            <button
              type="button"
              class="flex items-center gap-1 rounded-full bg-theme-bg-tertiary/80 px-2 py-0.5 text-xs text-theme-text-primary"
              :title="viewersTitle"
              :aria-label="viewersTitle"
              :aria-expanded="showViewerList"
              data-testid="screen-viewers"
              @click.stop="showViewerList = !showViewerList">
              <PhEye class="w-3.5 h-3.5" />
              {{ viewers.length }}
            </button>
            <ul
              v-if="showViewerList && viewers.length > 0"
              class="absolute right-0 top-full mt-1 z-10 min-w-32 max-w-56 rounded-lg border border-theme-border bg-theme-bg-secondary py-1 shadow-lg"
              data-testid="screen-viewers-list">
              <li
                v-for="viewer in viewers"
                :key="viewer.id"
                class="flex items-center gap-2 px-2 py-1 text-xs text-theme-text-primary">
                <UserAvatar :user-id="viewer.id" :size="16" :show-status="false" />
                <span class="truncate">{{ viewer.nickname }}</span>
              </li>
            </ul>
          </div>

          <!-- Connection State -->
          <div v-else class="flex items-center text-xs">
            <div
              class="w-2 h-2 rounded-full mr-1"
              :class="{
                'bg-theme-success': connectionState === 'connected',
                'bg-theme-warning': connectionState === 'connecting',
                'bg-theme-danger': connectionState === 'failed' || connectionState === 'closed',
                'bg-theme-text-muted': !connectionState || connectionState === 'new',
              }" />

            <span class="text-theme-text-secondary capitalize">{{
              connectionState || "connecting"
            }}</span>
          </div>
        </div>
      </div>

      <!-- Controls Overlay -->
      <div
        v-show="!isFullscreen && !thumb"
        class="absolute bottom-0 left-0 right-0 bg-gradient-to-t from-black/70 to-transparent px-4 py-3 transition-opacity duration-200"
        :class="{ 'opacity-100': isHovered, 'opacity-0': !isHovered }">
        <div class="flex items-center justify-between">
          <!-- Left: focus / leave focus (clicking the tile does the same) -->
          <div v-if="focusAction">
            <button
              type="button"
              class="orb-button orb-button-secondary px-3 py-1.5 bg-theme-bg-tertiary/80 hover:bg-theme-bg-hover rounded-lg text-theme-text-primary text-sm flex items-center transition-colors"
              :title="focusAction === 'focus' ? 'Focus this stream' : 'Back to all streams (Esc)'"
              @click="$emit('toggle-focus')">
              <PhCornersOut v-if="focusAction === 'focus'" class="w-4 h-4 mr-1" />
              <PhCornersIn v-else class="w-4 h-4 mr-1" />
              {{ focusAction === "focus" ? "Focus" : "Exit focus" }}
            </button>
          </div>

          <div v-else />

          <!-- Right: Control Buttons -->
          <div class="flex items-center space-x-2">
            <!-- Volume Slider -->
            <div class="flex items-center space-x-2">
              <button
                type="button"
                class="p-1 hover:bg-theme-bg-hover/50 rounded transition-colors"
                :title="isMuted ? 'Unmute' : 'Mute'"
                @click="toggleMute">
                <PhSpeakerHigh
                  v-if="localVolume > 50 && !isMuted"
                  class="w-4 h-4 text-theme-text-primary" />
                <PhSpeakerLow
                  v-else-if="localVolume > 0 && !isMuted"
                  class="w-4 h-4 text-theme-text-primary" />
                <PhSpeakerNone v-else class="w-4 h-4 text-theme-danger" />
              </button>
              <input
                v-model.number="localVolume"
                type="range"
                min="0"
                max="100"
                class="w-20 h-1 bg-theme-bg-hover rounded-lg appearance-none cursor-pointer accent-theme-accent"
                @input="handleVolumeChange" />
            </div>

            <!-- Hide own stream (grid layout collapses it into a chip) -->
            <button
              v-if="isSelfView && showHideButton"
              type="button"
              class="orb-button orb-button-secondary p-2 bg-theme-bg-tertiary/80 hover:bg-theme-bg-hover rounded-lg text-theme-text-primary transition-colors"
              title="Move your stream to the bottom bar"
              @click="$emit('hide-self')">
              <PhEyeSlash class="w-4 h-4" />
            </button>

            <!-- Stop Watching Button -->
            <button
              type="button"
              class="orb-button orb-button-warning p-2 bg-theme-warning-fill hover:bg-theme-warning-fill-hover rounded-lg text-theme-text-on-fill text-xs flex items-center gap-1.5 transition-colors"
              :title="isSelfView ? 'Stop sharing' : 'Stop watching'"
              @click="isSelfView ? $emit('stop-own-screen-share') : $emit('unsubscribe')">
              <PhImageBroken class="w-4 h-4" />
              Stop
            </button>

            <button
              type="button"
              class="orb-button orb-button-secondary p-2 bg-theme-bg-tertiary/80 hover:bg-theme-bg-hover rounded-lg text-theme-text-primary transition-colors"
              :title="isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'"
              @click="toggleFullscreen">
              <PhArrowsOut v-if="!isFullscreen" class="w-4 h-4" />

              <PhArrowsIn v-else class="w-4 h-4" />
            </button>

            <button
              type="button"
              class="orb-button orb-button-secondary p-2 bg-theme-bg-tertiary/80 hover:bg-theme-bg-hover rounded-lg text-theme-text-primary transition-colors"
              title="Picture in Picture"
              @click="togglePiP">
              <PhPictureInPicture class="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      <!-- Fullscreen Controls Overlay (YouTube-style, auto-hides) -->
      <div
        v-show="isFullscreen"
        class="absolute bottom-0 left-0 right-0 bg-gradient-to-t from-black/70 to-transparent px-4 py-3 transition-opacity duration-300"
        :class="{
          'opacity-100': fullscreenControlsVisible,
          'opacity-0': !fullscreenControlsVisible,
        }">
        <div class="flex items-center justify-between">
          <!-- Left: Volume Slider -->
          <div class="flex items-center space-x-2">
            <button
              type="button"
              class="p-1.5 hover:bg-white/10 rounded-lg transition-colors"
              :title="isMuted ? 'Unmute' : 'Mute'"
              @click="toggleMute">
              <PhSpeakerHigh
                v-if="localVolume > 50 && !isMuted"
                class="w-5 h-5 text-theme-text-primary" />
              <PhSpeakerLow
                v-else-if="localVolume > 0 && !isMuted"
                class="w-5 h-5 text-theme-text-primary" />
              <PhSpeakerNone v-else class="w-5 h-5 text-theme-danger" />
            </button>
            <input
              v-model.number="localVolume"
              type="range"
              min="0"
              max="100"
              class="w-24 h-1 bg-white/30 rounded-lg appearance-none cursor-pointer accent-white"
              @input="handleVolumeChange" />
          </div>

          <!-- Right: Control Buttons -->
          <div class="flex items-center space-x-3">
            <!-- Mute Button -->
            <button
              type="button"
              class="w-9 h-9 rounded-full flex items-center justify-center transition-colors"
              :class="
                isCallMuted
                  ? 'bg-theme-danger-fill hover:bg-theme-danger-fill-hover text-theme-text-on-fill'
                  : 'bg-white/10 hover:bg-white/20 text-theme-text-primary'
              "
              :title="isCallMuted ? 'Unmute' : 'Mute'"
              @click="toggleCallMute">
              <PhMicrophoneSlash v-if="isCallMuted" class="w-4 h-4" />
              <PhMicrophone v-else class="w-4 h-4" />
            </button>

            <!-- Deafen Button -->
            <button
              type="button"
              class="w-9 h-9 rounded-full flex items-center justify-center transition-colors relative"
              :class="
                isCallDeafened
                  ? 'bg-theme-danger-fill hover:bg-theme-danger-fill-hover text-theme-text-on-fill'
                  : 'bg-white/10 hover:bg-white/20 text-theme-text-primary'
              "
              :title="isCallDeafened ? 'Undeafen' : 'Deafen'"
              @click="toggleCallDeafen">
              <div class="relative">
                <PhHeadphones class="w-4 h-4" />
                <div
                  v-if="isCallDeafened"
                  class="absolute inset-0 flex items-center justify-center">
                  <div class="w-5 h-0.5 bg-current rotate-45" />
                </div>
              </div>
            </button>

            <div class="w-px h-6 bg-white/20" />

            <!-- Exit Fullscreen -->
            <button
              type="button"
              class="p-2 bg-white/10 hover:bg-white/20 rounded-lg text-theme-text-primary transition-colors"
              title="Exit Fullscreen"
              @click="toggleFullscreen">
              <PhArrowsIn class="w-5 h-5" />
            </button>

            <!-- Stop Watching / Stop Sharing -->
            <button
              type="button"
              class="orb-button orb-button-danger p-2 bg-theme-danger-fill/80 hover:bg-theme-danger-fill rounded-lg text-theme-text-on-fill text-xs font-medium flex items-center gap-1.5 transition-colors"
              :title="isSelfView ? 'Stop sharing' : 'Stop watching'"
              @click="isSelfView ? $emit('stop-own-screen-share') : $emit('unsubscribe')">
              <PhImageBroken class="w-5 h-5" />
              Stop
            </button>
          </div>
        </div>
      </div>

      <!-- Loading State -->
      <div
        v-if="!videoTrack"
        class="absolute inset-0 flex items-center justify-center bg-theme-bg-primary">
        <div class="text-center">
          <PhSpinner class="w-8 h-8 text-theme-accent animate-spin mx-auto mb-2" />

          <span class="text-theme-text-muted text-sm">Connecting...</span>
        </div>
      </div>

      <!-- Paused State (for self-view when not hovered) -->
      <div
        v-if="isPausedComputed"
        class="absolute inset-0 flex items-center justify-center bg-black/80 z-10">
        <PhPause v-if="thumb" class="w-5 h-5 text-theme-text-muted" />
        <div v-else class="text-center">
          <PhPause class="w-12 h-12 text-theme-text-muted mx-auto mb-3" />

          <span class="text-theme-text-secondary text-lg font-medium">Paused</span>

          <p class="text-theme-text-muted text-sm mt-1">Hover to view</p>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import {
  ref,
  shallowRef,
  computed,
  watch,
  onMounted,
  onBeforeUnmount,
  onUnmounted,
  useTemplateRef,
} from "vue"
import {
  PhEye,
  PhMonitorPlay,
  PhArrowsOut,
  PhArrowsIn,
  PhCornersIn,
  PhCornersOut,
  PhPictureInPicture,
  PhSpinner,
  PhPause,
  PhSpeakerHigh,
  PhSpeakerLow,
  PhSpeakerNone,
  PhImageBroken,
  PhEyeSlash,
  PhMicrophone,
  PhMicrophoneSlash,
  PhHeadphones,
} from "@phosphor-icons/vue"
import type { ScreenShareQuality } from "@/types"
import type {
  RemoteVideoTrack,
  RemoteAudioTrack,
  LocalVideoTrack,
  LocalAudioTrack,
} from "livekit-client"
import UserAvatar from "@/components/UserAvatar.vue"
import BotBadge from "@/components/badges/BotBadge.vue"
import { useCallStore, useUserProfileStore } from "@/stores"
import { usePictureInPicture } from "@/composables/usePictureInPicture"
import { useMuteDeafenToggle } from "@/composables/useMuteDeafenToggle"

interface Props {
  userId: string
  userNickname: string
  videoTrack: RemoteVideoTrack | LocalVideoTrack | null
  audioTrack: RemoteAudioTrack | LocalAudioTrack | null
  quality: ScreenShareQuality
  connectionState?: string
  // Focus button in the controls: focus this stream, or leave focus (null: no button)
  focusAction?: "focus" | "unfocus" | null
  // Small thumbnail in the call strip: name only, no controls
  thumb?: boolean
  // Own stream only: show a button that moves it out of the stage into the strip
  showHideButton?: boolean
  isSelfView?: boolean
  volume?: number
  fullscreenHost?: HTMLElement | null
  // Fill the parent box exactly (grid layout sizes the tile to the stream's aspect ratio)
  fill?: boolean
  // Own stream only: who is watching it
  viewers?: { id: string; nickname: string }[]
}

const props = withDefaults(defineProps<Props>(), {
  connectionState: "connecting",
  focusAction: null,
  thumb: false,
  showHideButton: false,
  isSelfView: false,
  volume: 80,
  fullscreenHost: null,
  fill: false,
  viewers: () => [],
})

const emit = defineEmits<{
  "toggle-focus": []
  // About to go fullscreen on fullscreenHost: the host should show this stream
  "enter-fullscreen": []
  "hide-self": []
  "aspect-ratio": [ratio: number]
  "volume-change": [volume: number, isScreenShare: boolean]
  unsubscribe: []
  "stop-own-screen-share": []
}>()

const showViewerList = ref(false)
const viewersTitle = computed(() => {
  const names = props.viewers.map((v) => v.nickname)
  if (names.length === 0) return "No one is watching"
  return `Watching: ${names.join(", ")}`
})

const videoElement = useTemplateRef<HTMLVideoElement>("videoElement")
const { toggle: togglePiP, isWindowOpen: isPipWindowOpen } = usePictureInPicture(
  videoElement,
  () => props.videoTrack,
  () => `screen share ${props.userId}`,
)
const videoContainerRef = useTemplateRef<HTMLDivElement>("videoContainerRef")
const isFullscreen = ref(false)
const isHovered = ref(false)
const videoWidth = ref(1920)
const videoHeight = ref(1080)
const localVolume = ref(80)
const previousVolume = ref(80)
const isMuted = ref(false)

// Fullscreen controls state
const fullscreenControlsVisible = ref(true)
let fullscreenControlsTimer: ReturnType<typeof setTimeout> | null = null
const callStore = useCallStore()
const userProfileStore = useUserProfileStore()
const openProfile = (event: Event) => userProfileStore.openFromEvent(props.userId, event)
const { toggleMute: toggleCallMuteState, toggleDeafen: toggleCallDeafenState } =
  useMuteDeafenToggle()
const isCallMuted = computed(() => callStore.isMuted)
const isCallDeafened = computed(() => callStore.isDeafened)

// Track if LiveKit track is attached (for cleanup)
const isLiveKitAttached = ref(false)
// Self-view stream for non-LiveKit tracks
const selfViewStream = ref<MediaStream | null>(null)
// Pending track to attach when element becomes available
const pendingTrack = shallowRef<typeof props.videoTrack>(null)

// Self-view pauses when not hovered
const isPausedComputed = computed(() => {
  return props.isSelfView && !isHovered.value
})

// Handle video metadata loaded / intrinsic size changes (adaptive resolution, the sharer
// switching to a window of another shape) to get actual dimensions
const handleVideoMetadata = () => {
  if (!videoElement.value) return
  const ratioBefore = videoWidth.value / videoHeight.value
  videoWidth.value = videoElement.value.videoWidth || 1920
  videoHeight.value = videoElement.value.videoHeight || 1080
  const ratio = videoWidth.value / videoHeight.value
  emit("aspect-ratio", ratio)
  if (Math.abs(ratio - ratioBefore) > 0.01) {
    console.log(
      `Screen share dimensions for ${props.userId}: ${videoWidth.value}x${videoHeight.value} (ratio: ${ratio.toFixed(2)})`,
    )
  }
}

const handleMouseEnter = () => {
  isHovered.value = true
}

const handleMouseLeave = () => {
  isHovered.value = false
}

const qualityLabels: Record<ScreenShareQuality, string> = {
  fullhd60: "Full HD 60fps",
  adaptive: "Adaptive",
  text: "Text Mode",
}

const qualityLabel = computed(() => qualityLabels[props.quality])

// Compute aspect ratio from actual video dimensions
const videoAspectRatio = computed(() => {
  if (videoHeight.value === 0) return "auto"
  return `${videoWidth.value} / ${videoHeight.value}`
})

// Function to attach track to video element
const attachTrackToElement = async (track: typeof props.videoTrack, element: HTMLVideoElement) => {
  // The PiP window has the stream; the tile gets it back when that closes.
  if (!track || !element || isPipWindowOpen.value) return

  console.log(
    `[AdaptiveStream] Attaching track for ${props.userId}, isSelfView: ${props.isSelfView}`,
  )

  if (props.isSelfView) {
    // For self-view, use MediaStream approach (custom pause/resume support)
    selfViewStream.value = new MediaStream([track.mediaStreamTrack])
    element.srcObject = selfViewStream.value
    try {
      await element.play()
      console.log(`[AdaptiveStream] Self-view playing for ${props.userId}`)
    } catch (error) {
      console.warn(`[AdaptiveStream] Self-view play failed for ${props.userId}:`, error)
    }
  } else {
    // For remote views, use LiveKit attach for adaptive streaming
    try {
      track.attach(element)
      isLiveKitAttached.value = true
      console.log(`[AdaptiveStream] Attached track to ${props.userId}`)

      // Ensure video plays (sometimes attach doesn't auto-play)
      if (element.paused) {
        try {
          await element.play()
          console.log(`[AdaptiveStream] Video playing after attach for ${props.userId}`)
        } catch (playError) {
          console.warn(`[AdaptiveStream] Play after attach failed for ${props.userId}:`, playError)
        }
      }
    } catch (error) {
      console.error(`[AdaptiveStream] Error attaching track to ${props.userId}:`, error)
    }
  }
}

// Watch for track changes
watch(
  () => props.videoTrack,
  async (newTrack, oldTrack) => {
    // Detach old track if it was attached
    if (oldTrack && isLiveKitAttached.value && videoElement.value) {
      try {
        oldTrack.detach(videoElement.value)
        isLiveKitAttached.value = false
        console.log(`[AdaptiveStream] Detached track from ${props.userId}`)
      } catch (error) {
        console.warn(`[AdaptiveStream] Error detaching track from ${props.userId}:`, error)
      }
    }

    // Clear previous self-view stream
    if (selfViewStream.value) {
      selfViewStream.value = null
    }

    if (newTrack && videoElement.value) {
      pendingTrack.value = null
      await attachTrackToElement(newTrack, videoElement.value)
    } else if (newTrack && !videoElement.value) {
      // Track arrived but element not ready - store for later
      pendingTrack.value = newTrack
      console.log(
        `[AdaptiveStream] Track arrived but element not ready for ${props.userId}, storing for later`,
      )
    } else if (!newTrack && videoElement.value) {
      // Clear video element when track is null
      videoElement.value.srcObject = null
      pendingTrack.value = null
      console.log(`[AdaptiveStream] Cleared video element for ${props.userId}`)
    }
  },
)

// While Orbital's PiP window plays the stream, the tile drops its own copy so the
// video is decoded and drawn once, and adaptive stream sizes it for the PiP window.
watch(isPipWindowOpen, (open) => {
  const el = videoElement.value
  if (!el) return
  if (open) {
    if (props.videoTrack && isLiveKitAttached.value) {
      props.videoTrack.detach(el)
      isLiveKitAttached.value = false
    }
    selfViewStream.value = null
    el.srcObject = null
  } else if (props.videoTrack) {
    void attachTrackToElement(props.videoTrack, el)
  }
})

// Actually pause/resume video for self-view
watch(isPausedComputed, (isPaused) => {
  if (!videoElement.value || !props.isSelfView) return

  if (isPaused) {
    videoElement.value.pause()
    console.log(`⏸️ Self-view paused for ${props.userId}`)
  } else {
    videoElement.value.play().catch((error) => {
      console.warn(`Failed to resume self-view for ${props.userId}:`, error)
    })
    console.log(`▶️ Self-view resumed for ${props.userId}`)
  }
})

// Watch for volume prop changes to update local state
watch(
  () => props.volume,
  (newVolume) => {
    if (newVolume !== undefined) {
      localVolume.value = newVolume
    }
  },
  { immediate: true },
)

const toggleFullscreen = async () => {
  const target = props.fullscreenHost ?? videoContainerRef.value
  if (!target) return

  try {
    if (!document.fullscreenElement) {
      if (props.fullscreenHost) emit("enter-fullscreen")
      await target.requestFullscreen()
      isFullscreen.value = true
      showFullscreenControls()
    } else {
      await document.exitFullscreen()
      isFullscreen.value = false
    }
  } catch (error) {
    console.error("Fullscreen error:", error)
  }
}

// Fullscreen controls idle timer
const showFullscreenControls = () => {
  fullscreenControlsVisible.value = true
  if (fullscreenControlsTimer) {
    clearTimeout(fullscreenControlsTimer)
  }
  fullscreenControlsTimer = setTimeout(() => {
    fullscreenControlsVisible.value = false
  }, 3000)
}

const hideFullscreenControls = () => {
  if (fullscreenControlsTimer) {
    clearTimeout(fullscreenControlsTimer)
    fullscreenControlsTimer = null
  }
  fullscreenControlsVisible.value = false
}

const onFullscreenMousemove = () => {
  if (isFullscreen.value) {
    showFullscreenControls()
  }
}

// Mute/Deafen toggles for fullscreen overlay
const toggleCallMute = () => {
  toggleCallMuteState()
}

const toggleCallDeafen = () => {
  toggleCallDeafenState()
}

const handleVolumeChange = () => {
  if (localVolume.value > 0) {
    isMuted.value = false
  }
  emit("volume-change", localVolume.value, true)
}

const toggleMute = () => {
  if (isMuted.value) {
    isMuted.value = false
    localVolume.value = previousVolume.value || 80
    emit("volume-change", localVolume.value, true)
  } else {
    previousVolume.value = localVolume.value
    localVolume.value = 0
    isMuted.value = true
    emit("volume-change", 0, true)
  }
}

// Handle fullscreen change events
const handleFullscreenChange = () => {
  const wasFullscreen = isFullscreen.value
  isFullscreen.value = !!document.fullscreenElement
  if (isFullscreen.value && !wasFullscreen) {
    showFullscreenControls()
  } else if (!isFullscreen.value && wasFullscreen) {
    hideFullscreenControls()
  }
}

onMounted(() => {
  console.log(
    `[AdaptiveStream] Component mounted for ${props.userId}, has track: ${!!props.videoTrack}, has element: ${!!videoElement.value}, pending: ${!!pendingTrack.value}`,
  )

  // If we have a pending track or current track but haven't attached it yet, attach it now
  const trackToAttach = pendingTrack.value || props.videoTrack
  if (trackToAttach && videoElement.value && !isLiveKitAttached.value && !selfViewStream.value) {
    console.log(`[AdaptiveStream] Attaching track in onMounted for ${props.userId}`)
    pendingTrack.value = null
    void attachTrackToElement(trackToAttach, videoElement.value)
  }

  // Check if video already has metadata
  if (videoElement.value && videoElement.value.videoWidth > 0) {
    handleVideoMetadata()
  }

  document.addEventListener("fullscreenchange", handleFullscreenChange)
  document.addEventListener("webkitfullscreenchange", handleFullscreenChange)
})

// Leave fullscreen if our own container is fullscreen. When a host element is fullscreen
// instead, CallLayout decides, so a focus switch doesn't drop fullscreen.
onBeforeUnmount(() => {
  const el = document.fullscreenElement
  if (el && el === videoContainerRef.value) {
    document.exitFullscreen().catch(() => {})
  }
})

onUnmounted(() => {
  document.removeEventListener("fullscreenchange", handleFullscreenChange)
  document.removeEventListener("webkitfullscreenchange", handleFullscreenChange)

  // Detach LiveKit track if attached
  if (props.videoTrack && videoElement.value && isLiveKitAttached.value) {
    props.videoTrack.detach(videoElement.value)
    console.log(`[AdaptiveStream] Detached track from ${props.userId} (unmount)`)
  }

  // Clean up PiP if active
  if (document.pictureInPictureElement === videoElement.value) {
    document.exitPictureInPicture().catch(() => {})
  }
})
</script>
