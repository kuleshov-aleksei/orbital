import { beforeEach, describe, expect, it, vi } from "vitest"
import { createPinia, setActivePinia } from "pinia"
import type { PublicUser } from "@/types"
import { apiService } from "@/services/api"
import { useUsersStore } from "./users"

vi.mock("@/services/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/services/api")>()
  return {
    ...actual,
    apiService: {
      ...actual.apiService,
      updateCustomStatus: vi.fn(),
      setUserAlias: vi.fn(),
    },
  }
})

function publicUser(overrides: Partial<PublicUser> = {}): PublicUser {
  return {
    id: "u1",
    nickname: "Nova",
    role: "user",
    is_online: true,
    created_at: "2025-03-14T12:00:00Z",
    ...overrides,
  }
}

describe("users store custom status", () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.mocked(apiService.updateCustomStatus).mockReset()
  })

  it("applies broadcast status changes and clears empty ones", () => {
    const store = useUsersStore()
    store.setUsers([publicUser(), publicUser({ id: "u2", nickname: "Bolt" })])

    store.updateUserCustomStatus("u2", "afk")
    expect(store.allUsers.find((u) => u.id === "u2")?.custom_status).toBe("afk")
    expect(store.allUsers.find((u) => u.id === "u1")?.custom_status).toBeUndefined()

    store.updateUserCustomStatus("u2", "", "")
    expect(store.allUsers.find((u) => u.id === "u2")?.custom_status).toBeUndefined()

    store.updateUserCustomStatus("u2", "", "🔥")
    const u2 = store.allUsers.find((u) => u.id === "u2")
    expect(u2?.custom_status).toBeUndefined()
    expect(u2?.custom_status_emoji).toBe("🔥")
  })

  it("stores the server-normalized status after saving", async () => {
    vi.mocked(apiService.updateCustomStatus).mockResolvedValue({
      custom_status: "ranked",
      custom_status_emoji: "🎮",
    })
    const store = useUsersStore()
    store.setUsers([publicUser()])

    await store.setMyCustomStatus("u1", " ranked ", "🎮")

    expect(apiService.updateCustomStatus).toHaveBeenCalledWith(" ranked ", "🎮")
    expect(store.allUsers[0].custom_status).toBe("ranked")
    expect(store.allUsers[0].custom_status_emoji).toBe("🎮")
    expect(store.allUsers[0].created_at).toBe("2025-03-14T12:00:00Z")
  })

  it("names users missing from the loaded list as deleted", () => {
    const store = useUsersStore()
    const deletedId = "qkUrdzLDoqslx8EEy2cM7Q=="
    // Before the list loads nobody is known, which says nothing about deletion.
    expect(store.displayName(deletedId)).toBe("Unknown user")

    store.setUsers([publicUser({ id: "Zm9vYmFyYmF6cXV4MTIzNA==", nickname: "Nova" })])
    expect(store.displayName("Zm9vYmFyYmF6cXV4MTIzNA==")).toBe("Nova")
    expect(store.displayName(deletedId)).toBe("Deleted user")
  })

  it("keeps the old status when saving fails", async () => {
    vi.mocked(apiService.updateCustomStatus).mockRejectedValue(new Error("boom"))
    const store = useUsersStore()
    store.setUsers([publicUser({ custom_status: "old" })])

    await expect(store.setMyCustomStatus("u1", "new")).rejects.toThrow("boom")
    expect(store.allUsers[0].custom_status).toBe("old")
  })
})

