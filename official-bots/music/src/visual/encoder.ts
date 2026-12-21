// The visualizer's H.264 encoders: ffmpeg as a child process, fed raw RGBA
// frames on stdin, writing an Annex-B stream on stdout that the bot publishes
// as is (encoded-source.ts). Which encoder is a setting: Rockchip MPP on the
// production Orange Pi, NVENC on an NVIDIA dev machine, libx264 anywhere.

import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process"
import { AnnexBSplitter, type AccessUnit } from "./annexb.ts"

export const FFMPEG_ENCODERS = ["h264_rkmpp", "h264_nvenc", "libx264"] as const
export type FfmpegEncoder = (typeof FFMPEG_ENCODERS)[number]
/** `webrtc` is rtc-node's own software VP8 encoder (raw frames in, no ffmpeg). */
export type EncoderName = FfmpegEncoder | "webrtc"

export const isFfmpegEncoder = (name: string): name is FfmpegEncoder => (FFMPEG_ENCODERS as readonly string[]).includes(name)

export interface EncodeSettings {
  width: number
  height: number
  fps: number
  /** bits/s */
  bitrate: number
  /** Frames between keyframes. */
  gop: number
}

/**
 * Per encoder: low latency, no B-frames, constant bitrate, baseline profile
 * (what every WebRTC H.264 decoder takes). Baseline is 4:2:0 only: rkmpp
 * takes the RGBA frames and converts them in hardware (RGA); for the others
 * ffmpeg converts to yuv420p first (left alone, it would pick 4:4:4 for
 * RGBA input, which baseline refuses).
 */
const ENCODER_ARGS: Record<FfmpegEncoder, string[]> = {
  h264_rkmpp: ["-rc_mode", "CBR", "-profile:v", "baseline"],
  h264_nvenc: ["-pix_fmt", "yuv420p", "-preset", "p1", "-tune", "ull", "-rc", "cbr", "-zerolatency", "1", "-delay", "0", "-forced-idr", "1", "-profile:v", "baseline"],
  libx264: ["-pix_fmt", "yuv420p", "-preset", "ultrafast", "-tune", "zerolatency", "-profile:v", "baseline"],
}

/**
 * A keyframe every 0.2 s for the first 3 s of an encoder's life, then every
 * GOP. ffmpeg starts when someone begins watching, and LiveKit only forwards a
 * fresh stream from a keyframe that comes after its own warm-up (~0.75 s on
 * the dev SFU): with a 1 s GOP alone the first picture took ~3 s.
 * (nvenc needs -forced-idr for these to be IDRs a decoder can start from.)
 */
const STARTUP_KEYFRAMES = "expr:lt(t,3)*gte(t,n_forced*0.2)"

/** The ffmpeg arguments after the input: encoder, rate control and Annex-B output with an AUD before every frame. */
export function outputArgs(encoder: FfmpegEncoder, s: EncodeSettings): string[] {
  return [
    "-an",
    "-c:v", encoder,
    ...ENCODER_ARGS[encoder],
    "-b:v", String(s.bitrate),
    "-maxrate", String(s.bitrate),
    // A quarter second of buffer: steady enough for CBR, small enough for low latency.
    "-bufsize", String(Math.round(s.bitrate / 4)),
    "-g", String(s.gop),
    "-force_key_frames", STARTUP_KEYFRAMES,
    "-bf", "0",
    "-bsf:v", "h264_metadata=aud=insert",
    "-f", "h264",
    "pipe:1",
  ]
}

/** Full arguments: raw RGBA frames on stdin. */
export function ffmpegArgs(encoder: FfmpegEncoder, s: EncodeSettings): string[] {
  return [
    "-hide_banner", "-loglevel", "error", "-nostdin",
    "-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${s.width}x${s.height}`, "-r", String(s.fps),
    "-i", "pipe:0",
    ...outputArgs(encoder, s),
  ]
}

