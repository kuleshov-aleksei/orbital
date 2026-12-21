// The visualizer, main-thread side: feeds the audio the player writes to the
// render worker and passes what it produces to LiveKit:
//   - ffmpeg encoders: H.264 access units into an EncodedSource (sent as is);
//   - `webrtc`: RGBA frames into a VideoSource (rtc-node encodes VP8). Each
//     buffer goes straight back to the worker: captureFrame copies it.
// Visualizer.create() picks the encoder: the configured one if its probe
// passes, else libx264, else none (the bot then plays audio only).

import { Worker } from "node:worker_threads"
import { VideoBufferType, VideoFrame, VideoSource } from "@livekit/rtc-node"
import { EncodedSource } from "./encoded-source.ts"
import { isFfmpegEncoder, probe, type EncoderName, type FfmpegEncoder } from "./encoder.ts"
import type { FromWorker, RenderStats, ToWorker, WorkerInit } from "./worker.ts"

export interface VisualizerOptions {
  width: number
  height: number
  fps: number
  /** bits/s */
  bitrate: number
  /** Seconds between keyframes (ffmpeg encoders). */
  gopSeconds: number
  /** The encoder to use; falls back to libx264 when it doesn't work here. */
  encoder: EncoderName
  /** The ffmpeg binary. */
  ffmpeg: string
  /** The audio output's queue, ms (what the listeners hear lags the writes by this). */
  delayMs: number
  log?: (line: string) => void
  /** Called with the worker's stats every 5 s (defaults to a log line). */
  onStats?: (stats: RenderStats) => void
}

/** Probe results per encoder and settings, kept for the process: a join doesn't wait for ffmpeg again. */
const probes = new Map<string, Promise<string | null>>()
function cachedProbe(o: VisualizerOptions, encoder: FfmpegEncoder) {
  const key = `${o.ffmpeg}|${encoder}|${o.width}x${o.height}@${o.fps}`
  let p = probes.get(key)
  if (!p) {
    p = probe(o.ffmpeg, encoder, { width: o.width, height: o.height, fps: o.fps, bitrate: o.bitrate, gop: gopFrames(o) })
    probes.set(key, p)
  }
  return p
}

const gopFrames = (o: VisualizerOptions) => Math.max(1, Math.round(o.gopSeconds * o.fps))

/** The encoder that works here: the configured one, else libx264, else null. Logs why it fell back. */
export async function chooseEncoder(o: VisualizerOptions): Promise<EncoderName | null> {
  if (!isFfmpegEncoder(o.encoder)) return o.encoder
  const tried = o.encoder === "libx264" ? ["libx264" as const] : [o.encoder, "libx264" as const]
  for (const encoder of tried) {
    const error = await cachedProbe(o, encoder)
    if (!error) return encoder
    o.log?.(`visualizer: encoder ${encoder} doesn't work here: ${error}`)
  }
  return null
}

export class Visualizer {
  /** What the video track is created from. */
  readonly source: VideoSource | EncodedSource
  readonly encoder: EncoderName
  private readonly worker: Worker
  private readonly opts: VisualizerOptions
  private feedbackTimer: ReturnType<typeof setInterval> | undefined
  private keyframeRequests = 0
  /** Access units LiveKit took / refused since the last stats. */
  private accepted = 0
  private refused = 0
  private closed = false

  /** A visualizer with a working encoder, or null (then the bot plays audio only). */
  static async create(opts: VisualizerOptions): Promise<Visualizer | null> {
    const encoder = await chooseEncoder(opts)
    if (!encoder) return null
    if (encoder !== opts.encoder) opts.log?.(`visualizer: using ${encoder} instead of ${opts.encoder}`)
    return new Visualizer(opts, encoder)
  }

