<template>
  <div class="screen-share-area h-full rounded-lg overflow-hidden flex flex-col">
    <!-- Screen Share Content -->
    <div class="p-2 flex-1 min-h-0 flex flex-col">
      <!-- Focus Layout: Main stream (70%) + user panel (30%) side by side -->
      <!-- Desktop: horizontal layout, Mobile: vertical layout -->
      <div v-if="props.layout === 'focus'" class="flex flex-col lg:flex-row h-full gap-2 lg:gap-4">
        <!-- Main focused stream - 80% width on desktop, full width on mobile -->
        <div
          ref="mainStreamAreaRef"
          class="relative flex-1 min-w-0 min-h-0 lg:flex-[8] lg:min-w-48 lg:min-h-48 self-center w-full h-full">
          <!-- Screen Share in main area -->
          <ScreenStream
            v-if="focusedStream?.type === 'screen'"
            :key="focusedStream.userId"
            :user-id="focusedStream.userId"
            :user-nickname="focusedStream.userNickname"
            :video-track="focusedStream.videoTrack"
            :audio-track="focusedStream.audioTrack"
            :quality="focusedStream.quality"
            :connection-state="focusedStream.connectionState"
            :is-focused="true"
            :show-focus-button="false"
            :is-self-view="focusedStream.isSelfView"
            :fullscreen-host="mainStreamAreaRef"
            :volume="getVolumeForUser(focusedStream.userId)"
            @volume-change="handleVolumeChange(focusedStream.userId, $event, true)"
            @unsubscribe="$emit('unsubscribe-screen-share', focusedStream.userId)"
            @stop-own-screen-share="$emit('stop-own-screen-share')" />
          <!-- Available Screen Share Placeholder in main area -->
          <ScreenSharePlaceholder
            v-else-if="focusedPlaceholder"
            :key="focusedPlaceholder.userId"
            :user-id="focusedPlaceholder.userId"
            :user-nickname="focusedPlaceholder.userNickname"
            :quality="focusedPlaceholder.quality"
            :is-focused="true"
            :show-focus-button="false"
            @subscribe="$emit('subscribe-screen-share', focusedPlaceholder.userId)" />
          <!-- Camera in main area -->
          <CameraStream
            v-else-if="focusedStream?.type === 'camera'"
            :key="focusedStream.userId"
            :user-id="focusedStream.userId"
            :user-nickname="focusedStream.userNickname"
            :video-track="focusedStream.videoTrack"
            :connection-state="focusedStream.connectionState"
            :is-focused="true"
            :fullscreen-host="mainStreamAreaRef"
            class="max-w-full"
            :is-self-view="focusedStream.isSelfView" />

          <!-- Floating self-view so the current user always sees themselves when not focused -->
          <Transition name="fade">
            <FloatingSelfView
              v-if="floatingSelfView"
              :position="isFullscreen ? selfViewPositionFullscreen : selfViewPosition"
              :is-fullscreen="isFullscreen"
              :user-id="floatingSelfView.userId"
              :user-nickname="floatingSelfView.userNickname"
              :video-track="floatingSelfView.videoTrack"
              :connection-state="floatingSelfView.connectionState"
              @update:position="onSelfViewPositionUpdate"
              @focus="handleSelfViewFocus" />
          </Transition>
        </div>

        <!-- User panel for participants - 20% width on desktop, below on mobile -->
        <div
          class="flex-none lg:flex-[2] lg:min-w-0 flex flex-row lg:flex-col gap-2 lg:gap-3 overflow-x-auto lg:overflow-y-auto overflow-y-hidden pb-2 lg:pb-0">
          <ParticipantCard
            v-for="participant in allParticipants"
            :key="participant.userId"
            :show-camera-as-main="participantShowCameraAsMainMap[participant.userId]"
            :user-id="participant.userId"
            :user-nickname="participant.userNickname"
            :room-id="props.roomId"
            :screen-share-stream="participant.screenShareStream"
            :camera-stream="participant.cameraStream"
            :screen-share-track="participant.screenShareTrack"
            :camera-track="participant.cameraTrack"
            :initial-volume="participant.initialVolume"
            :is-deafened="participant.isDeafened"
            :is-screen-sharing="participant.isScreenSharing"
            :is-camera-enabled="participant.isCameraEnabled"
            :screen-share-quality="participant.screenShareQuality"
            :is-current-user="participant.isCurrentUser"
            :stats="participant.stats"
            :is-viewing="isParticipantViewingMainStream(participant.userId)"
            :force-audio-mode="
              participant.isCurrentUser ||
              isParticipantViewingMainStream(participant.userId) ||
              (!participant.isScreenSharing && !participant.isCameraEnabled)
            "
            :is-compact="true"
            :has-available-screen-share="isParticipantAvailableScreenShare(participant.userId)"
            class="w-20 lg:w-auto flex-shrink-0 lg:flex-shrink max-h-14"
            @card-click="handleParticipantCardClick(participant.userId)"
            @toggle-view="handleToggleView(participant.userId)"
            @subscribe-screen-share="$emit('subscribe-screen-share', $event)" />
        </div>
      </div>

      <!-- Grid Layout: equal-height tiles that keep each stream's aspect ratio, rows centered.
           Tiles are a flat list of absolutely positioned boxes so re-flowing never remounts a
           stream (which would re-attach its track). -->
      <div v-else class="flex-1 min-h-0 flex flex-col">
        <div
          ref="gridAreaRef"
          class="relative flex-1 min-h-0"
          :class="gridLayout.scroll ? 'overflow-y-auto' : 'overflow-hidden'">
          <div
            class="relative w-full"
            :style="{ height: gridLayout.scroll ? `${gridLayout.contentHeight}px` : '100%' }">
            <div
              v-for="(item, index) in gridItems"
              :key="item.key"
              class="absolute"
              :class="{ 'transition-[left,top,width,height] duration-150 ease-out': gridAnimate }"
              :style="tileStyle(index)">
              <!-- Screen Share -->
              <ScreenStream
                v-if="item.kind === 'screen'"
                :user-id="item.stream.userId"
                :user-nickname="item.stream.userNickname"
                :video-track="item.stream.videoTrack"
                :audio-track="item.stream.audioTrack"
                :quality="item.stream.quality"
                :connection-state="item.stream.connectionState"
                :is-focused="false"
                :show-focus-button="gridItems.length > 1"
                :is-self-view="item.stream.isSelfView"
                :volume="getVolumeForUser(item.stream.userId)"
                :show-hide-button="item.stream.isSelfView"
                fill
                @aspect-ratio="setAspectRatio(item.key, $event)"
                @hide-self="ownScreenHidden = true"
                @make-focused="setFocusedShare(item.stream.userId)"
                @volume-change="handleVolumeChange(item.stream.userId, $event, true)"
                @unsubscribe="$emit('unsubscribe-screen-share', item.stream.userId)"
                @stop-own-screen-share="$emit('stop-own-screen-share')" />
              <!-- Camera -->
              <CameraStream
                v-else-if="item.kind === 'camera'"
                :user-id="item.stream.userId"
                :user-nickname="item.stream.userNickname"
                :video-track="item.stream.videoTrack"
                :connection-state="item.stream.connectionState"
                :is-focused="false"
                :is-self-view="item.stream.isSelfView"
                :is-compact="true"
                fill
                @aspect-ratio="setAspectRatio(item.key, $event)"
                @dblclick="setFocusedShare(item.stream.userId)" />
              <!-- Available screen share (placeholder) -->
              <ScreenSharePlaceholder
                v-else
                :user-id="item.available.userId"
                :user-nickname="item.available.userNickname"
                :quality="item.available.quality"
                :show-focus-button="gridItems.length > 1"
                fill
                @subscribe="$emit('subscribe-screen-share', item.available.userId)"
                @make-focused="setFocusedShare(item.available.userId)" />
            </div>
          </div>
        </div>
        <!-- Own screen share collapsed out of the grid: its own strip so it never covers a tile -->
        <div v-if="ownScreenCollapsed" class="flex-none flex justify-end pt-2">
          <div
            class="flex items-center gap-2 p-1 rounded-full bg-theme-bg-tertiary/90 border border-theme-border shadow-lg">
            <UserAvatar :user-id="props.currentUserId" :size="24" :show-status="false" />
            <PhMonitor class="w-4 h-4 text-theme-text-secondary" />
            <span class="text-sm text-theme-text-secondary">You're sharing</span>
            <button
              type="button"
              class="orb-button orb-button-secondary px-3 py-1 rounded-full bg-theme-bg-hover hover:bg-theme-accent hover:text-theme-text-on-accent text-theme-text-primary text-sm flex items-center gap-1.5 transition-colors"
              title="Show your stream"
              @click="ownScreenHidden = false">
              <PhEye class="w-4 h-4" />
              Show
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onBeforeUnmount, onUnmounted, useTemplateRef } from "vue"
import type { CSSProperties } from "vue"
import ScreenStream from "./ScreenStream.vue"
import ScreenSharePlaceholder from "./ScreenSharePlaceholder.vue"
import CameraStream from "./CameraStream.vue"
import ParticipantCard from "./ParticipantCard.vue"
import FloatingSelfView, { type SelfViewPosition } from "./FloatingSelfView.vue"
import UserAvatar from "./UserAvatar.vue"
import { PhEye, PhMonitor } from "@phosphor-icons/vue"
import { useRoomStore, useUsersStore } from "@/stores"
import { computeStreamGrid } from "@/utils/streamGridLayout"
import type { ScreenShareQuality, User, ConnectionStats } from "@/types"
import type {
  RemoteVideoTrack,
  RemoteAudioTrack,
  LocalVideoTrack,
  LocalAudioTrack,
} from "livekit-client"

