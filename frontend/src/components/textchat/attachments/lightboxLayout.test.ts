import { describe, expect, it } from "vitest"
import { FRAME_MARGIN, SLIDE_GAP, fitFrame, slideDuration, slidePitch } from "./lightboxLayout"

describe("lightbox layout", () => {
  it("waits for the stage to be measured", () => {
    expect(fitFrame({ w: 0, h: 0 }, { w: 100, h: 100 })).toBeNull()
  })

  it("fills the stage when the image size is unknown", () => {
    expect(fitFrame({ w: 400, h: 800 }, null)).toEqual({
      left: FRAME_MARGIN,
      top: FRAME_MARGIN,
      width: 400 - 2 * FRAME_MARGIN,
      height: 800 - 2 * FRAME_MARGIN,
      exact: false,
    })
  })

  it("fits a large image and centres it", () => {
    const f = fitFrame({ w: 432, h: 800 }, { w: 4000, h: 2000 })!
    expect(f.exact).toBe(true)
    expect(f.width).toBeCloseTo(400)
    expect(f.height).toBeCloseTo(200)
    expect(f.left).toBeCloseTo(16)
    expect(f.top).toBeCloseTo(300)
  })

  it("never upscales a small image", () => {
    const f = fitFrame({ w: 400, h: 800 }, { w: 100, h: 50 })!
    expect(f.width).toBe(100)
    expect(f.height).toBe(50)
    expect(f.left).toBe(150)
  })

  it("spaces slides a stage width plus the gap apart", () => {
    expect(slidePitch(400)).toBe(400 + SLIDE_GAP)
  })

  it("finishes a fast flick sooner than a slow release, within bounds", () => {
    expect(slideDuration(300, 3)).toBeLessThan(slideDuration(300, 0))
    expect(slideDuration(1000, 0)).toBe(260)
    expect(slideDuration(10, 5)).toBe(120)
  })
})
