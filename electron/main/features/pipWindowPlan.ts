// Pure sizing rules for the picture-in-picture window (features/pipWindow.ts).
// No Electron imports so `node --test` can run them.

export interface Size {
  width: number
  height: number
}

/** Smallest PiP content size; keeps the close button usable. */
export const PIP_MIN_WIDTH = 160

/** Content sizes within this many pixels of the ratio count as right. */
export const PIP_TOLERANCE_PX = 2

/** A usable aspect ratio, or null (zero, NaN, absurd values from a 0×0 video). */
export function normalizeRatio(ratio: unknown): number | null {
  if (typeof ratio !== "number" || !Number.isFinite(ratio)) return null
  if (ratio < 0.1 || ratio > 10) return null
  return ratio
}

/** Whether `size` is off `ratio` by more than the tolerance. */
export function needsSnap(size: Size, ratio: number): boolean {
  return Math.abs(Math.round(size.width / ratio) - size.height) > PIP_TOLERANCE_PX
}

/**
 * The content size with `ratio` closest to what the user dragged to: keeps the
 * side that changed most since `previous` (both if neither changed: width wins),
 * never below the minimum width.
 */
export function fitToRatio(previous: Size, next: Size, ratio: number): Size {
  const keepWidth =
    Math.abs(next.width - previous.width) >= Math.abs(next.height - previous.height)
  let width = keepWidth ? next.width : Math.round(next.height * ratio)
  width = Math.max(PIP_MIN_WIDTH, width)
  return { width, height: Math.round(width / ratio) }
}

/**
 * The largest size with `ratio` that fits inside `proposed`. During an interactive
 * resize Wayland lets a client commit at most the size the compositor proposed, so
 * growing past it makes the two fight (the window jumps). GTK does the same.
 */
export function fitInside(proposed: Size, ratio: number): Size {
  let width = Math.min(proposed.width, Math.round(proposed.height * ratio))
  width = Math.max(PIP_MIN_WIDTH, width)
  return { width, height: Math.round(width / ratio) }
}

export interface Rect extends Size {
  x: number
  y: number
}

export type PipCorner = "top-left" | "top-right" | "bottom-left" | "bottom-right"

export function isPipCorner(value: unknown): value is PipCorner {
  return (
    value === "top-left" || value === "top-right" || value === "bottom-left" || value === "bottom-right"
  )
}

/**
 * Bounds after dragging `corner` by (dx, dy) from `start`, at `ratio`. The axis that
 * moved more decides the size; the opposite corner stays where it was.
 */
export function resizeFromCorner(
  start: Rect,
  corner: PipCorner,
  dx: number,
  dy: number,
  ratio: number,
): Rect {
  const left = corner.endsWith("left")
  const top = corner.startsWith("top")
  const widthFromX = start.width + (left ? -dx : dx)
  const widthFromY = (start.height + (top ? -dy : dy)) * ratio
  const dominant =
    Math.abs(widthFromX - start.width) >= Math.abs(widthFromY - start.width) ? widthFromX : widthFromY
  const width = Math.max(PIP_MIN_WIDTH, Math.round(dominant))
  const height = Math.round(width / ratio)
  return {
    x: left ? start.x + start.width - width : start.x,
    y: top ? start.y + start.height - height : start.y,
    width,
    height,
  }
}
