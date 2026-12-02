// One client's side of live co-editing a community post
// (docs/specs/CHAT_SYSTEM.md §7.19), without Vue or the DOM so it can be
// tested against a fake hub. useCollabEdit wires it to the socket, the
// textarea and the stores.
//
// The Yjs document holds "text" (what the textarea shows: "@Name",
// ":shortcode:") and "mentions" ("@Name" -> token). The server relays
// updates without reading them; text is stored only through a commit.
//
// Invariants that keep text from being lost or duplicated:
// - Read-only until the document holds the post (seeded or seed received).
// - A document is only ever merged with the session it came from
//   (session_id). After a session change the client starts from the new
//   document and re-applies its own unsaved text only when nothing changed
//   meanwhile (planRejoin); otherwise it offers it to copy (conflictText).
// - Text received from others counts as unsaved until the post's stored
//   content matches it; if nobody saves it, this client does.
// - close() resolves only once the server acknowledged the save.

import * as Y from "yjs"
import { base64ToBytes, bytesToBase64, diffText } from "./textDiff"
import { planRejoin } from "./rejoin"

export const COMMUNITY_MAX_LENGTH = 8000
/** Save after this long without typing... */
export const COMMIT_DEBOUNCE_MS = 1500
/** ...but at least this often while typing goes on. */
export const COMMIT_MAX_WAIT_MS = 5000
/** Save others' changes ourselves if nobody did within this time. */
export const REMOTE_COMMIT_FALLBACK_MS = 6000
/** How long close() waits for the server to confirm the save. */
export const COMMIT_ACK_TIMEOUT_MS = 10_000

const REMOTE = "remote"
const LOCAL = "local"
const SEED = "seed"

export type CollabStatus = "connecting" | "saved" | "unsaved" | "saving" | "error" | "closed"

export interface CollabTransport {
  send(type: string, data: Record<string, unknown>): void
  isConnected(): boolean
}

export interface CollabCodec {
  /** Textarea text + mentions -> stored content (synchronous). */
  encode(text: string, mentions: Map<string, string>): string
  /** Stored content -> textarea text + mentions. */
  decode(content: string): { text: string; mentions: Map<string, string> }
  /** Loads what encode needs (custom emoji shortcodes) before a save. */
  prepare?(text: string): Promise<void>
  /** Characters of stored content as the server counts them. */
  length(content: string): number
}

/** Unsaved text kept when the editor unmounts (see useCollabEdit). */
export interface CollabDraft {
  text: string
  /** text, encoded. */
  content: string
  /** The stored content the draft's document included. */
  knownStored: string
}

export interface CollabSessionOptions {
  messageId: string
  /** The post's stored content as the client knows it now. */
  storedContent: string
  /** Attachments or a GIF: the text may be empty. */
  allowEmpty: () => boolean
  transport: CollabTransport
  codec: CollabCodec
  /** Unsaved text from an earlier editor (re-applied like a rejoin). */
  draft?: CollabDraft | null
  /** The view's selection, kept across remote changes. */
  getSelection?: () => [number, number] | null
  setSelection?: (start: number, end: number) => void
  /** Anything visible changed. */
  onChange?: () => void
}

interface Waiter {
  resolve: (ok: boolean) => void
  timer: ReturnType<typeof setTimeout>
}

export class CollabSession {
  readonly messageId: string
  text = ""
  ready = false
  status: CollabStatus = "connecting"
  error = ""
  participants: string[] = []
  /** Why the server ended the session (access revoked, post deleted). */
  closedReason: string | null = null
  /** Our text from before a reconnect that could not be merged safely. */
  conflictText: string | null = null

  private doc: Y.Doc
  private ytext: Y.Text
  private ymentions: Y.Map<string>
  private readonly opts: CollabSessionOptions
  /** The session our document belongs to; null before the first state. */
  private sessionId: string | null = null
  private hasDoc = false
  /** The stored content our document is known to include. */
  private knownStored: string
  /** The latest stored content (from the server or the message). */
  private storedContent: string
  /** Our own edits not committed yet. */
  private dirty = false
  /** Others' edits we hold that nobody has stored yet. */
  private remoteUnsaved = false
  /** A commit is waiting for its ack; the content it sent. */
  private inFlight: string | null = null
  private commitTimer: ReturnType<typeof setTimeout> | null = null
  private fallbackTimer: ReturnType<typeof setTimeout> | null = null
  private firstDirtyAt = 0
  private waiters: Waiter[] = []
  /** Text to re-apply once the document is ready (rejoin or draft). */
  private pendingCarry: {
    ourContent: string
    ourText: string
    ourMentions: Map<string, string>
    knownStored: string
  } | null = null
  private disposed = false

