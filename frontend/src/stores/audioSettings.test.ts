import { beforeEach, describe, expect, it, vi } from "vitest"
import { createPinia, setActivePinia } from "pinia"
import { AUDIO_SETTINGS_STORAGE_KEY } from "@/types/audio"
import { isMonitorDevice, useAudioSettingsStore } from "./audioSettings"
import { outputElementVolume } from "@/services/audioOutput"

// The real processors pull in AudioWorklet code that needs a browser.
vi.mock("@/services/audio", () => ({ getAudioProcessor: () => null }))

beforeEach(() => {
  localStorage.clear()
  setActivePinia(createPinia())
})

describe("audio settings: output device and volume", () => {
  it("loads settings saved before output settings existed with defaults", () => {
    localStorage.setItem(
      AUDIO_SETTINGS_STORAGE_KEY,
      JSON.stringify({
        noiseSuppression: { enabled: false, algorithm: "speex" },
        echoCancellation: false,
        autoGainControl: true,
        sampleRate: 48000,
        channelCount: 1,
        inputDeviceId: "mic-1",
      }),
    )
    const store = useAudioSettingsStore()

    expect(store.outputVolume).toBe(100)
    expect(store.outputDeviceId).toBeNull()
    expect(store.inputDeviceId).toBe("mic-1")
    expect(store.noiseSuppressionAlgorithm).toBe("speex")
  })

  it("clamps and persists the output volume", () => {
    const store = useAudioSettingsStore()
    store.setOutputVolume(140)
    expect(store.outputVolume).toBe(100)
    store.setOutputVolume(-3)
    expect(store.outputVolume).toBe(0)
    store.setOutputVolume(42.4)

    const saved = JSON.parse(localStorage.getItem(AUDIO_SETTINGS_STORAGE_KEY)!)
    expect(saved.outputVolume).toBe(42)
  })

  it("resetProcessing keeps devices and volume", () => {
    const store = useAudioSettingsStore()
    store.setInputDeviceId("mic-2")
    store.setOutputDeviceId("speaker-2")
    store.setOutputVolume(30)
    store.setNoiseSuppressionAlgorithm("off")
    store.toggleEchoCancellation(false)

    store.resetProcessing()

    expect(store.inputDeviceId).toBe("mic-2")
    expect(store.outputDeviceId).toBe("speaker-2")
    expect(store.outputVolume).toBe(30)
    expect(store.noiseSuppressionAlgorithm).toBe("rnnoise")
    expect(store.echoCancellationEnabled).toBe(true)
  })
})

describe("audio settings: noise suppression algorithm", () => {
  function storeWithSaved(algorithm: string) {
    localStorage.setItem(
      AUDIO_SETTINGS_STORAGE_KEY,
      JSON.stringify({ noiseSuppression: { enabled: true, algorithm }, inputDeviceId: "mic-1" }),
    )
    return useAudioSettingsStore()
  }

  it("defaults to RNNoise", () => {
    expect(useAudioSettingsStore().noiseSuppressionAlgorithm).toBe("rnnoise")
  })

  it.each(["livekit-native", "something-else"])("replaces %s with the default", (algorithm) => {
    const store = storeWithSaved(algorithm)

    expect(store.noiseSuppressionAlgorithm).toBe("rnnoise")
    expect(store.inputDeviceId).toBe("mic-1")
    const saved = JSON.parse(localStorage.getItem(AUDIO_SETTINGS_STORAGE_KEY)!)
    expect(saved.noiseSuppression.algorithm).toBe("rnnoise")
  })

  it("keeps a saved DeepFilterNet3 choice", () => {
    expect(storeWithSaved("deepfilternet").noiseSuppressionAlgorithm).toBe("deepfilternet")
  })
})

describe("helpers", () => {
  it("scales per-user volume (0..200) by the master volume (0..100)", () => {
    expect(outputElementVolume(80, 100)).toBeCloseTo(0.4)
    expect(outputElementVolume(200, 50)).toBeCloseTo(0.5)
    expect(outputElementVolume(200, 100)).toBe(1)
    expect(outputElementVolume(80, 0)).toBe(0)
  })

  it("recognises PulseAudio monitor sources", () => {
    expect(isMonitorDevice("Monitor of Built-in Audio")).toBe(true)
    expect(isMonitorDevice("Blue Yeti")).toBe(false)
  })
})
