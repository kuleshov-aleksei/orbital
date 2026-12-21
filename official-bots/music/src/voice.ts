// The bot's voice connection: POST /rooms/{id}/voice for a LiveKit token,
// then @livekit/rtc-node publishes one stereo audio track with source
// microphone (people get their usual per-user volume slider). The bot never
// subscribes: it asks for no listen_voice, so people see it as deafened.
// With a visualizer configured it also publishes a screen share that draws
// the music (src/visual/); without the screenshare permission it plays
// audio only. The share stays published, but renders only while someone
// watches it (src/visual/viewers.ts).

import {
  AudioFrame,
  AudioSource,
  DisconnectReason,
  LocalAudioTrack,
  LocalVideoTrack,
  Room,
  type VideoSource,
  RoomEvent,
  TrackPublishOptions,
  TrackSource,
  VideoCodec,
} from "@livekit/rtc-node"
import { CHANNELS, SAMPLE_RATE, type Track } from "./nodelink.ts"
import type { LyricsLoader } from "./lyrics.ts"
import { SAMPLES_PER_FRAME, type AudioOut } from "./player.ts"
import { errText, type OrbitalBot } from "./orbital.ts"
import { VideoEncoderBackend } from "@livekit/rtc-ffi-bindings"
import { isFfmpegEncoder, type EncoderName } from "./visual/encoder.ts"
import { Visualizer } from "./visual/visualizer.ts"
import { trackViewers } from "./visual/viewers.ts"
import type { RenderStats } from "./visual/worker.ts"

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
  /** A new song started, null when nothing plays (the visualizer picks a new look, shows its title and lyrics). */
  nextSong?(song: NowPlaying | null): void
}

/** The song playing: its track and where the player is in it (what it wrote), ms. */
export interface NowPlaying {
  track: Track
  positionMs(): number
}

/** The screen share visualizer's settings; absent means audio only. */
export interface VisualSettings {
  width: number
  height: number
  fps: number
  /** Video bitrate, bits/s. */
  maxBitrate: number
  /** Who encodes: an ffmpeg H.264 encoder (falls back to libx264 if it doesn't work here) or `webrtc` (rtc-node's VP8). */
  encoder: EncoderName
  /** The ffmpeg binary. */
  ffmpeg: string
  /** Seconds between keyframes (ffmpeg encoders). */
  gopSeconds: number
  /** Render stats every 5 s (default: a log line). */
  onStats?: (stats: RenderStats) => void
  /** Keep rendering this long after the last viewer leaves, ms (default 5000). */
  idleMs?: number
  /** Timed lyrics for the songs (off when absent). */
  loadLyrics?: LyricsLoader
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
  private visualizer: Visualizer | null = null
  private song: NowPlaying | null = null
  private readonly visual: VisualSettings | null
  private current: string | null = null
  /** Bumped on every join/leave, so a stale reconnect loop stops. */
  private generation = 0
  /** The last leave(): a join waits for its DELETE, or it would land after the join's POST. */
  private leaving: Promise<void> = Promise.resolve()

