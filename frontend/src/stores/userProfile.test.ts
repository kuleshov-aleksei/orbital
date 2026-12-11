import { beforeEach, describe, expect, it } from "vitest"
import { createPinia, setActivePinia } from "pinia"
import { useUserProfileStore } from "./userProfile"
import { useUsersStore } from "./users"
import { SYSTEM_SENDER_ID } from "@/types/textChat"
import type { PublicUser } from "@/types"

const ALICE = "qkUrdzLDoqslx8EEy2cM7Q=="
const BOB = "Zp3-x_9QmT0bYw1Lr4kN2A=="

// Anchors are only compared by identity here.
const anchor = () => ({}) as HTMLElement

beforeEach(() => {
  setActivePinia(createPinia())
  useUsersStore().allUsers = [
    { id: ALICE, nickname: "Alice", role: "user", is_online: true },
    { id: BOB, nickname: "Bob", role: "user", is_online: false },
  ] as PublicUser[]
})

describe("user profile popover state", () => {
  it("opens on a user and closes on a second click on the same element", () => {
    const profile = useUserProfileStore()
    const el = anchor()

    profile.toggle(ALICE, el)
    expect(profile.userId).toBe(ALICE)
    expect(profile.anchor).toBe(el)

    profile.toggle(ALICE, el)
    expect(profile.userId).toBeNull()
    expect(profile.anchor).toBeNull()
  })

  it("moves to another element instead of closing", () => {
    const profile = useUserProfileStore()
    const avatar = anchor()
    const name = anchor()

    profile.toggle(ALICE, avatar)
    profile.toggle(ALICE, name)
    expect(profile.userId).toBe(ALICE)
    expect(profile.anchor).toBe(name)

    profile.toggle(BOB, name)
    expect(profile.userId).toBe(BOB)
  })

  it("ignores the system sender and unknown (deleted) users", () => {
    const profile = useUserProfileStore()

    profile.toggle(SYSTEM_SENDER_ID, anchor())
    expect(profile.userId).toBeNull()

    profile.toggle("dGhpcy11c2VyLWlzLWdvbmU=", anchor())
    expect(profile.userId).toBeNull()
  })

  it("openFromEvent anchors to the element the handler is on", () => {
    const profile = useUserProfileStore()
    const el = anchor()

    profile.openFromEvent(ALICE, { currentTarget: el } as unknown as Event)
    expect(profile.anchor).toBe(el)
  })
})
