import { app } from "electron"
import { execFile } from "node:child_process"
import { rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { promisify } from "node:util"
import log from "electron-log"
import { isWayland } from "../platform"
import { canUseKwinScript, keepAboveScript, parseScriptId } from "./kwinKeepAbovePlan"

/**
 * "Always on top" for a window on KDE Plasma Wayland.
 *
 * Wayland has no keep-above request, so Electron's setAlwaysOnTop does nothing there.
 * KWin lets an app load a script over D-Bus, and a script may set keepAbove on a
 * window. The script stays loaded while the window needs it and is unloaded after.
 * Other Wayland compositors offer nothing comparable to apps.
 */

const run = promisify(execFile)
const DBUS_TIMEOUT_MS = 3000

async function kwinCall(objectPath: string, method: string, ...args: string[]): Promise<string> {
  const { stdout } = await run(
    "dbus-send",
    ["--session", "--print-reply", "--dest=org.kde.KWin", objectPath, method, ...args],
    { timeout: DBUS_TIMEOUT_MS },
  )
  return stdout
}

/**
 * Runs KWin steps one at a time, in call order. The plugin name is fixed, so a
 * closing window's unload must not land after a reopened window's load.
 */
let queue: Promise<unknown> = Promise.resolve()
function serialized<T>(step: () => Promise<T>): Promise<T> {
  const result = queue.then(step, step)
  queue = result.catch(() => {})
  return result
}

export function isKwinKeepAboveAvailable(): boolean {
  return canUseKwinScript(isWayland, process.env.XDG_CURRENT_DESKTOP)
}

/**
 * Keeps this process's window titled `caption` above other windows until the
 * returned release() is called. Resolves to a no-op release when KWin can't be used.
 * Never throws: failures are logged and the window just isn't kept on top.
 */
export async function keepAboveOn(caption: string): Promise<() => Promise<void>> {
  const noop = async () => {}
  if (!isKwinKeepAboveAvailable()) return noop

  // Fixed name: loading unloads a leftover from an earlier run first.
  const pluginName = "orbital-pip-keep-above"
  const file = path.join(app.getPath("temp"), `${pluginName}-${process.pid}.js`)
  const release = () =>
    serialized(async () => {
      try {
        await kwinCall("/Scripting", "org.kde.kwin.Scripting.unloadScript", `string:${pluginName}`)
        log.info("[PiP] KWin keep-above: script unloaded")
      } catch (error) {
        log.warn("[PiP] KWin keep-above: unload failed:", error)
      }
      await rm(file, { force: true }).catch(() => {})
    })

  return serialized(async () => {
    try {
      await writeFile(file, keepAboveScript(process.pid, caption), "utf8")
      // A script left over from an earlier window, run or crash would block loading.
      await kwinCall(
        "/Scripting",
        "org.kde.kwin.Scripting.unloadScript",
        `string:${pluginName}`,
      ).catch(() => {})
      const reply = await kwinCall(
        "/Scripting",
        "org.kde.kwin.Scripting.loadScript",
        `string:${file}`,
        `string:${pluginName}`,
      )
      const id = parseScriptId(reply)
      if (id === null) throw new Error(`loadScript refused: ${reply.trim()}`)
      try {
        await kwinCall(`/Scripting/Script${id}`, "org.kde.kwin.Script.run") // Plasma 6
      } catch {
        await kwinCall(`/${id}`, "org.kde.kwin.Script.run") // Plasma 5
      }
      log.info(`[PiP] KWin keep-above: script ${id} running`)
      return release
    } catch (error) {
      log.warn("[PiP] KWin keep-above unavailable, the window won't stay on top:", error)
      // Quietly: the script most likely never loaded.
      await kwinCall(
        "/Scripting",
        "org.kde.kwin.Scripting.unloadScript",
        `string:${pluginName}`,
      ).catch(() => {})
      await rm(file, { force: true }).catch(() => {})
      return noop
    }
  })
}
