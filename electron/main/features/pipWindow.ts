import { app, type BrowserWindow, type BrowserWindowConstructorOptions, type WebContents } from "electron"
import log from "electron-log"
import { isWayland } from "../platform"
import { keepAboveOn } from "./kwinKeepAbove"
import {
  fitInside,
  fitToRatio,
  isPipCorner,
  needsSnap,
  normalizeRatio,
  PIP_MIN_WIDTH,
  resizeFromCorner,
  type PipCorner,
  type Rect,
  type Size,
} from "./pipWindowPlan"

/**
 * Orbital's own picture-in-picture window (desktop app only).
 *
 * Chromium's native video PiP can't keep its shape on Wayland (no protocol for it),
 * so the renderer opens a same-origin popup named PIP_FRAME_NAME and puts the video
 * in it itself (frontend services/pipWindow.ts). This side keeps that window on top
 * and at the video's aspect ratio.
 */
export const PIP_FRAME_NAME = "orbital-pip"

/** Fixed window title: the KWin keep-above script finds the window by it. */
const PIP_WINDOW_TITLE = "Orbital — Picture-in-picture"

const SNAP_DELAY_MS = 250

let pipWindow: BrowserWindow | null = null
let ratio: number | null = null
let lastSize: Size | null = null
let snapTimer: ReturnType<typeof setTimeout> | null = null
/** A resize driven by the page's corner handles (resizeDrag*), not the compositor. */
let handleDrag: { corner: PipCorner; start: Rect } | null = null

/** Window options for the popup (setWindowOpenHandler). No preload: it runs no code of its own. */
export function pipWindowOptions(): BrowserWindowConstructorOptions {
  return {
    width: 480,
    height: 270,
    minWidth: PIP_MIN_WIDTH,
    minHeight: 90,
    title: "Orbital",
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    // Only the page's corner handles resize it (resizeDrag*): no edge dragging, and
    // the compositor can't hand it a shape that has to be corrected afterwards.
    resizable: false,
    fullscreenable: false,
    backgroundColor: "#000000",
    autoHideMenuBar: true,
    // Must match the main window's webPreferences (features/window.ts): with a
    // different sandbox setting Electron puts the popup in its own process and
    // window.open() returns null, leaving an empty black window.
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
    },
  }
}

function contentSize(win: BrowserWindow): Size {
  const [width, height] = win.getContentSize()
  return { width, height }
}

/**
 * Programmatic resize of the non-resizable window. On Linux Electron makes a window
 * non-resizable by pinning its minimum and maximum size, which would block this too.
 */
function resizeWindow(win: BrowserWindow, bounds: Size | Rect) {
  // Already resizable during a handle drag (resizeDragStart).
  const locked = !win.isResizable()
  if (locked) win.setResizable(true)
  try {
    if ("x" in bounds) win.setContentBounds(bounds)
    else win.setContentSize(bounds.width, bounds.height)
  } finally {
    if (locked) win.setResizable(false)
  }
}

function applySize(win: BrowserWindow, size: Size) {
  lastSize = size
  resizeWindow(win, size)
}

/** Set while our own setContentSize runs, so the resize it causes isn't corrected again. */
let applying = false

// On Wayland the compositor sizes the window during a drag; the app can only answer
// each proposed size. GTK apps (Firefox's PiP) answer with the largest size of the
// right shape inside it, which Electron's setAspectRatio doesn't do there, so it's
// done here on every resize. Never larger than proposed: Wayland forbids that while
// resizing, and the compositor and the app then fight (the window jumps).
function snapLive() {
  const win = pipWindow
  if (applying || handleDrag || !win || win.isDestroyed() || ratio === null) return
  const size = contentSize(win)
  if (!needsSnap(size, ratio)) {
    lastSize = size
    return
  }
  applying = true
  try {
    applySize(win, fitInside(size, ratio))
  } finally {
    applying = false
  }
}

// setAspectRatio holds the shape during a drag on Windows, macOS and X11. On Wayland
// the shape is corrected live (snapLive), and once more after the drag ends in case
// the compositor dropped a live correction. Compositors may refuse those too; the
// page letterboxes the video, so the picture stays right.
function onResize() {
  if (handleDrag) return // the page sets exact sizes itself
  if (isWayland) snapLive()
  if (snapTimer) clearTimeout(snapTimer)
  snapTimer = setTimeout(() => {
    snapTimer = null
    const win = pipWindow
    if (!win || win.isDestroyed()) return
    const size = contentSize(win)
    if (ratio === null) {
      log.info(`[PiP] resized to ${size.width}x${size.height}, no aspect ratio from the page yet`)
      return
    }
    if (!needsSnap(size, ratio)) {
      lastSize = size
      return
    }
    const target = fitToRatio(lastSize ?? size, size, ratio)
    log.info(
      `[PiP] resized to ${size.width}x${size.height}, ratio ${ratio.toFixed(3)}: snapping to ${target.width}x${target.height}`,
    )
    applySize(win, target)
    // Wayland compositors may ignore the request: log what the window ended up as.
    setTimeout(() => {
      if (win.isDestroyed()) return
      const after = contentSize(win)
      const result = needsSnap(after, ratio ?? 1) ? "ignored" : "applied"
      log.info(`[PiP] snap ${result}: window is ${after.width}x${after.height}`)
    }, SNAP_DELAY_MS)
  }, SNAP_DELAY_MS)
}

