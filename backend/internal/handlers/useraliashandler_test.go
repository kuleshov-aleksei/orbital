package handlers

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/gorilla/mux"
	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/repository"
	"github.com/kuleshov-aleksei/orbital/internal/service"
	"github.com/kuleshov-aleksei/orbital/internal/storage"
)

const (
	aliasOwnerID  = "qkUrdzLDoqslx8EEy2cM7Q=="
	aliasTargetID = "Zm9vYmFyYmF6cXV4MTIzNA=="
	aliasOtherID  = "x8EEy2cM7Qqk/Urdz+LDoq=="
)

type sentAliasEvent struct {
	userID string
	msg    interface{}
}

type fakeAliasNotifier struct {
	mu   sync.Mutex
	sent []sentAliasEvent
}

func (f *fakeAliasNotifier) SendToUserEverywhere(userID string, msg interface{}) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.sent = append(f.sent, sentAliasEvent{userID, msg})
}

type aliasFixture struct {
	h      *UserAliasHandler
	users  *repository.UserRepository
	notify *fakeAliasNotifier
}

func newAliasFixture(t *testing.T) aliasFixture {
	t.Helper()
	db, err := storage.NewDB(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatalf("NewDB: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })
	if err := db.RunMigrations(); err != nil {
		t.Fatalf("RunMigrations: %v", err)
	}
	users := repository.NewUserRepository(db)
	now := time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC)
	for id, nick := range map[string]string{aliasOwnerID: "Alice", aliasTargetID: "Bob", aliasOtherID: "Carol"} {
		if err := users.Create(&models.User{ID: id, Nickname: nick, CreatedAt: now, LastSeen: now, Role: models.RoleUser}); err != nil {
			t.Fatalf("Create: %v", err)
		}
	}
	svc := service.NewUserAliasService(repository.NewUserAliasRepository(db), users.GetByID)
	notify := &fakeAliasNotifier{}
	return aliasFixture{h: NewUserAliasHandler(svc, notify), users: users, notify: notify}
}

func (f aliasFixture) do(method, ownerID, targetID, body string) *httptest.ResponseRecorder {
	path := "/api/users/aliases"
	if targetID != "" {
		path = "/api/users/" + targetID + "/alias"
	}
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	if ownerID != "" {
		req = req.WithContext(context.WithValue(req.Context(), userContextKey, &models.JWTClaims{UserID: ownerID}))
	}
	if targetID != "" {
		req = mux.SetURLVars(req, map[string]string{"id": targetID})
	}
	rec := httptest.NewRecorder()
	switch {
	case targetID == "":
		f.h.List(rec, req)
	case method == http.MethodDelete:
		f.h.Delete(rec, req)
	default:
		f.h.Set(rec, req)
	}
	return rec
}

func (f aliasFixture) list(t *testing.T, ownerID string) map[string]string {
	t.Helper()
	rec := f.do(http.MethodGet, ownerID, "", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("list status = %d, body = %s", rec.Code, rec.Body.String())
	}
	var resp struct {
		Aliases map[string]string `json:"aliases"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("decode: %v", err)
	}
	return resp.Aliases
}

func TestUserAliasSetListDelete(t *testing.T) {
	f := newAliasFixture(t)

	rec := f.do(http.MethodPut, aliasOwnerID, aliasTargetID, `{"name":"  Bobby \n the  Builder "}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("set status = %d, body = %s", rec.Code, rec.Body.String())
	}
	if got := f.list(t, aliasOwnerID); got[aliasTargetID] != "Bobby the Builder" || len(got) != 1 {
		t.Fatalf("owner aliases = %+v", got)
	}
	// Private: nobody else sees them, not even the renamed user.
	if got := f.list(t, aliasTargetID); len(got) != 0 {
		t.Fatalf("target sees aliases: %+v", got)
	}
	if got := f.list(t, aliasOtherID); len(got) != 0 {
		t.Fatalf("other user sees aliases: %+v", got)
	}
	// Only the owner's devices hear about the change.
	if len(f.notify.sent) != 1 || f.notify.sent[0].userID != aliasOwnerID {
		t.Fatalf("notifications = %+v", f.notify.sent)
	}

	if rec := f.do(http.MethodDelete, aliasOwnerID, aliasTargetID, ""); rec.Code != http.StatusOK {
		t.Fatalf("delete status = %d", rec.Code)
	}
	if got := f.list(t, aliasOwnerID); len(got) != 0 {
		t.Fatalf("aliases after delete = %+v", got)
	}

	// An empty name removes it too.
	f.do(http.MethodPut, aliasOwnerID, aliasTargetID, `{"name":"Bobby"}`)
	if rec := f.do(http.MethodPut, aliasOwnerID, aliasTargetID, `{"name":"   "}`); rec.Code != http.StatusOK {
		t.Fatalf("clear status = %d", rec.Code)
	}
	if got := f.list(t, aliasOwnerID); len(got) != 0 {
		t.Fatalf("aliases after clear = %+v", got)
	}
}

func TestUserAliasRejected(t *testing.T) {
	f := newAliasFixture(t)
	long := strings.Repeat("я", service.MaxUserAliasLength+1)
	cases := []struct {
		name, owner, target, body string
		want                      int
	}{
		{"unauthenticated", "", aliasTargetID, `{"name":"Bobby"}`, http.StatusUnauthorized},
		{"self", aliasOwnerID, aliasOwnerID, `{"name":"Me"}`, http.StatusBadRequest},
		{"too long", aliasOwnerID, aliasTargetID, `{"name":"` + long + `"}`, http.StatusBadRequest},
		{"bad body", aliasOwnerID, aliasTargetID, `{`, http.StatusBadRequest},
		{"unknown user", aliasOwnerID, "bm9ib2R5bm9ib2R5bm9ib2R5", `{"name":"Ghost"}`, http.StatusNotFound},
	}
	for _, c := range cases {
		if rec := f.do(http.MethodPut, c.owner, c.target, c.body); rec.Code != c.want {
			t.Errorf("%s: status = %d, want %d (%s)", c.name, rec.Code, c.want, rec.Body.String())
		}
	}
	// Exactly the limit is fine (counted in characters, not bytes).
	ok := strings.Repeat("я", service.MaxUserAliasLength)
	if rec := f.do(http.MethodPut, aliasOwnerID, aliasTargetID, `{"name":"`+ok+`"}`); rec.Code != http.StatusOK {
		t.Fatalf("32 characters: status = %d", rec.Code)
	}
}

func TestUserAliasErasedWithEitherAccount(t *testing.T) {
	f := newAliasFixture(t)
	f.do(http.MethodPut, aliasOwnerID, aliasTargetID, `{"name":"Bobby"}`)
	f.do(http.MethodPut, aliasOwnerID, aliasOtherID, `{"name":"Caz"}`)
	f.do(http.MethodPut, aliasOtherID, aliasOwnerID, `{"name":"Ali"}`)

	// The renamed user leaves: the name given to them goes.
	if err := f.users.Erase(aliasTargetID, time.Now()); err != nil {
		t.Fatalf("Erase target: %v", err)
	}
	if got := f.list(t, aliasOwnerID); len(got) != 1 || got[aliasOtherID] != "Caz" {
		t.Fatalf("owner aliases after target erase = %+v", got)
	}
	// A deleted (tombstoned) user can't be renamed.
	if rec := f.do(http.MethodPut, aliasOwnerID, aliasTargetID, `{"name":"Bobby"}`); rec.Code != http.StatusNotFound {
		t.Fatalf("rename tombstone: status = %d", rec.Code)
	}

	// The owner leaves: every name they gave goes, and so do names given to them.
	if err := f.users.Erase(aliasOwnerID, time.Now()); err != nil {
		t.Fatalf("Erase owner: %v", err)
	}
	if got := f.list(t, aliasOwnerID); len(got) != 0 {
		t.Fatalf("owner aliases after erase = %+v", got)
	}
	if got := f.list(t, aliasOtherID); len(got) != 0 {
		t.Fatalf("names given to the erased owner = %+v", got)
	}
}
