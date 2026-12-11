import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const platform = vi.hoisted(() => ({ native: false }))
vi.mock("@/services/platform", () => ({ isNative: () => platform.native }))
vi.mock("@/utils/debug", () => ({ debugLog: vi.fn(), debugWarn: vi.fn() }))

import {
  isIOS,
  registerServiceWorker,
  serviceWorkerEnabled,
  setAppBadge,
  shouldSuggestInstall,
  snoozeInstallSuggestion,
} from "./pwa"

function stubNavigator(userAgent: string, maxTouchPoints = 0, extra: object = {}) {
  vi.stubGlobal("navigator", { userAgent, maxTouchPoints, ...extra })
}

describe("pwa", () => {
  beforeEach(() => {
    platform.native = false
  })
  afterEach(() => vi.unstubAllGlobals())

  it("detects iPhone and iPadOS (which reports a Mac with touch)", () => {
    stubNavigator("Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15")
    expect(isIOS()).toBe(true)
    stubNavigator("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15", 5)
    expect(isIOS()).toBe(true)
    stubNavigator("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15", 0)
    expect(isIOS()).toBe(false)
    stubNavigator("Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36")
    expect(isIOS()).toBe(false)
  })

  it("never registers the service worker or sets a badge in Electron or the Android app", async () => {
    platform.native = true
    const register = vi.fn()
    const setBadge = vi.fn(async () => undefined)
    stubNavigator("Mozilla/5.0 Electron", 0, {
      serviceWorker: { register },
      setAppBadge: setBadge,
    })
    expect(serviceWorkerEnabled()).toBe(false)
    expect(await registerServiceWorker()).toBeNull()
    expect(register).not.toHaveBeenCalled()
    setAppBadge(3)
    expect(setBadge).not.toHaveBeenCalled()
  })

  it("suggests installing only in a mobile browser tab, and respects 'Not now'", () => {
    const now = Date.UTC(2026, 11, 11)
    const store = new Map<string, string>()
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    })
    const standalone = { matches: false }
    vi.stubGlobal("window", { matchMedia: () => standalone })

    stubNavigator("Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36")
    expect(shouldSuggestInstall(now)).toBe(true)
    stubNavigator("Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15")
    expect(shouldSuggestInstall(now)).toBe(true)

    // Desktop, the installed app itself, and the native shells never see it.
    stubNavigator("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36")
    expect(shouldSuggestInstall(now)).toBe(false)
    stubNavigator("Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36")
    standalone.matches = true
    expect(shouldSuggestInstall(now)).toBe(false)
    standalone.matches = false
    platform.native = true
    expect(shouldSuggestInstall(now)).toBe(false)
    platform.native = false

    snoozeInstallSuggestion(now)
    expect(shouldSuggestInstall(now + 24 * 60 * 60 * 1000)).toBe(false)
    expect(shouldSuggestInstall(now + 15 * 24 * 60 * 60 * 1000)).toBe(true)
  })

  it("sets and clears the app badge in the browser", () => {
    const setBadge = vi.fn(async () => undefined)
    const clearBadge = vi.fn(async () => undefined)
    stubNavigator("Mozilla/5.0", 0, { setAppBadge: setBadge, clearAppBadge: clearBadge })
    setAppBadge(2)
    expect(setBadge).toHaveBeenCalledWith(2)
    setAppBadge(0)
    expect(clearBadge).toHaveBeenCalled()
  })
})
