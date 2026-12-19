// Bot slash commands in the composer: matching typed names and turning the
// option form's text into typed values. The server checks everything again;
// this only catches mistakes before sending.

import type { AvailableBotCommand, BotCommandOption } from "@/types/bots"
import { CHAT_COMMANDS } from "./chatCommands"

export type BotOptionValue = string | number | boolean

/** Bot commands whose name starts with the query, by name. */
export function matchBotCommands(
  list: AvailableBotCommand[],
  query: string,
): AvailableBotCommand[] {
  return list.filter((c) => c.name.startsWith(query)).sort((a, b) => a.name.localeCompare(b.name))
}

/**
 * The bot command a whole draft names ("/weather", "/weather  "), if any.
 * Built-in names never match: they are reserved on the server.
 */
export function draftBotCommand(
  draft: string,
  list: AvailableBotCommand[],
): AvailableBotCommand | null {
  const m = /^\/([a-z0-9_-]{1,32})(?:\s|$)/.exec(draft.trimStart())
  if (!m || CHAT_COMMANDS.some((c) => c.name === m[1])) return null
  return list.find((c) => c.name === m[1]) ?? null
}

/** The text after "/name" in a draft (prefills a lone text option). */
export function draftArgs(draft: string): string {
  return draft.trimStart().replace(/^\/\S+\s*/, "")
}

/** Characters, as the server counts them. */
const length = (s: string) => Array.from(s).length

/**
 * Turns one field's text into its typed value. Empty means "not given":
 * an error only when required.
 */
export function parseOptionValue(
  option: BotCommandOption,
  raw: string,
): { value?: BotOptionValue; error?: string } {
  const text = option.type === "string" ? raw : raw.trim()
  if (text === "") return option.required ? { error: "Required" } : {}
  switch (option.type) {
    case "string": {
      const n = length(text)
      const min = Math.max(option.min_length ?? 1, 1)
      if (n < min) return { error: `At least ${min} characters` }
      if (option.max_length !== undefined && n > option.max_length) {
        return { error: `At most ${option.max_length} characters` }
      }
      return { value: text }
    }
    case "integer":
    case "number": {
      const v = Number(text)
      if (!Number.isFinite(v)) return { error: "Enter a number" }
      if (option.type === "integer" && !Number.isSafeInteger(v)) {
        return { error: "Enter a whole number" }
      }
      if (option.min_value !== undefined && v < option.min_value) {
        return { error: `At least ${option.min_value}` }
      }
      if (option.max_value !== undefined && v > option.max_value) {
        return { error: `At most ${option.max_value}` }
      }
      return { value: v }
    }
    case "boolean":
      return text === "true" ? { value: true } : text === "false" ? { value: false } : {}
    default:
      // user, channel, role: an id picked from a list.
      return { value: text }
  }
}

/**
 * The typed options of a filled-in form, or the errors by option name.
 * Field values may be numbers: v-model on a number input gives one.
 */
export function buildOptions(
  command: AvailableBotCommand,
  raw: Record<string, string | number | null | undefined>,
): { options: Record<string, BotOptionValue>; errors: Record<string, string> } {
  const options: Record<string, BotOptionValue> = {}
  const errors: Record<string, string> = {}
  for (const o of command.options) {
    const { value, error } = parseOptionValue(o, String(raw[o.name] ?? ""))
    if (error) errors[o.name] = error
    else if (value !== undefined) options[o.name] = value
  }
  return { options, errors }
}
