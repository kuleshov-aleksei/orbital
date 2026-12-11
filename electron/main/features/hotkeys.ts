import { globalShortcut } from "electron"
import log from "electron-log"
import { isWayland } from "../platform"
import { getMainWindow } from "../state"
import { getConfig } from "./config"
import {
  initKdeHotkeys,
  registerKdeHotkeys,
  unregisterKdeHotkeys,
  closeKdeHotkeys,
} from "./hotkeysLinux"

export type HotkeyBackend = "kglobalaccel" | "portal" | "electron"

let backendPromise: Promise<HotkeyBackend> | null = null

// Accelerators currently held through globalShortcut.
const registeredAccelerators = new Set<string>()

/** Builtin + custom hotkeys as (accelerator → renderer event) pairs. */
function enabledBindings(): { name: string; accelerator: string; event: string }[] {
  const { hotkeys, customHotkeys } = getConfig()
  const builtins = [
    { name: "mute", setting: hotkeys.mute, event: "mute" },
    { name: "deafen", setting: hotkeys.deafen, event: "deafen" },
    { name: "ptt", setting: hotkeys.ptt, event: "ptt-pressed" },
  ].map(({ name, setting, event }) => ({ name, enabled: setting.enabled, accelerator: setting.accelerator, event }))
  const custom = customHotkeys.map((h) => ({
    name: h.label || h.action,
    enabled: h.enabled,
    accelerator: h.accelerator,
    event: h.action,
  }))
  return [...builtins, ...custom]
    .filter((b) => b.enabled && b.accelerator)
    .map(({ name, accelerator, event }) => ({ name, accelerator, event }))
}

function resolveBackend(): Promise<HotkeyBackend> {
  if (!backendPromise) {
    backendPromise = initKdeHotkeys().then((active) => {
      if (active) {
        log.info("[Hotkey] Backend: kglobalaccel (D-Bus)")
        return "kglobalaccel" as const
      }
      const backend: HotkeyBackend = isWayland ? "portal" : "electron"
      log.info("[Hotkey] Backend:", backend)
      return backend
    })
  }
  return backendPromise
}

export function getHotkeyBackend(): Promise<HotkeyBackend> {
  return resolveBackend()
}

function registerElectronHotkeys() {
  globalShortcut.unregisterAll()
  registeredAccelerators.clear()

  for (const { name, accelerator, event } of enabledBindings()) {
    if (registeredAccelerators.has(accelerator)) {
      log.warn(`[Hotkey] ${accelerator} already used, skipping ${name}`)
      continue
    }
    try {
      const ok = globalShortcut.register(accelerator, () => {
        log.info(`[Hotkey] ${name} triggered`)
        getMainWindow()?.webContents.send("hotkey-triggered", event)
      })
      if (!ok) {
        log.warn(`[Hotkey] ${accelerator} is taken by another app, skipping ${name}`)
        continue
      }
      registeredAccelerators.add(accelerator)
      log.info(`[Hotkey] Registered ${name}:`, accelerator)
    } catch (e) {
      log.error(`[Hotkey] Failed to register ${name}:`, e)
    }
  }
}

// True while Settings captures keys: config changes are saved but not grabbed
// until resume, or the next key the user presses would fire a hotkey instead
// of reaching the capture field.
let paused = false

export async function registerAllHotkeys(): Promise<void> {
  if (paused) return
  const backend = await resolveBackend()
  if (backend === "kglobalaccel") {
    await registerKdeHotkeys()
    return
  }
  registerElectronHotkeys()
}

export async function unregisterAllHotkeys(): Promise<void> {
  const backend = await resolveBackend()
  if (backend === "kglobalaccel") {
    await unregisterKdeHotkeys()
    return
  }
  globalShortcut.unregisterAll()
  registeredAccelerators.clear()
  log.info("[Hotkey] Unregistered all hotkeys")
}

export async function pauseHotkeys(): Promise<boolean> {
  paused = true
  await unregisterAllHotkeys()
  log.info("[Hotkey] Hotkeys paused")
  return true
}

export async function resumeHotkeys(): Promise<boolean> {
  paused = false
  await registerAllHotkeys()
  log.info("[Hotkey] Hotkeys resumed")
  return true
}

export function closeHotkeyBackend(): void {
  if (!backendPromise) return
  void backendPromise.then((backend) => {
    if (backend === "kglobalaccel") {
      closeKdeHotkeys()
    }
  })
}
