import { ref } from "vue"
import { debugWarn } from "@/utils/debug"

/**
 * The chosen output device, mirrored here by the audio settings store so that
 * light modules (services/sounds.ts) can follow it without importing the store
 * and its audio-processor dependencies.
 */
export const selectedOutputDeviceId = ref<string | null>(null)

/**
 * Routes playback to the chosen output device (Settings › Voice & Video).
 *
 * `id` null/"" means the system default. Media elements and AudioContexts both
 * expose `setSinkId` in Chromium (Electron, Chrome, Edge); where it's missing
 * (Firefox media elements, Safari, the Android WebView) audio keeps playing on
 * the default device, which is also what happens when the device is gone.
 */
type SinkTarget = { setSinkId?: (id: string) => Promise<void> }

export async function applySinkId(
  target: HTMLMediaElement | AudioContext | null | undefined,
  id: string | null | undefined,
): Promise<void> {
  const sinkTarget = target as SinkTarget | null | undefined
  if (!sinkTarget || typeof sinkTarget.setSinkId !== "function") return
  try {
    await sinkTarget.setSinkId(id ?? "")
  } catch (error) {
    debugWarn(`[AudioOutput] Couldn't switch to output ${id || "default"}:`, error)
    if (id) {
      try {
        await sinkTarget.setSinkId("")
      } catch {
        // Already on the default device.
      }
    }
  }
}

/** Effective element volume (0..1) for a per-user volume (0..200) and the master volume (0..100). */
export function outputElementVolume(userVolume: number, masterVolume: number): number {
  const v = (userVolume / 200) * (masterVolume / 100)
  return Math.min(1, Math.max(0, v))
}
