package orbitalbot

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

// A realistic token: <bot user id, base64url>.<secret, base64url>.
const testToken = "qkUrdzLDoqslx8EEy2cM7Q.N2Y5ZmQ0YjctMGIwNS00ZDM3LWEyZjYtYzE5YjdhOWQ"

type fakeGateway struct {
	t        *testing.T
	conns    atomic.Int32
	upgrader websocket.Upgrader
	// session runs one connection, after hello and identify.
	session func(n int, ws *websocket.Conn)
	// intervalMS is the heartbeat interval in hello (default 20).
	intervalMS int
	mu         sync.Mutex
	auth       []string
	idents     []map[string]any
}

func (g *fakeGateway) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.URL.Path != "/api/bot/v1/gateway" || r.URL.Query().Get("v") != "1" {
		http.NotFound(w, r)
		return
	}
	ws, err := g.upgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	defer func() { _ = ws.Close() }()
	n := int(g.conns.Add(1))
	interval := g.intervalMS
	if interval == 0 {
		interval = 20
	}
	_ = ws.WriteJSON(map[string]any{"op": "hello", "d": map[string]any{"heartbeat_interval_ms": interval, "api_version": 1}})
	var f struct {
		Op string         `json:"op"`
		D  map[string]any `json:"d"`
	}
	if err := ws.ReadJSON(&f); err != nil || f.Op != "identify" {
		g.t.Errorf("first frame %q, %v; want identify", f.Op, err)
		return
	}
	g.mu.Lock()
	g.auth = append(g.auth, r.Header.Get("Authorization"))
	g.idents = append(g.idents, f.D)
	g.mu.Unlock()
	g.session(n, ws)
}

func closeWith(ws *websocket.Conn, code int, reason string) {
	_ = ws.WriteMessage(websocket.CloseMessage, websocket.FormatCloseMessage(code, reason))
	_, _, _ = ws.ReadMessage() // wait for the client's close
}

func ready(ws *websocket.Conn) {
	_ = ws.WriteJSON(map[string]any{"op": "ready", "d": map[string]any{
		"session_id": "s1", "bot_user": map[string]any{"id": "qkUrdzLDoqslx8EEy2cM7Q==", "name": "HLTB", "is_bot": true},
		"server": map[string]any{}, "commands": []any{}, "granted_intents": []string{"interactions"}, "warnings": []string{},
		"some_future_field": 1,
	}})
}

// ackHeartbeats reads frames until the client closes, answering each
// heartbeat with heartbeat_ack when ack is set.
func ackHeartbeats(ws *websocket.Conn, ack bool) {
	for {
		var f map[string]any
		if err := ws.ReadJSON(&f); err != nil {
			return
		}
		if ack && f["op"] == "heartbeat" {
			_ = ws.WriteJSON(map[string]any{"op": "heartbeat_ack"})
		}
	}
}

// syncBuffer is a log sink safe for the client's goroutines.
type syncBuffer struct {
	mu sync.Mutex
	b  strings.Builder
}

func (s *syncBuffer) Write(p []byte) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.b.Write(p)
}

func (s *syncBuffer) String() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.b.String()
}

func newTestClient(t *testing.T, srvURL string) *Client {
	t.Helper()
	c, err := New(Options{BaseURL: srvURL, Token: testToken, Intents: []string{"interactions"},
		Client: &ClientInfo{Name: "test", Version: "1"}, Logger: log.New(io.Discard, "", 0)})
	if err != nil {
		t.Fatal(err)
	}
	c.backoffBase, c.backoffMax, c.jitter = 5*time.Millisecond, 10*time.Millisecond, 0
	return c
}

