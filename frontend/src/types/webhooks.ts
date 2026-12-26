// Shapes come FROM the backend, so fields are snake_case (see AGENTS.md).

/** A webhook of a text channel (docs/specs/WEBHOOKS.md). */
export interface Webhook {
  id: string
  room_id: string
  name: string
  avatar_url: string
  allow_mentions: boolean
  /** Null once that account was deleted. */
  created_by: string | null
  created_at_ts: number
  last_used_at_ts: number | null
}

/** The only answers that hold the token: a new webhook or a reset URL. */
export interface WebhookWithToken extends Webhook {
  token: string
}
