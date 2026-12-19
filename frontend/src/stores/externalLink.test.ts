import { beforeEach, describe, expect, it, vi } from "vitest"
import { createPinia, setActivePinia } from "pinia"

const openExternal = vi.hoisted(() => vi.fn(async () => {}))
vi.mock("@/services/platform", () => ({ openExternal }))

import { useExternalLinkStore } from "./externalLink"
import { useAppSettingsStore } from "./appSettings"

const SETTINGS_KEY = "orbital_app_settings"

beforeEach(() => {
  setActivePinia(createPinia())
  openExternal.mockClear()
})

describe("externalLink store", () => {
  it("opens trusted links right away", () => {
    const store = useExternalLinkStore()
    store.request("https://m.youtube.com/watch?v=dQw4w9WgXcQ")
    expect(store.pending).toBeNull()
    expect(openExternal).toHaveBeenCalledWith("https://m.youtube.com/watch?v=dQw4w9WgXcQ")
  })

  it("asks before opening an unknown site", () => {
    const store = useExternalLinkStore()
    store.request("https://www.example.org/page", "youtube.com")
    expect(openExternal).not.toHaveBeenCalled()
    expect(store.pending).toEqual({
      url: "https://www.example.org/page",
      host: "www.example.org",
      label: "youtube.com",
    })
    expect(store.pendingDomain()).toBe("example.org")
  })

  it("never opens non-http links", () => {
    const store = useExternalLinkStore()
    store.request("javascript:alert(1)")
    expect(store.pending).toBeNull()
    expect(openExternal).not.toHaveBeenCalled()
  })

  it("open once does not remember the site", () => {
    const store = useExternalLinkStore()
    store.request("https://example.org/a")
    store.confirm(false)
    expect(openExternal).toHaveBeenCalledWith("https://example.org/a")
    expect(useAppSettingsStore().trustedDomains).toEqual([])
    store.request("https://example.org/b")
    expect(store.pending?.url).toBe("https://example.org/b")
  })

  it("always trust saves the domain to localStorage, deduped", () => {
    const store = useExternalLinkStore()
    store.request("https://www.example.org/a")
    store.confirm(true)
    store.request("https://blog.example.org/b")
    expect(store.pending).toBeNull()
    expect(openExternal).toHaveBeenCalledTimes(2)

    useAppSettingsStore().trustDomain("WWW.example.org")
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}")
    expect(saved.trustedDomains).toEqual(["example.org"])
  })

  it("cancel opens nothing", () => {
    const store = useExternalLinkStore()
    store.request("https://example.org")
    store.cancel()
    expect(store.pending).toBeNull()
    expect(openExternal).not.toHaveBeenCalled()
  })

  it("removing a domain asks again", () => {
    const settings = useAppSettingsStore()
    settings.trustDomain("example.org")
    settings.untrustDomain("example.org")
    const store = useExternalLinkStore()
    store.request("https://example.org")
    expect(store.pending).not.toBeNull()
  })

  it("loads old settings without trustedDomains, and ignores bad values", () => {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ closeToTray: false }))
    expect(useAppSettingsStore().trustedDomains).toEqual([])

    setActivePinia(createPinia())
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ trustedDomains: ["ok.org", 5, null] }))
    expect(useAppSettingsStore().trustedDomains).toEqual(["ok.org"])

    setActivePinia(createPinia())
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ trustedDomains: "oops" }))
    const settings = useAppSettingsStore()
    expect(settings.trustedDomains).toEqual([])
    settings.trustDomain("example.org")
    expect(settings.trustedDomains).toEqual(["example.org"])
  })
})
