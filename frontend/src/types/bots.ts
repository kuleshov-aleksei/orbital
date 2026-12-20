/**
 * Bots. Types coming from the backend keep snake_case;
 * BotInput is camelCase and converted in services/api.ts.
 */

export type BotStatus = "pending" | "approved" | "rejected" | "suspended"

export type BotIntent = "pings" | "interactions" | "voice_states" | "members" | "rooms"

/** Event families a bot may ask for, in display order. */
export const BOT_INTENTS: { id: BotIntent; label: string; description: string }[] = [
  {
    id: "pings",
    label: "Pings",
    description:
      "Messages that mention the bot or its role, replies to it, and its direct messages.",
  },
  {
    id: "interactions",
    label: "Commands and buttons",
    description: "Slash commands, button clicks and form submissions sent to the bot.",
  },
  {
    id: "voice_states",
    label: "Voice activity",
    description: "Who joins and leaves the voice rooms the bot can see.",
  },
  { id: "members", label: "Members", description: "Members joining, leaving and changing roles." },
  {
    id: "rooms",
    label: "Rooms",
    description: "Rooms and channels being created, edited or deleted.",
  },
]

export interface BotTransfer {
  bot_id: string
  from_id: string
  to_id: string
  created_at: string
}

/** A bot as its owner and the super admin see it (service.BotView). */
export interface Bot {
  id: string
  name: string
  avatar_url?: string
  description: string
  privacy_url: string
  tos_url: string
  owner_id: string
  owner_name?: string
  status: BotStatus
  status_reason?: string
  reviewed_at?: string
  /** Approved permissions (bits of types/permissions.ts). */
  permissions: number
  /** Permissions waiting for the super admin. */
  requested_permissions: number
  intents: BotIntent[]
  requested_intents: BotIntent[]
  role_id?: string
  token_created_at: string
  last_online_at?: string
  online: boolean
  /** Marked official by the super admin: a checkmark in its BOT badge. */
  official: boolean
  created_at: string
  /** Pending ownership transfer (to the recipient: the offer itself). */
  transfer?: BotTransfer
}

/** What every member sees about a listed bot (its profile popover). */
export interface BotProfile {
  id: string
  description: string
  privacy_url: string
  tos_url: string
}

/** A bot plus its token, returned once on creation and regeneration. */
export interface BotWithToken {
  bot: Bot
  token: string
}

/**
 * Create or edit a bot. `permissions` and `intents` are the whole set the
 * owner wants: removals apply at once, additions wait for review.
 */
export interface BotInput {
  name?: string
  description?: string
  privacyUrl?: string
  tosUrl?: string
  permissions?: number
  intents?: BotIntent[]
}

/** What the super admin grants; omitted fields mean "as requested" / "unchanged". */
export interface BotReviewInput {
  permissions?: number
  intents?: BotIntent[]
  reason?: string
}

export type BotCommandOptionType =
  "string" | "integer" | "number" | "boolean" | "user" | "channel" | "role"

export interface BotCommandChoice {
  name: string
  value: string | number
}

/** A typed argument of a bot's slash command. */
export interface BotCommandOption {
  name: string
  type: BotCommandOptionType
  description: string
  required: boolean
  choices?: BotCommandChoice[]
  min_value?: number
  max_value?: number
  min_length?: number
  max_length?: number
}

/** A bot command the user may run in a channel (GET /rooms/{id}/bot-commands). */
export interface AvailableBotCommand {
  bot_id: string
  name: string
  description: string
  default_permission: number
  options: BotCommandOption[]
  bot_name: string
  bot_avatar_url?: string
}
