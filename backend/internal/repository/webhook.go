package repository

import (
	"database/sql"
	"errors"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/storage"
)

// WebhookRepository stores the webhooks of text channels.
type WebhookRepository struct {
	db *storage.DB
}

// NewWebhookRepository creates a webhook repository.
func NewWebhookRepository(db *storage.DB) *WebhookRepository { return &WebhookRepository{db: db} }

const webhookColumns = `id, room_id, name, avatar_url, token_hash, allow_mentions, created_by, created_at, last_used_at`

func scanWebhook(row interface{ Scan(dest ...any) error }) (*models.Webhook, error) {
	w := &models.Webhook{}
	var createdBy sql.NullString
	var lastUsed sql.NullInt64
	if err := row.Scan(&w.ID, &w.RoomID, &w.Name, &w.AvatarURL, &w.TokenHash, &w.AllowMentions, &createdBy, &w.CreatedAtTS, &lastUsed); err != nil {
		return nil, err
	}
	if createdBy.Valid {
		w.CreatedBy = &createdBy.String
	}
	if lastUsed.Valid {
		w.LastUsedAtTS = &lastUsed.Int64
	}
	return w, nil
}

// Create stores a new webhook.
func (r *WebhookRepository) Create(w *models.Webhook) error {
	_, err := r.db.Exec(`INSERT INTO webhooks (`+webhookColumns+`) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
		w.ID, w.RoomID, w.Name, w.AvatarURL, w.TokenHash, w.AllowMentions, w.CreatedBy, w.CreatedAtTS)
	return err
}

// Get returns a webhook, or nil.
func (r *WebhookRepository) Get(id string) (*models.Webhook, error) {
	w, err := scanWebhook(r.db.QueryRow(`SELECT `+webhookColumns+` FROM webhooks WHERE id = ?`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return w, err
}

// ListByRoom returns a channel's webhooks, oldest first.
func (r *WebhookRepository) ListByRoom(roomID string) ([]*models.Webhook, error) {
	rows, err := r.db.Query(`SELECT `+webhookColumns+` FROM webhooks WHERE room_id = ? ORDER BY created_at, id`, roomID)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	out := []*models.Webhook{}
	for rows.Next() {
		w, err := scanWebhook(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, w)
	}
	return out, rows.Err()
}

// Update stores the name, picture, token and mention setting.
func (r *WebhookRepository) Update(w *models.Webhook) error {
	_, err := r.db.Exec(`UPDATE webhooks SET name = ?, avatar_url = ?, token_hash = ?, allow_mentions = ? WHERE id = ?`,
		w.Name, w.AvatarURL, w.TokenHash, w.AllowMentions, w.ID)
	return err
}

// Touch stores when a webhook last posted.
func (r *WebhookRepository) Touch(id string, atMS int64) error {
	_, err := r.db.Exec(`UPDATE webhooks SET last_used_at = ? WHERE id = ?`, atMS, id)
	return err
}

// Delete removes a webhook.
func (r *WebhookRepository) Delete(id string) error {
	_, err := r.db.Exec(`DELETE FROM webhooks WHERE id = ?`, id)
	return err
}

// DeleteRoom removes the webhooks of a deleted channel.
func (r *WebhookRepository) DeleteRoom(roomID string) error {
	_, err := r.db.Exec(`DELETE FROM webhooks WHERE room_id = ?`, roomID)
	return err
}
