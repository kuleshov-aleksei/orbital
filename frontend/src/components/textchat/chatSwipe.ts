/**
 * Touch swipes in a text channel (mobile):
 * - left → right anywhere: back to the channel list (the chat follows the finger);
 * - right → left on a message: reply to it.
 * Both listen to the same touch; the direction locks once, so only one acts.
 */
import { FLICK_SPEED } from "./attachments/lightboxSwipe"

/** Finger movement (px) before a swipe picks its direction. */
export const SLOP = 10
/** Leftward drag (px) that triggers a reply. */
export const REPLY_TRIGGER = 64
/** Furthest the message follows the finger (px). */
export const REPLY_MAX = 96
/** Share of the screen a back swipe must cross without a flick. */
const BACK_DISTANCE = 0.35

export type SwipeDirection = "back" | "reply" | "none"

/** The direction a drag locks to once it leaves the slop; null while undecided. */
export function swipeDirection(dx: number, dy: number): SwipeDirection | null {
  if (Math.hypot(dx, dy) < SLOP) return null
  if (Math.abs(dx) <= Math.abs(dy)) return "none"
  return dx > 0 ? "back" : "reply"
}

/** How far (negative px) a message follows a leftward drag of `dx`. */
export function replyOffset(dx: number): number {
  const d = Math.max(0, -dx)
  const shown = d <= REPLY_TRIGGER ? d : REPLY_TRIGGER + (d - REPLY_TRIGGER) * 0.3
  return -Math.min(shown, REPLY_MAX)
}

export function replyFires(dx: number): boolean {
  return -dx >= REPLY_TRIGGER
}

/** What a released back swipe does. `v` is the finger speed (px/ms, + = right). */
export function backOutcome(opts: { dx: number; v: number; width: number }): "close" | "cancel" {
  const { dx, v, width } = opts
  if (dx <= 0 || !width) return "cancel"
  // A flick back to the left cancels even after a long drag.
  if (v < -FLICK_SPEED) return "cancel"
  return v > FLICK_SPEED || dx > width * BACK_DISTANCE ? "close" : "cancel"
}

/** Elements that keep their own horizontal touch behaviour. */
const BLOCKED = "textarea, input, select, video, audio, [contenteditable], [data-no-swipe]"

export function swipeBlocked(target: EventTarget | null): boolean {
  const el = target as Element | null
  return typeof el?.closest === "function" && el.closest(BLOCKED) !== null
}

/** Minimal pointer event shape, so the tracker is testable without a DOM. */
export interface SwipePointerEvent {
  pointerId: number
  pointerType: string
  button: number
  isPrimary?: boolean
  clientX: number
  clientY: number
  target: EventTarget | null
}

export interface SwipeTrackerOptions {
  /** The direction this listener handles; others are ignored. */
  want: Exclude<SwipeDirection, "none">
  /** Return false to ignore a touch (checked on pointerdown). */
  enabled: () => boolean
  /** The drag locked to `want`. */
  onStart?: () => void
  /** Horizontal offset from the start (px). */
  onMove: (dx: number) => void
  /** Finger lifted. `v` is the recent horizontal speed (px/ms). */
  onEnd: (dx: number, v: number) => void
  /** The browser took the touch over (or it was aborted). */
  onCancel: () => void
  now?: () => number
}

/**
 * Tracks one touch and reports it only once it locks to `want`.
 * Bind `@pointerdown`, `@pointermove`, `@pointerup`, `@pointercancel` and
 * `@click.capture` (swallows the click after a swipe).
 */
export function createSwipeTracker(opts: SwipeTrackerOptions) {
  const now = opts.now ?? (() => performance.now())
  let g: {
    id: number
    x: number
    y: number
    dir: SwipeDirection | null
    lastX: number
    at: number
    v: number
  } | null = null
  let suppressClick = false

  function onPointerdown(e: SwipePointerEvent) {
    g = null
    suppressClick = false
    if (e.pointerType !== "touch" || e.button !== 0 || e.isPrimary === false) return
    if (!opts.enabled() || swipeBlocked(e.target)) return
    g = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      dir: null,
      lastX: e.clientX,
      at: now(),
      v: 0,
    }
  }

  function onPointermove(e: SwipePointerEvent) {
    if (!g || e.pointerId !== g.id) return
    const dx = e.clientX - g.x
    const t = now()
    const dt = t - g.at
    if (dt > 0) {
      // Smoothed, so one jittery frame at release doesn't decide the flick.
      g.v = 0.6 * ((e.clientX - g.lastX) / dt) + 0.4 * g.v
      g.lastX = e.clientX
      g.at = t
    }
    if (g.dir === null) {
      g.dir = swipeDirection(dx, e.clientY - g.y)
      if (g.dir === null) return
      if (g.dir !== opts.want) {
        g = null
        return
      }
      opts.onStart?.()
    }
    opts.onMove(dx)
  }

  function onPointerup(e: SwipePointerEvent) {
    if (!g || e.pointerId !== g.id) return
    const done = g
    g = null
    if (done.dir !== opts.want) return
    suppressClick = true
    // A finger that stopped before lifting is no flick.
    const v = now() - done.at > 80 ? 0 : done.v
    opts.onEnd(e.clientX - done.x, v)
  }

  function onPointercancel(e: SwipePointerEvent) {
    if (!g || e.pointerId !== g.id) return
    const locked = g.dir === opts.want
    g = null
    if (locked) opts.onCancel()
  }

  function onClickCapture(e: Event) {
    if (!suppressClick) return
    suppressClick = false
    e.preventDefault()
    e.stopPropagation()
  }

  /** Drops the touch in progress without reporting it. */
  function reset() {
    g = null
  }

  return { onPointerdown, onPointermove, onPointerup, onPointercancel, onClickCapture, reset }
}
