<template>
  <div class="call-layout flex flex-1 min-h-0 flex-col">
    <!-- Nobody has video: the plain grid of avatar cards -->
    <UserGrid
      v-show="!hasVideo"
      :users="users"
      :user-screen-share-states="userScreenShareStates"
      :is-visible="!hasVideo"
      :get-participant-stats="getParticipantStats" />

    <!-- Someone has video: a stage of video tiles over a strip of thumbnails and avatar cards.
         Every tile is rendered once, by key, and only its position changes, so moving it between
         stage and strip never remounts a stream (which would re-attach its track). The layer is
         also the fullscreen element. -->
    <div
      v-show="hasVideo"
      ref="layerRef"
      class="orb-voice-stage relative flex-1 min-h-0 m-4 overflow-hidden"
      :class="{ 'bg-black': isFullscreen }"
      data-testid="call-stage">
      <div
        v-for="tile in tiles"
        :key="tile.key"
        class="absolute"
        :class="[
          { 'transition-[left,top,width,height] duration-150 ease-out': animate },
          tileCursor(tile.key),
        ]"
        :style="tileStyle(tile.key)"
        :data-focused="focusedKey === tile.key || undefined"
        :data-thumb="isThumb(tile.key) || undefined"
        :data-testid="`call-tile-${tile.kind}`"
        @click="onTileClick(tile.key, $event)">
        <ScreenStream
          v-if="tile.kind === 'screen'"
          :user-id="tile.stream.userId"
          :user-nickname="tile.stream.userNickname"
          :video-track="tile.stream.videoTrack"
          :audio-track="tile.stream.audioTrack"
          :quality="tile.stream.quality"
          :connection-state="tile.stream.connectionState"
          :is-self-view="tile.stream.isSelfView"
          :volume="getScreenShareVolume(tile.stream.userId)"
          :viewers="tile.stream.isSelfView ? screenViewers : undefined"
          :thumb="isThumb(tile.key)"
          :focus-action="focusActionFor(tile.key)"
          :show-hide-button="!!tile.stream.isSelfView && hasOtherTiles"
          :fullscreen-host="layerRef"
          fill
          @aspect-ratio="setAspectRatio(tile.key, $event)"
          @toggle-focus="toggleFocus(tile.key)"
          @enter-fullscreen="enterFullscreen(tile.key)"
          @hide-self="hideOwnScreen"
          @volume-change="handleScreenShareVolume(tile.stream.userId, $event)"
          @unsubscribe="$emit('unsubscribe-screen-share', tile.stream.userId)"
          @stop-own-screen-share="$emit('stop-own-screen-share')" />
        <CameraStream
          v-else-if="tile.kind === 'camera'"
          :user-id="tile.stream.userId"
          :user-nickname="tile.stream.userNickname"
          :video-track="tile.stream.videoTrack"
          :connection-state="tile.stream.connectionState"
          :is-self-view="tile.stream.isSelfView"
          :thumb="isThumb(tile.key)"
          :focus-action="focusActionFor(tile.key)"
          :fullscreen-host="layerRef"
          fill
          @aspect-ratio="setAspectRatio(tile.key, $event)"
          @toggle-focus="toggleFocus(tile.key)"
          @enter-fullscreen="enterFullscreen(tile.key)" />
        <ScreenSharePlaceholder
          v-else
          :user-id="tile.available.userId"
          :user-nickname="tile.available.userNickname"
          :quality="tile.available.quality"
          :thumb="isThumb(tile.key)"
          :focus-action="focusActionFor(tile.key)"
          fill
          @subscribe="$emit('subscribe-screen-share', tile.available.userId)"
          @toggle-focus="toggleFocus(tile.key)" />
      </div>

      <!-- Strip: thumbnails (positioned above, from the same layout) + avatar cards -->
      <div
        v-if="layout.strip.h > 0"
        class="orb-voice-strip absolute flex items-center"
        :style="rectStyle(layout.strip)"
        :data-collapsed="stripCollapsed || undefined"
        data-testid="call-strip">
        <template v-if="!stripCollapsed">
          <div class="flex-none h-full" :style="{ width: `${layout.cardsArea.x}px` }" />
          <div
            class="flex-1 min-w-0 h-full flex items-center gap-2 overflow-x-auto overflow-y-hidden">
            <ParticipantCard
              v-for="user in stripUsers"
              :key="user.id"
              :user-id="user.id"
              :user-nickname="usersStore.nameOf(user.id, user.nickname || 'Unknown')"
              :room-id="roomId"
              :is-screen-sharing="isUserSharing(user.id)"
              :is-camera-enabled="isUserCameraOn(user.id)"
              :is-current-user="user.id === currentUserId"
              :stats="getParticipantStats?.(user.id)"
              is-compact
              class="flex-none"
              :style="{ width: `${cardSize}px`, height: `${cardSize}px` }" />
          </div>
          <button
            type="button"
            class="orb-button orb-button-ghost flex-none ml-2 w-8 h-8 flex items-center justify-center rounded-lg text-theme-text-muted hover:text-theme-text-primary hover:bg-theme-bg-hover transition-colors"
            title="Collapse"
            aria-label="Collapse the participant bar"
            data-testid="call-strip-toggle"
            @click="setStripCollapsed(true)">
            <PhCaretDown class="w-4 h-4" />
          </button>
        </template>

        <!-- Collapsed: one thin bar -->
        <button
          v-else
          type="button"
          class="h-full flex items-center gap-2 px-2 rounded-lg text-theme-text-secondary hover:text-theme-text-primary hover:bg-theme-bg-hover transition-colors"
          title="Show participants"
          aria-label="Expand the participant bar"
          data-testid="call-strip-toggle"
          @click="setStripCollapsed(false)">
          <PhCaretUp class="w-4 h-4 flex-none" />
          <span class="flex -space-x-2">
            <UserAvatar
              v-for="user in users.slice(0, 5)"
              :key="user.id"
              :user-id="user.id"
              :size="24"
              :show-status="false"
              class="ring-2 ring-theme-bg-primary rounded-full" />
          </span>
          <span class="text-sm whitespace-nowrap">
            {{ users.length }} in call<template v-if="thumbTiles.length > 0">
              · {{ thumbTiles.length }} more {{ thumbTiles.length === 1 ? "stream" : "streams" }}
            </template>
          </span>
        </button>
      </div>

      <!-- Fullscreen shows one stream: keep your own camera in view on top of it -->
      <Transition name="fade">
        <FloatingSelfView
          v-if="fullscreenSelfView"
          :position="selfViewPosition"
          :is-fullscreen="true"
          :user-id="fullscreenSelfView.stream.userId"
          :user-nickname="fullscreenSelfView.stream.userNickname"
          :video-track="fullscreenSelfView.stream.videoTrack"
          :connection-state="fullscreenSelfView.stream.connectionState"
          @update:position="selfViewPosition = $event"
          @focus="focus(fullscreenSelfView.key)" />
      </Transition>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, onUnmounted, ref, useTemplateRef, watch } from "vue"
