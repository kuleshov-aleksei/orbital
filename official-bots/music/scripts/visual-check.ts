// Live check of the music visualizer (`make visual-check`, scripts/music-check.sh
// visual): can the bot render and publish a stable 60 fps screen share within
// its container limits? Two processes, so the listener's decoder doesn't skew
// the bot's CPU numbers:
//   --role bot     the bot's LiveKitVoice + Player + NodeLink with the
//                  visualizer on (run with the production limits: 1 CPU, 512 MB)
//   --role listen  a viewer: subscribes to the screen share, checks nothing
//                  comes before it says "watching" (the bot renders only for
//                  viewers), then sends the frontend's screen_viewer "join",
//                  measures the time to the first frame, the frame rate and
//                  spacing, saves a few frames as PNG, sends "leave" and checks
//                  the frames stop
// Both join VISUAL_CHECK_ROOM. Calls the real YouTube through NodeLink: a
// manual check, never a unit test.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { Room, RoomEvent, TrackKind, VideoBufferType, VideoStream, dispose, type RemoteTrack } from "@livekit/rtc-node"
import { ImageData, createCanvas } from "@napi-rs/canvas"
import { cachedLoader } from "../src/lyrics.ts"
import { NodeLink } from "../src/nodelink.ts"
import type { OrbitalBot } from "../src/orbital.ts"
import { Player } from "../src/player.ts"
import { isFfmpegEncoder, type EncoderName } from "../src/visual/encoder.ts"
import type { RenderStats } from "../src/visual/worker.ts"
import { LiveKitVoice } from "../src/voice.ts"
import { LIVEKIT_URL, livekitToken } from "./livekit-token.ts"

const role = process.argv[process.argv.indexOf("--role") + 1]
const ROOM = process.env.VISUAL_CHECK_ROOM ?? "20261221120000Visual"
const [W, H] = (process.env.VISUALIZER_SIZE ?? "1920x1080").split("x").map(Number) as [number, number]
const ENCODER = (process.env.VISUALIZER_ENCODER || "libx264") as EncoderName
/** CPUs the bot container may use (the shell passes VISUAL_CHECK_CPUS). */
const CPUS = Number(process.env.VISUAL_CHECK_CPUS ?? 2)
const FPS = Number(process.env.VISUALIZER_FPS ?? 30)
/** Seconds measured (after a warm-up). */
const MEASURE_S = Number(process.env.VISUAL_CHECK_SECONDS ?? 25)
const WARMUP_S = 5
/** The bot's identity in the check room, and how long it keeps rendering after the last viewer leaves. */
const BOT_ID = "qkUrdzLDoqslx8EEy2cM7Q=="
const IDLE_MS = 5000
/** How long the listener stays subscribed but not watching, s. */
const PAUSED_S = 4

const t0 = Date.now()
const log = (s: string) => console.log(`[${role} ${((Date.now() - t0) / 1000).toFixed(1).padStart(5)} s] ${s}`)
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const quantile = (a: number[], p: number) => {
  if (!a.length) return NaN
  const s = [...a].sort((x, y) => x - y)
  return s[Math.min(s.length - 1, Math.floor(p * s.length))]!
}
/** The video RTP stats of a room, flattened (encoder on the bot, decoder on the listener). */
async function videoRtp(room: Room | null | undefined): Promise<Record<string, unknown>[]> {
  if (!room) return []
  const res = await room.getRtcStats()
  const out: Record<string, unknown>[] = []
  for (const s of [...res.publisherStats, ...res.subscriberStats]) {
    const c = s.stats
    if ((c.case === "outboundRtp" || c.case === "inboundRtp") && c.value.stream?.kind === "video") {
      const flat: Record<string, unknown> = { type: c.case }
      for (const part of Object.values(c.value)) {
        if (part && typeof part === "object") Object.assign(flat, part)
      }
      out.push(flat)
    }
    if (c.case === "codec" && c.value.codec?.mimeType?.startsWith("video/")) {
      out.push({ type: "codec", mimeType: c.value.codec.mimeType, sdpFmtpLine: c.value.codec.sdpFmtpLine })
    }
    if (c.case === "candidatePair" && c.value.candidatePair?.nominated) {
      out.push({ type: "candidatePair", availableOutgoingBitrate: c.value.candidatePair.availableOutgoingBitrate, availableIncomingBitrate: c.value.candidatePair.availableIncomingBitrate })
    }
  }
  return out
}
const pickStats = (o: Record<string, unknown>, keys: string[]) =>
  JSON.stringify(Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, typeof o[k] === "bigint" ? Number(o[k]) : o[k]])))

