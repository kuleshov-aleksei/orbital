import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createPinia, setActivePinia } from "pinia"
import { useAppStore } from "@/stores/app"
import { useCallStore } from "@/stores/call"
import { useRoomStore } from "@/stores/room"
import { useUserStore } from "@/stores/user"
import {
  endCallLocally,
  JoinAbandonedError,
  joinCall,
  JoinTimeoutError,
  leaveCall,
  onLeftByServer,
} from "./callMembership"

const USER = "qkUrdzLDoqslx8EEy2cM7Q=="
const ROOM = "20261110145113MiTbtB"
const OTHER_ROOM = "20261110145207KwPqaZ"

const api = vi.hoisted(() => ({ joinRoom: vi.fn(), leaveRoom: vi.fn(), logout: vi.fn() }))
const ws = vi.hoisted(() => ({
  open: false,
  connect: vi.fn(),
  reopenRoom: vi.fn(),
  disconnect: vi.fn(),
  sendMessage: vi.fn(),
}))

vi.mock("@/services/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/services/api")>()
  return { ...actual, apiService: { ...actual.apiService, ...api } }
})
vi.mock("@/services/websocket", () => ({
  wsService: { ...ws, isConnected: () => ws.open },
}))
vi.mock("@/services/systemInfo", () => ({ collectSystemInfo: async () => ({}) }))
vi.mock("@/services/push", () => ({ unregisterPush: vi.fn(async () => {}) }))
vi.mock("@/services/webPush", () => ({ unregisterWebPush: vi.fn(async () => {}) }))
vi.mock("@/services/attachments/mediaCache", () => ({ clearMediaCache: vi.fn(async () => {}) }))
vi.mock("@/services/offlineCache", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/services/offlineCache")>()),
  clearOfflineCache: vi.fn(async () => {}),
}))

const pings = () => ws.sendMessage.mock.calls.filter(([type]) => type === "ping").length

function signIn() {
  useUserStore().setUser(
    { id: USER, nickname: "Nova", authProvider: "password", isGuest: false, role: "user" },
    "token",
  )
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(console, "warn").mockImplementation(() => {})
  localStorage.clear()
  setActivePinia(createPinia())
  for (const fn of [...Object.values(api), ws.sendMessage]) fn.mockReset().mockResolvedValue({})
  ws.open = false
  ws.connect.mockReset().mockImplementation(async () => {
    ws.open = true
  })
  ws.reopenRoom.mockReset().mockImplementation(async () => {
    ws.open = true
  })
  ws.disconnect.mockReset().mockImplementation(() => {
    ws.open = false
  })
  signIn()
})

