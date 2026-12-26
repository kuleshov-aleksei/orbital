// Text channel types. Shapes come FROM the backend, so fields are snake_case
// (see AGENTS.md). Spec: docs/specs/CHAT_SYSTEM.md.

export interface TextReaction {
  emoji: string
  user_ids: string[]
}

export interface TextMessageInteraction {
  command: string
  user_id: string
}

export interface TextMessage {
  id: string
  seq: number
  room_id: string
  sender_id: string
  content: string
  created_at_ts: number
  edited_at_ts: number | null
  reply_to_id: string | null
  mention_user_ids: string[]
  mention_role_ids: string[]
  reactions: TextReaction[]
  pinned: boolean
  pinned_at_ts: number | null
  pinned_by: string | null
  attachments: TextAttachment[]
  /** Link previews, filled in by the server after the message is sent.
   * Missing on messages cached before link previews existed. */
  embeds?: TextEmbed[]
  /** The author or a moderator removed the previews. */
  embeds_suppressed?: boolean
  /** A shared third-party GIF (docs/specs/CHAT_SYSTEM.md §7.17); the media
   * is loaded from the provider, never from our storage. */
  gif?: TextGIF | null
  /** Server-computed result of a slash command (/random, /d20, ...). */
  command?: TextCommand
  /** A poll (docs/specs/CHAT_SYSTEM.md §7.18), as this user may see it. */
  poll?: TextPoll
  /** Community post (docs/specs/CHAT_SYSTEM.md §7.19). The fields are
   * missing on messages cached before community posts existed. */
  community?: boolean
  /** Everyone who edited it besides the sender, in the order they joined. */
  co_author_ids?: string[]
  /** Users and roles the author allowed to edit it. */
  editor_user_ids?: string[]
  editor_role_ids?: string[]
  /** A bot's public answer to a slash command: who ran which command. */
  interaction?: TextMessageInteraction
  /** A bot's layout, buttons and media galleries. */
  components?: TextComponent[]
  /** Posted by a webhook (docs/specs/WEBHOOKS.md): the author as it was
   * then. sender_id is no user's. Show it through utils/messageAuthor. */
  webhook?: TextMessageWebhook
}

export interface TextMessageWebhook {
  id: string
  name: string
  avatar_url: string
}

/** One file of a media gallery: an attachment of the same message. */
export interface TextGalleryItem {
  attachment_id: string
  description?: string
  spoiler?: boolean
}

export type TextButtonStyle = "primary" | "secondary" | "success" | "danger" | "link"

/** A node of a bot message's components. Unknown types (from a newer
 * server) render as a "needs a newer version" note. */
export type TextComponent =
  | { type: "container"; accent_color?: number; children: TextComponent[] }
  | { type: "row"; children: TextComponent[] }
  | { type: "text"; content: string }
  | { type: "separator"; spacing?: "small" | "large"; divider?: boolean }
  | {
      type: "button"
      style: TextButtonStyle
      label?: string
      emoji?: string
      custom_id?: string
      url?: string
      disabled?: boolean
    }
  | { type: "media_gallery"; items: TextGalleryItem[] }
  /** An outside picture (webhooks only). Without image_id we have no copy
   * of it (yet): show the link, never load the URL. */
  | { type: "image"; url: string; image_id?: string; width?: number; height?: number }

/** A field of a bot's form. */
export interface TextModalInput {
  custom_id: string
  label: string
  style: "short" | "paragraph"
  required: boolean
  min_length?: number
  max_length?: number
  placeholder?: string
  value?: string
}

/** WS text_interaction_modal_open: a bot answered with a form. */
export interface TextModalOpenEvent {
  room_id: string
  interaction_id: string
  nonce: string
  bot_id: string
  custom_id: string
  title: string
  inputs: TextModalInput[]
}

/** One poll answer. count is present only when results_visible; user_ids
 * also needs a non-anonymous poll. */
export interface TextPollOption {
  id: string
  text: string
  count?: number
  user_ids?: string[]
}

/** A poll as the server shows it to the current user. Field names mirror
 * the backend (chatstore.PublicPoll). */
export interface TextPoll {
  question: string
  options: TextPollOption[]
  multiple: boolean
  anonymous: boolean
  allow_change: boolean
  closes_at_ts: number | null
  closed: boolean
  closed_at_ts: number | null
  closed_by: string | null
  voter_count: number
  my_votes: string[]
  /** The user voted or the poll closed: counts are included. */
  results_visible: boolean
}

/** A poll as the client creates it (chatstore.PollInput). */
export interface TextPollInput {
  question: string
  options: string[]
  multiple: boolean
  anonymous: boolean
  allow_change: boolean
  closes_at_ts: number | null
}

/** Poll limits; keep in sync with backend chatstore/poll.go. */
export const POLL_LIMITS = {
  questionChars: 300,
  optionChars: 100,
  minOptions: 2,
  maxOptions: 10,
  minDurationMs: 60_000,
  maxDurationMs: 31 * 24 * 3600_000,
} as const

