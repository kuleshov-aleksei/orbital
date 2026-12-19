import { defineStore } from "pinia"
import { ref } from "vue"
import * as ota from "@/services/ota"
import { useRoomStore } from "@/stores/room"
import { useThemeEditorStore } from "@/stores/themeEditor"
import { debugLog } from "@/utils/debug"

// Apply a downloaded bundle by itself as soon as the app is out of sight, or
// once it has been untouched for this long (short enough to update soon, long
// enough not to wipe a message being typed). Never while a call is active.
const IDLE_APPLY_MS = 2 * 60 * 1000
const IDLE_CHECK_MS = 15 * 1000

/**
 * A newer frontend bundle downloaded by the shell (services/ota.ts) and waiting
 * to be applied. There is no prompt: it applies automatically when the app is
 * hidden or idle, never during a call or over unsaved theme edits.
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

  async function apply(): Promise<boolean> {
    if (!readyVersion.value || applying.value) return false
    if (useRoomStore().isInRoom) return false
    applying.value = true
    try {
      const applied = await ota.apply()
      if (!applied) readyVersion.value = null
      return applied
    } finally {
      applying.value = false
    }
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
    if (!readyVersion.value || applying.value || useRoomStore().isInRoom) return
    // Unsaved theme edits would be lost; the bundle still applies at next launch.
    if (useThemeEditorStore().hasUnsavedChanges) return
    const idleLong = Date.now() - lastInputAt >= IDLE_APPLY_MS
    if (hidden || idleLong) {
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
    if (pending) setReady(pending)

    window.addEventListener("pointerdown", onInput, { passive: true })
    window.addEventListener("keydown", onInput, { passive: true })
    document.addEventListener("visibilitychange", onVisibility)
    onVisibility()
    timer = setInterval(tick, IDLE_CHECK_MS)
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