  constructor(opts: CollabSessionOptions) {
    this.opts = opts
    this.messageId = opts.messageId
    this.storedContent = opts.storedContent
    this.knownStored = opts.storedContent
    this.doc = new Y.Doc()
    this.ytext = this.doc.getText("text")
    this.ymentions = this.doc.getMap<string>("mentions")
    this.doc.on("update", this.onDocUpdate)
    if (opts.draft) {
      this.pendingCarry = {
        ourContent: opts.draft.content,
        ourText: opts.draft.text,
        ourMentions: new Map(),
        knownStored: opts.draft.knownStored,
      }
    }
  }

  // --- Document -----------------------------------------------------------

  private onDocUpdate = (update: Uint8Array, origin: unknown) => {
    // Remote updates came from the server; the seed is sent explicitly.
    if (origin === REMOTE || origin === SEED || this.disposed) return
    this.send("text_collab_update", { update: bytesToBase64(update) })
  }

  private resetDoc() {
    this.doc.off("update", this.onDocUpdate)
    this.doc.destroy()
    this.doc = new Y.Doc()
    this.ytext = this.doc.getText("text")
    this.ymentions = this.doc.getMap<string>("mentions")
    this.doc.on("update", this.onDocUpdate)
  }

  private encodeCurrent(): string {
    return this.opts.codec.encode(this.ytext.toString(), new Map(this.ymentions.entries()))
  }

  /** Applies remote updates, keeping the view's selection in place. */
  private applyRemote(updates: Uint8Array[]): boolean {
    const before = this.ytext.toString()
    const sel = this.opts.getSelection?.() ?? null
    const rel = sel ? sel.map((i) => Y.createRelativePositionFromTypeIndex(this.ytext, i)) : null
    this.doc.transact(() => {
      for (const u of updates) Y.applyUpdate(this.doc, u, REMOTE)
    }, REMOTE)
    this.text = this.ytext.toString()
    if (rel) {
      const [s, e] = rel.map((r) => Y.createAbsolutePositionFromRelativePosition(r, this.doc))
      if (s && e) this.opts.setSelection?.(s.index, e.index)
    }
    return this.text !== before
  }

  private seedFrom(content: string) {
    const decoded = this.opts.codec.decode(content)
    this.doc.transact(() => {
      for (const [label, token] of decoded.mentions) this.ymentions.set(label, token)
      this.ytext.insert(0, decoded.text)
    }, SEED)
    this.text = this.ytext.toString()
    // Always sent, even with no text, so the server knows it is seeded.
    this.send("text_collab_update", { update: bytesToBase64(Y.encodeStateAsUpdate(this.doc)) })
  }

  // --- Input --------------------------------------------------------------

  /** The view's text changed: one document change. */
  input(value: string, caret?: number) {
    if (!this.ready || this.disposed) return
    const change = diffText(this.ytext.toString(), value, caret)
    if (!change) return
    this.doc.transact(() => {
      if (change.remove) this.ytext.delete(change.index, change.remove)
      if (change.insert) this.ytext.insert(change.index, change.insert)
    }, LOCAL)
    this.text = this.ytext.toString()
    this.markDirty()
    this.changed()
  }

  // --- Saving -------------------------------------------------------------

  private markDirty() {
    if (!this.dirty) this.firstDirtyAt = Date.now()
    this.dirty = true
    this.status = "unsaved"
    if (this.commitTimer) clearTimeout(this.commitTimer)
    const wait = Math.min(
      COMMIT_DEBOUNCE_MS,
      Math.max(0, this.firstDirtyAt + COMMIT_MAX_WAIT_MS - Date.now()),
    )
    this.commitTimer = setTimeout(() => void this.commit(), wait)
  }

  /** Others changed the text: unsaved until the stored content matches. */
  private markRemoteUnsaved() {
    if (this.encodeCurrent() === this.storedContent) return
    this.remoteUnsaved = true
    if (this.status === "saved") this.status = "unsaved"
    if (!this.fallbackTimer) {
      this.fallbackTimer = setTimeout(() => {
        this.fallbackTimer = null
        if (this.remoteUnsaved) void this.commit()
      }, REMOTE_COMMIT_FALLBACK_MS)
    }
  }

  private needsSave(): boolean {
    return this.dirty || this.remoteUnsaved || this.inFlight !== null
  }

  private validate(content: string): string {
    if (!content && !this.opts.allowEmpty()) return "A post can't be empty. Delete it instead."
    if (this.opts.codec.length(content) > COMMUNITY_MAX_LENGTH) {
      return `Community posts are limited to ${COMMUNITY_MAX_LENGTH} characters.`
    }
    return ""
  }

  /** Saves the shared text now (any participant may). */
  async commit(): Promise<void> {
    if (!this.dirty && !this.remoteUnsaved) return
    if (!this.ready || this.disposed || !this.opts.transport.isConnected()) return
    await this.opts.codec.prepare?.(this.ytext.toString())
    this.sendCommit()
  }

