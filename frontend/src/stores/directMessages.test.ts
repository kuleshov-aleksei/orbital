import { beforeEach, describe, expect, it, vi } from "vitest"
import { createPinia, setActivePinia } from "pinia"

const api = vi.hoisted(() => ({
  getDirectMessages: vi.fn(),
  openDirectMessage: vi.fn(),
  setUserBlocked: vi.fn(),
  getTextMessages: vi.fn(),
  getTextUnread: vi.fn(),
}))
vi.mock("@/services/api", () => ({ apiService: api, isNetworkError: () => false }))
vi.mock("@/services/sounds", () => ({ playMention: vi.fn() }))
vi.mock("@/services/platform", () => ({ notifyAttention: vi.fn() }))
vi.mock("@/services/websocket", () => ({
  wsService: { sendGlobalMessage: vi.fn(), isGlobalConnected: vi.fn(() => true) },
}))

import { useDirectMessagesStore } from "./directMessages"
import { useTextChatStore } from "./textChat"
import { useRoomStore } from "./room"
import type { TextMessage } from "@/types/textChat"

const ME = "qkUrdzLDoqslx8EEy2cM7Q=="
const ALICE = "Zm9vYmFyYmF6cXV4MTIzNA=="
const BOB = "YWRtaW5hZG1pbmFkbWluMQ=="
const DM_ALICE = "20261208120000AbCdEf"
const DM_BOB = "20261208120001GhIjKl"

function message(roomId: string, seq: number, ts: number, content = `m${seq}`): TextMessage {
  return {
    id: `${roomId}-${seq}`,
    seq,
    room_id: roomId,
    sender_id: ME,
    content,
    created_at_ts: ts,
    edited_at_ts: null,
    reply_to_id: null,
    mention_user_ids: [],
    mention_role_ids: [],
    reactions: [],
    pinned: false,
    pinned_at_ts: null,
    pinned_by: null,
    attachments: [],
  }
}

