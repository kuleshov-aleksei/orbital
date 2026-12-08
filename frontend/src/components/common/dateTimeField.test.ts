import { describe, expect, it } from "vitest"
import {
  formatDate,
  formatTime,
  monthGrid,
  parseDate,
  parseDateTime,
  parseTime,
} from "./dateTimeField"

describe("dateTimeField", () => {
  it("formats as dd.MM.yyyy and HH:mm", () => {
    const ts = new Date(2026, 0, 5, 7, 3).getTime()
    expect(formatDate(ts)).toBe("05.01.2026")
    expect(formatTime(ts)).toBe("07:03")
  })

  it("parses dates strictly", () => {
    expect(parseDate("19.11.2026")).toEqual([2026, 10, 19])
    expect(parseDate("1.2.2027")).toEqual([2027, 1, 1])
    expect(parseDate("31.02.2026")).toBeNull()
    expect(parseDate("2026-11-19")).toBeNull()
    expect(parseDate("11/19/2026")).toBeNull()
  })

  it("parses 24-hour times", () => {
    expect(parseTime("9:05")).toEqual([9, 5])
    expect(parseTime("23:59")).toEqual([23, 59])
    expect(parseTime("24:00")).toBeNull()
    expect(parseTime("2:5")).toBeNull()
  })

  it("round-trips a timestamp", () => {
    const ts = new Date(2026, 11, 31, 22, 45).getTime()
    expect(parseDateTime(formatDate(ts), formatTime(ts))).toBe(ts)
    expect(parseDateTime("31.12.2026", "")).toBeNull()
  })

  it("lays out months from Monday", () => {
    // 1 Dec 2026 is a Tuesday: the grid starts on Monday 30 Nov.
    const grid = monthGrid(2026, 11)
    expect(grid).toHaveLength(42)
    expect(formatDate(grid[0].getTime())).toBe("30.11.2026")
    expect(formatDate(grid[1].getTime())).toBe("01.12.2026")
  })
})
