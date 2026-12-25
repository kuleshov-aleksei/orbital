package service

import (
	"bytes"
	"context"
	"errors"
	"image"
	"image/color"
	"image/png"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/kuleshov-aleksei/orbital/internal/config"
	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/repository"
	"github.com/kuleshov-aleksei/orbital/internal/storage"
)

const (
	avUserID     = "qkUrdzLDoqslx8EEy2cM7Q=="
	avUserID2    = "Zb3xQm9LkP0aV1sT7yWc2A=="
	avUserID3    = "Hn5_Rt8-Ue2iOp4As6Df0g=="
	discordPic   = "https://cdn.discordapp.com/avatars/80351110224678912/8342729096ea3675442027381ff50dfe.png"
	discordPic2  = "https://cdn.discordapp.com/avatars/80351110224678912/a1b2c3d4e5f60718293a4b5c6d7e8f90.png"
	googlePic    = "https://lh3.googleusercontent.com/a/ACg8ocJ7Zx2bQ_K3mVwq=s96-c"
	uploadedPath = "/api/avatars/6f1c2c1e-4b9a-4e57-9a37-0c2f3c1e5d10"
)

func testPNG(t *testing.T) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 32, 32))
	for x := 0; x < 32; x++ {
		for y := 0; y < 32; y++ {
			img.Set(x, y, color.RGBA{R: uint8(x * 8), G: 120, B: uint8(y * 8), A: 255})
		}
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

// importTestService serves handler over TLS and lets the service fetch from it.
func importTestService(t *testing.T, handler http.HandlerFunc) (*AvatarService, string) {
	t.Helper()
	srv := httptest.NewTLSServer(handler)
	t.Cleanup(srv.Close)
	s := NewAvatarService(t.TempDir(), nil)
	s.client.Transport = srv.Client().Transport
	u, _ := url.Parse(srv.URL)
	s.hostAllowed = func(host string) bool { return host == u.Hostname() }
	return s, srv.URL
}

func TestAvatarSourceAllowlist(t *testing.T) {
	s := NewAvatarService(t.TempDir(), nil)
	for raw, want := range map[string]bool{
		discordPic: true,
		googlePic:  true,
		"http://cdn.discordapp.com/avatars/1/2.png":          false,
		"https://evil.example.com/a.png":                     false,
		"https://cdn.discordapp.com.evil.com/a.png":          false,
		"https://user@cdn.discordapp.com/avatars/1/2.png":    false,
		"https://googleusercontent.com.attacker.net/a=s96-c": false,
	} {
		u, _ := url.Parse(raw)
		if got := s.sourceAllowed(u); got != want {
			t.Errorf("sourceAllowed(%q) = %v, want %v", raw, got, want)
		}
	}
	if _, err := s.ImportRemote(context.Background(), "https://evil.example.com/a.png"); !errors.Is(err, ErrAvatarSourceNotAllowed) {
		t.Fatalf("ImportRemote(evil) err = %v", err)
	}
}

func TestProviderAvatarFetchURL(t *testing.T) {
	for raw, want := range map[string]string{
		discordPic: discordPic + "?size=512",
		googlePic:  "https://lh3.googleusercontent.com/a/ACg8ocJ7Zx2bQ_K3mVwq=s512-c",
		"https://lh3.googleusercontent.com/a/ACg8ocJ7Zx2bQ_K3mVwq": "https://lh3.googleusercontent.com/a/ACg8ocJ7Zx2bQ_K3mVwq",
	} {
		u, _ := url.Parse(raw)
		if got := providerAvatarFetchURL(u).String(); got != want {
			t.Errorf("providerAvatarFetchURL(%q) = %q, want %q", raw, got, want)
		}
	}
}

func TestImportRemote(t *testing.T) {
	pic := testPNG(t)
	s, base := importTestService(t, func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/ok.png":
			_, _ = w.Write(pic)
		case "/text":
			_, _ = w.Write([]byte("<html>not an image</html>"))
		case "/huge":
			_, _ = w.Write(make([]byte, MaxAvatarSize+10))
		case "/redirect":
			http.Redirect(w, r, "https://evil.example.com/a.png", http.StatusFound)
		case "/boom":
			w.WriteHeader(http.StatusInternalServerError)
		default:
			http.NotFound(w, r)
		}
	})

	res, err := s.ImportRemote(context.Background(), base+"/ok.png")
	if err != nil {
		t.Fatalf("ImportRemote: %v", err)
	}
	if !strings.HasPrefix(res.AvatarURL, "/api/avatars/") {
		t.Fatalf("AvatarURL = %q", res.AvatarURL)
	}
	if _, err := os.Stat(filepath.Join(s.dataDir, "avatars", res.GUID+".jpg")); err != nil {
		t.Fatalf("cached file missing: %v", err)
	}

	cases := map[string]error{
		"/gone":     ErrAvatarSourceGone,
		"/text":     ErrInvalidImageData,
		"/huge":     ErrFileTooLarge,
		"/redirect": ErrAvatarSourceNotAllowed,
	}
	for path, want := range cases {
		if _, err := s.ImportRemote(context.Background(), base+path); !errors.Is(err, want) {
			t.Errorf("ImportRemote(%s) err = %v, want %v", path, err, want)
		}
	}
	if _, err := s.ImportRemote(context.Background(), base+"/boom"); err == nil ||
		errors.Is(err, ErrAvatarSourceGone) || errors.Is(err, ErrAvatarSourceNotAllowed) {
		t.Errorf("ImportRemote(/boom) err = %v, want a transient error", err)
	}
}

