// The bot's voice connection: POST /rooms/{id}/voice for a LiveKit token,
// then @livekit/rtc-node publishes one stereo audio track with source
// microphone (people get their usual per-user volume slider). The bot never
// subscribes: it asks for no listen_voice, so people see it as deafened.

import {
  AudioFrame,
  AudioSource,
  DisconnectReason,
  LocalAudioTrack,
  Room,
  RoomEvent,
  TrackPublishOptions,
  TrackSource,
} from "@livekit/rtc-node"
import { CHANNELS, SAMPLE_RATE } from "./nodelink.ts"
import { SAMPLES_PER_FRAME, type AudioOut } from "./player.ts"
import { errText, type OrbitalBot } from "./orbital.ts"

/** Audio buffered in LiveKit's source: small, so skip and pause act fast. */
const QUEUE_MS = 200

/** What the commands need from a voice connection (faked in tests). */
export interface Voice {
  /** The voice room the bot is in, or null. */
  readonly roomId: string | null
  /** Joins (or moves to) a room; the output is ready when it resolves. */
  join(roomId: string): Promise<void>
  /** Leaves on purpose (DELETE /rooms/{id}/voice). */
  leave(): Promise<void>
  /** The server already took the bot out: drop the connection, no DELETE. Returns the room it was in. */
  drop(): Promise<string | null>
}

export interface VoiceEvents {
  /** The audio output changed: set after a join or reconnect, null while down. */
  onOutput(out: AudioOut | null): void
  /** The bot was taken out of voice for good (kicked, lost connect, gateway gone). */
  onLost(): void
}

/** Disconnect reasons after which reconnecting would be wrong. */
const FINAL_REASONS = new Set<DisconnectReason>([
  DisconnectReason.CLIENT_INITIATED,
  DisconnectReason.PARTICIPANT_REMOVED,
  DisconnectReason.ROOM_DELETED,
  DisconnectReason.DUPLICATE_IDENTITY,
])

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export class LiveKitVoice implements Voice {
  private readonly bot: OrbitalBot
  private readonly events: VoiceEvents
  private room: Room | null = null
  private source: AudioSource | null = null
  private current: string | null = null
  /** Bumped on every join/leave, so a stale reconnect loop stops. */
  private generation = 0

  constructor(bot: OrbitalBot, events: VoiceEvents) {
    this.bot = bot
    this.events = events
  }

  get roomId() {
    return this.current
  }

  async join(roomId: string) {
    const gen = ++this.generation
    const previous = this.current
    await this.teardown()
    this.current = roomId
    try {
      await this.connect(roomId, gen)
    } catch (err) {
      if (this.generation === gen) {
        this.current = null
        // The server may have the bot in the room (or still in the one it was
        // leaving) without audio: take it out, or people see a silent bot.
        for (const id of new Set([roomId, previous])) {
          if (id) await this.bot.leaveVoice(id).catch(() => {})
        }
      }
      throw err
    }
  }

  async leave() {
    const roomId = this.current
    this.generation++
    this.current = null
    this.events.onOutput(null)
    await this.teardown()
    if (roomId) await this.bot.leaveVoice(roomId).catch(() => {})
  }

  /**
   * The server took the bot out of voice (a kick, lost connect, the gateway
   * dropped): stop without calling DELETE, and tell the player.
   */
  async forget() {
    if ((await this.drop()) !== null) this.events.onLost()
  }

  async drop(): Promise<string | null> {
    const roomId = this.current
    if (!roomId) return null
    this.generation++
    this.current = null
    this.events.onOutput(null)
    await this.teardown()
    return roomId
  }

  private async connect(roomId: string, gen: number) {
    const conn = await this.bot.joinVoice(roomId)
    if (this.generation !== gen) return
    const room = new Room()
    const source = new AudioSource(SAMPLE_RATE, CHANNELS, QUEUE_MS)
    try {
      await room.connect(conn.url, conn.token, { autoSubscribe: false, dynacast: false })
    } catch (err) {
      await room.disconnect().catch(() => {})
      await source.close().catch(() => {})
      if (isLoopback(conn.url)) {
        this.bot.log(
          `LiveKit at ${conn.url} points at this container itself; set LIVEKIT_BOT_URL on the server to an address the bot can reach`,
        )
      }
      throw err
    }
    if (this.generation !== gen) {
      await room.disconnect().catch(() => {})
      await source.close().catch(() => {})
      return
    }
    const track = LocalAudioTrack.createAudioTrack("music", source)
    const opts = new TrackPublishOptions()
    opts.source = TrackSource.SOURCE_MICROPHONE
    await room.localParticipant!.publishTrack(track, opts)
    this.room = room
    this.source = source
    room.on(RoomEvent.Disconnected, (reason: DisconnectReason) => {
      if (this.room !== room || this.generation !== gen) return
      if (FINAL_REASONS.has(reason)) {
        // Kicked, the room deleted, or taken over: rejoining would undo it.
        void this.forget()
        return
      }
      void this.reconnect(roomId, gen)
    })
    this.events.onOutput(output(source))
  }

  /** LiveKit dropped us: ask for a new token (it keeps the bot in the room) and connect again. */
  private async reconnect(roomId: string, gen: number) {
    this.events.onOutput(null)
    await this.teardown()
    for (let attempt = 0; attempt < 6; attempt++) {
      await sleep(Math.min(30_000, 2000 * 2 ** attempt))
      if (this.generation !== gen) return
      try {
        await this.connect(roomId, gen)
        return
      } catch (err) {
        this.bot.log(`voice reconnect failed: ${errText(err)}`)
        // 404 / 403: the room is gone or the bot may not connect anymore.
        const status = (err as { status?: number }).status
        if (status === 403 || status === 404) break
      }
    }
    if (this.generation !== gen) return
    this.current = null
    this.events.onLost()
  }

  private async teardown() {
    const room = this.room
    const source = this.source
    this.room = null
    this.source = null
    if (room) await room.disconnect().catch(() => {})
    if (source) await source.close().catch(() => {})
  }
}

/** True for a LiveKit URL on localhost, which a bot in its own container can't reach. */
export function isLoopback(url: string): boolean {
  try {
    const host = new URL(url).hostname
    return host === "localhost" || host === "[::1]" || host.startsWith("127.")
  } catch {
    return false
  }
}

function output(source: AudioSource): AudioOut {
  return {
    write: (frame) => source.captureFrame(new AudioFrame(frame, SAMPLE_RATE, CHANNELS, SAMPLES_PER_FRAME)),
    clear: () => {
      // Throws once the source is closed (after a leave or a drop): nothing to clear then.
      try {
        source.clearQueue()
      } catch {
        // closed
      }
    },
  }
}
