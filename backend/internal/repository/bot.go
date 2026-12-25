package repository

import (
	"database/sql"
	"encoding/json"
	"time"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/storage"
)

// BotRepository stores the bot-only part of bot accounts (bots table) and
// pending ownership transfers. The account itself
// is a users row (UserRepository) and its managed role a roles row.
type BotRepository struct {
	db *storage.DB
}

// NewBotRepository creates a bot repository.
func NewBotRepository(db *storage.DB) *BotRepository {
	return &BotRepository{db: db}
}

const botColumns = `user_id, owner_id, description, privacy_url, tos_url, token_hash, token_created_at,
	status, status_reason, reviewed_by, reviewed_at, requested_permissions, requested_intents,
	approved_intents, role_id, last_online_at, created_at, official`

func msToTime(ms int64) time.Time { return time.UnixMilli(ms).UTC() }

func msPtr(t *time.Time) interface{} {
	if t == nil {
		return nil
	}
	return t.UnixMilli()
}

func encodeIntents(list []string) string {
	if len(list) == 0 {
		return "[]"
	}
	b, _ := json.Marshal(list)
	return string(b)
}

func decodeIntents(s string) []string {
	var out []string
	if err := json.Unmarshal([]byte(s), &out); err != nil {
		return nil
	}
	return out
}

func scanBot(scanner interface {
	Scan(dest ...interface{}) error
}) (*models.Bot, error) {
	b := &models.Bot{}
	var tokenCreated, created int64
	var reviewedAt, lastOnline sql.NullInt64
	var requested int64
	var reqIntents, okIntents string
	if err := scanner.Scan(&b.UserID, &b.OwnerID, &b.Description, &b.PrivacyURL, &b.TosURL, &b.TokenHash, &tokenCreated,
		&b.Status, &b.StatusReason, &b.ReviewedBy, &reviewedAt, &requested, &reqIntents,
		&okIntents, &b.RoleID, &lastOnline, &created, &b.Official); err != nil {
		return nil, err
	}
	b.TokenCreatedAt = msToTime(tokenCreated)
	b.CreatedAt = msToTime(created)
	if reviewedAt.Valid {
		t := msToTime(reviewedAt.Int64)
		b.ReviewedAt = &t
	}
	if lastOnline.Valid {
		t := msToTime(lastOnline.Int64)
		b.LastOnlineAt = &t
	}
	b.RequestedPermissions = uint64(requested)
	b.RequestedIntents = decodeIntents(reqIntents)
	b.ApprovedIntents = decodeIntents(okIntents)
	return b, nil
}

