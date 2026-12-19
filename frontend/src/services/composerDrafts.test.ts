import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  clearAllDrafts,
  DRAFT_MAX_AGE_MS,
  DRAFT_MAX_ROOMS,
  DRAFT_SAVE_DEBOUNCE_MS,
  flushDrafts,
  loadDraft,
  saveDraft,
} from "./composerDrafts"

const ALICE = "qkUrdzLDoqslx8EEy2cM7Q=="
const BOB = "Zx9-_aQ0bWcKe3vT1yLpRg=="
const ROOM = "20261110145113MiTbtB"
const OTHER_ROOM = "20261112093047Kq8ZrA"
const roomN = (i: number) => `2026111014${String(i).padStart(4, "0")}RmAbCd`
const key = (uid: string) => `orbital_drafts:${uid}`

function stored(uid = ALICE): Record<string, { text: string; mentions: string[][] }> {
  return JSON.parse(localStorage.getItem(key(uid)) ?? "{}")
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
    expect(localStorage.getItem(key(ALICE))).toBeNull()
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
    localStorage.setItem("orbital_user_id", BOB)
    expect(loadDraft(ROOM)).toBeNull()
    expect(stored(ALICE)[ROOM].text).toBe("alice text") // flushed on the switch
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

  it("survives a storage that throws", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError")
    })
    saveDraft(ROOM, "still here")
    expect(() => flushDrafts()).not.toThrow()
    expect(loadDraft(ROOM)?.text).toBe("still here")
  })
})