afterEach(() => {
  endCallLocally()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe("every way out ends in the same state", () => {
  const waysOut: Array<[string, () => unknown, string]> = [
    ["leave", () => leaveCall(), ""],
    [
      "leave refused by the server",
      () => {
        api.leaveRoom.mockRejectedValue(Object.assign(new Error("boom"), { status: 500 }))
        return leaveCall()
      },
      "",
    ],
    ["kicked", () => onLeftByServer(ROOM, "kicked"), "You were removed from the call."],
    [
      "permission lost",
      () => onLeftByServer(ROOM, "permission_revoked"),
      "You no longer have access to this room.",
    ],
    ["room deleted", () => onLeftByServer(ROOM, "room_deleted"), "This room was deleted."],
    ["account deleted", () => onLeftByServer(ROOM, "account_deleted"), ""],
    ["left on another device", () => onLeftByServer(ROOM, "left"), ""],
    ["a server that gives no reason", () => onLeftByServer(ROOM), ""],
    ["sign-out", () => useUserStore().logout(), ""],
    ["session expired", () => useUserStore().handleSessionExpired(), ""],
    ["app outdated", () => endCallLocally(), ""],
  ]

  it.each(waysOut)("%s", async (_name, leave, notice) => {
    const app = useAppStore()
    const call = useCallStore()
    app.isMobile = true
    await joinCall(ROOM)
    app.showRoomView()
    call.setMuted(true)
    call.setCameraEnabled(true)

    await leave()

    expect(useRoomStore().activeRoomId).toBeNull()
    expect(ws.open).toBe(false)
    expect(call.isCameraEnabled).toBe(false)
    expect(call.isMuted).toBe(true) // the user's choice for the next call too
    expect(app.mobileView).toBe("rooms")
    expect(app.errorMessage).toBe(notice)

    // Nothing keeps the ended call alive.
    ws.open = true
    const before = pings()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(pings()).toBe(before)
    expect(ws.reopenRoom).not.toHaveBeenCalled()
    expect(app.errorMessage).toBe("")
  })

  it("tells the server before the session ends on sign-out", async () => {
    await joinCall(ROOM)
    await useUserStore().logout()
    expect(api.leaveRoom).toHaveBeenCalledWith(ROOM, USER)
    expect(api.leaveRoom.mock.invocationCallOrder[0]).toBeLessThan(
      api.logout.mock.invocationCallOrder[0],
    )
  })

  it("ignores news about other rooms", async () => {
    await joinCall(ROOM)
    onLeftByServer(OTHER_ROOM, "kicked")
    expect(useRoomStore().activeRoomId).toBe(ROOM)
  })
})

describe("dropped by the server", () => {
  it("stays in the call and rejoins once, though both sockets report it", async () => {
    await joinCall(ROOM)
    onLeftByServer(ROOM, "timeout")
    onLeftByServer(ROOM, "timeout")
    expect(useRoomStore().activeRoomId).toBe(ROOM)
    expect(ws.reopenRoom).toHaveBeenCalledExactlyOnceWith(ROOM, USER)

    await vi.advanceTimersByTimeAsync(0)
    onLeftByServer(ROOM, "timeout") // a later dropout
    expect(ws.reopenRoom).toHaveBeenCalledTimes(2)
  })

  it("keeps pinging afterwards", async () => {
    await joinCall(ROOM)
    onLeftByServer(ROOM, "timeout")
    const before = pings()
    await vi.advanceTimersByTimeAsync(40_000)
    expect(pings()).toBe(before + 2)
  })
})

describe("joining", () => {
  it("leaves the current call first", async () => {
    await joinCall(ROOM)
    const switching = joinCall(OTHER_ROOM)
    await vi.advanceTimersByTimeAsync(200)
    await switching
    expect(api.leaveRoom).toHaveBeenCalledWith(ROOM, USER)
    expect(useRoomStore().activeRoomId).toBe(OTHER_ROOM)
    expect(useCallStore().isLeavingRoom).toBe(false)
  })

  it("gives up after the deadline and never becomes active later", async () => {
    let open = () => {}
    ws.connect.mockImplementation(() => new Promise<void>((resolve) => (open = resolve)))
    const joining = expect(joinCall(ROOM)).rejects.toBeInstanceOf(JoinTimeoutError)
    await vi.advanceTimersByTimeAsync(20_000)
    await joining
    expect(ws.disconnect).toHaveBeenCalledTimes(2)
    open()
    await vi.advanceTimersByTimeAsync(0)
    expect(useRoomStore().activeRoomId).toBeNull()
  })

  it("a newer join wins, and the older one leaves its socket alone", async () => {
    let answer = () => {}
    api.joinRoom.mockImplementationOnce(() => new Promise<void>((resolve) => (answer = resolve)))
    const first = expect(joinCall(ROOM)).rejects.toBeInstanceOf(JoinAbandonedError)
    await joinCall(OTHER_ROOM)
    answer()
    await first
    expect(useRoomStore().activeRoomId).toBe(OTHER_ROOM)
    expect(ws.connect).toHaveBeenCalledOnce()
    expect(ws.open).toBe(true)
  })

  it("a refused join leaves no call behind", async () => {
    api.joinRoom.mockRejectedValue(Object.assign(new Error("no"), { status: 403 }))
    await expect(joinCall(ROOM)).rejects.toMatchObject({ status: 403 })
    expect(useRoomStore().activeRoomId).toBeNull()
    expect(ws.connect).not.toHaveBeenCalled()
  })

  it.each([
    ["kicked", () => onLeftByServer(ROOM, "kicked")],
    ["session expired", () => useUserStore().handleSessionExpired()],
  ])("%s while joining abandons the join", async (_name, end) => {
    let open = () => {}
    ws.connect.mockImplementation(() => new Promise<void>((resolve) => (open = resolve)))
    const joining = expect(joinCall(ROOM)).rejects.toBeInstanceOf(JoinAbandonedError)
    await vi.advanceTimersByTimeAsync(0)
    end()
    open()
    await joining
    expect(useRoomStore().activeRoomId).toBeNull()
  })

  it("isn't stopped by the late echo of an earlier leave", async () => {
    let open = () => {}
    ws.connect.mockImplementation(() => new Promise<void>((resolve) => (open = resolve)))
    const joining = joinCall(ROOM)
    await vi.advanceTimersByTimeAsync(0)
    onLeftByServer(ROOM, "left")
    open()
    await joining
    expect(useRoomStore().activeRoomId).toBe(ROOM)
  })
})