const props = defineProps<Props>()

const emit = defineEmits<{
  "update:layout": [layout: "grid" | "focus"]
  "volume-change": [userId: string, volume: number, isScreenShare: boolean]
  "subscribe-screen-share": [userId: string]
  "unsubscribe-screen-share": [userId: string]
  "stop-own-screen-share": []
}>()

const roomStore = useRoomStore()
const usersStore = useUsersStore()

// Handle volume change from ScreenStream
const handleVolumeChange = (userId: string, volume: number, isScreenShare: boolean) => {
  const normalizedId = normalizeUserId(userId)
  // Use -screenshare suffix for screen share audio volume
  const volumeKey = isScreenShare ? `${normalizedId}-screenshare` : normalizedId
  props.remoteStreamVolumes.set(volumeKey, volume)
}

// Cache for MediaStream objects to prevent recreation on every render
const streamCache = ref<Map<string, MediaStream>>(new Map())

interface ScreenShare {
  userId: string
  userNickname: string
  videoTrack: RemoteVideoTrack | LocalVideoTrack | null
  audioTrack: RemoteAudioTrack | LocalAudioTrack | null
  quality: ScreenShareQuality
  connectionState?: string
  isSelfView?: boolean
}

interface ParticipantData {
  userId: string
  userNickname: string
  screenShareStream: MediaStream | null
  cameraStream: MediaStream | null
  // LiveKit tracks to pass for proper streaming
  screenShareTrack?: RemoteVideoTrack | LocalVideoTrack | null
  cameraTrack?: RemoteVideoTrack | LocalVideoTrack | null
  initialVolume?: number
  isDeafened?: boolean
  isScreenSharing?: boolean
  isCameraEnabled?: boolean
  screenShareQuality?: ScreenShareQuality
  isCurrentUser?: boolean
  stats?: ConnectionStats
}

