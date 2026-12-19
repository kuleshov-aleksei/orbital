import { RemoteVideoTrack, type LocalVideoTrack } from "livekit-client"
import { debugLog, debugWarn } from "@/utils/debug"

/**
 * Orbital's own picture-in-picture window for the desktop app.
 *
 * Chromium's native video PiP can't keep its shape on Wayland, so the desktop app
 * opens a blank same-origin popup (electron/main/features/pipWindow.ts keeps it on
 * top and at the video's aspect ratio) and this module builds the video inside it.
 * The popup runs in this renderer, so its DOM is built from here. Styles go through
 * CSSOM (element.style), which the strict CSP allows.
 */

/** Must match PIP_FRAME_NAME in electron/main/features/pipWindow.ts. */
const PIP_FRAME_NAME = "orbital-pip"
const CLOSED_POLL_MS = 1000

type VideoTrack = RemoteVideoTrack | LocalVideoTrack

/** Ends the open window's session without closing the popup (it gets reused). */
let releaseCurrent: (() => void) | null = null
type ElementInfo = Parameters<RemoteVideoTrack["observeElementInfo"]>[0]

export interface PipWindowHandle {
  /** The popup's video element (for diagnostics). */
  readonly video: HTMLVideoElement
  setTrack(track: VideoTrack | null): void
  close(): void
}

/** Whether this desktop shell supports the custom PiP window (older builds don't). */
export function isPipWindowSupported(): boolean {
  return (
    typeof window !== "undefined" && typeof window.electronAPI?.setPipAspectRatio === "function"
  )
}

/**
 * Tells LiveKit's adaptive stream that the popup video is visible and how big it is.
 * LiveKit's own observer can't see an element in another document, so it would mark
 * the track hidden and the server would stop sending it.
 */
function createElementInfo(video: HTMLVideoElement, popup: Window): ElementInfo {
  const info: ElementInfo = {
    element: video,
    width: () => video.clientWidth,
    height: () => video.clientHeight,
    visible: true,
    pictureInPicture: true,
    visibilityChangedAt: 0,
    observe() {
      popup.addEventListener("resize", onResize)
    },
    stopObserving() {
      popup.removeEventListener("resize", onResize)
    },
  }
  function onResize() {
    info.handleResize?.()
  }
  return info
}

function styleControls(popup: Window, onClose: () => void) {
  const doc = popup.document
  Object.assign(doc.documentElement.style, { height: "100%", background: "#000" })
  Object.assign(doc.body.style, {
    margin: "0",
    height: "100%",
    overflow: "hidden",
    background: "#000",
    userSelect: "none",
  })
  // The whole window drags; the close button opts out.
  doc.body.style.setProperty("-webkit-app-region", "drag")

  const video = doc.createElement("video")
  video.autoplay = true
  video.muted = true // audio plays through the call's audio manager
  video.playsInline = true
  Object.assign(video.style, {
    display: "block",
    width: "100%",
    height: "100%",
    objectFit: "contain",
    background: "#000",
  })

  const close = doc.createElement("button")
  close.type = "button"
  close.textContent = "✕"
  close.title = "Close"
  close.setAttribute("aria-label", "Close picture-in-picture")
  Object.assign(close.style, {
    position: "fixed",
    top: "8px",
    right: "8px",
    width: "28px",
    height: "28px",
    border: "none",
    borderRadius: "14px",
    background: "rgba(0, 0, 0, 0.6)",
    color: "#fff",
    font: "14px/28px sans-serif",
    cursor: "pointer",
    opacity: "0",
    transition: "opacity 150ms",
    zIndex: "1", // above the top-right resize handle
  })
  close.style.setProperty("-webkit-app-region", "no-drag")
  close.addEventListener("click", onClose)
  doc.addEventListener("mouseenter", () => (close.style.opacity = "1"))
  doc.addEventListener("mouseleave", () => (close.style.opacity = "0"))

  doc.body.replaceChildren(video, close)
  return video
}

type Corner = "top-left" | "top-right" | "bottom-left" | "bottom-right"
/** Corner handle size; capped so the four don't overlap in a small window. */
const HANDLE_PX = 56
const CORNER_CURSORS: Record<Corner, string> = {
  "top-left": "nwse-resize",
  "top-right": "nesw-resize",
  "bottom-left": "nesw-resize",
  "bottom-right": "nwse-resize",
}

/**
 * Resize handles inside the video's corners: the border Chromium gives a frameless
 * window is a few pixels wide. The page reports the pointer's movement since the
 * drag began and the main process sets an exact size of the right shape. Wayland
 * doesn't let an app move its window, so only the bottom-right handle works there.
 */
