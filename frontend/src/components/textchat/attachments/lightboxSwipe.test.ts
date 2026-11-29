import { describe, expect, it } from "vitest"
import { EDGE_RESISTANCE, swipeAxis, swipeOffset, swipeOutcome } from "./lightboxSwipe"

describe("lightbox swipes", () => {
  it("locks to the dominant axis", () => {
    expect(swipeAxis(20, 5)).toBe("x")
    expect(swipeAxis(-3, -15)).toBe("y")
  })

  it("rubber-bands past the first and last image", () => {
    expect(swipeOffset(-100, 0, 3)).toBe(-100)
    expect(swipeOffset(100, 0, 3)).toBe(100 * EDGE_RESISTANCE)
    expect(swipeOffset(-100, 2, 3)).toBe(-100 * EDGE_RESISTANCE)
    expect(swipeOffset(-100, 0, 1)).toBe(-100 * EDGE_RESISTANCE)
  })

  it("steps on a long drag or a flick, never past the ends", () => {
    const base = { axis: "x" as const, size: 400, index: 1, count: 3 }
    expect(swipeOutcome({ ...base, d: -120, v: 0 })).toEqual({ kind: "step", dir: 1 })
    expect(swipeOutcome({ ...base, d: 120, v: 0 })).toEqual({ kind: "step", dir: -1 })
    expect(swipeOutcome({ ...base, d: -30, v: -1 })).toEqual({ kind: "step", dir: 1 })
    expect(swipeOutcome({ ...base, d: -30, v: 0 })).toEqual({ kind: "cancel" })
    expect(swipeOutcome({ ...base, index: 2, d: -200, v: -1 })).toEqual({ kind: "cancel" })
    expect(swipeOutcome({ ...base, index: 0, d: 200, v: 1 })).toEqual({ kind: "cancel" })
  })

  it("dismisses up or down, unless flicked back", () => {
    const base = { axis: "y" as const, size: 800, index: 0, count: 1 }
    expect(swipeOutcome({ ...base, d: 150, v: 0 })).toEqual({ kind: "dismiss", dir: 1 })
    expect(swipeOutcome({ ...base, d: -150, v: 0 })).toEqual({ kind: "dismiss", dir: -1 })
    expect(swipeOutcome({ ...base, d: 40, v: 0.8 })).toEqual({ kind: "dismiss", dir: 1 })
    expect(swipeOutcome({ ...base, d: 40, v: 0 })).toEqual({ kind: "cancel" })
    expect(swipeOutcome({ ...base, d: 300, v: -0.8 })).toEqual({ kind: "cancel" })
  })
})
