package service

import (
	"bytes"
	"context"
	"image"
	"image/color"
	"image/png"
	"path/filepath"
	"testing"
	"time"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/repository"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatmedia"
	"github.com/kuleshov-aleksei/orbital/internal/storage"
)

func themeTestPNG(t *testing.T) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 16, 16))
	for x := 0; x < 16; x++ {
		img.Set(x, x, color.RGBA{R: 200, G: uint8(x * 10), B: 40, A: 255})
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func TestEraseRemovesThemesAndImages(t *testing.T) {
	db, err := storage.NewDB(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	if err := db.RunMigrations(); err != nil {
		t.Fatal(err)
	}
	users := repository.NewUserRepository(db)
	const userID = "qkUrdzLDoqslx8EEy2cM7Q=="
	if err := users.Create(&models.User{ID: userID, Nickname: "ivy", OriginalNickname: "ivy",
		AuthProvider: models.AuthProviderPassword, Role: models.RoleUser, CreatedAt: time.Now(), LastSeen: time.Now()}); err != nil {
		t.Fatal(err)
	}
	store := chatmedia.NewMemoryStore()
	repo := repository.NewThemeRepository(db)
	svc := NewThemeService(repo, store, nil)
	asset, err := svc.UploadAsset(context.Background(), userID, themeTestPNG(t), "")
	if err != nil {
		t.Fatal(err)
	}
	raw := []byte(`{"schema":1,"name":"Ivy","tokens":{},"background":{"asset":"` + asset.ID + `","fit":"cover","position":"center","blur":0,"dim":0,"surface_opacity":0.8}}`)
	if _, err := svc.Submit(context.Background(), userID, "", raw); err != nil {
		t.Fatal(err)
	}

	account := NewAccountService(users, nil, nil)
	account.SetThemes(svc)
	if err := account.Erase(userID); err != nil {
		t.Fatal(err)
	}
	if themes, _ := repo.ListByOwner(userID); len(themes) != 0 {
		t.Fatalf("themes survived erase: %d", len(themes))
	}
	if a, _ := repo.GetAsset(asset.ID); a != nil {
		t.Fatal("theme image row survived erase")
	}
	if _, err := store.Get(context.Background(), asset.Key); err == nil {
		t.Fatal("theme image object survived erase")
	}
}
