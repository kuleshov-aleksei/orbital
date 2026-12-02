import type { TextMessage } from "@/types/textChat"

/** Whether the Edit action shows for a message: the author's own message,
 * or a community post that grants the user or one of their roles. The
 * server checks again (plus SendMessages). */
export function canEditMessage(
  message: TextMessage,
  myUserId: string,
  isOwn: boolean,
  myRoleIds: string[],
): boolean {
  if (message.command || message.poll) return false
  if (isOwn) return true
  if (!message.community || !myUserId) return false
  if (message.editor_user_ids?.includes(myUserId)) return true
  return (message.editor_role_ids ?? []).some((id) => myRoleIds.includes(id))
}
