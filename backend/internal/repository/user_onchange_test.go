package repository

import (
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/storage"
)

// Writes that change what members see of a user are reported; failed
// writes are not.
func TestUserOnChange(t *testing.T) {
	db, err := storage.NewDB(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = db.Close() }()
	if err := db.RunMigrations(); err != nil {
		t.Fatal(err)
	}
	r := NewUserRepository(db)
	var got []string
	r.SetOnChange(func(id string) { got = append(got, id) })

	const id = "qkUrdzLDoqslx8EEy2cM7Q=="
	now := time.Now()
	u := &models.User{ID: id, Nickname: "Alice", CreatedAt: now, LastSeen: now,
		AuthProvider: models.AuthProviderPassword, Role: models.RoleUser, SoundPack: "default"}
	if err := r.Create(u); err != nil {
		t.Fatal(err)
	}
	if err := r.Create(u); err == nil {
		t.Fatal("duplicate create succeeded")
	}
	if err := r.UpdateNickname(id, "Alicia", now); err != nil {
		t.Fatal(err)
	}
	if err := r.UpdateAvatarURL(id, "/api/avatars/a.webp"); err != nil {
		t.Fatal(err)
	}
	if err := r.Erase(id, now); err != nil {
		t.Fatal(err)
	}
	if strings.Join(got, ",") != strings.Repeat(id+",", 3)+id {
		t.Fatalf("changes %v, want 4 for %s", got, id)
	}
}
