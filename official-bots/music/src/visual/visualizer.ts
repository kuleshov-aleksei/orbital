// The visualizer, main-thread side: feeds the audio the player writes to the
// render worker and passes what it produces to LiveKit:
//   - ffmpeg encoders: the render worker hands its frames to the feeder
//     worker (feeder.ts, through shared slots), which runs ffmpeg; its H.264
//     access units go into an EncodedSource (sent as is);
//   - `webrtc`: RGBA frames into a VideoSource (rtc-node encodes VP8). Each
//     buffer goes straight back to the worker: captureFrame copies it.
// Visualizer.create() picks the encoder: the configured one if its probe
// passes, else libx264, else none (the bot then plays audio only).
// It starts paused: setWatched(true) when someone watches the screen share
// (viewers.ts) starts rendering and encoding; it pauses again idleMs after the
// last viewer leaves. Lyrics are looked up only while someone watches, once
// per song.

import { MessageChannel, Worker, type MessagePort } from "node:worker_threads"
import { VideoBufferType, VideoFrame, VideoSource } from "@livekit/rtc-node"
import { EncodedSource } from "./encoded-source.ts"
import { isFfmpegEncoder, probe, type EncoderName, type FfmpegEncoder } from "./encoder.ts"
import { allowsLyrics, type LyricsLoader } from "../lyrics.ts"
import type { Track } from "../nodelink.ts"
import { SlotRing } from "./slots.ts"
import type { FeederInit, FeederStats, FromFeeder, ToFeeder } from "./feeder.ts"
import type { FromWorker, RenderStats, SongInfo, ToWorker, WorkerInit } from "./worker.ts"

