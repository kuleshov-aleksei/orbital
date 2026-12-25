import { beforeEach, describe, expect, it } from "vitest"
import { createPinia, setActivePinia } from "pinia"
import { nextTick } from "vue"
import { useCallStore } from "./call"

beforeEach(() => {
  localStorage.clear()
  setActivePinia(createPinia())
})

describe("deafen / mute invariants", () => {
  it("auto-mutes on deafen and restores the previous unmuted state on undeafen", () => {
    const call = useCallStore()

    call.setDeafened(true)
    expect(call.isDeafened).toBe(true)
    expect(call.isMuted).toBe(true)

    call.setDeafened(false)
    expect(call.isDeafened).toBe(false)
    expect(call.isMuted).toBe(false)
  })

  it("keeps a manual mute across deafen → undeafen", () => {
    const call = useCallStore()

    call.setMuted(true)
    call.setDeafened(true)
    call.setDeafened(false)

    expect(call.isDeafened).toBe(false)
    expect(call.isMuted).toBe(true)
  })

  it("unmuting while deafened also undeafens", () => {
    const call = useCallStore()

    call.setDeafened(true)
    call.setMuted(false)

    expect(call.isMuted).toBe(false)
    expect(call.isDeafened).toBe(false)
  })
})

describe("preferences", () => {
  it("persists mute and deafen state and reloads it", async () => {
    const call = useCallStore()
    call.setMuted(true)
    call.setDeafened(true)
    await nextTick()

    expect(localStorage.getItem("orbital_mic_muted")).toBe("true")
    expect(localStorage.getItem("orbital_deafened")).toBe("true")

    setActivePinia(createPinia())
    const reloaded = useCallStore()
    expect(reloaded.isMuted).toBe(true)
    expect(reloaded.isDeafened).toBe(true)
  })

  it("undeafening after a reload keeps a mute from before the deafen", async () => {
    const call = useCallStore()
    call.setMuted(true)
    call.setDeafened(true)
    await nextTick()

    setActivePinia(createPinia())
    const reloaded = useCallStore()
    reloaded.setDeafened(false)
    expect(reloaded.isMuted).toBe(true)
  })

  it("the end of a call keeps mute and deafen, and clears the rest", async () => {
    const call = useCallStore()
    call.setMuted(true)
    call.setDeafened(true)
    call.setCameraEnabled(true)
    call.setScreenSharing(true)
    call.setWatchingUsers(new Set(["u2"]))

    call.resetCallState()
    await nextTick()

    expect(call.isMuted).toBe(true)
    expect(call.isDeafened).toBe(true)
    expect(call.isCameraEnabled).toBe(false)
    expect(call.isScreenSharing).toBe(false)
    expect(call.watchingUserIds.size).toBe(0)
    expect(localStorage.getItem("orbital_mic_muted")).toBe("true")
    expect(localStorage.getItem("orbital_deafened")).toBe("true")
  })
})

// A room without the Speak permission mutes the user. That is the room's
// doing, not a choice to carry into the next call.
describe("muted by the room", () => {
  it("is not saved and ends with the call", async () => {
    const call = useCallStore()
    call.muteForRoom()
    await nextTick()
    expect(call.isMuted).toBe(true)
    expect(localStorage.getItem("orbital_mic_muted")).not.toBe("true")

    call.resetCallState()
    expect(call.isMuted).toBe(false)
  })

  it("leaves the user's own mute alone", () => {
    const call = useCallStore()
    call.setMuted(true)
    call.muteForRoom()
    call.resetCallState()
    expect(call.isMuted).toBe(true)
  })

  it("becomes the user's own when they mute themselves", () => {
    const call = useCallStore()
    call.muteForRoom()
    call.setMuted(true)
    call.resetCallState()
    expect(call.isMuted).toBe(true)
  })

  it("does not count as muted before a deafen", () => {
    const call = useCallStore()
    call.muteForRoom()
    call.setDeafened(true)
    call.resetCallState()
    expect(call.isMuted).toBe(true) // still deafened

    call.setDeafened(false)
    expect(call.isMuted).toBe(false)
  })
})