interface CameraStreamData {
  userId: string
  userNickname: string
  videoTrack: RemoteVideoTrack | LocalVideoTrack | null
  connectionState?: string
  isSelfView?: boolean
}

type VideoStreamItem =
  | (ScreenShare & { type: "screen"; sortKey: string })
  | (CameraStreamData & { type: "camera"; sortKey: string })

interface Props {
  screenShares: ScreenShare[]
  availableScreenShares: Array<{
    userId: string
    userNickname: string
    quality: ScreenShareQuality
  }>
  cameraStreams: CameraStreamData[]
  layout: "grid" | "focus"
  users: User[]
  remoteStreamVolumes: Map<string, number>
  userScreenShareStates: Map<string, { isSharing: boolean; quality?: ScreenShareQuality }>
  userCameraStates: Map<string, boolean>
  isDeafened: boolean
  currentUserId: string
  roomId: string
  currentUserIsSharing?: boolean
  currentUserCameraEnabled?: boolean
  getParticipantStats?: (userId: string) => ConnectionStats
}

const localLayout = computed({
  get: () => props.layout,
  set: (value) => emit("update:layout", value),
})
const focusedUserId = ref<string | null>(null)

// Host element for fullscreen - fullscreening this wrapper keeps the floating
// self-view visible on top of the fullscreen stream (same mechanism as the controls)
const mainStreamAreaRef = useTemplateRef<HTMLDivElement>("mainStreamAreaRef")

