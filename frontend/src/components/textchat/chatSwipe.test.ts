import { describe, expect, it, vi } from "vitest"
import {
  REPLY_MAX,
  REPLY_TRIGGER,
  backOutcome,
  createSwipeTracker,
  replyFires,
  replyOffset,
  swipeBlocked,
  swipeDirection,
  type SwipePointerEvent,
} from "./chatSwipe"

function touch(x: number, y = 0, extra: Partial<SwipePointerEvent> = {}): SwipePointerEvent {
  return {
    pointerId: 1,
    pointerType: "touch",
    button: 0,
    clientX: x,
    clientY: y,
    target: null,
    ...extra,
  }
}

describe("chat swipes", () => {
  it("locks the direction once out of the slop", () => {
    expect(swipeDirection(5, 2)).toBeNull()
    expect(swipeDirection(20, 5)).toBe("back")
    expect(swipeDirection(-20, 5)).toBe("reply")
    expect(swipeDirection(5, 20)).toBe("none")
    expect(swipeDirection(12, -12)).toBe("none")
  })

  it("follows the finger, then resists, for a reply", () => {
    expect(replyOffset(30)).toBe(-0)
    expect(replyOffset(-40)).toBe(-40)
    expect(replyOffset(-REPLY_TRIGGER)).toBe(-REPLY_TRIGGER)
    expect(replyOffset(-(REPLY_TRIGGER + 10))).toBeCloseTo(-(REPLY_TRIGGER + 3))
    expect(replyOffset(-1000)).toBe(-REPLY_MAX)
    expect(replyFires(-(REPLY_TRIGGER - 1))).toBe(false)
    expect(replyFires(-REPLY_TRIGGER)).toBe(true)
  })

  it("closes on a long drag or a flick, cancels a flick back", () => {
    const width = 400
    expect(backOutcome({ dx: 100, v: 0, width })).toBe("cancel")
    expect(backOutcome({ dx: 150, v: 0, width })).toBe("close")
    expect(backOutcome({ dx: 40, v: 1, width })).toBe("close")
    expect(backOutcome({ dx: 300, v: -1, width })).toBe("cancel")
    expect(backOutcome({ dx: -50, v: 1, width })).toBe("cancel")
  })

  it("leaves inputs and opted-out elements alone", () => {
    const el = (match: boolean) => ({ closest: () => (match ? {} : null) })
    expect(swipeBlocked(el(true) as unknown as EventTarget)).toBe(true)
    expect(swipeBlocked(el(false) as unknown as EventTarget)).toBe(false)
    expect(swipeBlocked(null)).toBe(false)
  })
})

describe("swipe tracker", () => {
  function setup(want: "back" | "reply", enabled = true) {
    let t = 0
    const calls = { start: vi.fn(), move: vi.fn(), end: vi.fn(), cancel: vi.fn() }
    const tracker = createSwipeTracker({
      want,
      enabled: () => enabled,
      onStart: calls.start,
      onMove: calls.move,
      onEnd: calls.end,
      onCancel: calls.cancel,
      now: () => t,
    })
    return { tracker, calls, tick: (ms: number) => (t += ms) }
  }

  it("reports a drag in its own direction", () => {
    const { tracker, calls, tick } = setup("back")
    tracker.onPointerdown(touch(0))
    tick(10)
    tracker.onPointermove(touch(5))
    expect(calls.start).not.toHaveBeenCalled()
    tick(10)
    tracker.onPointermove(touch(30))
    expect(calls.start).toHaveBeenCalledOnce()
    expect(calls.move).toHaveBeenLastCalledWith(30)
    tracker.onPointerup(touch(30))
    expect(calls.end).toHaveBeenCalledWith(30, expect.any(Number))
  })

  it("ignores the other direction and vertical scrolls", () => {
    const back = setup("back")
    back.tracker.onPointerdown(touch(100))
    back.tick(10)
    back.tracker.onPointermove(touch(70))
    back.tracker.onPointerup(touch(60))
    expect(back.calls.move).not.toHaveBeenCalled()
    expect(back.calls.end).not.toHaveBeenCalled()

    const reply = setup("reply")
    reply.tracker.onPointerdown(touch(100, 0))
    reply.tick(10)
    reply.tracker.onPointermove(touch(95, 40))
    reply.tracker.onPointermove(touch(40, 40))
    expect(reply.calls.move).not.toHaveBeenCalled()
  })

  it("ignores mouse input and disabled states", () => {
    const mouse = setup("reply")
    mouse.tracker.onPointerdown(touch(100, 0, { pointerType: "mouse" }))
    mouse.tracker.onPointermove(touch(20))
    expect(mouse.calls.move).not.toHaveBeenCalled()

    const off = setup("reply", false)
    off.tracker.onPointerdown(touch(100))
    off.tracker.onPointermove(touch(20))
    expect(off.calls.move).not.toHaveBeenCalled()
  })

  it("reports a cancel only for a locked swipe", () => {
    const { tracker, calls, tick } = setup("reply")
    tracker.onPointerdown(touch(100))
    tracker.onPointercancel(touch(100))
    expect(calls.cancel).not.toHaveBeenCalled()
    tracker.onPointerdown(touch(100))
    tick(10)
    tracker.onPointermove(touch(50))
    tracker.onPointercancel(touch(50))
    expect(calls.cancel).toHaveBeenCalledOnce()
  })

  it("swallows the click after a swipe", () => {
    const { tracker, tick } = setup("back")
    tracker.onPointerdown(touch(0))
    tick(10)
    tracker.onPointermove(touch(50))
    tracker.onPointerup(touch(50))
    const click = { preventDefault: vi.fn(), stopPropagation: vi.fn() }
    tracker.onClickCapture(click as unknown as Event)
    expect(click.preventDefault).toHaveBeenCalled()
  })

  it("measures a flick and drops it when the finger stopped", () => {
    const fast = setup("back")
    fast.tracker.onPointerdown(touch(0))
    for (let x = 20; x <= 100; x += 20) {
      fast.tick(16)
      fast.tracker.onPointermove(touch(x))
    }
    fast.tracker.onPointerup(touch(100))
    expect(fast.calls.end.mock.calls[0][1]).toBeGreaterThan(0.5)

    const slow = setup("back")
    slow.tracker.onPointerdown(touch(0))
    slow.tick(16)
    slow.tracker.onPointermove(touch(100))
    slow.tick(300)
    slow.tracker.onPointerup(touch(100))
    expect(slow.calls.end.mock.calls[0][1]).toBe(0)
  })
})
