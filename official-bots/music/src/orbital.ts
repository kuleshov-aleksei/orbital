// Orbital Bot API v1 client: the gateway (events) and REST (actions).
// A TypeScript port of backend/internal/botapi/devdocs/examples/orbital-bot.mjs,
// with the dead-link check of the Go client (official-bots/orbitalbot-go).
// No dependencies: Node's global WebSocket and fetch.
//
// Never log the token or put it in a URL: it goes in the identify frame and
// the Authorization header only.

/** Close codes after which reconnecting can't help. */
export const FATAL_CLOSE_CODES = new Set([4001, 4002, 4003, 4004, 4010, 4011, 4012])

export interface Room {
  id: string
  name: string
  type: string
  permissions?: number
}

export interface BotUser {
  id: string
  name: string
}

export interface Ready {
  session_id: string
  bot_user: BotUser
  server: { rooms?: Room[] }
  granted_intents: string[]
}

export interface InteractionOption {
  name: string
  type: string
  value: unknown
}

export interface Interaction {
  id: string
  token: string
  type: string
  room_id: string
  user: { id: string; name: string; is_bot?: boolean }
  command?: string
  options?: InteractionOption[]
  custom_id?: string
}

export interface VoiceStateUpdate {
  user_id: string
  room_id: string | null
  prev_room_id?: string | null
}

export interface VoiceState {
  user_id: string
  room_id: string
  muted?: boolean
  deafened?: boolean
}

export interface VoiceConnection {
  room_id: string
  url: string
  token: string
  permissions: number
}

export interface Followup {
  content: string
  ephemeral?: boolean
  components?: unknown[]
}

export interface Callback {
  type: "reply" | "defer" | "update_message" | "defer_update"
  content?: string
  ephemeral?: boolean
  components?: unknown[]
}

