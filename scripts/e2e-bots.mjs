// Live Bot API checks against a running backend (docs/specs/BOTS.md): the
// developer portal and review, the gateway, pings, slash commands,
// ephemeral replies and buttons, management with live permission changes,
// voice/room/member events, token regeneration, and the example dice bot
// (backend/internal/botapi/devdocs/examples) run as its own process.
// Run through `make e2e-bots`, which starts a throwaway backend with its
// own database and index and cleans up after.
//
// Usage: node scripts/e2e-bots.mjs <base-url> <sqlite-db-path>
// The database is needed to promote the "owner" user to super admin.
// Never prints a bot token.
import { execFileSync, spawn } from "node:child_process"
import { fileURLToPath } from "node:url"
import { OrbitalBot, ApiError } from "../backend/internal/botapi/devdocs/examples/orbital-bot.mjs"

const [BASE, DB] = process.argv.slice(2)
if (!BASE || !DB) {
  console.error("usage: node scripts/e2e-bots.mjs <base-url> <sqlite-db-path>")
  process.exit(2)
}
const WS_BASE = BASE.replace(/^http/, "ws")
const PASSWORD = "e2e-password-123"

// Permission bits (backend/internal/permissions/permissions.go).
const P = {
  manageRooms: 1 << 2,
  viewRoom: 1 << 8,
  connect: 1 << 9,
  speak: 1 << 10,
  screenshare: 1 << 12,
  sendMessages: 1 << 13,
  addReactions: 1 << 22,
}
const ALL_INTENTS = ["pings", "interactions", "voice_states", "members", "rooms"]

const results = []
function check(name, ok, extra = "") {
  results.push(ok)
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${!ok && extra ? ` — ${String(extra).slice(0, 300)}` : ""}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** Polls fn until it returns something truthy, or undefined after ms. */
async function waitFor(fn, ms = 4000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    const v = await fn()
    if (v) return v
    await sleep(50)
  }
  return undefined
}

async function api(method, path, token, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  let json = null
  try {
    json = JSON.parse(text)
  } catch {
    // plain error text
  }
  return { status: res.status, json, text }
}

async function user(nickname) {
  await api("POST", "/api/auth/register", null, {
    email: `${nickname}@e2e.test`,
    nickname,
    password: PASSWORD,
    accepted_terms: true,
  })
  if (nickname === "owner") {
    execFileSync("sqlite3", [DB, "UPDATE users SET role='super_admin' WHERE nickname='owner'"])
  }
  const r = await api("POST", "/api/auth/login", null, { login: nickname, password: PASSWORD })
  if (!r.json?.token) throw new Error(`login ${nickname} failed: ${r.status} ${r.text}`)
  return { token: r.json.token, id: r.json.user.id }
}

function socket(token) {
  const ws = new WebSocket(`${WS_BASE}/ws?token=${token}`)
  const inbox = []
  ws.onmessage = (e) => inbox.push(JSON.parse(e.data))
  return {
    ready: new Promise((resolve, reject) => {
      ws.onopen = resolve
      ws.onerror = reject
    }),
    send: (type, data) => ws.send(JSON.stringify({ type, data })),
    /** Removes and returns the first queued message of a type matching pred. */
    take: (type, pred = () => true) => {
      const i = inbox.findIndex((m) => m.type === type && pred(m.data))
      return i < 0 ? undefined : inbox.splice(i, 1)[0].data
    },
    close: () => ws.close(),
  }
}

/** Collects a bot's gateway events. */
function recorder(bot, events) {
  const inbox = []
  for (const e of events) bot.on(e, (d) => inbox.push({ t: e, d }))
  return {
    take: (t, pred = () => true) => {
      const i = inbox.findIndex((x) => x.t === t && pred(x.d))
      return i < 0 ? undefined : inbox.splice(i, 1)[0].d
    },
    has: (t, pred = () => true) => inbox.some((x) => x.t === t && pred(x.d)),
  }
}

/** Opens the gateway with a raw socket and returns its close code. */
async function rawGatewayClose(token) {
  const ws = new WebSocket(`${WS_BASE}/api/bot/v1/gateway?v=1`)
  return new Promise((resolve) => {
    ws.onmessage = (e) => {
      const f = JSON.parse(e.data)
      if (f.op === "hello") ws.send(JSON.stringify({ op: "identify", d: { token, intents: ["pings"] } }))
    }
    ws.onclose = (e) => resolve(e.code)
    setTimeout(() => resolve(0), 5000)
  })
}

