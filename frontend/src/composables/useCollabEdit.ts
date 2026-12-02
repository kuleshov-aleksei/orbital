// Live co-editing of a community post (docs/specs/CHAT_SYSTEM.md §7.19).
//
// Every editor holds a Yjs document: "text" is what the textarea shows
// (mentions as "@Name", custom emoji as ":shortcode:") and "mentions" maps
// "@Name" to its token, so any editor can encode the shared text. Updates go
// through the server (text_collab_*), which relays them without reading
// them. The text is saved by committing it (debounced) with the full state.

import { onBeforeUnmount, ref, type Ref } from "vue"
import * as Y from "yjs"
import { wsService, type MessageCallback } from "@/services/websocket"
import { base64ToBytes, bytesToBase64, diffText } from "@/services/collab/textDiff"
import {
  emojiTextLength,
  emojiTextToPlain,
  encodeShortcodes,
  extractShortcodes,
} from "@/services/emoji"
import { decodeMentions, encodeMentions } from "@/utils/mentionText"
import { useCustomEmojisStore, usePermissionsStore, useUsersStore } from "@/stores"
import type {
  TextCollabClosedEvent,
  TextCollabMessageEvent,
  TextCollabParticipantsEvent,
  TextCollabStateEvent,
  TextCollabUpdateEvent,
  TextErrorEvent,
  TextMessage,
} from "@/types/textChat"

export const COMMUNITY_MAX_LENGTH = 8000
/** Save after this long without typing... */
const COMMIT_DEBOUNCE_MS = 1500
/** ...but at least this often while typing goes on. */
const COMMIT_MAX_WAIT_MS = 5000
const REMOTE = "remote"
const LOCAL = "local"
const SEED = "seed"

export type CollabStatus = "connecting" | "saved" | "unsaved" | "saving" | "error" | "closed"

