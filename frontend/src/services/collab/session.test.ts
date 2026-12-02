import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  COMMIT_ACK_TIMEOUT_MS,
  COMMIT_DEBOUNCE_MS,
  COMMUNITY_MAX_LENGTH,
  CollabSession,
  REMOTE_COMMIT_FALLBACK_MS,
  type CollabDraft,
} from "./session"

// A fake of the Go hub (backend/internal/websocket/textchat_collab.go):
// sessions with ids, seed/seeded, relay to the others, commit_needed when a
// typist leaves, commits stored and broadcast like text_message_updated.
// Delivery is synchronous; a client offline gets nothing.

const MESSAGE_ID = "1764710000000000"

interface FakeSession {
  id: string
  participants: Set<Client>
  seeder: Client | null
  seeded: boolean
  log: string[]
  contributors: Set<string>
}

class Hub {
  stored = "Plan: pizza"
  session: FakeSession | null = null
  clients: Client[] = []
  private nextId = 1

  receive(from: Client, type: string, data: Record<string, unknown>) {
    switch (type) {
      case "text_collab_join":
        return this.join(from)
      case "text_collab_update":
        return this.update(from, data.update as string)
      case "text_collab_commit":
        return this.commit(from, data.content as string, data.state as string)
      case "text_collab_leave":
        return this.leave(from)
    }
  }

  private join(c: Client) {
    let s = this.session
    if (!s) {
      s = {
        id: `s${this.nextId++}`,
        participants: new Set(),
        seeder: null,
        seeded: false,
        log: [],
        contributors: new Set(),
      }
      this.session = s
    }
    s.participants.add(c)
    let seed = false
    if (!s.seeded && (s.seeder === null || s.seeder === c)) {
      s.seeder = c
      seed = true
    }
    c.deliver("text_collab_state", {
      session_id: s.id,
      updates: [...s.log],
      seed,
      seeded: s.seeded,
      content: this.stored,
    })
  }

  private update(c: Client, update: string) {
    const s = this.session
    if (!s || !s.participants.has(c)) {
      c.deliver("text_collab_closed", { reason: "not_joined" })
      return
    }
    if (!s.seeded && s.seeder !== c) {
      c.deliver("text_error", { code: "invalid", message: "still loading" })
      return
    }
    if (!s.seeded && s.seeder === c) {
      s.seeded = true
      s.seeder = null
    } else {
      s.contributors.add(c.userId)
    }
    s.log.push(update)
    for (const p of s.participants)
      if (p !== c) p.deliver("text_collab_update", { update, user_id: c.userId })
  }

  private commit(c: Client, content: string, state: string) {
    const s = this.session
    if (!s || !s.participants.has(c)) {
      c.deliver("text_collab_closed", { reason: "not_joined" })
      return
    }
    if (!s.seeded) {
      c.deliver("text_error", { code: "invalid", message: "still loading" })
      return
    }
    s.contributors.clear()
    s.log.push(state)
    for (const p of s.participants)
      if (p !== c) p.deliver("text_collab_update", { update: state, user_id: c.userId })
    c.deliver("text_collab_committed", {})
    if (content !== this.stored) {
      this.stored = content
      // text_message_updated reaches everyone viewing the channel.
      for (const v of this.clients) if (v.online) v.session?.setStoredContent(content)
    }
  }

  leave(c: Client) {
    const s = this.session
    if (!s || !s.participants.has(c)) return
    s.participants.delete(c)
    if (s.participants.size === 0) {
      this.session = null
      return
    }
    if (s.seeder === c && !s.seeded) {
      const next = [...s.participants][0]
      s.seeder = next
      next.deliver("text_collab_state", {
        session_id: s.id,
        updates: [],
        seed: true,
        seeded: false,
        content: this.stored,
      })
    }
    const stillThere = [...s.participants].some((p) => p.userId === c.userId)
    if (s.contributors.has(c.userId) && !stillThere) {
      for (const p of s.participants) p.deliver("text_collab_commit_needed", {})
    }
  }
}

class Client {
  online = true
  session: CollabSession | null = null
  /** Messages the server would get while we're offline are dropped. */
  constructor(
    readonly hub: Hub,
    readonly userId: string,
  ) {
    hub.clients.push(this)
  }

