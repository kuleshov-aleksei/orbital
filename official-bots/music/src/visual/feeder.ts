// The visualizer's feeder thread (ffmpeg encoders only): owns the ffmpeg
// process. The render worker (worker.ts) copies each frame into a shared slot
// (slots.ts) and sends the slot number here over a MessageChannel; this
// thread writes it to ffmpeg's stdin, gives the slot back once ffmpeg has the
// bytes, and posts the H.264 access units straight to the main thread.
//
// Why a thread of its own: a frame is 8.3 MB at 1080p and goes through a
// 64 KiB pipe, a chunk per event loop turn. In the render worker those turns
// waited behind every draw, so a slow visualization starved ffmpeg as well
// (Orange Pi: encode p95 300+ ms, a third of the frames skipped).

import { parentPort, workerData, type MessagePort } from "node:worker_threads"
import { FfmpegProcess, type EncodedUnit, type FfmpegEncoder } from "./encoder.ts"

export interface FeederInit {
  width: number
  height: number
  fps: number
  encoder: FfmpegEncoder
  /** The ffmpeg binary. */
  ffmpeg: string
  /** bits/s */
  bitrate: number
  /** Frames between keyframes. */
  gop: number
  /** The frame slots (slots.ts), shared with the render worker. */
  slots: SharedArrayBuffer[]
  /** From the render worker: FrameToFeeder; back to it: SlotFree. */
  frames: MessagePort
}

/** Render worker → feeder: slot `slot` holds the frame due at `timestampUs`. */
export interface FrameToFeeder {
  type: "frame"
  slot: number
  timestampUs: number
}
/** Feeder → render worker: the slot is free again. */
export interface SlotFree {
  type: "free"
  slot: number
}

export type ToFeeder =
  /** Encode (someone watches: ffmpeg starts) or pause (ffmpeg stops). Starts paused. */
  | { type: "active"; on: boolean }
  /** Send the stats since the last report. */
  | { type: "report" }
  | { type: "stop" }

export interface FeederStats {
  /** Frame handed to ffmpeg → its access unit back, ms. */
  encodeP95: number
  /** Access unit size, KiB. */
  unitKiBP95: number
  /** Access units with a keyframe. */
  keyframes: number
  /** Access units out. */
  units: number
  /** Frames dropped because ffmpeg was restarting. */
  starved: number
  /** Resume → first access unit, ms; set in the first report after a resume. */
  firstUnitMs?: number
}

export type FromFeeder =
  /** One H.264 access unit (Annex-B). */
  | { type: "unit"; data: ArrayBuffer; key: boolean; timestampUs: number }
  /** ffmpeg stopped; the feeder restarts it after a pause. */
  | { type: "encoder-exit"; error: string; restarting: boolean }
  | { type: "stats"; stats: FeederStats }

const port = parentPort!
const init = workerData as FeederInit
const frames = init.frames
const views = init.slots.map((b) => new Uint8Array(b))

let ffmpeg: FfmpegProcess | null = null
/** Slots written to the current ffmpeg and not yet taken by it. */
let inFlight = new Set<number>()
let active = false
let stopped = false
let restarts = 0
let restartTimer: ReturnType<typeof setTimeout> | undefined
let resumedAt: number | null = null
let firstUnitMs: number | undefined

const emptyStats = () => ({ encode: [] as number[], unitKiB: [] as number[], keyframes: 0, units: 0, starved: 0 })
let stats = emptyStats()

function free(slot: number) {
  frames.postMessage({ type: "free", slot } satisfies SlotFree)
}

/** Gives back every slot the old process still held. */
function freeInFlight() {
  for (const slot of inFlight) free(slot)
  inFlight = new Set()
}

function startEncoder() {
  if (!active || stopped) return
  const proc: FfmpegProcess = new FfmpegProcess(
    init.ffmpeg,
    init.encoder,
    { width: init.width, height: init.height, fps: init.fps, bitrate: init.bitrate, gop: init.gop },
    // A stopped process may still flush a few units: drop them.
    (u) => {
      if (ffmpeg === proc) onUnit(u)
    },
    (error) => {
      // An old process exiting after a pause and resume: not ours anymore.
      if (ffmpeg !== proc) return
      ffmpeg = null
      freeInFlight()
      if (stopped || !active) return
      const restarting = restarts < 5
      port.postMessage({ type: "encoder-exit", error, restarting } satisfies FromFeeder)
      if (restarting) restartTimer = setTimeout(startEncoder, 1000 * 2 ** restarts++)
    },
  )
  ffmpeg = proc
}

function stopEncoder() {
  clearTimeout(restartTimer)
  const proc = ffmpeg
  ffmpeg = null
  proc?.stop()
  freeInFlight()
}

function onUnit(u: EncodedUnit) {
  if (resumedAt !== null) {
    firstUnitMs = Math.round(performance.now() - resumedAt)
    resumedAt = null
  }
  stats.encode.push(u.latencyMs)
  stats.unitKiB.push(u.data.byteLength / 1024)
  stats.units++
  if (u.key) stats.keyframes++
  // A fresh copy from the splitter: transfer its buffer.
  const buf = u.data.buffer as ArrayBuffer
  port.postMessage({ type: "unit", data: buf, key: u.key, timestampUs: u.timestampUs } satisfies FromFeeder, [buf])
}

function onFrame(msg: FrameToFeeder) {
  const proc = ffmpeg
  if (!proc || !active || stopped) {
    if (active) stats.starved++
    free(msg.slot)
    return
  }
  const slot = msg.slot
  inFlight.add(slot)
  const queued = proc.write(views[slot]!, msg.timestampUs, () => {
    // Freed already if the process went away meanwhile.
    if (ffmpeg === proc && inFlight.delete(slot)) free(slot)
  })
  if (!queued) {
    inFlight.delete(slot)
    free(slot)
  }
}

function report() {
  const q = (a: number[], p: number) => {
    if (!a.length) return 0
    const s = [...a].sort((x, y) => x - y)
    return Math.round(s[Math.min(s.length - 1, Math.floor(p * s.length))]! * 100) / 100
  }
  const out: FeederStats = {
    encodeP95: q(stats.encode, 0.95),
    unitKiBP95: q(stats.unitKiB, 0.95),
    keyframes: stats.keyframes,
    units: stats.units,
    starved: stats.starved,
    ...(firstUnitMs !== undefined ? { firstUnitMs } : {}),
  }
  firstUnitMs = undefined
  stats = emptyStats()
  port.postMessage({ type: "stats", stats: out } satisfies FromFeeder)
}

frames.on("message", (msg: FrameToFeeder) => {
  if (msg.type === "frame") onFrame(msg)
})

port.on("message", (msg: ToFeeder) => {
  switch (msg.type) {
    case "active":
      if (msg.on === active || stopped) break
      active = msg.on
      if (active) {
        restarts = 0
        stats = emptyStats()
        firstUnitMs = undefined
        resumedAt = performance.now()
        // A fresh ffmpeg opens with a keyframe: a new viewer doesn't wait for the GOP.
        startEncoder()
      } else {
        resumedAt = null
        stopEncoder()
      }
      break
    case "report":
      report()
      break
    case "stop":
      stopped = true
      active = false
      stopEncoder()
      frames.close()
      port.close()
      break
  }
})