func TestGatewayFlow(t *testing.T) {
	heartbeats := make(chan struct{}, 10)
	g := &fakeGateway{t: t}
	g.session = func(_ int, ws *websocket.Conn) {
		ready(ws)
		_ = ws.WriteJSON(map[string]any{"op": "future_op", "d": map[string]any{}}) // ignored
		_ = ws.WriteJSON(map[string]any{"op": "dispatch", "t": "some_future_event", "s": 1, "d": map[string]any{}})
		_ = ws.WriteJSON(map[string]any{"op": "dispatch", "t": "interaction_create", "s": 2, "d": map[string]any{
			"id": "i1", "token": "itok", "type": "command", "room_id": "20261110145113MiTbtB", "command": "hltb",
			"user":    map[string]any{"id": "Zm9vYmFyYmF6cXV4MTIzNA==", "name": "Alice", "is_bot": false},
			"options": []any{map[string]any{"name": "query", "type": "string", "value": "elden ring"}}, "created_at_ts": 1,
		}})
		// Wait for two heartbeats, then end the bot for good.
		for range 2 {
			var f map[string]any
			if err := ws.ReadJSON(&f); err != nil || f["op"] != "heartbeat" {
				t.Errorf("frame %v, %v; want heartbeat", f, err)
				return
			}
			_ = ws.WriteJSON(map[string]any{"op": "heartbeat_ack"})
			heartbeats <- struct{}{}
		}
		closeWith(ws, 4001, "authentication failed")
	}
	srv := httptest.NewServer(g)
	defer srv.Close()

	c := newTestClient(t, srv.URL)
	gotReady := make(chan *Ready, 1)
	gotIt := make(chan *Interaction, 1)
	c.OnReady(func(_ context.Context, r *Ready) { gotReady <- r })
	c.OnInteraction(func(_ context.Context, it *Interaction) { gotIt <- it })
	c.On("some_future_event", func(context.Context, json.RawMessage) { panic("recovered, not fatal") })

	err := c.Run(context.Background())
	var fe *FatalCloseError
	if !errors.As(err, &fe) || fe.Code != 4001 {
		t.Fatalf("Run = %v, want FatalCloseError 4001", err)
	}
	if r := <-gotReady; r.BotUser.Name != "HLTB" || r.GrantedIntents[0] != "interactions" {
		t.Errorf("ready = %+v", r)
	}
	it := <-gotIt
	if q, ok := it.StringOption("query"); !ok || q != "elden ring" || it.Command != "hltb" {
		t.Errorf("interaction = %+v", it)
	}
	if _, ok := it.StringOption("missing"); ok {
		t.Error("missing option reported as set")
	}
	if len(heartbeats) != 2 {
		t.Errorf("heartbeats = %d", len(heartbeats))
	}
	if g.auth[0] != "Bot "+testToken {
		t.Errorf("upgrade Authorization = %q", g.auth[0])
	}
	if _, ok := g.idents[0]["token"]; ok {
		t.Error("identify carries the token; it belongs in the header only")
	}
	if fmt.Sprint(g.idents[0]["intents"]) != "[interactions]" {
		t.Errorf("identify intents = %v", g.idents[0]["intents"])
	}
}

func TestReconnects(t *testing.T) {
	g := &fakeGateway{t: t}
	g.session = func(n int, ws *websocket.Conn) {
		switch n {
		case 1:
			ready(ws)
			closeWith(ws, 4005, "another connection took over")
		case 2:
			_ = ws.WriteJSON(map[string]any{"op": "reconnect", "d": map[string]any{"reason": "restart"}})
			_, _, _ = ws.ReadMessage()
		case 3:
			_ = ws.Close() // network error
		default:
			closeWith(ws, 4012, "bot deleted")
		}
	}
	srv := httptest.NewServer(g)
	defer srv.Close()

	err := newTestClient(t, srv.URL).Run(context.Background())
	var fe *FatalCloseError
	if !errors.As(err, &fe) || fe.Code != 4012 {
		t.Fatalf("Run = %v, want FatalCloseError 4012", err)
	}
	if n := g.conns.Load(); n != 4 {
		t.Errorf("connections = %d, want 4", n)
	}
}