/** Frame slots between the render worker and the feeder: one being drawn into, one in the pipe, one spare. */
const SLOTS = 3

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
  /** How long to keep rendering after the last viewer leaves, ms (default 5000): a quick rejoin doesn't restart ffmpeg. */
  idleMs?: number
  /** Timed lyrics for a song (off when absent). */
  loadLyrics?: LyricsLoader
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
  /** ffmpeg encoders: the thread that runs ffmpeg. */
  private readonly feeder: Worker | null = null
  /** Render stats waiting for the feeder's answer to "report". */
  private pendingStats: RenderStats | null = null
  private readonly opts: VisualizerOptions
  private feedbackTimer: ReturnType<typeof setInterval> | undefined
  private idleTimer: ReturnType<typeof setTimeout> | undefined
  private active = false
  private keyframeRequests = 0
  /** Access units LiveKit took / refused since the last stats. */
  private accepted = 0
  private refused = 0
  private closed = false
  private songId = 0
  private song: Track | null = null
  /** The current song's lyrics were asked for (or it can't have any). */
  private lyricsAsked = false
  private lyricsAbort: AbortController | null = null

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
      this.source = new EncodedSource(opts.width, opts.height)
    } else {
      this.source = new VideoSource(opts.width, opts.height)
    }
    const init: WorkerInit = {
      width: opts.width,
      height: opts.height,
      fps: opts.fps,
      delayMs: opts.delayMs,
      encoder,
    }
    let transferList: MessagePort[] = []
    if (isFfmpegEncoder(encoder)) {
      const slots = new SlotRing(SLOTS, opts.width * opts.height * 4)
      const channel = new MessageChannel()
      const feederInit: FeederInit = {
        width: opts.width,
        height: opts.height,
        fps: opts.fps,
        encoder,
        ffmpeg: opts.ffmpeg,
        bitrate: opts.bitrate,
        gop: gopFrames(opts),
        slots: slots.buffers,
        frames: channel.port2,
      }
      this.feeder = new Worker(new URL("./feeder.ts", import.meta.url), { workerData: feederInit, transferList: [channel.port2] })
      this.feeder.unref()
      this.feeder.on("message", (msg: FromFeeder) => this.onFeederMessage(msg))
      this.feeder.on("error", (err: Error) => opts.log?.(`visualizer feeder failed: ${err.message}`))
      init.slots = slots.buffers
      init.feeder = channel.port1
      transferList = [channel.port1]
    }
    this.worker = new Worker(new URL("./worker.ts", import.meta.url), { workerData: init, transferList })
    this.worker.unref()
    this.worker.on("message", (msg: FromWorker) => this.onMessage(msg))
    this.worker.on("error", (err: Error) => opts.log?.(`visualizer worker failed: ${err.message}`))
  }

  private onMessage(msg: FromWorker) {
    switch (msg.type) {
      case "stats":
        if (this.feeder && !this.closed) {
          // The encode side of the same 5 s comes from the feeder.
          this.pendingStats = msg.stats
          this.postFeeder({ type: "report" })
        } else this.report(msg.stats)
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

  private onFeederMessage(msg: FromFeeder) {
    switch (msg.type) {
      case "stats": {
        const render = this.pendingStats
        this.pendingStats = null
        if (render) this.report(render, msg.stats)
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
    }
  }

  /** One stats line for the last 5 s: the render worker's, plus the feeder's encode side. */
  private report(render: RenderStats, enc?: FeederStats) {
    const s: RenderStats = {
      ...render,
      ...(enc
        ? {
            encodeP95: enc.encodeP95,
            unitKiBP95: enc.unitKiBP95,
            keyframes: enc.keyframes,
            units: enc.units,
            starved: render.starved + enc.starved,
            ...(enc.firstUnitMs !== undefined ? { firstUnitMs: enc.firstUnitMs } : {}),
          }
        : {}),
      accepted: this.accepted,
      refused: this.refused,
      keyframeRequests: this.keyframeRequests,
    }
    this.keyframeRequests = this.accepted = this.refused = 0
    if (this.opts.onStats) this.opts.onStats(s)
    else {
      this.opts.log?.(
        `visualizer (${s.encoder}, ${s.visualization}): ${s.fps} fps, draw p50 ${s.drawP50} / p95 ${s.drawP95} ms, readback p95 ${s.readP95} ms, encode p95 ${s.encodeP95} ms, late ${s.late}, busy ${s.encoderBusy}, refused ${s.refused}, keyframe requests ${s.keyframeRequests}${s.firstUnitMs !== undefined ? `, first frame ${s.firstUnitMs} ms after resume` : ""}`,
      )
    }
  }

  private post(msg: ToWorker, transfer: ArrayBuffer[] = []) {
    if (!this.closed) this.worker.postMessage(msg, transfer)
  }

  private postFeeder(msg: ToFeeder) {
    if (!this.closed) this.feeder?.postMessage(msg)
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

  /** Whether anyone watches: render now, or pause after the idle grace. */
  setWatched(watched: boolean) {
    if (this.closed) return
    clearTimeout(this.idleTimer)
    this.idleTimer = undefined
    if (watched) this.setActive(true)
    else if (this.active) {
      this.idleTimer = setTimeout(() => this.setActive(false), this.opts.idleMs ?? 5000)
      this.idleTimer.unref()
    }
  }

  /** True while rendering and encoding. */
  get rendering() {
    return this.active
  }

  private setActive(on: boolean) {
    if (this.active === on || this.closed) return
    this.active = on
    // The feeder first: ffmpeg is starting by the time the first frame comes.
    this.postFeeder({ type: "active", on })
    this.post({ type: "active", on })
    if (on) this.askLyrics()
    clearInterval(this.feedbackTimer)
    this.feedbackTimer = undefined
    const source = this.source
    if (on && source instanceof EncodedSource) {
      // Viewers ask for a keyframe when they join or lose packets; the fixed GOP answers it.
      this.feedbackTimer = setInterval(() => {
        if (source.feedback().keyframeRequested) this.keyframeRequests++
      }, 250)
      this.feedbackTimer.unref()
    }
  }

  /**
   * A new song (null: nothing plays): pick a visualization and palette. Call
   * it before the song's first audio frame, or with where the song is
   * (`positionMs`, what the player wrote) when the visualizer starts mid-song.
   */
  nextSong(track: Track | null, positionMs = 0) {
    this.lyricsAbort?.abort()
    this.lyricsAbort = null
    this.song = track
    const id = ++this.songId
    const info: SongInfo | null = track
      ? {
          id,
          title: track.info.title,
          author: track.info.author,
          lengthMs: track.info.isStream ? 0 : track.info.length,
          offsetMs: positionMs,
        }
      : null
    this.post({ type: "song", seed: Math.random(), song: info })
    this.lyricsAsked = !allowsLyrics(process.env.VISUALIZER_STYLE) || !track || track.info.isStream || !this.opts.loadLyrics
    if (this.active) this.askLyrics()
  }

  /** Looks the current song's lyrics up, once; the worker gets them when they arrive. */
  private askLyrics() {
    const track = this.song
    const load = this.opts.loadLyrics
    if (this.lyricsAsked || !track || !load || this.closed) return
    this.lyricsAsked = true
    const id = this.songId
    const abort = new AbortController()
    this.lyricsAbort = abort
    load(track, abort.signal)
      .catch(() => null)
      .then((lyrics) => {
        if (abort.signal.aborted || id !== this.songId) return
        this.lyricsAbort = null
        this.opts.log?.(lyrics ? `visualizer: lyrics timed by ${lyrics.mode}, ${lyrics.lines.length} lines` : "visualizer: no timed lyrics")
        this.post({ type: "lyrics", id, lyrics })
      })
  }

  async close() {
    if (this.closed) return
    this.post({ type: "stop" })
    this.postFeeder({ type: "stop" })
    this.closed = true
    this.lyricsAbort?.abort()
    clearInterval(this.feedbackTimer)
    clearTimeout(this.idleTimer)
    // Let the workers stop (the feeder stops ffmpeg) and exit by themselves; terminate if it takes too long.
    const workers = this.feeder ? [this.worker, this.feeder] : [this.worker]
    const exited = Promise.all(workers.map((w) => new Promise((resolve) => w.once("exit", resolve))))
    await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 2000))])
    await Promise.all(workers.map((w) => w.terminate().catch(() => 0)))
    if (this.source instanceof EncodedSource) this.source.close()
    else await this.source.close().catch(() => {})
  }
}
