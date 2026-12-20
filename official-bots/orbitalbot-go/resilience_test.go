package orbitalbot

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

// A ready far over the 16 KiB a bot may send (every registered command is
// in it) is read, not refused with 1009 and a reconnect loop.
func TestLargeReadyIsAccepted(t *testing.T) {
	cmds := make([]any, 0, 50)
	for i := range 50 {
		opts := make([]any, 0, 25)
		for j := range 25 {
			opts = append(opts, map[string]any{"name": fmt.Sprintf("o%d", j), "type": "string",
				"description": strings.Repeat("<", 100)})
		}
		cmds = append(cmds, map[string]any{"name": fmt.Sprintf("c%d", i), "description": "d", "options": opts})
	}
	g := &fakeGateway{t: t, intervalMS: 100}
	g.session = func(n int, ws *websocket.Conn) {
		if n > 1 {
			closeWith(ws, 4012, "bot deleted")
			return
		}
		_ = ws.WriteJSON(map[string]any{"op": "ready", "d": map[string]any{
			"session_id": "s1", "bot_user": map[string]any{"id": "qkUrdzLDoqslx8EEy2cM7Q==", "name": "HLTB", "is_bot": true},
			"server": map[string]any{}, "commands": cmds, "granted_intents": []string{}, "warnings": []string{},
		}})
		ackHeartbeats(ws, true)
	}
	srv := httptest.NewServer(g)
	defer srv.Close()

	c := newTestClient(t, srv.URL)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	logs := &syncBuffer{}
	c.log = log.New(logs, "", 0)
	got := make(chan *Ready, 1)
	c.OnReady(func(_ context.Context, r *Ready) { got <- r })
	go func() { _ = c.Run(ctx) }()
	select {
	case r := <-got:
		if len(r.Commands) != 50 {
			t.Errorf("ready commands = %d", len(r.Commands))
		}
	case <-time.After(5 * time.Second):
		t.Fatal("no ready")
	}
	time.Sleep(500 * time.Millisecond) // several heartbeat intervals
	if n := g.conns.Load(); n != 1 {
		t.Errorf("connections = %d, want 1; logs %q", n, logs.String())
	}
}

// A frame over the gateway's 16 KiB fails locally, before it is sent.
func TestOversizedFrameIsNotSent(t *testing.T) {
	up := websocket.Upgrader{}
	var got atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ws, err := up.Upgrade(w, r, nil)
		if err != nil {
			return
		}
		defer func() { _ = ws.Close() }()
		_ = ws.WriteJSON(map[string]any{"op": "hello", "d": map[string]any{"heartbeat_interval_ms": 1000}})
		for {
			if _, _, err := ws.ReadMessage(); err != nil {
				return
			}
			got.Add(1)
		}
	}))
	defer srv.Close()
	defer func() {
		if got.Load() != 0 {
			t.Errorf("the oversized identify was sent")
		}
	}()
	c := newTestClient(t, srv.URL)
	c.info = &ClientInfo{Name: strings.Repeat("x", 20<<10)}
	if res := c.session(context.Background()); res.err == nil || !strings.Contains(res.err.Error(), "over the gateway's") {
		t.Fatalf("session = %+v", res)
	}
}

// A server that reads heartbeats but stops acknowledging them is a dead
// link: the client reconnects instead of waiting forever.
func TestReconnectsWhenAcksStop(t *testing.T) {
	g := &fakeGateway{t: t}
	g.session = func(n int, ws *websocket.Conn) {
		if n > 1 {
			closeWith(ws, 4012, "bot deleted")
			return
		}
		ready(ws)
		ackHeartbeats(ws, false)
	}
	srv := httptest.NewServer(g)
	defer srv.Close()

	logs := &syncBuffer{}
	c := newTestClient(t, srv.URL)
	c.log = log.New(logs, "", 0)
	err := runWithin(t, c, 5*time.Second)
	var fe *FatalCloseError
	if !errors.As(err, &fe) || fe.Code != 4012 {
		t.Fatalf("Run = %v, want FatalCloseError 4012", err)
	}
	if !strings.Contains(logs.String(), "heartbeat not acknowledged") {
		t.Errorf("logs = %q", logs.String())
	}
}

// A connection where nothing arrives, not even hello, hits the read
// deadline and reconnects.
func TestReconnectsWhenGatewaySilent(t *testing.T) {
	var conns atomic.Int32
	up := websocket.Upgrader{}
	release := make(chan struct{})
	defer close(release)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ws, err := up.Upgrade(w, r, nil)
		if err != nil {
			return
		}
		defer func() { _ = ws.Close() }()
		if conns.Add(1) == 1 {
			<-release // silent: never writes, never reads
			return
		}
		_ = ws.WriteJSON(map[string]any{"op": "hello", "d": map[string]any{"heartbeat_interval_ms": 20}})
		_, _, _ = ws.ReadMessage() // identify
		closeWith(ws, 4012, "bot deleted")
	}))
	defer srv.Close()

	logs := &syncBuffer{}
	c := newTestClient(t, srv.URL)
	c.log = log.New(logs, "", 0)
	c.helloTimeout = 50 * time.Millisecond
	err := runWithin(t, c, 5*time.Second)
	var fe *FatalCloseError
	if !errors.As(err, &fe) || fe.Code != 4012 || conns.Load() != 2 {
		t.Fatalf("Run = %v after %d connections", err, conns.Load())
	}
	if !strings.Contains(logs.String(), "no hello within") {
		t.Errorf("logs = %q", logs.String())
	}
}

