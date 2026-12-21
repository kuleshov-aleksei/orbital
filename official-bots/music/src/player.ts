// The queue and the playback loop. Reads PCM from the source (NodeLink) and
// writes 20 ms frames to the audio output, which paces it: the LiveKit
// AudioSource blocks while its queue is full. Pause stops reading (the held
// NodeLink stream survives at least 5 minutes, see docs/specs/AUDIO_BOTS.md
// §5); a longer pause drops the stream and resume reopens it at the position.

import { BYTES_PER_MS, CHANNELS, SAMPLE_RATE, type Source, type Track } from "./nodelink.ts"

export const FRAME_MS = 20
export const SAMPLES_PER_FRAME = (SAMPLE_RATE / 1000) * FRAME_MS
const FRAME_BYTES = BYTES_PER_MS * FRAME_MS

/** Where the PCM goes: one 20 ms stereo frame per write. */
export interface AudioOut {
  /** Resolves when the frame is queued; waits while the output's queue is full. */
  write(frame: Int16Array): Promise<void>
  /** Drops what is queued (skip, stop). */
  clear(): void
}

export interface QueueItem {
  track: Track
  requestedBy: string
}

export interface PlayerEvents {
  onStart?(item: QueueItem): void
  /** The queue ran out (or stop()). */
  onIdle?(): void
  onFailed?(item: QueueItem, err: unknown): void
}

export interface PlayerOptions {
  /** A pause longer than this drops the held stream; resume reopens it. */
  holdPauseMs?: number
  /** Reopens of a stream that broke mid-track before giving up on it. */
  maxReopens?: number
  log?: (line: string) => void
}

export const MAX_QUEUE = 100

type StopReason = "skip" | "stop" | "hold"

export class Player {
  private readonly source: Source
  private out: AudioOut | null = null
  private readonly events: PlayerEvents
  private readonly holdPauseMs: number
  private readonly maxReopens: number
  private readonly log: (line: string) => void

  private queue: QueueItem[] = []
  private current: QueueItem | null = null
  private positionMs = 0
  private paused = false
  private resumeWaiters: Array<() => void> = []
  private holdTimer: ReturnType<typeof setTimeout> | undefined
  private abort: AbortController | null = null
  private running = false

  constructor(source: Source, events: PlayerEvents = {}, opts: PlayerOptions = {}) {
    this.source = source
    this.events = events
    this.holdPauseMs = opts.holdPauseMs ?? 4 * 60_000
    this.maxReopens = opts.maxReopens ?? 2
    this.log = opts.log ?? (() => {})
  }

  /** Sets (or swaps, after a LiveKit reconnect) where audio goes. Null stops writing until set again. */
  setOutput(out: AudioOut | null) {
    this.out = out
    if (out) this.wakeOutput()
  }

  get nowPlaying(): { item: QueueItem; positionMs: number } | null {
    return this.current ? { item: this.current, positionMs: this.positionMs } : null
  }

  get upcoming(): readonly QueueItem[] {
    return this.queue
  }

  get isPaused() {
    return this.paused
  }

  get isActive() {
    return this.current !== null || this.queue.length > 0
  }

  /** Adds items; returns how many fit (the queue holds MAX_QUEUE). */
  enqueue(items: QueueItem[]): number {
    const room = Math.max(0, MAX_QUEUE - this.queue.length)
    const added = items.slice(0, room)
    this.queue.push(...added)
    if (!this.running) void this.run()
    return added.length
  }

  skip(): QueueItem | null {
    const skipped = this.current
    if (!skipped) return null
    this.stopStream("skip")
    this.out?.clear()
    if (this.paused) this.setPaused(false)
    return skipped
  }

  stop() {
    this.queue = []
    this.stopStream("stop")
    this.out?.clear()
    if (this.paused) this.setPaused(false)
  }

  pause(): boolean {
    if (!this.current || this.paused) return false
    this.setPaused(true)
    return true
  }

  resume(): boolean {
    if (!this.paused) return false
    this.setPaused(false)
    return true
  }

  private setPaused(paused: boolean) {
    this.paused = paused
    clearTimeout(this.holdTimer)
    if (paused) {
      this.holdTimer = setTimeout(() => this.stopStream("hold"), this.holdPauseMs)
      this.holdTimer.unref?.()
    } else {
      this.wakeOutput()
    }
  }

  private wakeOutput() {
    const waiters = this.resumeWaiters
    this.resumeWaiters = []
    for (const w of waiters) w()
  }

  private stopStream(reason: StopReason) {
    this.abort?.abort(reason)
  }

