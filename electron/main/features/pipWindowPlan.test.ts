// Run with `make test-ota` (node --test; Node strips the types itself).
import { test } from "node:test"
import assert from "node:assert/strict"
import {
  fitInside,
  fitToRatio,
  isPipCorner,
  needsSnap,
  normalizeRatio,
  PIP_MIN_WIDTH,
  resizeFromCorner,
} from "./pipWindowPlan.ts"

const HD = 16 / 9

test("normalizeRatio rejects unusable values", () => {
  assert.equal(normalizeRatio(HD), HD)
  assert.equal(normalizeRatio(0), null)
  assert.equal(normalizeRatio(Number.NaN), null)
  assert.equal(normalizeRatio(Infinity), null)
  assert.equal(normalizeRatio("1.7"), null)
  assert.equal(normalizeRatio(50), null)
})

test("needsSnap allows a couple of pixels of rounding", () => {
  assert.equal(needsSnap({ width: 480, height: 270 }, HD), false)
  assert.equal(needsSnap({ width: 480, height: 272 }, HD), false)
  assert.equal(needsSnap({ width: 480, height: 400 }, HD), true)
})

test("fitToRatio keeps the width when the user dragged sideways", () => {
  const out = fitToRatio({ width: 480, height: 270 }, { width: 640, height: 275 }, HD)
  assert.deepEqual(out, { width: 640, height: 360 })
})

test("fitToRatio keeps the height when the user dragged vertically", () => {
  const out = fitToRatio({ width: 480, height: 270 }, { width: 482, height: 360 }, HD)
  assert.deepEqual(out, { width: 640, height: 360 })
})

test("fitToRatio follows a new ratio with the width unchanged", () => {
  const out = fitToRatio({ width: 480, height: 270 }, { width: 480, height: 270 }, 4 / 3)
  assert.deepEqual(out, { width: 480, height: 360 })
})

test("fitToRatio never goes below the minimum width", () => {
  const out = fitToRatio({ width: 480, height: 270 }, { width: 482, height: 20 }, HD)
  assert.equal(out.width, PIP_MIN_WIDTH)
  assert.equal(out.height, Math.round(PIP_MIN_WIDTH / HD))
})

test("fitInside never exceeds the proposed size", () => {
  assert.deepEqual(fitInside({ width: 900, height: 300 }, HD), { width: 533, height: 300 })
  assert.deepEqual(fitInside({ width: 400, height: 600 }, HD), { width: 400, height: 225 })
  assert.deepEqual(fitInside({ width: 640, height: 360 }, HD), { width: 640, height: 360 })
})

test("fitInside keeps the minimum width", () => {
  assert.equal(fitInside({ width: 100, height: 40 }, HD).width, PIP_MIN_WIDTH)
})

test("resizeFromCorner grows from the bottom-right, top-left fixed", () => {
  const start = { x: 100, y: 100, width: 480, height: 270 }
  assert.deepEqual(resizeFromCorner(start, "bottom-right", 160, 10, HD), {
    x: 100,
    y: 100,
    width: 640,
    height: 360,
  })
})

test("resizeFromCorner follows the axis that moved more", () => {
  const start = { x: 0, y: 0, width: 480, height: 270 }
  // 90 px down is 160 px of width at 16:9, more than the 20 px sideways.
  assert.equal(resizeFromCorner(start, "bottom-right", 20, 90, HD).width, 640)
})

test("resizeFromCorner keeps the opposite corner for top-left drags", () => {
  const start = { x: 100, y: 100, width: 480, height: 270 }
  const out = resizeFromCorner(start, "top-left", -160, 0, HD)
  assert.deepEqual(out, { x: -60, y: 10, width: 640, height: 360 })
  assert.equal(out.x + out.width, start.x + start.width)
  assert.equal(out.y + out.height, start.y + start.height)
})

test("resizeFromCorner shrinks but not below the minimum width", () => {
  const start = { x: 0, y: 0, width: 480, height: 270 }
  assert.equal(resizeFromCorner(start, "bottom-right", -1000, 0, HD).width, PIP_MIN_WIDTH)
})

test("isPipCorner accepts only the four corners", () => {
  assert.equal(isPipCorner("bottom-right"), true)
  assert.equal(isPipCorner("middle"), false)
  assert.equal(isPipCorner(undefined), false)
})