// A heartbeat that can't be written ends the session through fail; the
// socket is then closed, which unblocks the reader.
func TestHeartbeatWriteFailureEndsSession(t *testing.T) {
	var acked atomic.Bool
	acked.Store(true)
	writeErr := errors.New("broken pipe")
	failed := make(chan error, 1)
	done := make(chan struct{})
	go func() {
		heartbeat(context.Background(), time.Millisecond, &acked,
			func(string, any) error { return writeErr },
			func(err error) { failed <- err })
		close(done)
	}()
	select {
	case err := <-failed:
		if !errors.Is(err, writeErr) {
			t.Errorf("fail(%v), want the write error", err)
		}
	case <-time.After(time.Second):
		t.Fatal("fail not called")
	}
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("heartbeat kept running")
	}
}

// The ctx given to OnReady ends with the connection, so work for one
// connection (command registration) never overlaps the next.
func TestReadyContextEndsWithConnection(t *testing.T) {
	g := &fakeGateway{t: t}
	g.session = func(n int, ws *websocket.Conn) {
		if n > 1 {
			closeWith(ws, 4012, "bot deleted")
			return
		}
		ready(ws)
		closeWith(ws, 4005, "another connection took over")
	}
	srv := httptest.NewServer(g)
	defer srv.Close()

	c := newTestClient(t, srv.URL)
	ended := make(chan error, 1)
	c.OnReady(func(ctx context.Context, _ *Ready) {
		<-ctx.Done()
		ended <- ctx.Err()
	})
	_ = runWithin(t, c, 5*time.Second)
	select {
	case err := <-ended:
		if !errors.Is(err, context.Canceled) {
			t.Errorf("ready ctx ended with %v", err)
		}
	case <-time.After(time.Second):
		t.Fatal("the ready ctx outlived its connection")
	}
}

func runWithin(t *testing.T, c *Client, d time.Duration) error {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), d)
	defer cancel()
	err := c.Run(ctx)
	if errors.Is(err, context.DeadlineExceeded) {
		t.Fatal("Run didn't end")
	}
	return err
}

// ---- RegisterCommands ----------------------------------------------------------

func fastRetries(c *Client) *Client {
	c.retryBase, c.retryMax = time.Millisecond, 4*time.Millisecond
	return c
}

func TestRegisterCommandsRetriesTemporaryFailures(t *testing.T) {
	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPut || r.URL.Path != "/api/bot/v1/commands" {
			t.Errorf("%s %s", r.Method, r.URL.Path)
		}
		switch calls.Add(1) {
		case 1:
			w.WriteHeader(http.StatusServiceUnavailable)
		case 2: // the connection drops without an answer
			conn, _, err := w.(http.Hijacker).Hijack()
			if err == nil {
				_ = conn.Close()
			}
		case 3:
			w.WriteHeader(http.StatusBadGateway)
			_, _ = io.WriteString(w, "<html>bad gateway</html>")
		default:
			_, _ = io.WriteString(w, `[]`)
		}
	}))
	defer srv.Close()

	c := fastRetries(newTestClient(t, srv.URL))
	if err := c.RegisterCommands(context.Background(), []Command{{Name: "hltb", Description: "d"}}); err != nil {
		t.Fatalf("RegisterCommands = %v", err)
	}
	if calls.Load() != 4 {
		t.Errorf("calls = %d, want 4", calls.Load())
	}
}

func TestRegisterCommandsStopsOnRejection(t *testing.T) {
	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		calls.Add(1)
		w.WriteHeader(http.StatusBadRequest)
		_, _ = io.WriteString(w, `{"code":"invalid","message":"invalid commands","errors":{"0.name":"1–32 characters: a-z, 0-9, _ and -"}}`)
	}))
	defer srv.Close()

	err := fastRetries(newTestClient(t, srv.URL)).RegisterCommands(context.Background(), []Command{{Name: "Bad Name"}})
	var re *CommandsRejectedError
	if !errors.As(err, &re) || re.Code != "invalid" || re.Errors["0.name"] == "" {
		t.Fatalf("RegisterCommands = %v", err)
	}
	var ae *APIError
	if !errors.As(err, &ae) || ae.Status != 400 {
		t.Errorf("not an *APIError underneath: %v", err)
	}
	if calls.Load() != 1 {
		t.Errorf("a rejection was retried: %d calls", calls.Load())
	}
}

func TestRegisterCommandsStopsWithContext(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusServiceUnavailable)
	}))
	defer srv.Close()

	c := newTestClient(t, srv.URL)
	c.retryBase, c.retryMax = 10*time.Millisecond, 10*time.Millisecond
	ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
	defer cancel()
	if err := c.RegisterCommands(ctx, nil); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("RegisterCommands = %v, want the ctx error", err)
	}
}

func TestIsTemporary(t *testing.T) {
	for _, c := range []struct {
		err  error
		want bool
	}{
		{nil, false},
		{context.Canceled, false},
		{context.DeadlineExceeded, true},
		{io.ErrUnexpectedEOF, true},
		{&APIError{Status: 503}, true},
		{&APIError{Status: 429}, true},
		{&APIError{Status: 400, Code: "invalid"}, false},
		{&APIError{Status: 403, Code: "not_approved"}, false},
		{&APIError{Status: 409, Code: "command_name_taken"}, false},
		{errors.New("json: cannot unmarshal"), false},
	} {
		if got := IsTemporary(c.err); got != c.want {
			t.Errorf("IsTemporary(%v) = %v, want %v", c.err, got, c.want)
		}
	}
}