  /** Waits while paused or without an output; false if the stream was stopped meanwhile. */
  private async waitUntilPlayable(signal: AbortSignal): Promise<boolean> {
    while ((this.paused || !this.out) && !signal.aborted) {
      await new Promise<void>((resolve) => {
        this.resumeWaiters.push(resolve)
        signal.addEventListener("abort", () => resolve(), { once: true })
      })
    }
    return !signal.aborted
  }

  private async run() {
    this.running = true
    try {
      for (let item = this.queue.shift(); item; item = this.queue.shift()) {
        this.current = item
        this.positionMs = 0
        this.events.onStart?.(item)
        try {
          await this.playItem(item)
        } catch (err) {
          this.log(`playback of a track failed: ${err instanceof Error ? err.message : String(err)}`)
          this.events.onFailed?.(item, err)
        }
        this.current = null
        if (this.paused) this.setPaused(false)
      }
    } finally {
      this.running = false
      this.current = null
    }
    this.events.onIdle?.()
  }

  /** Plays one item to its end; returns on skip/stop, throws when it can't be played. */
  private async playItem(item: QueueItem) {
    const { track } = item
    let reopens = 0
    for (;;) {
      const abort = new AbortController()
      this.abort = abort
      let result: "ended" | "hold"
      try {
        result = await this.pump(track, abort.signal)
      } catch (err) {
        const reason = abort.signal.reason as StopReason | undefined
        if (reason === "skip" || reason === "stop") return
        if (reason === "hold") {
          result = "hold"
        } else {
          if (nearEnd(track, this.positionMs)) return
          if (reopens >= this.maxReopens) throw err
          reopens++
          this.log(`stream broke at ${Math.round(this.positionMs / 1000)} s; reopening (${reopens}/${this.maxReopens})`)
          continue
        }
      } finally {
        if (this.abort === abort) this.abort = null
      }
      if (result === "hold") {
        // Paused too long: the stream was dropped. Wait for resume, then reopen.
        const gate = new AbortController()
        this.abort = gate
        const ok = await this.waitUntilPlayable(gate.signal)
        if (this.abort === gate) this.abort = null
        if (!ok) return
        continue
      }
      // The stream ended. NodeLink sometimes closes a long track without a
      // clean end; anything well short of the length is a break: reopen.
      if (nearEnd(track, this.positionMs)) return
      if (reopens >= this.maxReopens) throw new Error("the stream ended early")
      reopens++
      this.log(`stream ended early at ${Math.round(this.positionMs / 1000)} s; reopening (${reopens}/${this.maxReopens})`)
    }
  }

  /**
   * Writes one frame. Waits while paused or without an output. If the output
   * is swapped or removed during the write (a LiveKit reconnect or leave
   * closes the old one), the frame goes to the next output instead of
   * counting as a broken stream.
   */
  private async writeFrame(frame: Int16Array, signal: AbortSignal, aborted: Promise<void>) {
    for (;;) {
      if (!(await this.waitUntilPlayable(signal))) throw signal.reason
      const out = this.out!
      try {
        // Skip/stop must not wait for a full output queue to drain.
        await Promise.race([out.write(frame), aborted])
      } catch (err) {
        if (this.out === out) throw err
        continue
      }
      if (signal.aborted) throw signal.reason
      return
    }
  }

  /** Streams from the current position until the stream ends ("ended") or is aborted (throws). */
  private async pump(track: Track, signal: AbortSignal): Promise<"ended"> {
    if (!(await this.waitUntilPlayable(signal))) throw signal.reason
    const start = track.info.isStream ? 0 : this.positionMs
    const body = await this.source.stream(track, start, signal)
    const reader = body.getReader()
    const onAbort = () => void reader.cancel().catch(() => {})
    signal.addEventListener("abort", onAbort, { once: true })
    const aborted = new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }))
    let pending: Uint8Array = new Uint8Array(0)
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (signal.aborted) throw signal.reason
        if (done) return "ended"
        pending = concat(pending, value)
        let offset = 0
        while (pending.length - offset >= FRAME_BYTES) {
          const frame = new Int16Array(pending.slice(offset, offset + FRAME_BYTES).buffer)
          offset += FRAME_BYTES
          await this.writeFrame(frame, signal, aborted)
          this.positionMs += FRAME_MS
        }
        pending = pending.subarray(offset)
      }
    } finally {
      signal.removeEventListener("abort", onAbort)
      reader.releaseLock()
    }
  }
}

/** True when the position is within 3 s (or a tenth, for short tracks) of the end. Never for live streams. */
export function nearEnd(track: Track, positionMs: number): boolean {
  if (track.info.isStream) return false
  const margin = Math.min(3000, track.info.length / 10)
  return positionMs >= track.info.length - margin
}

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  if (a.length === 0) return b
  const out = new Uint8Array(a.length + b.length)
  out.set(a, 0)
  out.set(b, a.length)
  return out
}

export { CHANNELS, SAMPLE_RATE }
