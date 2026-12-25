import { beforeEach, describe, expect, it, vi } from "vitest"
import { createPinia, setActivePinia } from "pinia"
import { apiService } from "@/services/api"
import { clearMediaCache } from "@/services/attachments/mediaCache"
import { flushDrafts, loadDraft, saveDraft } from "@/services/composerDrafts"
import { clearOfflineCache } from "@/services/offlineCache"
import { unregisterPush } from "@/services/push"
import { unregisterWebPush } from "@/services/webPush"
import { useUserStore } from "@/stores/user"
import { useLogout } from "./useLogout"

vi.mock("@/services/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/services/api")>()
  return { ...actual, apiService: { ...actual.apiService, logout: vi.fn() } }
})
vi.mock("@/services/push", () => ({ unregisterPush: vi.fn(async () => {}) }))
vi.mock("@/services/webPush", () => ({ unregisterWebPush: vi.fn(async () => {}) }))
vi.mock("@/services/attachments/mediaCache", () => ({ clearMediaCache: vi.fn(async () => {}) }))
vi.mock("@/services/offlineCache", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/services/offlineCache")>()),
  clearOfflineCache: vi.fn(async () => {}),
}))

const GUEST_ID = "qkUrdzLDoqslx8EEy2cM7Q=="
const ROOM_ID = "20261110145113MiTbtB"

function signInAsGuest() {
  const user = useUserStore()
  user.setUser(
    { id: GUEST_ID, nickname: "Nova", authProvider: "guest", isGuest: true, role: "guest" },
    "token-1",
  )
  return user
}

beforeEach(() => {
  setActivePinia(createPinia())
})

describe("useLogout for a guest", () => {
  it("leaves nothing of the guest on the device", async () => {
    vi.stubGlobal("confirm", () => true)
    const user = signInAsGuest()
    saveDraft(ROOM_ID, "half-written")
    flushDrafts()

    await useLogout().logout()

    expect(user.currentUser).toBeNull()
    expect(localStorage.getItem(`orbital_drafts:${GUEST_ID}:${ROOM_ID}`)).toBeNull()
    expect(loadDraft(ROOM_ID)).toBeNull()
    expect(clearMediaCache).toHaveBeenCalled()
    expect(clearOfflineCache).toHaveBeenCalled()
    expect(unregisterPush).toHaveBeenCalled()
    expect(unregisterWebPush).toHaveBeenCalled()
    expect(apiService.logout).toHaveBeenCalled()
  })

  it("keeps the guest when they cancel", async () => {
    vi.stubGlobal("confirm", () => false)
    const user = signInAsGuest()

    await useLogout().logout()

    expect(user.currentUser?.id).toBe(GUEST_ID)
    expect(clearOfflineCache).not.toHaveBeenCalled()
  })
})
