import { Track } from "livekit-client"
import type { AudioProcessorOptions, TrackProcessor } from "livekit-client"
import type { NoiseSuppressionAlgorithm } from "@/types/audio"
import { debugError, debugLog } from "@/utils/debug"
import assets from "./dfn3Assets.json"
// no-inline: the CSP doesn't allow scripts from data: URLs.
import workletPath from "./dfn3.worklet.js?url&no-inline"

const SAMPLE_RATE = 48000
/** The most the noise is reduced. Without a limit voices start to sound metallic. */
const LIMIT_DB = 45
const DOWNLOAD_TIMEOUT_MS = 60_000
const START_TIMEOUT_MS = 10_000

/** Uploaded by scripts/upload-noise-model.sh. */
const ASSETS_URL = (
  import.meta.env.VITE_DFN3_ASSETS_URL || "https://orbital-updates.encamy.com/models/dfn3"
).replace(/\/+$/, "")

interface Dfn3Assets {
  module: WebAssembly.Module
  model: ArrayBuffer
}

type WorkletMessage =
  { type: "ready" } | { type: "error"; message: string } | { type: "overload"; load: number }

let assetsPromise: Promise<Dfn3Assets> | null = null
let loadedAssets: Dfn3Assets | null = null

async function download(file: keyof typeof assets.files): Promise<ArrayBuffer> {
  const response = await fetch(`${ASSETS_URL}/${assets.build}/${file}`, {
    credentials: "omit",
    integrity: assets.files[file],
    signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
  })
  if (!response.ok) throw new Error(`${file}: HTTP ${response.status}`)
  return response.arrayBuffer()
}

/** Downloads the model (about 13 MB, then cached by the browser) once per page. */
export function preloadDeepFilterNet(): Promise<unknown> {
  if (assetsPromise) return assetsPromise
  debugLog("[DeepFilterNet][INFO]: Downloading model...")
  const promise = Promise.all([
    download("dfn3.wasm").then((bytes) => WebAssembly.compile(bytes)),
    download("DeepFilterNet3_onnx.tar.gz"),
  ]).then(([module, model]) => {
    debugLog("[DeepFilterNet][INFO]: Model downloaded")
    loadedAssets = { module, model }
    return loadedAssets
  })
  // Forget a failure, so the next call tries again.
  promise.catch(() => {
    assetsPromise = null
  })
  assetsPromise = promise
  return promise
}

/** Whether a processor can start without waiting for the download. */
export function isDeepFilterNetLoaded(): boolean {
  return loadedAssets !== null
}

function withTimeout<T>(promise: Promise<T>, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} timed out`)), START_TIMEOUT_MS)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

export class DeepFilterNetProcessor implements TrackProcessor<
  Track.Kind.Audio,
  AudioProcessorOptions
> {
  name = "deepfilternet" as NoiseSuppressionAlgorithm
  processedTrack?: MediaStreamTrack

  // Its own context, not LiveKit's: the model needs exactly 48 kHz, and only
  // closing the context releases its WASM memory.
  private context?: AudioContext
  private source?: MediaStreamAudioSourceNode
  private workletNode?: AudioWorkletNode
  private failed = false

  /**
   * @param onFailure Called at most once, when the running model breaks or the
   * device can't keep up. Never called for a failed init() (which throws) or
   * after destroy().
   */
  constructor(private readonly onFailure?: (reason: string) => void) {}

  async init(opts: AudioProcessorOptions): Promise<void> {
    debugLog("[DeepFilterNet][INFO]: Initializing processor")
    try {
      await preloadDeepFilterNet()
      if (!loadedAssets) throw new Error("Model not loaded")

      const context = new AudioContext({ sampleRate: SAMPLE_RATE, latencyHint: "interactive" })
      this.context = context
      if (context.sampleRate !== SAMPLE_RATE) {
        throw new Error(`Got a ${context.sampleRate} Hz audio context`)
      }
      await withTimeout(
        Promise.all([context.resume(), context.audioWorklet.addModule(workletPath)]),
        "Audio context",
      )

      const mono = {
        channelCount: 1,
        channelCountMode: "explicit",
        channelInterpretation: "speakers",
      } as const
      const node = new AudioWorkletNode(context, "orbital-dfn3", {
        ...mono,
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [1],
        processorOptions: { ...loadedAssets, limitDb: LIMIT_DB },
      })
      this.workletNode = node
      await withTimeout(this.whenReady(node), "Model start")

      const destination = new MediaStreamAudioDestinationNode(context, mono)
      node.connect(destination)
      this.connectSource(context, opts.track)
      this.processedTrack = destination.stream.getAudioTracks()[0]

      // The system can pause the context (a phone call, a device change).
      context.onstatechange = () => {
        if (this.context === context && context.state !== "running" && context.state !== "closed") {
          context.resume().catch(() => {})
        }
      }
      debugLog("[DeepFilterNet][INFO]: Processor initialized")
    } catch (error) {
      debugError("[DeepFilterNet][ERROR]: Failed to initialize processor", error)
      await this.destroy()
      throw error
    }
  }

  /** A new microphone track (unmute, device change): the loaded model stays. */
  async restart(opts: AudioProcessorOptions): Promise<void> {
    if (this.context?.state === "running" && this.workletNode && !this.failed) {
      debugLog("[DeepFilterNet][INFO]: Switching the processor to a new track")
      this.connectSource(this.context, opts.track)
      return
    }
    await this.destroy()
    await this.init(opts)
  }

  async destroy(): Promise<void> {
    const context = this.context
    this.context = undefined
    this.source?.disconnect()
    this.source = undefined
    this.workletNode?.port.postMessage("destroy")
    this.workletNode?.disconnect()
    this.workletNode = undefined
    this.processedTrack = undefined
    this.failed = false
    if (context && context.state !== "closed") {
      await context.close().catch(() => {})
      debugLog("[DeepFilterNet][INFO]: Processor destroyed")
    }
  }

  private connectSource(context: AudioContext, track: MediaStreamTrack): void {
    // Create the new source first: if it throws, the old one stays connected.
    const source = context.createMediaStreamSource(new MediaStream([track]))
    this.source?.disconnect()
    this.source = source
    if (this.workletNode) source.connect(this.workletNode)
  }

  private whenReady(node: AudioWorkletNode): Promise<void> {
    return new Promise((resolve, reject) => {
      let ready = false
      const fail = (reason: string) => {
        if (!ready) reject(new Error(reason))
        else this.reportFailure(node, reason)
      }
      node.onprocessorerror = () => fail("The audio worklet crashed")
      node.port.onmessage = ({ data }: MessageEvent<WorkletMessage>) => {
        if (data.type === "ready") {
          ready = true
          resolve()
        } else if (data.type === "error") {
          fail(data.message)
        } else {
          fail(`Too slow: ${Math.round(data.load * 100)}% of real time`)
        }
      }
    })
  }

  private reportFailure(node: AudioWorkletNode, reason: string): void {
    if (this.failed || this.workletNode !== node) return
    this.failed = true
    debugError(`[DeepFilterNet][ERROR]: ${reason}`)
    this.onFailure?.(reason)
  }
}
