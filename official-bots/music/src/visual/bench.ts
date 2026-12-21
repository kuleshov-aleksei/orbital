// Visualizer benchmark: how long each visualization takes to draw and read
// back at a given size, on this machine. Lives under src/ because the image
// ships only src/, so it runs inside the deployed container:
//
//   docker exec orbital-bot-music-1 node src/visual/bench.ts --size 1920x1080
//
// Options: --size WxH (1920x1080), --fps N (30), --frames N (300 per
// visualization), --style NAME (only that one), --encoder NAME (also pipe the
// frames through the feeder and ffmpeg, paced at --fps, and report what comes
// out: the whole pipeline without LiveKit or a viewer), --bitrate bits/s,
// --layers (also time each layer of a scene: slower, for finding what costs).
// Audio is synthetic (a kick every 0.5 s, bass, a chord, noise); stage and
// vinyl get word-timed lyrics. Writes nothing to disk.

import { createCanvas } from "@napi-rs/canvas"
import { MessageChannel, Worker, type MessagePort } from "node:worker_threads"
import { parseArgs } from "node:util"
import { Analyzer, SAMPLE_RATE } from "./analysis.ts"
import { isFfmpegEncoder } from "./encoder.ts"
import { SlotRing } from "./slots.ts"
import { VISUALIZATIONS, type SongState } from "./visualizations.ts"
import type { Lyrics } from "../lyrics.ts"
import type { FeederInit, FrameToFeeder, FromFeeder, SlotFree, ToFeeder } from "./feeder.ts"

const { values: args } = parseArgs({
  options: {
    size: { type: "string", default: "1920x1080" },
    fps: { type: "string", default: "30" },
    frames: { type: "string", default: "300" },
    style: { type: "string" },
    encoder: { type: "string" },
    bitrate: { type: "string", default: "8000000" },
    layers: { type: "boolean", default: false },
  },
})

const [width, height] = args.size.split("x").map(Number) as [number, number]
const fps = Number(args.fps)
const frames = Number(args.frames)
if (!width || !height || !fps || !frames) throw new Error("bad --size, --fps or --frames")
const encoder = args.encoder
if (encoder !== undefined && !isFfmpegEncoder(encoder)) throw new Error(`--encoder must be an ffmpeg encoder, not ${encoder}`)

/** 20 ms of synthetic stereo PCM starting at sample `at`. */
function pcmAt(at: number): Int16Array {
  const n = SAMPLE_RATE / 50
  const out = new Int16Array(n * 2)
  for (let i = 0; i < n; i++) {
    const t = (at + i) / SAMPLE_RATE
    const sinceKick = t % 0.5
    const kick = Math.exp(-sinceKick * 18) * Math.sin(2 * Math.PI * (50 + 80 * Math.exp(-sinceKick * 30)) * sinceKick)
    const chord = (Math.sin(2 * Math.PI * 220 * t) + Math.sin(2 * Math.PI * 277 * t) + Math.sin(2 * Math.PI * 330 * t)) / 3
    const v = 0.55 * kick + 0.2 * Math.sin(2 * Math.PI * 55 * t) + 0.18 * chord + 0.06 * (Math.random() * 2 - 1)
    out[2 * i] = out[2 * i + 1] = Math.max(-32768, Math.min(32767, Math.round(v * 30000)))
  }
  return out
}

/** Word-timed lyrics: a line every 3 s, a word every 0.5 s. */
function benchLyrics(): Lyrics {
  const texts = ["Running through the city lights tonight", "Every word I never said out loud", "Hold on we are almost there", "Сквозь огни ночного города"]
  const lines = []
  for (let l = 0; l < 100; l++) {
    const words = texts[l % texts.length]!.split(" ")
    const start = l * 3000
    lines.push({
      text: words.join(" "),
      start,
      end: start + 2800,
      words: words.map((text, i) => ({ text, start: start + (i * 2800) / words.length, end: start + ((i + 1) * 2800) / words.length })),
    })
  }
  return { mode: "words", lines }
}

const q = (a: number[], p: number) => {
  if (!a.length) return 0
  const s = [...a].sort((x, y) => x - y)
  return Math.round(s[Math.min(s.length - 1, Math.floor(p * s.length))]! * 100) / 100
}

const lyrics = benchLyrics()
const names = VISUALIZATIONS.map((make) => make().name).filter((n) => !args.style || n === args.style)
if (!names.length) throw new Error(`no visualization named ${args.style}`)

console.log(`bench: ${width}x${height}, ${frames} frames each${encoder ? `, ${encoder} at ${fps} fps` : ", unpaced"}`)