describe("direct messages store", () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.resetAllMocks()
  })

  it("lists DMs newest first and hides empty ones until opened", async () => {
    api.getDirectMessages.mockResolvedValue({
      dms: [
        { room_id: DM_ALICE, other_user_id: ALICE, last_message: message(DM_ALICE, 1, 100) },
        { room_id: DM_BOB, other_user_id: BOB, last_message: null },
      ],
      blocked: [BOB],
    })
    const dms = useDirectMessagesStore()
    await dms.load()
    expect(dms.list.map((d) => d.roomId)).toEqual([DM_ALICE])
    expect(dms.isBlocked(BOB)).toBe(true)
    expect(dms.isDM(DM_BOB)).toBe(true)
    expect(dms.otherUserId(DM_BOB)).toBe(BOB)

    // Opening the empty one lists it; a new message moves it to the top.
    api.openDirectMessage.mockResolvedValue({ room_id: DM_BOB, other_user_id: BOB, created: false })
    expect(await dms.ensureWith(BOB)).toBe(DM_BOB)
    dms.onMessage(message(DM_BOB, 1, 200, "hey"))
    expect(dms.list.map((d) => d.roomId)).toEqual([DM_BOB, DM_ALICE])
    expect(dms.byRoom[DM_BOB].lastMessage?.content).toBe("hey")
  })

  it("keeps a live message newer than a slower list response", async () => {
    const dms = useDirectMessagesStore()
    api.getDirectMessages.mockResolvedValue({
      dms: [{ room_id: DM_ALICE, other_user_id: ALICE, last_message: message(DM_ALICE, 1, 100) }],
      blocked: [],
    })
    await dms.load()
    dms.onMessage(message(DM_ALICE, 2, 200, "live"))
    await dms.load()
    expect(dms.byRoom[DM_ALICE].lastMessage?.content).toBe("live")
  })

  it("reloads the list for a message in an unknown DM", async () => {
    const dms = useDirectMessagesStore()
    api.getDirectMessages.mockResolvedValue({ dms: [], blocked: [] })
    await dms.load()
    api.getDirectMessages.mockResolvedValue({
      dms: [{ room_id: DM_ALICE, other_user_id: ALICE, last_message: message(DM_ALICE, 1, 100) }],
      blocked: [],
    })
    dms.onMessage(message(DM_ALICE, 1, 100))
    await vi.waitFor(() => expect(dms.isDM(DM_ALICE)).toBe(true))
  })

  it("opens as the text chat's active channel and survives the cleanup", async () => {
    api.getDirectMessages.mockResolvedValue({
      dms: [{ room_id: DM_ALICE, other_user_id: ALICE, last_message: null }],
      blocked: [],
    })
    api.getTextMessages.mockResolvedValue({
      messages: [],
      replied: {},
      has_more_before: false,
      has_more_after: false,
    })
    const dms = useDirectMessagesStore()
    const text = useTextChatStore()
    await dms.load()
    await text.openChannel(DM_ALICE)
    expect(text.activeChannel?.id).toBe(DM_ALICE)
    expect(text.activeChannel?.type).toBe("dm")
    // The DM is not in roomStore.rooms; the channel cleanup must keep it open.
    dms.onCreated({ room_id: DM_BOB, other_user_id: BOB })
    await Promise.resolve()
    expect(text.activeChannel?.id).toBe(DM_ALICE)
  })

  it("drops a list response that resolves after an account switch", async () => {
    let resolve!: (v: unknown) => void
    api.getDirectMessages.mockReturnValue(new Promise((r) => (resolve = r)))
    const dms = useDirectMessagesStore()
    const pending = dms.load()
    dms.reset()
    resolve({
      dms: [{ room_id: DM_ALICE, other_user_id: ALICE, last_message: message(DM_ALICE, 1, 100) }],
      blocked: [BOB],
    })
    await pending
    expect(dms.byRoom).toEqual({})
    expect(dms.isBlocked(BOB)).toBe(false)
    expect(dms.loaded).toBe(false)
  })

  it("falls back to the previous message when the newest is deleted", async () => {
    const dms = useDirectMessagesStore()
    api.getDirectMessages.mockResolvedValue({
      dms: [{ room_id: DM_ALICE, other_user_id: ALICE, last_message: message(DM_ALICE, 2, 200) }],
      blocked: [],
    })
    await dms.load()
    api.getDirectMessages.mockResolvedValue({
      dms: [{ room_id: DM_ALICE, other_user_id: ALICE, last_message: message(DM_ALICE, 1, 100) }],
      blocked: [],
    })
    dms.onMessageDeleted(DM_ALICE, `${DM_ALICE}-2`)
    await vi.waitFor(() => expect(dms.byRoom[DM_ALICE].lastMessage?.seq).toBe(1))
  })

  it("does not reload the list for a server channel message", async () => {
    const dms = useDirectMessagesStore()
    api.getDirectMessages.mockResolvedValue({ dms: [], blocked: [] })
    await dms.load()
    const CHANNEL = "20261110145113MiTbtB"
    useRoomStore().rooms = [
      {
        id: CHANNEL,
        name: "chat",
        type: "text",
        user_count: 0,
        max_users: 0,
        category: "",
        sort_order: 0,
        world: "",
      },
    ]
    dms.onMessage(message(CHANNEL, 1, 100))
    await Promise.resolve()
    expect(api.getDirectMessages).toHaveBeenCalledTimes(1)
  })

  it("keeps a DM created while an older list request was in flight", async () => {
    let resolve!: (v: unknown) => void
    api.getDirectMessages.mockReturnValue(new Promise((r) => (resolve = r)))
    const dms = useDirectMessagesStore()
    const pending = dms.load()
    dms.onCreated({ room_id: DM_BOB, other_user_id: BOB })
    resolve({
      dms: [{ room_id: DM_ALICE, other_user_id: ALICE, last_message: null }],
      blocked: [],
    })
    await pending
    expect(dms.isDM(DM_BOB)).toBe(true)
    expect(dms.isDM(DM_ALICE)).toBe(true)
  })
})