/** A third-party GIF reference. Field names mirror the backend. */
export interface TextGIF {
  provider: "klipy" | "giphy"
  id: string
  /** Playback rendition (mp4/webp/gif), loaded from the provider. */
  url: string
  /** Poster still, shown before the media loads. */
  preview_url: string
  width: number
  height: number
  title: string
}

export type TextCommandName = "random" | "vrandom" | "d20" | "remindme" | "reminder" | "poll_closed"

/** Result of a slash command, fixed when the message was created. */
export interface TextCommand {
  name: TextCommandName
  /** Numeric range and the value drawn (random, vrandom, d20). */
  min?: number
  max?: number
  result?: number
  /** Option pick (random, vrandom): result_index points into options. */
  options?: string[]
  result_index?: number
  label?: "critical_success" | "critical_failure"
  /** Reminders: when it fires (unix ms), the sender's time zone and note. */
  due_at_ts?: number
  tz?: string
  note?: string
  /** On a fired reminder: the user it reminds. */
  reminder_for?: string
  /** On a /remindme: its owner cancelled it. */
  cancelled?: boolean
  /** Closed poll announcement: the poll message and its voter count; the
   * leading option(s) are in options and their vote count in result. */
  poll_id?: string
  voters?: number
}

/** Sender of messages the server posts (fired reminders). */
export const SYSTEM_SENDER_ID = "system"

export type EmbedKind = "link" | "image" | "video"

/** Preview of one link (docs/specs/CHAT_SYSTEM.md §7.15). */
export interface TextEmbed {
  url: string
  kind: EmbedKind
  site_name?: string
  title?: string
  description?: string
  /** Proxied thumbnail, served at /api/embeds/{image_id}/image. */
  image_id?: string
  image_width?: number
  image_height?: number
  video_provider?: "youtube"
  video_id?: string
}

export type AttachmentKind = "image" | "video" | "audio"
export type AttachmentRemovedReason = "quota" | "owner" | "moderator" | "account_deleted"

/** Display copy of a file in a message (docs/specs/CHAT_SYSTEM.md §7.12). */
export interface TextAttachment {
  id: string
  kind: AttachmentKind
  mime: string
  size: number
  filename: string
  width?: number
  height?: number
  duration_ms?: number
  has_thumb: boolean
  /** Audio waveform: up to 200 values in 0..255. */
  peaks?: number[]
  protected: boolean
  /** Set once the file is gone; the message shows a tombstone. */
  removed?: AttachmentRemovedReason
  /** Images/videos: hidden behind a cover until the viewer reveals it. */
  spoiler?: boolean
  /** Alt text from a bot's media gallery (client-side only). */
  description?: string
}

export type AttachmentVariant = "original" | "thumb" | "download"

export interface AttachmentUsage {
  quota_bytes: number
  used_bytes: number
  protected_bytes: number
  pending_bytes: number
  count: number
}

export interface EvictedAttachment {
  id: string
  filename: string
  stored_bytes: number
}

export interface AttachmentUploadResponse {
  upload_id: string
  attachment: TextAttachment
  evicted: EvictedAttachment[]
  usage: AttachmentUsage
}

export interface AttachmentUrlsResponse {
  /** Keyed by "<id>:<variant>"; expires_at is unix ms. */
  urls: Record<string, { url: string; expires_at: number }>
  gone: string[]
}

/** A row of the storage page (GET /api/me/attachments). */
export interface MyAttachment extends TextAttachment {
  room_id: string
  room_name: string
  message_id?: string
  status: "pending" | "attached"
  stored_bytes: number
  created_at: number
  can_view: boolean
  removal_next: boolean
}

export interface MyAttachmentsPage {
  items: MyAttachment[]
  next_cursor: string | null
}

export type MyAttachmentsSort = "oldest" | "newest" | "largest"

export interface MyAttachmentsQuery {
  kind?: AttachmentKind | ""
  roomId?: string
  sort?: MyAttachmentsSort
  q?: string
  protectedOnly?: boolean
  cursor?: string | null
  limit?: number
}

export type AttachmentBulkAction = "delete" | "protect" | "unprotect"

export interface AttachmentBulkResponse {
  results: Record<string, string>
  usage: AttachmentUsage
}

export interface TextHistoryPage {
  messages: TextMessage[]
  /** Parents of replies in the page; a missing id means the parent was deleted. */
  replied: Record<string, TextMessage>
  has_more_before: boolean
  has_more_after: boolean
}

export interface TextContextPage extends TextHistoryPage {
  room_id: string
  message_id: string
}

export interface TextHistoryCursor {
  beforeSeq?: number
  afterSeq?: number
  aroundSeq?: number
  limit?: number
}

export type TextNotifyMode = "all" | "no_mentions" | "muted"
export type TextMuteDuration = "1h" | "4h" | "1d" | "1w" | "forever"

/** muted_until is unix ms; null with mode "muted" means forever. */
export interface TextNotifySetting {
  mode: TextNotifyMode
  muted_until: number | null
}

export interface TextUnreadChannel {
  room_id: string
  last_read_seq: number
  newest_seq: number
  mention_count: number
  notify_mode: TextNotifyMode
  muted_until: number | null
}

