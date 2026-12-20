/**
 * The prompt a bot owner copies into their own AI coding agent (Settings →
 * Developer → a bot → "Build it with an AI agent"). It points the agent at
 * the docs this server serves (/api/bot/v1/docs/llms.txt) and states what the
 * bot may do. It never contains the token.
 */
import type { Bot, BotIntent } from "@/types/bots"
import { Permission, type PermissionName } from "@/types/permissions"
import { parseVersion } from "./appVersion"

/** The developer docs of a server, served by its backend. */
export function botDocsUrl(origin: string): string {
  return `${origin.replace(/\/+$/, "")}/api/bot/v1/docs/llms.txt`
}

/** Wire names of the bits in `bits` ("SendMessages" → "send_messages"), in bit order. */
export function permissionWireNames(bits: number): string[] {
  return (Object.entries(Permission) as [PermissionName, number][])
    .filter(([, bit]) => (bits & bit) !== 0)
    .sort((a, b) => a[1] - b[1])
    .map(([key]) => key.replace(/([a-z])([A-Z])/g, "$1_$2").toLowerCase())
}

function list(items: string[]): string {
  return items.length > 0 ? items.join(", ") : "none"
}

function statusLine(bot: Bot): string {
  switch (bot.status) {
    case "approved":
      return "approved: it can connect"
    case "pending":
      return "waiting for the server owner's review. Until it is approved the gateway closes with 4002; write the code meanwhile"
    case "rejected":
      return "rejected by the server owner. It can't connect (4002) until it is approved"
    case "suspended":
      return "suspended by the server owner. It can't connect (4003)"
    default:
      return bot.status
  }
}

const REPO = "github.com/kuleshov-aleksei/orbital"
const GO_CLIENT_DIR = "official-bots/orbitalbot-go"
/** The Go client's major version on main (its module path ends in /v3). */
const GO_CLIENT_MAJOR = 3

/**
 * Where the Go client library is fetched for a server built as `appVersion`
 * ("3.17.0-816skays"). The release tag itself ("3.17.0") is the version:
 * it isn't a module version tag, so Go resolves it as a revision query and
 * records a pseudo-version of that commit, pinning the library this server
 * was released with. A build without a release version (dev) falls back to
 * main.
 */
export function goClientRef(appVersion: string): {
  module: string
  version: string
  sourceUrl: string
} {
  const parsed = parseVersion(appVersion)
  // "0.0.0" is what scripts/version.sh reports when there is no release tag.
  const v = parsed && parsed.some((n) => n !== 0) ? parsed : null
  const major = v ? v[0] : GO_CLIENT_MAJOR
  const module = `${REPO}/${GO_CLIENT_DIR}${major >= 2 ? `/v${major}` : ""}`
  if (!v) {
    return { module, version: "main", sourceUrl: `https://${REPO}/tree/main/${GO_CLIENT_DIR}` }
  }
  const version = v.join(".")
  return { module, version, sourceUrl: `https://${REPO}/tree/${version}/${GO_CLIENT_DIR}` }
}

export const BOT_GOAL_PLACEHOLDER =
  "<Describe what the bot should do: its commands, what it answers when pinged, what it reacts to.>"

/**
 * Builds the agent prompt for `bot` on the server at `origin`. `goal` is the
 * owner's description of what the bot should do; `appVersion` is this
 * server's build version, which pins the Go client library.
 */
export function buildBotAgentPrompt(
  bot: Bot,
  origin: string,
  goal: string,
  appVersion = "",
): string {
  const server = origin.replace(/\/+$/, "")
  const go = goClientRef(appVersion)
  const pendingIntents = bot.requested_intents.filter((i) => !bot.intents.includes(i))
  const pendingPerms = bot.requested_permissions & ~bot.permissions
  const intents: BotIntent[] = bot.intents

  const lines = [
    "You are helping me build a bot for an Orbital server (a self-hosted voice and text chat app) with the Orbital Bot API v1.",
    "",
    `Start by reading the developer guide completely: ${botDocsUrl(server)}`,
    `It links the REST API (openapi.yaml), the gateway schema (gateway.schema.json), every type (schemas.json) and a reference Node.js client (examples/orbital-bot.mjs), all next to it. The Go client library matching this server, used by the official bots, is at ${go.sourceUrl}. Fetch them when you need exact shapes. Don't rely on what you know about other chat platforms' bot APIs: Orbital's is different.`,
    "",
    "## The bot",
    "",
    `- Server: ${server}`,
    `- Name: ${bot.name}`,
    `- Bot id: ${bot.id}`,
    `- Status: ${statusLine(bot)}`,
    `- Approved intents (identify with these or fewer): ${list(intents)}`,
    `- Approved permissions: ${list(permissionWireNames(bot.permissions))}`,
  ]
  if (pendingIntents.length > 0 || pendingPerms !== 0) {
    lines.push(
      `- Waiting for review (usable once approved): intents ${list(pendingIntents)}; permissions ${list(permissionWireNames(pendingPerms))}`,
    )
  }
  lines.push(
    "",
    "## What it should do",
    "",
    goal.trim() || BOT_GOAL_PLACEHOLDER,
    "",
    "## How to work",
    "",
    "1. Before writing code, sum up the plan: the slash commands, events and REST calls the bot uses, and whether it needs intents or permissions it doesn't have yet. If it does, tell me which ones and why: I request them in Orbital (Settings → Developer) and the server owner reviews them.",
    `2. Unless I ask for another language, use Go 1.27 or later with the orbitalbot-go client library (\`go get ${go.module}@${go.version}\`, the version this server runs; package \`orbitalbot\`: \`New\`, \`OnReady\`, \`OnInteraction\`, \`On\`, \`Run\`, \`RegisterCommands\`, \`SendMessage\`, \`Callback\`, \`Followup\`, \`Do\`); read its source for the exact API. If I ask for Node.js, use Node.js 22 or later with no dependencies, built on examples/orbital-bot.mjs (download it next to the bot). For any other language, port the client as the guide's "Porting the client" section describes.`,
    "3. Read the server URL from ORBITAL_URL and the bot token from ORBITAL_BOT_TOKEN. I set them myself: never ask me to paste the token, and never print it, log it, commit it or put it in a URL. Keep any .env file out of git.",
    "4. Follow the guide's checklist: register commands with PUT /commands after every ready, answer every interaction within 3 s (defer slow work), wait out 429s, reconnect with backoff but stop on the fatal close codes, ignore unknown fields and events, and ignore messages from other bots.",
    "5. Finish with how to run the bot and how I can test each feature in Orbital (ping it or run its commands in a channel it can view).",
  )
  return lines.join("\n")
}
