import { beforeEach, describe, expect, it, vi } from "vitest"
import { createPinia, setActivePinia } from "pinia"

const api = vi.hoisted(() => ({
  getTextMessages: vi.fn(),
  getTextUnread: vi.fn(),
  setTextNotify: vi.fn(),
}))
vi.mock("@/services/api", () => ({ apiService: api }))
vi.mock("@/services/sounds", () => ({ playMention: vi.fn() }))
vi.mock("@/services/platform", () => ({ notifyAttention: vi.fn() }))
const ws = vi.hoisted(() => ({
  sendGlobalMessage: vi.fn(),
  isGlobalConnected: vi.fn(() => true),
}))
vi.mock("@/services/websocket", () => ({ wsService: ws }))

import { useTextChatStore } from "./textChat"
import type { TextHistoryPage, TextMessage, TextUnreadResponse } from "@/types/textChat"

const ROOM = "20261110145113MiTbtB"
const SENDER = "qkUrdzLDoqslx8EEy2cM7Q=="

function message(seq: number): TextMessage {
  return {
    id: `m${seq}`,
    seq,
    room_id: ROOM,
    sender_id: SENDER,
    content: `message ${seq}`,
    created_at_ts: 1_700_000_000_000 + seq,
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

function page(seqs: number[], over: Partial<TextHistoryPage> = {}): TextHistoryPage {
  return {
    messages: seqs.map(message),
    replied: {},
    has_more_before: false,
    has_more_after: false,
    ...over,
  }
}

function unread(lastRead: number, newest: number): TextUnreadResponse {
  return {
    available: true,
    channels: [
      {
        room_id: ROOM,
        last_read_seq: lastRead,
        newest_seq: newest,
        mention_count: 0,
        notify_mode: "all",
        muted_until: null,
      },
    ],
  }
}

/** A promise resolved by hand, to interleave events with a request. */
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}

describe("text chat store", () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    ws.isGlobalConnected.mockReturnValue(true)
  })

  it("keeps a live message that arrives while the page is loading", async () => {
    const store = useTextChatStore()
    const request = deferred<TextHistoryPage>()
    api.getTextMessages.mockReturnValue(request.promise)

    const loading = store.openChannel(ROOM)
    // The server read the page (seq 1-2) before seq 3 was stored.
    store.onMessageNew({ room_id: ROOM, message: message(3) })
    request.resolve(page([1, 2]))
    await loading

    expect(store.views[ROOM].messages.map((m) => m.seq)).toEqual([1, 2, 3])
  })

  it("does not duplicate a live message the loaded page already has", async () => {
    const store = useTextChatStore()
    const request = deferred<TextHistoryPage>()
    api.getTextMessages.mockReturnValue(request.promise)

    const loading = store.openChannel(ROOM)
    store.onMessageNew({ room_id: ROOM, message: message(3) })
    request.resolve(page([1, 2, 3]))
    await loading

    expect(store.views[ROOM].messages.map((m) => m.seq)).toEqual([1, 2, 3])
  })

  it("drops buffered messages when the loaded page is not the newest", async () => {
    const store = useTextChatStore()
    const request = deferred<TextHistoryPage>()
    api.getTextMessages.mockReturnValue(request.promise)

    // Unread messages: the channel opens around the last read position.
    api.getTextUnread.mockResolvedValue(unread(2, 89))
    await store.loadUnread()
    const loading = store.openChannel(ROOM)
    store.onMessageNew({ room_id: ROOM, message: message(90) })
    request.resolve(page([1, 2, 3], { has_more_after: true }))
    await loading

    expect(store.views[ROOM].messages.map((m) => m.seq)).toEqual([1, 2, 3])
  })

  it("does not append a message deleted during the load", async () => {
    const store = useTextChatStore()
    const request = deferred<TextHistoryPage>()
    api.getTextMessages.mockReturnValue(request.promise)

    const loading = store.openChannel(ROOM)
    store.onMessageNew({ room_id: ROOM, message: message(3) })
    store.onMessageDeleted({ room_id: ROOM, id: "m3", newest_seq: 2 })
    request.resolve(page([1, 2]))
    await loading

    expect(store.views[ROOM].messages.map((m) => m.seq)).toEqual([1, 2])
  })

  it("clears the unread state when the newest message is deleted", async () => {
    const store = useTextChatStore()
    api.getTextUnread.mockResolvedValue(unread(9, 9))
    await store.loadUnread()
    expect(store.isUnread(ROOM)).toBe(false)

    store.onMessageNew({ room_id: ROOM, message: message(10) })
    expect(store.isUnread(ROOM)).toBe(true)

    store.onMessageDeleted({ room_id: ROOM, id: "m10", newest_seq: 9 })
    expect(store.isUnread(ROOM)).toBe(false)
  })

  it("takes the server's newest seq on resync, unless a newer message is live", async () => {
    const store = useTextChatStore()
    api.getTextUnread.mockResolvedValue(unread(9, 10))
    await store.loadUnread()
    expect(store.isUnread(ROOM)).toBe(true)

    // Seq 10 was deleted while disconnected (the delete event was missed).
    api.getTextUnread.mockResolvedValue(unread(9, 9))
    await store.loadUnread()
    expect(store.isUnread(ROOM)).toBe(false)

    // A message announced during the request is newer than the response.
    const request = deferred<TextUnreadResponse>()
    api.getTextUnread.mockReturnValue(request.promise)
    const loading = store.loadUnread()
    store.onMessageNew({ room_id: ROOM, message: message(11) })
    request.resolve(unread(9, 9))
    await loading
    expect(store.isUnread(ROOM)).toBe(true)
  })

  describe("outbox", () => {
    const sends = () =>
      ws.sendGlobalMessage.mock.calls.filter(([type]) => type === "text_message_send")

    it("queues a message written offline and sends it after the reconnect", async () => {
      vi.useFakeTimers()
      try {
        const store = useTextChatStore()
        ws.isGlobalConnected.mockReturnValue(false)
        store.sendMessage(ROOM, "first")
        store.sendMessage(ROOM, "second")
        expect(store.pending.map((p) => p.status)).toEqual(["queued", "queued"])
        expect(sends()).toHaveLength(0)

        ws.isGlobalConnected.mockReturnValue(true)
        const flushing = store.flushOutbox()
        await vi.advanceTimersByTimeAsync(2000)
        await flushing

        const sent = sends().map(([, data]) => (data as { content: string }).content)
        expect(sent).toEqual(["first", "second"])
        expect(store.pending.every((p) => p.status === "sending")).toBe(true)

        // The echo with the nonce confirms the message.
        const nonce = store.pending[0].nonce
        store.onMessageNew({ room_id: ROOM, message: message(1), nonce })
        expect(store.pending.map((p) => p.content)).toEqual(["second"])
      } finally {
        vi.useRealTimers()
      }
    })

    it("puts an unconfirmed send back in the queue when the socket drops", () => {
      const store = useTextChatStore()
      store.sendMessage(ROOM, "hello")
      expect(store.pending[0].status).toBe("sending")

      store.onConnectionLost()
      expect(store.pending[0].status).toBe("queued")
    })

    it("keeps the same nonce when a queued message is resent", async () => {
      vi.useFakeTimers()
      try {
        const store = useTextChatStore()
        store.sendMessage(ROOM, "hello")
        const firstNonce = (sends()[0][1] as { nonce: string }).nonce
        store.onConnectionLost()

        const flushing = store.flushOutbox()
        await vi.advanceTimersByTimeAsync(2000)
        await flushing
        const resentNonce = (sends()[1][1] as { nonce: string }).nonce
        // The server dedupes by nonce, so a resend never duplicates.
        expect(resentNonce).toBe(firstNonce)
      } finally {
        vi.useRealTimers()
      }
    })

    it("sends a GIF reference with an otherwise empty message", () => {
      const gif = {
        provider: "klipy",
        id: "8041071659142944",
        url: "https://static.klipy.com/ii/e2e/aa/clip.mp4",
        preview_url: "https://static.klipy.com/ii/e2e/aa/poster.jpg",
        width: 498,
        height: 498,
        title: "Hello",
      } as const
      const store = useTextChatStore()
      store.sendMessage(ROOM, "", { ids: [], attachments: [] }, gif)

      expect(store.pending).toHaveLength(1)
      expect(store.pending[0].content).toBe("")
      expect((sends()[0][1] as { gif: unknown }).gif).toEqual(gif)
    })

    it("sends a community post when asked, without the draft toggle", () => {
      const store = useTextChatStore()
      const none = { ids: [], attachments: [] }
      store.sendMessage(ROOM, "long read", none, null, { community: true })
      store.sendMessage(ROOM, "plain")

      expect(store.pending.map((p) => !!p.community)).toEqual([true, false])
      expect((sends()[0][1] as { community?: boolean }).community).toBe(true)
    })

    it("never sends a slash command as a community post", () => {
      const store = useTextChatStore()
      store.sendMessage(ROOM, "/d20", { ids: [], attachments: [] }, null, { community: true })

      expect(store.pending[0].community).toBeUndefined()
    })
  })

  describe("composer picker dock", () => {
    it("toggles the emoji and GIF tabs like a pair", () => {
      const store = useTextChatStore()
      expect(store.composerPanel).toBeNull()

      store.toggleComposerPanel("emoji")
      expect(store.composerPanel).toBe("emoji")

      // The other tab switches instead of closing the panel.
      store.toggleComposerPanel("gif")
      expect(store.composerPanel).toBe("gif")

      // The active tab closes it.
      store.toggleComposerPanel("gif")
      expect(store.composerPanel).toBeNull()
    })

    it("closes with the channel and through closeComposerPanel", () => {
      const store = useTextChatStore()
      store.openComposerPanel("emoji")
      store.closeChannel()
      expect(store.composerPanel).toBeNull()

      store.openComposerPanel("gif")
      store.closeComposerPanel()
      expect(store.composerPanel).toBeNull()
    })
  })
})

