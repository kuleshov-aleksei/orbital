// The visualizer's worker thread: keeps the analysis ring, runs the frame
// clock and renders each frame with Skia (@napi-rs/canvas). Then either:
//   - ffmpeg encoders: pipes the RGBA frame to ffmpeg (encoder.ts) and posts
//     the H.264 access units to the main thread (a few KB each), or
//   - `webrtc`: posts the RGBA pixels, and rtc-node encodes them.
// The main thread owns the LiveKit source. Rendering and piping here keep a
// slow frame from delaying audio writes or the gateway.

import { parentPort, workerData } from "node:worker_threads"
import { createCanvas } from "@napi-rs/canvas"
import { Analyzer, SAMPLE_RATE } from "./analysis.ts"
import { FfmpegProcess, isFfmpegEncoder, type EncodedUnit, type EncoderName } from "./encoder.ts"
import { pick, type Visualization } from "./visualizations.ts"

export interface WorkerInit {
  width: number
  height: number
  fps: number
  /** How far the audio output lags what the player wrote (its queue), ms. */
  delayMs: number
  /** Who encodes: an ffmpeg encoder (already probed) or `webrtc` (raw frames to rtc-node). */
  encoder: EncoderName
  /** The ffmpeg binary (ffmpeg encoders only). */
  ffmpeg: string
  /** bits/s and frames between keyframes (ffmpeg encoders only). */
  bitrate: number
  gop: number
}

export type ToWorker =
  | { type: "audio"; pcm: Int16Array }
  | { type: "clear" }
  | { type: "song"; seed: number }
  /** A frame buffer coming back from the main thread, free for reuse. */
  | { type: "buffer"; buf: ArrayBuffer }
  | { type: "stop" }

export interface RenderStats {
  /** Frames sent per second over the period. */
  fps: number
  /** Time to draw a frame (Skia), ms. */
  drawP50: number
  drawP95: number
  /** Time to read the pixels back and copy them, ms. */
  readP95: number
  /** Draw + read, ms. */
  totalP95: number
  totalMax: number
  /** Frames skipped because the clock ran late. */
  late: number
  /** Frames skipped because the main thread hadn't returned a buffer. */
  starved: number
  /** Frames skipped because ffmpeg hadn't taken the previous one yet. */
  encoderBusy: number
  /** Frame written to ffmpeg → its access unit back, ms (ffmpeg encoders). */
  encodeP95: number
  /** Access unit size, KiB (ffmpeg encoders). */
  unitKiBP95: number
  /** Access units with a keyframe. */
  keyframes: number
  /** Main thread: access units LiveKit took / refused, and keyframe requests from viewers. */
  accepted?: number
  refused?: number
  keyframeRequests?: number
  frames: number
  visualization: string
  encoder: EncoderName
}

export type FromWorker =
  /** `webrtc`: raw RGBA pixels; send the buffer back after captureFrame. */
  | { type: "frame"; buf: ArrayBuffer; timestampUs: number }
  /** ffmpeg encoders: one H.264 access unit (Annex-B). */
  | { type: "unit"; data: ArrayBuffer; key: boolean; timestampUs: number }
  /** ffmpeg stopped; the worker restarts it after a pause. */
  | { type: "encoder-exit"; error: string; restarting: boolean }
  | { type: "stats"; stats: RenderStats }

const port = parentPort!
const init = workerData as WorkerInit
const { width, height, fps, delayMs } = init
const period = 1000 / fps
const delaySamples = (delayMs / 1000) * SAMPLE_RATE
const frameBytes = width * height * 4

const canvas = createCanvas(width, height)
const ctx = canvas.getContext("2d")
const analyzer = new Analyzer()
let viz: Visualization = pick(Math.random)
viz.reset(Math.random())
let vizStart = performance.now()
let vizFrame = 0

/** `webrtc` only: free frame buffers; the main thread sends each back after captureFrame. */
const pool: ArrayBuffer[] = isFfmpegEncoder(init.encoder) ? [] : [new ArrayBuffer(frameBytes), new ArrayBuffer(frameBytes), new ArrayBuffer(frameBytes)]

// ---- ffmpeg: started now, restarted after a crash (5 times, then given up) ----
let ffmpeg: FfmpegProcess | null = null
let restarts = 0
function startEncoder() {
  const encoder = init.encoder
  if (!isFfmpegEncoder(encoder)) return
  ffmpeg = new FfmpegProcess(
    init.ffmpeg,
    encoder,
    { width, height, fps, bitrate: init.bitrate, gop: init.gop },
    onUnit,
    (error) => {
      ffmpeg = null
      if (stopped) return
      const restarting = restarts < 5
      port.postMessage({ type: "encoder-exit", error, restarting } satisfies FromWorker)
      if (restarting) setTimeout(startEncoder, 1000 * 2 ** restarts++)
    },
  )
}
function onUnit(u: EncodedUnit) {
  stats.encode.push(u.latencyMs)
  stats.unitKiB.push(u.data.byteLength / 1024)
  if (u.key) stats.keyframes++
  // A fresh copy from the splitter: transfer its buffer.
  const buf = u.data.buffer as ArrayBuffer
  port.postMessage({ type: "unit", data: buf, key: u.key, timestampUs: u.timestampUs } satisfies FromWorker, [buf])
}

