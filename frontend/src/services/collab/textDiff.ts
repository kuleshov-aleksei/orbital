// Turns a textarea edit into one Yjs delete + insert (community posts,
// docs/specs/CHAT_SYSTEM.md §7.19). Indices are UTF-16 code units, as in
// Y.Text; a change never splits a surrogate pair.

export interface TextChange {
  index: number
  remove: number
  insert: string
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff
}

/** The smallest single change from before to after, or null if equal.
 * caret (the cursor after the edit) picks the right spot when the edit is
 * ambiguous, e.g. typing "a" into "aa". */
export function diffText(before: string, after: string, caret?: number): TextChange | null {
  if (before === after) return null
  const maxPrefix = Math.min(before.length, after.length)
  let prefix = 0
  while (prefix < maxPrefix && before.charCodeAt(prefix) === after.charCodeAt(prefix)) prefix++
  // With a caret, the change can't start after the caret's insert point.
  if (caret !== undefined && after.length >= before.length) {
    prefix = Math.min(prefix, Math.max(0, caret - (after.length - before.length)))
  }
  if (prefix > 0 && isHighSurrogate(before.charCodeAt(prefix - 1))) prefix--

  const maxSuffix = Math.min(before.length, after.length) - prefix
  let suffix = 0
  while (
    suffix < maxSuffix &&
    before.charCodeAt(before.length - 1 - suffix) === after.charCodeAt(after.length - 1 - suffix)
  ) {
    suffix++
  }
  if (suffix > 0 && isLowSurrogate(before.charCodeAt(before.length - suffix))) suffix--

  return {
    index: prefix,
    remove: before.length - prefix - suffix,
    insert: after.slice(prefix, after.length - suffix),
  }
}

export function bytesToBase64(bytes: Uint8Array): string {
  let bin = ""
  const CHUNK = 0x8000
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  }
  return btoa(bin)
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}
