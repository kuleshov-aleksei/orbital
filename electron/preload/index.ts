import { contextBridge, ipcRenderer } from "electron"

export interface DesktopSource {
  id: string
  name: string
  thumbnail: string
  display_id: string
}

export interface UpdateInfo {
  version: string
  releaseDate: string
  sha512?: string
}

export interface UpdateProgressInfo {
  percent: number
  bytesPerSecond: number
  total: number
  transferred: number
}

export interface UpdateErrorInfo {
  message: string
}

export interface OtaStatus {
  shellApi: number
  builtinVersion: string
  activeVersion: string | null
  pendingVersion: string | null
}

export interface VenmicNode {
  [key: string]: string | number | boolean | undefined
}

export interface VenmicSource {
  "application.process.id"?: string
  "application.name"?: string
}

export interface VenmicApp {
  pid?: string
  name: string
  hasAudio: boolean
}

export interface WinAudioApp {
  pid: number
  name: string
  exe: string
  active: boolean
}

export type WinAudioTarget = { mode: "include"; pid: number } | { mode: "exclude-self" }

/** Receives the helper's PCM (s16le 48 kHz stereo) and its exit, per capture session. */
export interface WinAudioSink {
  pcm: (sessionId: number, data: Uint8Array) => void
  ended: (sessionId: number, code: number | null) => void
}

export interface WinAudioStartResult {
  ok: boolean
  sessionId?: number
  unsupported?: boolean
  error?: string
}

