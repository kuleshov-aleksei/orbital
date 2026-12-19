// Unsent composer text, one draft per channel, kept on this device so a
// reload, an OTA apply or an app restart doesn't lose it
// (docs/specs/CHAT_SYSTEM.md "Composer drafts"). Stored per signed-in user and
// cleared on sign out. Storage may be unavailable or full: never throw.

const KEY_PREFIX = "orbital_drafts:"
/** Matches the composer's own user id key (stores/user.ts). */
const USER_ID_KEY = "orbital_user_id"
export const DRAFT_SAVE_DEBOUNCE_MS = 500
export const DRAFT_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000
export const DRAFT_MAX_ROOMS = 50
/** The textarea's maxlength at its largest (community posts: 8000 × 2). */
export const DRAFT_MAX_CHARS = 16000

export interface ComposerDraft {
  text: string
  /** "@Name" label → mention token, as the composer's mention map holds them. */
  mentions: [string, string][]
}

interface StoredDraft extends ComposerDraft {
  /** Last change, ms since epoch. */
  at: number
}

// Only unflushed changes are cached. Other tabs' writes are read on demand.
const pending = new Map<string, StoredDraft | null>()
let owner = ""
let timer: ReturnType<typeof setTimeout> | undefined

function currentUserId(): string | undefined {
  try {
    return localStorage.getItem(USER_ID_KEY) ?? ""
  } catch {
    return undefined
  }
}

function reset() {
  clearTimeout(timer)
  pending.clear()
  owner = ""
}

function selectUser(userId: string) {
  if (!userId || userId !== (currentUserId() ?? userId)) return false
  if (owner !== userId) {
    reset()
    owner = userId
  }
  return true
}

function isDraft(value: unknown): value is StoredDraft {
  if (!value || typeof value !== "object") return false
  const d = value as Partial<StoredDraft>
  return (
    typeof d.text === "string" &&
    typeof d.at === "number" &&
    Array.isArray(d.mentions) &&
    d.mentions.every(
      (m) => Array.isArray(m) && typeof m[0] === "string" && typeof m[1] === "string",
    )
  )
}

function parse(raw: string | null): StoredDraft | null {
  try {
    const value: unknown = JSON.parse(raw ?? "null")
    return isDraft(value) ? value : null
  } catch {
    return null
  }
}

function prefix() {
  return KEY_PREFIX + owner + ":"
}

function keys(start: string) {
  const result: string[] = []
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i)
    if (key?.startsWith(start)) result.push(key)
  }
  return result
}

function expired(d: StoredDraft) {
  return Date.now() - d.at > DRAFT_MAX_AGE_MS
}

// Retry interrupted migrations without replacing rooms already written.
function migrate() {
  const key = KEY_PREFIX + owner
  const raw = localStorage.getItem(key)
  if (!raw) return
  let legacy
  try {
    legacy = JSON.parse(raw)
  } catch {
    legacy = null
  }
  for (const [room, d] of Object.entries(legacy ?? {})) {
    if (!isDraft(d) || expired(d)) continue
    const target = prefix() + room
    if (localStorage.getItem(target) === null) localStorage.setItem(target, JSON.stringify(d))
  }
  localStorage.removeItem(key)
}

function prune() {
  const rooms = keys(prefix()).flatMap((key) => {
    const d = parse(localStorage.getItem(key))
    if (d && !expired(d)) return [{ key, at: d.at }]
    localStorage.removeItem(key)
    return []
  })
  rooms.sort((a, b) => b.at - a.at)
  for (const { key } of rooms.slice(DRAFT_MAX_ROOMS)) localStorage.removeItem(key)
}

export function loadDraft(room: string, userId = currentUserId() ?? owner): ComposerDraft | null {
  if (!selectUser(userId)) return null
  let d = pending.get(room)
  try {
    migrate()
    prune()
    if (d === undefined) d = parse(localStorage.getItem(prefix() + room))
  } catch {
    // A full store may prevent migration. Keep the original readable.
    try {
      const legacy = JSON.parse(localStorage.getItem(KEY_PREFIX + owner) ?? "{}")
      if (d === undefined) d = parse(localStorage.getItem(prefix() + room)) ?? legacy[room]
    } catch {
      /* storage unavailable */
    }
  }
  if (!isDraft(d) || expired(d)) return null
  return { text: d.text, mentions: d.mentions.map(([l, t]) => [l, t]) }
}

export function saveDraft(
  room: string,
  text: string,
  mentions: ReadonlyMap<string, string> = new Map(),
  userId = currentUserId() ?? owner,
) {
  if (!selectUser(userId)) return
  const capped = text.slice(0, DRAFT_MAX_CHARS)
  pending.set(
    room,
    capped.trim()
      ? {
          text: capped,
          at: Date.now(),
          mentions: [...mentions].filter(([label]) => capped.includes(label)),
        }
      : null,
  )
  clearTimeout(timer)
  if (!capped.trim()) flushDrafts()
  else timer = setTimeout(flushDrafts, DRAFT_SAVE_DEBOUNCE_MS)
}

export function flushDrafts() {
  clearTimeout(timer)
  if (!pending.size) return
  const active = currentUserId()
  if (active === undefined) return
  if (owner !== active) return reset()
  try {
    migrate()
    for (const [room, d] of pending) {
      const key = prefix() + room
      const existing = parse(localStorage.getItem(key))
      if (!d) localStorage.removeItem(key)
      else if (!existing || existing.at <= d.at) localStorage.setItem(key, JSON.stringify(d))
      pending.delete(room)
    }
    prune()
  } catch {
    // Retry on the next flush, keeping unsaved text available in memory.
  }
}

export function clearAllDrafts() {
  reset()
  try {
    for (const key of keys(KEY_PREFIX)) localStorage.removeItem(key)
  } catch {
    /* storage unavailable */
  }
}

export function onDraftStorage(event: Pick<StorageEvent, "key" | "newValue">) {
  if (event.key === null || event.key === USER_ID_KEY) return reset()
  if (!owner || !event.key.startsWith(prefix())) return
  const room = event.key.slice(prefix().length)
  const local = pending.get(room)
  const remote = parse(event.newValue)
  if (local && (!event.newValue || (remote && remote.at > local.at))) pending.delete(room)
}

// A reload or OTA apply inside the debounce window must still save the text.
if (typeof window !== "undefined") {
  window.addEventListener("storage", onDraftStorage)
  window.addEventListener("pagehide", flushDrafts)
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushDrafts()
  })
}
