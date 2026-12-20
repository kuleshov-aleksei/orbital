package models

import "time"

// Bot review states. Only an approved bot may
// connect to the gateway.
const (
	BotStatusPending   = "pending"
	BotStatusApproved  = "approved"
	BotStatusRejected  = "rejected"
	BotStatusSuspended = "suspended"
)

// Bot intents: event families a bot opts into.
// A new event family always comes with a new intent.
const (
	BotIntentPings        = "pings"
	BotIntentInteractions = "interactions"
	BotIntentVoiceStates  = "voice_states"
	BotIntentMembers      = "members"
	BotIntentRooms        = "rooms"
)

// BotIntents lists every known intent, in display order.
var BotIntents = []string{BotIntentPings, BotIntentInteractions, BotIntentVoiceStates, BotIntentMembers, BotIntentRooms}

// Bot is a bots row: the bot-only data of a bot account. The account itself
// (name, avatar, presence) is the users row with the same id (IsBot).
type Bot struct {
	UserID      string
	OwnerID     string
	Description string
	PrivacyURL  string
	TosURL      string

	// TokenHash is the SHA-256 of the token; the token itself is never stored.
	TokenHash      []byte
	TokenCreatedAt time.Time

	Status       string
	StatusReason string
	ReviewedBy   string
	ReviewedAt   *time.Time

	// RequestedPermissions are permission bits waiting for the super admin's
	// approval. Approved bits live on the bot's managed role (RoleID).
	RequestedPermissions uint64
	// RequestedIntents wait for approval; ApprovedIntents may be used.
	RequestedIntents []string
	ApprovedIntents  []string

	RoleID       string
	LastOnlineAt *time.Time
	// Official marks a bot we ship (official-bots/): set by the super admin,
	// cleared on transfer.
	Official     bool
	CreatedAt    time.Time
}

// BotTransfer is a pending ownership transfer: the recipient must accept it.
type BotTransfer struct {
	BotID     string    `json:"bot_id"`
	FromID    string    `json:"from_id"`
	ToID      string    `json:"to_id"`
	CreatedAt time.Time `json:"created_at"`
}

// Slash command option types.
const (
	BotOptionString  = "string"
	BotOptionInteger = "integer"
	BotOptionNumber  = "number"
	BotOptionBoolean = "boolean"
	BotOptionUser    = "user"
	BotOptionChannel = "channel"
	BotOptionRole    = "role"
)

// BotOptionTypes lists every option type.
var BotOptionTypes = []string{BotOptionString, BotOptionInteger, BotOptionNumber, BotOptionBoolean,
	BotOptionUser, BotOptionChannel, BotOptionRole}

// BotCommandChoice is one fixed value of an option: a string for string
// options, a number for integer and number options.
type BotCommandChoice struct {
	Name  string `json:"name"`
	Value any    `json:"value"`
}

// BotCommandOption is a typed argument of a slash command.
type BotCommandOption struct {
	Name        string             `json:"name"`
	Type        string             `json:"type"`
	Description string             `json:"description"`
	Required    bool               `json:"required"`
	Choices     []BotCommandChoice `json:"choices,omitempty"`
	// MinValue / MaxValue bound integer and number options.
	MinValue *float64 `json:"min_value,omitempty"`
	MaxValue *float64 `json:"max_value,omitempty"`
	// MinLength / MaxLength bound string options, in characters.
	MinLength *int `json:"min_length,omitempty"`
	MaxLength *int `json:"max_length,omitempty"`
}

// BotCommand is a bot's slash command (bot_commands row).
// DefaultPermission holds the permission bits the invoker needs in the
// channel.
type BotCommand struct {
	BotID             string             `json:"bot_id"`
	Name              string             `json:"name"`
	Description       string             `json:"description"`
	DefaultPermission uint64             `json:"default_permission"`
	Options           []BotCommandOption `json:"options"`
	UpdatedAt         time.Time          `json:"-"`
}
