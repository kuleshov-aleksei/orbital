// Example bot: a /roll slash command with a "Roll again" button, a form
// (modal) to name the die, and a reply when someone pings it.
//
//   ORBITAL_URL=https://orbital.example.com ORBITAL_BOT_TOKEN=… node dice-bot.mjs
//
// The bot needs the pings and interactions intents, approved by the server
// owner (Settings → Developer).
import { OrbitalBot } from "./orbital-bot.mjs"

const baseUrl = process.env.ORBITAL_URL
const token = process.env.ORBITAL_BOT_TOKEN
if (!baseUrl || !token) {
  console.error("Set ORBITAL_URL and ORBITAL_BOT_TOKEN")
  process.exit(2)
}

const bot = new OrbitalBot({ baseUrl, token, intents: ["pings", "interactions"] })

const roll = (sides) => 1 + Math.floor(Math.random() * sides)

/** The answer to a roll: text (also the plain-text fallback) and a button. */
function rollMessage(sides, name = `d${sides}`) {
  const content = `🎲 ${name}: **${roll(sides)}**`
  return {
    content,
    components: [
      {
        type: "container",
        accent_color: 0x5865f2,
        children: [
          { type: "text", content },
          {
            type: "row",
            children: [
              { type: "button", style: "primary", label: "Roll again", custom_id: `roll:${sides}:${name}` },
              { type: "button", style: "secondary", label: "Name this die", custom_id: `name:${sides}` },
            ],
          },
        ],
      },
    ],
  }
}

bot.on("ready", async () => {
  // Commands of a bot away for 12 h are removed: register on every connect.
  await bot.putCommands([
    {
      name: "roll",
      description: "Roll a die",
      default_permission: 0,
      options: [
        { name: "sides", type: "integer", description: "Sides (default 6)", required: false, min_value: 2, max_value: 1000 },
      ],
    },
  ])
})

bot.on("interaction_create", async (it) => {
  if (it.type === "command" && it.command === "roll") {
    const sides = it.options.find((o) => o.name === "sides")?.value ?? 6
    return bot.callback(it, { type: "reply", ...rollMessage(sides) })
  }
  if (it.type === "component") {
    const [action, sides, ...rest] = it.custom_id.split(":")
    const name = rest.join(":") // a name may contain ":"
    if (action === "roll") return bot.callback(it, { type: "update_message", ...rollMessage(Number(sides), name) })
    if (action === "name") {
      return bot.callback(it, {
        type: "modal",
        custom_id: `named:${sides}`,
        title: "Name this die",
        components: [{ type: "text_input", style: "short", label: "Name", custom_id: "name", required: true, max_length: 30 }],
      })
    }
  }
  if (it.type === "modal_submit") {
    const sides = Number(it.custom_id.split(":")[1])
    return bot.callback(it, { type: "reply", ephemeral: true, ...rollMessage(sides, it.values.name) })
  }
  // Unknown interaction types: leave them unanswered (the user sees "didn't respond").
})

bot.on("message_create", async (msg) => {
  await bot.sendMessage(msg.room_id, { content: "Hi! Try **/roll** 🎲", reply_to_id: msg.id })
})

process.on("SIGINT", () => {
  bot.close()
  process.exit(0)
})

bot.connect()
