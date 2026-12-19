import { describe, expect, it } from "vitest"
import type { AvailableBotCommand, BotCommandOption } from "@/types/bots"
import {
  buildOptions,
  draftArgs,
  draftBotCommand,
  matchBotCommands,
  parseOptionValue,
} from "./botCommands"

const BOT_ID = "Rb0tdzLDoqslx8EEy2cM7Q=="

const weather: AvailableBotCommand = {
  bot_id: BOT_ID,
  name: "weather",
  description: "Show the weather",
  default_permission: 0,
  bot_name: "Helper Bot",
  options: [
    { name: "city", type: "string", description: "City", required: true, max_length: 5 },
    {
      name: "days",
      type: "integer",
      description: "Days",
      required: false,
      min_value: 1,
      max_value: 7,
    },
    { name: "loud", type: "boolean", description: "Loud", required: false },
    {
      name: "units",
      type: "number",
      description: "Units",
      required: false,
      choices: [{ name: "Half", value: 0.5 }],
    },
  ],
}
const wave: AvailableBotCommand = { ...weather, name: "wave", options: [] }

describe("bot commands in the composer", () => {
  it("matches by prefix and sorts by name", () => {
    expect(matchBotCommands([weather, wave], "w").map((c) => c.name)).toEqual(["wave", "weather"])
    expect(matchBotCommands([weather, wave], "wea").map((c) => c.name)).toEqual(["weather"])
  })

  it("finds the bot command a draft names, never a built-in", () => {
    expect(draftBotCommand("/weather Oslo", [weather])?.name).toBe("weather")
    expect(draftBotCommand("  /weather", [weather])?.name).toBe("weather")
    expect(draftBotCommand("/weathers", [weather])).toBeNull()
    expect(draftBotCommand("hi /weather", [weather])).toBeNull()
    expect(draftBotCommand("/d20", [{ ...weather, name: "d20" }])).toBeNull()
    expect(draftArgs("/weather  Oslo now")).toBe("Oslo now")
  })
})

describe("parseOptionValue", () => {
  const opt = (o: Partial<BotCommandOption>): BotCommandOption => ({
    name: "x",
    type: "string",
    description: "",
    required: false,
    ...o,
  })

  it("leaves empty optional fields out and requires required ones", () => {
    expect(parseOptionValue(opt({}), "")).toEqual({})
    expect(parseOptionValue(opt({ required: true }), "").error).toBe("Required")
  })

  it("counts characters like the server", () => {
    expect(parseOptionValue(opt({ max_length: 2 }), "🙂🙂").value).toBe("🙂🙂")
    expect(parseOptionValue(opt({ max_length: 2 }), "🙂🙂🙂").error).toBeTruthy()
    expect(parseOptionValue(opt({ min_length: 3 }), "ab").error).toBeTruthy()
  })

  it("types numbers and booleans", () => {
    expect(parseOptionValue(opt({ type: "integer" }), "3").value).toBe(3)
    expect(parseOptionValue(opt({ type: "integer" }), "2.5").error).toBeTruthy()
    expect(parseOptionValue(opt({ type: "number", max_value: 1 }), "1.5").error).toBeTruthy()
    expect(parseOptionValue(opt({ type: "number" }), "abc").error).toBeTruthy()
    expect(parseOptionValue(opt({ type: "boolean" }), "false").value).toBe(false)
    expect(parseOptionValue(opt({ type: "user" }), ` ${BOT_ID} `).value).toBe(BOT_ID)
  })
})

describe("buildOptions", () => {
  it("returns typed values or the errors by option", () => {
    expect(buildOptions(weather, { city: "Oslo", days: "3", loud: "true", units: "0.5" })).toEqual({
      options: { city: "Oslo", days: 3, loud: true, units: 0.5 },
      errors: {},
    })
    // A number input's v-model gives a number; a cleared one gives "".
    expect(buildOptions(weather, { city: "Oslo", days: 3 }).options).toEqual({
      city: "Oslo",
      days: 3,
    })
    const bad = buildOptions(weather, { city: "", days: "9" })
    expect(Object.keys(bad.errors).sort()).toEqual(["city", "days"])
  })
})
