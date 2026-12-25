package handlers

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"
	"time"

	"github.com/gorilla/mux"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/ratelimit"
	"github.com/kuleshov-aleksei/orbital/internal/repository"
	"github.com/kuleshov-aleksei/orbital/internal/service"
	"github.com/kuleshov-aleksei/orbital/internal/storage"
)

const (
	devOwnerID = "qkUrdzLDoqslx8EEy2cM7Q=="
	devOtherID = "Zx1_c0LDoqslx8EEy2cM7Q=="
	devGuestID = "Gt9rdzLDoqslx8EEy2cM7Q=="
)

type botHandlerEnv struct {
	router *mux.Router
}

func newBotHandlerEnv(t *testing.T) *botHandlerEnv {
	t.Helper()
	db, err := storage.NewDB(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	if err := db.RunMigrations(); err != nil {
		t.Fatal(err)
	}
	users := repository.NewUserRepository(db)
	for _, u := range []struct {
		id    string
		guest bool
	}{{devOwnerID, false}, {devOtherID, false}, {devGuestID, true}} {
		role := models.RoleUser
		if u.guest {
			role = models.RoleGuest
		}
		if err := users.Create(&models.User{ID: u.id, Nickname: u.id[:6], OriginalNickname: u.id[:6], CreatedAt: time.Now(), LastSeen: time.Now(),
			AuthProvider: models.AuthProviderPassword, IsGuest: u.guest, Role: role}); err != nil {
			t.Fatal(err)
		}
	}
	ps := service.NewPermissionService(nil, nil, nil, nil)
	if err := ps.LoadFromDB(); err != nil {
		t.Fatal(err)
	}
	h := NewBotHandler(service.NewBotService(repository.NewBotRepository(db), users, ps, nil))
	r := mux.NewRouter()
	r.HandleFunc("/api/developers/bots", h.Create).Methods("POST")
	r.HandleFunc("/api/developers/bots", h.List).Methods("GET")
	r.HandleFunc("/api/developers/bots/"+BotIDPattern, h.Get).Methods("GET")
	r.HandleFunc("/api/developers/bots/"+BotIDPattern, h.Update).Methods("PATCH")
	guard := RequireSuperadmin(newTestSuperadmin(t), ratelimit.New())
	for _, action := range []string{"approve", "official"} {
		r.Handle("/api/superadmin/bots/"+BotIDPattern+"/"+action, guard(h.AdminAction(action))).Methods("POST")
	}
	r.HandleFunc("/api/bots/"+BotIDPattern+"/profile", h.Profile).Methods("GET")
	return &botHandlerEnv{router: r}
}

func (e *botHandlerEnv) do(method, path, userID string, guest bool, role string, body any) *httptest.ResponseRecorder {
	var buf bytes.Buffer
	if body != nil {
		_ = json.NewEncoder(&buf).Encode(body)
	}
	req := httptest.NewRequest(method, path, &buf)
	req.ContentLength = int64(buf.Len())
	req = req.WithContext(context.WithValue(req.Context(), userContextKey,
		&models.JWTClaims{UserID: userID, IsGuest: guest, Role: role}))
	rec := httptest.NewRecorder()
	e.router.ServeHTTP(rec, req)
	return rec
}

func TestBotHandlerCreateAndOwnership(t *testing.T) {
	e := newBotHandlerEnv(t)

	if rec := e.do("POST", "/api/developers/bots", devGuestID, true, models.RoleGuest, map[string]any{"name": "Guest bot"}); rec.Code != http.StatusForbidden {
		t.Fatalf("guest create: %d", rec.Code)
	}
	if rec := e.do("GET", "/api/developers/bots", devGuestID, true, models.RoleGuest, nil); rec.Code != http.StatusForbidden {
		t.Fatalf("guest list: %d", rec.Code)
	}
	if rec := e.do("POST", "/api/developers/bots", devOwnerID, false, models.RoleUser, map[string]any{"name": "x"}); rec.Code != http.StatusBadRequest {
		t.Fatalf("invalid name: %d", rec.Code)
	}

	rec := e.do("POST", "/api/developers/bots", devOwnerID, false, models.RoleUser,
		map[string]any{"name": "Helper Bot", "permissions": 1 << 13, "intents": []string{"pings"}})
	if rec.Code != http.StatusCreated {
		t.Fatalf("create: %d %s", rec.Code, rec.Body.String())
	}
	if rec.Header().Get("Cache-Control") != "no-store" {
		t.Error("a response with a token must not be cached")
	}
	var created struct {
		Bot   map[string]any `json:"bot"`
		Token string         `json:"token"`
	}
	if err := json.NewDecoder(rec.Body).Decode(&created); err != nil {
		t.Fatal(err)
	}
	id, _ := created.Bot["id"].(string)
	if id == "" || created.Token == "" || created.Bot["status"] != "pending" || created.Bot["requested_permissions"] != float64(1<<13) {
		t.Fatalf("created: %+v", created)
	}
	if _, leaked := created.Bot["token_hash"]; leaked {
		t.Fatal("the token hash is in the response")
	}

	// The id has '=' padding: the route pattern must match it.
	if rec := e.do("GET", "/api/developers/bots/"+id, devOwnerID, false, models.RoleUser, nil); rec.Code != http.StatusOK {
		t.Fatalf("owner get: %d", rec.Code)
	}
	if rec := e.do("GET", "/api/developers/bots/"+id, devOtherID, false, models.RoleUser, nil); rec.Code != http.StatusNotFound {
		t.Fatalf("other user get: %d", rec.Code)
	}
	if rec := e.do("PATCH", "/api/developers/bots/"+id, devOtherID, false, models.RoleUser, map[string]any{"name": "Stolen"}); rec.Code != http.StatusNotFound {
		t.Fatalf("other user patch: %d", rec.Code)
	}
	// A bot nobody approved has no public profile.
	if rec := e.do("GET", "/api/bots/"+id+"/profile", devOtherID, false, models.RoleUser, nil); rec.Code != http.StatusNotFound {
		t.Fatalf("pending bot profile: %d", rec.Code)
	}
	// Review is the superadmin's: a signed-in user has no way in.
	if rec := e.do("POST", "/api/superadmin/bots/"+id+"/approve", devOwnerID, false, models.RoleUser, nil); rec.Code != http.StatusUnauthorized {
		t.Fatalf("owner approving own bot: %d", rec.Code)
	}
	// So is the official mark: an owner can't make their own bot look official.
	if rec := e.do("POST", "/api/superadmin/bots/"+id+"/official", devOwnerID, false, models.RoleUser, nil); rec.Code != http.StatusUnauthorized {
		t.Fatalf("owner marking own bot official: %d", rec.Code)
	}
}
