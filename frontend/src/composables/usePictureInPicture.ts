import { onUnmounted, readonly, ref, watch, type Ref } from "vue"
import { RemoteVideoTrack, TrackEvent, type LocalVideoTrack } from "livekit-client"
import { setPictureInPictureActive } from "@/services/platform"
import { isPipWindowSupported, openPipWindow, type PipWindowHandle } from "@/services/pipWindow"
import { debugLog } from "@/utils/debug"

const STATS_INTERVAL_MS = 10_000
const VIDEO_EVENTS = ["stalled", "waiting", "pause", "playing"] as const
const TRACK_EVENTS = ["mute", "unmute", "ended"] as const
const READY_TIMEOUT_MS = 5000

/**
 * Picture-in-picture for a call video element:
 * - the desktop app shows Orbital's own PiP window (services/pipWindow.ts), which keeps
 *   the video's shape where Chromium's can't (Wayland); elsewhere, native video PiP;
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
  const isActive = ref(false)
  /** Orbital's own PiP window shows the stream: the tile should stop playing its copy. */
  const isWindowOpen = ref(false)
  let pipWindow: PipWindowHandle | null = null
  let statsTimer: ReturnType<typeof setInterval> | null = null
  let cleanupWatch: (() => void) | null = null

  const log = (message: string) => debugLog(`[PiP] ${label()}: ${message}`)

  /** The video the user sees in PiP: the custom window's, or the tile's for native PiP. */
  const shownVideo = () => pipWindow?.video ?? videoElement.value

  const logStats = async () => {
    const track = videoTrack()
    const el = shownVideo()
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
    const el = shownVideo()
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
    isActive.value = next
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

  // A new track keeps PiP open: feed it to the custom window and re-hook listeners.
  // No track means the stream ended, so the custom window closes.
  watch(videoTrack, (track) => {
    if (!active) return
    if (pipWindow) {
      if (!track) {
        pipWindow.close()
        return
      }
      pipWindow.setTrack(track)
    }
    log("track replaced")
    cleanupWatch?.()
    cleanupWatch = watchStream()
  })

  const openWindow = (track: RemoteVideoTrack | LocalVideoTrack) => {
    const handle = openPipWindow({
      track,
      title: label(),
      onClosed: () => {
        if (pipWindow === handle) pipWindow = null
        isWindowOpen.value = false
        setActive(false)
      },
    })
    if (!handle) return false
    pipWindow = handle
    isWindowOpen.value = true
    setActive(true)
    return true
  }

  const enterNative = async (el: HTMLVideoElement) => {
    // The tile may not have its stream yet (attach pending): give it one.
    const track = videoTrack()
    if (!el.srcObject && track?.mediaStreamTrack) {
      el.srcObject = new MediaStream([track.mediaStreamTrack])
    }
    if (el.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error("Video not ready")), READY_TIMEOUT_MS)
        el.addEventListener(
          "loadeddata",
          () => {
            clearTimeout(timeout)
            resolve()
          },
          { once: true },
        )
      })
    }
    await el.requestPictureInPicture()
  }

  /** Opens or closes PiP for this video. */
  const toggle = async () => {
    try {
      if (pipWindow) {
        pipWindow.close()
        return
      }
      const el = videoElement.value
      if (el && document.pictureInPictureElement === el) {
        await document.exitPictureInPicture()
        return
      }
      const track = videoTrack()
      if (isPipWindowSupported() && track && openWindow(track)) return
      if (el) await enterNative(el)
    } catch (error) {
      console.error("Picture-in-Picture error:", error)
    }
  }

  onUnmounted(() => {
    videoElement.value?.removeEventListener("enterpictureinpicture", onEnter)
    videoElement.value?.removeEventListener("leavepictureinpicture", onLeave)
    pipWindow?.close()
    setActive(false)
  })

  return { isActive: readonly(isActive), isWindowOpen: readonly(isWindowOpen), toggle }
}
