// Package botapi is the bot API: the WebSocket gateway
// bots receive events on, and the REST API they act through.
//
// Everything in this file is the public contract of API version 1. Within
// a version it only grows: new optional fields, new events behind new
// intents. Never rename or remove a field, or change its type or meaning.
// These types are separate from the internal models on purpose:
// internal changes must never reach bots by accident. The golden files in
// testdata/ pin their JSON shape.
package botapi

// APIVersion is the bot API version this server speaks.
const APIVersion = 1

// Gateway ops.
const (
	OpHello        = "hello"
	OpIdentify     = "identify"
	OpReady        = "ready"
	OpHeartbeat    = "heartbeat"
	OpHeartbeatAck = "heartbeat_ack"
	OpDispatch     = "dispatch"
	OpReconnect    = "reconnect"
)

// Gateway close codes. Stable contract.
const (
	CloseUnknownError       = 4000
	CloseAuthFailed         = 4001
	CloseNotApproved        = 4002
	CloseSuspended          = 4003
	CloseInvalidIntents     = 4004
	CloseAlreadyConnected   = 4005
	CloseIdentifyTimeout    = 4006
	CloseHeartbeatTimeout   = 4007
	CloseRateLimited        = 4008
	CloseUnsupportedVersion = 4010
	CloseTokenRegenerated   = 4011
	CloseDeleted            = 4012
)

// Events always sent, whatever the intents.
const (
	EventBotPermissionsUpdate = "bot_permissions_update"
)

// Events of the interactions intent.
const (
	EventInteractionCreate = "interaction_create"
)

// Events of the voice_states intent.
const (
	EventVoiceStateUpdate = "voice_state_update"
)

// Events of the members intent.
const (
	EventMemberAdd    = "member_add"
	EventMemberUpdate = "member_update"
	EventMemberRemove = "member_remove"
)

// Events of the rooms intent.
const (
	EventRoomCreate = "room_create"
	EventRoomUpdate = "room_update"
	EventRoomDelete = "room_delete"
)

// Events of the pings intent.
const (
	EventMessageCreate = "message_create"
	EventMessageUpdate = "message_update"
	EventMessageDelete = "message_delete"
)

// Frame is one gateway message.
type Frame struct {
	Op string `json:"op"`
	// T is the event name of a dispatch.
	T string `json:"t,omitempty"`
	// S numbers the dispatches of a connection from 1 (not resumable).
	S int64 `json:"s,omitempty"`
	D any   `json:"d,omitempty"`
}

// Hello is the first frame after the upgrade.
type Hello struct {
	HeartbeatIntervalMS int `json:"heartbeat_interval_ms"`
	APIVersion          int `json:"api_version"`
}

// Identify authenticates the connection and picks intents.
type Identify struct {
	// Token is needed only when the upgrade had no Authorization header.
	Token   string      `json:"token,omitempty"`
	Intents []string    `json:"intents"`
	Client  *ClientInfo `json:"client,omitempty"`
}

// ClientInfo names the bot's library, for logs.
type ClientInfo struct {
	Name    string `json:"name,omitempty"`
	Version string `json:"version,omitempty"`
}

// Ready follows a successful identify: a snapshot of what the bot can see.
type Ready struct {
	SessionID      string         `json:"session_id"`
	BotUser        BotUser        `json:"bot_user"`
	Server         ServerSnapshot `json:"server"`
	Commands       []Command      `json:"commands"`
	GrantedIntents []string       `json:"granted_intents"`
	Warnings       []string       `json:"warnings"`
}

// BotUser is the bot's own account. CustomStatus and CustomStatusEmoji
// are what members see under its name (PATCH /me).
type BotUser struct {
	ID                string `json:"id"`
	Name              string `json:"name"`
	AvatarURL         string `json:"avatar_url,omitempty"`
	RoleID            string `json:"role_id,omitempty"`
	Permissions       uint64 `json:"permissions"`
	CustomStatus      string `json:"custom_status,omitempty"`
	CustomStatusEmoji string `json:"custom_status_emoji,omitempty"`
}

// ServerSnapshot lists the rooms the bot can view and every role.
type ServerSnapshot struct {
	Rooms []Room `json:"rooms"`
	Roles []Role `json:"roles"`
}

// Room is a room or text channel the bot can view. Type is voice, text,
// dm, … (treat unknown types as a room you can't join). Position orders
// rooms within a category; MaxUsers is set on voice rooms. Permissions are
// the bot's own effective permissions in it.
type Room struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Type        string `json:"type"`
	CategoryID  string `json:"category_id,omitempty"`
	Position    int    `json:"position"`
	MaxUsers    int    `json:"max_users,omitempty"`
	Permissions uint64 `json:"permissions"`
}

// VoiceStateUpdate: a member joined (room_id set) or left (room_id null,
// prev_room_id set) a voice room.
type VoiceStateUpdate struct {
	UserID     string  `json:"user_id"`
	RoomID     *string `json:"room_id"`
	PrevRoomID *string `json:"prev_room_id"`
}

