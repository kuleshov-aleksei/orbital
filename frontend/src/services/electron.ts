import type {
  DesktopSource,
  UpdateProgressInfo,
  UpdateErrorInfo,
  ElectronSystemInfoData,
  ElectronUiScaleInfo,
  CustomHotkey,
} from "@/types"
import { debugLog, debugWarn, debugError } from "@/utils/debug"

const isDev = import.meta.env.DEV

export function isElectron(): boolean {
  return typeof window !== "undefined" && window.electronAPI !== undefined
}

export function isElectronDev(): boolean {
  return isElectron() && isDev
}

export async function getDesktopSources(): Promise<DesktopSource[]> {
  if (!isElectron()) {
    throw new Error("Not running in Electron")
  }
  return window.electronAPI!.getDesktopSources()
}

export async function startScreenshare(
  sourceId: string,
  audioEnabled: boolean,
): Promise<{ success: boolean; error?: string }> {
  if (!isElectron()) {
    throw new Error("Not running in Electron")
  }
  return window.electronAPI!.startScreenshare(sourceId, audioEnabled)
}

export async function getPlatform(): Promise<NodeJS.Platform> {
  if (!isElectron()) {
    return process.platform
  }
  return window.electronAPI!.getPlatform()
}

export async function getSystemInfo(): Promise<ElectronSystemInfoData | null> {
  if (!isElectron()) {
    return null
  }
  return window.electronAPI!.getSystemInfo()
}

export function onDeepLink(callback: (url: string) => void): void {
  if (isElectron()) {
    window.electronAPI!.onDeepLink(callback)
  }
}

export function checkForUpdates(): Promise<unknown> {
  if (!isElectron()) {
    return Promise.resolve(null)
  }
  return window.electronAPI!.checkForUpdates()
}

export function onUpdateChecking(callback: () => void): void {
  if (isElectron()) {
    window.electronAPI!.onUpdateChecking(callback)
  }
}

export function onUpdateAvailable(
  callback: (info: { version: string; releaseDate: string; sha512?: string }) => void,
): void {
  if (isElectron()) {
    window.electronAPI!.onUpdateAvailable(callback)
  }
}

export function onUpdateProgress(callback: (info: UpdateProgressInfo) => void): void {
  if (isElectron()) {
    window.electronAPI!.onUpdateProgress(callback)
  }
}

export function onUpdateDownloaded(
  callback: (info: { version: string; releaseDate: string; sha512?: string }) => void,
): void {
  if (isElectron()) {
    window.electronAPI!.onUpdateDownloaded(callback)
  }
}

export function onUpdateError(callback: (info: UpdateErrorInfo) => void): void {
  if (isElectron()) {
    window.electronAPI!.onUpdateError(callback)
  }
}

export function onUpdateNotAvailable(callback: () => void): void {
  if (isElectron()) {
    window.electronAPI!.onUpdateNotAvailable(callback)
  }
}

export function installUpdate(): void {
  if (isElectron()) {
    window.electronAPI!.installUpdate()
  }
}

export function minimizeWindow(): void {
  if (isElectron()) {
    window.electronAPI!.minimizeWindow()
  }
}

/** Flashes the taskbar entry until the window is focused (older builds: no-op). */
export function flashWindow(): void {
  if (isElectron()) {
    window.electronAPI?.flashWindow?.()
  }
}

/** Keeps a PiP video drawing while the window is minimized (older builds: no-op). */
export function setPictureInPictureActive(active: boolean): void {
  if (isElectron()) {
    window.electronAPI?.setPictureInPictureActive?.(active)?.catch(() => {})
  }
}

export function maximizeWindow(): void {
  if (isElectron()) {
    window.electronAPI!.maximizeWindow()
  }
}

export function closeWindow(): void {
  if (isElectron()) {
    window.electronAPI!.closeWindow()
  }
}

export async function openExternal(url: string): Promise<boolean> {
  if (!isElectron()) {
    throw new Error("Not running in Electron")
  }
  return window.electronAPI!.openExternal(url)
}

export async function oauthAuthenticate(state: string): Promise<void> {
  if (!isElectron()) {
    throw new Error("Not running in Electron")
  }
  return window.electronAPI!.oauthAuthenticate(state)
}

export function onOAuthToken(callback: (data: { token: string; expires: string }) => void): void {
  if (isElectron()) {
    window.electronAPI!.onOAuthToken(callback)
  }
}

/** Interface scale; null outside Electron or on shells older than shell API 4. */
export async function getUiScale(): Promise<ElectronUiScaleInfo | null> {
  if (!isElectron() || !window.electronAPI?.getUiScale) return null
  return window.electronAPI.getUiScale()
}