  /** Sends the commit synchronously; false if nothing was sent. */
  private sendCommit(): boolean {
    if (this.commitTimer) {
      clearTimeout(this.commitTimer)
      this.commitTimer = null
    }
    if (!this.ready || this.disposed || !this.opts.transport.isConnected()) return false
    const content = this.encodeCurrent()
    const problem = this.validate(content)
    if (problem) {
      this.error = problem
      this.status = "error"
      this.changed()
      return false
    }
    this.error = ""
    this.dirty = false
    this.inFlight = content
    this.status = "saving"
    this.send("text_collab_commit", {
      content,
      state: bytesToBase64(Y.encodeStateAsUpdate(this.doc)),
    })
    this.changed()
    return true
  }

  /**
   * Saves and waits for the server. Resolves true once nothing is left to
   * save; false if the save failed, the connection dropped or it timed out
   * (the text is kept and the session stays open).
   */
  async commitAndWait(): Promise<boolean> {
    if (this.disposed) return false
    if (!this.needsSave()) return true
    if (!this.ready || !this.opts.transport.isConnected()) {
      this.error = "Not connected. Your changes are kept; try again when you're back online."
      this.status = "error"
      this.changed()
      return false
    }
    const result = new Promise<boolean>((resolve) => {
      const waiter: Waiter = {
        resolve,
        timer: setTimeout(() => {
          this.settle(false, waiter)
          this.error = "The server didn't confirm the save. Your changes are kept."
          this.status = "error"
          // Unconfirmed: the next try sends it again instead of waiting.
          this.inFlight = null
          this.dirty = true
          this.changed()
        }, COMMIT_ACK_TIMEOUT_MS),
      }
      this.waiters.push(waiter)
    })
    if (this.inFlight === null) {
      await this.opts.codec.prepare?.(this.ytext.toString())
      // Others' edits we hold are saved too.
      this.dirty = this.dirty || this.remoteUnsaved
      if (!this.sendCommit()) this.settle(false)
    }
    return result
  }

  private settle(ok: boolean, only?: Waiter) {
    const list = only ? [only] : this.waiters
    for (const w of list) {
      clearTimeout(w.timer)
      w.resolve(ok)
    }
    this.waiters = only ? this.waiters.filter((w) => w !== only) : []
  }

  // --- Session ------------------------------------------------------------

  join() {
    if (this.disposed) return
    this.ready = false
    this.status = "connecting"
    this.send("text_collab_join", {})
    this.changed()
  }

  /** The stored content changed (text_message_updated). */
  setStoredContent(content: string) {
    this.storedContent = content
    if (!this.ready) return
    // Every commit's state is relayed to participants before the update,
    // so while connected our document includes what is stored.
    this.knownStored = content
    if (this.remoteUnsaved && this.encodeCurrent() === content) {
      this.remoteUnsaved = false
      if (this.fallbackTimer) {
        clearTimeout(this.fallbackTimer)
        this.fallbackTimer = null
      }
      if (!this.dirty && this.inFlight === null && this.status === "unsaved") this.status = "saved"
      this.changed()
    }
  }

  onConnected() {
    this.join()
  }

  onDisconnected() {
    if (this.disposed) return
    this.ready = false
    this.status = "connecting"
    if (this.inFlight !== null) {
      // Unconfirmed: save again after the rejoin.
      this.inFlight = null
      this.dirty = true
    }
    this.settle(false)
    this.changed()
  }

  /** A text_collab_* (or text_error) event for this message. */
  handle(type: string, data: Record<string, unknown>) {
    if (this.disposed || data.message_id !== this.messageId) return
    switch (type) {
      case "text_collab_state":
        this.onState(data as unknown as StateEvent)
        break
      case "text_collab_update": {
        const changedText = this.applyRemote([base64ToBytes(data.update as string)])
        if (!this.ready && this.status === "connecting") this.becomeReady()
        else if (changedText) this.markRemoteUnsaved()
        this.changed()
        break
      }
      case "text_collab_participants":
        this.participants = data.user_ids as string[]
        this.changed()
        break
      case "text_collab_committed":
        if (this.inFlight !== null) {
          this.knownStored = this.inFlight
          if (this.encodeCurrent() === this.inFlight) this.remoteUnsaved = false
          this.inFlight = null
        }
        if (!this.dirty) this.status = this.remoteUnsaved ? "unsaved" : "saved"
        if (!this.needsSave()) this.settle(true)
        else if (this.waiters.length) {
          // close() is waiting and text changed meanwhile: save that too.
          this.dirty = true
          void this.commit()
        }
        this.changed()
        break
      case "text_collab_commit_needed":
        this.dirty = true
        void this.commit()
        break
      case "text_collab_closed":
        if (data.reason === "not_joined") {
          // The server lost us (a reconnect raced a change): rejoin.
          if (this.inFlight !== null) {
            this.inFlight = null
            this.dirty = true
          }
          this.join()
          return
        }
        this.closedReason = data.reason as string
        this.status = "closed"
        this.settle(false)
        this.teardown()
        this.changed()
        break
      case "text_error":
        if (data.nonce) return
        this.error = data.message as string
        if (this.inFlight !== null) {
          this.inFlight = null
          this.dirty = true
          this.status = "error"
          this.settle(false)
        }
        this.changed()
        break
    }
  }

