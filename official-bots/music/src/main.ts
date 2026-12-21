// Official Orbital music bot. Environment:
//   ORBITAL_URL        the backend (default http://backend:8080)
//   ORBITAL_BOT_TOKEN  the approved bot's token (never logged)
//   NODELINK_URL       NodeLink (default http://nodelink:3000)
//   NODELINK_PASSWORD  NodeLink's server password
// A missing setting or a fatal gateway close parks the bot until SIGTERM
// (official-bots/README.md rule 6): exiting would make Docker restart it in a loop.

import { dispose } from "@livekit/rtc-node"
import { MusicBot, COMMANDS } from "./music.ts"
import { NodeLink } from "./nodelink.ts"
import { OrbitalBot, type Interaction, type Ready, type VoiceStateUpdate } from "./orbital.ts"
import { LiveKitVoice } from "./voice.ts"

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
  })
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