let lastAudioAt = 0
let playhead = 0

port.on("message", (msg: ToWorker) => {
  switch (msg.type) {
    case "audio":
      analyzer.pushStereo(msg.pcm)
      lastAudioAt = performance.now()
      break
    case "clear":
      analyzer.reset()
      playhead = 0
      break
    case "song":
      viz = pick(() => msg.seed, viz.name)
      viz.reset(msg.seed)
      vizStart = performance.now()
      vizFrame = 0
      break
    case "buffer":
      if (msg.buf.byteLength === frameBytes) pool.push(msg.buf)
      break
    case "stop":
      stopped = true
      clearTimeout(timer)
      ffmpeg?.stop()
      port.close()
      break
  }
})

/**
 * Where the listeners are: what the player wrote minus the output's queue,
 * advancing in real time between writes, never past the newest sample (a
 * pause runs out of audio and falls to silence).
 */
function currentPlayhead(now: number): number {
  const sinceWrite = lastAudioAt ? ((now - lastAudioAt) / 1000) * SAMPLE_RATE : 0
  const at = Math.min(analyzer.position, analyzer.position - delaySamples + sinceWrite)
  playhead = Math.max(playhead, at)
  return playhead
}

// ---- frame clock: frame n is due at t0 + n·period; late frames are skipped ----
const t0 = performance.now()
let n = 0
let stopped = false
let timer: ReturnType<typeof setTimeout> | undefined

const stats = {
  draw: [] as number[],
  read: [] as number[],
  total: [] as number[],
  encode: [] as number[],
  unitKiB: [] as number[],
  late: 0,
  starved: 0,
  encoderBusy: 0,
  keyframes: 0,
  sent: 0,
  since: t0,
}

function tick() {
  if (stopped) return
  const now = performance.now()
  const behind = Math.floor((now - (t0 + n * period)) / period)
  if (behind >= 1) {
    stats.late += behind
    n += behind
  }
  const due = t0 + n * period
  n++
  renderFrame(due)
  maybeReport(now)
  timer = setTimeout(tick, Math.max(0, t0 + n * period - performance.now()))
}

function renderFrame(due: number) {
  const timestampUs = Math.round((performance.timeOrigin + due) * 1000)
  const encoded = isFfmpegEncoder(init.encoder)
  if (encoded && !ffmpeg) {
    stats.starved++ // ffmpeg is restarting
    return
  }
  const buf = encoded ? null : pool.pop()
  if (!encoded && !buf) {
    stats.starved++
    return
  }
  const start = performance.now()
  const f = analyzer.features(currentPlayhead(start))
  viz.render(ctx, f, { frame: vizFrame++, time: (start - vizStart) / 1000, width, height })
  const drawn = performance.now()
  const pixels = canvas.data()
  const done = performance.now()
  stats.draw.push(drawn - start)
  stats.read.push(done - drawn)
  stats.total.push(done - start)
  if (encoded) {
    // canvas.data() is a fresh copy each frame: ffmpeg can have it as is.
    if (ffmpeg!.write(pixels, timestampUs)) stats.sent++
    else stats.encoderBusy++
    return
  }
  new Uint8Array(buf!).set(pixels)
  stats.sent++
  port.postMessage({ type: "frame", buf: buf!, timestampUs } satisfies FromWorker, [buf!])
}

function maybeReport(now: number) {
  if (now - stats.since < 5000) return
  const q = (a: number[], p: number) => {
    if (!a.length) return 0
    const s = [...a].sort((x, y) => x - y)
    return Math.round(s[Math.min(s.length - 1, Math.floor(p * s.length))]! * 100) / 100
  }
  const out: RenderStats = {
    fps: Math.round((stats.sent / ((now - stats.since) / 1000)) * 10) / 10,
    drawP50: q(stats.draw, 0.5),
    drawP95: q(stats.draw, 0.95),
    readP95: q(stats.read, 0.95),
    totalP95: q(stats.total, 0.95),
    totalMax: q(stats.total, 1),
    late: stats.late,
    starved: stats.starved,
    encoderBusy: stats.encoderBusy,
    encodeP95: q(stats.encode, 0.95),
    unitKiBP95: q(stats.unitKiB, 0.95),
    keyframes: stats.keyframes,
    frames: stats.sent,
    visualization: viz.name,
    encoder: init.encoder,
  }
  port.postMessage({ type: "stats", stats: out } satisfies FromWorker)
  Object.assign(stats, { draw: [], read: [], total: [], encode: [], unitKiB: [], late: 0, starved: 0, encoderBusy: 0, keyframes: 0, sent: 0, since: now })
}

startEncoder()
tick()