// Normalize userId using store helper
const normalizeUserId = (userId: string): string => {
  return roomStore.normalizeUserId(userId)
}

// Reactive map for participant showCameraAsMain values
const participantShowCameraAsMainMap = computed(() => {
  const map: Record<string, boolean> = {}
  allParticipants.value.forEach((p) => {
    map[p.userId] = roomStore.getUserShowCameraAsMain(p.userId)
  })
  return map
})

// Get volume for a user (handles -self suffix for self-view)
// For screen share streams, look up the -screenshare key
const getVolumeForUser = (userId: string): number => {
  const normalizedId = normalizeUserId(userId)
  // Screen share audio volume is stored with -screenshare suffix
  return props.remoteStreamVolumes.get(`${normalizedId}-screenshare`) ?? 80
}

// Set initial focus to first available stream (screen share preferred, then camera)
watch(
  [
    () => props.screenShares.length,
    () => props.cameraStreams.length,
    () => props.availableScreenShares.length,
  ],
  ([newScreenLength, newCameraLength, newAvailableLength]) => {
    const hasScreens = newScreenLength > 0
    const hasCameras = newCameraLength > 0
    const hasAvailable = newAvailableLength > 0

    if (!focusedUserId.value) {
      // No focus set yet - pick first available (subscribed screen share preferred, then available)
      if (hasScreens) {
        focusedUserId.value = props.screenShares[0].userId
      } else if (hasCameras) {
        focusedUserId.value = props.cameraStreams[0].userId
      } else if (hasAvailable) {
        focusedUserId.value = props.availableScreenShares[0].userId
      }
    } else if (newScreenLength === 0 && newCameraLength === 0 && !hasAvailable) {
      // All streams removed, clear focus
      focusedUserId.value = null
    } else if (focusedUserId.value) {
      // Check if focused stream still exists
      const screenExists = props.screenShares.find((s) => s.userId === focusedUserId.value)
      const cameraExists = props.cameraStreams.find((c) => c.userId === focusedUserId.value)
      const availableExists = props.availableScreenShares.find(
        (a) => a.userId === focusedUserId.value,
      )

      if (!screenExists && !cameraExists && !availableExists) {
        // Focused stream stopped - pick next available
        if (hasScreens) {
          focusedUserId.value = props.screenShares[0]?.userId || null
        } else if (hasCameras) {
          focusedUserId.value = props.cameraStreams[0]?.userId || null
        } else if (hasAvailable) {
          focusedUserId.value = props.availableScreenShares[0]?.userId || null
        } else {
          focusedUserId.value = null
        }
      }
    }
  },
  { immediate: true },
)

