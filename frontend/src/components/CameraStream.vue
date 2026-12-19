<template>
  <div
    class="camera-stream relative bg-theme-bg-primary rounded-lg overflow-hidden border border-theme-border flex flex-col"
    :class="{ 'w-full h-full': fill }">
    <!-- Video Container -->
    <div
      class="stream-video-container relative flex items-center justify-center bg-black w-full h-full"
      :class="{ 'max-h-[70vh]': !fill }">
      <video
        :id="`camera-${userId}`"
        ref="videoElement"
        class="object-contain max-h-full w-full"
        :class="{ 'scale-x-[-1]': shouldMirror, 'h-full': fill }"
        :style="{ aspectRatio: videoAspectRatio }"
        autoplay
        playsinline
        muted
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

      <!-- Thumbnail in the call strip: name only -->
      <div
        v-if="thumb"
        class="absolute top-0 left-0 right-0 bg-gradient-to-b from-black/70 to-transparent px-2 py-1 flex items-center min-w-0">
        <span class="text-theme-text-primary text-xs font-medium truncate">{{ userNickname }}</span>
      </div>

      <!-- User Info Overlay -->
      <div
        v-else
        class="absolute top-0 left-0 right-0 bg-gradient-to-b from-black/70 to-transparent px-3 py-2">
        <div class="flex items-center justify-between">
          <div class="flex items-center">
            <button
              type="button"
              class="block mr-2 rounded-full"
              :aria-label="`${userNickname} profile`"
              @click.stop="openProfile">
              <UserAvatar :user-id="userId" :size="24" :show-status="false" />
            </button>

            <button
              type="button"
              class="text-theme-text-primary font-medium text-sm truncate max-w-37.5 hover:underline"
              @click.stop="openProfile">
              {{ userNickname }}
            </button>
          </div>

          <!-- Self-view indicator -->
          <div
            v-if="isSelfView"
            class="text-xs text-theme-accent bg-theme-accent/20 px-2 py-0.5 rounded">
            You
          </div>
        </div>
      </div>

      <!-- Controls Overlay -->
      <div
        v-if="showControls && !thumb"
        class="absolute bottom-0 left-0 right-0 bg-gradient-to-t from-black/70 to-transparent px-3 py-2 opacity-0 hover:opacity-100 transition-opacity duration-200">
        <div class="flex items-center justify-end space-x-2">
          <!-- Focus / leave focus (clicking the tile does the same) -->
          <button
            v-if="focusAction"
            type="button"
            class="orb-button orb-button-secondary mr-auto px-2 py-1 bg-theme-bg-tertiary/80 hover:bg-theme-bg-hover rounded-lg text-theme-text-primary text-xs flex items-center transition-colors"
            :title="focusAction === 'focus' ? 'Focus this camera' : 'Back to all streams (Esc)'"
            @click="$emit('toggle-focus')">
            <PhCornersOut v-if="focusAction === 'focus'" class="w-3.5 h-3.5 mr-1" />
            <PhCornersIn v-else class="w-3.5 h-3.5 mr-1" />
            {{ focusAction === "focus" ? "Focus" : "Exit focus" }}
          </button>

          <button
            v-if="showFullscreenButton"
            type="button"
            class="orb-button orb-button-secondary p-1.5 bg-theme-bg-tertiary/80 hover:bg-theme-bg-hover rounded-lg text-theme-text-primary transition-colors"
            :title="isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'"
            @click="toggleFullscreen">
            <PhArrowsOut v-if="!isFullscreen" class="w-3.5 h-3.5" />

            <PhArrowsIn v-else class="w-3.5 h-3.5" />
          </button>

          <button
            v-if="showPipButton"
            type="button"
            class="orb-button orb-button-secondary p-1.5 bg-theme-bg-tertiary/80 hover:bg-theme-bg-hover rounded-lg text-theme-text-primary transition-colors"
            title="Picture in Picture"
            @click="togglePiP">
            <PhPictureInPicture class="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <!-- Loading State -->
      <div
        v-if="!videoTrack"
        class="absolute inset-0 flex items-center justify-center bg-theme-bg-primary">
        <div class="text-center">
          <PhSpinner class="w-6 h-6 text-theme-accent animate-spin mx-auto mb-2" />

          <span class="text-theme-text-muted text-xs">Connecting...</span>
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
  PhArrowsOut,
  PhArrowsIn,
  PhCornersIn,
  PhCornersOut,
  PhPictureInPicture,
  PhSpinner,
} from "@phosphor-icons/vue"
import type { RemoteVideoTrack, LocalVideoTrack } from "livekit-client"
import UserAvatar from "@/components/UserAvatar.vue"
import { useVideoSettingsStore, useUserProfileStore } from "@/stores"
import { usePictureInPicture } from "@/composables/usePictureInPicture"
import { isRearCamera } from "@/utils/camera"

