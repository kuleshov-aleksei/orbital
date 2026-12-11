import { describe, expect, it, vi } from "vitest"
import { nextTick, ref } from "vue"
import type { Router } from "vue-router"
import { installWebBack } from "./useWebBack"

/**
 * A minimal browser history (entries + index) and a router pushing into it,
 * the way vue-router does: `state` lands in history.state, back() pops with
 * an asynchronous popstate.
 */
function fakeBrowser() {
  const target = new EventTarget() as EventTarget & { history: { state: unknown } }
  const entries: Array<Record<string, unknown> | null> = [{ position: 0 }]
  let index = 0
  Object.defineProperty(target, "history", {
    value: {
      get state() {
        return entries[index]
      },
    },
  })
  const pop = (delta: number) => {
    index += delta
    queueMicrotask(() => target.dispatchEvent(new Event("popstate")))
  }
  const router = {
    currentRoute: ref({ fullPath: "/", name: "home" }),
    push: vi.fn(async (to: { state?: Record<string, unknown> }) => {
      entries.splice(index + 1)
      entries.push({ position: index + 1, ...to.state })
      index++
    }),
    back: vi.fn(() => pop(-1)),
  }
  const flush = async () => {
    for (let i = 0; i < 5; i++) {
      await Promise.resolve()
      await nextTick()
    }
  }
  return {
    target: target as unknown as Window,
    router: router as unknown as Router & typeof router,
    entries,
    index: () => index,
    /** The system back gesture. */
    pressBack: () => pop(-1),
    flush,
  }
}

describe("installWebBack", () => {
  it("does nothing while there is no in-app step", async () => {
    const b = fakeBrowser()
    const back = vi.fn()
    installWebBack({ router: b.router, target: b.target, canStepBack: () => false, back })
    await b.flush()
    expect(b.router.push).not.toHaveBeenCalled()
  })

  it("arms a sentinel entry and runs a step instead of leaving", async () => {
    const b = fakeBrowser()
    const inRoom = ref(true)
    const back = vi.fn(() => (inRoom.value = false))
    installWebBack({ router: b.router, target: b.target, canStepBack: () => inRoom.value, back })
    await b.flush()
    expect(b.router.push).toHaveBeenCalledWith(
      expect.objectContaining({ path: "/", force: true, state: { orbitalBack: true } }),
    )
    expect(b.index()).toBe(1)

    b.pressBack()
    await b.flush()
    expect(back).toHaveBeenCalledOnce()
    expect(b.index()).toBe(0)
    // No step left: no new sentinel, the next back leaves the app.
    expect(b.router.push).toHaveBeenCalledOnce()
  })

  it("re-arms while steps remain", async () => {
    const b = fakeBrowser()
    const steps = ref(2)
    const back = vi.fn(() => steps.value--)
    installWebBack({ router: b.router, target: b.target, canStepBack: () => steps.value > 0, back })
    await b.flush()

    b.pressBack()
    await b.flush()
    expect(back).toHaveBeenCalledTimes(1)
    expect(b.index()).toBe(1)

    b.pressBack()
    await b.flush()
    expect(back).toHaveBeenCalledTimes(2)
    expect(b.index()).toBe(0)
    expect(b.router.push).toHaveBeenCalledTimes(2)
  })

  it("pops the sentinel without a step when the UI closes the last step", async () => {
    const b = fakeBrowser()
    const inRoom = ref(true)
    const back = vi.fn()
    installWebBack({ router: b.router, target: b.target, canStepBack: () => inRoom.value, back })
    await b.flush()
    expect(b.index()).toBe(1)

    inRoom.value = false // header back arrow
    await b.flush()
    expect(b.router.back).toHaveBeenCalledOnce()
    expect(b.index()).toBe(0)
    expect(back).not.toHaveBeenCalled()
  })

  it("leaves the sentinel alone when another route sits on top", async () => {
    const b = fakeBrowser()
    const inRoom = ref(true)
    installWebBack({
      router: b.router,
      target: b.target,
      canStepBack: () => inRoom.value,
      back: vi.fn(),
    })
    await b.flush()

    // router.push("/admin"): a plain entry on top of the sentinel.
    await b.router.push({})
    inRoom.value = false
    await b.flush()
    expect(b.router.back).not.toHaveBeenCalled()
  })

  it("stops listening after cleanup", async () => {
    const b = fakeBrowser()
    const back = vi.fn()
    const cleanup = installWebBack({
      router: b.router,
      target: b.target,
      canStepBack: () => true,
      back,
    })
    await b.flush()
    cleanup()
    b.pressBack()
    await b.flush()
    expect(back).not.toHaveBeenCalled()
  })
})
