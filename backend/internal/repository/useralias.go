package repository

import (
	"time"

	"github.com/kuleshov-aleksei/orbital/internal/storage"
)

// UserAliasRepository stores private names: what one user calls another.
// Only the owner ever sees them.
type UserAliasRepository struct {
	db *storage.DB
}

func NewUserAliasRepository(db *storage.DB) *UserAliasRepository {
	return &UserAliasRepository{db: db}
}

// ListForOwner returns target id → private name for one owner.
func (r *UserAliasRepository) ListForOwner(ownerID string) (map[string]string, error) {
	rows, err := r.db.Query(`SELECT target_id, name FROM user_aliases WHERE owner_id = ?`, ownerID)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	out := map[string]string{}
	for rows.Next() {
		var target, name string
		if err := rows.Scan(&target, &name); err != nil {
			return nil, err
		}
		out[target] = name
	}
	return out, rows.Err()
}

// Set creates or replaces the owner's private name for target.
func (r *UserAliasRepository) Set(ownerID, targetID, name string, now time.Time) error {
	_, err := r.db.Exec(
		`INSERT INTO user_aliases (owner_id, target_id, name, updated_at) VALUES (?, ?, ?, ?)
		 ON CONFLICT(owner_id, target_id) DO UPDATE SET name = excluded.name, updated_at = excluded.updated_at`,
		ownerID, targetID, name, now.UnixMilli(),
	)
	return err
}

// Delete removes the owner's private name for target (no-op if unset).
func (r *UserAliasRepository) Delete(ownerID, targetID string) error {
	_, err := r.db.Exec(`DELETE FROM user_aliases WHERE owner_id = ? AND target_id = ?`, ownerID, targetID)
	return err
}
