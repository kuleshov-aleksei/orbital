package handlers

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/mux"
	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/repository"
	"github.com/kuleshov-aleksei/orbital/internal/service"
	"github.com/kuleshov-aleksei/orbital/internal/service/wrapped"
	"github.com/kuleshov-aleksei/orbital/internal/storage"
)

func TestWrappedHandler(t *testing.T) {
	const alice, bob = "qkUrdzLDoqslx8EEy2cM7Q==", "Zm9vYmFyYmF6cXV4MTIzNA=="
	db, err := storage.NewDB(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = db.Close() }()
	if err := db.RunMigrations(); err != nil {
		t.Fatal(err)
	}
	now := time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)
	users, sessions := repository.NewUserRepository(db), repository.NewSessionRepository(db)
	if err := users.Create(&models.User{ID: alice, Nickname: "Alice", CreatedAt: now, LastSeen: now}); err != nil {
		t.Fatal(err)
	}
	if err := sessions.Create(&models.UserSession{
		UserID: alice, RoomID: "20261110145113MiTbtB", FirstSeen: now.Add(-3 * time.Hour), LastSeen: now.Add(-time.Hour),
	}); err != nil {
		t.Fatal(err)
	}
	rooms := service.NewRoomService(nil, nil)
	svc := wrapped.NewService(wrapped.Options{
		Store: repository.NewWrappedRepository(db), Sessions: sessions, Users: users, Rooms: rooms.GetRooms,
		Settings: repository.NewAppSettingsRepository(db), Now: func() time.Time { return now },
	})
	svc.Run(context.Background())
	perms := service.NewPermissionService(nil, rooms, service.NewCategoryService(nil), func(string) *models.User { return nil })
	h := NewWrappedHandler(svc, perms)
	auth := &AuthHandler{}

	router := mux.NewRouter()
	router.HandleFunc("/api/wrapped/me", h.Me).Methods("GET")
	router.HandleFunc("/api/wrapped/seen", h.Seen).Methods("POST")
	admin := router.PathPrefix("/api/admin").Subrouter()
	admin.Use(auth.RequireSuperAdmin)
	admin.HandleFunc("/wrapped-message", h.GetMessage).Methods("GET")
	admin.HandleFunc("/wrapped-message", h.UpdateMessage).Methods("PUT")

	do := func(user, role, method, path, body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		if user != "" {
			req = req.WithContext(context.WithValue(req.Context(), userContextKey, &models.JWTClaims{UserID: user, Role: role}))
		}
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		return rec
	}
	me := func(user string) (v wrapped.View) {
		t.Helper()
		rec := do(user, "user", "GET", "/api/wrapped/me?tz=Europe/Belgrade&user_id="+alice, "")
		if err := json.Unmarshal(rec.Body.Bytes(), &v); err != nil {
			t.Fatalf("status %d: %v", rec.Code, err)
		}
		return v
	}

	const msg = "/api/admin/wrapped-message"
	for _, c := range []struct {
		name, user, role, method, path, body string
		want                                 int
	}{
		{"no auth", "", "", "GET", "/api/wrapped/me", "", http.StatusUnauthorized},
		{"seen without auth", "", "", "POST", "/api/wrapped/seen", "", http.StatusUnauthorized},
		{"message as a user", bob, "user", "PUT", msg, `{"message":"hi"}`, http.StatusForbidden},
		{"message as an admin", bob, "admin", "PUT", msg, `{"message":"hi"}`, http.StatusForbidden},
		{"read as a user", bob, "user", "GET", msg, "", http.StatusForbidden},
		{"message without auth", "", "", "PUT", msg, `{"message":"hi"}`, http.StatusUnauthorized},
		{"bad body", bob, models.RoleSuperAdmin, "PUT", msg, `{`, http.StatusBadRequest},
		{"too long", bob, models.RoleSuperAdmin, "PUT", msg, `{"message":"` + strings.Repeat("a", 1001) + `"}`, http.StatusBadRequest},
	} {
		if got := do(c.user, c.role, c.method, c.path, c.body).Code; got != c.want {
			t.Errorf("%s: status %d, want %d", c.name, got, c.want)
		}
	}

	if v := me(alice); v.Voice == nil || v.Voice.Seconds != 7200 || v.Seen || v.OutroMessage != "" {
		t.Errorf("alice: %+v", v)
	}
	if v := me(bob); v.Voice != nil {
		t.Error("bob got somebody else's stats")
	}
	if got := do(bob, models.RoleSuperAdmin, "PUT", msg, `{"message":" Thanks! "}`); got.Code != http.StatusOK || !strings.Contains(got.Body.String(), `"Thanks!"`) {
		t.Errorf("save: %d %s", got.Code, got.Body)
	}
	if do(alice, "user", "POST", "/api/wrapped/seen", "").Code != http.StatusNoContent {
		t.Error("seen failed")
	}
	if v := me(alice); !v.Seen || v.OutroMessage != "Thanks!" {
		t.Errorf("edits need no restart: %+v", v)
	}
}
