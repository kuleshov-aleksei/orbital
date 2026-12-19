package models

import "time"

// Bot review states (docs/specs/BOTS.md §9). Only an approved bot may
// connect to the gateway.
const (
	BotStatusPending   = "pending"
	BotStatusApproved  = "approved"
	BotStatusRejected  = "rejected"
	BotStatusSuspended = "suspended"
)

// Bot intents: event families a bot opts into (docs/specs/BOTS.md §3.4).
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
	CreatedAt    time.Time
}

// BotTransfer is a pending ownership transfer: the recipient must accept it.
type BotTransfer struct {
	BotID     string    `json:"bot_id"`
	FromID    string    `json:"from_id"`
	ToID      string    `json:"to_id"`
	CreatedAt time.Time `json:"created_at"`
}
