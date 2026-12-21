// The visualizer's render thread: keeps the analysis ring, runs the frame
// clock and renders each frame with Skia (@napi-rs/canvas). Then either:
//   - ffmpeg encoders: copies the RGBA frame into a shared slot (slots.ts) and
//     hands it to the feeder thread (feeder.ts), which pipes it to ffmpeg and
//     posts the access units to the main thread. No free slot: ffmpeg is
//     behind, and the frame is skipped before it is drawn; or
//   - `webrtc`: posts the RGBA pixels, and rtc-node encodes them.
// The main thread owns the LiveKit source. Rendering here keeps a slow frame
// from delaying audio writes or the gateway; piping in the feeder keeps it
// from delaying ffmpeg.

import { parentPort, workerData, type MessagePort } from "node:worker_threads"
import { createCanvas } from "@napi-rs/canvas"
import { Analyzer, SAMPLE_RATE } from "./analysis.ts"
import { isFfmpegEncoder, type EncoderName } from "./encoder.ts"
import { SlotRing } from "./slots.ts"
import type { FrameToFeeder, SlotFree } from "./feeder.ts"
import { allowsLyrics, type Lyrics } from "../lyrics.ts"
import { NO_SONG, pick, pickLyrics, type SongState, type Visualization } from "./visualizations.ts"

export interface WorkerInit {
  width: number
  height: number
  fps: number
  /** How far the audio output lags what the player wrote (its queue), ms. */
  delayMs: number
  /** Who encodes: an ffmpeg encoder (already probed, run by the feeder) or `webrtc` (raw frames to rtc-node). */
  encoder: EncoderName
  /** ffmpeg encoders: the frame slots and the port to the feeder. */
  slots?: SharedArrayBuffer[]
  feeder?: MessagePort
}

export type ToWorker =
  | { type: "audio"; pcm: Int16Array }
  | { type: "clear" }
  /**
   * A new song (null: nothing plays). Its audio starts with the next "audio"
   * message, at `offsetMs` into the track (0, or where it was when the
   * visualizer started mid-song).
   */
  | { type: "song"; seed: number; song: SongInfo | null }
  /** Timed lyrics for song `id`, when they arrive (null: none). */
  | { type: "lyrics"; id: number; lyrics: Lyrics | null }
  /** A frame buffer coming back from the main thread, free for reuse. */
  | { type: "buffer"; buf: ArrayBuffer }
  /** Render and encode (someone watches) or pause (nobody does; ffmpeg stops). Starts paused. */
  | { type: "active"; on: boolean }
  | { type: "stop" }

export interface SongInfo {
  id: number
  title: string
  author: string
  lengthMs: number
  offsetMs: number
}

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
  /** Frames skipped because ffmpeg hadn't taken the earlier ones yet (no free slot). */
  encoderBusy: number
  /** Frame handed to ffmpeg → its access unit back, ms (ffmpeg encoders; from the feeder). */
  encodeP95: number
  /** Access unit size, KiB (ffmpeg encoders). */
  unitKiBP95: number
  /** Access units with a keyframe. */
  keyframes: number
  /** Access units out (ffmpeg encoders; from the feeder). */
  units?: number
  /** Main thread: access units LiveKit took / refused, and keyframe requests from viewers. */
  accepted?: number
  refused?: number
  keyframeRequests?: number
  /** Resume → first access unit (or frame, `webrtc`), ms; set in the first stats after a resume. */
  firstUnitMs?: number
  frames: number
  visualization: string
  encoder: EncoderName
}

export type FromWorker =
  /** `webrtc`: raw RGBA pixels; send the buffer back after captureFrame. */
  | { type: "frame"; buf: ArrayBuffer; timestampUs: number }
  /** The encode fields (encodeP95, unitKiBP95, keyframes) are 0 here: the main thread adds the feeder's. */
  | { type: "stats"; stats: RenderStats }

const port = parentPort!
const init = workerData as WorkerInit
const { width, height, fps, delayMs } = init
const period = 1000 / fps
const delaySamples = (delayMs / 1000) * SAMPLE_RATE
const frameBytes = width * height * 4

const canvas = createCanvas(width, height)
const ctx = canvas.getContext("2d")
const analyzer = new Analyzer(fps)
let viz: Visualization = pick(Math.random)
let vizStart = performance.now()
let vizFrame = 0
let vizSeed = Math.random()
/** The visualization the last song with timed lyrics got: the next one gets another. */
let lastLyricsViz: string | undefined

/** The song playing, where its audio starts in the analyzer, and its lyrics. */
let song: (SongInfo & { startSample: number; lyrics: Lyrics | null }) | null = null

function setViz(next: Visualization, seed: number) {
  viz = next
  vizSeed = seed
  viz.reset(seed)
  vizStart = performance.now()
  vizFrame = 0
}

/** The song as heard at the playhead (sample). */
function songState(at: number): SongState {
  if (!song) return NO_SONG
  return {
    title: song.title,
    author: song.author,
    lengthMs: song.lengthMs,
    ms: song.offsetMs + ((at - song.startSample) / SAMPLE_RATE) * 1000,
    lyrics: song.lyrics,
  }
}