describe("users store away status", () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  const ID = "qkUrdzLDoqslx8EEy2cM7Q=="
  const statusOf = (store: ReturnType<typeof useUsersStore>) =>
    store.allUsers.find((u) => u.id === ID)?.status

  it("sets and clears away, and coming online or offline resets it", () => {
    const store = useUsersStore()
    store.setUsers([publicUser({ id: ID })])

    store.setUserPresence(ID, { away: true, mobile: false })
    expect(statusOf(store)).toBe("away")
    store.setUserPresence(ID, { away: false, mobile: false })
    expect(statusOf(store)).toBeUndefined()

    store.setUserPresence(ID, { away: true, mobile: false })
    store.updateOnlineStatus(ID, false)
    expect(statusOf(store)).toBeUndefined()
  })

  it("sets mobile independently of away and clears it on offline", () => {
    const store = useUsersStore()
    store.setUsers([publicUser({ id: ID })])
    const mobileOf = () => store.allUsers.find((u) => u.id === ID)?.mobile

    store.setUserPresence(ID, { away: false, mobile: true })
    expect(mobileOf()).toBe(true)
    store.setUserPresence(ID, { away: true, mobile: true })
    expect(mobileOf()).toBe(true)
    expect(statusOf(store)).toBe("away")
    store.setUserPresence(ID, { away: true, mobile: false })
    expect(mobileOf()).toBeUndefined()

    store.setUserPresence(ID, { away: false, mobile: true })
    store.updateOnlineStatus(ID, false)
    expect(mobileOf()).toBeUndefined()
  })

  it("keeps away and mobile across a REST refetch of the user list", async () => {
    const store = useUsersStore()
    store.setUsers([publicUser({ id: ID })])
    store.setUserPresence(ID, { away: true, mobile: true })
    vi.spyOn(apiService, "getAllUsers").mockResolvedValue([publicUser({ id: ID })])
    await store.fetchAllUsers()
    expect(statusOf(store)).toBe("away")
    expect(store.allUsers.find((u) => u.id === ID)?.mobile).toBe(true)
  })
})

describe("users store private names", () => {
  const novaId = "Zm9vYmFyYmF6cXV4MTIzNA=="
  const boltId = "qkUrdzLDoqslx8EEy2cM7Q=="

  beforeEach(() => {
    setActivePinia(createPinia())
    vi.mocked(apiService.setUserAlias).mockReset()
  })

  it("shows the private name everywhere but keeps the real one at hand", () => {
    const store = useUsersStore()
    store.setUsers([
      publicUser({ id: novaId, nickname: "Nova" }),
      publicUser({ id: boltId, nickname: "Bolt" }),
    ])
    store.applyAlias(novaId, "Starlight")

    expect(store.displayName(novaId)).toBe("Starlight")
    expect(store.realName(novaId)).toBe("Nova")
    expect(store.nameOf(novaId, "Nova")).toBe("Starlight")
    expect(store.knownName(novaId)).toBe("Starlight")
    expect(store.aliasOf(boltId)).toBeUndefined()
    expect(store.displayName(boltId)).toBe("Bolt")
    // Sorted by the name the viewer sees.
    expect(store.sortedUsers.map((u) => u.id)).toEqual([boltId, novaId])

    store.applyAlias(novaId, "")
    expect(store.displayName(novaId)).toBe("Nova")
  })

  it("sorts people before bots", () => {
    const store = useUsersStore()
    store.setUsers([
      publicUser({ id: boltId, nickname: "Aardvark Bot", is_bot: true }),
      publicUser({ id: novaId, nickname: "Nova" }),
    ])

    expect(store.sortedUsers.map((u) => u.id)).toEqual([novaId, boltId])
  })

  it("saves through the API and applies the stored name", async () => {
    vi.mocked(apiService.setUserAlias).mockResolvedValue({ user_id: novaId, name: "Star" })
    const store = useUsersStore()
    store.setUsers([publicUser({ id: novaId, nickname: "Nova" })])

    await store.setAlias(novaId, "  Star ")

    expect(apiService.setUserAlias).toHaveBeenCalledWith(novaId, "Star")
    expect(store.displayName(novaId)).toBe("Star")
  })

  it("never lets the offline snapshot overwrite loaded names", () => {
    const store = useUsersStore()
    store.applyAlias(novaId, "Fresh")
    store.hydrateAliases({ [novaId]: "Stale" })
    expect(store.aliasOf(novaId)).toBe("Fresh")
  })
})

describe("users store avatar", () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it("applies a broadcast avatar change to that user only", () => {
    const store = useUsersStore()
    const alice = "qkUrdzLDoqslx8EEy2cM7Q=="
    const bob = "dGVzdHVzZXJ2aWV3ZXIxMg=="
    store.setUsers([
      publicUser({ id: alice, avatar_url: "/api/avatars/old" }),
      publicUser({ id: bob, nickname: "Bolt", avatar_url: "/api/avatars/bob" }),
    ])

    store.updateUserAvatar(alice, "/api/avatars/new")
    expect(store.allUsers.find((u) => u.id === alice)?.avatar_url).toBe("/api/avatars/new")
    expect(store.allUsers.find((u) => u.id === alice)?.is_online).toBe(true)
    expect(store.allUsers.find((u) => u.id === bob)?.avatar_url).toBe("/api/avatars/bob")
  })
})