export interface UiScaleInfo {
  setting: "auto" | number
  auto: number
  effective: number
  handheld: boolean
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

/**
 * User-defined global hotkey. `action` is opaque to the shell and is sent
 * verbatim on `hotkey-triggered` (e.g. `soundboard:<soundId>`).
 */
export interface CustomHotkey {
  id: string
  action: string
  label: string
  enabled: boolean
  accelerator: string
}

export interface License {
  name: string
  version: string
  license: string
  url: string
  description: string
  custom: string | null
}

export interface SystemInfoData {
  platform: string
  electronVersion: string
  chromiumVersion: string
  nodeVersion: string
  osType: string
  osRelease: string
  osVersion: string
  osArch: string
  desktopEnvironment: string
  wayland: boolean
  appVersion: string
}

export interface ElectronAPI {
  getDesktopSources: () => Promise<DesktopSource[]>
  startScreenshare: (sourceId: string, audioEnabled: boolean) => Promise<{ success: boolean; error?: string }>
  startElectronScreenShare: (sourceId: string, audioEnabled: boolean) => Promise<{ success: boolean; error?: string }>
  getLicenses: () => Promise<License[]>
  checkForUpdates: () => Promise<unknown>
  onUpdateChecking: (callback: () => void) => void
  onUpdateAvailable: (callback: (info: UpdateInfo) => void) => void
  onUpdateProgress: (callback: (info: UpdateProgressInfo) => void) => void
  onUpdateDownloaded: (callback: (info: UpdateInfo) => void) => void
  onUpdateError: (callback: (info: UpdateErrorInfo) => void) => void
  onUpdateNotAvailable: (callback: () => void) => void
  installUpdate: () => void
  otaStatus: () => Promise<OtaStatus>
  onOtaReady: (callback: (info: { version: string }) => void) => void
  applyOta: () => Promise<boolean>
  confirmOtaBoot: () => Promise<void>
  getPlatform: () => Promise<NodeJS.Platform>
  getSystemInfo: () => Promise<SystemInfoData>
  minimizeWindow: () => void
  flashWindow: () => void
  setPictureInPictureActive: (active: boolean) => Promise<void>
  setPipAspectRatio: (ratio: number) => Promise<void>
  pipResizeStart: (corner: string) => void
  pipResizeMove: (dx: number, dy: number) => void
  pipResizeEnd: () => void
  mediaCacheList: () => Promise<string[]>
  mediaCacheEvict: (id: string) => Promise<void>
  mediaCacheClear: () => Promise<void>
  maximizeWindow: () => void
  closeWindow: () => void
  onDeepLink: (callback: (url: string) => void) => void
  openExternal: (url: string) => Promise<boolean>
  oauthAuthenticate: (state: string) => Promise<void>
  oauthCallback: (token: string) => Promise<boolean>
  onOAuthToken: (callback: (data: { token: string; expires: string }) => void) => void
  venmicHasVenmic: () => Promise<boolean>
  venmicHasPipeWire: () => Promise<boolean>
  venmicListSources: () => Promise<VenmicNode[]>
  venmicListApps: (includeAll?: boolean) => Promise<VenmicApp[]>
  venmicGetSavedSources: () => Promise<VenmicSource[]>
  venmicSaveSources: (sources: VenmicSource[]) => Promise<void>
  venmicStart: (include: VenmicSource[]) => Promise<boolean>
  venmicStop: () => Promise<boolean>
  winAudioProbe: () => Promise<{ supported: boolean; build?: number }>
  winAudioList: () => Promise<WinAudioApp[]>
  winAudioPidOfSource: (sourceId: string) => Promise<number | null>
  winAudioStart: (target: WinAudioTarget) => Promise<WinAudioStartResult>
  winAudioStop: () => Promise<boolean>
  setWinAudioSink: (sink: WinAudioSink | null) => void
  getCloseToTray: () => Promise<boolean | null>
  setCloseToTray: (value: boolean) => Promise<void>
  hasSelectedCloseBehavior: () => Promise<boolean>
  setHasSelectedCloseBehavior: (value: boolean) => Promise<void>
  showCloseDialog: () => Promise<boolean>
  getUiScale: () => Promise<UiScaleInfo>
  setUiScale: (value: "auto" | number) => Promise<UiScaleInfo>
  getHotkeys: () => Promise<HotkeysConfig>
  setHotkeys: (hotkeys: HotkeysConfig) => Promise<{ requiresRestart: boolean }>
  resetHotkeys: () => Promise<{ requiresRestart: boolean }>
  onHotkeyTriggered: (callback: (action: string) => void) => void
  pauseHotkeys: () => Promise<{ requiresRestart: boolean }>
  resumeHotkeys: () => Promise<{ requiresRestart: boolean }>
  getHotkeyBackend: () => Promise<string>
  getCustomHotkeys: () => Promise<CustomHotkey[]>
  setCustomHotkeys: (hotkeys: CustomHotkey[]) => Promise<{ requiresRestart: boolean }>
  getIsWayland: () => Promise<boolean>
  setThumbarButtons: (state: { isMuted: boolean; isDeafened: boolean } | null) => Promise<boolean>
  onThumbarButtonClick: (callback: (action: string) => void) => void
  onMainProcessLog: (callback: (level: string, message: string) => void) => void
  openDevTools: () => Promise<boolean>
}

// -- Main process log relay: register listener immediately so no IPC messages are missed --
let mainProcessLogCallback: ((level: string, message: string) => void) | null = null
const pendingMainProcessLogs: Array<{ level: string; message: string }> = []
const MAX_PENDING_LOGS = 500

ipcRenderer.on("main-process-log", (_event, level, message) => {
  if (mainProcessLogCallback) {
    mainProcessLogCallback(level, message)
  } else if (pendingMainProcessLogs.length < MAX_PENDING_LOGS) {
    pendingMainProcessLogs.push({ level, message })
  }
})

let winAudioSink: WinAudioSink | null = null

const electronAPI: ElectronAPI = {
  getDesktopSources: () => ipcRenderer.invoke("get-desktop-sources"),
  startScreenshare: (sourceId, audioEnabled) =>
    ipcRenderer.invoke("startScreenshare", sourceId, audioEnabled),
  startElectronScreenShare: (sourceId, audioEnabled) =>
    ipcRenderer.invoke("startScreenshare", sourceId, audioEnabled),

  getLicenses: () => ipcRenderer.invoke("get-licenses"),

  checkForUpdates: () => ipcRenderer.invoke("check-for-updates"),

  onUpdateChecking: (callback) => {
    ipcRenderer.on("update-checking", () => callback())
  },

  onUpdateAvailable: (callback) => {
    ipcRenderer.on("update-available", (_, info) => callback(info))
  },

  onUpdateProgress: (callback) => {
    ipcRenderer.on("update-progress", (_, info) => callback(info))
  },

  onUpdateDownloaded: (callback) => {
    ipcRenderer.on("update-downloaded", (_, info) => callback(info))
  },

  onUpdateError: (callback) => {
    ipcRenderer.on("update-error", (_, info) => callback(info))
  },

  onUpdateNotAvailable: (callback) => {
    ipcRenderer.on("update-not-available", () => callback())
  },

  installUpdate: () => {
    ipcRenderer.invoke("install-update")
  },

  otaStatus: () => ipcRenderer.invoke("ota:status"),
  onOtaReady: (callback) => {
    ipcRenderer.on("ota-ready", (_, info) => callback(info))
  },
  applyOta: () => ipcRenderer.invoke("ota:apply"),
  confirmOtaBoot: () => ipcRenderer.invoke("ota:confirm-boot"),

  getPlatform: () => ipcRenderer.invoke("get-platform"),
  getSystemInfo: () => ipcRenderer.invoke("get-system-info"),

  minimizeWindow: () => {
    ipcRenderer.invoke("minimize-window")
  },

  flashWindow: () => {
    ipcRenderer.invoke("flash-window")
  },

  setPictureInPictureActive: (active) => ipcRenderer.invoke("set-picture-in-picture-active", active),

  setPipAspectRatio: (ratio) => ipcRenderer.invoke("pip-window:set-aspect-ratio", ratio),
  pipResizeStart: (corner) => ipcRenderer.send("pip-window:resize-start", corner),
  pipResizeMove: (dx, dy) => ipcRenderer.send("pip-window:resize-move", dx, dy),
  pipResizeEnd: () => ipcRenderer.send("pip-window:resize-end"),

  mediaCacheList: () => ipcRenderer.invoke("media-cache:list"),
  mediaCacheEvict: (id) => ipcRenderer.invoke("media-cache:evict", id),
  mediaCacheClear: () => ipcRenderer.invoke("media-cache:clear"),

  maximizeWindow: () => {
    ipcRenderer.invoke("maximize-window")
  },

  closeWindow: () => {
    ipcRenderer.invoke("close-window")
  },

  onDeepLink: (callback) => {
    ipcRenderer.on("deep-link", (_, url) => callback(url))
  },

  openExternal: (url) => ipcRenderer.invoke("open-external", url),

  oauthAuthenticate: (state) => ipcRenderer.invoke("oauth-authenticate", state),
  oauthCallback: (token) => ipcRenderer.invoke("oauth-callback", token),
  onOAuthToken: (callback) => {
    ipcRenderer.on("oauth-token", (_, data) => callback(data))
  },

  venmicHasVenmic: () => ipcRenderer.invoke("venmic:has-venmic"),
  venmicHasPipeWire: () => ipcRenderer.invoke("venmic:has-pipewire"),
  venmicListSources: () => ipcRenderer.invoke("venmic:list-sources"),
  venmicListApps: (includeAll) => ipcRenderer.invoke("venmic:list-apps", includeAll),
  venmicGetSavedSources: () => ipcRenderer.invoke("venmic:get-saved-sources"),
  venmicSaveSources: (sources) => ipcRenderer.invoke("venmic:save-sources", sources),
  venmicStart: (include) => ipcRenderer.invoke("venmic:start", include),
  venmicStop: () => ipcRenderer.invoke("venmic:stop"),

  winAudioProbe: () => ipcRenderer.invoke("win-audio:probe"),
  winAudioList: () => ipcRenderer.invoke("win-audio:list"),
  winAudioPidOfSource: (sourceId) => ipcRenderer.invoke("win-audio:pid-of-source", sourceId),
  winAudioStart: (target) => ipcRenderer.invoke("win-audio:start", target),
  winAudioStop: () => ipcRenderer.invoke("win-audio:stop"),
  setWinAudioSink: (sink) => {
    winAudioSink = sink
  },

  getCloseToTray: () => ipcRenderer.invoke("get-close-to-tray"),
  setCloseToTray: (value) => ipcRenderer.invoke("set-close-to-tray", value),
  hasSelectedCloseBehavior: () => ipcRenderer.invoke("has-selected-close-behavior"),
  setHasSelectedCloseBehavior: (value) => ipcRenderer.invoke("set-has-selected-close-behavior", value),
  showCloseDialog: () => ipcRenderer.invoke("show-close-dialog"),

  getUiScale: () => ipcRenderer.invoke("get-ui-scale"),
  setUiScale: (value) => ipcRenderer.invoke("set-ui-scale", value),

  getHotkeys: () => ipcRenderer.invoke("get-hotkeys"),
  setHotkeys: (hotkeys) => ipcRenderer.invoke("set-hotkeys", hotkeys),
  resetHotkeys: () => ipcRenderer.invoke("reset-hotkeys"),
  onHotkeyTriggered: (callback) => {
    ipcRenderer.on("hotkey-triggered", (_, action) => callback(action))
  },
  pauseHotkeys: () => ipcRenderer.invoke("pause-hotkeys"),
  resumeHotkeys: () => ipcRenderer.invoke("resume-hotkeys"),
  getHotkeyBackend: () => ipcRenderer.invoke("get-hotkey-backend"),
  getCustomHotkeys: () => ipcRenderer.invoke("get-custom-hotkeys"),
  setCustomHotkeys: (hotkeys) => ipcRenderer.invoke("set-custom-hotkeys", hotkeys),
  getIsWayland: () => ipcRenderer.invoke("get-is-wayland"),

  setThumbarButtons: (state) => ipcRenderer.invoke("set-thumbar-buttons", state),
  onThumbarButtonClick: (callback) => {
    ipcRenderer.on("thumbar-button-clicked", (_, action) => callback(action))
  },
  onMainProcessLog: (callback) => {
    mainProcessLogCallback = callback
    for (const entry of pendingMainProcessLogs) {
      callback(entry.level, entry.message)
    }
    pendingMainProcessLogs.length = 0
  },
  openDevTools: () => ipcRenderer.invoke("open-devtools"),
}

contextBridge.exposeInMainWorld("electronAPI", electronAPI)

// Windows per-app audio: PCM arrives as plain IPC events and goes to the one
// sink the page installed (contextBridge copies the Uint8Array). A MessagePort
// forwarded to the page delivered nothing on Electron 45.
ipcRenderer.on("win-audio:pcm", (_event, sessionId: number, data: Uint8Array) => {
  winAudioSink?.pcm(sessionId, data)
})
ipcRenderer.on("win-audio:ended", (_event, sessionId: number, code: number | null) => {
  winAudioSink?.ended(sessionId, code)
})
