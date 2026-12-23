package repository

import (
	"database/sql"
	"errors"
	"time"

	"github.com/kuleshov-aleksei/orbital/internal/storage"
)

// WrappedRepository stores the year-end summaries (service/wrapped): one
// JSON document per user and year.
type WrappedRepository struct {
	db *storage.DB
}

func NewWrappedRepository(db *storage.DB) *WrappedRepository {
	return &WrappedRepository{db: db}
}

// WrappedRow is one stored summary.
type WrappedRow struct {
	Stats      string
	ComputedAt time.Time
	Seen       bool
}

// Get returns a user's summary of a year; nil when there is none.
func (r *WrappedRepository) Get(userID string, year int) (*WrappedRow, error) {
	var row WrappedRow
	var computedAt int64
	err := r.db.QueryRow(
		`SELECT stats, computed_at, seen_at IS NOT NULL FROM wrapped_stats WHERE user_id = ? AND year = ?`, userID, year,
	).Scan(&row.Stats, &computedAt, &row.Seen)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	row.ComputedAt = time.UnixMilli(computedAt)
	return &row, nil
}

// Save stores the summaries of a year (user id -> JSON), keeping seen_at of
// existing rows. Accounts deleted in the meantime are skipped.
func (r *WrappedRepository) Save(year int, stats map[string]string, now time.Time) error {
	return r.db.Transaction(func(tx *sql.Tx) error {
		for userID, doc := range stats {
			if _, err := tx.Exec(`INSERT INTO wrapped_stats (user_id, year, stats, computed_at)
				SELECT id, ?, ?, ? FROM users WHERE id = ? AND deleted_at IS NULL
				ON CONFLICT(user_id, year) DO UPDATE SET stats = excluded.stats, computed_at = excluded.computed_at`,
				year, doc, now.UnixMilli(), userID); err != nil {
				return err
			}
		}
		return nil
	})
}

// MarkSeen records that the user opened the year's summary.
func (r *WrappedRepository) MarkSeen(userID string, year int, now time.Time) error {
	_, err := r.db.Exec(
		`UPDATE wrapped_stats SET seen_at = COALESCE(seen_at, ?) WHERE user_id = ? AND year = ?`,
		now.UnixMilli(), userID, year,
	)
	return err
}

// CountFiles counts the files each user sent to text channels in [from, to)
// (unix ms) that are still there. Direct messages are left out.
func (r *WrappedRepository) CountFiles(from, to int64) (map[string]int, error) {
	rows, err := r.db.Query(`SELECT uploader_id, COUNT(*) FROM chat_attachments
		WHERE status = 'attached' AND created_at >= ? AND created_at < ?
		  AND room_id NOT IN (SELECT room_id FROM dm_rooms)
		GROUP BY uploader_id`, from, to)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	out := map[string]int{}
	for rows.Next() {
		var userID string
		var n int
		if err := rows.Scan(&userID, &n); err != nil {
			return nil, err
		}
		out[userID] = n
	}
	return out, rows.Err()
}
