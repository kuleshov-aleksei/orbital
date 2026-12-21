// The music bot: slash commands, the player and the voice connection.
// One player per server: a bot is in one voice room at a time.

import { ApiError, errText, type Callback, type Followup, type Interaction, type Room, type VoiceState, type VoiceStateUpdate } from "./orbital.ts"
import type { Source, Track } from "./nodelink.ts"
import { MAX_QUEUE, Player, type AudioOut, type QueueItem } from "./player.ts"
import type { Voice } from "./voice.ts"

/** The part of OrbitalBot the music bot uses (faked in tests). */
export interface Api {
  callback(i: Interaction, answer: Callback): Promise<unknown>
  followup(i: Interaction, message: Followup): Promise<unknown>
  sendMessage(roomId: string, message: Followup): Promise<unknown>
  rooms(): Promise<Room[]>
  voiceStates(roomId: string): Promise<VoiceState[] | null>
  user(userId: string): Promise<{ id: string; is_bot?: boolean }>
  log(line: string): void
}

export const COMMANDS = [
  {
    name: "play",
    description: "Play a song or add it to the queue: a search, or a YouTube, SoundCloud, Spotify… link",
    default_permission: 0,
    options: [
      { name: "query", type: "string", description: "What to play: words to search for, or a link", required: true, min_length: 1, max_length: 500 },
    ],
  },
  { name: "skip", description: "Skip the current song", default_permission: 0 },
  { name: "pause", description: "Pause the music", default_permission: 0 },
  { name: "resume", description: "Resume the music", default_permission: 0 },
  { name: "stop", description: "Stop the music, clear the queue and leave the voice room", default_permission: 0 },
  { name: "queue", description: "Show the song playing and what comes next", default_permission: 0 },
]

export interface MusicOptions {
  /** Leave voice after this long with nothing to play. */
  idleLeaveMs?: number
  /** Leave voice after this long without people in the room. */
  aloneLeaveMs?: number
  /** Time limit of a search or link lookup. */
  loadTimeoutMs?: number
}

/** Rooms of these types have voice (`text` rooms don't). */
const isVoiceRoom = (r: Room) => r.type !== "text"

export class MusicBot {
  readonly player: Player
  private readonly api: Api
  private readonly voice: Voice
  private readonly source: Source
  private readonly idleLeaveMs: number
  private readonly aloneLeaveMs: number
  private readonly loadTimeoutMs: number
  private botUserId = ""
  /** Text room to announce in: where the song playing was asked for. */
  private readonly announceIn = new WeakMap<QueueItem, string>()
  private idleTimer: ReturnType<typeof setTimeout> | undefined
  private aloneTimer: ReturnType<typeof setTimeout> | undefined
  /** The room to rejoin after a gateway reconnect, if music was playing. */
  private rejoinRoom: string | null = null
  private readonly isBotCache = new Map<string, boolean>()

  constructor(api: Api, voice: Voice, source: Source, opts: MusicOptions = {}) {
    this.api = api
    this.voice = voice
    this.source = source
    this.idleLeaveMs = opts.idleLeaveMs ?? 2 * 60_000
    this.aloneLeaveMs = opts.aloneLeaveMs ?? 30_000
    this.loadTimeoutMs = opts.loadTimeoutMs ?? 20_000
    this.player = new Player(
      source,
      {
        onStart: (item) => {
          this.voice.nextSong?.({ track: item.track, positionMs: () => this.player.nowPlaying?.positionMs ?? 0 })
          this.announceStart(item)
        },
        onIdle: () => {
          this.voice.nextSong?.(null)
          this.scheduleIdleLeave()
        },
        onFailed: (item, err) => this.announceFailure(item, err),
      },
      { log: (line) => api.log(line) },
    )
  }

  // ---- wiring from main.ts ----------------------------------------------------

  setOutput(out: AudioOut | null) {
    this.player.setOutput(out)
  }

  /** The voice connection was lost for good (kicked, lost connect): stop. */
  onVoiceLost() {
    this.player.stop()
    this.clearTimers()
  }

  async onReady(botUserId: string) {
    this.botUserId = botUserId
    const room = this.rejoinRoom
    this.rejoinRoom = null
    if (!room || !this.player.isActive) return
    try {
      await this.voice.join(room)
      this.api.log("rejoined voice after a gateway reconnect")
    } catch (err) {
      this.api.log(`could not rejoin voice after a reconnect: ${errText(err)}`)
      this.player.stop()
    }
  }

  /** The gateway closed: the server takes the bot out of voice. Rejoin after ready. */
  async onGatewayClose() {
    const room = await this.voice.drop()
    if (room && this.player.isActive) this.rejoinRoom = room
  }

