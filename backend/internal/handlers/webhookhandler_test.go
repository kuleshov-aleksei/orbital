package handlers

import (
	"bytes"
	"context"
	"encoding/json"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/mux"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/permissions"
	"github.com/kuleshov-aleksei/orbital/internal/repository"
	"github.com/kuleshov-aleksei/orbital/internal/service"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatactions"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatstore"
)

type hookFixture struct {
	*rbacFixture
	router      *mux.Router
	text, other *models.Room
	store       *chatstore.Service
}

func newHookFixture(t *testing.T) *hookFixture {
	t.Helper()
	f := &hookFixture{rbacFixture: newRBACFixture(t), router: mux.NewRouter()}
	general := f.cats.GetGeneralCategoryID()
	var err error
	if f.text, err = f.rooms.CreateRoom("alerts", general, 5, models.RoomTypeText); err != nil {
		t.Fatal(err)
	}
	if f.other, err = f.rooms.CreateRoom("staff", general, 5, models.RoomTypeText); err != nil {
		t.Fatal(err)
	}
	f.store = chatstore.New(chatstore.NewMemoryEngine(), chatstore.Options{})
	if err := f.store.Bootstrap(context.Background(), nil); err != nil {
		t.Fatal(err)
	}
	actions := chatactions.New(chatactions.Deps{Store: f.store, Rooms: f.rooms, Perms: f.ps, Delivery: f.hub.ChatDelivery()})
	hooks := service.NewWebhookService(repository.NewWebhookRepository(f.db), service.NewAvatarService(t.TempDir(), nil))
	f.room.SetWebhooks(hooks)
	auth := func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), userContextKey, f.claims[r.Header.Get("As")])))
		})
	}
	NewWebhookHandler(hooks, actions, f.rooms, f.ps).Routes(f.router, auth)
	return f
}

func (f *hookFixture) call(as, method, path, body string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	req.Header.Set("As", as)
	rec := httptest.NewRecorder()
	f.router.ServeHTTP(rec, req)
	return rec
}

type madeHook struct{ ID, Token string }

func (f *hookFixture) create(t *testing.T, as, roomID string) madeHook {
	t.Helper()
	rec := f.call(as, "POST", "/api/rooms/"+roomID+"/webhooks", `{"name":" CI  bot "}`)
	var h madeHook
	if err := json.Unmarshal(rec.Body.Bytes(), &h); err != nil || rec.Code != http.StatusCreated || h.Token == "" {
		t.Fatalf("create = %d %s", rec.Code, rec.Body)
	}
	return h
}

func (h madeHook) url() string { return "/api/webhooks/" + h.ID + "/" + h.Token }

func want(t *testing.T, what string, rec *httptest.ResponseRecorder, code int) {
	t.Helper()
	if rec.Code != code {
		t.Fatalf("%s = %d, want %d (%s)", what, rec.Code, code, rec.Body)
	}
}

func TestWebhookManagementIsChecked(t *testing.T) {
	f := newHookFixture(t)
	hook := f.create(t, "owner", f.text.ID)
	base := "/api/rooms/" + f.text.ID + "/webhooks"
	routes := [][2]string{{"GET", ""}, {"POST", ""}, {"PATCH", "/" + hook.ID}, {"DELETE", "/" + hook.ID}, {"POST", "/" + hook.ID + "/token"}, {"PUT", "/" + hook.ID + "/avatar"}}
	for _, r := range routes {
		want(t, r[0]+r[1]+" as user", f.call("user", r[0], base+r[1], `{"name":"x"}`), http.StatusForbidden)
	}
	// A hidden channel doesn't exist for them, even with the permission.
	if _, err := f.ps.SetOverwrite(f.ownerSub, models.PermissionOverwrite{TargetType: models.OverwriteTargetRoom, TargetID: f.text.ID,
		SubjectType: models.OverwriteSubjectUser, SubjectID: "user", Allow: uint64(permissions.ManageWebhooks), Deny: uint64(permissions.ViewRoom)}); err != nil {
		t.Fatal(err)
	}
	for _, r := range routes {
		want(t, r[0]+r[1]+" hidden", f.call("user", r[0], base+r[1], `{"name":"x"}`), http.StatusNotFound)
	}
	// The permission in one channel reaches no other channel's webhooks.
	if _, err := f.ps.SetOverwrite(f.ownerSub, models.PermissionOverwrite{TargetType: models.OverwriteTargetRoom, TargetID: f.other.ID,
		SubjectType: models.OverwriteSubjectUser, SubjectID: "user", Allow: uint64(permissions.ManageWebhooks)}); err != nil {
		t.Fatal(err)
	}
	other := "/api/rooms/" + f.other.ID + "/webhooks"
	want(t, "list own", f.call("user", "GET", other, ""), http.StatusOK)
	for _, r := range routes[2:] {
		body := `{"name":"x"}`
		if r[0] == "PUT" {
			body = "" // removes the picture
		}
		want(t, r[0]+r[1]+" via another channel", f.call("user", r[0], other+r[1], body), http.StatusNotFound)
	}
	want(t, "voice room", f.call("owner", "POST", "/api/rooms/"+f.open.ID+"/webhooks", `{"name":"x"}`), http.StatusBadRequest)
}