interface Props {
  userId: string
  userNickname: string
  videoTrack: RemoteVideoTrack | LocalVideoTrack | null
  connectionState?: string
  // Focus button in the controls: focus this camera, or leave focus (null: no button)
  focusAction?: "focus" | "unfocus" | null
  // Small thumbnail in the call strip: name only, no controls
  thumb?: boolean
  isSelfView?: boolean
  isCompact?: boolean
  showPipButton?: boolean
  showFullscreenButton?: boolean
  fullscreenHost?: HTMLElement | null
  // Fill the parent box exactly (grid layout sizes the tile to the stream's aspect ratio)
  fill?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  connectionState: "connecting",
  focusAction: null,
  thumb: false,
  isSelfView: false,
  isCompact: false,
  showPipButton: true,
  showFullscreenButton: true,
  fullscreenHost: null,
  fill: false,
})

const emit = defineEmits<{
  "aspect-ratio": [ratio: number]
  "toggle-focus": []
  // About to go fullscreen on fullscreenHost: the host should show this camera
  "enter-fullscreen": []
}>()

const videoElement = useTemplateRef<HTMLVideoElement>("videoElement")
const { toggle: togglePiP, isWindowOpen: isPipWindowOpen } = usePictureInPicture(
  videoElement,
  () => props.videoTrack,
  () => `camera ${props.userId}`,
)
const isFullscreen = ref(false)
const videoWidth = ref(1280)
const videoHeight = ref(720)

const videoSettingsStore = useVideoSettingsStore()
const userProfileStore = useUserProfileStore()
const openProfile = (event: Event) => userProfileStore.openFromEvent(props.userId, event)

const shouldMirror = computed(() => {
  return props.isSelfView && videoSettingsStore.isMirrored && !isRearCamera(props.videoTrack)
})

const showControls = computed(() => props.showFullscreenButton || props.showPipButton)

// Compute aspect ratio from actual video dimensions
const videoAspectRatio = computed(() => {
  if (videoHeight.value === 0) return "auto"
  return `${videoWidth.value} / ${videoHeight.value}`
})

// Track if LiveKit track is attached (for cleanup)
const isLiveKitAttached = ref(false)
// Self-view stream for non-LiveKit tracks
const selfViewStream = ref<MediaStream | null>(null)
// Pending track to attach when element becomes available
const pendingTrack = shallowRef<typeof props.videoTrack>(null)

// Handle video metadata loaded to get actual dimensions
const handleVideoMetadata = () => {
  if (videoElement.value) {
    videoWidth.value = videoElement.value.videoWidth || 1280
    videoHeight.value = videoElement.value.videoHeight || 720
    emit("aspect-ratio", videoWidth.value / videoHeight.value)
  }
}

// Function to attach track to video element
const attachTrackToElement = async (track: typeof props.videoTrack, element: HTMLVideoElement) => {
  // The PiP window has the stream; the tile gets it back when that closes.
  if (!track || !element || isPipWindowOpen.value) return

  if (props.isSelfView) {
    // For self-view, use MediaStream approach (custom pause/resume support)
    selfViewStream.value = new MediaStream([track.mediaStreamTrack])
    element.srcObject = selfViewStream.value
    try {
      await element.play()
    } catch {
      // Silently ignore play errors
    }
  } else {
    // For remote views, use LiveKit attach for adaptive streaming
    try {
      track.attach(element)
      isLiveKitAttached.value = true

      // Ensure video plays (sometimes attach doesn't auto-play)
      if (element.paused) {
        try {
          await element.play()
        } catch {
          // Silently ignore play errors
        }
      }
    } catch (error) {
      console.error(`[CameraStream] Error attaching track to ${props.userId}:`, error)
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
      } catch {
        // Silently ignore detach errors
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
    } else if (!newTrack && videoElement.value) {
      // Clear video element when track is null
      videoElement.value.srcObject = null
      pendingTrack.value = null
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

const toggleFullscreen = async () => {
  const target = props.fullscreenHost ?? videoElement.value
  if (!target) return

  try {
    if (!document.fullscreenElement) {
      if (props.fullscreenHost) emit("enter-fullscreen")
      await target.requestFullscreen()
      isFullscreen.value = true
    } else {
      await document.exitFullscreen()
      isFullscreen.value = false
    }
  } catch (error) {
    console.error("Fullscreen error:", error)
  }
}

// Handle fullscreen change events
const handleFullscreenChange = () => {
  isFullscreen.value = !!document.fullscreenElement
}

onMounted(() => {
  // If we have a pending track or current track but haven't attached it yet, attach it now
  const trackToAttach = pendingTrack.value || props.videoTrack
  if (trackToAttach && videoElement.value && !isLiveKitAttached.value && !selfViewStream.value) {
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

// Leave fullscreen if our own video is fullscreen. When a host element is fullscreen
// instead, CallLayout decides, so a focus switch doesn't drop fullscreen.
onBeforeUnmount(() => {
  const el = document.fullscreenElement
  if (el && el === videoElement.value) {
    document.exitFullscreen().catch(() => {})
  }
})

onUnmounted(() => {
  document.removeEventListener("fullscreenchange", handleFullscreenChange)
  document.removeEventListener("webkitfullscreenchange", handleFullscreenChange)

  // Detach LiveKit track if attached
  if (props.videoTrack && videoElement.value && isLiveKitAttached.value) {
    props.videoTrack.detach(videoElement.value)
  }

  // Clean up PiP if active
  if (document.pictureInPictureElement === videoElement.value) {
    document.exitPictureInPicture().catch(() => {})
  }
})
</script>