  private constructor(opts: VisualizerOptions, encoder: EncoderName) {
    this.opts = opts
    this.encoder = encoder
    if (isFfmpegEncoder(encoder)) {
      const source = new EncodedSource(opts.width, opts.height)
      this.source = source
      // Viewers ask for a keyframe when they join or lose packets; the fixed GOP answers it.
      this.feedbackTimer = setInterval(() => {
        if (source.feedback().keyframeRequested) this.keyframeRequests++
      }, 250)
      this.feedbackTimer.unref()
    } else {
      this.source = new VideoSource(opts.width, opts.height)
    }
    const init: WorkerInit = {
      width: opts.width,
      height: opts.height,
      fps: opts.fps,
      delayMs: opts.delayMs,
      encoder,
      ffmpeg: opts.ffmpeg,
      bitrate: opts.bitrate,
      gop: gopFrames(opts),
    }
    this.worker = new Worker(new URL("./worker.ts", import.meta.url), { workerData: init })
    this.worker.unref()
    this.worker.on("message", (msg: FromWorker) => this.onMessage(msg))
    this.worker.on("error", (err: Error) => opts.log?.(`visualizer worker failed: ${err.message}`))
  }

  private onMessage(msg: FromWorker) {
    switch (msg.type) {
      case "stats": {
        const s = { ...msg.stats, accepted: this.accepted, refused: this.refused, keyframeRequests: this.keyframeRequests }
        if (this.opts.onStats) this.opts.onStats(s)
        else {
          this.opts.log?.(
            `visualizer (${s.encoder}): ${s.fps} fps, draw p50 ${s.drawP50} / p95 ${s.drawP95} ms, readback p95 ${s.readP95} ms, encode p95 ${s.encodeP95} ms, late ${s.late}, busy ${s.encoderBusy}, refused ${s.refused}, keyframe requests ${s.keyframeRequests}`,
          )
        }
        this.keyframeRequests = this.accepted = this.refused = 0
        return
      }
      case "encoder-exit":
        this.opts.log?.(`visualizer: ffmpeg stopped (${msg.error}); ${msg.restarting ? "restarting" : "giving up"}`)
        return
      case "unit":
        if (!this.closed && this.source instanceof EncodedSource) {
          if (this.source.capture(new Uint8Array(msg.data), msg.key, msg.timestampUs)) this.accepted++
          else this.refused++
        }
        return
      case "frame":
        if (!this.closed && this.source instanceof VideoSource) {
          try {
            const frame = new VideoFrame(new Uint8Array(msg.buf), this.opts.width, this.opts.height, VideoBufferType.RGBA)
            this.source.captureFrame(frame, BigInt(msg.timestampUs))
          } catch {
            // The source closed under us (leave, reconnect): drop the frame.
          }
        }
        this.post({ type: "buffer", buf: msg.buf }, [msg.buf])
        return
    }
  }

  private post(msg: ToWorker, transfer: ArrayBuffer[] = []) {
    if (!this.closed) this.worker.postMessage(msg, transfer)
  }

  /** A 20 ms stereo frame the player just wrote. */
  tap(pcm: Int16Array) {
    // The player keeps no reference to a written frame, but copy anyway: the
    // AudioSource may still read it.
    const copy = pcm.slice()
    this.post({ type: "audio", pcm: copy }, [copy.buffer as ArrayBuffer])
  }

  /** The output dropped its queue (skip, stop). */
  clear() {
    this.post({ type: "clear" })
  }

  /** A new song: pick a visualization and palette. */
  nextSong() {
    this.post({ type: "song", seed: Math.random() })
  }

  async close() {
    if (this.closed) return
    this.post({ type: "stop" })
    this.closed = true
    clearInterval(this.feedbackTimer)
    // Let the worker stop ffmpeg and exit by itself; terminate if it takes too long.
    const exited = new Promise((resolve) => this.worker.once("exit", resolve))
    await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 2000))])
    await this.worker.terminate().catch(() => 0)
    if (this.source instanceof EncodedSource) this.source.close()
    else await this.source.close().catch(() => {})
  }
}