/** Encodes a few black frames with the encoder; resolves with null when it works, else ffmpeg's error. */
export function probe(ffmpeg: string, encoder: FfmpegEncoder, s: EncodeSettings, timeoutMs = 15_000): Promise<string | null> {
  const args = [
    "-hide_banner", "-loglevel", "error", "-nostdin",
    "-f", "lavfi", "-i", `color=black:s=${s.width}x${s.height}:r=${s.fps},format=rgba`,
    "-frames:v", "5",
    // Without the Annex-B output ("-f", "h264", "pipe:1"): encode and discard.
    ...outputArgs(encoder, s).slice(0, -3),
    "-f", "null", "-",
  ]
  return new Promise((resolve) => {
    let stderr = ""
    let child: ReturnType<typeof spawn>
    try {
      child = spawn(ffmpeg, args, { stdio: ["ignore", "ignore", "pipe"] })
    } catch (err) {
      resolve(err instanceof Error ? err.message : String(err))
      return
    }
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs)
    child.stderr!.on("data", (d: Buffer) => (stderr = (stderr + d.toString()).slice(-2000)))
    child.on("error", (err) => {
      clearTimeout(timer)
      resolve(err.message)
    })
    child.on("close", (code, signal) => {
      clearTimeout(timer)
      if (code === 0) resolve(null)
      else resolve(lastLines(stderr) || `ffmpeg exited with ${signal ?? code}`)
    })
  })
}

/**
 * ffmpeg's error output on one line, for a log: the first line (usually the
 * cause, e.g. "Cannot load libcuda.so.1") and the last (how it ended).
 */
export function lastLines(stderr: string): string {
  const lines = stderr.trim().split("\n").filter((l) => l.trim())
  if (lines.length <= 2) return lines.join(" | ")
  return `${lines[0]} | … | ${lines.at(-1)}`
}

export interface EncodedUnit extends AccessUnit {
  /** The presentation time of the frame it encodes, µs. */
  timestampUs: number
  /** From writing the frame to getting its access unit, ms. */
  latencyMs: number
}

/**
 * One running ffmpeg. write() hands it a frame unless the previous one is
 * still being piped (then false: the caller skips the frame rather than
 * queueing it). Frames go in and come out in order (no B-frames), so a FIFO
 * pairs each access unit with its frame's timestamp.
 */
export class FfmpegProcess {
  private readonly child: ChildProcessWithoutNullStreams
  private readonly splitter = new AnnexBSplitter()
  private readonly pending: Array<{ timestampUs: number; at: number }> = []
  private readonly frameBytes: number
  private stderr = ""
  private exited = false

  constructor(
    ffmpeg: string,
    encoder: FfmpegEncoder,
    s: EncodeSettings,
    onUnit: (u: EncodedUnit) => void,
    onExit: (error: string) => void,
  ) {
    this.frameBytes = s.width * s.height * 4
    this.child = spawn(ffmpeg, ffmpegArgs(encoder, s), { stdio: ["pipe", "pipe", "pipe"] })
    this.child.stdout.on("data", (chunk: Buffer) => {
      for (const au of this.splitter.push(chunk)) this.emit(au, onUnit)
    })
    this.child.stderr.on("data", (d: Buffer) => (this.stderr = (this.stderr + d.toString()).slice(-2000)))
    // EPIPE after ffmpeg died: reported through close.
    this.child.stdin.on("error", () => {})
    const exit = (why: string) => {
      if (this.exited) return
      this.exited = true
      onExit(why)
    }
    this.child.on("error", (err) => exit(err.message))
    this.child.on("close", (code, signal) => exit(lastLines(this.stderr) || `ffmpeg exited with ${signal ?? code}`))
  }

  private emit(au: AccessUnit, onUnit: (u: EncodedUnit) => void) {
    const frame = this.pending.shift()
    const now = performance.now()
    onUnit({ ...au, timestampUs: frame?.timestampUs ?? Math.round((performance.timeOrigin + now) * 1000), latencyMs: frame ? now - frame.at : 0 })
  }

  /**
   * Queues a frame for encoding. Without `written`: false when ffmpeg hasn't
   * taken the previous one yet (skip this frame). With it, the caller limits
   * what is in flight (the feeder's slots): the frame is always queued and
   * `written` runs once ffmpeg has all its bytes, or the write failed; until
   * then `rgba` must not change.
   */
  write(rgba: Uint8Array, timestampUs: number, written?: () => void): boolean {
    if (this.exited) return false
    if (!written && this.child.stdin.writableLength >= this.frameBytes) return false
    this.pending.push({ timestampUs, at: performance.now() })
    if (written) this.child.stdin.write(rgba, () => written())
    else this.child.stdin.write(rgba)
    return true
  }

  stop() {
    if (this.exited) return
    this.exited = true
    this.child.stdin.end()
    this.child.kill("SIGTERM")
  }
}
