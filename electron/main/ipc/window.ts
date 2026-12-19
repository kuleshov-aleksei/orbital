import { ipcMain, type BrowserWindow, type WebContents } from "electron"
import log from "electron-log"
import { getMainWindow } from "../state"
import { updateThumbarButtons, showCloseDialog } from "../features/window"
import {
  resizeDragEnd,
  resizeDragMove,
  resizeDragStart,
  setPipAspectRatio,
} from "../features/pipWindow"

/** The window that is flashing and has a focus listener waiting to stop it. */
let flashingWindow: BrowserWindow | null = null

type NavigationListener = (
  details: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>,
) => void

/** Pages that turned background throttling off for picture-in-picture, with their reload watcher. */
const pipUnthrottled = new WeakMap<WebContents, NavigationListener>()

/**
 * A PiP <video> belongs to the page that opened it, and a throttled page whose
 * window is minimized or hidden stops drawing frames, so PiP freezes. Throttling
 * stays on otherwise: the app relies on document.hidden for idle and push state.
 */
function setPictureInPictureActive(contents: WebContents, active: boolean) {
  if (contents.isDestroyed()) return
  if (active === pipUnthrottled.has(contents)) return
  if (active) {
    // A reload drops the PiP video without a leave message. In-app routing is
    // a same-document navigation and keeps the video, so it doesn't count.
    const onNavigate: NavigationListener = (details) => {
      if (details.isMainFrame && !details.isSameDocument) setPictureInPictureActive(contents, false)
    }
    pipUnthrottled.set(contents, onNavigate)
    contents.on("did-start-navigation", onNavigate)
  } else {
    const onNavigate = pipUnthrottled.get(contents)
    if (onNavigate) contents.off("did-start-navigation", onNavigate)
    pipUnthrottled.delete(contents)
  }
  contents.setBackgroundThrottling(!active)
  log.info(`[PiP] background throttling ${active ? "off" : "on"} (webContents ${contents.id})`)
}

export function registerWindowIpc() {
  ipcMain.handle("minimize-window", () => {
    getMainWindow()?.minimize()
  })

  ipcMain.handle("maximize-window", () => {
    const mainWindow = getMainWindow()
    if (mainWindow?.isMaximized()) {
      mainWindow.unmaximize()
    } else {
      mainWindow?.maximize()
    }
  })

  // Taskbar attention for text channel mentions; stops when focused.
  ipcMain.handle("flash-window", () => {
    const mainWindow = getMainWindow()
    if (!mainWindow || mainWindow.isFocused()) return
    mainWindow.flashFrame(true)
    // One pending listener is enough however many mentions arrive.
    if (flashingWindow === mainWindow) return
    flashingWindow = mainWindow
    mainWindow.once("focus", () => {
      flashingWindow = null
      mainWindow.flashFrame(false)
    })
  })

  ipcMain.handle("set-picture-in-picture-active", (event, active: unknown) => {
    setPictureInPictureActive(event.sender, active === true)
  })

  ipcMain.handle("pip-window:set-aspect-ratio", (_, ratio: unknown) => {
    setPipAspectRatio(ratio)
  })

  // Fire-and-forget: one per pointer move while a PiP corner handle is dragged.
  ipcMain.on("pip-window:resize-start", (_, corner: unknown) => resizeDragStart(corner))
  ipcMain.on("pip-window:resize-move", (_, dx: unknown, dy: unknown) => resizeDragMove(dx, dy))
  ipcMain.on("pip-window:resize-end", () => resizeDragEnd())

  ipcMain.handle("close-window", () => {
    getMainWindow()?.hide()
  })

  ipcMain.handle("set-thumbar-buttons", (_, state: { isMuted: boolean; isDeafened: boolean } | null) => {
    updateThumbarButtons(state ?? undefined)
    return true
  })

  ipcMain.handle("show-close-dialog", async () => {
    const mainWindow = getMainWindow()
    if (!mainWindow) return true

    const response = await showCloseDialog(mainWindow)
    return response === 0
  })
}