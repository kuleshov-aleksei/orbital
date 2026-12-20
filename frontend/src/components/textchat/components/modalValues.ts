import type { TextModalInput } from "@/types/textChat"

/** Characters as the server counts them (code points). */
const length = (s: string) => Array.from(s).length

/** The value as the server will keep it: one line for short inputs. */
export function cleanModalValue(input: TextModalInput, raw: string): string {
  return input.style === "short" ? raw.split(/\s+/).filter(Boolean).join(" ") : raw.trim()
}

/** The same checks the server runs on a submitted form: field → reason. */
export function checkModalValues(
  inputs: TextModalInput[],
  values: Record<string, string>,
): Record<string, string> {
  const out: Record<string, string> = {}
  for (const input of inputs) {
    const v = cleanModalValue(input, values[input.custom_id] ?? "")
    const n = length(v)
    if (!v && input.required) out[input.custom_id] = "This field is required."
    else if (v && input.min_length !== undefined && n < input.min_length)
      out[input.custom_id] = `Enter at least ${input.min_length} characters.`
    else if (input.max_length !== undefined && n > input.max_length)
      out[input.custom_id] = `Enter at most ${input.max_length} characters.`
  }
  return out
}
