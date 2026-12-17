package handlers

import (
	"context"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/mux"
	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/repository"
	"github.com/kuleshov-aleksei/orbital/internal/service/ny2026"
	"github.com/kuleshov-aleksei/orbital/internal/storage"
)

type ny2026Users map[string]*models.User

func (u ny2026Users) GetByID(id string) (*models.User, error) { return u[id], nil }

type ny2026Recorder struct{ calls int }

func (r *ny2026Recorder) BroadcastNY2026TreeUpdated(string, []models.NY2026Ornament) { r.calls++ }

func TestNY2026HandlerDeniedPaths(t *testing.T) {
	const alice, bob = "qkUrdzLDoqslx8EEy2cM7Q==", "Zm9vYmFyYmF6cXV4MTIzNA=="
	db, err := storage.NewDB(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = db.Close() }()
	if err := db.RunMigrations(); err != nil {
		t.Fatal(err)
	}
	svc := ny2026.NewService(repository.NewNY2026Repository(db), ny2026Users{alice: {ID: alice}, bob: {ID: bob}})
	svc.Now = func() time.Time { return time.Date(2026, 12, 18, 12, 0, 0, 0, time.UTC) }
	notifier := &ny2026Recorder{}
	h := NewNY2026Handler(svc, notifier)

	router := mux.NewRouter()
	router.HandleFunc("/api/ny2026/me", h.GetState).Methods("GET")
	router.HandleFunc("/api/ny2026/calendar/{date}/open", h.OpenDay).Methods("POST")
	router.HandleFunc("/api/ny2026/trees/{userId}", h.GetTree).Methods("GET")
	router.HandleFunc("/api/ny2026/trees/{userId}/ornaments", h.SaveOrnaments).Methods("PUT")

	do := func(user, method, path, body string) int {
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		if user != "" {
			req = req.WithContext(context.WithValue(req.Context(), userContextKey, &models.JWTClaims{UserID: user}))
		}
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		return rec.Code
	}

	cases := []struct {
		name, user, method, path, body string
		want                           int
	}{
		{"no auth", "", "GET", "/api/ny2026/me", "", http.StatusUnauthorized},
		{"future day", alice, "POST", "/api/ny2026/calendar/2026-12-25/open", "", http.StatusForbidden},
		{"not a calendar day", alice, "POST", "/api/ny2026/calendar/2026-12-01/open", "", http.StatusNotFound},
		{"open", alice, "POST", "/api/ny2026/calendar/2026-12-17/open", "", http.StatusOK},
		{"open twice", alice, "POST", "/api/ny2026/calendar/2026-12-17/open", "", http.StatusConflict},
		{"missing tree", alice, "GET", "/api/ny2026/trees/bm9ib2R5bm9ib2R5bm9ib2Q=", "", http.StatusNotFound},
		{"own tree", alice, "PUT", "/api/ny2026/trees/" + alice + "/ornaments", `{"ornaments":[]}`, http.StatusForbidden},
		{"locked toy", bob, "PUT", "/api/ny2026/trees/" + alice + "/ornaments", `{"ornaments":[{"toy_id":"01","x":0.5,"y":0.5,"rotation":0}]}`, http.StatusForbidden},
		{"bad position", alice, "PUT", "/api/ny2026/trees/" + bob + "/ornaments", `{"ornaments":[{"toy_id":"01","x":2,"y":0.5,"rotation":0}]}`, http.StatusBadRequest},
		{"bad body", alice, "PUT", "/api/ny2026/trees/" + bob + "/ornaments", `{`, http.StatusBadRequest},
	}
	for _, c := range cases {
		if got := do(c.user, c.method, c.path, c.body); got != c.want {
			t.Errorf("%s: status %d, want %d", c.name, got, c.want)
		}
	}
	if notifier.calls != 0 {
		t.Fatalf("rejected saves broadcast %d times", notifier.calls)
	}

	st, _ := svc.State(alice, time.UTC)
	body := `{"ornaments":[{"toy_id":"` + st.Unlocked[0] + `","x":0.4,"y":0.6,"rotation":-30}]}`
	if got := do(alice, "PUT", "/api/ny2026/trees/"+bob+"/ornaments", body); got != http.StatusOK {
		t.Fatalf("save: %d", got)
	}
	if notifier.calls != 1 {
		t.Fatalf("save broadcast %d times", notifier.calls)
	}

	// NY2026_ENABLED=false: the state still loads (the client must not 404 on
	// start) but reports the season off, and every change is refused.
	svc.Disabled = true
	req := httptest.NewRequest("GET", "/api/ny2026/me", nil)
	req = req.WithContext(context.WithValue(req.Context(), userContextKey, &models.JWTClaims{UserID: alice}))
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"calendar_active":false`) {
		t.Fatalf("disabled state: %d %s", rec.Code, rec.Body.String())
	}
	if got := do(alice, "POST", "/api/ny2026/calendar/2026-12-16/open", ""); got != http.StatusForbidden {
		t.Fatalf("disabled open: %d", got)
	}
	if got := do(alice, "PUT", "/api/ny2026/trees/"+bob+"/ornaments", body); got != http.StatusForbidden {
		t.Fatalf("disabled save: %d", got)
	}
	if notifier.calls != 1 {
		t.Fatalf("disabled save broadcast (%d calls)", notifier.calls)
	}
}