  async onVoiceState(u: VoiceStateUpdate) {
    const mine = this.voice.roomId
    if (!mine) return
    if (u.user_id === this.botUserId) {
      // The server moved or removed the bot (a kick, lost connect).
      if (u.room_id !== mine && u.prev_room_id === mine) {
        await this.voice.drop()
        this.onVoiceLost()
      }
      return
    }
    if (u.room_id === mine || u.prev_room_id === mine) await this.checkAlone()
  }

  // ---- commands ---------------------------------------------------------------

  async onInteraction(i: Interaction) {
    if (i.type !== "command") return
    switch (i.command) {
      case "play":
        try {
          return await this.play(i)
        } catch (err) {
          this.api.log(`play failed: ${errText(err)}`)
          await this.api
            .followup(i, { content: "Something went wrong. Try again in a moment.", ephemeral: true })
            .catch(() => {})
          return
        }
      case "skip":
        return this.control(i, () => {
          const skipped = this.player.skip()
          return skipped ? `Skipped **${esc(skipped.track.info.title)}**.` : null
        })
      case "pause":
        return this.control(i, () => (this.player.pause() ? "Paused." : null))
      case "resume":
        return this.control(i, () => (this.player.resume() ? "Resumed." : null))
      case "stop":
        return this.control(i, () => {
          this.player.stop()
          void this.leaveVoice()
          return "Stopped and cleared the queue."
        })
      case "queue":
        return this.api.callback(i, { type: "reply", content: this.queueText(), ephemeral: true })
      default:
      // A command of an older or newer version of this bot: leave it unanswered.
    }
  }

  private async play(i: Interaction) {
    const query = String(i.options?.find((o) => o.name === "query")?.value ?? "").trim()
    await this.api.callback(i, { type: "defer" })
    const fail = (content: string) => this.api.followup(i, { content, ephemeral: true })
    if (!query) return fail("Tell me what to play: `/play never gonna give you up` or a link.")

    const userRoom = await this.voiceRoomOf(i.user.id)
    if (!userRoom) return fail("Join a voice room first, then ask again.")
    const current = this.voice.roomId
    if (current && current !== userRoom.id && this.player.isActive) {
      return fail("I'm playing in another voice room. Join it, or `/stop` there first.")
    }

    const identifier = isLink(query) ? query : `ytsearch:${query}`
    let result
    try {
      result = await this.source.load(identifier, AbortSignal.timeout(this.loadTimeoutMs))
    } catch (err) {
      this.api.log(`lookup failed: ${errText(err)}`)
      return fail("The music service didn't answer. Try again in a moment.")
    }
    if (result.kind === "empty") return fail("Nothing found.")
    if (result.kind === "error") return fail(`I can't play that: ${esc(result.message)}`)

    const picked = result.playlist ? result.tracks : result.tracks.slice(0, 1)
    if (this.voice.roomId !== userRoom.id) {
      try {
        await this.voice.join(userRoom.id)
      } catch (err) {
        this.api.log(`voice join failed: ${errText(err)}`)
        return fail(joinErrorText(err))
      }
    }
    this.clearTimers()
    const items = picked.map((track): QueueItem => ({ track, requestedBy: i.user.name }))
    const wasActive = this.player.isActive
    // Before enqueue: the first song starts (and is announced) inside it.
    for (const item of items) this.announceIn.set(item, i.room_id)
    const added = this.player.enqueue(items)
    if (added === 0) return fail(`The queue is full (${MAX_QUEUE} songs).`)

    const first = items[0]!.track
    let content: string
    if (result.playlist) {
      content = `Added ${added} songs from **${esc(result.playlist)}**.`
      if (added < items.length) content += ` The queue is full, so the last ${items.length - added} didn't fit.`
    } else {
      content = `${wasActive ? "Added to the queue" : "Playing"}: ${trackText(first)}`
    }
    await this.api.followup(i, { content })
  }

  /** Skip, pause, resume, stop: only for people in the bot's voice room. */
  private async control(i: Interaction, act: () => string | null) {
    const reply = (content: string, ephemeral = true) => this.api.callback(i, { type: "reply", content, ephemeral })
    const room = this.voice.roomId
    if (!room || !this.player.isActive) return reply("Nothing is playing.")
    const states = (await this.api.voiceStates(room).catch(() => null)) ?? []
    if (!states.some((s) => s.user_id === i.user.id)) return reply("Join my voice room to control the music.")
    const done = act()
    if (done === null) return reply("Nothing to do.")
    return reply(done, false)
  }