/** KWin keep-above scripts loaded (or loading) for open PiP windows. */
const pendingReleases = new Set<Promise<() => Promise<void>>>()

// Best effort, without holding up the quit: a script left behind only matches
// windows of this process and is unloaded on the next launch (same plugin name).
app.on("will-quit", () => {
  for (const keepAbove of pendingReleases) void keepAbove.then((release) => release())
  pendingReleases.clear()
})

/** Takes over a newly created popup if it is the PiP window (did-create-window). */
export function adoptPipWindow(child: BrowserWindow, frameName: string, opener: WebContents) {
  if (frameName !== PIP_FRAME_NAME) return
  pipWindow = child
  lastSize = contentSize(child)
  // "floating" keeps it above full-screen apps on macOS.
  child.setAlwaysOnTop(true, "floating")
  child.setMenuBarVisibility(false)
  // The page sets document.title to the stream's label; keep the fixed title.
  child.setTitle(PIP_WINDOW_TITLE)
  child.webContents.on("page-title-updated", (event, title) => {
    event.preventDefault()
    // Don't trust that preventDefault kept the window title: set it again.
    if (!child.isDestroyed() && child.getTitle() !== PIP_WINDOW_TITLE) child.setTitle(PIP_WINDOW_TITLE)
    log.info(`[PiP] page title "${title}" ignored, window title "${child.getTitle()}"`)
  })
  // setAlwaysOnTop does nothing on Wayland; KWin can do it through a script.
  const keepAbove = isWayland ? keepAboveOn(PIP_WINDOW_TITLE) : null
  if (keepAbove) pendingReleases.add(keepAbove)
  child.on("resize", onResize)
  log.info(`[PiP] window opened (${isWayland ? "Wayland" : process.platform})`)
  // The renderer may have sent the ratio before this window was created.
  if (ratio !== null) setPipAspectRatio(ratio)

  // A reload of the app page would leave the window with a dead video.
  const onOpenerNavigate = (
    details: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>,
  ) => {
    if (details.isMainFrame && !details.isSameDocument && !child.isDestroyed()) child.close()
  }
  opener.on("did-start-navigation", onOpenerNavigate)

  child.once("closed", () => {
    if (keepAbove) {
      pendingReleases.delete(keepAbove)
      void keepAbove.then((release) => release())
    }
    if (!opener.isDestroyed()) opener.off("did-start-navigation", onOpenerNavigate)
    if (snapTimer) clearTimeout(snapTimer)
    snapTimer = null
    if (pipWindow === child) pipWindow = null
    lastSize = null
    handleDrag = null
    ratio = null
  })
}

/** Keeps the PiP window at the video's shape; resizes it once, keeping its width. */
export function setPipAspectRatio(value: unknown) {
  const next = normalizeRatio(value)
  if (next === null) return
  ratio = next
  const win = pipWindow
  if (!win || win.isDestroyed()) return
  win.setAspectRatio(next)
  log.info(`[PiP] aspect ratio ${next.toFixed(3)} (window ${contentSize(win).width}x${contentSize(win).height})`)
  const size = contentSize(win)
  if (needsSnap(size, next)) applySize(win, fitToRatio(size, size, next))
}

/**
 * Corner handles inside the PiP page (larger than the window border Chromium gives a
 * frameless window). The page reports the pointer's movement since the drag began;
 * the opposite corner stays put. Wayland doesn't let an app move its window, so
 * there the page only offers the bottom-right handle.
 */
export function resizeDragStart(corner: unknown) {
  const win = pipWindow
  if (!win || win.isDestroyed() || !isPipCorner(corner)) return
  handleDrag = { corner, start: win.getContentBounds() }
  // The pointer is held in the page's handle, so the compositor can't start an
  // edge resize meanwhile.
  win.setResizable(true)
}

export function resizeDragMove(dx: unknown, dy: unknown) {
  const win = pipWindow
  if (!win || win.isDestroyed() || !handleDrag || ratio === null) return
  if (typeof dx !== "number" || typeof dy !== "number" || !Number.isFinite(dx + dy)) return
  const next = resizeFromCorner(handleDrag.start, handleDrag.corner, dx, dy, ratio)
  lastSize = { width: next.width, height: next.height }
  resizeWindow(win, next)
}

export function resizeDragEnd() {
  handleDrag = null
  if (pipWindow && !pipWindow.isDestroyed()) pipWindow.setResizable(false)
}
