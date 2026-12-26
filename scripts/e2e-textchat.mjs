// Live text channel checks against a running backend with real Meilisearch.
// Run through `make e2e-textchat` (scripts/e2e-textchat.sh), which starts a
// throwaway backend with its own database and index and cleans up after.
//
// Usage: SUPERADMIN_KEY=... node scripts/e2e-textchat.mjs <base-url>
// The key gives the "owner" user an Administrator role.
import { readFileSync } from "node:fs"
import { grantAdministrator, superadmin } from "./lib-superadmin.mjs"

const [BASE] = process.argv.slice(2)
if (!BASE) {
  console.error("usage: SUPERADMIN_KEY=... node scripts/e2e-textchat.mjs <base-url>")
  process.exit(2)
}
const sudo = superadmin(BASE)
const WS_BASE = BASE.replace(/^http/, "ws")
const PASSWORD = "e2e-password-123"

const results = []
function check(name, ok, extra = "") {
  results.push(ok)
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${!ok && extra ? ` — ${extra.slice(0, 300)}` : ""}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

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
    // not JSON (plain error text)
  }
  return { status: res.status, json, text }
}

async function user(nickname) {
  await api("POST", "/api/auth/register", null, {
    email: `${nickname}@e2e.test`,
    nickname,
    password: PASSWORD,
  })
  const r = await api("POST", "/api/auth/login", null, { login: nickname, password: PASSWORD })
  if (!r.json?.token) throw new Error(`login ${nickname} failed: ${r.status} ${r.text}`)
  if (nickname === "owner") await grantAdministrator(sudo, r.json.user.id)
  return { token: r.json.token, id: r.json.user.id }
}

function socket(token) {
  const ws = new WebSocket(`${WS_BASE}/ws?token=${token}`)
  const inbox = []
  ws.onmessage = (e) => inbox.push(JSON.parse(e.data))
  return {
    ws,
    ready: new Promise((resolve, reject) => {
      ws.onopen = resolve
      ws.onerror = reject
    }),
    send: (type, data) => ws.send(JSON.stringify({ type, data })),
    /** Removes and returns the queued messages of one type. */
    take: (type) => {
      const out = inbox.filter((m) => m.type === type)
      for (const m of out) inbox.splice(inbox.indexOf(m), 1)
      return out
    },
  }
}

// 1x1 PNG: real image bytes for the sniffer and the thumbnailer.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
)