// Get the currently focused stream (either screen share or camera)
const focusedStream = computed((): VideoStreamItem | null => {
  if (!focusedUserId.value) {
    // No focus set - return first available (screen share preferred)
    if (props.screenShares.length > 0) {
      const share = props.screenShares[0]
      return { ...share, type: "screen" as const, sortKey: `${share.userId}-0` }
    }
    if (props.cameraStreams.length > 0) {
      const camera = props.cameraStreams[0]
      return { ...camera, type: "camera" as const, sortKey: `${camera.userId}-1` }
    }
    return null
  }

  // Check if focused user has both screen share and camera
  const screenShare = props.screenShares.find((s) => s.userId === focusedUserId.value)
  const camera = props.cameraStreams.find((c) => c.userId === focusedUserId.value)

  if (screenShare && camera) {
    // User has both - check which one should be shown as main
    const showCamera = roomStore.getUserShowCameraAsMain(focusedUserId.value)
    if (showCamera) {
      return { ...camera, type: "camera" as const, sortKey: `${camera.userId}-1` }
    } else {
      return { ...screenShare, type: "screen" as const, sortKey: `${screenShare.userId}-0` }
    }
  } else if (screenShare) {
    return { ...screenShare, type: "screen" as const, sortKey: `${screenShare.userId}-0` }
  } else if (camera) {
    return { ...camera, type: "camera" as const, sortKey: `${camera.userId}-1` }
  }

  // Focused stream not found - return first available
  if (props.screenShares.length > 0) {
    const share = props.screenShares[0]
    return { ...share, type: "screen" as const, sortKey: `${share.userId}-0` }
  }
  if (props.cameraStreams.length > 0) {
    const cam = props.cameraStreams[0]
    return { ...cam, type: "camera" as const, sortKey: `${cam.userId}-1` }
  }

  return null
})

// Get the focused placeholder (available but not subscribed screen share)
const focusedPlaceholder = computed(() => {
  if (focusedStream.value) return null
  if (props.availableScreenShares.length > 0) {
    return props.availableScreenShares[0]
  }
  return null
})

// Floating self-view (PiP) so the current user always sees themselves when their camera isn't focused.
// Position is tracked separately for normal and fullscreen modes so that dragging in fullscreen
// never moves the view out of bounds when fullscreen is exited.
const selfViewPosition = ref<SelfViewPosition | null>(null)
const selfViewPositionFullscreen = ref<SelfViewPosition | null>(null)

// Track whether the main stream area is currently the fullscreen element
const isFullscreen = ref(false)
// The stream that is shown fullscreen. The host wrapper outlives its streams (and this component
// is only hidden with v-show), so the browser never leaves fullscreen on its own when it ends.
let fullscreenStream: Pick<VideoStreamItem, "type" | "userId"> | null = null
const onFullscreenChange = () => {
  isFullscreen.value = document.fullscreenElement === mainStreamAreaRef.value
  fullscreenStream = isFullscreen.value ? focusedStream.value : null
}
document.addEventListener("fullscreenchange", onFullscreenChange)
onUnmounted(() => document.removeEventListener("fullscreenchange", onFullscreenChange))

const exitHostFullscreen = () => {
  if (mainStreamAreaRef.value && document.fullscreenElement === mainStreamAreaRef.value) {
    document.exitFullscreen().catch(() => {})
  }
}

const streamExists = (stream: Pick<VideoStreamItem, "type" | "userId">): boolean => {
  const list = stream.type === "screen" ? props.screenShares : props.cameraStreams
  return list.some((s) => s.userId === stream.userId && !!s.videoTrack)
}

// Leave fullscreen when the stream being watched ends (or the viewer unsubscribes). A deliberate
// focus switch while fullscreen (self-view "focus") keeps it: the previous stream still exists.
watch(
  () => [props.screenShares, props.cameraStreams, focusedStream.value] as const,
  () => {
    if (!isFullscreen.value || !fullscreenStream) return
    if (!streamExists(fullscreenStream)) {
      fullscreenStream = null
      exitHostFullscreen()
    } else {
      fullscreenStream = focusedStream.value
    }
  },
)