import type { CSSProperties } from "vue"
import { PhCaretDown, PhCaretUp } from "@phosphor-icons/vue"
import ScreenStream from "@/components/ScreenStream.vue"
import CameraStream from "@/components/CameraStream.vue"
import ScreenSharePlaceholder from "@/components/ScreenSharePlaceholder.vue"
import ParticipantCard from "@/components/ParticipantCard.vue"
import UserGrid from "@/components/UserGrid.vue"
import UserAvatar from "@/components/UserAvatar.vue"
import FloatingSelfView, { type SelfViewPosition } from "@/components/FloatingSelfView.vue"
import { useRoomStore, useUsersStore } from "@/stores"
import {
  useCallTiles,
  type AvailableShareTileData,
  type CallTile,
  type CameraTileData,
  type ScreenShareTileData,
} from "@/composables/useCallTiles"
import {
  computeCallLayout,
  STRIP_PADDING,
  type GridTile,
  type Rect,
} from "@/utils/streamGridLayout"
import type { ConnectionStats, ScreenShareQuality, User } from "@/types"

interface Props {
  screenShares: ScreenShareTileData[]
  availableScreenShares: AvailableShareTileData[]
  cameraStreams: CameraTileData[]
  users: User[]
  remoteStreamVolumes: Map<string, number>
  userScreenShareStates: Map<string, { isSharing: boolean; quality?: ScreenShareQuality }>
  userCameraStates: Map<string, boolean>
  currentUserId: string
  roomId: string
  currentUserIsSharing?: boolean
  currentUserCameraEnabled?: boolean
  getParticipantStats?: (userId: string) => ConnectionStats
  isMobile?: boolean
  /** Who watches the current user's own screen share (user ids). */
  screenViewerIds?: string[]
}

const props = withDefaults(defineProps<Props>(), {
  currentUserIsSharing: false,
  currentUserCameraEnabled: false,
  getParticipantStats: undefined,
  isMobile: false,
  screenViewerIds: () => [],
})

const emit = defineEmits<{
  "subscribe-screen-share": [userId: string]
  "unsubscribe-screen-share": [userId: string]
  "stop-own-screen-share": []
  /** Height the strip takes at the bottom (0 without one), for overlays that sit above it */
  "strip-height": [px: number]
}>()

const roomStore = useRoomStore()
const usersStore = useUsersStore()

