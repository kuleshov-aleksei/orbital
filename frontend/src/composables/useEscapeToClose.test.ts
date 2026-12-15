import { describe, expect, it, vi } from "vitest"
import { effectScope, nextTick, ref } from "vue"
import { useEscapeToClose } from "./useEscapeToClose"

function keydown(key: string, prevented = false): Event {
  const e = new Event("keydown", { cancelable: true })
  Object.defineProperty(e, "key", { value: key })
  if (prevented) e.preventDefault()
  return e
}

function setup(initiallyOpen: boolean) {
  const target = new EventTarget()
  const open = ref(initiallyOpen)
  const close = vi.fn(() => (open.value = false))
  const scope = effectScope()
  scope.run(() => useEscapeToClose(() => open.value, close, target))
  return { target, open, close, scope }
}

describe("useEscapeToClose", () => {
  it("closes an open menu on Escape and consumes the key", async () => {
    const { target, close } = setup(true)
    const e = keydown("Escape")
    target.dispatchEvent(e)
    expect(close).toHaveBeenCalledOnce()
    expect(e.defaultPrevented).toBe(true)
  })

  it("ignores other keys, closed menus and keys handled already", async () => {
    const { target, open, close } = setup(false)
    target.dispatchEvent(keydown("Escape"))
    open.value = true
    await nextTick()
    target.dispatchEvent(keydown("Enter"))
    target.dispatchEvent(keydown("Escape", true))
    expect(close).not.toHaveBeenCalled()
  })

  it("listens again after reopening and stops when the scope ends", async () => {
    const { target, open, close, scope } = setup(true)
    target.dispatchEvent(keydown("Escape"))
    await nextTick()
    const second = keydown("Escape")
    target.dispatchEvent(second)
    expect(second.defaultPrevented).toBe(false)
    open.value = true
    await nextTick()
    target.dispatchEvent(keydown("Escape"))
    expect(close).toHaveBeenCalledTimes(2)
    open.value = true
    await nextTick()
    scope.stop()
    target.dispatchEvent(keydown("Escape"))
    expect(close).toHaveBeenCalledTimes(2)
  })
})
