// Test doubles: NodeLink (PCM of a known length), the audio output, the
// Orbital API and the voice connection. No real NodeLink, server or LiveKit.

import { BYTES_PER_MS, type LoadResult, type Source, type Track } from "../src/nodelink.ts"
import type { AudioOut } from "../src/player.ts"
import type { Api } from "../src/music.ts"
import type { Callback, Followup, Interaction, Room, VoiceState } from "../src/orbital.ts"
import { ApiError } from "../src/orbital.ts"
import type { Voice } from "../src/voice.ts"

export function track(title: string, lengthMs: number, extra: Partial<Track["info"]> = {}): Track {
  return {
    encoded: `enc-${title}`,
    info: { title, author: "Artist", length: lengthMs, isStream: false, uri: `https://youtu.be/${title}`, ...extra },
  }
}

export interface StreamCall {
  title: string
  positionMs: number
}

/**
 * A fake NodeLink. Each stream yields PCM from the position to the track's
 * length in 7 ms chunks; `breakAtMs` cuts a stream there (once per entry).
 */
export class FakeSource implements Source {
  results = new Map<string, LoadResult>()
  calls: StreamCall[] = []
  breakAtMs = new Map<string, number[]>()
  /** Cut the stream with an error instead of a clean end. */
  breakWithError = false
  /** Answer loadstream with an error. */
  failStream = new Set<string>()

  async load(identifier: string): Promise<LoadResult> {
    return this.results.get(identifier) ?? { kind: "empty" }
  }

  async stream(t: Track, positionMs: number, signal: AbortSignal): Promise<ReadableStream<Uint8Array>> {
    this.calls.push({ title: t.info.title, positionMs })
    if (this.failStream.has(t.info.title)) throw new Error("loadstream 500")
    const cuts = this.breakAtMs.get(t.info.title) ?? []
    const cut = cuts.shift()
    const end = cut ?? t.info.length
    let pos = positionMs
    const breakWithError = this.breakWithError
    return new ReadableStream<Uint8Array>({
      pull(controller) {
        if (signal.aborted) {
          controller.error(signal.reason)
          return
        }
        if (pos >= end) {
          if (cut !== undefined && breakWithError) controller.error(new Error("terminated"))
          else controller.close()
          return
        }
        const ms = Math.min(7, end - pos)
        pos += ms
        // Odd chunk sizes: the player must reassemble 20 ms frames.
        controller.enqueue(new Uint8Array(ms * BYTES_PER_MS))
      },
    })
  }
}

/** Collects frames; `gate` holds writes until opened, like a full LiveKit queue. */
export class FakeOut implements AudioOut {
  frames = 0
  cleared = 0
  private gateOpen = true
  /** Writes block once this many frames are in (like a full queue). */
  limit = Infinity
  private waiters: Array<() => void> = []

  async write(frame: Int16Array) {
    if (frame.length !== 960 * 2) throw new Error(`bad frame of ${frame.length} samples`)
    while (!this.gateOpen || this.frames >= this.limit) await new Promise<void>((r) => this.waiters.push(r))
    this.frames++
  }

  clear() {
    this.cleared++
  }

  hold() {
    this.gateOpen = false
  }

  release() {
    this.gateOpen = true
    this.limit = Infinity
    for (const w of this.waiters.splice(0)) w()
  }

  get playedMs() {
    return this.frames * 20
  }
}

export const tick = () => new Promise((r) => setImmediate(r))

export async function until(cond: () => boolean, what = "condition", ms = 2000) {
  const end = Date.now() + ms
  while (!cond()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await new Promise((r) => setTimeout(r, 2))
  }
}

export const VOICE_A = "20261110145113MiTbtB"
export const VOICE_B = "20261110145200QxWvKe"
export const TEXT = "20261110145030TxtRmA"
export const ALICE = "qkUrdzLDoqslx8EEy2cM7Q=="
export const BOB = "Zp1x9QaLrT0vW8mE3nYc2g=="
export const BOT = "b0TmUs1cKx7Lq2Wn5Ev8Rw=="

export class FakeApi implements Api {
  roomsList: Room[] = [
    { id: TEXT, name: "general", type: "text" },
    { id: VOICE_A, name: "Lounge", type: "voice" },
    { id: VOICE_B, name: "Gaming", type: "voice" },
  ]
  states = new Map<string, VoiceState[]>()
  bots = new Set<string>([BOT])
  callbacks: Array<{ i: Interaction; answer: Callback }> = []
  followups: Array<{ i: Interaction; message: Followup }> = []
  messages: Array<{ roomId: string; message: Followup }> = []
  lines: string[] = []
  /** Every visible answer (reply callbacks and follow-ups), in order. */
  answers: string[] = []

  async callback(i: Interaction, answer: Callback) {
    this.callbacks.push({ i, answer })
    if (answer.type === "reply") this.answers.push(answer.content ?? "")
  }
  async followup(i: Interaction, message: Followup) {
    this.followups.push({ i, message })
    this.answers.push(message.content)
  }
  async sendMessage(roomId: string, message: Followup) {
    this.messages.push({ roomId, message })
  }
  async rooms() {
    return this.roomsList
  }
  async voiceStates(roomId: string) {
    return this.states.get(roomId) ?? null
  }
  async user(userId: string) {
    return { id: userId, is_bot: this.bots.has(userId) }
  }
  log(line: string) {
    this.lines.push(line)
  }

  inVoice(userId: string, roomId: string | null) {
    for (const [room, list] of this.states) {
      this.states.set(
        room,
        list.filter((s) => s.user_id !== userId),
      )
    }
    if (roomId) this.states.set(roomId, [...(this.states.get(roomId) ?? []), { user_id: userId, room_id: roomId }])
  }

  lastReply(): string {
    return this.answers.at(-1) ?? ""
  }
}

export class FakeVoice implements Voice {
  roomId: string | null = null
  joins: string[] = []
  leaves = 0
  /** The next join fails with this error. */
  failJoin: Error | null = null
  readonly out = new FakeOut()
  onOutput: (out: AudioOut | null) => void = () => {}

  async join(roomId: string) {
    if (this.failJoin) {
      const err = this.failJoin
      this.failJoin = null
      throw err
    }
    this.joins.push(roomId)
    this.roomId = roomId
    this.onOutput(this.out)
  }
  async leave() {
    this.leaves++
    this.roomId = null
    this.onOutput(null)
  }
  async drop() {
    const room = this.roomId
    this.roomId = null
    this.onOutput(null)
    return room
  }
}

export function forbidden(): ApiError {
  return new ApiError(403, { code: "forbidden", message: "missing connect" })
}

let seq = 0
export function command(name: string, userId: string, options: Record<string, string> = {}): Interaction {
  seq++
  return {
    id: `i${seq}`,
    token: `tok-${seq}`,
    type: "command",
    room_id: TEXT,
    user: { id: userId, name: userId === ALICE ? "Alice" : "Bob" },
    command: name,
    options: Object.entries(options).map(([n, value]) => ({ name: n, type: "string", value })),
  }
}