for (const name of names) {
  const viz = VISUALIZATIONS.map((make) => make()).find((v) => v.name === name)!
  viz.reset(0.37)
  const canvas = createCanvas(width, height)
  const ctx = canvas.getContext("2d")
  const analyzer = new Analyzer(fps)
  const frameBytes = width * height * 4
  const slots = encoder ? new SlotRing(3, frameBytes) : null
  const copyTarget = encoder ? null : new Uint8Array(frameBytes)

  let feeder: Worker | null = null
  let port: MessagePort | null = null
  let units = 0
  let encodeP95 = 0
  let gotStats = () => {}
  if (encoder && slots) {
    const channel = new MessageChannel()
    const init: FeederInit = {
      width,
      height,
      fps,
      encoder,
      ffmpeg: process.env.FFMPEG_PATH ?? "ffmpeg",
      bitrate: Number(args.bitrate),
      gop: fps,
      slots: slots.buffers,
      frames: channel.port2,
    }
    feeder = new Worker(new URL("./feeder.ts", import.meta.url), { workerData: init, transferList: [channel.port2] })
    feeder.on("message", (msg: FromFeeder) => {
      if (msg.type === "unit") units++
      else if (msg.type === "stats") {
        encodeP95 = msg.stats.encodeP95
        gotStats()
      }
      else if (msg.type === "encoder-exit") console.log(`  ffmpeg exited: ${msg.error}`)
    })
    port = channel.port1
    port.on("message", (msg: SlotFree) => slots.release(msg.slot))
    await new Promise((resolve) => feeder!.once("online", resolve))
    feeder.postMessage({ type: "active", on: true } satisfies ToFeeder)
  }

  // --layers: force Skia to draw at each mark (a 1-pixel read flushes) and time it.
  const layerTimes = new Map<string, number[]>()
  let lastMark = 0
  const mark = args.layers
    ? (layer: string) => {
        ctx.getImageData(0, 0, 1, 1)
        const now = performance.now()
        const list = layerTimes.get(layer) ?? []
        list.push(now - lastMark)
        layerTimes.set(layer, list)
        lastMark = now
      }
    : undefined
  const draw: number[] = []
  const read: number[] = []
  const copy: number[] = []
  let busy = 0
  let late = 0
  let sample = 0
  const period = 1000 / fps
  const t0 = performance.now()

  for (let n = 0; n < frames; n++) {
    if (encoder) {
      // Paced like the worker's clock: wait for frame n's slot, skip if late.
      const due = t0 + n * period
      const wait = due - performance.now()
      if (wait > 0) await new Promise((r) => setTimeout(r, wait))
      else if (-wait > period) {
        late++
        continue
      }
    }
    // Audio up to this frame's time.
    const until = ((n + 1) / fps) * SAMPLE_RATE
    while (sample < until) {
      analyzer.pushStereo(pcmAt(sample))
      sample += SAMPLE_RATE / 50
    }
    const songMs = (n / fps) * 1000
    const song: SongState = { title: "Bench Song", author: "Orbital", lengthMs: 300_000, ms: songMs, lyrics: viz.lyrics ? lyrics : null }
    const start = performance.now()
    lastMark = start
    viz.render(ctx, analyzer.features(sample), { frame: n, time: n / fps, width, height, song, mark })
    const drawn = performance.now()
    const pixels = canvas.data()
    const done = performance.now()
    if (slots) {
      const slot = slots.take()
      if (slot === null) busy++
      else {
        slots.view(slot).set(pixels)
        port!.postMessage({ type: "frame", slot, timestampUs: Math.round((performance.timeOrigin + start) * 1000) } satisfies FrameToFeeder)
      }
    } else copyTarget!.set(pixels)
    const copied = performance.now()
    draw.push(drawn - start)
    read.push(done - drawn)
    copy.push(copied - done)
  }

  const total = draw.map((d, i) => d + read[i]! + copy[i]!)
  let line = `${name.padEnd(9)} draw p50 ${q(draw, 0.5)} / p95 ${q(draw, 0.95)} ms, readback p95 ${q(read, 0.95)} ms, copy p95 ${q(copy, 0.95)} ms, total p95 ${q(total, 0.95)} / max ${q(total, 1)} ms`
  if (feeder) {
    const secs = (performance.now() - t0) / 1000
    const out = units
    // Let the last frames come out, then ask for the encode latency.
    await new Promise((r) => setTimeout(r, 500))
    const stats = new Promise<void>((resolve) => (gotStats = resolve))
    feeder.postMessage({ type: "report" } satisfies ToFeeder)
    await Promise.race([stats, new Promise((r) => setTimeout(r, 1000))])
    line += `; out ${Math.round((out / secs) * 10) / 10} fps, busy ${busy}, late ${late}, encode p95 ${encodeP95} ms`
    feeder.postMessage({ type: "stop" } satisfies ToFeeder)
    await new Promise((r) => setTimeout(r, 300))
    await feeder.terminate()
    port!.close()
  } else {
    line += `; budget ${Math.round(period * 10) / 10} ms`
  }
  console.log(line)
  // Per layer, summed over a frame's repeats (e.g. two silk layers).
  if (layerTimes.size) {
    const perFrame = (a: number[]) => (a.reduce((x, y) => x + y, 0) / frames)
    console.log(`  layers (mean ms per frame, incl. ~the cost of a flush each): ${[...layerTimes].map(([k, v]) => `${k} ${perFrame(v).toFixed(2)}`).join(", ")}`)
  }
}