onBeforeUnmount(exitHostFullscreen)

const onSelfViewPositionUpdate = (value: SelfViewPosition) => {
  if (isFullscreen.value) {
    selfViewPositionFullscreen.value = value
  } else {
    selfViewPosition.value = value
  }
}

const floatingSelfView = computed((): CameraStreamData | null => {
  if (props.layout !== "focus") return null
  const self = props.cameraStreams.find((c) => c.isSelfView && c.userId === props.currentUserId)
  if (!self?.videoTrack) return null
  const focused = focusedStream.value
  if (focused?.type === "camera" && focused.isSelfView && focused.userId === props.currentUserId) {
    return null
  }
  return self
})

// Maximize the self-view: ensure the current user's camera (not their screen share) becomes the main stream
const handleSelfViewFocus = () => {
  roomStore.setUserShowCameraAsMain(props.currentUserId, true)
  setFocusedShare(props.currentUserId)
}

// Check if a participant's stream is currently being viewed in the main area
const isParticipantViewingMainStream = (userId: string): boolean => {
  if (!focusedStream.value) return false
  return userId === focusedStream.value.userId || userId + "-self" === focusedStream.value.userId
}

// Check if a participant has an available (not subscribed) screen share
const isParticipantAvailableScreenShare = (userId: string): boolean => {
  const normalizedId = normalizeUserId(userId)
  return props.availableScreenShares.some((s) => normalizeUserId(s.userId) === normalizedId)
}

// Combine screen shares and cameras, sorted by user ID to keep same user's streams together
// Screen shares come before cameras for the same user
const sortedVideoStreams = computed((): VideoStreamItem[] => {
  const screenItems: VideoStreamItem[] = props.screenShares.map((share) => ({
    ...share,
    type: "screen" as const,
    sortKey: `${share.userId.replace("-self", "")}-0`,
  }))

  const cameraItems: VideoStreamItem[] = props.cameraStreams.map((camera) => ({
    ...camera,
    type: "camera" as const,
    sortKey: `${camera.userId.replace("-self", "")}-1`,
  }))

  return [...screenItems, ...cameraItems].sort((a, b) => a.sortKey.localeCompare(b.sortKey))
})

// Grid layout: streams in user order, then placeholders for available-but-unwatched shares
type AvailableScreenShare = Props["availableScreenShares"][number]
type GridItem =
  | { key: string; kind: "screen"; stream: ScreenShare }
  | { key: string; kind: "camera"; stream: CameraStreamData }
  | { key: string; kind: "placeholder"; available: AvailableScreenShare }

const GRID_GAP = 16
const DEFAULT_ASPECT_RATIO = 16 / 9

// The current user can collapse their own screen share out of the grid into a small chip.
// Only for the current share: ScreenShareArea is never unmounted (VoiceCallView uses v-show),
// so the flag resets when the share ends (stop sharing or leaving the call).
const ownScreenHidden = ref(false)
const ownScreenShare = computed(() => props.screenShares.find((s) => s.isSelfView) ?? null)
watch(
  () => !!ownScreenShare.value,
  (hasShare) => {
    if (!hasShare) ownScreenHidden.value = false
  },
)
const ownScreenCollapsed = computed(() => ownScreenHidden.value && !!ownScreenShare.value)

const gridItems = computed((): GridItem[] => [
  ...sortedVideoStreams.value
    .filter((item) => !(ownScreenCollapsed.value && item.type === "screen" && item.isSelfView))
    .map((item): GridItem => {
      const key = `${item.type}-${item.userId}`
      return item.type === "screen"
        ? { key, kind: "screen", stream: item }
        : { key, kind: "camera", stream: item }
    }),
  ...props.availableScreenShares.map((available): GridItem => ({
    key: `placeholder-${available.userId}`,
    kind: "placeholder",
    available,
  })),
])

