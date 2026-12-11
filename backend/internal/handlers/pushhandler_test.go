package handlers

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/service/push"
)

type memPushDevices struct{ owner, format, keys map[string]string }

func (m *memPushDevices) Upsert(token, userID, _, _, format, p256dh, auth string) error {
	m.owner[token] = userID
	m.format[token] = format
	if m.keys != nil {
		m.keys[token] = p256dh + "|" + auth
	}
	return nil
}

func (m *memPushDevices) DeleteForUser(userID, token string) error {
	if m.owner[token] == userID {
		delete(m.owner, token)
	}
	return nil
}

func TestPushDeviceHandlers(t *testing.T) {
	const user = "qkUrdzLDoqslx8EEy2cM7Q=="
	store := &memPushDevices{owner: map[string]string{}, format: map[string]string{}}
	h := NewPushHandler(store)
	call := func(fn http.HandlerFunc, method, body string, authed bool) int {
		req := httptest.NewRequest(method, "/api/push/devices", bytes.NewBufferString(body))
		if authed {
			req = req.WithContext(context.WithValue(req.Context(), userContextKey, &models.JWTClaims{UserID: user}))
		}
		rec := httptest.NewRecorder()
		fn(rec, req)
		return rec.Code
	}

	if code := call(h.RegisterDevice, http.MethodPost, `{"token":"t1","platform":"android"}`, false); code != http.StatusUnauthorized {
		t.Fatalf("anonymous register: %d", code)
	}
	for _, bad := range []string{`{"token":"t1","platform":"ios"}`, `{"platform":"android"}`, `nope`,
		`{"token":"t1","platform":"android","format":"fancy"}`} {
		if code := call(h.RegisterDevice, http.MethodPost, bad, true); code != http.StatusBadRequest {
			t.Fatalf("%s: %d", bad, code)
		}
	}
	if len(store.owner) != 0 {
		t.Fatalf("rejected requests stored tokens: %v", store.owner)
	}
	if code := call(h.RegisterDevice, http.MethodPost, `{"token":"t1","platform":"android"}`, true); code != http.StatusNoContent {
		t.Fatalf("register: %d", code)
	}
	if store.owner["t1"] != user || store.format["t1"] != "" {
		t.Fatalf("owner = %v, format = %v", store.owner, store.format)
	}
	// Apps that draw conversation notifications register as "messaging".
	if code := call(h.RegisterDevice, http.MethodPost, `{"token":"t1","platform":"android","format":"messaging"}`, true); code != http.StatusNoContent {
		t.Fatalf("register messaging: %d", code)
	}
	if store.format["t1"] != "messaging" {
		t.Fatalf("format = %v", store.format)
	}
	if code := call(h.UnregisterDevice, http.MethodDelete, `{"token":"t1"}`, true); code != http.StatusNoContent {
		t.Fatalf("unregister: %d", code)
	}
	if len(store.owner) != 0 {
		t.Fatalf("token kept after unregister: %v", store.owner)
	}
}

func TestPushDeviceHandlersWebPush(t *testing.T) {
	const user = "qkUrdzLDoqslx8EEy2cM7Q=="
	// RFC 8291 §5 user agent keys.
	const p256dh = "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4"
	const auth = "BTBZMqHH6r4Tts7J_aSIgg"
	const endpoint = "https://web.push.apple.com/QGuQyavXutnMH"
	store := &memPushDevices{owner: map[string]string{}, format: map[string]string{}, keys: map[string]string{}}
	h := NewPushHandler(store)
	call := func(body string) int {
		req := httptest.NewRequest(http.MethodPost, "/api/push/devices", bytes.NewBufferString(body))
		req = req.WithContext(context.WithValue(req.Context(), userContextKey, &models.JWTClaims{UserID: user}))
		rec := httptest.NewRecorder()
		h.RegisterDevice(rec, req)
		return rec.Code
	}
	keys := `"keys":{"p256dh":"` + p256dh + `","auth":"` + auth + `"}`
	for _, bad := range []string{
		// web needs the webpush format and the reverse
		`{"token":"` + endpoint + `","platform":"web",` + keys + `}`,
		`{"token":"` + endpoint + `","platform":"android","format":"webpush",` + keys + `}`,
		`{"token":"fcm-token","platform":"android",` + keys + `}`,
		// missing or malformed keys
		`{"token":"` + endpoint + `","platform":"web","format":"webpush"}`,
		`{"token":"` + endpoint + `","platform":"web","format":"webpush","keys":{"p256dh":"AAAA","auth":"` + auth + `"}}`,
		`{"token":"` + endpoint + `","platform":"web","format":"webpush","keys":{"p256dh":"` + p256dh + `","auth":"AAAA"}}`,
		// the server would POST there: internal or unknown hosts are refused
		`{"token":"http://127.0.0.1:7700/indexes","platform":"web","format":"webpush",` + keys + `}`,
		`{"token":"https://evil.example/push","platform":"web","format":"webpush",` + keys + `}`,
	} {
		if code := call(bad); code != http.StatusBadRequest {
			t.Fatalf("%s: %d", bad, code)
		}
	}
	if len(store.owner) != 0 {
		t.Fatalf("rejected requests stored tokens: %v", store.owner)
	}
	if code := call(`{"token":"` + endpoint + `","platform":"web","format":"webpush",` + keys + `}`); code != http.StatusNoContent {
		t.Fatalf("register web push: %d", code)
	}
	if store.owner[endpoint] != user || store.format[endpoint] != "webpush" || store.keys[endpoint] != p256dh+"|"+auth {
		t.Fatalf("stored %v %v %v", store.owner, store.format, store.keys)
	}
}

type fakeTester struct {
	user    string
	results []push.WebPushTestResult
	err     error
}

func (f *fakeTester) TestWebPush(_ context.Context, userID string) ([]push.WebPushTestResult, error) {
	f.user = userID
	return f.results, f.err
}

func TestTestWebPushHandler(t *testing.T) {
	const user = "qkUrdzLDoqslx8EEy2cM7Q=="
	call := func(tester *fakeTester, authed bool) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, "/api/push/test", nil)
		if authed {
			req = req.WithContext(context.WithValue(req.Context(), userContextKey, &models.JWTClaims{UserID: user}))
		}
		rec := httptest.NewRecorder()
		TestWebPush(tester)(rec, req)
		return rec
	}

	if rec := call(&fakeTester{}, false); rec.Code != http.StatusUnauthorized {
		t.Fatalf("anonymous: %d", rec.Code)
	}
	if rec := call(&fakeTester{err: push.ErrWebPushOff}, true); rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("web push off: %d", rec.Code)
	}
	tester := &fakeTester{results: []push.WebPushTestResult{
		{Endpoint: "https://fcm.googleapis.com/fcm/send/dVnUq0yLq7c", Host: "fcm.googleapis.com"},
		{Endpoint: "https://web.push.apple.com/QGuQyavXutnMH", Host: "web.push.apple.com", Error: "403 BadJwtToken"},
	}}
	rec := call(tester, true)
	if rec.Code != http.StatusOK || tester.user != user {
		t.Fatalf("test push: %d, user %q", rec.Code, tester.user)
	}
	var body struct {
		Results []push.WebPushTestResult `json:"results"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if len(body.Results) != 2 || body.Results[0].Error != "" || body.Results[1].Error != "403 BadJwtToken" {
		t.Fatalf("results = %+v", body.Results)
	}
}
