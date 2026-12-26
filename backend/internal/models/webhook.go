package models

// Webhook lets an outside service post into one text channel with a secret
// URL. It is not a user (docs/adr/0003-webhooks-are-not-users.md).
type Webhook struct {
	ID            string `json:"id"`
	RoomID        string `json:"room_id"`
	Name          string `json:"name"`
	AvatarURL     string `json:"avatar_url"`
	TokenHash     []byte `json:"-"`
	AllowMentions bool   `json:"allow_mentions"`
	// CreatedBy is null once that account was deleted.
	CreatedBy    *string `json:"created_by"`
	CreatedAtTS  int64   `json:"created_at_ts"`
	LastUsedAtTS *int64  `json:"last_used_at_ts"`
}
