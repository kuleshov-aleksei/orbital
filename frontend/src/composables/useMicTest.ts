import { computed, onBeforeUnmount, onMounted, ref, shallowRef, type Ref } from "vue"
import { useAudioSettingsStore } from "@/stores/audioSettings"
import { useVoiceActivity } from "@/composables/useVoiceActivity"

/**
 * Local microphone test: opens the mic with the user's processing settings and
 * exposes a live level. Used by the lobby mic check and Settings › Voice & Video.
 * The stream is released on stop, when the tab is hidden and on unmount, so
 * LiveKit can take the mic when a call starts.
 */
export function useMicTest(deviceId: Ref<string>) {
  const audioStore = useAudioSettingsStore()

  const stream = shallowRef<MediaStream | null>(null)
  const isStarting = ref(false)
  const error = ref<string | null>(null)
  const isActive = computed(() => stream.value !== null)

  const { audioLevel, cleanup: cleanupAnalysis } = useVoiceActivity({
    stream,
    isMuted: ref(false),
    updateInterval: 50,
  })

  // RMS of normal speech sits around 0.02–0.2; scale so talking fills most of the bar.
  const levelPercent = computed(() =>
    isActive.value ? Math.min(100, Math.round(audioLevel.value * 500)) : 0,
  )
  const isHearing = computed(() => levelPercent.value > 4)

  function buildConstraints(): MediaTrackConstraints {
    const base = audioStore.audioConstraints
    const constraints: MediaTrackConstraints = typeof base === "object" ? { ...base } : {}
    if (deviceId.value) constraints.deviceId = { exact: deviceId.value }
    else delete constraints.deviceId
    return constraints
  }

  function release() {
    stream.value?.getTracks().forEach((t) => t.stop())
    stream.value = null
    cleanupAnalysis()
  }

  async function start() {
    if (isStarting.value) return
    isStarting.value = true
    error.value = null
    try {
      const media = await navigator.mediaDevices.getUserMedia({ audio: buildConstraints() })
      release()
      stream.value = media
      // Labels are only available after permission is granted.
      await audioStore.enumerateInputDevices()
    } catch (e) {
      const name = e instanceof DOMException ? e.name : ""
      error.value =
        name === "NotAllowedError"
          ? "Microphone access was blocked. Allow it in your browser settings."
          : name === "NotFoundError" || name === "OverconstrainedError"
            ? "No microphone found."
            : "Couldn't start the microphone."
    } finally {
      isStarting.value = false
    }
  }

  function stop() {
    release()
  }

  /** Re-opens the mic, e.g. after the device or processing settings changed. */
  function restartIfActive() {
    if (isActive.value) void start()
  }

  function handleVisibility() {
    if (document.hidden) stop()
  }

  onMounted(() => document.addEventListener("visibilitychange", handleVisibility))
  onBeforeUnmount(() => {
    document.removeEventListener("visibilitychange", handleVisibility)
    release()
  })

  return {
    stream,
    isActive,
    isStarting,
    error,
    levelPercent,
    isHearing,
    start,
    stop,
    restartIfActive,
  }
}
