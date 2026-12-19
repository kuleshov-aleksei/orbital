// Which video tiles the call shows, which of them sit on the stage, which are pushed into
// the strip as thumbnails, and whose avatar card is left in the strip.
//
// Every screen share, camera and available-but-unwatched share is one tile. Without focus
// all tiles share the stage. Focusing a tile gives it the stage and turns the others into
// strip thumbnails. The current user can also push their own screen share into the strip.
// A camera replaces its owner's avatar card; a screen share does not.

import { computed, ref, watch, type MaybeRefOrGetter, toValue } from "vue"
import type {
  RemoteVideoTrack,
  RemoteAudioTrack,
  LocalVideoTrack,
  LocalAudioTrack,
} from "livekit-client"
import type { ScreenShareQuality, User } from "@/types"

export interface ScreenShareTileData {
  userId: string
  userNickname: string
  videoTrack: RemoteVideoTrack | LocalVideoTrack | null
  audioTrack: RemoteAudioTrack | LocalAudioTrack | null
  quality: ScreenShareQuality
  connectionState?: string
  isSelfView?: boolean
}

export interface CameraTileData {
  userId: string
  userNickname: string
  videoTrack: RemoteVideoTrack | LocalVideoTrack | null
  connectionState?: string
  isSelfView?: boolean
}

export interface AvailableShareTileData {
  userId: string
  userNickname: string
  quality: ScreenShareQuality
}

export type CallTile =
  | { key: string; kind: "screen"; stream: ScreenShareTileData }
  | { key: string; kind: "camera"; stream: CameraTileData }
  | { key: string; kind: "placeholder"; available: AvailableShareTileData }

export interface CallTilesSource {
  screenShares: MaybeRefOrGetter<ScreenShareTileData[]>
  cameraStreams: MaybeRefOrGetter<CameraTileData[]>
  availableScreenShares: MaybeRefOrGetter<AvailableShareTileData[]>
  users: MaybeRefOrGetter<User[]>
}

/** The current user's own tracks carry a "-self" suffix */
export const baseUserId = (userId: string): string => userId.replace(/-self$/, "")

export function useCallTiles(source: CallTilesSource) {
  // Screen before camera for the same user, users in a stable order, then unwatched shares
  const tiles = computed((): CallTile[] => {
    const streams: { sortKey: string; tile: CallTile }[] = [
      ...toValue(source.screenShares).map((stream) => ({
        sortKey: `${baseUserId(stream.userId)}-0`,
        tile: { key: `screen-${stream.userId}`, kind: "screen" as const, stream },
      })),
      ...toValue(source.cameraStreams).map((stream) => ({
        sortKey: `${baseUserId(stream.userId)}-1`,
        tile: { key: `camera-${stream.userId}`, kind: "camera" as const, stream },
      })),
    ].sort((a, b) => a.sortKey.localeCompare(b.sortKey))

    return [
      ...streams.map((s) => s.tile),
      ...toValue(source.availableScreenShares).map((available): CallTile => ({
        key: `placeholder-${available.userId}`,
        kind: "placeholder",
        available,
      })),
    ]
  })

  const hasVideo = computed(() => tiles.value.length > 0)

  const focusedKey = ref<string | null>(null)

  // Own screen share pushed into the strip. Reset when the share ends, so the next one
  // starts on the stage again.
  const ownScreenHidden = ref(false)
  const ownScreenKey = computed(
    () => tiles.value.find((t) => t.kind === "screen" && t.stream.isSelfView)?.key ?? null,
  )
  watch(
    ownScreenKey,
    (key) => {
      if (!key) ownScreenHidden.value = false
    },
    { flush: "sync" },
  )

  // Focus ends with its stream (stopped, unwatched, or a placeholder turned into a stream:
  // the stream tile has another key, and the user just asked to watch it, so focus it)
  watch(tiles, (list) => {
    const key = focusedKey.value
    if (!key || list.some((t) => t.key === key)) return
    if (key.startsWith("placeholder-")) {
      const userId = key.slice("placeholder-".length)
      const screen = list.find((t) => t.kind === "screen" && t.stream.userId === userId)
      if (screen) {
        focusedKey.value = screen.key
        return
      }
    }
    focusedKey.value = null
  })

  const isOnStage = (tile: CallTile): boolean => {
    if (focusedKey.value) return tile.key === focusedKey.value
    return !(ownScreenHidden.value && tile.key === ownScreenKey.value)
  }

  const stageTiles = computed(() => tiles.value.filter(isOnStage))
  const thumbTiles = computed(() => tiles.value.filter((t) => !isOnStage(t)))

  // Avatar cards: everyone whose camera isn't on the stage or in the strip already
  const stripUsers = computed(() => {
    const withCamera = new Set(
      tiles.value.filter((t) => t.kind === "camera").map((t) => baseUserId(t.stream.userId)),
    )
    return toValue(source.users).filter((u) => !withCamera.has(u.id))
  })

  /** Focus a tile, or leave focus when it is the focused one */
  const toggleFocus = (key: string) => {
    if (focusedKey.value === key) {
      focusedKey.value = null
      return
    }
    if (!tiles.value.some((t) => t.key === key)) return
    if (key === ownScreenKey.value) ownScreenHidden.value = false
    focusedKey.value = key
  }

  const focus = (key: string) => {
    if (focusedKey.value !== key) toggleFocus(key)
  }

  const clearFocus = () => {
    focusedKey.value = null
  }

  /** Push the own screen share into the strip */
  const hideOwnScreen = () => {
    if (focusedKey.value === ownScreenKey.value) focusedKey.value = null
    ownScreenHidden.value = true
  }

  return {
    tiles,
    hasVideo,
    stageTiles,
    thumbTiles,
    stripUsers,
    focusedKey,
    ownScreenHidden,
    toggleFocus,
    focus,
    clearFocus,
    hideOwnScreen,
  }
}
