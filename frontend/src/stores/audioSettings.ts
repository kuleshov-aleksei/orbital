import { defineStore } from "pinia"
import { ref, computed, watch } from "vue"
import type { AudioSettings, NoiseSuppressionAlgorithm, AudioAlgorithmInfo } from "@/types/audio"
import {
  defaultAudioSettings,
  AUDIO_SETTINGS_STORAGE_KEY,
  availableAlgorithms,
} from "@/types/audio"
import { getAudioProcessor } from "@/services/audio"
import { isCapacitor } from "@/services/platform"
import { selectedOutputDeviceId } from "@/services/audioOutput"

export interface AudioInputDevice {
  deviceId: string
  label: string
}

export type AudioOutputDevice = AudioInputDevice

/** PulseAudio/PipeWire "Monitor of …" sources are loopbacks, not microphones. */
export function isMonitorDevice(label: string): boolean {
  return label.toLowerCase().startsWith("monitor")
}

/** A fresh copy: the nested noiseSuppression object must never be shared with the defaults. */
function freshDefaults(): AudioSettings {
  return {
    ...defaultAudioSettings,
    noiseSuppression: { ...defaultAudioSettings.noiseSuppression },
  }
}

export const useAudioSettingsStore = defineStore("audioSettings", () => {
  // State
  const settings = ref<AudioSettings>(freshDefaults())
  const isLoaded = ref(false)
  const availableInputDevices = ref<AudioInputDevice[]>([])
  const availableOutputDevices = ref<AudioOutputDevice[]>([])

  /**
   * Output selection needs HTMLMediaElement.setSinkId. The Android WebView routes
   * audio through the OS (speaker/Bluetooth), so the picker is hidden there.
   */
  const supportsOutputSelection =
    typeof HTMLMediaElement !== "undefined" &&
    "setSinkId" in HTMLMediaElement.prototype &&
    !isCapacitor()

  const outputDeviceId = computed(() => settings.value.outputDeviceId)
  const outputVolume = computed(() => settings.value.outputVolume)

  // Getters
  const noiseSuppressionEnabled = computed(() => settings.value.noiseSuppression.enabled)
  const noiseSuppressionAlgorithm = computed(() => settings.value.noiseSuppression.algorithm)
  const echoCancellationEnabled = computed(() => settings.value.echoCancellation)
  const autoGainControlEnabled = computed(() => settings.value.autoGainControl)

  /**
   * Get available noise suppression algorithms
   * All algorithms are supported by modern browsers
   */
  const availableNoiseSuppressionAlgorithms = computed<AudioAlgorithmInfo[]>(() => {
    return availableAlgorithms.map((algo) => {
      const support = checkAlgorithmSupportWithReason(algo.id)
      return {
        ...algo,
        isSupported: support.isSupported,
        notSupportedReason: support.reason,
      }
    })
  })

  /**
   * Get the currently selected algorithm info
   */
  const currentAlgorithmInfo = computed<AudioAlgorithmInfo | undefined>(() => {
    return availableAlgorithms.find((a) => a.id === settings.value.noiseSuppression.algorithm)
  })

  /**
   * Get selected input device ID
   */
  const inputDeviceId = computed(() => settings.value.inputDeviceId)

  /**
   * Enumerate available audio input devices
   */
  async function enumerateInputDevices(): Promise<AudioInputDevice[]> {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices()
      const audioInputDevices = devices
        .filter((d) => d.kind === "audioinput")
        .map((d) => ({
          deviceId: d.deviceId,
          label: d.label || `Microphone ${d.deviceId.slice(0, 8)}`,
        }))
      availableInputDevices.value = audioInputDevices
      // Chromium's "default" entry duplicates the "System default" option.
      availableOutputDevices.value = devices
        .filter((d) => d.kind === "audiooutput" && d.deviceId && d.deviceId !== "default")
        .map((d) => ({
          deviceId: d.deviceId,
          label: d.label || `Speaker ${d.deviceId.slice(0, 8)}`,
        }))
      return audioInputDevices
    } catch (e) {
      console.warn("Failed to enumerate audio input devices:", e)
      return []
    }
  }

  /**
   * Request permissions and enumerate devices
   */
  async function requestPermissionsAndEnumerate(): Promise<AudioInputDevice[]> {
    try {
      // Labels are only exposed after a grant; release the mic right away.
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      stream.getTracks().forEach((t) => t.stop())
      return await enumerateInputDevices()
    } catch (e) {
      console.warn("Failed to request audio permissions:", e)
      return await enumerateInputDevices()
    }
  }

  /**
   * Set the selected input device ID
   */
  function setInputDeviceId(deviceId: string | null) {
    settings.value.inputDeviceId = deviceId
    saveSettings()
  }

  function setOutputDeviceId(deviceId: string | null) {
    settings.value.outputDeviceId = deviceId
    saveSettings()
  }

  function setOutputVolume(volume: number) {
    settings.value.outputVolume = Math.min(100, Math.max(0, Math.round(volume)))
    saveSettings()
  }

  /**
   * Generate MediaTrackConstraints based on current settings
   */
  const audioConstraints = computed<MediaTrackConstraints | boolean>(() => {
    // Get the processor for the current algorithm
    const processor = getAudioProcessor(settings.value.noiseSuppression.algorithm)

    if (processor && processor.isSupported()) {
      return processor.getConstraints()
    }

    // Fallback constraints
    const constraints: MediaTrackConstraints = {
      noiseSuppression:
        settings.value.noiseSuppression.enabled &&
        settings.value.noiseSuppression.algorithm === "browser-native",
      echoCancellation: settings.value.echoCancellation,
      autoGainControl: settings.value.autoGainControl,
      sampleRate: { ideal: settings.value.sampleRate },
      channelCount: { ideal: settings.value.channelCount },
    }

    return constraints
  })

  // Actions

  /**
   * Check if a specific algorithm is supported and return the reason if not
   */
  function checkAlgorithmSupportWithReason(algorithm: NoiseSuppressionAlgorithm): {
    isSupported: boolean
    reason?: string
  } {
    switch (algorithm) {
      case "browser-native":
      case "off":
        return { isSupported: true }

      case "deepfilternet":
      case "rnnoise":
      case "speex": {
        const hasWasm = typeof WebAssembly === "object"
        const hasAudioWorklet = typeof AudioWorkletNode !== "undefined"
        if (!hasWasm) {
          return { isSupported: false, reason: "WebAssembly not supported in this browser" }
        }
        if (!hasAudioWorklet) {
          return { isSupported: false, reason: "AudioWorklet not supported in this browser" }
        }
        return { isSupported: true }
      }

      default:
        return { isSupported: false, reason: "Unknown algorithm" }
    }
  }

  /**
   * Toggle noise suppression on/off
   */
  function toggleNoiseSuppression(enabled: boolean) {
    settings.value.noiseSuppression.enabled = enabled
    saveSettings()
  }

  /**
   * Set noise suppression algorithm
   */
  function setNoiseSuppressionAlgorithm(algorithm: NoiseSuppressionAlgorithm) {
    settings.value.noiseSuppression.algorithm = algorithm
    // If setting to an algorithm that's not "off", ensure enabled is true
    if (algorithm !== "off") {
      settings.value.noiseSuppression.enabled = true
    }
    saveSettings()
  }

  /**
   * Toggle echo cancellation
   */
  function toggleEchoCancellation(enabled: boolean) {
    settings.value.echoCancellation = enabled
    saveSettings()
  }

  /**
   * Toggle auto gain control
   */
  function toggleAutoGainControl(enabled: boolean) {
    settings.value.autoGainControl = enabled
    saveSettings()
  }

  /**
   * Save settings to localStorage
   */
  function saveSettings() {
    try {
      localStorage.setItem(AUDIO_SETTINGS_STORAGE_KEY, JSON.stringify(settings.value))
    } catch (e) {
      console.warn("Failed to save audio settings to localStorage:", e)
    }
  }

  /**
   * Load settings from localStorage
   */
  function loadSettings() {
    try {
      const stored = localStorage.getItem(AUDIO_SETTINGS_STORAGE_KEY)
      if (stored) {
        const parsed = JSON.parse(stored) as Partial<AudioSettings>
        // Merge with defaults to ensure all fields exist
        settings.value = {
          ...defaultAudioSettings,
          ...parsed,
          noiseSuppression: {
            ...defaultAudioSettings.noiseSuppression,
            ...parsed.noiseSuppression,
          },
        }
        // Algorithms that no longer exist ("livekit-native", which never filtered
        // anything on a self-hosted server) become the default.
        const { noiseSuppression } = settings.value
        if (!availableAlgorithms.some((a) => a.id === noiseSuppression.algorithm)) {
          noiseSuppression.algorithm = defaultAudioSettings.noiseSuppression.algorithm
          saveSettings()
        }
      }
      isLoaded.value = true
    } catch (e) {
      console.warn("Failed to load audio settings from localStorage:", e)
      isLoaded.value = true
    }
  }

  /**
   * Reset settings to defaults
   */
  function resetSettings() {
    settings.value = freshDefaults()
    saveSettings()
  }

  /** Resets noise suppression, echo cancellation and AGC; keeps devices and volume. */
  function resetProcessing() {
    settings.value = {
      ...settings.value,
      noiseSuppression: { ...defaultAudioSettings.noiseSuppression },
      echoCancellation: defaultAudioSettings.echoCancellation,
      autoGainControl: defaultAudioSettings.autoGainControl,
    }
    saveSettings()
  }

  // AudioManager reads the output device/volume as soon as a call starts.
  loadSettings()

  watch(
    () => settings.value.outputDeviceId,
    (id) => (selectedOutputDeviceId.value = id),
    { immediate: true },
  )

  return {
    // State
    settings,
    isLoaded,
    availableInputDevices,
    availableOutputDevices,
    supportsOutputSelection,
    outputDeviceId,
    outputVolume,

    // Getters
    noiseSuppressionEnabled,
    noiseSuppressionAlgorithm,
    echoCancellationEnabled,
    autoGainControlEnabled,
    availableNoiseSuppressionAlgorithms,
    currentAlgorithmInfo,
    audioConstraints,
    inputDeviceId,

    // Actions
    toggleNoiseSuppression,
    setNoiseSuppressionAlgorithm,
    toggleEchoCancellation,
    toggleAutoGainControl,
    enumerateInputDevices,
    requestPermissionsAndEnumerate,
    setInputDeviceId,
    setOutputDeviceId,
    setOutputVolume,
    loadSettings,
    saveSettings,
    resetSettings,
    resetProcessing,
  }
})
