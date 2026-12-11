import { app } from "electron"
import path from "node:path"
import fs from "node:fs"
import log from "electron-log"
import { normalizeSetting, type UiScaleSetting } from "./uiScalePlan"
import { normalizeCustomHotkeys, type CustomHotkey } from "./customHotkeysPlan"

export interface HotkeySetting {
  enabled: boolean
  accelerator: string
}

export interface AppConfig {
  closeToTray: boolean
  hasSelectedCloseBehavior: boolean
  skipUpdates: boolean
  /** Page zoom; "auto" scales up on touch handhelds (see uiScalePlan.ts). */
  uiScale: UiScaleSetting
  hotkeys: {
    mute: HotkeySetting
    deafen: HotkeySetting
    ptt: HotkeySetting
  }
  /** User-defined hotkeys (e.g. soundboard clips); see customHotkeysPlan.ts. */
  customHotkeys: CustomHotkey[]
}

export const DEFAULT_HOTKEYS: AppConfig["hotkeys"] = {
  mute: { enabled: false, accelerator: "CommandOrControl+M" },
  deafen: { enabled: false, accelerator: "CommandOrControl+D" },
  ptt: { enabled: false, accelerator: "CommandOrControl+Space" },
}

export const DEFAULT_CONFIG: AppConfig = {
  closeToTray: true,
  hasSelectedCloseBehavior: false,
  skipUpdates: false,
  uiScale: "auto",
  hotkeys: DEFAULT_HOTKEYS,
  customHotkeys: [],
}

let config: AppConfig = { ...DEFAULT_CONFIG }

function getConfigPath(): string {
  const configDir = app.getPath("userData")
  return path.join(configDir, "config.json")
}

export function loadConfig(): void {
  try {
    const configPath = getConfigPath()
    if (fs.existsSync(configPath)) {
      const data = fs.readFileSync(configPath, "utf-8")
      const parsed = JSON.parse(data) as Record<string, unknown>
      // One-time migration: venmic source selections (pids + process names)
      // are ephemeral and no longer belong in persistent config.
      const hadLegacyVenmicSources = "venmicSources" in parsed
      delete parsed.venmicSources
      config = { ...DEFAULT_CONFIG, ...(parsed as Partial<AppConfig>) }
      config.customHotkeys = normalizeCustomHotkeys(parsed.customHotkeys)
      log.info("Config loaded from:", configPath)
      if (hadLegacyVenmicSources) {
        saveConfig()
        log.info("Removed legacy venmicSources from persistent config")
      }
    } else {
      log.info("No config file found, using defaults")
    }
  } catch (e) {
    log.warn("Failed to load config:", e)
  }
}

export function saveConfig(): void {
  try {
    const configPath = getConfigPath()
    const configDir = path.dirname(configPath)
    if (!fs.existsSync(configDir)) {
      fs.mkdirSync(configDir, { recursive: true })
    }
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2))
    log.info("Config saved to:", configPath)
  } catch (e) {
    log.error("Failed to save config:", e)
  }
}

export function getConfig(): AppConfig {
  return config
}

export function setCloseToTray(value: boolean): void {
  config.closeToTray = value
  saveConfig()
}

export function setHasSelectedCloseBehavior(value: boolean): void {
  config.hasSelectedCloseBehavior = value
  saveConfig()
}

export function setUiScaleSetting(value: UiScaleSetting): void {
  config.uiScale = normalizeSetting(value)
  saveConfig()
}

export function setHotkeys(hotkeys: AppConfig["hotkeys"]): void {
  config.hotkeys = hotkeys
  saveConfig()
}

export function setCustomHotkeys(list: unknown): CustomHotkey[] {
  config.customHotkeys = normalizeCustomHotkeys(list)
  saveConfig()
  return config.customHotkeys
}

/** Patches one custom hotkey in place (KDE System Settings edits); no-op if gone. */
export function patchCustomHotkey(
  id: string,
  patch: Partial<Pick<CustomHotkey, "enabled" | "accelerator">>,
): void {
  const idx = config.customHotkeys.findIndex((h) => h.id === id)
  if (idx < 0) return
  const next = [...config.customHotkeys]
  next[idx] = { ...next[idx], ...patch }
  config.customHotkeys = next
  saveConfig()
}

export function resetHotkeys(): void {
  config.hotkeys = { ...DEFAULT_HOTKEYS }
  saveConfig()
}