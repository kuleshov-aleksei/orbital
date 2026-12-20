package orbitalbot

import "encoding/json"

// The wire types this client needs, a subset of the server's schemas.json
// (served at <server>/api/bot/v1/docs/schemas.json). JSON fields are
// snake_case. Unknown fields are ignored when decoding, as the API requires.

// Frame is one gateway frame.
type Frame struct {
	Op string          `json:"op"`
	T  string          `json:"t,omitempty"`
	S  int64           `json:"s,omitempty"`
	D  json.RawMessage `json:"d,omitempty"`
}

// Gateway ops. Treat any other op as unknown and ignore it.
const (
	OpHello        = "hello"
	OpIdentify     = "identify"
	OpReady        = "ready"
	OpHeartbeat    = "heartbeat"
	OpHeartbeatAck = "heartbeat_ack"
	OpDispatch     = "dispatch"
	OpReconnect    = "reconnect"
)

// Event names (dispatch "t").
const (
	EventInteractionCreate    = "interaction_create"
	EventMessageCreate        = "message_create"
	EventBotPermissionsUpdate = "bot_permissions_update"
)

// Hello is the first frame of a connection.
type Hello struct {
	HeartbeatIntervalMS int `json:"heartbeat_interval_ms"`
	APIVersion          int `json:"api_version"`
}

// ClientInfo names the bot's library in identify, for server logs.
type ClientInfo struct {
	Name    string `json:"name,omitempty"`
	Version string `json:"version,omitempty"`
}

// identify is sent after hello. The token travels in the upgrade's
// Authorization header, so it is left out of the frame.
type identify struct {
	Intents []string    `json:"intents"`
	Client  *ClientInfo `json:"client,omitempty"`
}

// User is a user or bot as the API shows it.
type User struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	AvatarURL string `json:"avatar_url,omitempty"`
	IsBot     bool   `json:"is_bot"`
}

// Ready is the snapshot sent after identify.
type Ready struct {
	SessionID      string          `json:"session_id"`
	BotUser        User            `json:"bot_user"`
	Server         json.RawMessage `json:"server"`
	Commands       []Command       `json:"commands"`
	GrantedIntents []string        `json:"granted_intents"`
	Warnings       []string        `json:"warnings"`
}

// Interaction types. Leave unknown types unanswered.
const (
	InteractionCommand     = "command"
	InteractionComponent   = "component"
	InteractionModalSubmit = "modal_submit"
)

// Interaction is the payload of interaction_create.
type Interaction struct {
	ID               string              `json:"id"`
	Token            string              `json:"token"`
	Type             string              `json:"type"`
	RoomID           string              `json:"room_id"`
	User             User                `json:"user"`
	Command          string              `json:"command,omitempty"`
	Options          []InteractionOption `json:"options"`
	CustomID         string              `json:"custom_id,omitempty"`
	MessageID        string              `json:"message_id,omitempty"`
	MessageEphemeral bool                `json:"message_ephemeral,omitempty"`
	Values           map[string]string   `json:"values,omitempty"`
	CreatedAtTS      int64               `json:"created_at_ts"`
}

// InteractionOption is one option value of a command invocation.
type InteractionOption struct {
	Name  string          `json:"name"`
	Type  string          `json:"type"`
	Value json.RawMessage `json:"value"`
}

// StringOption returns the value of a string option, and whether it was set.
func (it *Interaction) StringOption(name string) (string, bool) {
	for _, o := range it.Options {
		if o.Name != name {
			continue
		}
		var s string
		if json.Unmarshal(o.Value, &s) != nil {
			return "", false
		}
		return s, true
	}
	return "", false
}

// Command is a slash command definition (PUT /commands).
type Command struct {
	Name              string          `json:"name"`
	Description       string          `json:"description"`
	DefaultPermission uint64          `json:"default_permission"`
	Options           []CommandOption `json:"options"`
}

// CommandOption is a typed option of a command.
type CommandOption struct {
	Name        string          `json:"name"`
	Type        string          `json:"type"` // string, integer, number, boolean, user, channel, role
	Description string          `json:"description"`
	Required    bool            `json:"required,omitempty"`
	Choices     []CommandChoice `json:"choices,omitempty"`
	MinValue    *float64        `json:"min_value,omitempty"`
	MaxValue    *float64        `json:"max_value,omitempty"`
	MinLength   *int            `json:"min_length,omitempty"`
	MaxLength   *int            `json:"max_length,omitempty"`
}

// CommandChoice is a fixed value of an option.
type CommandChoice struct {
	Name  string `json:"name"`
	Value any    `json:"value"`
}

// Component is a node of a message's component tree.
type Component struct {
	Type        string      `json:"type"` // container, row, text, separator, button, media_gallery, text_input
	Children    []Component `json:"children,omitempty"`
	AccentColor *int        `json:"accent_color,omitempty"`
	Content     string      `json:"content,omitempty"`
	Spacing     string      `json:"spacing,omitempty"`
	Divider     bool        `json:"divider,omitempty"`
	Style       string      `json:"style,omitempty"`
	Label       string      `json:"label,omitempty"`
	Emoji       string      `json:"emoji,omitempty"`
	CustomID    string      `json:"custom_id,omitempty"`
	URL         string      `json:"url,omitempty"`
	Disabled    bool        `json:"disabled,omitempty"`
}

// CreateMessage is the body of POST /rooms/{id}/messages.
type CreateMessage struct {
	Content    string      `json:"content"`
	ReplyToID  string      `json:"reply_to_id,omitempty"`
	ReplyPing  *bool       `json:"reply_ping,omitempty"`
	Components []Component `json:"components,omitempty"`
}

// Callback types.
const (
	CallbackReply         = "reply"
	CallbackDefer         = "defer"
	CallbackUpdateMessage = "update_message"
	CallbackDeferUpdate   = "defer_update"
	CallbackModal         = "modal"
)

// InteractionCallback answers an interaction (within 3 s).
type InteractionCallback struct {
	Type       string      `json:"type"`
	Content    *string     `json:"content,omitempty"`
	Ephemeral  bool        `json:"ephemeral,omitempty"`
	Components []Component `json:"components,omitempty"`
	CustomID   string      `json:"custom_id,omitempty"`
	Title      string      `json:"title,omitempty"`
}

// Followup is the body of POST /interactions/{token}/followups. Ephemeral nil
// keeps the visibility chosen by the defer.
type Followup struct {
	Content    string      `json:"content"`
	Ephemeral  *bool       `json:"ephemeral,omitempty"`
	Components []Component `json:"components,omitempty"`
}

// Message is a stored message, as the API returns it. Only the fields the
// official bots read so far.
type Message struct {
	ID        string `json:"id"`
	RoomID    string `json:"room_id"`
	Author    User   `json:"author"`
	Content   string `json:"content"`
	Ephemeral bool   `json:"ephemeral,omitempty"`
}