  // ---- helpers ----------------------------------------------------------------

  /** The voice room a user is in, or null. */
  private async voiceRoomOf(userId: string): Promise<Room | null> {
    const rooms = (await this.api.rooms()).filter(isVoiceRoom)
    // The bot's own room first: the usual case.
    rooms.sort((a, b) => Number(b.id === this.voice.roomId) - Number(a.id === this.voice.roomId))
    for (const room of rooms) {
      const states = (await this.api.voiceStates(room.id).catch(() => null)) ?? []
      if (states.some((s) => s.user_id === userId)) return room
    }
    return null
  }

  private async checkAlone() {
    const room = this.voice.roomId
    if (!room) return
    const states = (await this.api.voiceStates(room).catch(() => null)) ?? []
    let people = 0
    for (const s of states) {
      if (s.user_id === this.botUserId) continue
      if (!(await this.isBot(s.user_id))) people++
    }
    clearTimeout(this.aloneTimer)
    if (people > 0) return
    this.aloneTimer = setTimeout(() => {
      this.api.log("nobody left in the voice room; leaving")
      this.player.stop()
      void this.leaveVoice()
    }, this.aloneLeaveMs)
    this.aloneTimer.unref?.()
  }

  private async isBot(userId: string): Promise<boolean> {
    const known = this.isBotCache.get(userId)
    if (known !== undefined) return known
    const bot = await this.api
      .user(userId)
      .then((u) => !!u.is_bot)
      .catch(() => false)
    this.isBotCache.set(userId, bot)
    return bot
  }

  private scheduleIdleLeave() {
    clearTimeout(this.idleTimer)
    if (!this.voice.roomId) return
    this.idleTimer = setTimeout(() => {
      if (!this.player.isActive) void this.leaveVoice()
    }, this.idleLeaveMs)
    this.idleTimer.unref?.()
  }

  private clearTimers() {
    clearTimeout(this.idleTimer)
    clearTimeout(this.aloneTimer)
  }

  private async leaveVoice() {
    this.clearTimers()
    await this.voice.leave().catch((err: unknown) => this.api.log(`voice leave failed: ${errText(err)}`))
  }

  private queueText(): string {
    const now = this.player.nowPlaying
    if (!now) return "Nothing is playing."
    const lines = [
      `${this.player.isPaused ? "Paused" : "Now playing"}: ${trackText(now.item.track)} (at ${duration(now.positionMs)}), asked by ${esc(now.item.requestedBy)}`,
    ]
    const next = this.player.upcoming
    next.slice(0, 10).forEach((item, n) => lines.push(`${n + 1}. ${trackText(item.track)}`))
    if (next.length > 10) lines.push(`…and ${next.length - 10} more.`)
    return lines.join("\n")
  }

  private announceStart(item: QueueItem) {
    const room = this.announceIn.get(item)
    if (!room) return
    this.api
      .sendMessage(room, { content: `Now playing: ${trackText(item.track)}, asked by ${esc(item.requestedBy)}` })
      .catch((err: unknown) => this.api.log(`announce failed: ${errText(err)}`))
  }

  private announceFailure(item: QueueItem, err: unknown) {
    const room = this.announceIn.get(item)
    if (!room) return
    void err
    this.api
      .sendMessage(room, { content: `Couldn't play **${esc(item.track.info.title)}**; skipped it.` })
      .catch((e: unknown) => this.api.log(`announce failed: ${errText(e)}`))
  }
}

function joinErrorText(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 403) return "I'm not allowed to join that voice room (I need Connect and Speak there)."
    if (err.status === 404) return "I can't see that voice room."
    if (err.code === "room_full") return "That voice room is full."
    if (err.status === 503) return "Voice isn't available on this server."
  }
  return "I couldn't join the voice room. Try again in a moment."
}

/** A link (anything with a scheme) goes to NodeLink as is; the rest is a YouTube search. */
export function isLink(query: string): boolean {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(query)
}

export function trackText(track: Track): string {
  const { title, author, length, isStream, uri } = track.info
  const name = `**${esc(title)}** by ${esc(author)}`
  const linked = uri && /^https:\/\//.test(uri) ? `[${name}](${uri.replace(/[()\s]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`)})` : name
  return `${linked} (${isStream ? "live" : duration(length)})`
}

/** m:ss, or h:mm:ss from an hour. */
export function duration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = String(total % 60).padStart(2, "0")
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`
}

/** Escapes Orbital's inline markup in text we didn't write (titles, names). */
export function esc(text: string): string {
  return text.replace(/[\\*_~|`[\]<]/g, (c) => `\\${c}`)
}