  open(draft: CollabDraft | null = null): CollabSession {
    this.session = new CollabSession({
      messageId: MESSAGE_ID,
      storedContent: this.hub.stored,
      allowEmpty: () => false,
      draft,
      transport: {
        isConnected: () => this.online,
        send: (type, data) => {
          if (this.online) this.hub.receive(this, type, data)
        },
      },
      codec: {
        encode: (text) => text.trim(),
        decode: (content) => ({ text: content, mentions: new Map() }),
        length: (content) => Array.from(content).length,
      },
    })
    this.session.join()
    return this.session
  }

  deliver(type: string, data: Record<string, unknown>) {
    if (this.online) this.session?.handle(type, { message_id: MESSAGE_ID, ...data })
  }

  type(text: string) {
    this.session!.input(text)
  }

  /** The socket dies: the server drops us from the session. */
  drop() {
    this.online = false
    this.hub.leave(this)
    this.session?.onDisconnected()
  }

  reconnect() {
    this.online = true
    this.session?.setStoredContent(this.hub.stored)
    this.session?.onConnected()
  }
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe("CollabSession", () => {
  it("seeds once; a second editor waits read-only for the seed", () => {
    const hub = new Hub()
    const alice = new Client(hub, "alice")
    const bob = new Client(hub, "bob")
    const a = alice.open()
    const b = bob.open()
    expect(a.text).toBe("Plan: pizza")
    expect(b.text).toBe("Plan: pizza")
    expect(b.ready).toBe(true)
    // One copy of the text, not two.
    a.input("Plan: pizza!")
    expect(b.text).toBe("Plan: pizza!")
  })

  // Finding 2: received edits are saved even if their typist drops.
  it("saves the edit of a typist who dropped before their save", async () => {
    const hub = new Hub()
    const alice = new Client(hub, "alice")
    const bob = new Client(hub, "bob")
    alice.open()
    const b = bob.open()
    bob.type("Plan: pizza and salad")
    expect(alice.session!.status).toBe("unsaved") // not "Saved"
    bob.drop() // before the debounce fired
    await vi.advanceTimersByTimeAsync(0)
    expect(hub.stored).toBe("Plan: pizza and salad")
    expect(alice.session!.status).toBe("saved")
    expect(b.status).toBe("connecting")
  })

  it("saves received edits after the fallback if their typist went quiet", async () => {
    const hub = new Hub()
    const alice = new Client(hub, "alice")
    const bob = new Client(hub, "bob")
    alice.open()
    bob.open()
    // Bob's own save is lost (e.g. his tab froze): drop only his commits.
    const send = hub.receive.bind(hub)
    hub.receive = (from, type, data) => {
      if (from === bob && type === "text_collab_commit") return
      send(from, type, data)
    }
    bob.type("Plan: pizza and salad")
    await vi.advanceTimersByTimeAsync(REMOTE_COMMIT_FALLBACK_MS)
    expect(hub.stored).toBe("Plan: pizza and salad")
  })

  // Finding 3: Done keeps the editor open when the save fails.
  it("close() keeps the text when validation fails", async () => {
    const hub = new Hub()
    const s = new Client(hub, "alice").open()
    s.input("x".repeat(COMMUNITY_MAX_LENGTH + 1))
    expect(await s.close()).toBe(false)
    expect(s.isDisposed).toBe(false)
    expect(s.error).toContain(`${COMMUNITY_MAX_LENGTH}`)
    expect(s.text.length).toBe(COMMUNITY_MAX_LENGTH + 1)
    s.discard()
    expect(s.isDisposed).toBe(true)
    expect(hub.stored).toBe("Plan: pizza")
  })

  it("close() fails while offline and keeps the text", async () => {
    const hub = new Hub()
    const alice = new Client(hub, "alice")
    const s = alice.open()
    s.input("Plan: pizza, offline edit")
    alice.drop()
    expect(await s.close()).toBe(false)
    expect(s.isDisposed).toBe(false)
    expect(s.text).toBe("Plan: pizza, offline edit")
  })

  it("close() waits for the server's ack", async () => {
    const hub = new Hub()
    const alice = new Client(hub, "alice")
    const s = alice.open()
    // The server swallows the commit: no ack.
    const send = hub.receive.bind(hub)
    hub.receive = (from, type, data) => {
      if (type !== "text_collab_commit") send(from, type, data)
    }
    s.input("Plan: pizza!")
    const closing = s.close()
    await vi.advanceTimersByTimeAsync(COMMIT_ACK_TIMEOUT_MS)
    expect(await closing).toBe(false)
    expect(s.isDisposed).toBe(false)

    hub.receive = send
    expect(await s.close()).toBe(true)
    expect(s.isDisposed).toBe(true)
    expect(hub.stored).toBe("Plan: pizza!")
  })

  // Finding 4: a rejoin never brings back a stale document.
  it("rejoining after others saved shows their text and never reverts it", async () => {
    const hub = new Hub()
    const alice = new Client(hub, "alice")
    const bob = new Client(hub, "bob")
    const a = alice.open()
    const b = bob.open()
    alice.drop()
    b.input("Plan: pizza and salad")
    expect(await b.close()).toBe(true) // saved, session ends
    expect(hub.session).toBeNull()

    alice.reconnect()
    expect(a.text).toBe("Plan: pizza and salad")
    expect(a.conflictText).toBeNull()
    await vi.advanceTimersByTimeAsync(COMMIT_DEBOUNCE_MS * 4)
    expect(hub.stored).toBe("Plan: pizza and salad")
  })

  it("unsaved text from before a disconnect becomes a conflict, not a save", async () => {
    const hub = new Hub()
    const alice = new Client(hub, "alice")
    const bob = new Client(hub, "bob")
    const a = alice.open()
    const b = bob.open()
    a.input("Plan: pizza, mine")
    alice.drop() // before her save
    // Bob got the change through the relay and saves it with his own.
    b.input("Plan: sushi")
    expect(await b.close()).toBe(true)

    alice.reconnect()
    expect(a.text).toBe("Plan: sushi")
    expect(a.conflictText).toBe("Plan: pizza, mine")
    await vi.advanceTimersByTimeAsync(REMOTE_COMMIT_FALLBACK_MS * 2)
    expect(hub.stored).toBe("Plan: sushi")
  })

  it("carries unsaved text over when nothing changed meanwhile", async () => {
    const hub = new Hub()
    const alice = new Client(hub, "alice")
    const a = alice.open()
    a.input("Plan: pizza, offline")
    alice.drop()
    alice.reconnect() // the session ended; a new one starts
    expect(a.conflictText).toBeNull()
    expect(a.text).toBe("Plan: pizza, offline")
    await vi.advanceTimersByTimeAsync(COMMIT_DEBOUNCE_MS)
    expect(hub.stored).toBe("Plan: pizza, offline")
  })

  // Found while fixing 4: joining a different live session duplicated text.
  it("rejoining a session someone else restarted never duplicates the text", async () => {
    const hub = new Hub()
    const alice = new Client(hub, "alice")
    const bob = new Client(hub, "bob")
    const carol = new Client(hub, "carol")
    const a = alice.open()
    const b = bob.open()
    alice.drop()
    expect(await b.close()).toBe(true) // session ends
    const c = carol.open() // a new session, seeded from the stored text

    alice.reconnect()
    expect(a.text).toBe("Plan: pizza")
    a.input("Plan: pizza tonight")
    expect(c.text).toBe("Plan: pizza tonight")
    await vi.advanceTimersByTimeAsync(COMMIT_DEBOUNCE_MS)
    expect(hub.stored).toBe("Plan: pizza tonight")
  })

  it("an unmounted editor returns its unsaved text as a draft", () => {
    const hub = new Hub()
    const alice = new Client(hub, "alice")
    const s = alice.open()
    alice.online = false // the best-effort save can't go out
    s.input("ignored while not ready")
    alice.online = true
    s.input("Plan: pizza, draft")
    alice.online = false
    const draft = s.destroy()
    expect(draft).toEqual({
      text: "Plan: pizza, draft",
      content: "Plan: pizza, draft",
      knownStored: "Plan: pizza",
    })

    // Reopening applies it (nothing changed meanwhile).
    alice.online = true
    hub.session = null
    const again = alice.open(draft)
    expect(again.text).toBe("Plan: pizza, draft")
  })
})
