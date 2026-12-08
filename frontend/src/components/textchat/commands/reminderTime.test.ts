import { describe, expect, it } from "vitest"
import { reminderTimeError, tomorrowMorning } from "./reminderTime"

describe("reminderTime", () => {
  it("checks the bounds the server enforces", () => {
    const now = new Date(2026, 10, 19, 12, 0).getTime()
    expect(reminderTimeError(null, now)).not.toBe("")
    expect(reminderTimeError(now + 30_000, now)).toBe("That time is in the past")
    expect(reminderTimeError(now + 60_000, now)).toBe("")
    expect(reminderTimeError(new Date(2027, 10, 19, 12, 0).getTime(), now)).toBe("")
    expect(reminderTimeError(new Date(2027, 10, 19, 12, 1).getTime(), now)).toMatch(/one year/)
  })

  it("tomorrow morning is 9:00 the next day", () => {
    const now = new Date(2026, 11, 31, 22, 0).getTime()
    expect(tomorrowMorning(now)).toBe(new Date(2027, 0, 1, 9, 0).getTime())
  })
})