async function botRest(token, method, path, body) {
  const res = await fetch(`${BASE}/api/bot/v1${path}`, {
    method,
    headers: { ...(token ? { Authorization: `Bot ${token}` } : {}), "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  return { status: res.status, json: text ? JSON.parse(text) : null, text }
}

const owner = await user("owner")
const alice = await user("alice")

const textRoom = await api("POST", "/api/rooms", owner.token, { name: "bots-e2e", type: "text", max_users: 10 })
const voiceRoom = await api("POST", "/api/rooms", owner.token, { name: "bots-voice", type: "voice", max_users: 10 })
check("create rooms", !!textRoom.json?.id && !!voiceRoom.json?.id, textRoom.text + voiceRoom.text)
const roomId = textRoom.json.id
const voiceId = voiceRoom.json.id

const wsAlice = socket(alice.token)
await wsAlice.ready
await sleep(300)

const children = []
const bots = []
try {
  // ---- portal and review ---------------------------------------------------
  const created = await api("POST", "/api/developers/bots", alice.token, {
    name: "E2E Bot",
    description: "Live Bot API checks",
    permissions: P.viewRoom | P.sendMessages | P.addReactions,
    intents: ALL_INTENTS,
  })
  const botId = created.json?.bot?.id
  let token = created.json?.token
  check("portal: create bot, token shown once", !!botId && !!token, created.text)
  check("portal: bot starts pending", created.json?.bot?.status === "pending", created.json?.bot?.status)

  check("gateway: pending bot refused (4002)", (await rawGatewayClose(token)) === 4002)
  check("gateway: bad token refused (4001)", (await rawGatewayClose(`${botId}.not-the-secret`)) === 4001)
  check("rest: no token is 401", (await botRest(null, "GET", "/me")).status === 401)
  {
    // The developer docs are public and built into the binary.
    const guide = await fetch(`${BASE}/api/bot/v1/docs`)
    const guideText = await guide.text()
    const client = await fetch(`${BASE}/api/bot/v1/docs/examples/orbital-bot.mjs`)
    check(
      "docs: guide and examples served without a token",
      guide.status === 200 && guideText.startsWith("# Orbital Bot API v1") && client.status === 200,
      `${guide.status} ${client.status}`,
    )
  }

  const approved = await api("POST", `/api/admin/bots/${encodeURIComponent(botId)}/approve`, owner.token, {})
  check("review: super admin approves", approved.json?.status === "approved", approved.text)
  const notAdmin = await api("POST", `/api/admin/bots/${encodeURIComponent(botId)}/approve`, alice.token, {})
  check("review: members can't approve", notAdmin.status === 403, notAdmin.status)
  {
    // The official mark: super admin only, carried in the member list.
    const path = `/api/admin/bots/${encodeURIComponent(botId)}`
    const denied = await api("POST", `${path}/official`, alice.token, {})
    check("official: members can't mark a bot official", denied.status === 403, denied.status)
    const marked = await api("POST", `${path}/official`, owner.token, {})
    const listed = await api("GET", "/api/users", alice.token)
    const entry = listed.json?.find?.((u) => u.id === botId)
    check(
      "official: marked bot shows is_official_bot in the member list",
      marked.json?.official === true && entry?.is_official_bot === true,
      `${marked.text} ${JSON.stringify(entry)}`,
    )
    const unmarked = await api("POST", `${path}/unofficial`, owner.token, {})
    check("official: the mark can be removed", unmarked.json?.official === false, unmarked.text)
  }

  // ---- gateway -------------------------------------------------------------
  const bot = new OrbitalBot({ baseUrl: BASE, token, intents: ALL_INTENTS, log: () => {} })
  bots.push(bot)
  const ev = recorder(bot, [
    "ready",
    "close",
    "message_create",
    "interaction_create",
    "bot_permissions_update",
    "room_create",
    "room_delete",
    "voice_state_update",
    "member_add",
  ])
  bot.connect()
  const ready = await waitFor(() => ev.take("ready"))
  check("gateway: ready", !!ready, "no ready")
  check(
    "gateway: ready lists the channel and every intent",
    ready?.server?.rooms?.some((r) => r.id === roomId) && ready?.granted_intents?.length === 5,
    JSON.stringify(ready?.granted_intents),
  )

  const cmds = await bot.putCommands([
    {
      name: "echo",
      description: "Echo text",
      default_permission: 0,
      options: [{ name: "text", type: "string", description: "What to echo", required: true }],
    },
  ])
  check("commands: registered", cmds?.[0]?.name === "echo", JSON.stringify(cmds))
  let reserved = 0
  try {
    await bot.putCommands([{ name: "random", description: "Built-in", options: [] }])
  } catch (err) {
    reserved = err instanceof ApiError ? err.status : -1
  }
  check("commands: built-in name refused", reserved === 400 || reserved === 409, reserved)

  // ---- custom status ---------------------------------------------------------
  const status = await bot.rest("PATCH", "/me", { custom_status: "Rolling dice", custom_status_emoji: "🎲" })
  const statusSeen = await waitFor(() =>
    wsAlice.take("custom_status_change", (d) => d.user_id === botId && d.custom_status === "Rolling dice"),
  )
  check(
    "me: custom status set and seen by members",
    status?.custom_status === "Rolling dice" && status?.custom_status_emoji === "🎲" && !!statusSeen,
    JSON.stringify(status),
  )
  const tooLong = await botRest(token, "PATCH", "/me", { custom_status: "x".repeat(129) })
  check("me: overlong status refused", tooLong.status === 400, tooLong.status)

  // ---- pings ---------------------------------------------------------------
  wsAlice.send("text_message_send", { room_id: roomId, content: "no ping here", nonce: "p0" })
  wsAlice.send("text_message_send", { room_id: roomId, content: `hey <@${botId}> weather?`, nonce: "p1" })
  const ping = await waitFor(() => ev.take("message_create"))
  check("ping: delivered with reason", ping?.ping_reason === "mention" && ping?.author?.id === alice.id, JSON.stringify(ping))
  check("ping: unpinged message never arrives", !ev.has("message_create", (m) => m.content === "no ping here"))
  const reply = await bot.sendMessage(roomId, { content: "Sunny", reply_to_id: ping?.id })
  const seen = await waitFor(() => wsAlice.take("text_message_new", (d) => d.message?.id === reply?.id))
  check("rest: reply reaches members", seen?.message?.sender_id === botId, JSON.stringify(seen?.message))

  // ---- interactions ----------------------------------------------------------
  let answer = true
  bot.on("interaction_create", async (it) => {
    if (!answer) return
    if (it.type === "command") {
      await bot.callback(it, {
        type: "reply",
        ephemeral: true,
        content: `echo: ${it.options[0]?.value}`,
        components: [{ type: "row", children: [{ type: "button", style: "primary", label: "Again", custom_id: "again" }] }],
      })
    } else if (it.type === "component") {
      await bot.callback(it, { type: "update_message", content: "clicked", components: [] })
    }
  })
  wsAlice.send("text_interaction_invoke", {
    room_id: roomId,
    bot_id: botId,
    command: "echo",
    options: { text: "hi" },
    nonce: "i1",
  })
  const inv = await waitFor(() => ev.take("interaction_create", (i) => i.type === "command"))
  check("interaction: command arrives typed", inv?.command === "echo" && inv?.options?.[0]?.value === "hi", JSON.stringify(inv))
  const eph = await waitFor(() => wsAlice.take("text_ephemeral", (d) => d.ephemeral?.kind === "bot"))
  check(
    "interaction: ephemeral reply with a button",
    eph?.ephemeral?.content === "echo: hi" && eph?.ephemeral?.components?.length === 1,
    JSON.stringify(eph),
  )
  wsAlice.send("text_interaction_component", {
    room_id: roomId,
    message_id: eph?.ephemeral?.id,
    custom_id: "again",
    ephemeral: true,
    nonce: "c1",
  })
  const click = await waitFor(() => ev.take("interaction_create", (i) => i.type === "component"))
  check("interaction: click arrives", click?.custom_id === "again" && click?.message_ephemeral === true, JSON.stringify(click))
  const updated = await waitFor(() =>
    wsAlice.take("text_ephemeral", (d) => d.ephemeral?.id === eph?.ephemeral?.id && d.ephemeral?.content === "clicked"),
  )
  check("interaction: update_message changes the ephemeral line", !!updated)

  answer = false
  wsAlice.send("text_interaction_invoke", { room_id: roomId, bot_id: botId, command: "echo", options: { text: "x" }, nonce: "i2" })
  const silent = await waitFor(
    () => wsAlice.take("text_ephemeral", (d) => d.ephemeral?.kind === "bot_status" && d.ephemeral?.status === "no_response"),
    6000,
  )
  check("interaction: no answer in 3 s → didn't respond", !!silent)
  answer = true

  // ---- management, live permissions, events ---------------------------------
  const denied = await botRest(token, "POST", "/rooms", { name: "bot-made", type: "text" })
  check("manage: room create without manage_rooms is 403", denied.status === 403, denied.text)
  const widened = await api("PATCH", `/api/admin/bots/${encodeURIComponent(botId)}`, owner.token, {
    permissions: P.viewRoom | P.sendMessages | P.addReactions | P.manageRooms,
  })
  check("review: super admin widens permissions", widened.status === 200, widened.text)
  const permEv = await waitFor(() => ev.take("bot_permissions_update", (d) => (d.permissions & P.manageRooms) !== 0))
  check("live: bot_permissions_update", !!permEv)
  const made = await botRest(token, "POST", "/rooms", { name: "bot-made", type: "text" })
  check("manage: room created", made.status === 201 && made.json?.name === "bot-made", made.text)
  check("event: room_create", !!(await waitFor(() => ev.take("room_create", (r) => r.id === made.json?.id))))
  const gone = await botRest(token, "DELETE", `/rooms/${made.json?.id}`)
  check("manage: room deleted", gone.status === 204, gone.text)
  check("event: room_delete", !!(await waitFor(() => ev.take("room_delete", (r) => r.id === made.json?.id))))

  await api("POST", `/api/rooms/${voiceId}/join`, alice.token, { nickname: "alice" })
  const joined = await waitFor(() => ev.take("voice_state_update", (v) => v.room_id === voiceId && v.user_id === alice.id))
  check("event: voice join", !!joined)
  await api("POST", `/api/rooms/${voiceId}/leave`, alice.token, {})
  const left = await waitFor(() => ev.take("voice_state_update", (v) => v.prev_room_id === voiceId && v.room_id === null))
  check("event: voice leave", !!left)

  // ---- voice: a bot joins with its own connect only --------------------------
  const basePerms = P.viewRoom | P.sendMessages | P.addReactions | P.manageRooms
  const voicePath = `/rooms/${encodeURIComponent(voiceId)}/voice`
  const noConnect = await botRest(token, "POST", voicePath)
  check("voice: join without its own connect is 403 (@everyone doesn't count)", noConnect.status === 403, noConnect.text)
  await api("PATCH", `/api/admin/bots/${encodeURIComponent(botId)}`, owner.token, {
    permissions: basePerms | P.connect | P.speak,
  })
  await waitFor(() => ev.take("bot_permissions_update", (d) => (d.permissions & P.connect) !== 0))
  const textJoin = await botRest(token, "POST", `/rooms/${encodeURIComponent(roomId)}/voice`)
  check("voice: text channel is 400", textJoin.status === 400, textJoin.text)
  const vj = await botRest(token, "POST", voicePath)
  check("voice: join returns a LiveKit url and token", vj.status === 200 && !!vj.json?.url && !!vj.json?.token, vj.text)
  if (vj.json?.token) {
    const grant = JSON.parse(Buffer.from(vj.json.token.split(".")[1], "base64url").toString()).video ?? {}
    check(
      "voice: token publishes microphone only and can't subscribe without listen_voice",
      grant.room === voiceId && grant.canSubscribe === false && JSON.stringify(grant.canPublishSources) === '["microphone"]',
      JSON.stringify(grant),
    )
  }
  check(
    "voice: people see the bot join",
    !!(await waitFor(() => wsAlice.take("room_user_joined", (d) => d.room_id === voiceId && d.user?.id === botId))),
  )
  const states = await botRest(token, "GET", `/rooms/${encodeURIComponent(voiceId)}/voice-states`)
  check(
    "voice: the bot is in voice-states, deafened without listen_voice",
    states.json?.some?.((v) => v.user_id === botId && v.deafened === true),
    states.text,
  )
  const share = await botRest(token, "PATCH", voicePath, { screen_sharing: true })
  check("voice: screen_sharing without screenshare is 403", share.status === 403, share.text)
  const mute = await botRest(token, "PATCH", voicePath, { muted: true })
  check("voice: muted flag set", mute.status === 200 && mute.json?.muted === true, mute.text)
  await api("PATCH", `/api/admin/bots/${encodeURIComponent(botId)}`, owner.token, { permissions: basePerms })
  check(
    "voice: losing connect removes the bot live",
    !!(await waitFor(() => ev.take("voice_state_update", (v) => v.user_id === botId && v.prev_room_id === voiceId))),
  )
  await api("PATCH", `/api/admin/bots/${encodeURIComponent(botId)}`, owner.token, {
    permissions: basePerms | P.connect | P.speak,
  })
  await waitFor(() => ev.take("bot_permissions_update", (d) => (d.permissions & P.connect) !== 0))
  const rejoin = await botRest(token, "POST", voicePath)
  check("voice: rejoin after the grant comes back", rejoin.status === 200, rejoin.text)

  const carol = await user("carol")
  check("event: member_add", !!(await waitFor(() => ev.take("member_add", (m) => m.user?.id === carol.id))))
  const members = await botRest(token, "GET", "/members")
  check("rest: member list", members.json?.some?.((m) => m.user?.id === carol.id), members.text)

  // ---- token regeneration closes the gateway --------------------------------
  const regen = await api("POST", `/api/developers/bots/${encodeURIComponent(botId)}/token`, alice.token)
  const closed = await waitFor(() => ev.take("close"))
  {
    let after
    const out = await waitFor(async () => {
      after = await api("GET", `/api/rooms/${voiceId}/users`, owner.token)
      // An empty room answers null.
      return after.status === 200 && !(after.json ?? []).some((u) => u.id === botId)
    })
    check("voice: the gateway closing takes the bot out of voice", !!out, after?.text)
  }
  check("token: regenerating closes with 4011", closed?.code === 4011, JSON.stringify(closed))
  check("token: old token refused", (await botRest(token, "GET", "/me")).status === 401)
  token = regen.json?.token
  check("token: new token works", (await botRest(token, "GET", "/me")).status === 200)

  // ---- the example dice bot, as its own process ------------------------------
  const dice = await api("POST", "/api/developers/bots", alice.token, {
    name: "Dice",
    description: "Example bot",
    permissions: P.viewRoom | P.sendMessages,
    intents: ["pings", "interactions"],
  })
  const diceId = dice.json?.bot?.id
  // Its own channel: the per-channel send limit (5 per 5 s, invocations and
  // clicks included) is shared with everything alice did above.
  const diceRoom = await api("POST", "/api/rooms", owner.token, { name: "dice-e2e", type: "text", max_users: 10 })
  const diceRoomId = diceRoom.json?.id
  await api("POST", `/api/admin/bots/${encodeURIComponent(diceId)}/approve`, owner.token, {})
  const example = fileURLToPath(new URL("../backend/internal/botapi/devdocs/examples/dice-bot.mjs", import.meta.url))
  const child = spawn(process.execPath, [example], {
    env: { ...process.env, ORBITAL_URL: BASE, ORBITAL_BOT_TOKEN: dice.json?.token },
    stdio: ["ignore", "pipe", "pipe"],
  })
  children.push(child)
  let childOut = ""
  child.stdout.on("data", (d) => (childOut += d))
  child.stderr.on("data", (d) => (childOut += d))
  const listed = await waitFor(async () => {
    const r = await api("GET", `/api/rooms/${diceRoomId}/bot-commands`, alice.token)
    return JSON.stringify(r.json ?? "").includes('"roll"')
  }, 10000)
  check("example: dice bot registers /roll", !!listed, childOut)
  wsAlice.send("text_interaction_invoke", { room_id: diceRoomId, bot_id: diceId, command: "roll", options: { sides: 20 }, nonce: "d1" })
  const rolled = await waitFor(() => wsAlice.take("text_message_new", (d) => d.message?.sender_id === diceId))
  check(
    "example: /roll answers publicly with buttons",
    /d20: \*\*\d+\*\*/.test(rolled?.message?.content ?? "") && rolled?.message?.components?.length === 1,
    JSON.stringify(rolled?.message ?? wsAlice.take("text_error") ?? wsAlice.take("text_ephemeral")),
  )
  wsAlice.send("text_interaction_component", {
    room_id: diceRoomId,
    message_id: rolled?.message?.id,
    custom_id: "roll:20:d20",
    ephemeral: false,
    nonce: "d2",
  })
  const rerolled = await waitFor(() =>
    wsAlice.take("text_message_updated", (d) => d.message?.id === rolled?.message?.id),
  )
  check("example: Roll again updates the message", !!rerolled, childOut)
  wsAlice.send("text_message_send", { room_id: diceRoomId, content: `<@${diceId}> hi`, nonce: "d3" })
  const hi = await waitFor(() =>
    wsAlice.take("text_message_new", (d) => d.message?.sender_id === diceId && d.message?.content?.includes("/roll")),
  )
  check("example: answers a ping", !!hi, childOut)
  check("example: never prints the token", !childOut.includes(dice.json?.token ?? "\u0000"))
} catch (err) {
  check("no exception", false, err?.stack ?? String(err))
} finally {
  for (const b of bots) b.close()
  for (const c of children) c.kill("SIGINT")
  wsAlice.close()
}

const failed = results.filter((ok) => !ok).length
console.log(`\n${results.length - failed}/${results.length} passed`)
process.exit(failed ? 1 : 0)