/** `webrtc` only: free frame buffers; the main thread sends each back after captureFrame. */
const pool: ArrayBuffer[] = isFfmpegEncoder(init.encoder) ? [] : [new ArrayBuffer(frameBytes), new ArrayBuffer(frameBytes), new ArrayBuffer(frameBytes)]

// ---- ffmpeg encoders: frames go to the feeder through shared slots ----
const slots = init.slots ? new SlotRing(init.slots) : null
init.feeder?.on("message", (msg: SlotFree) => {
  if (msg.type === "free") slots?.release(msg.slot)
})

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
      if (song) song.startSample = 0
      break
    case "song":
      song = msg.song ? { ...msg.song, startSample: analyzer.position, lyrics: null } : null
      // The queue ran out: keep the scene, it only loses its text.
      if (!msg.song) break
      // A new song. A lyrics visualization stays while its lyrics are looked
      // up (it shows the title meanwhile); the answer decides.
      if (viz.lyrics) setViz(viz, msg.seed)
      else setViz(pick(() => msg.seed, viz.name), msg.seed)
      break
    case "lyrics":
      if (!allowsLyrics(process.env.VISUALIZER_STYLE)) break
      if (!song || song.id !== msg.id) break
      song.lyrics = msg.lyrics
      // A song with timed lyrics gets the visualization that shows them; one
      // without may get another.
      if (msg.lyrics) {
        const next = pickLyrics(vizSeed, lastLyricsViz)
        if (next.name !== viz.name) setViz(next, vizSeed)
        lastLyricsViz = next.name
      } else if (viz.lyrics) {
        const next = pick(() => vizSeed, viz.name)
        if (next.name !== viz.name) setViz(next, vizSeed)
      }
      break
    case "buffer":
      if (msg.buf.byteLength === frameBytes) pool.push(msg.buf)
      break
    case "active":
      if (msg.on) resume()
      else pause()
      break
    case "stop":
      stopped = true
      clearTimeout(timer)
      init.feeder?.close()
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
let t0 = performance.now()
let n = 0
let stopped = false
/** Someone watches: the clock runs and ffmpeg is up. Starts paused. */
let active = false
let timer: ReturnType<typeof setTimeout> | undefined
/** When the last resume happened, until the first output after it. */
let resumedAt: number | null = null
let firstOutputMs: number | undefined

function resume() {
  if (active || stopped) return
  active = true
  t0 = performance.now()
  n = 0
  resumedAt = t0
  Object.assign(stats, { ...emptyStats(), since: t0 })
  tick()
}

function pause() {
  if (!active) return
  active = false
  clearTimeout(timer)
  resumedAt = null
}

function noteFirstOutput() {
  if (resumedAt === null) return
  firstOutputMs = Math.round(performance.now() - resumedAt)
  resumedAt = null
}

const emptyStats = () => ({
  draw: [] as number[],
  read: [] as number[],
  total: [] as number[],
  late: 0,
  starved: 0,
  encoderBusy: 0,
  sent: 0,
})
const stats = { ...emptyStats(), since: t0 }

function tick() {
  if (stopped || !active) return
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
  // Before drawing: a frame with nowhere to go costs no CPU.
  const slot = slots ? slots.take() : null
  if (encoded && slot === null) {
    stats.encoderBusy++
    return
  }
  const buf = encoded ? null : pool.pop()
  if (!encoded && !buf) {
    stats.starved++
    return
  }
  const start = performance.now()
  const at = currentPlayhead(start)
  const f = analyzer.features(at)
  viz.render(ctx, f, { frame: vizFrame++, time: (start - vizStart) / 1000, width, height, song: songState(at) })
  const drawn = performance.now()
  const pixels = canvas.data()
  const done = performance.now()
  stats.draw.push(drawn - start)
  stats.read.push(done - drawn)
  stats.total.push(done - start)
  if (encoded) {
    // canvas.data()'s buffer can't move to another thread: copy it into the slot.
    slots!.view(slot!).set(pixels)
    init.feeder!.postMessage({ type: "frame", slot: slot!, timestampUs } satisfies FrameToFeeder)
    stats.sent++
    return
  }
  new Uint8Array(buf!).set(pixels)
  noteFirstOutput()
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
    encodeP95: 0,
    unitKiBP95: 0,
    keyframes: 0,
    ...(firstOutputMs !== undefined ? { firstUnitMs: firstOutputMs } : {}),
    frames: stats.sent,
    visualization: viz.name,
    encoder: init.encoder,
  }
  port.postMessage({ type: "stats", stats: out } satisfies FromWorker)
  firstOutputMs = undefined
  Object.assign(stats, { ...emptyStats(), since: now })
}

// Warm Skia up now (shaders, glyphs, the first readback): the first frame
// after a resume would otherwise take ~0.5 s and make the viewer wait.
// Warm the text renderer only if Stage can appear.
const warmSong: SongState = { ...NO_SONG, title: "Warm-up", author: "Orbital" }
for (const v of allowsLyrics(process.env.VISUALIZER_STYLE) && !viz.lyrics ? [viz, pickLyrics()] : [viz]) {
  v.render(ctx, analyzer.features(0), { frame: 0, time: 0, width, height, song: warmSong })
}
viz.reset(vizSeed)
canvas.data()

// Paused until the main thread says someone watches ({type: "active", on: true}).
