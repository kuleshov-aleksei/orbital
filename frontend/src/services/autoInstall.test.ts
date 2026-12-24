import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createPinia, setActivePinia } from "pinia"

const installUpdate = vi.hoisted(() => vi.fn())
vi.mock("@/services/electron", async (original) => ({
  ...(await original<typeof import("@/services/electron")>()),
  installUpdate,
}))

import {
  cancelAutoInstall,
  INSTALL_DELAY_MS,
  INSTALL_TIMEOUT_MS,
  startAutoInstall,
} from "./autoInstall"
import { useRoomStore } from "@/stores/room"

const setState = vi.fn()

beforeEach(() => {
  setActivePinia(createPinia())
  vi.useFakeTimers()
  setState.mockClear()
  installUpdate.mockClear()
})
afterEach(() => {
  cancelAutoInstall()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe("startAutoInstall", () => {
  it("announces the restart, then installs", () => {
    startAutoInstall("3.21.0", setState)
    expect(setState).toHaveBeenLastCalledWith("installing")
    expect(installUpdate).not.toHaveBeenCalled()
    vi.advanceTimersByTime(INSTALL_DELAY_MS)
    expect(installUpdate).toHaveBeenCalledTimes(1)
  })

  it("tries a version only once, so a failed install can't loop", () => {
    startAutoInstall("3.21.0", setState)
    vi.advanceTimersByTime(INSTALL_DELAY_MS)

    startAutoInstall("3.21.0", setState) // the app came back on the old version
    vi.advanceTimersByTime(INSTALL_DELAY_MS)
    expect(setState).toHaveBeenLastCalledWith("ready")
    expect(installUpdate).toHaveBeenCalledTimes(1)

    startAutoInstall("3.22.0", setState)
    vi.advanceTimersByTime(INSTALL_DELAY_MS)
    expect(installUpdate).toHaveBeenCalledTimes(2)
  })

  it("waits for a call, including one that starts during the countdown", () => {
    startAutoInstall("3.21.0", setState)
    vi.advanceTimersByTime(INSTALL_DELAY_MS - 1)
    useRoomStore().setActiveRoom("20261110145113MiTbtB")
    vi.advanceTimersByTime(60_000)
    expect(setState).toHaveBeenLastCalledWith("ready")
    expect(installUpdate).not.toHaveBeenCalled()

    useRoomStore().setActiveRoom(null)
    vi.advanceTimersByTime(INSTALL_DELAY_MS)
    expect(installUpdate).toHaveBeenCalledTimes(1)
  })

  it("leaves it to the button when storage is unavailable", () => {
    vi.spyOn(localStorage, "setItem").mockImplementation(() => {
      throw new Error("blocked")
    })
    startAutoInstall("3.21.0", setState)
    vi.advanceTimersByTime(INSTALL_DELAY_MS)
    expect(installUpdate).not.toHaveBeenCalled()
    expect(setState).toHaveBeenLastCalledWith("ready")
  })

  it("offers the button when the app doesn't quit, unless an error cancelled it", () => {
    startAutoInstall("3.21.0", setState)
    vi.advanceTimersByTime(INSTALL_DELAY_MS + INSTALL_TIMEOUT_MS)
    expect(setState).toHaveBeenLastCalledWith("ready")

    startAutoInstall("3.22.0", setState)
    vi.advanceTimersByTime(INSTALL_DELAY_MS)
    cancelAutoInstall()
    vi.advanceTimersByTime(INSTALL_TIMEOUT_MS)
    expect(setState).toHaveBeenLastCalledWith("installing")
  })
})