func TestWebhookListHidesSecretsAndLimits(t *testing.T) {
	f := newHookFixture(t)
	base := "/api/rooms/" + f.text.ID + "/webhooks"
	if got := strings.TrimSpace(f.call("owner", "GET", base, "").Body.String()); got != "[]" {
		t.Fatalf("empty list = %s", got)
	}
	hook := f.create(t, "owner", f.text.ID)
	list := f.call("owner", "GET", base, "").Body.String()
	if strings.Contains(list, "token") || !strings.Contains(list, `"name":"CI bot"`) {
		t.Fatalf("list = %s", list)
	}
	for range service.MaxWebhooksPerRoom - 1 {
		f.create(t, "owner", f.text.ID)
	}
	want(t, "one too many", f.call("owner", "POST", base, `{"name":"x"}`), http.StatusConflict)
	want(t, "bad name", f.call("owner", "PATCH", base+"/"+hook.ID, `{"name":" "}`), http.StatusBadRequest)
}

func TestWebhookURL(t *testing.T) {
	f := newHookFixture(t)
	hook := f.create(t, "owner", f.text.ID)
	want(t, "send", f.call("", "POST", hook.url(), `{"content":"hi"}`), http.StatusNoContent)
	rec := f.call("", "POST", hook.url()+"?wait=true", `{"content":"building","username":"Deploy"}`)
	want(t, "send and wait", rec, http.StatusOK)
	var msg struct {
		ID        string
		ChannelID string `json:"channel_id"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &msg)
	if msg.ID == "" || msg.ChannelID != f.text.ID {
		t.Fatalf("answer = %s", rec.Body)
	}
	want(t, "edit", f.call("", "PATCH", hook.url()+"/messages/"+msg.ID, `{"content":"passed"}`), http.StatusOK)
	if m, _ := f.store.Get(t.Context(), msg.ID); m.Content != "passed" || m.Webhook.Name != "Deploy" {
		t.Fatalf("%+v", m)
	}
	want(t, "delete", f.call("", "DELETE", hook.url()+"/messages/"+msg.ID, ""), http.StatusNoContent)
	want(t, "empty", f.call("", "POST", hook.url(), `{}`), http.StatusBadRequest)
	want(t, "not JSON", f.call("", "POST", hook.url(), `hi`), http.StatusBadRequest)
	want(t, "too large", f.call("", "POST", hook.url(), strings.Repeat("x", maxWebhookBody+1)), http.StatusRequestEntityTooLarge)

	// Unknown id and wrong token look the same.
	wrong := f.call("", "POST", "/api/webhooks/"+hook.ID+"/nope", `{"content":"x"}`)
	unknown := f.call("", "POST", "/api/webhooks/nope/"+hook.Token, `{"content":"x"}`)
	want(t, "wrong token", wrong, http.StatusNotFound)
	if unknown.Code != wrong.Code || unknown.Body.String() != wrong.Body.String() {
		t.Fatal("an unknown id must look like a wrong token")
	}

	// Reset: the old URL stops at once.
	rec = f.call("owner", "POST", "/api/rooms/"+f.text.ID+"/webhooks/"+hook.ID+"/token", "")
	var fresh madeHook
	_ = json.Unmarshal(rec.Body.Bytes(), &fresh)
	want(t, "old URL", f.call("", "POST", hook.url(), `{"content":"x"}`), http.StatusNotFound)
	want(t, "new URL", f.call("", "POST", fresh.url(), `{"content":"x"}`), http.StatusNoContent)

	// Deleting the channel removes its webhooks.
	want(t, "delete channel", f.do(t, "owner", f.room.DeleteRoom, http.MethodDelete, map[string]string{"id": f.text.ID}, nil), http.StatusOK)
	want(t, "deleted channel", f.call("", "POST", fresh.url(), `{"content":"x"}`), http.StatusNotFound)
}

func TestWebhookRateLimits(t *testing.T) {
	f := newHookFixture(t)
	hook := f.create(t, "owner", f.text.ID)
	for range chatactions.SendLimit {
		want(t, "send", f.call("", "POST", hook.url(), `{"content":"x"}`), http.StatusNoContent)
	}
	rec := f.call("", "POST", hook.url(), `{"content":"x"}`)
	want(t, "limited", rec, http.StatusTooManyRequests)
	if !strings.Contains(rec.Body.String(), "retry_after") || rec.Header().Get("Retry-After") == "" {
		t.Fatalf("%s %v", rec.Body, rec.Header())
	}
	for range webhookFailLimit {
		want(t, "guess", f.call("", "POST", "/api/webhooks/a/b", `{}`), http.StatusNotFound)
	}
	want(t, "guesses", f.call("", "POST", "/api/webhooks/a/b", `{}`), http.StatusTooManyRequests)
}

func TestWebhookForms(t *testing.T) {
	f := newHookFixture(t)
	hook := f.create(t, "owner", f.text.ID)
	post := func(file bool) *httptest.ResponseRecorder {
		var buf bytes.Buffer
		mw := multipart.NewWriter(&buf)
		_ = mw.WriteField("payload_json", `{"content":"from a form"}`)
		if file {
			w, _ := mw.CreateFormFile("file", "a.png")
			_, _ = w.Write([]byte("x"))
		}
		_ = mw.Close()
		req := httptest.NewRequest("POST", hook.url(), &buf)
		req.Header.Set("Content-Type", mw.FormDataContentType())
		rec := httptest.NewRecorder()
		f.router.ServeHTTP(rec, req)
		return rec
	}
	want(t, "payload_json", post(false), http.StatusNoContent)
	want(t, "a file", post(true), http.StatusBadRequest)
	req := httptest.NewRequest("POST", hook.url(), strings.NewReader("content=hi"))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	rec := httptest.NewRecorder()
	f.router.ServeHTTP(rec, req)
	want(t, "curl -d", rec, http.StatusNoContent)
}

func TestWebhookOutlivesItsCreator(t *testing.T) {
	f := newHookFixture(t)
	hook := f.create(t, "owner", f.text.ID)
	if err := f.users.Erase("owner", time.Now()); err != nil {
		t.Fatal(err)
	}
	w, err := repository.NewWebhookRepository(f.db).Get(hook.ID)
	if err != nil || w == nil || w.CreatedBy != nil {
		t.Fatalf("%+v %v", w, err)
	}
	want(t, "send", f.call("", "POST", hook.url(), `{"content":"x"}`), http.StatusNoContent)
}

func TestLoggablePathHidesTheToken(t *testing.T) {
	for in, out := range map[string]string{
		"/api/webhooks/abc/s3cret":            "/api/webhooks/abc/***",
		"/api/webhooks/abc/s3cret/messages/1": "/api/webhooks/abc/***",
		"/api/rooms":                          "/api/rooms",
	} {
		if got := LoggablePath(httptest.NewRequest("POST", in, nil)); got != out {
			t.Errorf("%s -> %s", in, got)
		}
	}
}
