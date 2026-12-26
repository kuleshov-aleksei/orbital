import type { TextComponent, TextMessage } from "@/types/textChat"

/**
 * Who a message is from, for every place that shows it. A webhook is not a
 * user: its name and picture come with the message, never from the user list.
 */
type Authored = Pick<TextMessage, "sender_id" | "webhook">

export function messageAuthorName(m: Authored, nameOf: (userId: string) => string): string {
  return m.webhook ? m.webhook.name : nameOf(m.sender_id)
}

/** The props of UserAvatar for a message's author. */
export function authorAvatar(m: Authored): {
  userId?: string
  nickname?: string
  avatarUrl?: string
} {
  if (!m.webhook) return { userId: m.sender_id }
  return { nickname: m.webhook.name, avatarUrl: m.webhook.avatar_url || undefined }
}

function componentsText(components: TextComponent[] = []): string {
  return components
    .map((c) => {
      if (c.type === "text") return c.content
      return "children" in c ? componentsText(c.children) : ""
    })
    .filter(Boolean)
    .join("\n")
}

/** A message's text; a webhook may send only components. */
export function messageText(m: Pick<TextMessage, "content" | "components">): string {
  return m.content || componentsText(m.components)
}