func TestRunStopsWithContext(t *testing.T) {
	g := &fakeGateway{t: t}
	g.session = func(_ int, ws *websocket.Conn) {
		ready(ws)
		ackHeartbeats(ws, true)
	}
	srv := httptest.NewServer(g)
	defer srv.Close()

	c := newTestClient(t, srv.URL)
	ctx, cancel := context.WithCancel(context.Background())
	c.OnReady(func(context.Context, *Ready) { cancel() })
	done := make(chan error, 1)
	go func() { done <- c.Run(ctx) }()
	select {
	case err := <-done:
		if !errors.Is(err, context.Canceled) {
			t.Errorf("Run = %v, want context.Canceled", err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("Run didn't stop")
	}
}

func TestBackoffNeverBelowIdentifyLimit(t *testing.T) {
	c, err := New(Options{BaseURL: "http://backend:8080", Token: testToken})
	if err != nil {
		t.Fatal(err)
	}
	for a := range 6 {
		if d := c.backoff(a); d < 5500*time.Millisecond || d > 31*time.Second {
			t.Errorf("backoff(%d) = %s", a, d)
		}
	}
}

func TestRESTRetriesRateLimits(t *testing.T) {
	var calls atomic.Int32
	keys := map[string]bool{}
	var mu sync.Mutex
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bot "+testToken || strings.Contains(r.URL.String(), testToken) {
			t.Errorf("bad auth: %q %s", r.Header.Get("Authorization"), r.URL)
		}
		mu.Lock()
		keys[r.Header.Get("Idempotency-Key")] = true
		mu.Unlock()
		if r.URL.Path != "/api/bot/v1/rooms/20261110145113MiTbtB/messages" {
			t.Errorf("path %s", r.URL.Path)
		}
		if calls.Add(1) < 3 {
			w.Header().Set("Retry-After", "1")
			w.WriteHeader(http.StatusTooManyRequests)
			_, _ = io.WriteString(w, `{"code":"rate_limited","message":"slow down","retry_after_ms":5}`)
			return
		}
		w.WriteHeader(http.StatusCreated)
		_, _ = io.WriteString(w, `{"id":"m1","room_id":"20261110145113MiTbtB","content":"hi","author":{"id":"qkUrdzLDoqslx8EEy2cM7Q==","name":"HLTB","is_bot":true}}`)
	}))
	defer srv.Close()

	m, err := newTestClient(t, srv.URL).SendMessage(context.Background(), "20261110145113MiTbtB", CreateMessage{Content: "hi"})
	if err != nil || m.ID != "m1" {
		t.Fatalf("SendMessage = %+v, %v", m, err)
	}
	if calls.Load() != 3 {
		t.Errorf("calls = %d, want 3", calls.Load())
	}
	if len(keys) != 1 || keys[""] {
		t.Errorf("idempotency keys = %v, want one key reused on retries", keys)
	}
}

func TestRESTErrors(t *testing.T) {
	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.Header.Get("Idempotency-Key") != "" {
			t.Error("PUT carries an Idempotency-Key")
		}
		w.WriteHeader(http.StatusConflict)
		_, _ = io.WriteString(w, `{"code":"command_name_taken","message":"taken","errors":{"name":"taken"}}`)
	}))
	defer srv.Close()

	err := newTestClient(t, srv.URL).PutCommands(context.Background(), nil)
	var ae *APIError
	if !errors.As(err, &ae) || ae.Status != 409 || ae.Code != "command_name_taken" || ae.Errors["name"] != "taken" {
		t.Fatalf("PutCommands = %v", err)
	}
	if calls.Load() != 1 {
		t.Errorf("a 409 was retried")
	}
}

func TestEscapesIDsInPaths(t *testing.T) {
	var path string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		path = r.URL.EscapedPath()
		w.WriteHeader(http.StatusNoContent)
	}))
	defer srv.Close()
	it := &Interaction{ID: "a/b=", Token: "t+k"}
	if err := newTestClient(t, srv.URL).Callback(context.Background(), it, InteractionCallback{Type: CallbackDefer}); err != nil {
		t.Fatal(err)
	}
	if path != "/api/bot/v1/interactions/a%2Fb=/t+k/callback" {
		t.Errorf("path = %s", path)
	}
}

func TestTokenNeverPrinted(t *testing.T) {
	c, err := New(Options{BaseURL: "http://backend:8080/", Token: testToken})
	if err != nil {
		t.Fatal(err)
	}
	for _, s := range []string{fmt.Sprint(c), fmt.Sprintf("%v %+v %#v %s", c, c, c, c)} {
		if strings.Contains(s, testToken) || strings.Contains(s, "N2Y5ZmQ0") {
			t.Errorf("token printed: %s", s)
		}
	}
}

func TestNewValidates(t *testing.T) {
	for _, o := range []Options{
		{BaseURL: "backend:8080", Token: testToken},
		{BaseURL: "ftp://backend", Token: testToken},
		{BaseURL: "http://backend:8080", Token: "  "},
	} {
		if _, err := New(o); err == nil {
			t.Errorf("New(%q) accepted", o.BaseURL)
		}
	}
}
