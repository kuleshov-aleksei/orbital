// Permission bits — keep in sync with backend/internal/permissions/permissions.go.
// All bits are below 2^31 so they are safe as JS numbers.

export const Permission = {
  Administrator: 1 << 0,
  ManageRoles: 1 << 1,
  ManageRooms: 1 << 2,
  ManageAudio: 1 << 3,
  UploadSounds: 1 << 4,
  ManageSoundboard: 1 << 5,
  UploadEmojis: 1 << 6,
  ManageEmojis: 1 << 7,
  ViewRoom: 1 << 8,
  Connect: 1 << 9,
  Speak: 1 << 10,
  Video: 1 << 11,
  Screenshare: 1 << 12,
  SendMessages: 1 << 13,
  UseBoombox: 1 << 14,
  KickMembers: 1 << 15,
  MuteMembers: 1 << 16,
  MoveMembers: 1 << 17,
  UseSoundboard: 1 << 18,
  ManageMessages: 1 << 19,
  AttachFiles: 1 << 20,
  SendDirectMessages: 1 << 21,
  AddReactions: 1 << 22,
  SubmitThemes: 1 << 23,
  ListenVoice: 1 << 24,
  ManageThemes: 1 << 25,
  ManageWebhooks: 1 << 26,
} as const

/**
 * Voice permissions a bot never gets from @everyone (backend
 * `permissions.BotVoiceMask`): only from its own role, another role it holds,
 * or an overwrite for one of those or for the bot.
 */
export const BOT_VOICE_PERMISSIONS =
  Permission.Connect |
  Permission.Speak |
  Permission.Video |
  Permission.Screenshare |
  Permission.UseBoombox |
  Permission.UseSoundboard |
  Permission.ListenVoice

export type PermissionName = keyof typeof Permission

/** Permissions that can only be granted through roles (never overwrites). */
export const ROLE_ONLY_PERMISSIONS =
  Permission.Administrator |
  Permission.ManageRoles |
  Permission.ManageAudio |
  Permission.UploadSounds |
  Permission.ManageSoundboard |
  Permission.UploadEmojis |
  Permission.ManageEmojis |
  Permission.SendDirectMessages |
  Permission.SubmitThemes |
  Permission.ManageThemes

/** Human-readable labels and grouping for permission editors. */
export const PERMISSION_INFO: Array<{
  key: PermissionName
  label: string
  description: string
  group: "server" | "room" | "voice"
}> = [
  {
    key: "Administrator",
    label: "Administrator",
    description: "Every permission, ignores room overwrites",
    group: "server",
  },
  {
    key: "ManageRoles",
    label: "Manage Roles",
    description: "Create and assign roles below your highest role, edit room permissions",
    group: "server",
  },
  {
    key: "ManageAudio",
    label: "Manage Audio",
    description: "Rename and delete shared audio files",
    group: "server",
  },
  {
    key: "UploadSounds",
    label: "Upload Sounds",
    description: "Add clips to the soundboard",
    group: "server",
  },
  {
    key: "ManageSoundboard",
    label: "Manage Soundboard",
    description: "Rename, edit and delete any soundboard clip",
    group: "server",
  },
  {
    key: "UploadEmojis",
    label: "Upload Emojis",
    description: "Add custom emojis",
    group: "server",
  },
  {
    key: "ManageEmojis",
    label: "Manage Emojis",
    description: "Rename and delete any custom emoji",
    group: "server",
  },
  {
    key: "SendDirectMessages",
    label: "Send Direct Messages",
    description: "Start private conversations and reply in them",
    group: "server",
  },
  {
    key: "SubmitThemes",
    label: "Submit Themes",
    description: "Send themes to the gallery for review and upload theme images",
    group: "server",
  },
  {
    key: "ManageThemes",
    label: "Manage Themes",
    description: "Review themes submitted to the gallery and take published ones down",
    group: "server",
  },
  {
    key: "ManageRooms",
    label: "Manage Rooms",
    description: "Create, edit, delete and reorder rooms and categories",
    group: "room",
  },
  {
    key: "ViewRoom",
    label: "View Room",
    description: "See the room and who is in it",
    group: "room",
  },
  {
    key: "SendMessages",
    label: "Send Messages",
    description: "Write in the room chat",
    group: "room",
  },
  {
    key: "AddReactions",
    label: "Add Reactions",
    description: "React to messages and vote in polls",
    group: "room",
  },
  {
    key: "ManageMessages",
    label: "Manage Messages",
    description: "Delete other members' messages and pin messages in text channels",
    group: "room",
  },
  {
    key: "ManageWebhooks",
    label: "Manage Webhooks",
    description: "Create, edit and delete the webhooks that post into a text channel",
    group: "room",
  },
  {
    key: "AttachFiles",
    label: "Attach Files",
    description: "Upload images, audio and video in text channels",
    group: "room",
  },
  {
    key: "KickMembers",
    label: "Kick Members",
    description: "Disconnect lower-ranked members from the room",
    group: "room",
  },
  { key: "Connect", label: "Connect", description: "Join the room", group: "voice" },
  { key: "Speak", label: "Speak", description: "Transmit microphone audio", group: "voice" },
  { key: "Video", label: "Video", description: "Turn on the camera", group: "voice" },
  {
    key: "Screenshare",
    label: "Screen Share",
    description: "Share a screen or window",
    group: "voice",
  },
  {
    key: "UseBoombox",
    label: "Use Boombox",
    description: "Play music through the boombox",
    group: "voice",
  },
  {
    key: "UseSoundboard",
    label: "Use Soundboard",
    description: "Play soundboard clips to everyone in the room",
    group: "voice",
  },
  {
    key: "ListenVoice",
    label: "Listen (bots)",
    description: "Bots only: hear what members say in the room. People always hear the room",
    group: "voice",
  },
]

export const hasPermission = (perms: number, want: number): boolean => (perms & want) === want

// Types coming FROM the backend use snake_case (see AGENTS.md).
export interface Role {
  id: string
  name: string
  color: string
  position: number
  permissions: number
  deny_permissions: number
  system_key?: "everyone" | "guest"
  /** A bot's own role: can't be deleted, renamed or assigned. */
  managed_by?: string
  created_at: string
}

export interface RolesResponse {
  roles: Role[]
  user_roles: Record<string, string[]>
  /** user_id -> role picked to color their nickname (absent = highest colored role). */
  color_roles?: Record<string, string>
}

export type OverwriteTargetType = "room" | "category"
export type OverwriteSubjectType = "role" | "user"

export interface PermissionOverwrite {
  target_type: OverwriteTargetType
  target_id: string
  subject_type: OverwriteSubjectType
  subject_id: string
  allow: number
  deny: number
}

export interface MyPermissions {
  server: number
  rooms: Record<string, number>
  categories: Record<string, number>
  role_ids: string[]
  top_position: number
  /** Visible rooms with customized permissions (shown as private). */
  private_rooms?: string[]
}