// VoiceState is a member in a voice room (GET /rooms/{id}/voice-states).
type VoiceState struct {
	UserID        string `json:"user_id"`
	RoomID        string `json:"room_id"`
	Muted         bool   `json:"muted"`
	Deafened      bool   `json:"deafened"`
	ScreenSharing bool   `json:"screen_sharing"`
	Camera        bool   `json:"camera"`
}

// VoiceConnection is the answer to POST /rooms/{id}/voice: connect to
// LiveKit at url with token (a LiveKit access token, valid 10 minutes for
// connecting; POST again for a new one). permissions are the bot's
// permissions in the room: speak publishes audio (microphone source),
// screenshare publishes video and its audio (screen share sources),
// listen_voice lets it subscribe to the room.
type VoiceConnection struct {
	RoomID      string `json:"room_id"`
	URL         string `json:"url"`
	Token       string `json:"token"`
	Permissions uint64 `json:"permissions"`
}

// VoiceStateEdit is the body of PATCH /rooms/{id}/voice: the flags people
// see for the bot; a missing field stays.
type VoiceStateEdit struct {
	Muted         *bool `json:"muted"`
	ScreenSharing *bool `json:"screen_sharing"`
}

// Member is an account of the server with its roles (custom roles and bot
// roles; everyone has @everyone). Sent as member_add and member_update.
type Member struct {
	User    User     `json:"user"`
	RoleIDs []string `json:"role_ids"`
}

// MemberRemove: the account was deleted.
type MemberRemove struct {
	UserID string `json:"user_id"`
}

// Role is a server role. ManagedBy is set on a bot's own role.
type Role struct {
	ID              string `json:"id"`
	Name            string `json:"name"`
	Color           string `json:"color,omitempty"`
	Position        int    `json:"position"`
	Permissions     uint64 `json:"permissions"`
	DenyPermissions uint64 `json:"deny_permissions,omitempty"`
	ManagedBy       string `json:"managed_by,omitempty"`
	// System is set on built-in roles: everyone, guest, owner (treat
	// unknown values as a role you can't assign).
	System string `json:"system,omitempty"`
}

// PermissionsUpdate is the bot_permissions_update event.
type PermissionsUpdate struct {
	Permissions uint64   `json:"permissions"`
	Intents     []string `json:"intents"`
}

// Reconnect asks the bot to reconnect.
type Reconnect struct {
	Reason string `json:"reason"`
}

// User is a member as bots see it.
type User struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	AvatarURL string `json:"avatar_url,omitempty"`
	IsBot     bool   `json:"is_bot"`
}

// Attachment is a file on a message. Kind is image, video or audio (treat
// unknown kinds as a plain file). Removed is set once the file is gone.
type Attachment struct {
	ID         string `json:"id"`
	Kind       string `json:"kind"`
	Mime       string `json:"mime"`
	Size       int64  `json:"size"`
	Filename   string `json:"filename"`
	Width      int    `json:"width,omitempty"`
	Height     int    `json:"height,omitempty"`
	DurationMS int64  `json:"duration_ms,omitempty"`
	Spoiler    bool   `json:"spoiler,omitempty"`
	Removed    string `json:"removed,omitempty"`
}

// Reaction is one emoji on a message: a unicode emoji or "custom:<id>".
// Me: the bot reacted with it.
type Reaction struct {
	Emoji string `json:"emoji"`
	Count int    `json:"count"`
	Me    bool   `json:"me"`
}

// PollOption is a poll answer. Count (and UserIDs, on a public poll) are
// set only once results are visible to the bot (it voted, or the poll is
// closed).
type PollOption struct {
	ID      string   `json:"id"`
	Text    string   `json:"text"`
	Count   *int     `json:"count,omitempty"`
	UserIDs []string `json:"user_ids,omitempty"`
}

// Poll is a poll as the bot sees it.
type Poll struct {
	Question    string       `json:"question"`
	Options     []PollOption `json:"options"`
	Multiple    bool         `json:"multiple"`
	Anonymous   bool         `json:"anonymous"`
	AllowChange bool         `json:"allow_change"`
	ClosesAtTS  *int64       `json:"closes_at_ts"`
	Closed      bool         `json:"closed"`
	VoterCount  int          `json:"voter_count"`
}

// Message is a text channel or DM message. Times are Unix milliseconds.
// MentionUserIDs includes the author of the replied message when the reply
// pinged them.
type Message struct {
	ID             string       `json:"id"`
	RoomID         string       `json:"room_id"`
	Author         User         `json:"author"`
	Content        string       `json:"content"`
	CreatedAtTS    int64        `json:"created_at_ts"`
	EditedAtTS     *int64       `json:"edited_at_ts"`
	ReplyToID      *string      `json:"reply_to_id"`
	MentionUserIDs []string     `json:"mention_user_ids"`
	MentionRoleIDs []string     `json:"mention_role_ids"`
	Attachments    []Attachment `json:"attachments"`
	Reactions      []Reaction   `json:"reactions"`
	Poll           *Poll        `json:"poll,omitempty"`
	Pinned         bool         `json:"pinned"`
	// Interaction is set on a public answer to a slash command.
	Interaction *MessageInteraction `json:"interaction,omitempty"`
	// Components are the message's layout, buttons and media galleries.
	Components []Component `json:"components,omitempty"`
	// Ephemeral: an answer only the invoking user sees. It is never
	// stored: it can't be fetched, reacted to or replied to.
	Ephemeral bool `json:"ephemeral,omitempty"`
}

