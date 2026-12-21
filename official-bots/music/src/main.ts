// Official Orbital music bot. Environment:
//   ORBITAL_URL        the backend (default http://backend:8080)
//   ORBITAL_BOT_TOKEN  the approved bot's token (never logged)
//   NODELINK_URL       NodeLink (default http://nodelink:3000)
//   NODELINK_PASSWORD  NodeLink's server password
//   VISUALIZER         1 to stream a music visualization as a screen share (needs screenshare)
//   VISUALIZER_SIZE    its size, WIDTHxHEIGHT (default 1920x1080); VISUALIZER_FPS (default 30)
//   VISUALIZER_BITRATE its bitrate, bits/s (default 8000000)
//   VISUALIZER_ENCODER h264_rkmpp | h264_nvenc | libx264 (default) | webrtc; falls back to libx264
//   VISUALIZER_GOP_S   seconds between keyframes (default 1); FFMPEG_PATH the ffmpeg binary
//   VISUALIZER_STYLE   waveform | stage | vinyl: always that visualization (default: a random one per song)
//   VISUALIZER_LYRICS  0 to never look lyrics up (default: on with the visualizer, only while someone watches)
// A missing setting or a fatal gateway close parks the bot until SIGTERM
// (official-bots/README.md rule 6): exiting would make Docker restart it in a loop.

import { dispose } from "@livekit/rtc-node"
import { MusicBot, COMMANDS } from "./music.ts"
import { cachedLoader, type LyricsLoader } from "./lyrics.ts"
import { NodeLink } from "./nodelink.ts"
import { OrbitalBot, type Interaction, type Ready, type VoiceStateUpdate } from "./orbital.ts"
import { FFMPEG_ENCODERS, isFfmpegEncoder, type EncoderName } from "./visual/encoder.ts"
import { LiveKitVoice, type VisualSettings } from "./voice.ts"

const version = process.env.VERSION ?? "dev"
const log = (line: string) => console.log(`${new Date().toISOString()} ${line}`)

function park(reason: string) {
  log(`${reason}; idling until stopped`)
}

let shutdown: () => Promise<void> = async () => {}
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => {
    void shutdown().finally(() => process.exit(0))
  })
}
// Keep the process alive while parked.
setInterval(() => {}, 1 << 30)

/** The visualizer settings from the environment, or null when it is off. */
function visualSettings(loadLyrics: LyricsLoader): VisualSettings | null {
  if (process.env.VISUALIZER !== "1") return null
  const size = /^(\d{3,4})x(\d{3,4})$/.exec(process.env.VISUALIZER_SIZE ?? "1920x1080")
  // Even sizes: encoders work on 4:2:0 frames.
  const width = size ? Number(size[1]) & ~1 : 1920
  const height = size ? Number(size[2]) & ~1 : 1080
  const fps = Math.min(60, Math.max(10, Number(process.env.VISUALIZER_FPS ?? 30) || 30))
  const maxBitrate = Math.min(20_000_000, Math.max(500_000, Number(process.env.VISUALIZER_BITRATE ?? 8_000_000) || 8_000_000))
  const wanted = process.env.VISUALIZER_ENCODER ?? "libx264"
  const encoder: EncoderName = isFfmpegEncoder(wanted) || wanted === "webrtc" ? wanted : "libx264"
  if (encoder !== wanted) log(`VISUALIZER_ENCODER=${wanted} is not one of ${[...FFMPEG_ENCODERS, "webrtc"].join(", ")}; using libx264`)
  const gopSeconds = Math.min(10, Math.max(0.5, Number(process.env.VISUALIZER_GOP_S ?? 1) || 1))
  const lyrics = process.env.VISUALIZER_LYRICS !== "0"
  return { width, height, fps, maxBitrate, encoder, gopSeconds, ffmpeg: process.env.FFMPEG_PATH ?? "ffmpeg", ...(lyrics ? { loadLyrics } : {}) }
}

const token = process.env.ORBITAL_BOT_TOKEN ?? ""
const nodelinkPassword = process.env.NODELINK_PASSWORD ?? ""

if (!token) {
  park("ORBITAL_BOT_TOKEN is not set")
} else if (!nodelinkPassword) {
  park("NODELINK_PASSWORD is not set")
} else {
  const bot = new OrbitalBot({
    baseUrl: process.env.ORBITAL_URL ?? "http://backend:8080",
    token,
    intents: ["interactions", "voice_states"],
    client: { name: "orbital-bot-music", version },
    log,
  })
  const nodelink = new NodeLink(process.env.NODELINK_URL ?? "http://nodelink:3000", nodelinkPassword)

  let music: MusicBot | null = null
  const voice = new LiveKitVoice(bot, {
    onOutput: (out) => music?.setOutput(out),
    onLost: () => music?.onVoiceLost(),
  }, visualSettings(cachedLoader(async (track, signal) => {
    try {
      return await nodelink.lyrics(track, signal)
    } catch (err) {
      if (!signal.aborted) log(`lyrics lookup failed: ${err instanceof Error ? err.message : String(err)}`)
      throw err
    }
  })))
  music = new MusicBot(bot, voice, nodelink)
  const m = music

  bot.on("ready", async (ready: Ready) => {
    void bot.registerCommands(COMMANDS)
    await m.onReady(ready.bot_user.id)
  })
  bot.on("close", () => m.onGatewayClose())
  bot.on("interaction_create", (i: Interaction) => m.onInteraction(i))
  bot.on("voice_state_update", (u: VoiceStateUpdate) => m.onVoiceState(u))

  shutdown = async () => {
    log("shutting down")
    m.player.stop()
    await voice.leave().catch(() => {})
    bot.close()
    await dispose().catch(() => {})
  }

  log(`music bot ${version} starting`)
  bot.connect()
}
