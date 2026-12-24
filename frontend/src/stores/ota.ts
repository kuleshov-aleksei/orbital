import { defineStore } from "pinia"
import { ref } from "vue"
import * as ota from "@/services/ota"
import { useRoomStore } from "@/stores/room"
import { isElectron } from "@/services/electron"
import { isUserBusy, wouldLoseWork } from "@/services/reloadSafety"
import { debugLog } from "@/utils/debug"

// Desktop: a downloaded bundle applies once the user has paused for this long
// and isn't in the middle of something (isUserBusy).
const QUIET_APPLY_MS = 5 * 1000
// Everywhere: it applies as soon as the app is out of sight, or untouched for
// this long, even with a dialog left open.
const IDLE_APPLY_MS = 2 * 60 * 1000
const CHECK_MS = 2 * 1000

/**
 * A newer frontend bundle downloaded by the shell (services/ota.ts) and waiting
 * to be applied. There is no prompt: it applies automatically at the next quiet
 * moment, never when that would lose work (services/reloadSafety.ts).
 * Otherwise the shell applies it on the next launch.
 */
export const useOtaStore = defineStore("ota", () => {
  const readyVersion = ref<string | null>(null)
  const applying = ref(false)

  let lastInputAt = Date.now()
  let hidden = false
  let timer: ReturnType<typeof setInterval> | null = null

  function setReady(version: string): void {
    debugLog(`[OTA] Bundle ${version} is ready`)
    readyVersion.value = version
  }

  /**
   * Switches to the downloaded bundle. `force` is for a build the backend refuses
   * (stores/appUpdate.ts): nothing can be sent from it, so only a call blocks.
   */
  async function apply(force = false): Promise<boolean> {
    if (!readyVersion.value || applying.value) return false
    if (force ? useRoomStore().isInRoom : wouldLoseWork()) return false
    applying.value = true
    const applied = await ota.apply()
    // On success the page is being replaced: stay locked so no tick applies again.
    if (!applied) {
      readyVersion.value = null
      applying.value = false
    }
    return applied
  }

  const onInput = () => {
    lastInputAt = Date.now()
  }
  const onVisibility = () => {
    hidden = document.hidden
    // Background timers may be throttled: check right away.
    if (hidden) tick()
  }

  function tick(): void {
    if (!readyVersion.value || applying.value || wouldLoseWork()) return
    const idleMs = Date.now() - lastInputAt
    const quiet = isElectron() && idleMs >= QUIET_APPLY_MS && !isUserBusy()
    if (hidden || quiet || idleMs >= IDLE_APPLY_MS) {
      debugLog(`[OTA] App ${hidden ? "hidden" : "idle"}, applying the new bundle`)
      void apply()
    }
  }

  /** Confirms this bundle's boot and starts listening for new ones. Once, from App.vue. */
  async function start(): Promise<void> {
    if (!ota.otaSupported()) return
    await ota.confirmBoot()
    ota.onReady(setReady)
    const pending = await ota.pendingVersion()
    if (pending) {
      setReady(pending)
      // The page has only just loaded (Ctrl+R on desktop reloads the old bundle),
      // so there is nothing to interrupt.
      if (isElectron() && (await apply())) return
    }

    window.addEventListener("pointerdown", onInput, { passive: true })
    window.addEventListener("keydown", onInput, { passive: true })
    document.addEventListener("visibilitychange", onVisibility)
    onVisibility()
    timer = setInterval(tick, CHECK_MS)
  }

  function stop(): void {
    if (timer) clearInterval(timer)
    timer = null
    window.removeEventListener("pointerdown", onInput)
    window.removeEventListener("keydown", onInput)
    document.removeEventListener("visibilitychange", onVisibility)
  }

  return { readyVersion, applying, setReady, apply, start, stop }
})