/**
 * CPU time used by this container so far, µs: the cgroup's total, so ffmpeg
 * (a child process) counts too. Outside a container, this process only.
 */
function containerCpuUs(): number {
  try {
    const m = /usage_usec (\d+)/.exec(readFileSync("/sys/fs/cgroup/cpu.stat", "utf8"))
    if (m) return Number(m[1])
  } catch {
    // no cgroup v2 here
  }
  const u = process.cpuUsage()
  return u.user + u.system
}

const checks: Array<[string, boolean]> = []
const check = (name: string, ok: boolean) => {
  checks.push([name, ok])
  log(`${ok ? "ok  " : "FAIL"} ${name}`)
}
const finish = async () => {
  await dispose().catch(() => {})
  const failed = checks.filter(([, ok]) => !ok).length
  log(failed ? `RESULT: FAIL (${failed} of ${checks.length})` : `RESULT: PASS (${checks.length} checks)`)
  process.exit(failed ? 1 : 0)
}

if (role === "bot") await bot()
else if (role === "listen") await listen()
else throw new Error("usage: visual-check.ts --role bot|listen")

async function bot() {
  const stats: RenderStats[] = []
  let measuring = false
  const fakeBot = {
    log: (s: string) => log(`bot: ${s}`),
    joinVoice: async (roomId: string) => ({
      room_id: roomId,
      url: LIVEKIT_URL,
      // A bot with connect + speak + screenshare and no listen_voice.
      token: livekitToken(ROOM, BOT_ID, {
        canPublish: true,
        canSubscribe: false,
        canPublishData: false,
        canPublishSources: ["microphone", "screen_share", "screen_share_audio"],
      }),
      permissions: 0,
    }),
    leaveVoice: async () => null,
  } as unknown as OrbitalBot

  let failures = 0
  let firstUnitMs: number | undefined
  const nodelink = new NodeLink(process.env.NODELINK_URL!, process.env.NODELINK_PASSWORD!)
  let voice: LiveKitVoice | null = null
  const player = new Player(
    nodelink,
    {
      onStart: (item) => {
        voice?.nextSong({ track: item.track, positionMs: () => player.nowPlaying?.positionMs ?? 0 })
        log(`playing: ${item.track.info.title}`)
      },
      onFailed: (_i, err) => {
        failures++
        log(`song failed: ${err instanceof Error ? err.message : String(err)}`)
      },
    },
    { log: (s) => log(`player: ${s}`) },
  )
  voice = new LiveKitVoice(fakeBot, { onOutput: (out) => player.setOutput(out), onLost: () => log("voice lost") }, {
    width: W,
    height: H,
    fps: FPS,
    maxBitrate: Number(process.env.VISUALIZER_BITRATE ?? 8_000_000),
    encoder: ENCODER,
    ffmpeg: process.env.FFMPEG_PATH ?? "ffmpeg",
    gopSeconds: Number(process.env.VISUALIZER_GOP_S ?? 1),
    idleMs: IDLE_MS,
    loadLyrics: cachedLoader((track, signal) => nodelink.lyrics(track, signal)),
    onStats: (s) => {
      log(
        `render (${s.encoder}): ${s.fps} fps, draw p50 ${s.drawP50} p95 ${s.drawP95} ms, readback p95 ${s.readP95} ms, total p95 ${s.totalP95} max ${s.totalMax} ms, ` +
          `encode p95 ${s.encodeP95} ms, frame p95 ${s.unitKiBP95} KiB, keyframes ${s.keyframes}, sent ${s.accepted} refused ${s.refused} keyframe requests ${s.keyframeRequests}, late ${s.late}, starved ${s.starved}, encoder busy ${s.encoderBusy}` +
          (s.firstUnitMs !== undefined ? `, first frame ${s.firstUnitMs} ms after resume` : ""),
      )
      if (s.firstUnitMs !== undefined) firstUnitMs = s.firstUnitMs
      if (measuring) stats.push(s)
    },
  })

  try {
    const found = await nodelink.load(`ytsearch:${process.env.MUSIC_CHECK_QUERY ?? "synthwave mix"}`)
    if (found.kind !== "tracks") throw new Error(`NodeLink search: ${JSON.stringify(found)}`)
    const tracks = found.tracks.filter((t) => !t.info.isStream && t.info.length > 120_000).slice(0, 2)
    if (tracks.length < 2) throw new Error("the search found fewer than two songs over two minutes")
    await voice.join(ROOM)
    player.enqueue(tracks.map((track) => ({ track, requestedBy: "visual-check" })))
    const viz = () => (voice as unknown as { visualizer: { rendering: boolean } | null }).visualizer
    // Published, nobody watching yet: audio only, the visualizer must stay paused.
    for (let i = 0; i < 120 && !viz(); i++) await sleep(250)
    if (!viz()) throw new Error("the visualizer wasn't published within 30 s")
    const idleCpu0 = containerCpuUs()
    const idleWall0 = performance.now()
    let watchedAfter = 0
    for (let i = 0; i < 240 && !viz()?.rendering; i++) await sleep(250)
    watchedAfter = (performance.now() - idleWall0) / 1000
    const idleCpu = ((containerCpuUs() - idleCpu0) / 1000 / (performance.now() - idleWall0)) * 100
    if (!viz()?.rendering) throw new Error("no viewer's join reached the bot within 60 s (does a bot without subscribe get data packets?)")
    log(`bot: paused for ${watchedAfter.toFixed(1)} s until the listener watched; CPU ${idleCpu.toFixed(1)} % of one core while paused (audio only)`)
    check(`stays paused until someone watches (${watchedAfter.toFixed(1)} s)`, watchedAfter >= PAUSED_S - 1)
    check(`CPU while paused < 25 % of one core (${idleCpu.toFixed(1)} %)`, idleCpu < 25)
    await sleep(WARMUP_S * 1000)
    measuring = true
    const cpu0 = containerCpuUs()
    const wall0 = performance.now()
    let rssMax = 0
    for (let s = 0; s < MEASURE_S; s++) {
      await sleep(1000)
      rssMax = Math.max(rssMax, process.memoryUsage().rss)
      if (s === Math.floor(MEASURE_S / 2)) player.skip() // a new song: a new look
    }
    for (const st of await videoRtp((voice as unknown as { room: Room | null }).room)) {
      log(`bot rtp: ${pickStats(st, ["type", "framesEncoded", "framesSent", "framesPerSecond", "targetBitrate", "qualityLimitationReason", "qualityLimitationDurations", "frameWidth", "availableOutgoingBitrate", "retransmittedPacketsSent", "nackCount", "pliCount"])}`)
    }
    const cpuPct = ((containerCpuUs() - cpu0) / 1000 / (performance.now() - wall0)) * 100
    measuring = false
    const frames = stats.reduce((a, s) => a + s.frames, 0)
    const lost = stats.reduce((a, s) => a + s.late + s.starved + s.encoderBusy, 0)
    const fps = stats.length ? stats.reduce((a, s) => a + s.fps, 0) / stats.length : 0
    const p95 = Math.max(0, ...stats.map((s) => s.totalP95))
    const budget = Math.round((1000 / FPS) * 0.7 * 10) / 10
    const used = stats.at(-1)?.encoder
    log(`bot: ${used} at ${W}x${H}, ${fps.toFixed(1)} fps sent, ${lost} frames skipped of ${frames + lost}, worst 5 s render p95 ${p95} ms, worst encode p95 ${Math.max(0, ...stats.map((s) => s.encodeP95))} ms, CPU ${cpuPct.toFixed(0)} % of one core (container, ffmpeg included), RSS max ${(rssMax / 2 ** 20).toFixed(0)} MiB`)
    check(`encodes with ${ENCODER}, not a fallback (${used})`, used === ENCODER)
    check(`sends at the target rate (${fps.toFixed(1)} ≥ ${(FPS * 0.95).toFixed(1)} fps)`, fps >= FPS * 0.95)
    check(`frame render + readback p95 ≤ ${budget} ms, 70 % of a frame (worst ${p95} ms)`, stats.length > 0 && p95 <= budget)
    check(`skipped frames < 1 % (${lost} of ${frames + lost})`, lost < (frames + lost) * 0.01)
    check(`CPU < 90 % of ${CPUS} cores (${cpuPct.toFixed(0)} % of one)`, cpuPct < 90 * CPUS)
    check(`memory < 400 MiB (${(rssMax / 2 ** 20).toFixed(0)} MiB)`, rssMax < 400 * 2 ** 20)
    check("no song failed", failures === 0)
    check(`first frame within 500 ms of a resume (${firstUnitMs ?? "none"} ms)`, firstUnitMs !== undefined && firstUnitMs <= 500)
    // The listener sends "leave" when its window ends; the bot pauses IDLE_MS later.
    const leaveWait0 = performance.now()
    for (let i = 0; i < 120 && viz()?.rendering; i++) await sleep(250)
    const pausedAfter = (performance.now() - leaveWait0) / 1000
    check(`pauses after the viewer leaves (${pausedAfter.toFixed(1)} s after the bot's window)`, !viz()?.rendering)
  } catch (err) {
    check(`no error (${err instanceof Error ? err.message : String(err)})`, false)
  } finally {
    player.stop()
    await voice.leave().catch(() => {})
  }
  await finish()
}