const {
  tiles,
  hasVideo,
  stageTiles,
  thumbTiles,
  stripUsers,
  focusedKey,
  toggleFocus: toggleTileFocus,
  focus,
  clearFocus,
  hideOwnScreen,
} = useCallTiles({
  screenShares: () => props.screenShares,
  cameraStreams: () => props.cameraStreams,
  availableScreenShares: () => props.availableScreenShares,
  users: () => props.users,
})

const hasOtherTiles = computed(() => tiles.value.length > 1)

// Viewers of our own share, with names (they are in the call, so in `users`).
const screenViewers = computed(() =>
  props.screenViewerIds.map((id) => ({
    id,
    nickname: props.users.find((u) => u.id === id)?.nickname ?? "Someone",
  })),
)

// --- Screen share audio volume (stored under "<user>-screenshare") ---

const getScreenShareVolume = (userId: string): number =>
  props.remoteStreamVolumes.get(`${roomStore.normalizeUserId(userId)}-screenshare`) ?? 80

const handleScreenShareVolume = (userId: string, volume: number) => {
  props.remoteStreamVolumes.set(`${roomStore.normalizeUserId(userId)}-screenshare`, volume)
}

// --- Strip cards ---

const isUserSharing = (userId: string): boolean =>
  userId === props.currentUserId
    ? props.currentUserIsSharing
    : props.userScreenShareStates.get(userId)?.isSharing || false

const isUserCameraOn = (userId: string): boolean =>
  userId === props.currentUserId
    ? props.currentUserCameraEnabled
    : props.userCameraStates.get(userId) || false

// Collapsed strip is a device preference, like the in-call tree
const STRIP_COLLAPSED_KEY = "orbital_call_strip_collapsed"
const readStripCollapsed = (): boolean => {
  try {
    return localStorage.getItem(STRIP_COLLAPSED_KEY) === "1"
  } catch {
    return false
  }
}
const stripCollapsed = ref(readStripCollapsed())
const setStripCollapsed = (value: boolean) => {
  stripCollapsed.value = value
  try {
    localStorage.setItem(STRIP_COLLAPSED_KEY, value ? "1" : "0")
  } catch {
    // storage unavailable; keep it for this session
  }
}

// --- Measuring and layout ---

const layerRef = useTemplateRef<HTMLDivElement>("layerRef")
// Zero sizes (the call view hidden with v-show) are ignored so tiles keep their last layout
const size = ref({ width: 0, height: 0 })
// Animate re-flows only after the first real measurement, so tiles don't grow in from 0x0
const animate = ref(false)
let resizeObserver: ResizeObserver | null = null
watch(
  layerRef,
  (el) => {
    resizeObserver?.disconnect()
    resizeObserver = null
    animate.value = false
    if (!el) return
    resizeObserver = new ResizeObserver(([entry]) => {
      const width = Math.floor(entry.contentRect.width)
      const height = Math.floor(entry.contentRect.height)
      if (width === 0 || height === 0) return
      size.value = { width, height }
      if (!animate.value) requestAnimationFrame(() => (animate.value = true))
    })
    resizeObserver.observe(el)
  },
  { immediate: true },
)
onUnmounted(() => resizeObserver?.disconnect())

const DEFAULT_ASPECT_RATIO = 16 / 9
// Real aspect ratio per tile, reported by the stream once its video metadata is known
const aspectRatios = ref(new Map<string, number>())
const setAspectRatio = (key: string, ratio: number) => {
  if (!Number.isFinite(ratio) || ratio <= 0) return
  // Adaptive streams change resolution but rarely shape; ignore rounding noise
  if (Math.abs((aspectRatios.value.get(key) ?? 0) - ratio) < 0.01) return
  aspectRatios.value.set(key, ratio)
}
const ratioOf = (tile: CallTile) => aspectRatios.value.get(tile.key) ?? DEFAULT_ASPECT_RATIO

const isFullscreen = ref(false)

const layout = computed(() =>
  computeCallLayout({
    width: size.value.width,
    height: size.value.height,
    stageRatios: stageTiles.value.map(ratioOf),
    thumbRatios: thumbTiles.value.map(ratioOf),
    hasCards: stripUsers.value.length > 0,
    stripCollapsed: stripCollapsed.value,
    fullscreen: isFullscreen.value,
    compact: props.isMobile,
  }),
)

const cardSize = computed(() => Math.max(0, layout.value.strip.h - 2 * STRIP_PADDING))

const stageIndex = computed(() => new Map(stageTiles.value.map((t, i) => [t.key, i])))
const thumbIndex = computed(() => new Map(thumbTiles.value.map((t, i) => [t.key, i])))

const isThumb = (key: string) => thumbIndex.value.has(key)