export interface TextPinsResponse {
  messages: TextMessage[]
}

export interface TextSearchHit {
  message: TextMessage
  /** content_search with U+0001/U+0002 around matches; empty without free text. */
  snippet: string
}

export interface TextSearchResponse {
  hits: TextSearchHit[]
  /** An estimate. */
  total: number
  hints: string[]
  took_ms: number
}

export type TextSearchSort = "relevance" | "newest"

export interface TextUnreadResponse {
  channels: TextUnreadChannel[]
  available: boolean
}

// WebSocket events (server -> client)
export interface TextMessageNewEvent {
  room_id: string
  message: TextMessage
  replied?: Record<string, TextMessage>
  nonce?: string
}

export interface TextMessageUpdatedEvent {
  room_id: string
  id: string
  message: TextMessage
}

/** Live co-editing of a community post (§7.19). Updates are base64 Yjs
 * updates the server relays without reading them. */
export interface TextCollabStateEvent {
  message_id: string
  updates: string[]
  /** This client seeds the document from content. */
  seed: boolean
  /** The session's document already holds the post. With seed and seeded
   * both false, another editor is seeding: wait for its update. */
  seeded?: boolean
  content?: string
}

export interface TextCollabUpdateEvent {
  message_id: string
  update: string
  user_id: string
}

export interface TextCollabParticipantsEvent {
  message_id: string
  user_ids: string[]
}

export interface TextCollabClosedEvent {
  message_id: string
  reason: "deleted" | "not_community" | "access_revoked" | "not_joined" | string
}

export interface TextCollabMessageEvent {
  message_id: string
}

export interface TextMessageDeletedEvent {
  room_id: string
  id: string
  /** The channel's newest seq after the delete (absent from older servers). */
  newest_seq?: number
}

export interface TextReadStateEvent {
  room_id: string
  last_read_seq: number
}

export interface TextMentionEvent {
  room_id: string
  message_id: string
  sender_id: string
}

export interface TextNotifySettingsEvent extends TextNotifySetting {
  room_id: string
}

export interface TextTypingEvent {
  room_id: string
  user_id: string
  /** Index into the sender's `typing_phrases` picked for this burst. */
  phrase?: number
}

/** One pending reminder in a /reminders reply. */
export interface TextReminderRow {
  message_id: string
  due_at_ts: number
  tz?: string
  note?: string
}

interface TextEphemeralBase {
  id: string
  room_id: string
  created_at_ts: number
}

/**
 * A private reply to one command, shown only to its sender ("Only visible to
 * you") and never stored: gone on reload (docs/specs/CHAT_SYSTEM.md §7.20).
 * `reminders`, `bot` (a bot's ephemeral answer) and `bot_status` come from
 * the server (text_ephemeral); `error` is a refused command, made on the
 * client from its text_error. A bot command's lines share the invoke nonce
 * as their id, so each new state replaces the last.
 */
export type TextEphemeral =
  | (TextEphemeralBase & { kind: "reminders"; reminders: TextReminderRow[] })
  | (TextEphemeralBase & { kind: "error"; content: string; message: string })
  | (TextEphemeralBase & {
      kind: "bot"
      bot_id: string
      /** Empty for an answer to a button click. */
      command: string
      content: string
      components?: TextComponent[]
    })
  | (TextEphemeralBase & {
      kind: "bot_status"
      bot_id: string
      command: string
      status: TextBotStatus
      /** Why it failed (status failed). */
      message?: string
      /** When a "thinking" bot can no longer answer. */
      expires_at_ts?: number
    })

/**
 * Where a bot command stands for its user: sending (this client only),
 * thinking (the bot deferred), no_response, failed (refused, with why).
 */
export type TextBotStatus = "sending" | "thinking" | "no_response" | "failed"

/** text_ephemeral_dismiss: the server took back an ephemeral line. */
export interface TextEphemeralDismissEvent {
  room_id: string
  id: string
}

export interface TextEphemeralEvent {
  room_id: string
  nonce?: string
  ephemeral: TextEphemeral
}

export type TextErrorCode =
  "chat_unavailable" | "rate_limited" | "invalid" | "not_found" | "forbidden" | "write_failed"

export interface TextErrorEvent {
  code: TextErrorCode
  message: string
  nonce?: string
  message_id?: string
}

// --- Direct messages (docs/specs/CHAT_SYSTEM.md "Direct messages") ---------

/** One of the caller's direct messages (GET /api/dms). */
export interface DirectMessageEntry {
  room_id: string
  other_user_id: string
  /** Newest message; null when nothing was written yet. */
  last_message: TextMessage | null
}

export interface DirectMessagesResponse {
  dms: DirectMessageEntry[]
  /** Users the caller blocked. */
  blocked: string[]
}

export interface DirectMessageOpenResponse {
  room_id: string
  other_user_id: string
  created: boolean
}

/** dm_created: a DM with the caller was started (by either side). */
export interface DirectMessageCreatedEvent {
  room_id: string
  other_user_id: string
}