/** A REST error: the HTTP status, the server's error code and its body. */
export class ApiError extends Error {
  readonly status: number
  readonly code: string | undefined
  constructor(status: number, body: { code?: string; message?: string } | null) {
    super(`${status} ${body?.code ?? "error"}: ${body?.message ?? ""}`)
    this.status = status
    this.code = body?.code
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const enc = encodeURIComponent

type Handler = (data: any) => unknown

export interface OrbitalBotOptions {
  /** e.g. http://backend:8080 */
  baseUrl: string
  token: string
  intents: string[]
  client?: { name: string; version: string }
  log?: (line: string) => void
}

export class OrbitalBot {
  readonly baseUrl: string
  readonly api: string
  private readonly intents: string[]
  private readonly client: { name: string; version: string }
  readonly log: (line: string) => void
  private readonly handlers = new Map<string, Handler[]>()
  private ws: WebSocket | null = null
  private heartbeat: ReturnType<typeof setInterval> | undefined
  private heardSinceBeat = true
  private stopped = false
  private attempt = 0
  /** The ready snapshot of the current connection. */
  ready: Ready | null = null
  /** Set after a fatal close code: the bot waits for SIGTERM. */
  fatal: number | null = null
  declare private readonly token: string

  constructor(o: OrbitalBotOptions) {
    this.baseUrl = o.baseUrl.replace(/\/$/, "")
    this.api = `${this.baseUrl}/api/bot/v1`
    this.intents = o.intents
    this.client = o.client ?? { name: "orbital-bot-music", version: "dev" }
    this.log = o.log ?? ((line) => console.log(line))
    // Not enumerable, so console.log(bot) can't print it.
    Object.defineProperty(this, "token", { value: o.token, enumerable: false })
  }

  /** Registers a handler of a dispatch event, or of "ready" / "close". */
  on(event: string, fn: Handler): this {
    const list = this.handlers.get(event) ?? []
    list.push(fn)
    this.handlers.set(event, list)
    return this
  }

  private emit(event: string, data: unknown) {
    for (const fn of this.handlers.get(event) ?? []) {
      Promise.resolve()
        .then(() => fn(data))
        .catch((err: unknown) => this.log(`handler of ${event} failed: ${errText(err)}`))
    }
  }

  /** Opens the gateway; reconnects with backoff until close() or a fatal code. */
  connect() {
    this.stopped = false
    const ws = new WebSocket(`${this.baseUrl.replace(/^http/, "ws")}/api/bot/v1/gateway?v=1`)
    this.ws = ws
    ws.onmessage = (e) => {
      this.heardSinceBeat = true
      let frame: { op: string; t?: string; d?: any }
      try {
        frame = JSON.parse(String(e.data))
      } catch {
        return
      }
      this.onFrame(ws, frame)
    }
    ws.onclose = (e) => {
      if (this.ws === ws) void this.onClose(e.code, e.reason)
    }
    ws.onerror = () => {} // onclose follows with the code
  }

  /** Closes the connection for good. */
  close() {
    this.stopped = true
    clearInterval(this.heartbeat)
    this.ws?.close(1000)
  }

  private send(ws: WebSocket, op: string, d: unknown) {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ op, d }))
  }

  private onFrame(ws: WebSocket, frame: { op: string; t?: string; d?: any }) {
    switch (frame.op) {
      case "hello": {
        clearInterval(this.heartbeat)
        this.heardSinceBeat = true
        this.heartbeat = setInterval(() => {
          // Nothing (not even the last heartbeat_ack) since the previous
          // heartbeat: the link is dead. Close it and reconnect.
          if (!this.heardSinceBeat) {
            this.log("gateway: no answer since the last heartbeat; reconnecting")
            ws.close(4000)
            return
          }
          this.heardSinceBeat = false
          this.send(ws, "heartbeat", {})
        }, frame.d.heartbeat_interval_ms)
        this.send(ws, "identify", { token: this.token, intents: this.intents, client: this.client })
        break
      }
      case "ready":
        this.attempt = 0
        this.ready = frame.d
        this.log(`ready as ${frame.d.bot_user.name}, intents ${frame.d.granted_intents.join(",") || "none"}`)
        this.emit("ready", frame.d)
        break
      case "dispatch":
        if (frame.t) this.emit(frame.t, frame.d)
        break
      case "reconnect":
        ws.close(4000)
        break
      default:
      // heartbeat_ack, and ops newer than this client: ignore.
    }
  }

  private async onClose(code: number, reason: string) {
    clearInterval(this.heartbeat)
    this.ready = null
    this.emit("close", { code, reason })
    if (this.stopped) return
    if (FATAL_CLOSE_CODES.has(code)) {
      this.log(`gateway closed with ${code} (${reason}): not reconnecting; fix the bot in Orbital, then restart it`)
      this.stopped = true
      this.fatal = code
      return
    }
    // One identify per 5 s per bot: never come back sooner.
    const delay = Math.min(30_000, 5_500 * 2 ** this.attempt) + Math.random() * 1000
    this.attempt = Math.min(this.attempt + 1, 4)
    this.log(`gateway closed with ${code}; reconnecting in ${Math.round(delay / 1000)} s`)
    await sleep(delay)
    if (!this.stopped) this.connect()
  }

  /**
   * Calls the REST API. Retries 429s (up to 3 times, after retry_after_ms,
   * with the same Idempotency-Key) and throws ApiError for other errors.
   * Returns the JSON body, or null.
   */
  async rest<T = unknown>(method: string, path: string, body?: unknown, idempotencyKey?: string): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const headers: Record<string, string> = { Authorization: `Bot ${this.token}` }
      if (body !== undefined) headers["Content-Type"] = "application/json"
      if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey
      const res = await fetch(this.api + path, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      })
      const text = await res.text()
      let json: any = null
      try {
        json = text ? JSON.parse(text) : null
      } catch {
        json = null
      }
      if (res.status === 429 && attempt < 3) {
        await sleep(json?.retry_after_ms ?? 1000)
        continue
      }
      if (!res.ok) throw new ApiError(res.status, json)
      return json as T
    }
  }

  // ---- shortcuts -----------------------------------------------------------

  /** Replaces the slash command set; retries network errors, 408, 429 and 5xx until the connection closes. */
  async registerCommands(commands: unknown[]) {
    const session = this.ready?.session_id
    for (let attempt = 0; ; attempt++) {
      try {
        await this.rest("PUT", "/commands", commands)
        return
      } catch (err) {
        const status = err instanceof ApiError ? err.status : 0
        if (status !== 0 && status !== 408 && status !== 429 && status < 500) {
          this.log(`commands rejected: ${errText(err)}`)
          return
        }
        if (this.stopped || this.ready?.session_id !== session) return
        await sleep(Math.min(30_000, 1000 * 2 ** attempt))
      }
    }
  }

  sendMessage(roomId: string, message: Followup) {
    return this.rest("POST", `/rooms/${enc(roomId)}/messages`, message, crypto.randomUUID())
  }

  /** Answers an interaction (within 3 s). */
  callback(i: Interaction, answer: Callback) {
    return this.rest("POST", `/interactions/${enc(i.id)}/${enc(i.token)}/callback`, answer)
  }

  followup(i: Interaction, message: Followup) {
    return this.rest("POST", `/interactions/${enc(i.token)}/followups`, message, crypto.randomUUID())
  }

  rooms() {
    return this.rest<Room[]>("GET", "/rooms")
  }

  voiceStates(roomId: string) {
    return this.rest<VoiceState[] | null>("GET", `/rooms/${enc(roomId)}/voice-states`)
  }

  joinVoice(roomId: string) {
    return this.rest<VoiceConnection>("POST", `/rooms/${enc(roomId)}/voice`, {})
  }

  leaveVoice(roomId: string) {
    return this.rest("DELETE", `/rooms/${enc(roomId)}/voice`)
  }

  user(userId: string) {
    return this.rest<{ id: string; is_bot?: boolean }>("GET", `/users/${enc(userId)}`)
  }
}

export function errText(err: unknown): string {
  if (err instanceof Error) return err.message
  return String(err)
}
