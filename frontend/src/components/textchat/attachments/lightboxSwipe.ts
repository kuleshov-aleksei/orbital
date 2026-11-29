/** Swipe decisions for AttachmentLightbox (touch, image not zoomed). */

export type SwipeAxis = "x" | "y"

/** Speed (px/ms) above which a short flick still counts. */
export const FLICK_SPEED = 0.5
/** Share of the stage a drag must cross to count without a flick. */
const STEP_DISTANCE = 0.2
const DISMISS_DISTANCE = 0.15
/** How far a sideways drag follows the finger past the first/last image. */
export const EDGE_RESISTANCE = 0.3

/** The axis a drag locks to once it leaves the tap slop. */
export function swipeAxis(dx: number, dy: number): SwipeAxis {
  return Math.abs(dx) > Math.abs(dy) ? "x" : "y"
}

/** True when there is an image in direction `dir` (+1 next, −1 previous); swipes don't wrap. */
export function canStep(index: number, count: number, dir: number): boolean {
  const next = index + dir
  return next >= 0 && next < count
}

/** How far the frame follows a sideways drag of `dx` (rubber band at the ends). */
export function swipeOffset(dx: number, index: number, count: number): number {
  const dir = dx < 0 ? 1 : -1
  return canStep(index, count, dir) ? dx : dx * EDGE_RESISTANCE
}

export type SwipeOutcome =
  { kind: "step"; dir: 1 | -1 } | { kind: "dismiss"; dir: 1 | -1 } | { kind: "cancel" }

/**
 * What a released swipe does. `d` is the drag offset along `axis`, `v` the finger
 * speed along it (px/ms), `size` the stage size along it. Swiping left shows the
 * next image; swiping up or down closes.
 */
export function swipeOutcome(opts: {
  axis: SwipeAxis
  d: number
  v: number
  size: number
  index: number
  count: number
}): SwipeOutcome {
  const { axis, d, v, size, index, count } = opts
  if (!d || !size) return { kind: "cancel" }
  const sign = d < 0 ? -1 : 1
  // A flick back towards the start cancels even after a long drag.
  if (Math.abs(v) > FLICK_SPEED && Math.sign(v) !== sign) return { kind: "cancel" }
  const flick = Math.abs(v) > FLICK_SPEED
  if (axis === "x") {
    const dir = sign < 0 ? 1 : -1
    if (!canStep(index, count, dir)) return { kind: "cancel" }
    return flick || Math.abs(d) > size * STEP_DISTANCE ? { kind: "step", dir } : { kind: "cancel" }
  }
  return flick || Math.abs(d) > size * DISMISS_DISTANCE
    ? { kind: "dismiss", dir: sign }
    : { kind: "cancel" }
}