async function upload(token, bytes, filename, fields = {}) {
  const form = new FormData()
  for (const [k, v] of Object.entries(fields)) form.append(k, v)
  form.append("file", new Blob([bytes]), filename)
  const res = await fetch(`${BASE}/api/rooms/${roomId}/attachments`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: form,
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

/** Attachments against real S3 (dev Garage); skipped when the backend has them off. */
async function attachmentChecks() {
  const cfg = await api("GET", "/api/config", alice.token)
  if (!cfg.json?.attachments) {
    console.log("SKIP attachments — disabled on the backend (make garage-up, GARAGE_DEFAULT_* in .env)")
    return
  }
  const up = await upload(alice.token, PNG, "dot.png")
  check(
    "upload image",
    up.status === 201 && up.json?.attachment?.kind === "image" && !!up.json?.upload_id,
    up.text,
  )
  check(
    "image stored compressed as WebP",
    up.json?.attachment?.mime === "image/webp" && up.json?.attachment?.filename === "dot.webp",
    up.text,
  )
  const orig = await upload(alice.token, PNG, "dot.png", { original: "1" })
  check(
    "original=1 keeps the PNG",
    orig.status === 201 && orig.json?.attachment?.mime === "image/png" && orig.json?.attachment?.filename === "dot.png",
    orig.text,
  )
  if (orig.json?.upload_id) await api("DELETE", `/api/attachments/${orig.json.upload_id}`, alice.token)
  const fake = await upload(bob.token, Buffer.from("not an image at all"), "fake.png")
  check("upload sniffs content, not the name", fake.status === 415, fake.text)

  const uploadId = up.json.upload_id
  wsBob.take("text_message_new")
  wsBob.take("text_error")
  wsBob.send("text_message_send", { room_id: roomId, content: "", upload_ids: [uploadId], nonce: "a0" })
  await sleep(300)
  check(
    "send someone else's upload rejected",
    wsBob.take("text_error").some((m) => m.data.code === "invalid") &&
      wsBob.take("text_message_new").length === 0,
  )
  wsAlice.send("text_message_send", { room_id: roomId, content: "", upload_ids: [uploadId], nonce: "a1" })
  await sleep(400)
  const msg = wsAlice.take("text_message_new").pop()?.data?.message
  wsBob.take("text_message_new")
  check("attachment-only message", msg?.attachments?.[0]?.id === uploadId, JSON.stringify(msg))

  const urls = await api("POST", "/api/attachments/urls", bob.token, {
    items: [{ id: uploadId, variant: "original" }],
  })
  const signed = urls.json?.urls?.[`${uploadId}:original`]?.url
  const body = signed ? Buffer.from(await (await fetch(signed)).arrayBuffer()) : Buffer.alloc(0)
  check(
    "presigned original served by S3",
    body.subarray(0, 4).toString() === "RIFF" && body.subarray(8, 12).toString() === "WEBP",
    urls.text,
  )

  const bobProtect = await api("PATCH", `/api/attachments/${uploadId}`, bob.token, { protected: true })
  check("protect by non-uploader rejected", bobProtect.status === 403, bobProtect.text)
  const protect = await api("PATCH", `/api/attachments/${uploadId}`, alice.token, { protected: true })
  await sleep(300)
  const updated = wsBob.take("text_message_updated").pop()?.data?.message
  check(
    "uploader protects, lock broadcast",
    protect.status === 200 && updated?.attachments?.[0]?.protected === true,
    protect.text,
  )

  const mine = await api("GET", "/api/me/attachments", alice.token)
  const theirs = await api("GET", "/api/me/attachments", bob.token)
  const usage = await api("GET", "/api/me/attachments/usage", alice.token)
  check(
    "storage page lists own files only",
    mine.json?.items?.some((i) => i.id === uploadId) && !theirs.json?.items?.some((i) => i.id === uploadId),
    mine.text,
  )
  check(
    "usage counts the file",
    usage.json?.count === 1 && usage.json?.protected_bytes === usage.json?.used_bytes,
    usage.text,
  )

  // Deleting the message purges its files: URLs go, the S3 object goes.
  wsAlice.send("text_message_delete", { message_id: msg.id })
  await sleep(400)
  const after = await api("POST", "/api/attachments/urls", bob.token, {
    items: [{ id: uploadId, variant: "original" }],
  })
  check("deleted message: file gone", after.json?.gone?.includes(uploadId), after.text)
  let purged = false
  for (let i = 0; i < 20 && !purged; i++) {
    purged = (await fetch(signed)).status === 404
    if (!purged) await sleep(250)
  }
  check("S3 object purged", purged)
  const freed = await api("GET", "/api/me/attachments/usage", alice.token)
  check("quota freed", freed.json?.used_bytes === 0, freed.text)
}

/** Webhooks (docs/specs/WEBHOOKS.md) against real Meilisearch. */
async function webhookChecks(memberMessageId) {
  const base = `/api/rooms/${roomId}/webhooks`
  const denied = await api("POST", base, bob.token, { name: "x" })
  check("webhook: a member can't create one", denied.status === 403, denied.text)
  const made = await api("POST", base, owner.token, { name: "CI" })
  check("webhook: created with a token", made.status === 201 && !!made.json?.token, made.text)
  const list = await api("GET", base, owner.token)
  check("webhook: the list has no secret", list.json?.length === 1 && !list.text.includes("token"), list.text)
  const url = `/api/webhooks/${made.json.id}/${made.json.token}`

  wsBob.take("text_message_new")
  wsBob.take("text_message_updated")
  wsBob.take("text_mention")
  const plain = await api("POST", url, null, { content: `build failed <@${bob.id}>` })
  await sleep(400)
  const got = wsBob.take("text_message_new").pop()?.data?.message
  check("webhook: posts", plain.status === 204 && got?.webhook?.name === "CI" && got.content.startsWith("build"), JSON.stringify(got))
  check("webhook: mentions are off", wsBob.take("text_mention").length === 0)

  const embed = await api("POST", `${url}?wait=true`, null, {
    username: "Grafana",
    embeds: [{ title: "Quokkameter high", color: 16711680, fields: [{ name: "Host", value: "db1" }] }],
  })
  check(
    "webhook: Discord embed",
    embed.status === 200 && embed.json?.author?.username === "Grafana" && embed.json?.components?.[0]?.type === "container",
    embed.text,
  )
  await sleep(1500)
  const found = await api("GET", "/api/chat/search?q=quokkameter&tz=Europe/Belgrade", bob.token)
  check("webhook: embed text is searchable", found.json?.hits?.[0]?.message?.webhook?.name === "Grafana", found.text)

  const message = `${url}/messages/${embed.json?.id}`
  const edit = await api("PATCH", message, null, { content: "resolved", embeds: [] })
  await sleep(300)
  const updated = wsBob.take("text_message_updated").pop()?.data?.message
  check("webhook: edits its message", edit.status === 200 && updated?.content === "resolved" && !updated.components?.length, JSON.stringify(updated))
  const page = await api("GET", `/api/rooms/${roomId}/messages`, bob.token)
  const stored = page.json?.messages?.find((m) => m.id === embed.json?.id)
  check("webhook: the edit is stored", stored?.content === "resolved" && !stored.components?.length, JSON.stringify(stored))
  const del = await api("DELETE", message, null)
  check("webhook: deletes its message", del.status === 204, del.text)
  const foreign = await api("PATCH", `${url}/messages/${memberMessageId}`, null, { content: "hijack" })
  check("webhook: can't touch a member's message", foreign.status === 404, foreign.text)

  const reset = await api("POST", `${base}/${made.json.id}/token`, owner.token)
  const old = await api("POST", url, null, { content: "x" })
  check("webhook: a reset kills the old URL", reset.status === 200 && old.status === 404, old.text)
  await sleep(5000) // the send limit's window
  const fresh = `/api/webhooks/${made.json.id}/${reset.json?.token}`
  const codes = []
  for (let i = 0; i < 6; i++) codes.push((await api("POST", fresh, null, { content: `n${i}` })).status)
  check("webhook: sixth message in 5 s is refused", codes.join() === "204,204,204,204,204,429", codes.join())
  const gone = await api("DELETE", `${base}/${made.json.id}`, owner.token)
  const after = await api("POST", fresh, null, { content: "x" })
  check("webhook: deleted", gone.status === 204 && after.status === 404, after.text)
}

/**
 * Search by image contents (spec §7.13) against a real Immich ML: image by
 * meaning. Runs only with CHAT_ML_URL (E2E_ML=1).
 */
async function contentSearchChecks() {
  const cfg = await api("GET", "/api/config", alice.token)
  if (process.env.E2E_ML !== "1" || !cfg.json?.attachments) {
    console.log("SKIP content search — set CHAT_ML_URL (make ml-up) and enable attachments")
    return
  }
  const fixtures = new URL("./fixtures/", import.meta.url)
  const up = await upload(alice.token, readFileSync(new URL("red-square.jpg", fixtures)), "red-square.jpg")
  wsAlice.send("text_message_send", {
    room_id: roomId,
    content: "",
    upload_ids: [up.json?.upload_id],
    nonce: "ml-square",
  })
  await sleep(400)
  const sent = wsAlice.take("text_message_new").pop()?.data?.message
  const file = sent?.attachments?.[0]?.id
  check("content search: image sent", !!sent?.id && !!file, JSON.stringify({ sent: sent?.id, file }))

  // The worker is kicked on attach; the first run may still load models.
  const hitIds = async (q) => {
    const r = await api("GET", `/api/chat/search?q=${encodeURIComponent(q)}&tz=Europe/Belgrade`, bob.token)
    return (r.json?.hits ?? []).map((h) => h.message?.id ?? h.id)
  }
  let meaning = []
  for (let i = 0; i < 120 && !meaning.includes(sent?.id); i++) {
    meaning = await hitIds("red square")
    if (!meaning.includes(sent?.id)) await sleep(1000)
  }
  check("content search: image found by meaning", meaning.includes(sent?.id), JSON.stringify(meaning))
  const none = await hitIds("a dog in the snow")
  check("content search: unrelated query finds no image", !none.includes(sent?.id), JSON.stringify(none))

  // "What search sees" (GET /api/attachments/{id}/content).
  check("content search: advertised in /api/config", cfg.json.attachments.content_search === true)
  const content = (q) =>
    api("GET", `/api/attachments/${file}/content${q ? `?q=${encodeURIComponent(q)}` : ""}`, bob.token)
  const view = await content()
  check(
    "content view: embedding",
    view.json?.status === "done" && view.json?.vector?.dims > 0 &&
      view.json?.vector?.values?.length === view.json?.vector?.dims,
    JSON.stringify({ ...view.json, vector: view.json?.vector?.dims }),
  )
  const hit = await content("red square")
  const miss = await content("a dog in the snow")
  check(
    "content view: phrase check matches like search",
    hit.json?.match?.matches === true && miss.json?.match?.matches === false &&
      hit.json.match.score > miss.json.match.score,
    JSON.stringify({ hit: hit.json?.match, miss: miss.json?.match }),
  )
  const denied = await api("POST", `/api/attachments/${file}/content/retry`, bob.token)
  check("content view: retry needs the uploader or a moderator", denied.status === 403, String(denied.status))
  const retried = await api("POST", `/api/attachments/${file}/content/retry`, alice.token)
  check("content view: uploader can retry", retried.status === 202, String(retried.status))

  // Superadmin console "Search indexing".
  const stats = await sudo("GET", "/attachments/extraction")
  check(
    "indexing status: counts the images",
    stats.status === 200 && stats.json?.enabled === true && stats.json.done + stats.json.due + stats.json.unqueued >= 1 &&
      !stats.json.paused_since && Array.isArray(stats.json.problems),
    stats.text,
  )
  // The owner here is an Administrator: that opens no superadmin route.
  for (const [who, u] of Object.entries({ bob, administrator: owner })) {
    const refused = await api("GET", "/api/superadmin/attachments/extraction", u.token)
    check(`indexing status: superadmin only (${who})`, refused.status === 401, String(refused.status))
  }
}

// Link previews (spec §7.15): made by the backend after a send.
async function linkPreviewChecks() {
  /** Waits for the text_message_updated of one message that carries embeds. */
  async function embedsOf(ws, id, ms) {
    for (let waited = 0; waited < ms; waited += 250) {
      await sleep(250)
      const hit = ws
        .take("text_message_updated")
        .map((m) => m.data.message)
        .find((m) => m.id === id && m.embeds?.length)
      if (hit) return hit
    }
    return null
  }
  async function send(content, nonce) {
    wsAlice.send("text_message_send", { room_id: roomId, content, nonce })
    await sleep(400)
    return wsAlice.take("text_message_new").find((m) => m.data.nonce === nonce)?.data?.message
  }

  // The backend itself is a private address: never fetched (SSRF guard).
  const local = await send(`see ${BASE}/api/config`, "lp1")
  check("link preview: new message has no embeds yet", Array.isArray(local?.embeds) && local.embeds.length === 0)
  check("link preview: private address not fetched", !(await embedsOf(wsBob, local.id, 2000)))

  // A public page needs internet access on this machine.
  const pub = await send("docs: https://example.com and <https://example.org>", "lp2")
  const withEmbeds = await embedsOf(wsBob, pub.id, 10000)
  if (!withEmbeds) {
    console.log("SKIP link preview of a public page — no internet access from the backend?")
    return
  }
  check(
    "link preview: public page, <url> skipped",
    withEmbeds.embeds.length === 1 && withEmbeds.embeds[0].url === "https://example.com" &&
      !!withEmbeds.embeds[0].title,
    JSON.stringify(withEmbeds.embeds),
  )
  wsBob.send("text_message_suppress_embeds", { message_id: pub.id })
  await sleep(300)
  check(
    "link preview: removal by non-author rejected",
    wsBob.take("text_error").some((m) => m.data.code === "forbidden"),
  )
  wsAlice.send("text_message_suppress_embeds", { message_id: pub.id })
  await sleep(300)
  const removed = wsBob
    .take("text_message_updated")
    .map((m) => m.data.message)
    .find((m) => m.id === pub.id)
  check(
    "link preview: author removes previews",
    removed?.embeds_suppressed === true && removed.embeds.length === 0,
    JSON.stringify(removed),
  )
}

// Outbound proxy (admin Network tab). E2E_PROXY_URL (e.g.
// http://127.0.0.1:1081) also checks a YouTube preview through it.
async function outboundProxyChecks() {
  const denied = await api("PUT", "/api/superadmin/outbound-proxy", alice.token, {
    proxy_url: "http://127.0.0.1:1081",
  })
  check("proxy: users rejected", denied.status === 401, String(denied.status))
  const bad = await sudo("PUT", "/outbound-proxy", { proxy_url: "ftp://x:21" })
  check("proxy: invalid URL rejected", bad.status === 400, bad.text)
  const masked = await sudo("PUT", "/outbound-proxy", {
    proxy_url: "socks5://u:secret@127.0.0.1:1",
  })
  check("proxy: password masked", masked.json?.proxy_url === "socks5://u:xxxxx@127.0.0.1:1", masked.text)

  const proxyUrl = process.env.E2E_PROXY_URL
  if (!proxyUrl) {
    await sudo("PUT", "/outbound-proxy", { proxy_url: "" })
    console.log("SKIP preview through a proxy — set E2E_PROXY_URL")
    return
  }
  const tested = await sudo("POST", "/outbound-proxy/test", {
    proxy_url: proxyUrl,
    url: "https://www.youtube.com/",
  })
  check("proxy: test connection", tested.json?.ok === true, tested.text)
  await sudo("PUT", "/outbound-proxy", { proxy_url: proxyUrl })

  wsAlice.send("text_message_send", {
    room_id: roomId,
    content: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    nonce: "px1",
  })
  await sleep(400)
  const msg = wsAlice.take("text_message_new").find((m) => m.data.nonce === "px1")?.data?.message
  let embed = null
  for (let i = 0; i < 60 && !embed; i++) {
    await sleep(250)
    embed = wsBob
      .take("text_message_updated")
      .map((m) => m.data.message)
      .find((m) => m.id === msg?.id && m.embeds?.length)?.embeds[0]
  }
  check(
    "proxy: YouTube preview has title and thumbnail",
    embed?.kind === "video" && !!embed.title && !!embed.image_id,
    JSON.stringify(embed),
  )
  await sudo("PUT", "/outbound-proxy", { proxy_url: "" })
}

// Polls (docs/specs/CHAT_SYSTEM.md §7.18): per-viewer results, voters,
// early close with a system announcement, history after a reload.
async function pollChecks() {
  wsAlice.send("text_message_send", {
    room_id: roomId,
    content: "",
    nonce: "poll1",
    poll: { question: "Lunch?", options: ["Pizza", "Sushi"], allow_change: true },
  })
  await sleep(400)
  const poll = wsAlice.take("text_message_new")[0]?.data?.message
  check("poll created", poll?.poll?.options?.length === 2 && poll.poll.results_visible === false)
  wsBob.take("text_message_new")
  wsOwner.take("text_message_new")

  wsBob.send("text_poll_vote", { message_id: poll.id, option_ids: ["o2"] })
  await sleep(300)
  const bobView = wsBob.take("text_message_updated").pop()?.data?.message?.poll
  const aliceView = wsAlice.take("text_message_updated").pop()?.data?.message?.poll
  check(
    "voter sees results and voters",
    bobView?.results_visible && bobView.options[1].count === 1 && bobView.options[1].user_ids?.[0] === bob.id,
    JSON.stringify(bobView),
  )
  check(
    "non-voter sees only the count",
    aliceView?.results_visible === false && aliceView.voter_count === 1 && aliceView.options[1].count === undefined,
    JSON.stringify(aliceView),
  )
  wsBob.send("text_poll_vote", { message_id: poll.id, option_ids: ["o1", "o2"] })
  await sleep(300)
  check(
    "two answers in a single-choice poll rejected",
    wsBob.take("text_error").some((m) => m.data.code === "invalid"),
  )

  // History keeps the per-viewer view after a reload.
  await sleep(800)
  const hist = await api("GET", `/api/rooms/${roomId}/messages?limit=10`, bob.token)
  const stored = hist.json?.messages?.find((m) => m.id === poll.id)?.poll
  check("history: my_votes survives reload", stored?.my_votes?.[0] === "o2", hist.text)

  wsBob.send("text_poll_close", { message_id: poll.id })
  await sleep(300)
  check(
    "close by non-author rejected",
    wsBob.take("text_error").some((m) => m.data.code === "forbidden"),
  )
  wsAlice.send("text_poll_close", { message_id: poll.id })
  await sleep(500)
  const closed = wsOwner.take("text_message_updated").pop()?.data?.message?.poll
  check("closed poll shows results to all", closed?.closed && closed.results_visible, JSON.stringify(closed))
  const announced = wsOwner.take("text_message_new").pop()?.data?.message
  check(
    "close announced by the system",
    announced?.sender_id === "system" &&
      announced.command?.name === "poll_closed" &&
      announced.command.options?.[0] === "Sushi",
    JSON.stringify(announced),
  )
  wsAlice.take("text_message_new")
  wsBob.take("text_message_new")
}

async function reminderChecks() {
  wsAlice.send("text_message_send", {
    room_id: roomId,
    content: "/remindme 2h renew the cert",
    nonce: "remind1",
    tz: "Europe/Berlin",
  })
  await sleep(400)
  const set = wsAlice.take("text_message_new")[0]?.data?.message
  check("/remindme created", set?.command?.name === "remindme" && set.command.due_at_ts > Date.now())
  wsBob.take("text_message_new")
  wsOwner.take("text_message_new")

  const due = Date.now() + 5 * 3600_000
  wsBob.send("text_reminder_update", { message_id: set.id, cancel: true })
  await sleep(300)
  check(
    "reminder change by non-owner rejected",
    wsBob.take("text_error").some((m) => m.data.code === "forbidden"),
  )
  wsAlice.send("text_reminder_update", { message_id: set.id, due_at_ts: Date.now() - 60_000 })
  await sleep(300)
  check(
    "reminder moved into the past rejected",
    wsAlice.take("text_error").some((m) => m.data.code === "invalid"),
  )
  wsAlice.send("text_reminder_update", { message_id: set.id, due_at_ts: due, tz: "Asia/Tokyo" })
  await sleep(400)
  const moved = wsBob.take("text_message_updated").pop()?.data?.message?.command
  check(
    "reminder rescheduled for everyone",
    moved?.due_at_ts === due && moved.tz === "Asia/Tokyo" && !moved.cancelled,
    JSON.stringify(moved),
  )
  wsAlice.send("text_reminder_update", { message_id: set.id, cancel: true })
  await sleep(400)
  const cancelled = wsOwner.take("text_message_updated").pop()?.data?.message?.command
  check("reminder cancelled", cancelled?.cancelled === true, JSON.stringify(cancelled))
  wsAlice.send("text_reminder_update", { message_id: set.id, due_at_ts: due + 60_000 })
  await sleep(300)
  check(
    "cancelled reminder can't be moved",
    wsAlice.take("text_error").some((m) => m.data.code === "invalid"),
  )
  await sleep(800)
  const hist = await api("GET", `/api/rooms/${roomId}/messages?limit=10`, bob.token)
  const stored = hist.json?.messages?.find((m) => m.id === set.id)?.command
  check("history keeps the cancelled reminder", stored?.cancelled === true && stored.due_at_ts === due, hist.text)
  for (const ws of sockets) ws.take("text_message_updated")

  // /reminders answers privately and stores nothing.
  wsAlice.send("text_message_send", { room_id: roomId, content: "/remindme 3h list me", nonce: "remind2" })
  await sleep(400)
  const listed = wsAlice.take("text_message_new")[0]?.data?.message
  for (const ws of [wsBob, wsOwner]) ws.take("text_message_new")
  wsAlice.send("text_message_send", { room_id: roomId, content: "/reminders", nonce: "list1" })
  await sleep(400)
  const eph = wsAlice.take("text_ephemeral")[0]?.data
  check(
    "/reminders answered privately",
    eph?.nonce === "list1" &&
      eph.ephemeral?.kind === "reminders" &&
      eph.ephemeral.reminders?.length === 1 &&
      eph.ephemeral.reminders[0].message_id === listed?.id,
    JSON.stringify(eph),
  )
  check(
    "/reminders not seen by others nor posted",
    wsBob.take("text_ephemeral").length === 0 &&
      wsBob.take("text_message_new").length === 0 &&
      wsAlice.take("text_message_new").length === 0,
  )
  wsAlice.send("text_message_send", { room_id: roomId, content: "/reminders all", nonce: "list2" })
  await sleep(300)
  check(
    "/reminders with arguments rejected",
    wsAlice.take("text_error").some((m) => m.data.code === "invalid" && m.data.nonce === "list2"),
  )
}

/** Direct messages (spec §7.21): only the two members, never the owner. */
async function dmChecks() {
  const open = await api("POST", "/api/dms", alice.token, { user_id: bob.id })
  const dmId = open.json?.room_id
  check("DM opened", open.status === 200 && !!dmId && open.json.created === true, open.text)
  await sleep(300)
  check(
    "dm_created to both members only",
    wsAlice.take("dm_created").length === 1 &&
      wsBob.take("dm_created").length === 1 &&
      wsOwner.take("dm_created").length === 0,
  )
  const again = await api("POST", "/api/dms", bob.token, { user_id: alice.id })
  check("one DM per pair", again.json?.room_id === dmId && again.json.created === false, again.text)

  wsAlice.send("text_message_send", { room_id: dmId, content: "dm secret marmalade", nonce: "dm1" })
  await sleep(400)
  check("DM message reaches the other member", wsBob.take("text_message_new").length === 1)
  check("DM pings the other member", wsBob.take("text_mention").length === 1)
  check("owner socket gets no DM event", wsOwner.take("text_message_new").length === 0)
  wsAlice.take("text_message_new")

  wsOwner.send("text_message_send", { room_id: dmId, content: "owner was here", nonce: "dm2" })
  await sleep(300)
  check(
    "owner can't post into a DM",
    wsOwner.take("text_error").some((m) => m.data.code === "not_found") &&
      wsBob.take("text_message_new").length === 0,
  )

  await sleep(800)
  const ownerHist = await api("GET", `/api/rooms/${dmId}/messages?limit=10`, owner.token)
  check("owner can't read DM history", ownerHist.status === 404, `${ownerHist.status}`)
  const ownerSearch = await api("GET", "/api/chat/search?q=marmalade", owner.token)
  check("owner search never finds a DM", ownerSearch.json?.hits?.length === 0, ownerSearch.text)
  const bobSearch = await api("GET", `/api/chat/search?q=${encodeURIComponent("marmalade in:alice")}`, bob.token)
  check("member finds it with in:<name>", bobSearch.json?.hits?.length === 1, bobSearch.text)
  const ownerUnread = await api("GET", "/api/chat/unread", owner.token)
  check("DM absent from owner's unread", !ownerUnread.json?.channels?.some((c) => c.room_id === dmId))
  const rooms = await api("GET", "/api/rooms", alice.token)
  check("DM never in the channel list", !rooms.json?.some((r) => r.id === dmId), rooms.text)
  const ownerDel = await api("DELETE", `/api/rooms/${dmId}`, owner.token)
  check("owner can't delete a DM", ownerDel.status === 404, `${ownerDel.status}`)
  const list = await api("GET", "/api/dms", bob.token)
  check(
    "DM list with newest message",
    list.json?.dms?.[0]?.last_message?.content === "dm secret marmalade",
    list.text,
  )

  const block = await api("PUT", `/api/users/${encodeURIComponent(alice.id)}/block`, bob.token)
  check("block", block.status === 200 && block.json?.blocked?.includes(alice.id), block.text)
  await sleep(200)
  wsAlice.send("text_message_send", { room_id: dmId, content: "are you there", nonce: "dm3" })
  await sleep(300)
  check(
    "blocked: sending refused",
    wsAlice.take("text_error").some((m) => m.data.code === "forbidden") &&
      wsBob.take("text_message_new").length === 0,
  )
  const readBlocked = await api("GET", `/api/rooms/${dmId}/messages?limit=10`, alice.token)
  check("blocked: still readable", readBlocked.status === 200, readBlocked.text)
  await api("DELETE", `/api/users/${encodeURIComponent(alice.id)}/block`, bob.token)
  for (const s of [wsAlice, wsBob, wsOwner]) {
    s.take("text_mention")
    s.take("permissions_updated")
  }
}

const owner = await user("owner")
const alice = await user("alice")
const bob = await user("bob")

const room = await api("POST", "/api/rooms", owner.token, {
  name: "e2e-chat",
  type: "text",
  max_users: 10,
})
check("create text channel", room.status === 200 || room.status === 201, room.text)
const roomId = room.json.id

const sockets = [socket(owner.token), socket(alice.token), socket(bob.token)]
const [wsOwner, wsAlice, wsBob] = sockets
await Promise.all(sockets.map((s) => s.ready))
await sleep(300)

try {
  // Real user ids are padded base64 ("…Wg=="): mentions must survive that.
  wsAlice.send("text_message_send", {
    room_id: roomId,
    content: `hey <@${bob.id}> check the invoice`,
    nonce: "n1",
  })
  await sleep(400)
  const created = wsAlice.take("text_message_new")[0]?.data?.message
  check("send + nonce echo", !!created)
  check("mention stored", created?.mention_user_ids?.includes(bob.id), JSON.stringify(created))
  check("mentioned user pinged", wsBob.take("text_mention").length === 1)
  check("sender not pinged", wsAlice.take("text_mention").length === 0)

  wsAlice.send("text_typing", { room_id: roomId })
  await sleep(200)
  check("typing reaches others", wsBob.take("text_typing").length === 1)

  wsBob.send("text_reaction_toggle", { message_id: created.id, emoji: "👍" })
  await sleep(300)
  const reacted = wsAlice.take("text_message_updated").pop()?.data?.message
  check("reaction broadcast", reacted?.reactions?.[0]?.user_ids?.includes(bob.id))

  wsBob.send("text_pin", { message_id: created.id, pinned: true })
  await sleep(300)
  check(
    "pin denied without ManageMessages",
    wsBob.take("text_error").some((m) => m.data.code === "forbidden"),
  )
  wsOwner.send("text_pin", { message_id: created.id, pinned: true })
  await sleep(300)
  const pinned = wsAlice.take("text_message_updated").pop()?.data?.message
  check("owner pins", pinned?.pinned === true && pinned?.pinned_by === owner.id)

  // Let Meilisearch apply the writes before index-backed reads.
  await sleep(800)
  const unread = await api("GET", "/api/chat/unread", bob.token)
  const ch = unread.json?.channels?.find((c) => c.room_id === roomId)
  check("unread mention_count", ch?.mention_count === 1 && ch?.notify_mode === "all", unread.text)

  const pins = await api("GET", `/api/rooms/${roomId}/pins`, bob.token)
  check("pins endpoint", pins.json?.messages?.length === 1, pins.text)

  const search = (q, extra = "") =>
    api("GET", `/api/chat/search?q=${encodeURIComponent(q)}&tz=Europe/Belgrade${extra}`, bob.token)
  const s1 = await search("invoise from:alice in:e2e-chat")
  check(
    "search: typo + from + in, highlighted",
    s1.json?.hits?.length === 1 && s1.json.hits[0].snippet.includes("\u0001"),
    s1.text,
  )
  const s2 = await search("from:nobody hey")
  check("search: unknown author hint", s2.json?.hits?.length === 0 && s2.json?.hints?.length === 1)
  const s3 = await search("pinned:true during:today", "&sort=newest")
  check("search: filters only", s3.json?.hits?.length === 1, s3.text)

  const mute = await api("PUT", `/api/rooms/${roomId}/notify`, bob.token, {
    mode: "muted",
    mute_duration: "1h",
  })
  await sleep(200)
  check("mute set", mute.status === 200 && mute.json?.muted_until > Date.now(), mute.text)
  check("notify settings pushed", wsBob.take("text_notify_settings").length === 1)
  wsAlice.send("text_message_send", { room_id: roomId, content: `<@${bob.id}> again`, nonce: "n2" })
  await sleep(400)
  check("muted: no ping", wsBob.take("text_mention").length === 0)
  const bad = await api("PUT", `/api/rooms/${roomId}/notify`, bob.token, {
    mode: "muted",
    mute_duration: "2h",
  })
  check("bad mute duration rejected", bad.status === 400)
  await api("PUT", `/api/rooms/${roomId}/notify`, bob.token, { mode: "all" })

  wsAlice.send("text_message_send", { room_id: roomId, content: "<@&everyone> hi", nonce: "n3" })
  await sleep(400)
  const sys = wsAlice.take("text_message_new").pop()?.data?.message
  check(
    "@everyone dropped, nobody pinged",
    sys?.mention_role_ids?.length === 0 && wsBob.take("text_mention").length === 0,
  )

  wsAlice.send("text_message_edit", { message_id: created.id, content: "edited by alice" })
  wsBob.send("text_message_edit", { message_id: created.id, content: "hijack" })
  await sleep(300)
  check(
    "edit by non-author rejected",
    wsBob.take("text_error").some((m) => m.data.code === "forbidden"),
  )
  wsBob.send("text_message_delete", { message_id: created.id })
  await sleep(300)
  check(
    "delete by non-author rejected",
    wsBob.take("text_error").some((m) => m.data.code === "forbidden"),
  )

  await pollChecks()
  await dmChecks()
  await reminderChecks()
  await linkPreviewChecks()
  await outboundProxyChecks()
  await attachmentChecks()
  await contentSearchChecks()
  await webhookChecks(created.id)
} finally {
  for (const s of sockets) s.ws.close()
  await api("DELETE", `/api/rooms/${roomId}`, owner.token)
}

const failed = results.filter((ok) => !ok).length
console.log(`\n${results.length - failed}/${results.length} passed`)
process.exit(failed ? 1 : 0)