describe("ephemeral replies", () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  function sentNonce(): string {
    const sends = ws.sendGlobalMessage.mock.calls.filter(
      (c: unknown[]) => c[0] === "text_message_send",
    )
    return (sends[sends.length - 1]?.[1] as { nonce: string }).nonce
  }

  function ephemeralLines(store: ReturnType<typeof useTextChatStore>) {
    return (store.systemLines[ROOM] ?? []).filter((l) => l.kind === "ephemeral")
  }

  it("turns a refused command into a private reply", () => {
    const store = useTextChatStore()
    store.sendMessage(ROOM, "/remindme yesterday")
    const nonce = sentNonce()
    store.onError({ code: "invalid", message: "That time is in the past", nonce })

    expect(store.pending).toHaveLength(0)
    const [line] = ephemeralLines(store)
    expect(line?.kind === "ephemeral" && line.ephemeral).toMatchObject({
      kind: "error",
      content: "/remindme yesterday",
      message: "That time is in the past",
    })
  })

  it("keeps other refusals as failed messages", () => {
    const store = useTextChatStore()
    store.sendMessage(ROOM, "hello")
    store.onError({ code: "invalid", message: "Too long", nonce: sentNonce() })
    store.sendMessage(ROOM, "/d20")
    store.onError({ code: "write_failed", message: "Couldn't save", nonce: sentNonce() })

    expect(store.pending.map((p) => p.status)).toEqual(["failed", "failed"])
    expect(ephemeralLines(store)).toHaveLength(0)
  })

  it("shows /reminders privately and keeps its rows current", () => {
    const store = useTextChatStore()
    store.sendMessage(ROOM, "/reminders")
    const nonce = sentNonce()
    const due = Date.now() + 3_600_000
    store.onEphemeral({
      room_id: ROOM,
      nonce,
      ephemeral: {
        id: nonce,
        room_id: ROOM,
        created_at_ts: Date.now(),
        kind: "reminders",
        reminders: [
          { message_id: "r1", due_at_ts: due },
          { message_id: "r2", due_at_ts: due + 1000 },
        ],
      },
    })
    expect(store.pending).toHaveLength(0)

    const remindme = (id: string, command: TextMessage["command"]): TextMessage => ({
      ...message(1),
      id,
      content: "/remindme 1h",
      command,
    })
    // r2 moves before r1; r1 is cancelled.
    store.onMessageUpdated({
      room_id: ROOM,
      id: "r2",
      message: remindme("r2", { name: "remindme", due_at_ts: due - 1000 }),
    })
    store.onMessageUpdated({
      room_id: ROOM,
      id: "r1",
      message: remindme("r1", { name: "remindme", due_at_ts: due, cancelled: true }),
    })
    const [line] = ephemeralLines(store)
    const rows =
      line?.kind === "ephemeral" && line.ephemeral.kind === "reminders"
        ? line.ephemeral.reminders
        : []
    expect(rows).toEqual([{ message_id: "r2", due_at_ts: due - 1000, tz: undefined }])

    store.dismissEphemeral(ROOM, nonce)
    expect(ephemeralLines(store)).toHaveLength(0)
  })

  it("runs a bot command and follows its lines by the invoke nonce", () => {
    vi.useFakeTimers()
    const store = useTextChatStore()
    const BOT = "Rb0tdzLDoqslx8EEy2cM7Q=="
    store.invokeBotCommand(ROOM, { bot_id: BOT, name: "weather" }, { city: "Oslo" })
    const call = ws.sendGlobalMessage.mock.calls.find(
      ([type]) => type === "text_interaction_invoke",
    )
    const sent = call?.[1] as { nonce: string; options: unknown; bot_id: string }
    expect(sent.bot_id).toBe(BOT)
    expect(sent.options).toEqual({ city: "Oslo" })
    const status = () => {
      const [line] = ephemeralLines(store)
      return line?.kind === "ephemeral" && line.ephemeral.kind === "bot_status"
        ? line.ephemeral.status
        : line?.kind === "ephemeral"
          ? line.ephemeral.kind
          : null
    }
    expect(status()).toBe("sending")

    // The server's answer replaces the line; a public answer dismisses it.
    const base = {
      id: sent.nonce,
      room_id: ROOM,
      created_at_ts: Date.now(),
      bot_id: BOT,
      command: "weather",
    }
    store.onEphemeral({
      room_id: ROOM,
      ephemeral: { ...base, kind: "bot_status", status: "thinking" },
    })
    expect(status()).toBe("thinking")
    store.onEphemeral({ room_id: ROOM, ephemeral: { ...base, kind: "bot", content: "Sunny" } })
    expect(status()).toBe("bot")
    expect(ephemeralLines(store)).toHaveLength(1)
    store.onEphemeralDismiss({ room_id: ROOM, id: sent.nonce })
    expect(ephemeralLines(store)).toHaveLength(0)

    // Never answered at all: it turns into a failure.
    store.invokeBotCommand(ROOM, { bot_id: BOT, name: "weather" }, {})
    vi.advanceTimersByTime(11_000)
    expect(status()).toBe("failed")
    vi.useRealTimers()
  })

  it("refuses a bot command while offline", () => {
    ws.isGlobalConnected.mockReturnValueOnce(false)
    const store = useTextChatStore()
    ws.sendGlobalMessage.mockClear()
    store.invokeBotCommand(ROOM, { bot_id: "Rb0tdzLDoqslx8EEy2cM7Q==", name: "weather" }, {})
    expect(ws.sendGlobalMessage).not.toHaveBeenCalled()
    const [line] = ephemeralLines(store)
    expect(
      line?.kind === "ephemeral" && line.ephemeral.kind === "bot_status" && line.ephemeral.status,
    ).toBe("failed")
  })
})
