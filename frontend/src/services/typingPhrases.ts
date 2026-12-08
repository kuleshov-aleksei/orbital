/**
 * Custom typing indicator phrases: templates such as
 * "{name} is smashing the keyboard". Limits mirror the backend
 * (models.MaxTypingPhrases / MaxTypingPhraseLength, handlers.normalizeTypingPhrases).
 */

export const TYPING_NAME_TOKEN = "{name}"
export const MAX_TYPING_PHRASES = 5
/** Characters (code points), {name} included. */
export const MAX_TYPING_PHRASE_LENGTH = 80

export const TYPING_PHRASE_PRESETS = [
  "{name} is smashing the keyboard",
  "{name} is cooking something up",
  "{name}'s keyboard is on fire",
  "{name} is writing an essay",
  "{name} is choosing words carefully",
]

/** One trimmed line, like the backend's normalizeCustomStatus. */
export function normalizeTypingPhrase(raw: string): string {
  return raw
    .replace(/[\n\r\t]/g, " ")
    .replace(/\p{Cc}/gu, "")
    .trim()
}

/** Why a phrase would be refused, or null when it is fine. Empty phrases are dropped, not refused. */
export function typingPhraseError(raw: string): string | null {
  const p = normalizeTypingPhrase(raw)
  if (!p) return null
  if (Array.from(p).length > MAX_TYPING_PHRASE_LENGTH) {
    return `Keep it under ${MAX_TYPING_PHRASE_LENGTH} characters`
  }
  const count = p.split(TYPING_NAME_TOKEN).length - 1
  if (count === 0) return "Add {name} where your name goes"
  if (count > 1) return "Use {name} only once"
  if (!p.replace(TYPING_NAME_TOKEN, "").trim()) return "Add some text besides {name}"
  return null
}

/** Normalized, non-empty, de-duplicated phrases ready to save. */
export function cleanTypingPhrases(phrases: string[]): string[] {
  const out: string[] = []
  for (const raw of phrases) {
    const p = normalizeTypingPhrase(raw)
    if (p && !out.includes(p)) out.push(p)
  }
  return out
}

/** The indicator text for one typer: their phrase or the default "X is typing…". */
export function typingLabel(name: string, phrases: string[] | undefined, index?: number): string {
  const template = phrases?.length ? (phrases[index ?? 0] ?? phrases[0]) : undefined
  if (!template) return `${name} is typing…`
  // A function replacer: a string one would expand "$&" etc. in nicknames.
  return template.replace(TYPING_NAME_TOKEN, () => name)
}

/** A random phrase index for a new typing burst, avoiding the previous one when possible. */
export function pickTypingPhrase(count: number, previous?: number, random = Math.random): number {
  if (count <= 1) return 0
  if (previous === undefined || previous >= count) return Math.floor(random() * count)
  // Skip `previous`: pick among the other count - 1 indexes.
  const i = Math.floor(random() * (count - 1))
  return i >= previous ? i + 1 : i
}
