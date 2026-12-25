import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createPinia, setActivePinia } from "pinia"
import { useSuperadminStore } from "@/stores/superadmin"
import { getAuthToken, setAuthToken, setOnSessionExpired } from "./api"
import { getSuperadminKey, superadminApi } from "./superadminApi"

const KEY = "orbsa_0123456789-0123456789-0123456789-0123"
const USER = "qkUrdzLDoqslx8EEy2cM7Q=="

const fetchMock = vi.fn()

function memoryStorage(): Storage {
  const items = new Map<string, string>()
  return {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => void items.set(k, v),
    removeItem: (k: string) => void items.delete(k),
    clear: () => items.clear(),
    key: () => null,
    length: 0,
  }
}
const answer = (status: number, body: unknown = {}) =>
  fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(body), { status }))

const lastCall = () => {
  const [url, init] = fetchMock.mock.lastCall as [string, RequestInit]
  return { url, init, headers: init.headers as Record<string, string> }
}

describe("superadmin access", () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    fetchMock.mockReset()
    vi.stubGlobal("fetch", fetchMock)
    vi.stubGlobal("localStorage", memoryStorage())
    vi.stubGlobal("sessionStorage", memoryStorage())
    setAuthToken("user-token")
  })
  afterEach(() => {
    setAuthToken(null)
    setOnSessionExpired(null)
    vi.unstubAllGlobals()
  })

  it("sends the key, never the user's token", async () => {
    answer(200, { ok: true })
    const store = useSuperadminStore()
    await store.unlock(KEY)
    expect(store.unlocked).toBe(true)
    expect(lastCall().url).toContain("/api/superadmin/session")
    expect(lastCall().headers.Authorization).toBe(`Superadmin ${KEY}`)

    // User ids carry '=' padding.
    answer(200, { user_id: USER, role_ids: ["admin"] })
    await superadminApi.setUserRoles(USER, ["admin"])
    expect(lastCall().url).toContain(`/superadmin/users/${encodeURIComponent(USER)}/roles`)
    expect(lastCall().init.body).toBe('{"role_ids":["admin"]}')
  })

  it("forgets a wrong key and leaves the user signed in", async () => {
    const expired = vi.fn()
    setOnSessionExpired(expired)
    answer(401)
    const store = useSuperadminStore()
    await expect(store.unlock("wrong")).rejects.toMatchObject({ status: 401 })
    expect(store.unlocked).toBe(false)
    expect(getSuperadminKey()).toBe("")
    expect(getAuthToken()).toBe("user-token")
    expect(expired).not.toHaveBeenCalled()
    expect(fetchMock).toHaveBeenCalledTimes(1) // no token refresh either
  })

  it("locks when the key stops working", async () => {
    answer(200, { ok: true })
    const store = useSuperadminStore()
    await store.unlock(KEY)
    answer(200, [{ id: USER, nickname: "Alice" }])
    await store.loadUsers()
    answer(401)
    await expect(store.loadUsers()).rejects.toThrow()
    expect(store.unlocked).toBe(false)
    expect(store.users).toEqual([])
    expect(getSuperadminKey()).toBe("")
  })
})