const rectStyle = (r: Rect): CSSProperties => ({
  left: `${r.x}px`,
  top: `${r.y}px`,
  width: `${r.w}px`,
  height: `${r.h}px`,
})

const tileRect = (key: string): GridTile | null => {
  const s = stageIndex.value.get(key)
  if (s !== undefined) return layout.value.stageTiles[s] ?? null
  const t = thumbIndex.value.get(key)
  if (t !== undefined) return layout.value.thumbs[t] ?? null
  return null
}

const tileStyle = (key: string): CSSProperties => {
  const rect = tileRect(key)
  // Not measured yet, or hidden (collapsed strip, fullscreen): keep the stream mounted but
  // invisible. A 0x0 element also lets adaptive streaming pause the video.
  if (!rect) {
    return {
      left: "0px",
      top: "0px",
      width: "0px",
      height: "0px",
      visibility: "hidden",
      pointerEvents: "none",
    }
  }
  return rectStyle(rect)
}

watch(
  () => (hasVideo.value ? layout.value.strip.h : 0),
  (px) => emit("strip-height", px),
  { immediate: true },
)

// --- Focus ---

const focusActionFor = (key: string): "focus" | "unfocus" | null => {
  if (!hasOtherTiles.value || isThumb(key) || isFullscreen.value) return null
  return focusedKey.value === key ? "unfocus" : "focus"
}

const tileCursor = (key: string): string => {
  if (!hasOtherTiles.value) return ""
  if (isThumb(key)) return "cursor-pointer"
  return focusedKey.value === key ? "cursor-zoom-out" : "cursor-zoom-in"
}

const toggleFocus = (key: string) => {
  if (!hasOtherTiles.value) return
  toggleTileFocus(key)
}

// Clicking a tile focuses it (or leaves focus); its own controls keep their clicks
const INTERACTIVE = "button, a, input, select, textarea, label, [role='button']"
const onTileClick = (key: string, event: MouseEvent) => {
  if ((event.target as Element | null)?.closest(INTERACTIVE)) return
  if (isFullscreen.value) return
  if (isThumb(key)) focus(key)
  else toggleFocus(key)
}

// Esc leaves focus, unless something else (a dialog, an input) already used it
const onKeydown = (event: KeyboardEvent) => {
  if (event.key !== "Escape" || event.defaultPrevented || !focusedKey.value) return
  if (document.fullscreenElement) return
  if (!layerRef.value || layerRef.value.offsetWidth === 0) return
  const target = event.target as HTMLElement | null
  if (target?.closest("input, textarea, select, [contenteditable='true']")) return
  event.preventDefault()
  clearFocus()
}
onMounted(() => window.addEventListener("keydown", onKeydown))
onUnmounted(() => window.removeEventListener("keydown", onKeydown))

// --- Fullscreen: the layer goes fullscreen and shows the focused stream alone ---

const exitLayerFullscreen = () => {
  if (layerRef.value && document.fullscreenElement === layerRef.value) {
    document.exitFullscreen().catch(() => {})
  }
}

// Focus before going fullscreen, restored afterwards: fullscreen from the plain grid
// returns to the plain grid
let focusBeforeFullscreen: string | null = null
const enterFullscreen = (key: string) => {
  focusBeforeFullscreen = focusedKey.value
  focus(key)
}

const onFullscreenChange = () => {
  const wasFullscreen = isFullscreen.value
  isFullscreen.value = !!layerRef.value && document.fullscreenElement === layerRef.value
  if (wasFullscreen && !isFullscreen.value) {
    if (focusBeforeFullscreen) focus(focusBeforeFullscreen)
    else clearFocus()
    focusBeforeFullscreen = null
  }
}
document.addEventListener("fullscreenchange", onFullscreenChange)
onUnmounted(() => document.removeEventListener("fullscreenchange", onFullscreenChange))
onBeforeUnmount(exitLayerFullscreen)

// The layer outlives its streams (the call view is only hidden with v-show), so the browser
// never leaves fullscreen on its own when the watched stream ends
watch([focusedKey, hasVideo], ([key, video]) => {
  if (isFullscreen.value && (!key || !video)) exitLayerFullscreen()
})

// Own camera floats over a fullscreen stream (draggable; clicking it shows it instead)
const selfViewPosition = ref<SelfViewPosition | null>(null)
const fullscreenSelfView = computed(() => {
  if (!isFullscreen.value) return null
  const own = tiles.value.find(
    (t): t is Extract<CallTile, { kind: "camera" }> =>
      t.kind === "camera" && !!t.stream.isSelfView && !!t.stream.videoTrack,
  )
  if (!own || own.key === focusedKey.value) return null
  return own
})
</script>

<style scoped>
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
/* A fullscreen stream fills the whole screen instead of being capped at 70vh */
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