export function useCollabEdit(
  message: () => TextMessage,
  textarea: Ref<HTMLTextAreaElement | null>,
) {
  const usersStore = useUsersStore()
  const permissionsStore = usePermissionsStore()
  const customEmojisStore = useCustomEmojisStore()

  const text = ref("")
  const ready = ref(false)
  const status = ref<CollabStatus>("connecting")
  const error = ref("")
  const participants = ref<string[]>([])
  /** Why the server ended the session (access revoked, post deleted). */
  const closedReason = ref<string | null>(null)

  const doc = new Y.Doc()
  const ytext = doc.getText("text")
  const ymentions = doc.getMap<string>("mentions")
  let dirty = false
  let commitTimer: ReturnType<typeof setTimeout> | null = null
  let firstDirtyAt = 0
  let disposed = false
  /** The document holds the post's text (we seeded it or received the
   * seed). Until then the editor is read-only: anything typed into an
   * empty document would be saved without the post's text. */
  let hasDoc = false
  const id = message().id

  function onDocUpdate(update: Uint8Array, origin: unknown) {
    // The seed is sent once, explicitly (see sendSeed).
    if (origin === REMOTE || origin === SEED || disposed) return
    wsService.sendGlobalMessage("text_collab_update", {
      message_id: id,
      update: bytesToBase64(update),
    })
  }
  doc.on("update", onDocUpdate)

  // --- Textarea <-> document ----------------------------------------------

  /** Applies remote updates, keeping the local selection where it was. */
  function applyRemote(updates: Uint8Array[]) {
    const el = textarea.value
    const focused = !!el && document.activeElement === el
    const start =
      el && focused ? Y.createRelativePositionFromTypeIndex(ytext, el.selectionStart) : null
    const end = el && focused ? Y.createRelativePositionFromTypeIndex(ytext, el.selectionEnd) : null
    doc.transact(() => {
      for (const u of updates) Y.applyUpdate(doc, u, REMOTE)
    }, REMOTE)
    text.value = ytext.toString()
    if (el) {
      el.value = text.value
      if (start && end) {
        const s = Y.createAbsolutePositionFromRelativePosition(start, doc)
        const e = Y.createAbsolutePositionFromRelativePosition(end, doc)
        if (s && e) el.setSelectionRange(s.index, e.index)
      }
    }
  }

  /** The textarea changed: turn it into one document change. */
  function onInput(value: string, caret?: number) {
    if (!ready.value) return
    const change = diffText(ytext.toString(), value, caret)
    if (!change) return
    doc.transact(() => {
      if (change.remove) ytext.delete(change.index, change.remove)
      if (change.insert) ytext.insert(change.index, change.insert)
    }, LOCAL)
    text.value = ytext.toString()
    markDirty()
  }

  // --- Saving -------------------------------------------------------------

  function markDirty() {
    if (!dirty) firstDirtyAt = Date.now()
    dirty = true
    status.value = "unsaved"
    if (commitTimer) clearTimeout(commitTimer)
    const wait = Math.min(
      COMMIT_DEBOUNCE_MS,
      Math.max(0, firstDirtyAt + COMMIT_MAX_WAIT_MS - Date.now()),
    )
    commitTimer = setTimeout(() => void commit(), wait)
  }

  function validate(content: string): string {
    const msg = message()
    if (!content && !msg.attachments.some((a) => !a.removed) && !msg.gif) {
      return "A post can't be empty. Delete it instead."
    }
    if (emojiTextLength(content) > COMMUNITY_MAX_LENGTH) {
      return `Community posts are limited to ${COMMUNITY_MAX_LENGTH} characters.`
    }
    return ""
  }

  /** Saves the shared text now (any participant may). */
  async function commit(): Promise<void> {
    if (!dirty || !ready.value || disposed) return
    // Custom emojis load on demand: resolve typed :shortcode:s first.
    await customEmojisStore.resolveShortcodes(extractShortcodes(ytext.toString()))
    sendCommit()
  }

  /** Sends the commit synchronously (also used right before leaving). */
  function sendCommit() {
    if (commitTimer) {
      clearTimeout(commitTimer)
      commitTimer = null
    }
    if (!dirty || !ready.value || disposed) return
    const plain = ytext.toString().trim()
    const content = encodeMentions(
      encodeShortcodes(plain, (code) => customEmojisStore.idForShortcode(code)),
      new Map(ymentions.entries()),
    )
    const problem = validate(content)
    if (problem) {
      error.value = problem
      status.value = "error"
      return
    }
    error.value = ""
    dirty = false
    status.value = "saving"
    wsService.sendGlobalMessage("text_collab_commit", {
      message_id: id,
      content,
      state: bytesToBase64(Y.encodeStateAsUpdate(doc)),
    })
  }

  // --- Session ------------------------------------------------------------

  function seedFrom(content: string) {
    const decoded = decodeMentions(
      content,
      (uid) => usersStore.allUsers.find((u) => u.id === uid)?.nickname,
      (rid) => permissionsStore.roles.find((r) => r.id === rid)?.name,
    )
    doc.transact(() => {
      for (const [label, token] of decoded.map) ymentions.set(label, token)
      ytext.insert(0, emojiTextToPlain(decoded.text))
    }, SEED)
  }

  /** Sends the whole document as the session's seed. Always sent, even for
   * a post with no text, so the server learns the session is seeded. */
  function sendSeed() {
    wsService.sendGlobalMessage("text_collab_update", {
      message_id: id,
      update: bytesToBase64(Y.encodeStateAsUpdate(doc)),
    })
  }

  /** The document now holds the post: editing may start. */
  function becomeReady() {
    hasDoc = true
    ready.value = true
    if (status.value === "connecting") status.value = dirty ? "unsaved" : "saved"
    if (dirty) markDirty()
  }

  const handlers: Array<[string, MessageCallback]> = [
    [
      "text_collab_state",
      (m) => {
        const data = m.data as TextCollabStateEvent
        if (data.message_id !== id) return
        applyRemote(data.updates.map(base64ToBytes))
        if (data.seed) {
          // Rejoining a fresh session after a reconnect: our document
          // already holds the post (and maybe unsaved edits) and is the seed.
          if (!hasDoc) seedFrom(data.content ?? message().content)
          sendSeed()
          text.value = ytext.toString()
          if (textarea.value) textarea.value.value = text.value
          becomeReady()
        } else if (data.seeded || hasDoc) {
          becomeReady()
        }
        // Otherwise another editor is seeding: stay read-only until the
        // seed arrives as the first text_collab_update.
      },
    ],
    [
      "text_collab_update",
      (m) => {
        const data = m.data as TextCollabUpdateEvent
        if (data.message_id !== id) return
        applyRemote([base64ToBytes(data.update)])
        if (!ready.value && status.value === "connecting" && !disposed) becomeReady()
      },
    ],
    [
      "text_collab_participants",
      (m) => {
        const data = m.data as TextCollabParticipantsEvent
        if (data.message_id === id) participants.value = data.user_ids
      },
    ],
    [
      "text_collab_committed",
      (m) => {
        const data = m.data as TextCollabMessageEvent
        if (data.message_id === id && status.value === "saving")
          status.value = dirty ? "unsaved" : "saved"
      },
    ],
    [
      "text_collab_commit_needed",
      (m) => {
        const data = m.data as TextCollabMessageEvent
        if (data.message_id !== id) return
        dirty = true
        void commit()
      },
    ],
    [
      "text_collab_closed",
      (m) => {
        const data = m.data as TextCollabClosedEvent
        if (data.message_id !== id) return
        if (data.reason === "not_joined") {
          // The server lost us (e.g. a reconnect raced an edit): rejoin.
          join()
          return
        }
        closedReason.value = data.reason
        status.value = "closed"
        dispose(false)
      },
    ],
    [
      "text_error",
      (m) => {
        const data = m.data as TextErrorEvent
        if (data.message_id !== id || data.nonce) return
        error.value = data.message
        if (status.value === "saving") {
          status.value = "error"
          dirty = true
        }
      },
    ],
  ]

  function join() {
    ready.value = false
    status.value = "connecting"
    wsService.sendGlobalMessage("text_collab_join", { message_id: id })
  }

  // The server drops us when the socket closes; rejoin on reconnect. Our
  // document merges with the session's (Yjs updates are idempotent).
  const onReconnect = () => join()
  const onDisconnect = () => {
    ready.value = false
    status.value = "connecting"
  }

  for (const [type, handler] of handlers) wsService.onGlobal(type, handler)
  wsService.onGlobalConnection(onReconnect)
  wsService.onGlobalDisconnection(onDisconnect)
  join()

  function dispose(sendLeave: boolean) {
    if (disposed) return
    if (sendLeave) {
      sendCommit()
      wsService.sendGlobalMessage("text_collab_leave", { message_id: id })
    }
    disposed = true
    if (commitTimer) clearTimeout(commitTimer)
    for (const [type, handler] of handlers) wsService.offGlobal(type, handler)
    wsService.removeGlobalConnectionCallback(onReconnect)
    wsService.removeGlobalDisconnectionCallback(onDisconnect)
    doc.off("update", onDocUpdate)
    doc.destroy()
  }

  /** Saves what is left and leaves the session. */
  async function close() {
    if (disposed) return
    if (dirty) await commit()
    dispose(true)
  }

  onBeforeUnmount(() => dispose(true))

  return { text, ready, status, error, participants, closedReason, onInput, commit, close }
}
