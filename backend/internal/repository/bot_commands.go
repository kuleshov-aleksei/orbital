package repository

import (
	"database/sql"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"github.com/kuleshov-aleksei/orbital/internal/models"
)

// ErrCommandNameTaken: another bot already holds a command with this name.
type ErrCommandNameTaken struct{ Name string }

func (e *ErrCommandNameTaken) Error() string { return "command name taken: " + e.Name }

const commandColumns = `bot_id, name, description, options, default_permission, updated_at`

func scanCommand(scanner interface {
	Scan(dest ...interface{}) error
}) (*models.BotCommand, error) {
	c := &models.BotCommand{}
	var options string
	var perm, updated int64
	if err := scanner.Scan(&c.BotID, &c.Name, &c.Description, &options, &perm, &updated); err != nil {
		return nil, err
	}
	if err := json.Unmarshal([]byte(options), &c.Options); err != nil || c.Options == nil {
		c.Options = []models.BotCommandOption{}
	}
	c.DefaultPermission = uint64(perm)
	c.UpdatedAt = msToTime(updated)
	return c, nil
}

func (r *BotRepository) queryCommands(query string, args ...interface{}) ([]models.BotCommand, error) {
	rows, err := r.db.Query(query, args...)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	out := []models.BotCommand{}
	for rows.Next() {
		c, err := scanCommand(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *c)
	}
	return out, rows.Err()
}

// ReplaceCommands replaces every command of a bot, in one transaction. It
// fails with *ErrCommandNameTaken when another bot holds one of the names.
func (r *BotRepository) ReplaceCommands(botID string, cmds []models.BotCommand, at time.Time) error {
	return r.db.Transaction(func(tx *sql.Tx) error {
		for _, c := range cmds {
			var owner string
			err := tx.QueryRow(`SELECT bot_id FROM bot_commands WHERE name = ? AND bot_id != ?`, c.Name, botID).Scan(&owner)
			if err == nil {
				return &ErrCommandNameTaken{Name: c.Name}
			}
			if !errors.Is(err, sql.ErrNoRows) {
				return err
			}
		}
		if _, err := tx.Exec(`DELETE FROM bot_commands WHERE bot_id = ?`, botID); err != nil {
			return err
		}
		for _, c := range cmds {
			options, err := json.Marshal(c.Options)
			if err != nil {
				return err
			}
			if _, err := tx.Exec(`INSERT INTO bot_commands (`+commandColumns+`) VALUES (?, ?, ?, ?, ?, ?)`,
				botID, c.Name, c.Description, string(options), int64(c.DefaultPermission), at.UnixMilli()); err != nil {
				if strings.Contains(err.Error(), "UNIQUE") {
					return &ErrCommandNameTaken{Name: c.Name}
				}
				return err
			}
		}
		return nil
	})
}

// ListCommands returns a bot's commands by name.
func (r *BotRepository) ListCommands(botID string) ([]models.BotCommand, error) {
	return r.queryCommands(`SELECT `+commandColumns+` FROM bot_commands WHERE bot_id = ? ORDER BY name`, botID)
}

// GetCommand returns one command of a bot, or nil.
func (r *BotRepository) GetCommand(botID, name string) (*models.BotCommand, error) {
	c, err := scanCommand(r.db.QueryRow(`SELECT `+commandColumns+` FROM bot_commands WHERE bot_id = ? AND name = ?`, botID, name))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return c, err
}

// ListApprovedCommands returns the commands of every approved bot, by name.
func (r *BotRepository) ListApprovedCommands() ([]models.BotCommand, error) {
	return r.queryCommands(`SELECT c.bot_id, c.name, c.description, c.options, c.default_permission, c.updated_at
		FROM bot_commands c JOIN bots b ON b.user_id = c.bot_id
		WHERE b.status = ? ORDER BY c.name`, models.BotStatusApproved)
}

// DeleteCommands removes every command of a bot and reports how many
// there were.
func (r *BotRepository) DeleteCommands(botID string) (int64, error) {
	res, err := r.db.Exec(`DELETE FROM bot_commands WHERE bot_id = ?`, botID)
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

// StaleCommandBots lists the bots holding commands whose last connection
// and last command update are both older than before.
func (r *BotRepository) StaleCommandBots(before time.Time) ([]string, error) {
	rows, err := r.db.Query(`SELECT c.bot_id FROM bot_commands c LEFT JOIN bots b ON b.user_id = c.bot_id
		GROUP BY c.bot_id
		HAVING MAX(COALESCE(MAX(b.last_online_at), 0), MAX(c.updated_at)) < ?`, before.UnixMilli())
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
