package storage

import (
	"path/filepath"
	"testing"

	"github.com/kuleshov-aleksei/orbital/internal/permissions"
)

func TestModeratorGetsManageWebhooks(t *testing.T) {
	db, err := NewDB(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = db.Close() }()
	if err := RunMigrationsUpTo(db, 78); err != nil {
		t.Fatal(err)
	}
	perms := func() (p uint64) {
		if err := db.QueryRow(`SELECT permissions FROM roles WHERE id = 'admin'`).Scan(&p); err != nil {
			t.Fatal(err)
		}
		return p
	}
	before := perms()
	if err := db.RunMigrations(); err != nil {
		t.Fatal(err)
	}
	if got := perms(); got != before|uint64(permissions.ManageWebhooks) || got == before {
		t.Fatalf("permissions = %b, before %b", got, before)
	}
}
