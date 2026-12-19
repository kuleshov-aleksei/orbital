import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createPinia, setActivePinia } from "pinia"

const otaMock = vi.hoisted(() => ({
  otaSupported: vi.fn(() => true),
  confirmBoot: vi.fn(async () => {}),
  pendingVersion: vi.fn(async (): Promise<string | null> => null),
  onReady: vi.fn(),
  apply: vi.fn(async () => true),
}))
vi.mock("@/services/ota", () => otaMock)

import { useOtaStore } from "./ota"
import { useRoomStore } from "./room"
import { useThemeEditorStore } from "./themeEditor"

// test-setup.ts stubs document/window with no-op listeners: capture the store's.
const listeners = new Map<string, () => void>()

beforeEach(() => {
  setActivePinia(createPinia())
  vi.useFakeTimers()
  listeners.clear()
  const capture = (type: string, fn: EventListenerOrEventListenerObject) => {
    listeners.set(type, fn as () => void)
  }
  vi.spyOn(document, "addEventListener").mockImplementation(capture)
  vi.spyOn(window, "addEventListener").mockImplementation(capture)
})

afterEach(() => {
  useOtaStore().stop()
  ;(document as { hidden: boolean }).hidden = false
  vi.useRealTimers()
  vi.clearAllMocks()
  vi.restoreAllMocks()
})

function setHidden(hidden: boolean): void {
  ;(document as { hidden: boolean }).hidden = hidden
  listeners.get("visibilitychange")?.()
}

describe("ota store", () => {
  it("confirms the boot and picks up a bundle downloaded earlier", async () => {
    otaMock.pendingVersion.mockResolvedValueOnce("1.9.0")
    const ota = useOtaStore()
    await ota.start()
    expect(otaMock.confirmBoot).toHaveBeenCalled()
    expect(ota.readyVersion).toBe("1.9.0")
  })

  it("does nothing on shells without OTA", async () => {
    otaMock.otaSupported.mockReturnValueOnce(false)
    await useOtaStore().start()
    expect(otaMock.confirmBoot).not.toHaveBeenCalled()
  })

  it("never applies during a call", async () => {
    const ota = useOtaStore()
    ota.setReady("1.9.0")
    useRoomStore().setActiveRoom("20261110145113MiTbtB")
    expect(await ota.apply()).toBe(false)
    expect(otaMock.apply).not.toHaveBeenCalled()
  })

  it("applies by itself after 2 idle minutes, but not in a call", async () => {
    const ota = useOtaStore()
    await ota.start()
    ota.setReady("1.9.0")

    await vi.advanceTimersByTimeAsync(60 * 1000)
    expect(otaMock.apply).not.toHaveBeenCalled()

    useRoomStore().setActiveRoom("20261110145113MiTbtB")
    await vi.advanceTimersByTimeAsync(3 * 60 * 1000)
    expect(otaMock.apply).not.toHaveBeenCalled()

    useRoomStore().setActiveRoom(null)
    await vi.advanceTimersByTimeAsync(15 * 1000)
    expect(otaMock.apply).toHaveBeenCalledTimes(1)
  })

  it("does not count idle time while the user keeps interacting", async () => {
    const ota = useOtaStore()
    await ota.start()
    ota.setReady("1.9.0")

    for (let i = 0; i < 4; i++) {
      await vi.advanceTimersByTimeAsync(60 * 1000)
      listeners.get("keydown")?.()
    }
    expect(otaMock.apply).not.toHaveBeenCalled()
  })

  it("applies at once when the app goes to the background", async () => {
    const ota = useOtaStore()
    await ota.start()
    ota.setReady("1.9.0")

    setHidden(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(otaMock.apply).toHaveBeenCalledTimes(1)
  })

  it("hidden during a call: applies once the call ends", async () => {
    const ota = useOtaStore()
    await ota.start()
    ota.setReady("1.9.0")

    useRoomStore().setActiveRoom("20261110145113MiTbtB")
    setHidden(true)
    await vi.advanceTimersByTimeAsync(30 * 1000)
    expect(otaMock.apply).not.toHaveBeenCalled()

    useRoomStore().setActiveRoom(null)
    await vi.advanceTimersByTimeAsync(15 * 1000)
    expect(otaMock.apply).toHaveBeenCalledTimes(1)
  })

  it("does not apply by itself while theme edits are unsaved", async () => {
    const ota = useOtaStore()
    await ota.start()
    ota.setReady("1.9.0")

    useThemeEditorStore().setUnsaved("editor-1", true)
    setHidden(true)
    await vi.advanceTimersByTimeAsync(3 * 60 * 1000)
    expect(otaMock.apply).not.toHaveBeenCalled()

    useThemeEditorStore().setUnsaved("editor-1", false)
    await vi.advanceTimersByTimeAsync(15 * 1000)
    expect(otaMock.apply).toHaveBeenCalledTimes(1)
  })
})