// Real aspect ratio per tile, reported by the stream once its video metadata is known
const aspectRatios = ref(new Map<string, number>())
const setAspectRatio = (key: string, ratio: number) => {
  if (!Number.isFinite(ratio) || ratio <= 0) return
  // Adaptive streams change resolution but rarely shape; ignore rounding noise
  if (Math.abs((aspectRatios.value.get(key) ?? 0) - ratio) < 0.01) return
  aspectRatios.value.set(key, ratio)
}

// Grid area size. Zero sizes (the call view hidden with v-show) are ignored so the tiles keep
// their last layout and stay mounted.
const gridAreaRef = useTemplateRef<HTMLDivElement>("gridAreaRef")
const gridSize = ref({ width: 0, height: 0 })
// Animate re-flows only after the first real measurement, so tiles don't grow in from 0x0
const gridAnimate = ref(false)
let gridResizeObserver: ResizeObserver | null = null
watch(
  gridAreaRef,
  (el) => {
    gridResizeObserver?.disconnect()
    gridResizeObserver = null
    gridAnimate.value = false
    if (!el) return
    gridResizeObserver = new ResizeObserver(([entry]) => {
      const width = Math.floor(entry.contentRect.width)
      const height = Math.floor(entry.contentRect.height)
      if (width === 0 || height === 0) return
      gridSize.value = { width, height }
      if (!gridAnimate.value) requestAnimationFrame(() => (gridAnimate.value = true))
    })
    gridResizeObserver.observe(el)
  },
  { immediate: true },
)
onUnmounted(() => gridResizeObserver?.disconnect())

const gridLayout = computed(() =>
  computeStreamGrid(
    gridItems.value.map((item) => aspectRatios.value.get(item.key) ?? DEFAULT_ASPECT_RATIO),
    gridSize.value.width,
    gridSize.value.height,
    GRID_GAP,
  ),
)

const tileStyle = (index: number): CSSProperties => {
  const tile = gridLayout.value.tiles[index]
  // Not measured yet: keep the stream mounted but invisible
  if (!tile) return { left: "0px", top: "0px", width: "0px", height: "0px", visibility: "hidden" }
  return {
    left: `${tile.x}px`,
    top: `${tile.y}px`,
    width: `${tile.w}px`,
    height: `${tile.h}px`,
  }
}

// Get track SID for cache key
const getTrackKey = (userId: string, videoTrack: { sid?: string } | null): string => {
  return `${userId}:${videoTrack?.sid || "none"}`
}

