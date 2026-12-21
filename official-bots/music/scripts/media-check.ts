// Live media check of the music bot (`make music-check`, scripts/music-check.sh):
// a real NodeLink and the dev LiveKit, the bot's own LiveKitVoice, Player and
// NodeLink client, and a listener that measures the audio it receives. It
// covers what the unit tests can't: rtc-node, pacing, pause, skip, leave.
// The Orbital side is faked (tokens are minted here), so no backend is needed.
// Calls the real YouTube through NodeLink: a manual check, never a unit test.
import { createHmac } from "node:crypto"
import { AudioStream, Room, RoomEvent, TrackKind, dispose, type RemoteTrack } from "@livekit/rtc-node"
import { NodeLink } from "../src/nodelink.ts"
import { Player } from "../src/player.ts"
import { LiveKitVoice } from "../src/voice.ts"
import type { OrbitalBot } from "../src/orbital.ts"

const env = (name: string, fallback?: string) => {
  const v = process.env[name] ?? fallback
  if (v === undefined) throw new Error(`${name} is not set`)
  return v
}
const LIVEKIT_URL = env("LIVEKIT_URL", "ws://127.0.0.1:7880")
const KEY = env("LIVEKIT_API_KEY", "dev_key")
const SECRET = env("LIVEKIT_API_SECRET", "this_is_a_development_secret_key_32chars")
const NODELINK_URL = env("NODELINK_URL")
const NODELINK_PASSWORD = env("NODELINK_PASSWORD")
const QUERY = env("MUSIC_CHECK_QUERY", "lofi hip hop beat")
const ROOM = `20261221120000Check${Math.floor(Math.random() * 10)}`

const t0 = Date.now()
const log = (s: string) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1).padStart(5)} s] ${s}`)
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** A LiveKit access token (HS256), as the backend mints them. */
function token(identity: string, grant: Record<string, unknown>) {
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url")
  const now = Math.floor(Date.now() / 1000)
  const body = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ iss: KEY, sub: identity, nbf: now - 10, exp: now + 600, video: { room: ROOM, roomJoin: true, ...grant } })}`
  return `${body}.${createHmac("sha256", SECRET).update(body).digest("base64url")}`
}

// ---- listener: seconds of audio received, and seconds with sound in them ----
/** A frame quieter than this (RMS of 16-bit samples) counts as silence. */
const SILENCE_RMS = 30
let samples = 0
let soundSamples = 0
const listener = new Room()
listener.on(RoomEvent.TrackSubscribed, async (track: RemoteTrack) => {
  if (track.kind !== TrackKind.KIND_AUDIO) return
  for await (const frame of new AudioStream(track, { sampleRate: 48_000, numChannels: 2 })) {
    samples += frame.samplesPerChannel
    let sumSq = 0
    for (const v of frame.data) sumSq += v * v
    if (Math.sqrt(sumSq / Math.max(1, frame.data.length)) > SILENCE_RMS) soundSamples += frame.samplesPerChannel
  }
})
function measure(label: string) {
  const r = { secs: samples / 48_000, sound: soundSamples / 48_000 }
  log(`${label}: ${r.secs.toFixed(1)} s of audio, ${r.sound.toFixed(1)} s with sound`)
  samples = soundSamples = 0
  return r
}

// ---- the bot, wired as in src/main.ts, with a fake Orbital API ---------------
const fakeBot = {
  log: (s: string) => log(`bot: ${s}`),
  joinVoice: async (roomId: string) => ({
    room_id: roomId,
    url: LIVEKIT_URL,
    // What the backend gives a bot with connect + speak and no listen_voice.
    token: token("qkUrdzLDoqslx8EEy2cM7Q==", { canPublish: true, canSubscribe: false, canPublishData: false, canPublishSources: ["microphone"] }),
    permissions: 0,
  }),
  leaveVoice: async () => null,
} as unknown as OrbitalBot

let failures = 0
let started = ""
const nodelink = new NodeLink(NODELINK_URL, NODELINK_PASSWORD)
const player = new Player(
  nodelink,
  {
    onStart: (item) => (started = item.track.info.title),
    onFailed: (_item, err) => {
      failures++
      log(`song failed: ${err instanceof Error ? err.message : String(err)}`)
    },
  },
  { log: (s) => log(`player: ${s}`) },
)
const voice = new LiveKitVoice(fakeBot, { onOutput: (out) => player.setOutput(out), onLost: () => log("voice lost") })

const checks: Array<[string, boolean]> = []
const check = (name: string, ok: boolean) => {
  checks.push([name, ok])
  log(`${ok ? "ok  " : "FAIL"} ${name}`)
}

try {
  await listener.connect(LIVEKIT_URL, token("music-check-listener", { canSubscribe: true, canPublish: false }), { autoSubscribe: true, dynacast: false })
  const found = await nodelink.load(`ytsearch:${QUERY}`)
  if (found.kind !== "tracks") throw new Error(`NodeLink search: ${JSON.stringify(found)}`)
  const tracks = found.tracks.filter((t) => !t.info.isStream && t.info.length > 60_000).slice(0, 2)
  if (tracks.length < 2) throw new Error("the search found fewer than two songs over a minute; try MUSIC_CHECK_QUERY")
  log(`songs: ${tracks.map((t) => t.info.title).join(" | ")}`)

  await voice.join(ROOM)
  player.enqueue(tracks.map((track) => ({ track, requestedBy: "music-check" })))
  measure("start")

  await sleep(10_000)
  const play = measure("10 s playing")
  check("plays at real-time pace (8.5–11 s per 10 s)", play.secs > 8.5 && play.secs < 11)
  check("the audio isn't silent (> 4 s with sound; songs may open quietly)", play.sound > 4)

  player.pause()
  await sleep(4_000)
  const paused = measure("4 s paused")
  check("pause goes quiet (< 1 s with sound)", paused.sound < 1)

  player.resume()
  await sleep(5_000)
  const resumed = measure("5 s after resume")
  check("resume plays again", resumed.secs > 4 && resumed.sound > 3.5)

  const before = started
  player.skip()
  await sleep(4_000)
  const skipped = measure("4 s after skip")
  check("skip moves to the next song", started !== before && skipped.sound > 2)

  await voice.leave()
  await sleep(1_500)
  const left = measure("1.5 s after leaving, a song still queued")
  check("leaving stops the audio", left.secs < 0.6)
  player.stop()
  await sleep(300)
  check("stop after leaving ends cleanly", !player.isActive && failures === 0)
} catch (err) {
  check(`no error (${err instanceof Error ? err.message : String(err)})`, false)
} finally {
  player.stop()
  await voice.leave().catch(() => {})
  await listener.disconnect().catch(() => {})
  await dispose().catch(() => {})
}

const failed = checks.filter(([, ok]) => !ok).length
log(failed ? `RESULT: FAIL (${failed} of ${checks.length})` : `RESULT: PASS (${checks.length} checks)`)
process.exit(failed ? 1 : 0)