async function listen() {
  const out = process.env.VISUAL_CHECK_OUT ?? "."
  mkdirSync(out, { recursive: true })
  const room = new Room()
  const arrivals: number[] = []
  const sizes = new Map<string, number>()
  const perSecond: number[] = []
  let firstAt = 0
  const snapAt = [WARMUP_S + 2, WARMUP_S + MEASURE_S / 2 + 3, WARMUP_S + MEASURE_S - 2]
  const saved: string[] = []
  let done = false

  const save = (frame: import("@livekit/rtc-node").VideoFrame, name: string) => {
    const rgba = frame.convert(VideoBufferType.RGBA)
    const canvas = createCanvas(rgba.width, rgba.height)
    const data = new Uint8ClampedArray(rgba.data.buffer, rgba.data.byteOffset, rgba.data.byteLength)
    canvas.getContext("2d").putImageData(new ImageData(data, rgba.width, rgba.height), 0, 0)
    const path = join(out, name)
    writeFileSync(path, canvas.toBuffer("image/png"))
    saved.push(path)
  }

  /** The share, once subscribed; frames before "join", and after "leave". */
  let trackSid: string | undefined
  let watching = false
  let framesBeforeJoin = 0
  let framesAfterLeave = 0
  let leftAt = 0
  const tell = (action: "join" | "leave") =>
    // What the frontend sends (useLiveKitScreenShare.ts sendScreenViewerEvent).
    room.localParticipant!.publishData(new TextEncoder().encode(JSON.stringify({ type: "screen_viewer", action, sharerId: BOT_ID, trackSid })), {
      reliable: true,
      destination_identities: [BOT_ID],
    })

  room.on(RoomEvent.TrackSubscribed, async (track: RemoteTrack, publication) => {
    if (track.kind !== TrackKind.KIND_VIDEO) return
    trackSid = publication.sid
    log("subscribed to the screen share")
    for await (const ev of new VideoStream(track)) {
      if (done) break
      const now = performance.now()
      if (!watching) {
        if (leftAt && now - leftAt > IDLE_MS + 1000) framesAfterLeave++
        else if (!leftAt) framesBeforeJoin++
        continue
      }
      if (!firstAt) {
        // Frames from before the share went full size are LiveKit's placeholders.
        if (ev.frame.width !== W) continue
        firstAt = now
      }
      const since = (now - firstAt) / 1000
      if (since >= WARMUP_S && since < WARMUP_S + MEASURE_S) {
        arrivals.push(now)
        sizes.set(`${ev.frame.width}x${ev.frame.height}`, (sizes.get(`${ev.frame.width}x${ev.frame.height}`) ?? 0) + 1)
        const sec = Math.floor(since - WARMUP_S)
        perSecond[sec] = (perSecond[sec] ?? 0) + 1
      }
      const next = snapAt[saved.length]
      if (next !== undefined && since >= next) save(ev.frame, `visual-${saved.length + 1}.png`)
    }
  })

  try {
    await room.connect(LIVEKIT_URL, livekitToken(ROOM, "dmlzdWFsLWNoZWNrLXZpZXc=", { canSubscribe: true, canPublish: false, canPublishData: true }), {
      autoSubscribe: true,
      dynacast: false,
    })
    log(`waiting for the bot in ${ROOM}`)
    for (let i = 0; i < 120 && !trackSid; i++) await sleep(500)
    if (!trackSid) throw new Error("no screen share within 60 s")
    // Subscribed but not watching yet: the bot must not render.
    await sleep(PAUSED_S * 1000)
    check(`no frames before watching (${framesBeforeJoin})`, framesBeforeJoin === 0)
    watching = true
    const joinAt = performance.now()
    await tell("join")
    for (let i = 0; i < 100 && !firstAt; i++) await sleep(100)
    if (!firstAt) throw new Error("no video frame within 10 s of watching")
    const firstFrameMs = firstAt - joinAt
    log(`first full-size frame ${firstFrameMs.toFixed(0)} ms after "join"`)
    // The bot's first unit (~0.2 s: ffmpeg start) + LiveKit's warm-up before it forwards a fresh
    // stream (~0.75 s) + the next startup keyframe (≤ 0.2 s, encoder.ts) + the jitter buffer.
    check(`first frame ≤ 1500 ms after watching (${firstFrameMs.toFixed(0)} ms)`, firstFrameMs <= 1500)
    while (performance.now() - firstAt < (WARMUP_S + MEASURE_S + 0.5) * 1000) await sleep(250)
    const rtp = await videoRtp(room)
    for (const st of rtp) {
      log(`listener rtp: ${pickStats(st, ["type", "mimeType", "sdpFmtpLine", "framesReceived", "framesDecoded", "framesDropped", "framesPerSecond", "packetsLost", "nackCount", "pliCount", "jitterBufferDelay", "frameWidth", "availableIncomingBitrate"])}`)
    }
    const codecs = rtp.filter((st) => st.type === "codec").map((st) => String(st.mimeType))
    const decoded = rtp.filter((st) => st.type === "inboundRtp").reduce((a, st) => a + Number(st.framesDecoded ?? 0), 0)
    const want = isFfmpegEncoder(ENCODER) ? "video/H264" : "video/VP8"
    check(`decodes ${want} (codecs ${codecs.join(", ") || "none"}, ${decoded} frames decoded)`, codecs.includes(want) && decoded > 0)
    const gaps = arrivals.slice(1).map((t, i) => t - arrivals[i]!)
    const fps = arrivals.length / MEASURE_S
    const p95 = quantile(gaps, 0.95)
    const p99 = quantile(gaps, 0.99)
    const max = Math.max(...gaps)
    const size = [...sizes].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "none"
    log(`frames per second: ${perSecond.join(" ")}; sizes: ${[...sizes].map(([k, v]) => `${k}×${v}`).join(", ")}`)
    log(`listener: ${fps.toFixed(1)} fps received, mostly at ${size}, frame gap p50 ${quantile(gaps, 0.5).toFixed(1)} p95 ${p95.toFixed(1)} p99 ${p99.toFixed(1)} max ${max.toFixed(1)} ms`)
    check(`receives ≥ ${(FPS * 0.95).toFixed(0)} fps (${fps.toFixed(1)})`, fps >= FPS * 0.95)
    const gapLimit = Math.round(1500 / FPS) // 1.5 frame periods: 25 ms at 60 fps, 50 ms at 30
    check(`frame gap p95 ≤ ${gapLimit} ms (${p95.toFixed(1)} ms)`, p95 <= gapLimit)
    check(`full size (${size})`, size === `${W}x${H}`)
    log(`frames saved: ${saved.join(" ")}`)
    // Stop watching: the bot pauses after its idle grace, and the frames stop.
    watching = false
    leftAt = performance.now()
    await tell("leave")
    await sleep(IDLE_MS + 4000)
    done = true
    check(`frames stop after "leave" (${framesAfterLeave} frames later than ${(IDLE_MS + 1000) / 1000} s)`, framesAfterLeave === 0)
  } catch (err) {
    check(`no error (${err instanceof Error ? err.message : String(err)})`, false)
  } finally {
    await room.disconnect().catch(() => {})
  }
  await finish()
}
