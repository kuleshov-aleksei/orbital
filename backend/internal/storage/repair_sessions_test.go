package storage

import (
	"path/filepath"
	"testing"
)

func TestRepairStretchedSessions(t *testing.T) {
	db, err := NewDB(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = db.Close() }()
	if err := db.RunMigrations(); err != nil {
		t.Fatal(err)
	}

	cases := []struct {
		name, first, last string
		repaired          bool
	}{
		{
			"stretched by a month",
			"2026-10-09 14:02:38.119592187 +0000 UTC m=+3812.5", "2026-11-10 15:29:49.703595268 +0000 UTC m=+7200.1", true,
		},
		{
			"ended by a server that just started",
			"2026-12-14 23:41:22.034364564 +0100 CET m=+5400.2", "2026-12-15 10:21:14.587492474 +0100 CET m=+56.013", true,
		},
		{
			"evening call that survived a deploy",
			"2026-10-07 16:14:00.1 +0000 UTC m=+90000.1", "2026-10-07 22:36:00.1 +0000 UTC m=+22680.4", false,
		},
		{
			"left five minutes after a deploy",
			"2026-09-21 15:11:00.1 +0000 UTC m=+50000.1", "2026-09-21 21:49:00.1 +0000 UTC m=+300.4", false,
		},
		{
			"no uptime stored",
			"2026-09-21 15:11:00", "2026-09-21 21:49:00", false,
		},
	}
	for i, c := range cases {
		if _, err := db.Exec(
			`INSERT INTO user_sessions (id, user_id, room_id, first_seen, last_seen) VALUES (?, 'qkUrdzLDoqslx8EEy2cM7Q==', '20261110145113MiTbtB', ?, ?)`,
			i, c.first, c.last,
		); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := db.Exec(`DELETE FROM schema_migrations WHERE version >= 77`); err != nil {
		t.Fatal(err)
	}
	if err := db.RunMigrations(); err != nil {
		t.Fatal(err)
	}
	for i, c := range cases {
		var last string
		if err := db.QueryRow(`SELECT CAST(last_seen AS TEXT) FROM user_sessions WHERE id = ?`, i).Scan(&last); err != nil {
			t.Fatal(err)
		}
		want := c.last
		if c.repaired {
			want = c.first
		}
		if last != want {
			t.Errorf("%s: last_seen %q, want %q", c.name, last, want)
		}
	}
}
