package repository

import (
	"database/sql"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/storage"
)

// NY2026Repository stores the Christmas 2026 advent calendar unlocks and the
// toys placed on trees. Seasonal: removed with the feature.
type NY2026Repository struct {
	db *storage.DB
}

// ErrNY2026DayOpened means the calendar cell was already opened.
var ErrNY2026DayOpened = errors.New("calendar day already opened")

func NewNY2026Repository(db *storage.DB) *NY2026Repository {
	return &NY2026Repository{db: db}
}

// Unlocks returns the user's opened calendar cells in day order.
func (r *NY2026Repository) Unlocks(userID string) ([]models.NY2026Unlock, error) {
	rows, err := r.db.Query(
		`SELECT day, toy_id, opened_at FROM ny2026_unlocks WHERE user_id = ? ORDER BY day ASC`, userID,
	)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()

	unlocks := []models.NY2026Unlock{}
	for rows.Next() {
		var u models.NY2026Unlock
		if err := rows.Scan(&u.Day, &u.ToyID, &u.OpenedAt); err != nil {
			return nil, err
		}
		unlocks = append(unlocks, u)
	}
	return unlocks, rows.Err()
}

// OpenDay records an opened calendar cell. pick receives the toys the user
// already holds and returns the toy to grant. Two concurrent opens of the
// same day can't both win: the (user_id, day) primary key rejects the second,
// which is reported as ErrNY2026DayOpened.
func (r *NY2026Repository) OpenDay(userID string, day int, now time.Time, pick func(owned map[string]bool) (string, error)) (models.NY2026Unlock, error) {
	var unlock models.NY2026Unlock
	err := r.db.Transaction(func(tx *sql.Tx) error {
		rows, err := tx.Query(`SELECT day, toy_id FROM ny2026_unlocks WHERE user_id = ?`, userID)
		if err != nil {
			return err
		}
		owned := map[string]bool{}
		opened := false
		for rows.Next() {
			var d int
			var toy string
			if err := rows.Scan(&d, &toy); err != nil {
				_ = rows.Close()
				return err
			}
			owned[toy] = true
			if d == day {
				opened = true
			}
		}
		if err := rows.Close(); err != nil {
			return err
		}
		if opened {
			return ErrNY2026DayOpened
		}

		toy, err := pick(owned)
		if err != nil {
			return err
		}
		if _, err := tx.Exec(
			`INSERT INTO ny2026_unlocks (user_id, day, toy_id, opened_at) VALUES (?, ?, ?, ?)`,
			userID, day, toy, now,
		); err != nil {
			return err
		}
		unlock = models.NY2026Unlock{Day: day, ToyID: toy, OpenedAt: now}
		return nil
	})
	if err != nil && !errors.Is(err, ErrNY2026DayOpened) {
		// A constraint failure from a concurrent open of the same day.
		var n int
		if qerr := r.db.QueryRow(
			`SELECT COUNT(*) FROM ny2026_unlocks WHERE user_id = ? AND day = ?`, userID, day,
		).Scan(&n); qerr == nil && n > 0 {
			return unlock, ErrNY2026DayOpened
		}
	}
	return unlock, err
}

// TreeOrnaments returns every toy on one user's tree, oldest first (so newer
// toys draw on top).
func (r *NY2026Repository) TreeOrnaments(ownerID string) ([]models.NY2026Ornament, error) {
	rows, err := r.db.Query(
		`SELECT id, placed_by, toy_id, x, y, rotation, scale, updated_at FROM ny2026_ornaments
		  WHERE tree_owner_id = ? ORDER BY created_at ASC, id ASC`, ownerID,
	)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()

	ornaments := []models.NY2026Ornament{}
	for rows.Next() {
		var o models.NY2026Ornament
		if err := rows.Scan(&o.ID, &o.PlacedBy, &o.ToyID, &o.X, &o.Y, &o.Rotation, &o.Scale, &o.UpdatedAt); err != nil {
			return nil, err
		}
		ornaments = append(ornaments, o)
	}
	return ornaments, rows.Err()
}

// ReplaceOrnaments makes placedBy's toys on ownerID's tree exactly items, in
// one transaction. Toys of other decorators are untouched.
func (r *NY2026Repository) ReplaceOrnaments(ownerID, placedBy string, items []models.NY2026OrnamentInput, now time.Time) error {
	return r.db.Transaction(func(tx *sql.Tx) error {
		if _, err := tx.Exec(
			`DELETE FROM ny2026_ornaments WHERE tree_owner_id = ? AND placed_by = ?`, ownerID, placedBy,
		); err != nil {
			return err
		}
		for i, it := range items {
			// created_at keeps the request order stable within one save.
			created := now.Add(time.Duration(i) * time.Microsecond)
			if _, err := tx.Exec(
				`INSERT INTO ny2026_ornaments (id, tree_owner_id, placed_by, toy_id, x, y, rotation, scale, created_at, updated_at)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
				uuid.NewString(), ownerID, placedBy, it.ToyID, it.X, it.Y, it.Rotation, it.Scale, created, now,
			); err != nil {
				return err
			}
		}
		return nil
	})
}