  private onState(data: StateEvent) {
    const serverContent = data.content ?? this.storedContent
    this.storedContent = serverContent
    if (this.hasDoc && data.session_id !== this.sessionId) {
      // Another session: never merge our old document into it.
      const ourText = this.ytext.toString()
      this.pendingCarry = {
        ourContent: this.encodeCurrent(),
        ourText,
        ourMentions: new Map(this.ymentions.entries()),
        knownStored: this.knownStored,
      }
      this.resetDoc()
      this.hasDoc = false
      this.dirty = false
      this.remoteUnsaved = false
    }
    this.sessionId = data.session_id
    this.applyRemote(data.updates.map(base64ToBytes))
    if (data.seed) {
      // hasDoc is false here: a new session always resets the document.
      this.seedFrom(serverContent)
      this.becomeReady()
    } else if (data.seeded || this.hasDoc) {
      this.becomeReady()
    }
    // Otherwise another editor is seeding: stay read-only until the seed
    // arrives as the first text_collab_update.
    this.changed()
  }

  /** The document holds the post: editing may start. */
  private becomeReady() {
    this.hasDoc = true
    this.ready = true
    this.knownStored = this.storedContent
    this.text = this.ytext.toString()
    if (this.status === "connecting") this.status = "saved"
    this.applyCarry()
    if (this.dirty) this.markDirty()
  }

  private applyCarry() {
    const carry = this.pendingCarry
    if (!carry) return
    this.pendingCarry = null
    const plan = planRejoin({
      ourContent: carry.ourContent,
      knownStored: carry.knownStored,
      serverContent: this.storedContent,
      freshContent: this.encodeCurrent(),
    })
    if (plan === "adopt") return
    if (plan === "conflict") {
      this.conflictText = carry.ourText
      return
    }
    const change = diffText(this.ytext.toString(), carry.ourText)
    if (!change) return
    this.doc.transact(() => {
      for (const [label, token] of carry.ourMentions) {
        if (!this.ymentions.has(label)) this.ymentions.set(label, token)
      }
      if (change.remove) this.ytext.delete(change.index, change.remove)
      if (change.insert) this.ytext.insert(change.index, change.insert)
    }, LOCAL)
    this.text = this.ytext.toString()
    this.dirty = true
  }

  dismissConflict() {
    this.conflictText = null
    this.changed()
  }

  // --- Leaving ------------------------------------------------------------

  /** Saves, waits for the server, then leaves. False keeps it open. */
  async close(): Promise<boolean> {
    if (this.disposed) return true
    const ok = await this.commitAndWait()
    if (!ok) return false
    this.leave()
    return true
  }

  /** Leaves without saving (the user chose to discard). */
  discard() {
    this.dirty = false
    this.remoteUnsaved = false
    this.leave()
  }

  /**
   * The view goes away (unmount). Sends a best-effort save and returns the
   * unsaved text as a draft, or null when nothing is unsaved.
   */
  destroy(): CollabDraft | null {
    if (this.disposed) return null
    const unsaved = this.hasDoc && this.needsSave()
    const draft: CollabDraft | null = unsaved
      ? {
          text: this.ytext.toString(),
          content: this.encodeCurrent(),
          knownStored: this.knownStored,
        }
      : null
    if (unsaved) this.sendCommit()
    this.leave()
    return draft
  }

  private leave() {
    if (this.disposed) return
    this.send("text_collab_leave", {})
    this.settle(false)
    this.teardown()
  }

  private teardown() {
    this.disposed = true
    if (this.commitTimer) clearTimeout(this.commitTimer)
    if (this.fallbackTimer) clearTimeout(this.fallbackTimer)
    this.doc.off("update", this.onDocUpdate)
    this.doc.destroy()
  }

  get isDisposed(): boolean {
    return this.disposed
  }

  private send(type: string, data: Record<string, unknown>) {
    if (!this.opts.transport.isConnected()) return
    this.opts.transport.send(type, { message_id: this.messageId, ...data })
  }

  private changed() {
    this.opts.onChange?.()
  }
}

interface StateEvent {
  message_id: string
  session_id: string
  updates: string[]
  seed: boolean
  seeded?: boolean
  content?: string
}
