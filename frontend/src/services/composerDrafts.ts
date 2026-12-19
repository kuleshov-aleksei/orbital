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

type Entries = Record<string, StoredDraft>

let state: { userId: string; entries: Entries } | null = null
let saveTimer: ReturnType<typeof setTimeout> | undefined
let dirty = false

function currentUserId(): string {
  try {
    return localStorage.getItem(USER_ID_KEY) ?? ""
  } catch {
    return ""
  }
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

function readEntries(userId: string): Entries {
  if (!userId) return {}
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY_PREFIX + userId) ?? "{}")
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {}
    const entries: Entries = {}
    for (const [roomId, draft] of Object.entries(parsed)) {
      if (isDraft(draft)) entries[roomId] = draft
    }
    return entries
  } catch {
    return {}
  }
}

/** The signed-in user's drafts; switching accounts writes out the old ones first. */
function entries(): Entries {
  const userId = currentUserId()
  if (state?.userId !== userId) {
    if (state) flushDrafts()
    state = { userId, entries: readEntries(userId) }
  }
  return state.entries
}

/** Newest first, nothing older than DRAFT_MAX_AGE_MS, at most DRAFT_MAX_ROOMS. */
function pruned(all: Entries, now: number): Entries {
  const kept = Object.entries(all)
    .filter(([, d]) => now - d.at <= DRAFT_MAX_AGE_MS)
    .sort(([, a], [, b]) => b.at - a.at)
    .slice(0, DRAFT_MAX_ROOMS)
  return Object.fromEntries(kept)
}

/** The stored draft for a channel, or null. */
export function loadDraft(roomId: string): ComposerDraft | null {
  const draft = entries()[roomId]
  if (!draft) return null
  return { text: draft.text, mentions: draft.mentions.map(([l, t]) => [l, t]) }
}

/**
 * Remembers the channel's draft. The write to storage is debounced; an empty
 * draft (sent or cleared) is removed at once, so a reload right after sending
 * can't bring the sent text back.
 */
export function saveDraft(
  roomId: string,
  text: string,
  mentions: ReadonlyMap<string, string> = new Map(),
): void {
  const all = entries()
  if (!text.trim()) {
    if (!(roomId in all)) return
    delete all[roomId]
    dirty = true
    flushDrafts()
    return
  }
  const capped = text.slice(0, DRAFT_MAX_CHARS)
  const prev = all[roomId]
  const kept = [...mentions].filter(([label]) => capped.includes(label))
  if (prev && prev.text === capped && JSON.stringify(prev.mentions) === JSON.stringify(kept)) {
    return
  }
  all[roomId] = { text: capped, mentions: kept, at: Date.now() }
  dirty = true
  clearTimeout(saveTimer)
  saveTimer = setTimeout(flushDrafts, DRAFT_SAVE_DEBOUNCE_MS)
}

/** Writes pending changes now (page hide, unmount, channel switch). */
export function flushDrafts(): void {
  clearTimeout(saveTimer)
  saveTimer = undefined
  if (!dirty || !state) return
  dirty = false
  if (!state.userId) return // not signed in: keep them for this session only
  const key = KEY_PREFIX + state.userId
  state.entries = pruned(state.entries, Date.now())
  try {
    if (Object.keys(state.entries).length) {
      localStorage.setItem(key, JSON.stringify(state.entries))
    } else {
      localStorage.removeItem(key)
    }
  } catch {
    // Storage full or unavailable: the drafts stay in memory for this session.
  }
}

/** Sign out / account deletion: drafts must not outlive the session. */
export function clearAllDrafts(): void {
  clearTimeout(saveTimer)
  saveTimer = undefined
  dirty = false
  state = null
  try {
    const keys: string[] = []
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (key?.startsWith(KEY_PREFIX)) keys.push(key)
    }
    for (const key of keys) localStorage.removeItem(key)
  } catch {
    // ignore
  }
}

// A reload or OTA apply inside the debounce window must still save the text.
if (typeof window !== "undefined") {
  window.addEventListener("pagehide", flushDrafts)
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushDrafts()
  })
}
