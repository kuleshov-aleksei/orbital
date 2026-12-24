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

const shell = vi.hoisted(() => ({ electron: false }))
vi.mock("@/services/electron", async (original) => ({
  ...(await original<typeof import("@/services/electron")>()),
  isElectron: () => shell.electron,
}))

import { useOtaStore } from "./ota"
import { useAttachmentsStore, type ComposerUpload } from "./attachments"
import { useModalStore } from "./modal"
import { useRoomStore } from "./room"
import { useThemeEditorStore } from "./themeEditor"

// test-setup.ts stubs document/window with no-op listeners: capture the store's.
const listeners = new Map<string, () => void>()

beforeEach(() => {
  setActivePinia(createPinia())
  vi.useFakeTimers()
  shell.electron = false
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

  it("leaves a bundle that is waiting at page load alone outside the desktop app", async () => {
    otaMock.pendingVersion.mockResolvedValueOnce("1.9.0")
    await useOtaStore().start()
    expect(otaMock.apply).not.toHaveBeenCalled()
  })

  it("a refused build still updates over unsent attachments, but not in a call", async () => {
    const ota = useOtaStore()
    ota.setReady("1.9.0")
    useAttachmentsStore().uploads.push({ status: "done" } as ComposerUpload)
    expect(await ota.apply()).toBe(false)
    useRoomStore().setActiveRoom("20261110145113MiTbtB")
    expect(await ota.apply(true)).toBe(false)
    useRoomStore().setActiveRoom(null)
    expect(await ota.apply(true)).toBe(true)
  })

  describe("desktop", () => {
    beforeEach(() => {
      shell.electron = true
    })

    it("applies a bundle that is already waiting when the page loads", async () => {
      otaMock.pendingVersion.mockResolvedValueOnce("1.9.0")
      await useOtaStore().start()
      expect(otaMock.apply).toHaveBeenCalledTimes(1)
    })

    it("applies once the user pauses for 5 seconds", async () => {
      const ota = useOtaStore()
      await ota.start()
      ota.setReady("1.9.0")

      for (let i = 0; i < 5; i++) {
        await vi.advanceTimersByTimeAsync(3 * 1000)
        listeners.get("pointerdown")?.()
      }
      expect(otaMock.apply).not.toHaveBeenCalled()

      await vi.advanceTimersByTimeAsync(7 * 1000)
      expect(otaMock.apply).toHaveBeenCalledTimes(1)
    })

    it("waits for a dialog, but only until the app is idle", async () => {
      const ota = useOtaStore()
      await ota.start()
      ota.setReady("1.9.0")
      useModalStore().activeModal = "userSettings"

      await vi.advanceTimersByTimeAsync(110 * 1000)
      expect(otaMock.apply).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(12 * 1000)
      expect(otaMock.apply).toHaveBeenCalledTimes(1)
    })

    it("waits for a call and for unsent attachments, however long", async () => {
      const ota = useOtaStore()
      await ota.start()
      ota.setReady("1.9.0")
      const attachments = useAttachmentsStore()
      attachments.uploads.push({ status: "uploading" } as ComposerUpload)
      useRoomStore().setActiveRoom("20261110145113MiTbtB")

      await vi.advanceTimersByTimeAsync(3 * 60 * 1000)
      useRoomStore().setActiveRoom(null)
      await vi.advanceTimersByTimeAsync(3 * 60 * 1000)
      expect(otaMock.apply).not.toHaveBeenCalled()

      attachments.uploads.splice(0)
      await vi.advanceTimersByTimeAsync(2 * 1000)
      expect(otaMock.apply).toHaveBeenCalledTimes(1)
    })
  })
})
