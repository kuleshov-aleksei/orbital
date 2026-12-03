import { emojiTextLength, emojiTextToPlain, encodeShortcodes } from "@/services/emoji"
import { decodeMentions, encodeMentions, type MentionMap } from "@/utils/mentionText"
import type { TextMessage } from "@/types/textChat"

/** Longest plain message (community posts are edited in their own editor). */
export const MESSAGE_MAX_LENGTH = 2000

/** The text an edit box starts with: custom emojis as :shortcode:, mentions
 * as "@Name" (the map turns them back into tokens on save). */
export function editDraftFor(
  content: string,
  userName: (id: string) => string | undefined,
  roleName: (id: string) => string | undefined,
): { text: string; mentions: MentionMap } {
  const decoded = decodeMentions(content, userName, roleName)
  return { text: emojiTextToPlain(decoded.text), mentions: decoded.map }
}

export type EditResult = { content: string } | { error: string } | { unchanged: true }

/** Turns an edit box's text back into message content and checks it.
 * Typed :shortcode:s must be resolved before calling (customEmojisStore). */
export function buildEdit(
  message: Pick<TextMessage, "content" | "attachments" | "gif">,
  text: string,
  mentions: MentionMap,
  idForShortcode: (code: string) => string | null,
): EditResult {
  const content = encodeMentions(encodeShortcodes(text.trim(), idForShortcode), mentions)
  if (!content && !message.attachments.some((a) => !a.removed) && !message.gif) {
    return { error: "A message can't be empty. Delete it instead." }
  }
  if (emojiTextLength(content) > MESSAGE_MAX_LENGTH) {
    return { error: `Messages are limited to ${MESSAGE_MAX_LENGTH} characters.` }
  }
  if (content === message.content) return { unchanged: true }
  return { content }
}
