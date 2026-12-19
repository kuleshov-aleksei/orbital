import { onUnmounted, watch, type Ref } from "vue"
import { RemoteVideoTrack, TrackEvent, type LocalVideoTrack } from "livekit-client"
import { setPictureInPictureActive } from "@/services/platform"
import { debugLog } from "@/utils/debug"

const STATS_INTERVAL_MS = 10_000
const VIDEO_EVENTS = ["stalled", "waiting", "pause", "playing"] as const
const TRACK_EVENTS = ["mute", "unmute", "ended"] as const

/**
 * Picture-in-picture upkeep for a call video element:
 * - tells the shell while PiP is open: Electron stops drawing frames for a minimized
 *   window, which froze the PiP video;
 * - logs what the stream does while in PiP (visibility, stream state, receive and
 *   render counters), so a submitted debug log shows why a PiP video froze.
 */
export function usePictureInPicture(
  videoElement: Readonly<Ref<HTMLVideoElement | null>>,
  videoTrack: () => RemoteVideoTrack | LocalVideoTrack | null,
  label: () => string,
) {
  let active = false
  let statsTimer: ReturnType<typeof setInterval> | null = null
  let cleanupWatch: (() => void) | null = null

  const log = (message: string) => debugLog(`[PiP] ${label()}: ${message}`)

  const logStats = async () => {
    const track = videoTrack()
    const el = videoElement.value
    const parts: string[] = [`page=${document.visibilityState}`]
    if (track instanceof RemoteVideoTrack) {
      parts.push(`stream=${track.streamState}`)
      try {
        const stats = await track.getReceiverStats()
        if (stats) {
          parts.push(
            `received=${stats.framesReceived ?? "?"}`,
            `decoded=${stats.framesDecoded ?? "?"}`,
            `dropped=${stats.framesDropped ?? "?"}`,
            `size=${stats.frameWidth ?? "?"}x${stats.frameHeight ?? "?"}`,
          )
        }
      } catch {
        parts.push("stats=unavailable")
      }
    }
    if (el) {
      const quality = el.getVideoPlaybackQuality?.()
      if (quality) parts.push(`shown=${quality.totalVideoFrames}`)
      parts.push(`paused=${el.paused}`, `readyState=${el.readyState}`)
    }
    parts.push(`trackState=${track?.mediaStreamTrack?.readyState ?? "none"}`)
    log(`stats ${parts.join(" ")}`)
  }

  // Listeners on whatever the element and track are while PiP is open.
  const watchStream = () => {
    const el = videoElement.value
    const track = videoTrack()
    const media = track?.mediaStreamTrack
    const onVideoEvent = (event: Event) => log(`video ${event.type}`)
    const onTrackEvent = (event: Event) => log(`track ${event.type}`)
    const onPageVisibility = () => log(`page ${document.visibilityState}`)
    const onVisibility = (visible: boolean) => log(`adaptive stream visible=${visible}`)
    const onDimensions = (dims: { width: number; height: number }) =>
      log(`adaptive stream size=${dims.width}x${dims.height}`)

    VIDEO_EVENTS.forEach((type) => el?.addEventListener(type, onVideoEvent))
    TRACK_EVENTS.forEach((type) => media?.addEventListener(type, onTrackEvent))
    document.addEventListener("visibilitychange", onPageVisibility)
    if (track instanceof RemoteVideoTrack) {
      track.on(TrackEvent.VisibilityChanged, onVisibility)
      track.on(TrackEvent.VideoDimensionsChanged, onDimensions)
    }

    return () => {
      VIDEO_EVENTS.forEach((type) => el?.removeEventListener(type, onVideoEvent))
      TRACK_EVENTS.forEach((type) => media?.removeEventListener(type, onTrackEvent))
      document.removeEventListener("visibilitychange", onPageVisibility)
      if (track instanceof RemoteVideoTrack) {
        track.off(TrackEvent.VisibilityChanged, onVisibility)
        track.off(TrackEvent.VideoDimensionsChanged, onDimensions)
      }
    }
  }

  const setActive = (next: boolean) => {
    if (next === active) return
    active = next
    setPictureInPictureActive(next)
    cleanupWatch?.()
    cleanupWatch = null
    if (statsTimer) {
      clearInterval(statsTimer)
      statsTimer = null
    }
    if (next) {
      log("entered")
      cleanupWatch = watchStream()
      void logStats()
      statsTimer = setInterval(() => void logStats(), STATS_INTERVAL_MS)
    } else {
      log("left")
    }
  }

  const onEnter = () => setActive(true)
  const onLeave = () => setActive(false)

  watch(
    videoElement,
    (el, oldEl) => {
      oldEl?.removeEventListener("enterpictureinpicture", onEnter)
      oldEl?.removeEventListener("leavepictureinpicture", onLeave)
      el?.addEventListener("enterpictureinpicture", onEnter)
      el?.addEventListener("leavepictureinpicture", onLeave)
    },
    { immediate: true },
  )

  // A new track on the same element keeps PiP open: re-hook its listeners.
  watch(videoTrack, () => {
    if (!active) return
    log("track replaced")
    cleanupWatch?.()
    cleanupWatch = watchStream()
  })

  onUnmounted(() => {
    videoElement.value?.removeEventListener("enterpictureinpicture", onEnter)
    videoElement.value?.removeEventListener("leavepictureinpicture", onLeave)
    setActive(false)
  })
}
