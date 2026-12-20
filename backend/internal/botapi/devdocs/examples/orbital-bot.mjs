// A minimal Orbital Bot API v1 client: the gateway (events) and REST
// (actions). Node >= 22, no dependencies (global WebSocket and fetch).
// Copy it into your bot, or read it as the reference of the protocol:
// llms.txt, gateway.schema.json, openapi.yaml (served at /api/bot/v1/docs/).
//
//   import { OrbitalBot } from "./orbital-bot.mjs"
//   const bot = new OrbitalBot({ baseUrl, token: process.env.ORBITAL_BOT_TOKEN, intents: ["pings"] })
//   bot.on("message_create", async (msg) => bot.sendMessage(msg.room_id, { content: "Hi", reply_to_id: msg.id }))
//   bot.connect()
//
// Never log the token or put it in a URL: it is sent in identify and in the
// Authorization header only.

/** Close codes after which reconnecting can't help. */
export const FATAL_CLOSE_CODES = new Set([4001, 4002, 4003, 4004, 4010, 4011, 4012])

/** A REST error: status, code (Error.code) and the server's body. */
export class ApiError extends Error {
  constructor(status, body) {
    super(`${status} ${body?.code ?? "error"}: ${body?.message ?? ""}`)
    this.status = status
    this.code = body?.code
    this.body = body
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export class OrbitalBot {
  /**
   * @param {object} o
   * @param {string} o.baseUrl     e.g. https://orbital.example.com
   * @param {string} o.token       the bot token
   * @param {string[]} o.intents   pings, interactions, voice_states, members, rooms
   * @param {{name?: string, version?: string}} [o.client]  your library, for server logs
   * @param {(line: string) => void} [o.log]
   */
  constructor({ baseUrl, token, intents, client, log }) {
    this.baseUrl = baseUrl.replace(/\/$/, "")
    this.api = `${this.baseUrl}/api/bot/v1`
    this.intents = intents
    this.client = client ?? { name: "orbital-bot.mjs", version: "1" }
    this.log = log ?? ((line) => console.log(`[bot] ${line}`))
    // Kept out of enumerable fields so console.log(bot) can't print it.
    Object.defineProperty(this, "token", { value: token, enumerable: false })
    this.handlers = new Map()
    this.ws = null
    this.heartbeat = null
    this.stopped = false
    this.attempt = 0
    /** The ready snapshot of the current connection. */
    this.ready = null
  }

  /** Registers a handler of an event (message_create, …), or of "ready" / "close". */
  on(event, fn) {
    if (!this.handlers.has(event)) this.handlers.set(event, [])
    this.handlers.get(event).push(fn)
    return this
  }

  emit(event, data) {
    for (const fn of this.handlers.get(event) ?? []) {
      Promise.resolve()
        .then(() => fn(data))
        .catch((err) => this.log(`handler of ${event} failed: ${err?.stack ?? err}`))
    }
  }

  /** Opens the gateway; reconnects with backoff until close() or a fatal code. */
  connect() {
    this.stopped = false
    const ws = new WebSocket(`${this.baseUrl.replace(/^http/, "ws")}/api/bot/v1/gateway?v=1`)
    this.ws = ws
    ws.onmessage = (e) => this.onFrame(JSON.parse(e.data))
    ws.onclose = (e) => this.onClose(e.code, e.reason)
    ws.onerror = () => {} // onclose follows with the code
  }

  /** Closes the connection for good. */
  close() {
    this.stopped = true
    clearInterval(this.heartbeat)
    this.ws?.close(1000)
  }

  send(op, d) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ op, d }))
  }

  onFrame(frame) {
    switch (frame.op) {
      case "hello":
        clearInterval(this.heartbeat)
        this.heartbeat = setInterval(() => this.send("heartbeat", {}), frame.d.heartbeat_interval_ms)
        this.send("identify", { token: this.token, intents: this.intents, client: this.client })
        break
      case "ready":
        this.attempt = 0
        this.ready = frame.d
        this.log(`ready as ${frame.d.bot_user.name}, intents ${frame.d.granted_intents.join(",") || "none"}`)
        this.emit("ready", frame.d)
        break
      case "dispatch":
        this.emit(frame.t, frame.d)
        break
      case "reconnect":
        this.ws?.close(4000)
        break
      default:
      // heartbeat_ack, and ops newer than this client: ignore.
    }
  }

  async onClose(code, reason) {
    clearInterval(this.heartbeat)
    this.emit("close", { code, reason })
    if (this.stopped) return
    if (FATAL_CLOSE_CODES.has(code)) {
      this.log(`gateway closed with ${code} (${reason}): not reconnecting`)
      this.stopped = true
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
   * Calls the REST API. Retries 429s (up to 3 times, after retry_after_ms)
   * and throws ApiError for other errors. Returns the JSON body, or null.
   */
  async rest(method, path, body, { idempotencyKey } = {}) {
    for (let attempt = 0; ; attempt++) {
      const headers = { Authorization: `Bot ${this.token}` }
      if (body !== undefined) headers["Content-Type"] = "application/json"
      if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey
      const res = await fetch(this.api + path, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      const text = await res.text()
      const json = text ? JSON.parse(text) : null
      if (res.status === 429 && attempt < 3) {
        await sleep(json?.retry_after_ms ?? 1000)
        continue
      }
      if (!res.ok) throw new ApiError(res.status, json)
      return json
    }
  }

  // ---- shortcuts -----------------------------------------------------------

  /** Replaces the bot's slash commands; call it after every ready. */
  putCommands(commands) {
    return this.rest("PUT", "/commands", commands)
  }

  sendMessage(roomId, message) {
    return this.rest("POST", `/rooms/${encodeURIComponent(roomId)}/messages`, message, {
      idempotencyKey: crypto.randomUUID(),
    })
  }

  editMessage(messageId, edit) {
    return this.rest("PATCH", `/messages/${encodeURIComponent(messageId)}`, edit)
  }

  /** Answers an interaction (within 3 s): {type: reply|defer|update_message|defer_update|modal, …}. */
  callback(interaction, answer) {
    return this.rest("POST", `/interactions/${interaction.id}/${interaction.token}/callback`, answer)
  }

  followup(interaction, message) {
    return this.rest("POST", `/interactions/${interaction.token}/followups`, message)
  }
}
