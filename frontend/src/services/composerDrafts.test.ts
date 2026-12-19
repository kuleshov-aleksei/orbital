import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  clearAllDrafts,
  DRAFT_MAX_AGE_MS,
  DRAFT_MAX_ROOMS,
  DRAFT_SAVE_DEBOUNCE_MS,
  flushDrafts,
  loadDraft,
  onDraftStorage,
  saveDraft,
} from "./composerDrafts"

const ALICE = "qkUrdzLDoqslx8EEy2cM7Q=="
const BOB = "Zx9-_aQ0bWcKe3vT1yLpRg=="
const ROOM = "20261110145113MiTbtB"
const OTHER_ROOM = "20261112093047Kq8ZrA"
const roomN = (i: number) => `2026111014${String(i).padStart(4, "0")}RmAbCd`
const key = (uid: string) => `orbital_drafts:${uid}`

function stored(uid = ALICE): Record<string, { text: string; mentions: string[][] }> {
  const prefix = key(uid) + ":"
  return Object.fromEntries(
    Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!)
      .filter((k) => k.startsWith(prefix))
      .map((k) => [k.slice(prefix.length), JSON.parse(localStorage.getItem(k)!)]),
  )
}

beforeEach(() => {
  vi.useFakeTimers()
  clearAllDrafts()
  localStorage.clear()
  localStorage.setItem("orbital_user_id", ALICE)
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe("composer drafts", () => {
  it("debounces the write and keeps the text readable meanwhile", () => {
    saveDraft(ROOM, "hello")
    expect(loadDraft(ROOM)?.text).toBe("hello")
    expect(stored()).toEqual({})
    vi.advanceTimersByTime(DRAFT_SAVE_DEBOUNCE_MS)
    expect(stored()[ROOM].text).toBe("hello")
  })

  it("flushDrafts writes at once", () => {
    saveDraft(ROOM, "hi")
    flushDrafts()
    expect(stored()[ROOM].text).toBe("hi")
  })

  it("removes an emptied draft immediately", () => {
    saveDraft(ROOM, "to send")
    saveDraft(OTHER_ROOM, "keep")
    flushDrafts()
    saveDraft(ROOM, "  ")
    expect(stored()[ROOM]).toBeUndefined()
    expect(stored()[OTHER_ROOM].text).toBe("keep")
    expect(loadDraft(ROOM)).toBeNull()
    saveDraft(OTHER_ROOM, "")
    expect(localStorage.getItem(key(ALICE))).toBeNull()
  })

  it("round-trips mentions and drops ones no longer in the text", () => {
    const mentions = new Map([
      ["@Bob", `<@${BOB}>`],
      ["@Gone", "<@AAAAAAAAAAAAAAAAAAAAAA==>"],
    ])
    saveDraft(ROOM, "hey @Bob", mentions)
    flushDrafts()
    expect(stored()[ROOM].mentions).toEqual([["@Bob", `<@${BOB}>`]])
  })

  it("restores drafts from storage after a reload", () => {
    localStorage.setItem(
      key(ALICE),
      JSON.stringify({
        [ROOM]: { text: "saved", mentions: [["@Bob", `<@${BOB}>`]], at: Date.now() },
        bad: { text: 5 },
      }),
    )
    expect(loadDraft(ROOM)).toEqual({ text: "saved", mentions: [["@Bob", `<@${BOB}>`]] })
    expect(loadDraft("bad")).toBeNull()
  })

  it("prunes old drafts and keeps the newest rooms", () => {
    const now = Date.now()
    vi.setSystemTime(now - DRAFT_MAX_AGE_MS - 1000)
    saveDraft("20250101000000OldOld", "old")
    for (let i = 0; i < DRAFT_MAX_ROOMS + 5; i++) {
      vi.setSystemTime(now + i)
      saveDraft(roomN(i), `draft ${i}`)
    }
    flushDrafts()
    const rooms = Object.keys(stored())
    expect(rooms).toHaveLength(DRAFT_MAX_ROOMS)
    expect(rooms).not.toContain("20250101000000OldOld")
    expect(rooms).not.toContain(roomN(0))
    expect(rooms).toContain(roomN(DRAFT_MAX_ROOMS + 4))
  })

  it("keeps each user's drafts apart", () => {
    saveDraft(ROOM, "alice text")
    flushDrafts()
    localStorage.setItem("orbital_user_id", BOB)
    expect(loadDraft(ROOM)).toBeNull()
    expect(stored(ALICE)[ROOM].text).toBe("alice text")
    saveDraft(ROOM, "bob text")
    flushDrafts()
    expect(stored(BOB)[ROOM].text).toBe("bob text")
    localStorage.setItem("orbital_user_id", ALICE)
    expect(loadDraft(ROOM)?.text).toBe("alice text")
  })

  it("clearAllDrafts removes every user's drafts", () => {
    saveDraft(ROOM, "a")
    flushDrafts()
    localStorage.setItem(key(BOB), "{}")
    localStorage.setItem("orbital_recent_emojis", "[]")
    clearAllDrafts()
    expect(localStorage.getItem(key(ALICE))).toBeNull()
    expect(localStorage.getItem(key(BOB))).toBeNull()
    expect(localStorage.getItem("orbital_recent_emojis")).toBe("[]")
    expect(loadDraft(ROOM)).toBeNull()
  })

  it("preserves other tabs' writes and removals", () => {
    saveDraft(ROOM, "mine")
    const other = key(ALICE) + ":" + OTHER_ROOM
    localStorage.setItem(other, JSON.stringify({ text: "theirs", at: Date.now(), mentions: [] }))
    flushDrafts()
    expect(loadDraft(OTHER_ROOM)?.text).toBe("theirs")
    localStorage.removeItem(other)
    saveDraft(ROOM, "changed")
    flushDrafts()
    expect(loadDraft(OTHER_ROOM)).toBeNull()
  })

  it("drops pending writes and refuses a stale composer after switching accounts", () => {
    saveDraft(ROOM, "private")
    localStorage.setItem("orbital_user_id", BOB)
    flushDrafts()
    saveDraft(ROOM, "still private", new Map(), ALICE)
    flushDrafts()
    expect(stored()).toEqual({})
    expect(stored(BOB)).toEqual({})
  })

  it("invalidates delayed saves on cross-tab logout", () => {
    saveDraft(ROOM, "private")
    onDraftStorage({ key: "orbital_user_id", newValue: null })
    vi.runAllTimers()
    expect(stored()).toEqual({})
  })

  it("migrates once, preserving timestamps and expiring drafts on read", () => {
    const at = Date.now() - 1000
    const draft = { text: "saved", mentions: [], at }
    localStorage.setItem(
      key(ALICE),
      JSON.stringify({ [ROOM]: draft, [OTHER_ROOM]: { ...draft, at: at - DRAFT_MAX_AGE_MS } }),
    )
    expect(loadDraft(ROOM)?.text).toBe("saved")
    expect(stored()).toEqual({ [ROOM]: draft })
    expect(localStorage.getItem(key(ALICE))).toBeNull()
    vi.advanceTimersByTime(DRAFT_MAX_AGE_MS)
    expect(loadDraft(ROOM)).toBeNull()
    expect(stored()).toEqual({})
  })

  it("retries interrupted migration without overwriting newer drafts", () => {
    const draft = { text: "old", mentions: [], at: Date.now() }
    localStorage.setItem(key(ALICE), JSON.stringify({ [ROOM]: draft, [OTHER_ROOM]: draft }))
    localStorage.setItem(key(ALICE) + ":" + ROOM, JSON.stringify({ ...draft, text: "new" }))
    vi.spyOn(localStorage, "setItem").mockImplementationOnce(() => {
      throw new Error("full")
    })
    expect(loadDraft(OTHER_ROOM)?.text).toBe("old")
    expect(localStorage.getItem(key(ALICE))).not.toBeNull()
    expect(loadDraft(ROOM)?.text).toBe("new")
    expect(localStorage.getItem(key(ALICE))).toBeNull()
  })

  it("keeps the latest same-room edit and respects remote deletions", () => {
    const k = key(ALICE) + ":" + ROOM
    saveDraft(ROOM, "earlier")
    vi.advanceTimersByTime(10)
    const newer = JSON.stringify({ text: "later", mentions: [], at: Date.now() })
    localStorage.setItem(k, newer)
    flushDrafts()
    expect(loadDraft(ROOM)?.text).toBe("later")
    saveDraft(ROOM, "pending")
    localStorage.removeItem(k)
    onDraftStorage({ key: k, newValue: null })
    flushDrafts()
    expect(loadDraft(ROOM)).toBeNull()
  })

  it("retains a session draft if storage reads are blocked", () => {
    vi.spyOn(localStorage, "getItem").mockImplementation(() => {
      throw new Error("blocked")
    })
    saveDraft(ROOM, "offline", new Map(), ALICE)
    flushDrafts()
    expect(loadDraft(ROOM, ALICE)?.text).toBe("offline")
    expect(loadDraft(ROOM, BOB)).toBeNull()
  })

  it("survives a storage that throws", () => {
    vi.spyOn(localStorage, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError")
    })
    saveDraft(ROOM, "still here")
    expect(() => flushDrafts()).not.toThrow()
    expect(loadDraft(ROOM)?.text).toBe("still here")
  })
})
