import { watch } from "vue"
import { installUpdate } from "@/services/electron"
import { wouldLoseWork } from "@/services/reloadSafety"
import { debugLog } from "@/utils/debug"

// Installs a downloaded desktop installer update without a click
// (docs/LIFECYCLE.md, path 4). Each version is tried once: if the app comes back
// still offering it, the install didn't take, and trying again would restart
// forever. The user gets the "Install & Restart" button instead.

const ATTEMPT_KEY = "orbital_auto_install_version"
/** How long "Restarting…" shows first, so the restart doesn't look like a crash. */
export const INSTALL_DELAY_MS = 3000
/** Still running this long after asking to install: offer the button. */
export const INSTALL_TIMEOUT_MS = 30_000

export type AutoInstallState = "ready" | "installing"

let stop: (() => void) | null = null

function alreadyTried(version: string): boolean {
  try {
    return localStorage.getItem(ATTEMPT_KEY) === version
  } catch {
    return true // can't tell, so don't risk a restart loop
  }
}

/** False when it couldn't be stored: then the loop guard wouldn't work. */
function rememberAttempt(version: string): boolean {
  try {
    localStorage.setItem(ATTEMPT_KEY, version)
    return localStorage.getItem(ATTEMPT_KEY) === version
  } catch {
    return false
  }
}

/** Drops a scheduled install (the updater reported an error, or a newer call replaces it). */
export function cancelAutoInstall(): void {
  stop?.()
  stop = null
}

/**
 * Installs `version` as soon as nothing would be lost. `setState` gets
 * "installing" while the restart is due, and "ready" while it waits or when the
 * user has to click.
 */
export function startAutoInstall(
  version: string,
  setState: (state: AutoInstallState) => void,
): void {
  cancelAutoInstall()
  if (alreadyTried(version)) {
    debugLog(`[Update] ${version} was already tried automatically, waiting for a click`)
    setState("ready")
    return
  }

  let timer: ReturnType<typeof setTimeout> | undefined
  const unwatch = watch(
    wouldLoseWork,
    (blocked) => {
      clearTimeout(timer)
      setState(blocked ? "ready" : "installing")
      if (!blocked) timer = setTimeout(install, INSTALL_DELAY_MS)
    },
    { immediate: true, flush: "sync" },
  )
  stop = () => {
    clearTimeout(timer)
    unwatch()
  }

  function install(): void {
    unwatch()
    if (!rememberAttempt(version)) {
      setState("ready")
      return
    }
    debugLog(`[Update] Installing ${version}`)
    timer = setTimeout(() => setState("ready"), INSTALL_TIMEOUT_MS)
    installUpdate()
  }
}