  constructor(bot: OrbitalBot, events: VoiceEvents, visual: VisualSettings | null = null) {
    this.bot = bot
    this.events = events
    this.visual = visual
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
      await this.leaving.catch(() => {})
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

  nextSong(song: NowPlaying | null) {
    this.song = song
    this.visualizer?.nextSong(song?.track ?? null)
  }

  async leave() {
    const roomId = this.current
    this.generation++
    this.current = null
    this.events.onOutput(null)
    const leaving = (async () => {
      await this.teardown()
      if (roomId) await this.bot.leaveVoice(roomId).catch(() => {})
    })()
    this.leaving = leaving
    await leaving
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
    try {
      await room.localParticipant!.publishTrack(track, opts)
    } catch (err) {
      // Usually no speak permission: the token has no microphone source.
      await room.disconnect().catch(() => {})
      await source.close().catch(() => {})
      throw err
    }
    if (this.generation !== gen) {
      await room.disconnect().catch(() => {})
      await source.close().catch(() => {})
      return
    }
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
    this.events.onOutput(output(source, () => this.visualizer))
    // Audio plays already; the visualizer joins when its encoder is ready.
    void this.publishVisualizer(room, gen)
  }

  /** Publishes the visualizer as a screen share. Off, no working encoder or not allowed: audio only. */
  private async publishVisualizer(room: Room, gen: number) {
    const v = this.visual
    if (!v) return
    const log = (line: string) => this.bot.log(line)
    const visualizer = await Visualizer.create({
      width: v.width,
      height: v.height,
      fps: v.fps,
      bitrate: v.maxBitrate,
      gopSeconds: v.gopSeconds,
      encoder: v.encoder,
      ffmpeg: v.ffmpeg,
      delayMs: QUEUE_MS,
      log,
      onStats: v.onStats,
      idleMs: v.idleMs,
      loadLyrics: v.loadLyrics,
    }).catch((err: unknown) => {
      log(`visualizer failed to start: ${errText(err)}`)
      return null
    })
    if (!visualizer) {
      log("visualizer: no working encoder; playing audio only")
      return
    }
    // The bot left or moved while the encoder was being probed.
    const stale = () => this.room !== room || this.generation !== gen
    if (stale()) return void (await visualizer.close())
    try {
      const track = LocalVideoTrack.createVideoTrack("visualizer", visualizer.source as VideoSource)
      const preEncoded = isFfmpegEncoder(visualizer.encoder)
      const opts = new TrackPublishOptions({
        source: TrackSource.SOURCE_SCREENSHARE,
        // H.264 straight from ffmpeg, or VP8 from rtc-node's own encoder.
        videoCodec: preEncoded ? VideoCodec.H264 : VideoCodec.VP8,
        // Pre-encoded frames need the passthrough "encoder"; without it the
        // track gets a real one that never sees a raw frame, and sends nothing.
        ...(preEncoded ? { videoEncoder: VideoEncoderBackend.ENCODER_BACKEND_PRE_ENCODED } : {}),
        // One layer: simulcast would encode three (and can't split a pre-encoded stream).
        simulcast: false,
        videoEncoding: { maxFramerate: v.fps, maxBitrate: BigInt(v.maxBitrate) },
      })
      const publication = await room.localParticipant!.publishTrack(track, opts)
      // Nobody can be watching a share that was just published: start paused.
      trackViewers(room, room.localParticipant!.identity, publication.sid ?? "", (count) => {
        if (stale()) return
        log(count ? `visualizer: ${count} watching` : "visualizer: nobody watching, pausing")
        visualizer.setWatched(count > 0)
      })
    } catch (err) {
      log(`visualizer not published (does the bot have the screenshare permission?): ${errText(err)}`)
      await visualizer.close()
      return
    }
    if (stale()) return void (await visualizer.close())
    this.visualizer = visualizer
    // Started mid-song (a join while music plays, a reconnect): pick up where it is.
    if (this.song) visualizer.nextSong(this.song.track, this.song.positionMs())
    log(`visualizer: ${v.width}x${v.height} at ${v.fps} fps, ${visualizer.encoder}`)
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
    const visualizer = this.visualizer
    this.room = null
    this.source = null
    this.visualizer = null
    if (visualizer) await visualizer.close()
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

function output(source: AudioSource, visualizer: () => Visualizer | null): AudioOut {
  return {
    write: async (frame) => {
      await source.captureFrame(new AudioFrame(frame, SAMPLE_RATE, CHANNELS, SAMPLES_PER_FRAME))
      visualizer()?.tap(frame)
    },
    clear: () => {
      visualizer()?.clear()
      // Throws once the source is closed (after a leave or a drop): nothing to clear then.
      try {
        source.clearQueue()
      } catch {
        // closed
      }
    },
  }
}
