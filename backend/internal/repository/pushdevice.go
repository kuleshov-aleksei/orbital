package repository

import (
	"time"

	"github.com/kuleshov-aleksei/orbital/internal/service/push"
	"github.com/kuleshov-aleksei/orbital/internal/storage"
)

// PushDeviceRepository stores FCM registration tokens of the mobile app and
// Web Push subscriptions of browsers (token = endpoint).
type PushDeviceRepository struct {
	db *storage.DB
}

func NewPushDeviceRepository(db *storage.DB) *PushDeviceRepository {
	return &PushDeviceRepository{db: db}
}

// Upsert registers a token for a user and the auth session that registered
// it. A token already registered by another user moves to this one (shared
// device, account switch). format is a push.Format* ("" means
// FormatNotification); p256dh and auth are the keys of a Web Push
// subscription ("" for FCM tokens).
func (r *PushDeviceRepository) Upsert(token, userID, platform, sessionID, format, p256dh, auth string) error {
	if format == "" {
		format = push.FormatNotification
	}
	now := time.Now().UnixMilli()
	_, err := r.db.Exec(`INSERT INTO push_devices (token, user_id, platform, created_at, last_seen_at, session_id, format, web_p256dh, web_auth)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(token) DO UPDATE SET
			user_id = excluded.user_id, platform = excluded.platform,
			last_seen_at = excluded.last_seen_at, session_id = excluded.session_id,
			format = excluded.format, web_p256dh = excluded.web_p256dh, web_auth = excluded.web_auth`,
		token, userID, platform, now, now, sessionID, format, p256dh, auth)
	return err
}

// DeleteForSessions removes the tokens registered by the given sessions of a
// user (those devices were signed out).
func (r *PushDeviceRepository) DeleteForSessions(userID string, sessionIDs []string) error {
	for _, sid := range sessionIDs {
		if sid == "" {
			continue
		}
		if _, err := r.db.Exec(`DELETE FROM push_devices WHERE user_id = ? AND session_id = ?`, userID, sid); err != nil {
			return err
		}
	}
	return nil
}

// DeleteForUserExcept removes every token of a user except those registered
// by keepSessionID (sign out of all other devices). Tokens registered before
// sessions existed have no session and are removed too.
func (r *PushDeviceRepository) DeleteForUserExcept(userID, keepSessionID string) error {
	_, err := r.db.Exec(`DELETE FROM push_devices WHERE user_id = ? AND (session_id = '' OR session_id != ?)`,
		userID, keepSessionID)
	return err
}

// DeleteForUser removes a token only if it belongs to userID (logout).
func (r *PushDeviceRepository) DeleteForUser(userID, token string) error {
	_, err := r.db.Exec(`DELETE FROM push_devices WHERE token = ? AND user_id = ?`, token, userID)
	return err
}

// Delete removes a token FCM reported as no longer valid.
func (r *PushDeviceRepository) Delete(token string) error {
	_, err := r.db.Exec(`DELETE FROM push_devices WHERE token = ?`, token)
	return err
}

// TokensForUser lists the tokens registered by a user.
func (r *PushDeviceRepository) TokensForUser(userID string) ([]string, error) {
	rows, err := r.db.Query(`SELECT token FROM push_devices WHERE user_id = ?`, userID)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	var out []string
	for rows.Next() {
		var t string
		if err := rows.Scan(&t); err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

// DevicesForUser lists the devices registered by a user with their push
// format (and Web Push keys).
func (r *PushDeviceRepository) DevicesForUser(userID string) ([]push.Device, error) {
	rows, err := r.db.Query(`SELECT token, format, web_p256dh, web_auth FROM push_devices WHERE user_id = ?`, userID)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	var out []push.Device
	for rows.Next() {
		var d push.Device
		if err := rows.Scan(&d.Token, &d.Format, &d.P256dh, &d.Auth); err != nil {
			return nil, err
		}
		out = append(out, d)
	}
	return out, rows.Err()
}

// UserIDs lists the users with at least one registered token.
func (r *PushDeviceRepository) UserIDs() ([]string, error) {
	rows, err := r.db.Query(`SELECT DISTINCT user_id FROM push_devices`)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	var out []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		out = append(out, id)
	}
	return out, rows.Err()
}
