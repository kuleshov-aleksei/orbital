package repository

import (
	"database/sql"
	"errors"
	"time"

	"github.com/kuleshov-aleksei/orbital/internal/storage"
)

// DMPair is a direct message room and its two members (UserLo < UserHi).
type DMPair struct {
	RoomID string
	UserLo string
	UserHi string
}

// Block is one user blocking another.
type Block struct {
	BlockerID string
	BlockedID string
}

// DirectMessageRepository stores direct message membership and user blocks.
type DirectMessageRepository struct {
	db *storage.DB
}

func NewDirectMessageRepository(db *storage.DB) *DirectMessageRepository {
	return &DirectMessageRepository{db: db}
}

// AllPairs returns every direct message room.
func (r *DirectMessageRepository) AllPairs() ([]DMPair, error) {
	rows, err := r.db.Query(`SELECT room_id, user_lo, user_hi FROM dm_rooms`)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	var out []DMPair
	for rows.Next() {
		var p DMPair
		if err := rows.Scan(&p.RoomID, &p.UserLo, &p.UserHi); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

// PairRoom returns the room of a pair ("" if they have none).
func (r *DirectMessageRepository) PairRoom(lo, hi string) (string, error) {
	var id string
	err := r.db.QueryRow(`SELECT room_id FROM dm_rooms WHERE user_lo = ? AND user_hi = ?`, lo, hi).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	return id, err
}

// AddPair records a direct message room for a pair, replacing a stale row
// of the same pair (its room no longer exists).
func (r *DirectMessageRepository) AddPair(p DMPair, now time.Time) error {
	_, err := r.db.Exec(`INSERT OR REPLACE INTO dm_rooms (room_id, user_lo, user_hi, created_at) VALUES (?, ?, ?, ?)`,
		p.RoomID, p.UserLo, p.UserHi, now.UnixMilli())
	return err
}

// AllBlocks returns every block.
func (r *DirectMessageRepository) AllBlocks() ([]Block, error) {
	rows, err := r.db.Query(`SELECT blocker_id, blocked_id FROM user_blocks`)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	var out []Block
	for rows.Next() {
		var b Block
		if err := rows.Scan(&b.BlockerID, &b.BlockedID); err != nil {
			return nil, err
		}
		out = append(out, b)
	}
	return out, rows.Err()
}

// AddBlock blocks blocked for blocker (no-op if already blocked).
func (r *DirectMessageRepository) AddBlock(blocker, blocked string, now time.Time) error {
	_, err := r.db.Exec(`INSERT OR IGNORE INTO user_blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)`,
		blocker, blocked, now.UnixMilli())
	return err
}

// RemoveBlock lifts a block (no-op if none).
func (r *DirectMessageRepository) RemoveBlock(blocker, blocked string) error {
	_, err := r.db.Exec(`DELETE FROM user_blocks WHERE blocker_id = ? AND blocked_id = ?`, blocker, blocked)
	return err
}
