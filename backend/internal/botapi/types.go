// Package botapi is the bot API (docs/specs/BOTS.md): the WebSocket gateway
// bots receive events on, and (from phase 2) the REST API they act through.
//
// Everything in this file is the public contract of API version 1. Within
// a version it only grows: new optional fields, new events behind new
// intents. Never rename or remove a field, or change its type or meaning
// (spec §5). These types are separate from the internal models on purpose:
// internal changes must never reach bots by accident. The golden files in
// testdata/ pin their JSON shape.
package botapi

// APIVersion is the bot API version this server speaks.
const APIVersion = 1

// Gateway ops (spec §3.1).
const (
	OpHello        = "hello"
	OpIdentify     = "identify"
	OpReady        = "ready"
	OpHeartbeat    = "heartbeat"
	OpHeartbeatAck = "heartbeat_ack"
	OpDispatch     = "dispatch"
	OpReconnect    = "reconnect"
)

// Gateway close codes (spec §3.3). Stable contract.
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

// Events always sent, whatever the intents (spec §3.4).
const (
	EventBotPermissionsUpdate = "bot_permissions_update"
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
	Commands       []any          `json:"commands"`
	GrantedIntents []string       `json:"granted_intents"`
	Warnings       []string       `json:"warnings"`
}

// BotUser is the bot's own account.
type BotUser struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	AvatarURL   string `json:"avatar_url,omitempty"`
	RoleID      string `json:"role_id,omitempty"`
	Permissions uint64 `json:"permissions"`
}

// ServerSnapshot lists the rooms the bot can view and every role.
type ServerSnapshot struct {
	Rooms []Room `json:"rooms"`
	Roles []Role `json:"roles"`
}

// Room is a room or text channel the bot can view. Permissions are the
// bot's own effective permissions in it.
type Room struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Type        string `json:"type"`
	CategoryID  string `json:"category_id,omitempty"`
	Permissions uint64 `json:"permissions"`
}

// Role is a server role. ManagedBy is set on a bot's own role.
type Role struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Color       string `json:"color,omitempty"`
	Position    int    `json:"position"`
	Permissions uint64 `json:"permissions"`
	ManagedBy   string `json:"managed_by,omitempty"`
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