// fakeImporter records downloads and deletions.
type fakeImporter struct {
	fail    map[string]error
	fetched []string
	deleted []string
	n       int
}

func (f *fakeImporter) ImportRemote(_ context.Context, rawURL string) (*AvatarUploadResult, error) {
	f.fetched = append(f.fetched, rawURL)
	if err := f.fail[rawURL]; err != nil {
		return nil, err
	}
	f.n++
	guid := strings.Repeat(string(rune('a'+f.n)), 8) + "-0000-4000-8000-000000000000"
	return &AvatarUploadResult{GUID: guid, AvatarURL: "/api/avatars/" + guid}, nil
}

func (f *fakeImporter) DeleteAvatar(avatarURL string) error {
	f.deleted = append(f.deleted, avatarURL)
	return nil
}

func newAvatarTestRepo(t *testing.T) *repository.UserRepository {
	t.Helper()
	db, err := storage.NewDB(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatalf("NewDB: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })
	if err := db.RunMigrations(); err != nil {
		t.Fatalf("RunMigrations: %v", err)
	}
	return repository.NewUserRepository(db)
}

func seedUser(t *testing.T, repo *repository.UserRepository, id, providerID, avatarURL, sourceURL string) {
	t.Helper()
	now := time.Now()
	u := &models.User{
		ID: id, Nickname: "nick" + providerID, OriginalNickname: "nick" + providerID,
		CreatedAt: now, LastSeen: now, AuthProvider: models.AuthProviderDiscord,
		ProviderID: providerID, AvatarURL: avatarURL, AvatarSourceURL: sourceURL, Role: models.RoleUser,
	}
	if err := repo.Create(u); err != nil {
		t.Fatalf("Create: %v", err)
	}
}

func signIn(t *testing.T, auth *AuthService, providerID, pic string) *models.User {
	t.Helper()
	u, err := auth.CreateOrUpdateUser(&models.OAuthUserInfo{
		ID: providerID, Nickname: "nick" + providerID, AvatarURL: pic, Provider: models.AuthProviderDiscord,
	})
	if err != nil {
		t.Fatalf("CreateOrUpdateUser: %v", err)
	}
	stored, err := auth.userRepo.GetByID(u.ID)
	if err != nil || stored == nil {
		t.Fatalf("GetByID: %v", err)
	}
	return stored
}

func TestSignInCachesProviderAvatar(t *testing.T) {
	repo := newAvatarTestRepo(t)
	auth := NewAuthService(&config.AuthConfig{JWTSecret: "test-secret"}, repo)
	imp := &fakeImporter{}
	auth.SetAvatarImporter(imp)

	// New user: the picture is cached, never linked.
	u := signIn(t, auth, "80351110224678912", discordPic)
	if !isLocalAvatar(u.AvatarURL) || u.AvatarSourceURL != discordPic {
		t.Fatalf("new user avatar = %q (source %q)", u.AvatarURL, u.AvatarSourceURL)
	}
	first := u.AvatarURL

	// Same picture again: no download.
	u = signIn(t, auth, "80351110224678912", discordPic)
	if len(imp.fetched) != 1 || u.AvatarURL != first {
		t.Fatalf("redownloaded unchanged picture: fetched=%v avatar=%q", imp.fetched, u.AvatarURL)
	}

	// Changed picture: downloaded, old copy deleted.
	u = signIn(t, auth, "80351110224678912", discordPic2)
	if u.AvatarURL == first || u.AvatarSourceURL != discordPic2 {
		t.Fatalf("changed picture not cached: %q (source %q)", u.AvatarURL, u.AvatarSourceURL)
	}
	if len(imp.deleted) != 1 || imp.deleted[0] != first {
		t.Fatalf("old cached avatar not deleted: %v", imp.deleted)
	}

	// Failed download: the stored avatar stays.
	imp.fail = map[string]error{discordPic: errors.New("timeout")}
	before := u.AvatarURL
	u = signIn(t, auth, "80351110224678912", discordPic)
	if u.AvatarURL != before || u.AvatarSourceURL != discordPic2 {
		t.Fatalf("failed download changed the avatar: %q (source %q)", u.AvatarURL, u.AvatarSourceURL)
	}
}

func TestSignInKeepsCustomAvatar(t *testing.T) {
	repo := newAvatarTestRepo(t)
	auth := NewAuthService(&config.AuthConfig{JWTSecret: "test-secret"}, repo)
	imp := &fakeImporter{}
	auth.SetAvatarImporter(imp)

	seedUser(t, repo, avUserID, "41771983423143937", uploadedPath, "")
	u := signIn(t, auth, "41771983423143937", discordPic)
	if u.AvatarURL != uploadedPath || len(imp.fetched) != 0 {
		t.Fatalf("custom avatar replaced: %q, fetched %v", u.AvatarURL, imp.fetched)
	}

	// Uploading a custom avatar over a cached one detaches it from the provider.
	seedUser(t, repo, avUserID2, "41771983423143938", "/api/avatars/cached", discordPic)
	if err := repo.UpdateAvatarURL(avUserID2, uploadedPath); err != nil {
		t.Fatal(err)
	}
	u = signIn(t, auth, "41771983423143938", discordPic2)
	if u.AvatarURL != uploadedPath || len(imp.fetched) != 0 {
		t.Fatalf("upload over cached avatar replaced at sign-in: %q, fetched %v", u.AvatarURL, imp.fetched)
	}
}

func TestBackfillProviderAvatars(t *testing.T) {
	repo := newAvatarTestRepo(t)
	gone := "https://cdn.discordapp.com/avatars/1/gone.png"
	flaky := googlePic
	seedUser(t, repo, avUserID, "1", discordPic, "")
	seedUser(t, repo, avUserID2, "2", gone, "")
	seedUser(t, repo, avUserID3, "3", flaky, "")
	seedUser(t, repo, "Pq2_Wc4-Lm6iNb8Vx0Za1g==", "4", uploadedPath, "")

	imp := &fakeImporter{fail: map[string]error{
		gone:  ErrAvatarSourceGone,
		flaky: errors.New("connection reset"),
	}}
	res, err := BackfillProviderAvatars(context.Background(), repo, imp)
	if err != nil {
		t.Fatalf("Backfill: %v", err)
	}
	if res != (BackfillResult{Cached: 1, Cleared: 1, Failed: 1}) {
		t.Fatalf("result = %+v", res)
	}

	check := func(id, wantURL, wantSource string, local bool) {
		t.Helper()
		u, _ := repo.GetByID(id)
		if local {
			if !isLocalAvatar(u.AvatarURL) || u.AvatarSourceURL != wantSource {
				t.Errorf("%s: avatar %q source %q", id, u.AvatarURL, u.AvatarSourceURL)
			}
			return
		}
		if u.AvatarURL != wantURL || u.AvatarSourceURL != wantSource {
			t.Errorf("%s: avatar %q source %q, want %q %q", id, u.AvatarURL, u.AvatarSourceURL, wantURL, wantSource)
		}
	}
	check(avUserID, "", discordPic, true)
	check(avUserID2, "", "", false)
	check(avUserID3, flaky, "", false)
	check("Pq2_Wc4-Lm6iNb8Vx0Za1g==", uploadedPath, "", false)

	// Only the transient failure is left for the next start.
	left, _ := repo.ListExternalAvatars()
	if len(left) != 1 || left[0].UserID != avUserID3 {
		t.Fatalf("remaining external avatars = %+v", left)
	}
}