function addResizeHandle(popup: Window, corner: Corner) {
  const api = window.electronAPI
  if (!api?.pipResizeStart || !api.pipResizeMove || !api.pipResizeEnd) return
  const { pipResizeStart, pipResizeMove, pipResizeEnd } = api
  const doc = popup.document
  const handle = doc.createElement("div")
  const [vertical, horizontal] = corner.split("-")
  Object.assign(handle.style, {
    position: "fixed",
    [vertical]: "0",
    [horizontal]: "0",
    width: `min(${HANDLE_PX}px, 35vw)`,
    height: `min(${HANDLE_PX}px, 35vh)`,
    cursor: CORNER_CURSORS[corner],
    touchAction: "none",
  })
  handle.style.setProperty("-webkit-app-region", "no-drag")

  let start: { x: number; y: number } | null = null
  let pending: { dx: number; dy: number } | null = null
  let frame = 0
  const flush = () => {
    frame = 0
    if (pending) pipResizeMove(pending.dx, pending.dy)
    pending = null
  }
  const stop = (event: PointerEvent) => {
    if (!start) return
    start = null
    if (frame) popup.cancelAnimationFrame(frame)
    flush()
    pipResizeEnd()
    if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId)
  }
  handle.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return
    event.preventDefault()
    // Screen coordinates: the window itself moves when a top or left corner is dragged.
    start = { x: event.screenX, y: event.screenY }
    handle.setPointerCapture(event.pointerId)
    pipResizeStart(corner)
  })
  handle.addEventListener("pointermove", (event) => {
    if (!start) return
    pending = { dx: event.screenX - start.x, dy: event.screenY - start.y }
    // One resize per frame, however fast the pointer reports.
    if (!frame) frame = popup.requestAnimationFrame(flush)
  })
  handle.addEventListener("pointerup", stop)
  handle.addEventListener("pointercancel", stop)
  doc.body.append(handle)
}

function addResizeHandles(popup: Window) {
  addResizeHandle(popup, "bottom-right")
  const isWayland = window.electronAPI?.getIsWayland
  if (!isWayland) return
  isWayland()
    .then((wayland) => {
      if (wayland || popup.closed) return
      addResizeHandle(popup, "top-left")
      addResizeHandle(popup, "top-right")
      addResizeHandle(popup, "bottom-left")
    })
    .catch(() => {})
}

/**
 * Opens the PiP window for a track, or null if the shell refused the popup.
 * Only one exists: opening another replaces its content.
 */
export function openPipWindow(options: {
  track: VideoTrack
  title: string
  onClosed: () => void
}): PipWindowHandle | null {
  releaseCurrent?.()
  const popup = window.open("", PIP_FRAME_NAME, "width=480,height=270")
  if (!popup) {
    // The shell opened it in another process (webPreferences differ from the main
    // window's) or refused it; the caller falls back to native PiP.
    debugWarn(`[PiP] window.open returned null for ${options.title}, using native PiP`)
    return null
  }

  let closed = false
  let track: VideoTrack | null = null
  let elementInfo: ElementInfo | null = null
  let pollTimer: ReturnType<typeof setInterval> | null = null

  popup.document.title = options.title
  const video = styleControls(popup, () => handle.close())
  addResizeHandles(popup)

  const sendAspectRatio = () => {
    if (video.videoWidth > 0 && video.videoHeight > 0) {
      window.electronAPI?.setPipAspectRatio?.(video.videoWidth / video.videoHeight)?.catch(() => {})
    }
  }
  // Fires when the stream's size changes (e.g. the sharer picks a window of another shape).
  video.addEventListener("resize", sendAspectRatio)
  video.addEventListener("loadedmetadata", sendAspectRatio)

  const detach = () => {
    if (track instanceof RemoteVideoTrack && elementInfo) {
      track.stopObservingElementInfo(elementInfo)
    }
    elementInfo = null
    track = null
    video.srcObject = null
  }

  const finish = () => {
    if (closed) return
    closed = true
    if (releaseCurrent === finish) releaseCurrent = null
    if (pollTimer) clearInterval(pollTimer)
    detach()
    debugLog(`[PiP] window closed: ${options.title}`)
    options.onClosed()
  }

  const handle: PipWindowHandle = {
    video,
    setTrack(next) {
      if (closed || next === track) return
      detach()
      if (!next) return
      track = next
      video.srcObject = new MediaStream([next.mediaStreamTrack])
      video.play().catch(() => {})
      if (next instanceof RemoteVideoTrack) {
        elementInfo = createElementInfo(video, popup)
        next.observeElementInfo(elementInfo)
      }
    },
    close() {
      finish()
      if (!popup.closed) popup.close()
    },
  }

  releaseCurrent = finish
  // The user can close it from the compositor too (Alt+F4, taskbar).
  popup.addEventListener("pagehide", finish)
  pollTimer = setInterval(() => {
    if (popup.closed) finish()
  }, CLOSED_POLL_MS)

  handle.setTrack(options.track)
  debugLog(`[PiP] window opened: ${options.title}`)
  return handle
}
