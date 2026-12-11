import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const api = vi.hoisted(() => ({
  registerPushDevice: vi.fn().mockResolvedValue(undefined),
  unregisterPushDevice: vi.fn().mockResolvedValue(undefined),
}))
vi.mock("@/services/api", () => ({ apiService: api }))
vi.mock("@/utils/debug", () => ({ debugLog: vi.fn(), debugWarn: vi.fn() }))

const pwa = vi.hoisted(() => ({
  ios: false,
  standalone: false,
  supported: true,
  devOff: false,
  registration: null as unknown,
}))
vi.mock("@/services/pwa", () => ({
  isIOS: () => pwa.ios,
  isStandalone: () => pwa.standalone,
  webPushSupported: () => pwa.supported,
  devWorkerOff: () => pwa.devOff,
  getRegistration: async () => pwa.registration,
}))

import {
  base64UrlToBytes,
  disableWebPush,
  enableWebPush,
  syncWebPush,
  unregisterWebPush,
  webPushStatus,
} from "./webPush"

// RFC 8291 §5 application server public key, as the server sends it.
const SERVER_KEY =
  "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8"
const ENDPOINT = "https://web.push.apple.com/QGuQyavXutnMH"

function fakeSubscription(key: Uint8Array) {
  return {
    endpoint: ENDPOINT,
    options: { applicationServerKey: key.slice().buffer },
    toJSON: () => ({ endpoint: ENDPOINT, keys: { p256dh: "p256dh-key", auth: "auth-key" } }),
    unsubscribe: vi.fn(async () => {
      push.current = null
      return true
    }),
  }
}

const push = vi.hoisted(() => ({ current: null as ReturnType<typeof fakeSubscription> | null }))

const pushManager = {
  getSubscription: vi.fn(async () => push.current),
  subscribe: vi.fn(async (opts: { applicationServerKey: Uint8Array }) => {
    push.current = fakeSubscription(opts.applicationServerKey)
    return push.current
  }),
}

const notification = { permission: "default" as NotificationPermission, requestPermission: vi.fn() }

describe("web push", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    pwa.ios = false
    pwa.standalone = false
    pwa.supported = true
    pwa.registration = { pushManager }
    push.current = null
    notification.permission = "default"
    notification.requestPermission.mockImplementation(async () => {
      notification.permission = "granted"
      return "granted"
    })
    vi.stubGlobal("Notification", notification)
  })
  afterEach(() => vi.unstubAllGlobals())

  it("decodes base64url keys", () => {
    const bytes = base64UrlToBytes(SERVER_KEY)
    expect(bytes.length).toBe(65)
    expect(bytes[0]).toBe(4) // uncompressed P-256 point
    expect(Array.from(base64UrlToBytes("_-8"))).toEqual([0xff, 0xef])
  })

  it("subscribes from the button and registers the endpoint with its keys", async () => {
    expect(await enableWebPush(SERVER_KEY)).toBe("on")
    expect(notification.requestPermission).toHaveBeenCalled()
    expect(pushManager.subscribe).toHaveBeenCalledWith(
      expect.objectContaining({ userVisibleOnly: true }),
    )
    expect(api.registerPushDevice).toHaveBeenCalledWith(ENDPOINT, "web", "webpush", {
      p256dh: "p256dh-key",
      auth: "auth-key",
    })
    expect(webPushStatus.value).toBe("on")
  })

  it("reports why push is not possible without prompting", async () => {
    pwa.ios = true
    expect(await enableWebPush(SERVER_KEY)).toBe("install")
    pwa.ios = false
    expect(await enableWebPush("")).toBe("unavailable")
    pwa.supported = false
    expect(await enableWebPush(SERVER_KEY)).toBe("unsupported")
    pwa.devOff = true
    expect(await enableWebPush(SERVER_KEY)).toBe("dev-off")
    pwa.devOff = false
    expect(notification.requestPermission).not.toHaveBeenCalled()
  })

  it("keeps the status when the user declines", async () => {
    notification.requestPermission.mockResolvedValue("denied")
    expect(await enableWebPush(SERVER_KEY)).toBe("denied")
    expect(pushManager.subscribe).not.toHaveBeenCalled()
    expect(api.registerPushDevice).not.toHaveBeenCalled()
  })

  it("sync re-registers an existing subscription but never prompts or subscribes", async () => {
    await syncWebPush(SERVER_KEY)
    expect(notification.requestPermission).not.toHaveBeenCalled()
    expect(pushManager.subscribe).not.toHaveBeenCalled()
    expect(webPushStatus.value).toBe("off")

    notification.permission = "granted"
    push.current = fakeSubscription(base64UrlToBytes(SERVER_KEY))
    await syncWebPush(SERVER_KEY)
    expect(pushManager.subscribe).not.toHaveBeenCalled()
    expect(api.registerPushDevice).toHaveBeenCalledTimes(1)
    expect(webPushStatus.value).toBe("on")
  })

  it("resubscribes when the server key changed", async () => {
    notification.permission = "granted"
    const old = fakeSubscription(new Uint8Array(65).fill(4))
    push.current = old
    await syncWebPush(SERVER_KEY)
    expect(old.unsubscribe).toHaveBeenCalled()
    expect(pushManager.subscribe).toHaveBeenCalled()
    expect(api.registerPushDevice).toHaveBeenCalledTimes(1)
  })

  it("disable and logout unsubscribe and unregister the endpoint", async () => {
    await enableWebPush(SERVER_KEY)
    await disableWebPush(SERVER_KEY)
    expect(api.unregisterPushDevice).toHaveBeenCalledWith(ENDPOINT)
    expect(push.current).toBeNull()
    expect(webPushStatus.value).toBe("off")

    await enableWebPush(SERVER_KEY)
    api.unregisterPushDevice.mockClear()
    await unregisterWebPush()
    expect(api.unregisterPushDevice).toHaveBeenCalledWith(ENDPOINT)
    expect(push.current).toBeNull()
  })

  it("logout never waits long for the network", async () => {
    vi.useFakeTimers()
    try {
      await enableWebPush(SERVER_KEY)
      api.unregisterPushDevice.mockImplementation(() => new Promise(() => {}))
      const done = unregisterWebPush()
      await vi.advanceTimersByTimeAsync(3000)
      await expect(done).resolves.toBeUndefined()
    } finally {
      vi.useRealTimers()
      api.unregisterPushDevice.mockResolvedValue(undefined)
    }
  })
})
