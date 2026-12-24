import { beforeEach, describe, expect, it, vi } from "vitest"
import { nextTick, reactive, ref } from "vue"
import type { LiveKitState } from "./useLiveKitState"

const audio = vi.hoisted(() => ({
  loaded: false,
  preload: vi.fn(),
  /** Set to make the next DeepFilterNet3 processor fail to start. */
  failStart: false,
  onFailure: undefined as ((reason: string) => void) | undefined,
}))

vi.mock("@/services/audio", () => ({
  isWasmAlgorithm: (a: string) => ["deepfilternet", "rnnoise", "speex"].includes(a),
  isDeepFilterNetLoaded: () => audio.loaded,
  preloadDeepFilterNet: audio.preload,
  getTrackProcessor: (name: string, onFailure?: (reason: string) => void) => {
    if (name === "deepfilternet") audio.onFailure = onFailure
    return { name }
  },
}))

const settings = reactive({
  isLoaded: true,
  noiseSuppressionEnabled: true,
  noiseSuppressionAlgorithm: "deepfilternet",
  inputDeviceId: null,
})
vi.mock("@/stores/audioSettings", () => ({ useAudioSettingsStore: () => settings }))
vi.mock("@/stores/call", () => ({ useCallStore: () => ({ isMuted: false }) }))
vi.mock("@/stores/room", () => ({ useRoomStore: () => ({ activeRoomId: null }) }))
vi.mock("@/stores/permissions", () => ({ usePermissionsStore: () => ({ loaded: false }) }))
vi.mock("@/utils/debug", () => ({ debugLog: vi.fn(), debugWarn: vi.fn(), debugError: vi.fn() }))

let sampleRate = 48000
const applied: string[] = []
const stopped = vi.fn()

function makeTrack() {
  let processor: { name: string } | undefined
  return {
    // Like LiveKit: with a processor attached this is the processed track.
    get mediaStreamTrack() {
      const rate = processor ? 44100 : sampleRate
      return { readyState: "live", getSettings: () => ({ sampleRate: rate, channelCount: 1 }) }
    },
    isMuted: false,
    getProcessor: () => processor,
    stopProcessor: async () => {
      processor = undefined
    },
    setProcessor: async (next: { name: string }) => {
      processor = undefined
      if (next.name === "deepfilternet" && audio.failStart) throw new Error("no start")
      processor = next
      applied.push(next.name)
    },
    stop: stopped,
  }
}
const createLocalAudioTrack = vi.hoisted(() => vi.fn())
vi.mock("livekit-client", () => ({ createLocalAudioTrack }))

import { useLiveKitAudio } from "./useLiveKitAudio"

function setup() {
  const state = {
    room: ref({
      localParticipant: {
        publishTrack: async () => ({ trackSid: "TR_AMx3kq9dYbPz7e", isMuted: false }),
        audioTrackPublications: new Map([["TR_AMx3kq9dYbPz7e", {}]]),
      },
    }),
    isConnected: ref(true),
    isReconnecting: ref(false),
    localAudioTrack: ref<unknown>(null),
    localAudioPublication: ref<unknown>(null),
    localStreamPromise: ref<unknown>(null),
    noiseSuppressionNotice: ref<string | null>(null),
  } as unknown as LiveKitState
  return { state, mic: useLiveKitAudio(state) }
}

async function publish(mic: ReturnType<typeof useLiveKitAudio>) {
  await mic.initializeAudioTrack()
  await mic.publishAudioTrack()
}

const settle = () => new Promise((resolve) => setTimeout(resolve))

beforeEach(() => {
  applied.length = 0
  sampleRate = 48000
  settings.noiseSuppressionAlgorithm = "deepfilternet"
  Object.assign(audio, { loaded: false, failStart: false, onFailure: undefined })
  audio.preload.mockResolvedValue(undefined)
  createLocalAudioTrack.mockImplementation(async () => makeTrack())
})

describe("DeepFilterNet3 in a call", () => {
  it("publishes with RNNoise first and switches once the model is there", async () => {
    let finish = () => {}
    audio.preload.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)))
    const { mic } = setup()

    await publish(mic)
    expect(applied).toEqual(["rnnoise"])

    finish()
    await settle()
    expect(applied).toEqual(["rnnoise", "deepfilternet"])
  })

  it("starts directly when the model is already loaded", async () => {
    audio.loaded = true
    const { mic, state } = setup()
    await publish(mic)
    expect(applied).toEqual(["deepfilternet"])
    expect(state.noiseSuppressionNotice.value).toBeNull()
  })

  it("drops the switch when the call ended during the download", async () => {
    let finish = () => {}
    audio.preload.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)))
    const { mic, state } = setup()
    await publish(mic)

    state.room.value = null
    finish()
    await settle()
    expect(applied).toEqual(["rnnoise"])
  })

  it("stays on RNNoise with a notice when the download fails", async () => {
    audio.preload.mockRejectedValue(new Error("HTTP 404"))
    const { mic, state } = setup()
    await publish(mic)
    await settle()

    expect(applied).toEqual(["rnnoise"])
    expect(state.noiseSuppressionNotice.value).toContain("Using RNNoise for this call")
    expect(settings.noiseSuppressionAlgorithm).toBe("deepfilternet")
  })

  it("falls back when the model doesn't start", async () => {
    Object.assign(audio, { loaded: true, failStart: true })
    const { mic, state } = setup()
    await publish(mic)
    expect(applied).toEqual(["rnnoise"])
    expect(state.noiseSuppressionNotice.value).not.toBeNull()
  })

  it("falls back once when it can't keep up, until the next call", async () => {
    audio.loaded = true
    const { mic, state } = setup()
    await publish(mic)
    const fail = audio.onFailure!
    fail("Too slow")
    fail("Too slow")
    await settle()
    expect(applied).toEqual(["deepfilternet", "rnnoise"])

    // A reconnect stays on the fallback.
    await mic.recoverLocalAudioAfterReconnect()
    expect(applied).toEqual(["deepfilternet", "rnnoise", "rnnoise"])

    // The next call reuses the live track and tries again.
    applied.length = 0
    mic.resetNoiseSuppressionFallback()
    expect(state.noiseSuppressionNotice.value).toBeNull()
    await publish(mic)
    expect(applied).toEqual(["deepfilternet"])
  })

  it("tries again after another choice in settings", async () => {
    audio.preload.mockRejectedValue(new Error("offline"))
    const { mic, state } = setup()
    await publish(mic)
    await settle()
    settings.noiseSuppressionAlgorithm = "speex"
    await nextTick()
    expect(state.noiseSuppressionNotice.value).toBeNull()
  })
})

describe("microphone without a 48 kHz rate", () => {
  it.each(["rnnoise", "deepfilternet"])("%s keeps the track alive on Speex", async (algorithm) => {
    sampleRate = 44100
    settings.noiseSuppressionAlgorithm = algorithm
    audio.preload.mockReturnValue(new Promise(() => {}))
    const { mic } = setup()
    await publish(mic)
    expect(applied).toEqual(["speex"])
    expect(stopped).not.toHaveBeenCalled()
  })
})