// CreateWithUser inserts the bot's users row and bots row in one
// transaction, so there is never a bot account without its bot data.
func (r *BotRepository) CreateWithUser(user *models.User, bot *models.Bot) error {
	return r.db.Transaction(func(tx *sql.Tx) error {
		if _, err := tx.Exec(
			`INSERT INTO users (id, nickname, original_nickname, created_at, last_seen, auth_provider, provider_id, email, avatar_url, avatar_source_url, is_guest, role, password_hash, sound_pack, token_version, custom_status, custom_status_emoji, accepted_terms_at, is_bot)
			 VALUES (?, ?, NULL, ?, ?, ?, NULL, NULL, ?, '', 0, ?, NULL, 'default', 0, '', '', NULL, 1)`,
			user.ID, user.Nickname, user.CreatedAt, user.LastSeen, models.AuthProviderBot, user.AvatarURL, models.RoleUser,
		); err != nil {
			return err
		}
		_, err := tx.Exec(
			`INSERT INTO bots (`+botColumns+`) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			bot.UserID, bot.OwnerID, bot.Description, bot.PrivacyURL, bot.TosURL, bot.TokenHash, bot.TokenCreatedAt.UnixMilli(),
			bot.Status, bot.StatusReason, bot.ReviewedBy, msPtr(bot.ReviewedAt), int64(bot.RequestedPermissions), encodeIntents(bot.RequestedIntents),
			encodeIntents(bot.ApprovedIntents), bot.RoleID, msPtr(bot.LastOnlineAt), bot.CreatedAt.UnixMilli(), bot.Official,
		)
		return err
	})
}

// Get returns a bot by its user id, or nil.
func (r *BotRepository) Get(userID string) (*models.Bot, error) {
	b, err := scanBot(r.db.QueryRow(`SELECT `+botColumns+` FROM bots WHERE user_id = ?`, userID))
	if err == sql.ErrNoRows {
		return nil, nil
	}
	return b, err
}

func (r *BotRepository) list(where string, args ...interface{}) ([]*models.Bot, error) {
	rows, err := r.db.Query(`SELECT `+botColumns+` FROM bots `+where+` ORDER BY created_at ASC`, args...)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	var out []*models.Bot
	for rows.Next() {
		b, err := scanBot(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, b)
	}
	return out, rows.Err()
}

// ListByOwner returns the bots a user owns.
func (r *BotRepository) ListByOwner(ownerID string) ([]*models.Bot, error) {
	return r.list(`WHERE owner_id = ?`, ownerID)
}

// ListAll returns every bot (superadmin review).
func (r *BotRepository) ListAll() ([]*models.Bot, error) {
	return r.list(``)
}

// Update writes every mutable field of a bot.
func (r *BotRepository) Update(bot *models.Bot) error {
	_, err := r.db.Exec(
		`UPDATE bots SET owner_id = ?, description = ?, privacy_url = ?, tos_url = ?, token_hash = ?, token_created_at = ?,
		        status = ?, status_reason = ?, reviewed_by = ?, reviewed_at = ?, requested_permissions = ?,
		        requested_intents = ?, approved_intents = ?, official = ?
		  WHERE user_id = ?`,
		bot.OwnerID, bot.Description, bot.PrivacyURL, bot.TosURL, bot.TokenHash, bot.TokenCreatedAt.UnixMilli(),
		bot.Status, bot.StatusReason, bot.ReviewedBy, msPtr(bot.ReviewedAt), int64(bot.RequestedPermissions),
		encodeIntents(bot.RequestedIntents), encodeIntents(bot.ApprovedIntents), bot.Official, bot.UserID,
	)
	return err
}

// SetRoleID stores the bot's managed role (made on its first approval).
func (r *BotRepository) SetRoleID(userID, roleID string) error {
	_, err := r.db.Exec(`UPDATE bots SET role_id = ? WHERE user_id = ?`, roleID, userID)
	return err
}

// TouchOnline records when the bot was last connected.
func (r *BotRepository) TouchOnline(userID string, at time.Time) error {
	_, err := r.db.Exec(`UPDATE bots SET last_online_at = ? WHERE user_id = ?`, at.UnixMilli(), userID)
	return err
}

// SetTransfer stores (or replaces) the pending transfer of a bot.
func (r *BotRepository) SetTransfer(t *models.BotTransfer) error {
	_, err := r.db.Exec(
		`INSERT INTO bot_ownership_transfers (bot_id, from_id, to_id, created_at) VALUES (?, ?, ?, ?)
		 ON CONFLICT(bot_id) DO UPDATE SET from_id = excluded.from_id, to_id = excluded.to_id, created_at = excluded.created_at`,
		t.BotID, t.FromID, t.ToID, t.CreatedAt.UnixMilli(),
	)
	return err
}

// GetTransfer returns the pending transfer of a bot, or nil.
func (r *BotRepository) GetTransfer(botID string) (*models.BotTransfer, error) {
	t := &models.BotTransfer{}
	var created int64
	err := r.db.QueryRow(`SELECT bot_id, from_id, to_id, created_at FROM bot_ownership_transfers WHERE bot_id = ?`, botID).
		Scan(&t.BotID, &t.FromID, &t.ToID, &created)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	t.CreatedAt = msToTime(created)
	return t, nil
}

// TransfersTo lists the transfers offered to a user.
func (r *BotRepository) TransfersTo(userID string) ([]*models.BotTransfer, error) {
	rows, err := r.db.Query(`SELECT bot_id, from_id, to_id, created_at FROM bot_ownership_transfers WHERE to_id = ? ORDER BY created_at ASC`, userID)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	var out []*models.BotTransfer
	for rows.Next() {
		t := &models.BotTransfer{}
		var created int64
		if err := rows.Scan(&t.BotID, &t.FromID, &t.ToID, &created); err != nil {
			return nil, err
		}
		t.CreatedAt = msToTime(created)
		out = append(out, t)
	}
	return out, rows.Err()
}

// DeleteTransfer removes a bot's pending transfer.
func (r *BotRepository) DeleteTransfer(botID string) error {
	_, err := r.db.Exec(`DELETE FROM bot_ownership_transfers WHERE bot_id = ?`, botID)
	return err
}

// AcceptTransfer moves the bot to its new owner, replaces its token hash
// (the old owner's token must stop working), clears the official mark (the
// new owner runs other code) and drops the transfer, in one
// transaction. It reports false when the transfer is gone or was not offered
// to toID.
func (r *BotRepository) AcceptTransfer(botID, toID string, tokenHash []byte, tokenCreatedAt time.Time) (bool, error) {
	ok := false
	err := r.db.Transaction(func(tx *sql.Tx) error {
		res, err := tx.Exec(`DELETE FROM bot_ownership_transfers WHERE bot_id = ? AND to_id = ?`, botID, toID)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return nil
		}
		if _, err := tx.Exec(`UPDATE bots SET owner_id = ?, token_hash = ?, token_created_at = ?, official = 0 WHERE user_id = ?`,
			toID, tokenHash, tokenCreatedAt.UnixMilli(), botID); err != nil {
			return err
		}
		ok = true
		return nil
	})
	return ok, err
}
