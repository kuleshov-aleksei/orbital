import type { TextAttachment } from "@/types/textChat"

/** What a bot message's components need to know about the message. */
export interface BotComponentContext {
  roomId: string
  /** The stored message's id, or the ephemeral line's. */
  messageId: string
  botId: string
  /** An ephemeral answer only this user sees. */
  ephemeral: boolean
  /** The message's files, which media galleries show. */
  attachments: TextAttachment[]
  isOwn: boolean
  canManage: boolean
  /** Optimistic or deleted: no clicks. */
  pending: boolean
}

/** Ids of the files media galleries show (they leave the plain file list). */
export function galleryAttachmentIds(components: { type: string }[] | undefined): Set<string> {
  const out = new Set<string>()
  const walk = (list: unknown[] | undefined) => {
    for (const c of list ?? []) {
      const node = c as { items?: { attachment_id: string }[]; children?: unknown[] }
      for (const it of node.items ?? []) out.add(it.attachment_id)
      walk(node.children)
    }
  }
  walk(components)
  return out
}