// Build participant data for all users
const allParticipants = computed((): ParticipantData[] => {
  const currentCacheKeys = new Set<string>()

  const result = props.users.map((user) => {
    // Look for screen share by user id - for current user also check for '-self' suffix (self-view)
    let screenShare = props.screenShares.find((s) => s.userId === user.id)
    let camera = props.cameraStreams.find((c) => c.userId === user.id)
    const isCurrentUser = user.id === props.currentUserId

    // For current user, also check for self-view (userId + '-self')
    if (isCurrentUser && !screenShare) {
      screenShare = props.screenShares.find((s) => s.userId === user.id + "-self")
    }
    if (isCurrentUser && !camera) {
      camera = props.cameraStreams.find((c) => c.userId === user.id + "-self")
    }

    // For current user, use props; for others, use state maps
    const isScreenSharing = isCurrentUser
      ? props.currentUserIsSharing || false
      : props.userScreenShareStates.get(user.id)?.isSharing || false
    const isCameraEnabled = isCurrentUser
      ? props.currentUserCameraEnabled || false
      : props.userCameraStates.get(user.id) || false

    // Create or retrieve cached MediaStream from tracks for sidebar preview (ParticipantCard)
    let screenShareStream: MediaStream | null = null
    if (screenShare?.videoTrack) {
      const cacheKey = getTrackKey(user.id, screenShare.videoTrack)
      currentCacheKeys.add(cacheKey)

      const cachedStream = streamCache.value.get(cacheKey)
      if (cachedStream) {
        // Use cached stream - check if still valid
        if (cachedStream.getVideoTracks().length > 0 && cachedStream.getVideoTracks()[0].enabled) {
          screenShareStream = cachedStream
        } else {
          // Track disabled - create fresh
          const tracks: MediaStreamTrack[] = [screenShare.videoTrack.mediaStreamTrack]
          if (screenShare.audioTrack) {
            tracks.push(screenShare.audioTrack.mediaStreamTrack)
          }
          screenShareStream = new MediaStream(tracks)
          streamCache.value.set(cacheKey, screenShareStream)
        }
      } else {
        // Create new MediaStream and cache it
        const tracks: MediaStreamTrack[] = [screenShare.videoTrack.mediaStreamTrack]
        if (screenShare.audioTrack) {
          tracks.push(screenShare.audioTrack.mediaStreamTrack)
        }
        screenShareStream = new MediaStream(tracks)
        streamCache.value.set(cacheKey, screenShareStream)
      }
    }

    // Create camera stream
    let cameraStream: MediaStream | null = null
    if (camera?.videoTrack) {
      const cacheKey = getTrackKey(user.id + "-camera", camera.videoTrack)
      currentCacheKeys.add(cacheKey)

      const cachedStream = streamCache.value.get(cacheKey)
      if (cachedStream) {
        // Use cached stream - check if still valid
        if (cachedStream.getVideoTracks().length > 0 && cachedStream.getVideoTracks()[0].enabled) {
          cameraStream = cachedStream
        } else {
          // Track disabled - create fresh
          cameraStream = new MediaStream([camera.videoTrack.mediaStreamTrack])
          streamCache.value.set(cacheKey, cameraStream)
        }
      } else {
        cameraStream = new MediaStream([camera.videoTrack.mediaStreamTrack])
        streamCache.value.set(cacheKey, cameraStream)
      }
    }

    return {
      userId: user.id,
      userNickname: usersStore.nameOf(user.id, user.nickname || "Unknown"),
      screenShareStream,
      cameraStream,
      initialVolume: props.remoteStreamVolumes.get(user.id) || 80,
      isDeafened: props.isDeafened,
      isScreenSharing,
      isCameraEnabled,
      screenShareQuality: props.userScreenShareStates.get(user.id)?.quality,
      isCurrentUser,
      // Pass LiveKit tracks for sidebar streaming
      screenShareTrack: screenShare?.videoTrack || null,
      cameraTrack: camera?.videoTrack || null,
      stats: props.getParticipantStats?.(user.id),
    }
  })

  // Clean up cached streams that are no longer needed
  for (const [key] of streamCache.value) {
    if (!currentCacheKeys.has(key)) {
      streamCache.value.delete(key)
    }
  }

  return result
})

// Handle toggle view from ParticipantCard when user clicks to switch between camera/screen
const handleToggleView = (userId: string) => {
  const currentValue = roomStore.getUserShowCameraAsMain(userId)
  roomStore.setUserShowCameraAsMain(userId, !currentValue)
}

// Handle ParticipantCard click - just set focus (toggle handled separately via toggle-view)
const handleParticipantCardClick = (userId: string) => {
  setFocusedShare(userId)
}

const setFocusedShare = (userId: string) => {
  focusedUserId.value = userId
  // Switch to focus layout when user clicks on a participant
  if (props.layout === "grid") {
    localLayout.value = "focus"
  }
}

// Cleanup on unmount
onUnmounted(() => {
  streamCache.value.clear()
})
</script>

<style scoped>
.screen-share-area {
  /* Uses flex layout to fit available space */
}

.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.15s ease;
}

.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}
</style>

<style>
/* When the main stream area is fullscreened, let the stream fill the whole screen
   instead of being capped at 70vh (which left empty space at the bottom). */
:fullscreen .screen-stream,
:fullscreen .camera-stream {
  height: 100%;
}

:fullscreen .screen-stream .stream-video-container,
:fullscreen .camera-stream .stream-video-container {
  height: 100%;
  max-height: 100vh;
}
</style>
