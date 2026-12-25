package handlers

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gorilla/mux"
	"github.com/kuleshov-aleksei/orbital/internal/config"
	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/ratelimit"
	"github.com/kuleshov-aleksei/orbital/internal/service"
)

const testSuperadminKey = "orbsa_test-key-0123456789-0123456789-0123"

func newTestSuperadmin(t *testing.T) *service.SuperadminService {
	t.Helper()
	svc, err := service.NewSuperadminService(service.NewMemoryAppSettings(), testSuperadminKey)
	if err != nil {
		t.Fatal(err)
	}
	return svc
}

// The key opens the superadmin routes and nothing else; a user's token, an
// Administrator's included, opens everything but them.
func TestSuperadminAndUsersAreSeparate(t *testing.T) {
	f := newRBACFixture(t)
	authHandler := NewAuthHandler(f.auth, "", "")
	r := mux.NewRouter()
	console := r.PathPrefix("/api/superadmin").Subrouter()
	console.Use(RequireSuperadmin(newTestSuperadmin(t), ratelimit.New()))
	console.HandleFunc("/session", SuperadminSession).Methods("GET")
	console.HandleFunc("/users/{id}/roles", f.rbac.SetUserRoles).Methods("PUT")
	r.Handle("/api/users/{id}/roles", authHandler.AuthMiddleware(http.HandlerFunc(f.rbac.SetUserRoles))).Methods("PUT")
	r.Handle("/api/rooms", authHandler.AuthMiddleware(http.HandlerFunc(f.room.GetRooms))).Methods("GET")

	owner, err := f.users.GetByID("owner")
	if err != nil {
		t.Fatal(err)
	}
	token, _, err := f.auth.GenerateJWT(owner)
	if err != nil {
		t.Fatal(err)
	}
	const user, superadmin = "Bearer ", "Superadmin "
	for _, c := range []struct {
		name, method, path, auth, body string
		want                           int
	}{
		{"key", "GET", "/api/superadmin/session", superadmin + testSuperadminKey, "", http.StatusOK},
		{"no credentials", "GET", "/api/superadmin/session", "", "", http.StatusUnauthorized},
		{"wrong key", "GET", "/api/superadmin/session", superadmin + "nope", "", http.StatusUnauthorized},
		{"key as a bearer token", "GET", "/api/superadmin/session", user + testSuperadminKey, "", http.StatusUnauthorized},
		{"administrator", "GET", "/api/superadmin/session", user + token, "", http.StatusUnauthorized},
		{"administrator's token as the key", "GET", "/api/superadmin/session", superadmin + token, "", http.StatusUnauthorized},
		{"key appoints a moderator", "PUT", "/api/superadmin/users/user/roles", superadmin + testSuperadminKey, `{"role_ids":["admin"]}`, http.StatusOK},
		{"key on user routes", "GET", "/api/rooms", superadmin + testSuperadminKey, "", http.StatusUnauthorized},
		{"key as a user's token", "GET", "/api/rooms", user + testSuperadminKey, "", http.StatusUnauthorized},
		{"administrator on user routes", "GET", "/api/rooms", user + token, "", http.StatusOK},
	} {
		req := httptest.NewRequest(c.method, c.path, strings.NewReader(c.body))
		if c.auth != "" {
			req.Header.Set("Authorization", c.auth)
		}
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, req)
		if rec.Code != c.want {
			t.Errorf("%s: %d, want %d (%s)", c.name, rec.Code, c.want, rec.Body)
		}
	}
	if ids := f.ps.UserRoleIDs("user"); len(ids) != 1 || ids[0] != "admin" {
		t.Errorf("appointed roles = %v", ids)
	}
}

func TestSuperadminFailuresAreRateLimited(t *testing.T) {
	h := RequireSuperadmin(newTestSuperadmin(t), ratelimit.New())(http.HandlerFunc(SuperadminSession))
	call := func(key string) int {
		req := httptest.NewRequest(http.MethodGet, "/api/superadmin/session", nil)
		req.Header.Set("Authorization", "Superadmin "+key)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec.Code
	}
	for i := range superadminFailuresPerWindow {
		if code := call("wrong"); code != http.StatusUnauthorized {
			t.Fatalf("attempt %d: %d", i, code)
		}
	}
	if code := call("wrong"); code != http.StatusTooManyRequests {
		t.Fatalf("after the limit: %d, want 429", code)
	}
	// Someone guessing behind the same address doesn't lock the operator out.
	if code := call(testSuperadminKey); code != http.StatusOK {
		t.Fatalf("right key: %d", code)
	}
}

func TestShortSuperadminKeyIsRefused(t *testing.T) {
	t.Setenv("SUPERADMIN_KEY", "short")
	cfg, err := config.Load("does-not-exist.yaml")
	if err != nil {
		t.Fatal(err)
	}
	if err := cfg.Validate(); err == nil || !strings.Contains(err.Error(), "SUPERADMIN_KEY") {
		t.Fatalf("err = %v", err)
	}
	cfg.Auth.SuperadminKey = testSuperadminKey
	if err := cfg.Validate(); err != nil {
		t.Fatalf("long key: %v", err)
	}
}

func TestOnlyTheSuperadminGivesABotAnotherRole(t *testing.T) {
	f := newRBACFixture(t)
	const botID = "Qm90Qm90Qm90Qm90Qm90MQ=="
	if err := f.users.Create(&models.User{ID: botID, Nickname: "Helper", OriginalNickname: "Helper",
		AuthProvider: models.AuthProviderPassword, Role: models.RoleUser, IsBot: true}); err != nil {
		t.Fatal(err)
	}
	body := map[string][]string{"role_ids": {f.modRole.ID}}
	if rec := f.do(t, "owner", f.rbac.SetUserRoles, http.MethodPut, map[string]string{"id": botID}, body); rec.Code != http.StatusForbidden {
		t.Fatalf("administrator: %d, want 403", rec.Code)
	}
	if _, err := f.ps.SetUserRoles(service.Subject{IsSuperadmin: true}, botID, []string{f.modRole.ID}); err != nil {
		t.Fatalf("superadmin: %v", err)
	}
}
