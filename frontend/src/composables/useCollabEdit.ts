// Live co-editing of a community post (docs/specs/CHAT_SYSTEM.md §7.19).
// The session logic lives in services/collab/session.ts; this wires it to
// the global socket, the textarea, the stores and Vue refs.

import { onBeforeUnmount, ref, watch, type Ref } from "vue"
import { wsService, type MessageCallback } from "@/services/websocket"
import { CollabSession, type CollabStatus } from "@/services/collab/session"
import {
  emojiTextLength,
  emojiTextToPlain,
  encodeShortcodes,
  extractShortcodes,
} from "@/services/emoji"
import { decodeMentions, encodeMentions } from "@/utils/mentionText"
import {
  useCustomEmojisStore,
  usePermissionsStore,
  useTextChatStore,
  useUsersStore,
} from "@/stores"
import type { TextMessage } from "@/types/textChat"

export { COMMUNITY_MAX_LENGTH } from "@/services/collab/session"
export type { CollabStatus }

const EVENTS = [
  "text_collab_state",
  "text_collab_update",
  "text_collab_participants",
  "text_collab_committed",
  "text_collab_commit_needed",
  "text_collab_closed",
  "text_error",
]

export function useCollabEdit(
  message: () => TextMessage,
  textarea: Ref<HTMLTextAreaElement | null>,
) {
  const usersStore = useUsersStore()
  const permissionsStore = usePermissionsStore()
  const customEmojisStore = useCustomEmojisStore()
  const textChatStore = useTextChatStore()

  const text = ref("")
  const ready = ref(false)
  const status = ref<CollabStatus>("connecting")
  const error = ref("")
  const participants = ref<string[]>([])
  const closedReason = ref<string | null>(null)
  const conflictText = ref<string | null>(null)

  const id = message().id
  const draft = textChatStore.collabDrafts[id] ?? null
  delete textChatStore.collabDrafts[id]

  const session = new CollabSession({
    messageId: id,
    storedContent: message().content,
    allowEmpty: () => {
      const msg = message()
      return msg.attachments.some((a) => !a.removed) || !!msg.gif
    },
    draft,
    transport: {
      isConnected: () => wsService.isGlobalConnected(),
      send: (type, data) => wsService.sendGlobalMessage(type as never, data),
    },
    codec: {
      encode: (value, mentions) =>
        encodeMentions(
          encodeShortcodes(value.trim(), (code) => customEmojisStore.idForShortcode(code)),
          mentions,
        ),
      decode: (content) => {
        const decoded = decodeMentions(
          content,
          (uid) => usersStore.allUsers.find((u) => u.id === uid)?.nickname,
          (rid) => permissionsStore.roles.find((r) => r.id === rid)?.name,
        )
        return { text: emojiTextToPlain(decoded.text), mentions: decoded.map }
      },
      // Custom emojis load on demand: resolve typed :shortcode:s first.
      prepare: (value) => customEmojisStore.resolveShortcodes(extractShortcodes(value)),
      length: emojiTextLength,
    },
    getSelection: () => {
      const el = textarea.value
      return el && document.activeElement === el ? [el.selectionStart, el.selectionEnd] : null
    },
    setSelection: (start, end) => {
      const el = textarea.value
      if (!el) return
      el.value = session.text
      el.setSelectionRange(start, end)
    },
    onChange: sync,
  })

  function sync() {
    text.value = session.text
    ready.value = session.ready
    status.value = session.status
    error.value = session.error
    participants.value = session.participants
    closedReason.value = session.closedReason
    conflictText.value = session.conflictText
  }

  const handler: MessageCallback = (m) => {
    session.handle(m.type, (m.data ?? {}) as Record<string, unknown>)
  }
  const onReconnect = () => session.onConnected()
  const onDisconnect = () => session.onDisconnected()
  for (const type of EVENTS) wsService.onGlobal(type, handler)
  wsService.onGlobalConnection(onReconnect)
  wsService.onGlobalDisconnection(onDisconnect)

  // text_message_updated: what is stored now.
  const stopWatch = watch(
    () => message().content,
    (content) => session.setStoredContent(content),
  )

  session.join()

  function unbind() {
    stopWatch()
    for (const type of EVENTS) wsService.offGlobal(type, handler)
    wsService.removeGlobalConnectionCallback(onReconnect)
    wsService.removeGlobalDisconnectionCallback(onDisconnect)
  }

  /** Saves, waits for the server and leaves. False: still open (see error). */
  async function close(): Promise<boolean> {
    const ok = await session.close()
    if (ok) unbind()
    sync()
    return ok
  }

  /** Leaves without saving. */
  function discard() {
    session.discard()
    unbind()
    sync()
  }

  onBeforeUnmount(() => {
    if (session.isDisposed) {
      unbind()
      return
    }
    // Navigating away: keep unsaved text to re-apply when reopened.
    const left = session.destroy()
    if (left) textChatStore.collabDrafts[id] = left
    unbind()
  })

  return {
    text,
    ready,
    status,
    error,
    participants,
    closedReason,
    conflictText,
    onInput: (value: string, caret?: number) => session.input(value, caret),
    commit: () => session.commit(),
    close,
    discard,
    dismissConflict: () => session.dismissConflict(),
  }
}