// MessageInteraction names the command a message answers and who ran it.
type MessageInteraction struct {
	Command string `json:"command"`
	UserID  string `json:"user_id"`
}

// MessageCreate is the message_create event: a new message that pings the
// bot. PingReason is mention, role, reply or dm (treat unknown values as
// a ping of an unknown kind).
type MessageCreate struct {
	Message
	PingReason string `json:"ping_reason"`
}

// MessageDelete is the message_delete event.
type MessageDelete struct {
	ID     string `json:"id"`
	RoomID string `json:"room_id"`
}

// CommandChoice is a fixed value of an option: a string for string
// options, a number for integer and number options.
type CommandChoice struct {
	Name  string `json:"name"`
	Value any    `json:"value"`
}

// CommandOption is a typed argument of a slash command. Type is string,
// integer, number, boolean, user, channel or role (treat unknown types as
// a string).
type CommandOption struct {
	Name        string          `json:"name"`
	Type        string          `json:"type"`
	Description string          `json:"description"`
	Required    bool            `json:"required"`
	Choices     []CommandChoice `json:"choices,omitempty"`
	MinValue    *float64        `json:"min_value,omitempty"`
	MaxValue    *float64        `json:"max_value,omitempty"`
	MinLength   *int            `json:"min_length,omitempty"`
	MaxLength   *int            `json:"max_length,omitempty"`
}

// Command is a slash command of the bot. DefaultPermission holds the
// permission bits the invoker needs in the channel (0: anyone who may
// send messages there).
type Command struct {
	Name              string          `json:"name"`
	Description       string          `json:"description"`
	DefaultPermission uint64          `json:"default_permission"`
	Options           []CommandOption `json:"options"`
}

// InteractionOption is one option value of an invocation: a string,
// number, boolean, or an id for user, channel and role options.
type InteractionOption struct {
	Name  string `json:"name"`
	Type  string `json:"type"`
	Value any    `json:"value"`
}

// Interaction is the interaction_create event. Type is "command",
// "component" (a button click) or "modal_submit" (treat unknown types as
// not supported and leave them unanswered). Answer with
// POST /interactions/{id}/{token}/callback within 3 s; the token then
// allows follow-ups for 15 minutes.
type Interaction struct {
	ID          string              `json:"id"`
	Token       string              `json:"token"`
	Type        string              `json:"type"`
	RoomID      string              `json:"room_id"`
	User        User                `json:"user"`
	Command     string              `json:"command"`
	Options     []InteractionOption `json:"options"`
	CreatedAtTS int64               `json:"created_at_ts"`
	// MessageID is the message whose button was clicked (component, and a
	// modal submit opened from a click). MessageEphemeral: it is an
	// ephemeral answer of the bot's, only the user sees it; Message is set
	// otherwise.
	MessageID        string   `json:"message_id,omitempty"`
	MessageEphemeral bool     `json:"message_ephemeral,omitempty"`
	Message          *Message `json:"message,omitempty"`
	// CustomID is the clicked button's (component) or the modal's
	// (modal_submit).
	CustomID string `json:"custom_id,omitempty"`
	// Values are the modal's answers by text input custom_id.
	Values map[string]string `json:"values,omitempty"`
}

// GalleryItem is one file of a media gallery: an upload of the bot's, sent
// in the same message (its id is the attachment's id).
type GalleryItem struct {
	AttachmentID string `json:"attachment_id"`
	Description  string `json:"description,omitempty"`
	Spoiler      bool   `json:"spoiler,omitempty"`
}

// Component is one node of a message's components, or a text input of a
// modal. Type is container, row, text, separator, button, media_gallery
// or text_input; the fields of other types stay empty. Clients show
// unknown types as "needs a newer version of the app".
type Component struct {
	Type string `json:"type"`
	// container, row
	Children []Component `json:"children,omitempty"`
	// container: 0xRRGGBB
	AccentColor *int `json:"accent_color,omitempty"`
	// text
	Content string `json:"content,omitempty"`
	// separator: small or large
	Spacing string `json:"spacing,omitempty"`
	Divider bool   `json:"divider,omitempty"`
	// button (style primary, secondary, success, danger, link) and
	// text_input (style short, paragraph)
	Style    string `json:"style,omitempty"`
	Label    string `json:"label,omitempty"`
	Emoji    string `json:"emoji,omitempty"`
	CustomID string `json:"custom_id,omitempty"`
	URL      string `json:"url,omitempty"`
	Disabled bool   `json:"disabled,omitempty"`
	// media_gallery
	Items []GalleryItem `json:"items,omitempty"`
	// text_input
	Required    bool   `json:"required,omitempty"`
	MinLength   *int   `json:"min_length,omitempty"`
	MaxLength   *int   `json:"max_length,omitempty"`
	Placeholder string `json:"placeholder,omitempty"`
	Value       string `json:"value,omitempty"`
}