export async function setUiScale(value: "auto" | number): Promise<ElectronUiScaleInfo | null> {
  if (!isElectron() || !window.electronAPI?.setUiScale) return null
  return window.electronAPI.setUiScale(value)
}

export async function getCloseToTray(): Promise<boolean | null> {
  if (!isElectron()) return null
  return window.electronAPI!.getCloseToTray()
}

export async function setCloseToTray(value: boolean): Promise<void> {
  if (!isElectron()) return
  return window.electronAPI!.setCloseToTray(value)
}

export async function hasSelectedCloseBehavior(): Promise<boolean> {
  if (!isElectron()) return false
  return window.electronAPI!.hasSelectedCloseBehavior()
}

export async function setHasSelectedCloseBehavior(value: boolean): Promise<void> {
  if (!isElectron()) return
  return window.electronAPI!.setHasSelectedCloseBehavior(value)
}

export async function showCloseDialog(): Promise<boolean> {
  if (!isElectron()) return true
  return window.electronAPI!.showCloseDialog()
}

export interface HotkeySetting {
  enabled: boolean
  accelerator: string
}

export interface HotkeysConfig {
  mute: HotkeySetting
  deafen: HotkeySetting
  ptt: HotkeySetting
}

export async function getHotkeys(): Promise<HotkeysConfig | null> {
  if (!isElectron()) return null
  return window.electronAPI!.getHotkeys()
}

export async function setHotkeys(hotkeys: HotkeysConfig): Promise<{ requiresRestart: boolean }> {
  if (!isElectron()) return { requiresRestart: false }
  return window.electronAPI!.setHotkeys(hotkeys)
}

export async function resetHotkeys(): Promise<{ requiresRestart: boolean }> {
  if (!isElectron()) return { requiresRestart: false }
  return window.electronAPI!.resetHotkeys()
}

export function onHotkeyTriggered(callback: (action: string) => void): void {
  if (isElectron()) {
    window.electronAPI!.onHotkeyTriggered(callback)
  }
}

export async function pauseHotkeys(): Promise<{ requiresRestart: boolean }> {
  if (!isElectron()) return { requiresRestart: false }
  return window.electronAPI!.pauseHotkeys()
}

export async function resumeHotkeys(): Promise<{ requiresRestart: boolean }> {
  if (!isElectron()) return { requiresRestart: false }
  return window.electronAPI!.resumeHotkeys()
}

export async function getHotkeyBackend(): Promise<string> {
  if (!isElectron()) return "portal"
  return window.electronAPI!.getHotkeyBackend()
}

/** True when the desktop shell can register user-defined hotkeys (shell API 7+). */
export function supportsCustomHotkeys(): boolean {
  return typeof window !== "undefined" && typeof window.electronAPI?.getCustomHotkeys === "function"
}

export async function getCustomHotkeys(): Promise<CustomHotkey[]> {
  if (!supportsCustomHotkeys()) return []
  return window.electronAPI!.getCustomHotkeys!()
}

export async function setCustomHotkeys(
  hotkeys: CustomHotkey[],
): Promise<{ requiresRestart: boolean }> {
  if (!window.electronAPI?.setCustomHotkeys) return { requiresRestart: false }
  // Plain objects only: IPC can't clone Vue proxies.
  return window.electronAPI.setCustomHotkeys(JSON.parse(JSON.stringify(hotkeys)))
}

export async function getIsWayland(): Promise<boolean> {
  if (!isElectron()) return false
  return window.electronAPI!.getIsWayland()
}

export interface License {
  name: string
  version: string
  license: string
  url: string
  description: string
  custom: string | null
}

export async function getLicenses(): Promise<License[] | null> {
  if (!isElectron()) return null
  return window.electronAPI!.getLicenses()
}

export async function setThumbarButtons(
  state: { isMuted: boolean; isDeafened: boolean } | null,
): Promise<boolean> {
  if (!isElectron()) return false
  return window.electronAPI!.setThumbarButtons(state)
}

export function onThumbarButtonClick(callback: (action: string) => void): void {
  if (isElectron()) {
    window.electronAPI!.onThumbarButtonClick(callback)
  }
}

export function setupMainProcessLogRelay(): void {
  if (!isElectron()) return
  window.electronAPI!.onMainProcessLog((level: string, message: string) => {
    const fn = level === "error" ? debugError : level === "warn" ? debugWarn : debugLog
    fn(`[MainProcess] ${message}`)
  })
  debugLog("[MainProcess] Log relay initialized")
}
