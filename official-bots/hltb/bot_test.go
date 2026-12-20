package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	orbitalbot "github.com/kuleshov-aleksei/orbital/official-bots/orbitalbot-go/v3"
)

const testToken = "qkUrdzLDoqslx8EEy2cM7Q.N2Y5ZmQ0YjctMGIwNS00ZDM3LWEyZjYtYzE5YjdhOWQ"

type call struct {
	Method, Path string
	Body         map[string]any
}

// fakeServer records REST calls; status picks the answer per path suffix.
type fakeServer struct {
	mu     sync.Mutex
	calls  []call
	status func(path string) int
}

func (f *fakeServer) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	var body map[string]any
	if b, _ := io.ReadAll(r.Body); len(b) > 0 {
		if err := json.Unmarshal(b, &body); err != nil {
			body = map[string]any{"_array": string(b)}
		}
	}
	f.mu.Lock()
	f.calls = append(f.calls, call{r.Method, r.URL.Path, body})
	f.mu.Unlock()
	st := http.StatusOK
	if f.status != nil {
		st = f.status(r.URL.Path)
	}
	w.WriteHeader(st)
	switch {
	case st >= 400:
		_, _ = io.WriteString(w, `{"code":"forbidden","message":"no"}`)
	case strings.HasSuffix(r.URL.Path, "/followups"):
		_, _ = io.WriteString(w, `{"id":"m1","room_id":"20261110145113MiTbtB","content":"x","author":{"id":"qkUrdzLDoqslx8EEy2cM7Q==","name":"HLTB","is_bot":true}}`)
	}
}

func (f *fakeServer) recorded() []call {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]call{}, f.calls...)
}

type fakeSearcher struct {
	games []Game
	err   error
	calls int
	mu    sync.Mutex
}

func (s *fakeSearcher) Search(context.Context, string) ([]Game, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.calls++
	return s.games, s.err
}

func newTestBot(t *testing.T, srv *fakeServer, s Searcher) *Bot {
	t.Helper()
	hs := httptest.NewServer(srv)
	t.Cleanup(hs.Close)
	c, err := orbitalbot.New(orbitalbot.Options{BaseURL: hs.URL, Token: testToken, Logger: log.New(io.Discard, "", 0)})
	if err != nil {
		t.Fatal(err)
	}
	return &Bot{api: c, search: s, log: log.New(io.Discard, "", 0)}
}

func command(name, query string) *orbitalbot.Interaction {
	v, _ := json.Marshal(query)
	return &orbitalbot.Interaction{
		ID: "i0Yt3kP9", Token: "tok-RpQ2", Type: orbitalbot.InteractionCommand, RoomID: "20261110145113MiTbtB",
		User:    orbitalbot.User{ID: "Zm9vYmFyYmF6cXV4MTIzNA==", Name: "Alice"},
		Command: name, Options: []orbitalbot.InteractionOption{{Name: "query", Type: "string", Value: v}},
	}
}

func TestRegistersCommandsOnReady(t *testing.T) {
	srv := &fakeServer{}
	newTestBot(t, srv, &fakeSearcher{}).OnReady(context.Background(), &orbitalbot.Ready{})
	calls := srv.recorded()
	if len(calls) != 1 || calls[0].Method != http.MethodPut || calls[0].Path != "/api/bot/v1/commands" {
		t.Fatalf("calls = %+v", calls)
	}
	var cmds []orbitalbot.Command
	_ = json.Unmarshal([]byte(calls[0].Body["_array"].(string)), &cmds)
	if len(cmds) != 2 || cmds[0].Name != "howlongtobeat" || cmds[1].Name != "hltb" ||
		cmds[1].Options[0].Name != "query" || cmds[1].Options[0].Type != "string" || !cmds[1].Options[0].Required {
		t.Errorf("commands = %+v", cmds)
	}
}

// A server that fails twice is retried without a gateway reconnect.
func TestRetriesCommandRegistration(t *testing.T) {
	var puts int
	srv := &fakeServer{status: func(string) int {
		puts++
		if puts <= 2 {
			return http.StatusServiceUnavailable
		}
		return http.StatusOK
	}}
	logs := &strings.Builder{}
	b := newTestBot(t, srv, &fakeSearcher{})
	b.log = log.New(logs, "", 0)
	b.OnReady(context.Background(), &orbitalbot.Ready{})
	if n := len(srv.recorded()); n != 3 {
		t.Fatalf("PUT /commands calls = %d, want 3", n)
	}
	if !strings.Contains(logs.String(), "registered 2 commands") {
		t.Errorf("logs = %q", logs.String())
	}
}

// A rejected command set is reported once, with its field errors.
func TestReportsRejectedCommands(t *testing.T) {
	hs := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusConflict)
		_, _ = io.WriteString(w, `{"code":"command_name_taken","message":"taken","errors":{"name":"hltb"}}`)
	}))
	t.Cleanup(hs.Close)
	c, err := orbitalbot.New(orbitalbot.Options{BaseURL: hs.URL, Token: testToken, Logger: log.New(io.Discard, "", 0)})
	if err != nil {
		t.Fatal(err)
	}
	logs := &strings.Builder{}
	b := &Bot{api: c, search: &fakeSearcher{}, log: log.New(logs, "", 0)}
	b.OnReady(context.Background(), &orbitalbot.Ready{})
	if got := logs.String(); !strings.Contains(got, "commands rejected") || !strings.Contains(got, "command_name_taken") ||
		!strings.Contains(got, "hltb") {
		t.Errorf("logs = %q", got)
	}
}

func TestDefersThenPostsPublicCard(t *testing.T) {
	srv := &fakeServer{}
	s := &fakeSearcher{games: []Game{eldenRing}}
	newTestBot(t, srv, s).OnInteraction(context.Background(), command("hltb", "  elden   ring "))
	calls := srv.recorded()
	if len(calls) != 2 {
		t.Fatalf("calls = %+v", calls)
	}
	if calls[0].Path != "/api/bot/v1/interactions/i0Yt3kP9/tok-RpQ2/callback" || calls[0].Body["type"] != "defer" || calls[0].Body["ephemeral"] != nil {
		t.Errorf("first call = %+v, want a public defer", calls[0])
	}
	if calls[1].Path != "/api/bot/v1/interactions/tok-RpQ2/followups" || calls[1].Body["ephemeral"] != nil ||
		!strings.Contains(calls[1].Body["content"].(string), "Elden Ring (2022)") || calls[1].Body["components"] == nil {
		t.Errorf("follow-up = %+v, want the public card", calls[1])
	}
}

func TestNoResultsAndErrorsAreEphemeral(t *testing.T) {
	for name, s := range map[string]*fakeSearcher{
		"no results": {},
		"error":      {err: errors.New("HTTP 503")},
	} {
		srv := &fakeServer{}
		newTestBot(t, srv, s).OnInteraction(context.Background(), command("howlongtobeat", "zzzznotagame"))
		calls := srv.recorded()
		if len(calls) != 2 || calls[1].Body["ephemeral"] != true {
			t.Errorf("%s: calls = %+v, want defer + ephemeral follow-up", name, calls)
		}
	}
}

func TestForbiddenCardFallsBackToEphemeral(t *testing.T) {
	srv := &fakeServer{status: func(p string) int {
		if strings.HasSuffix(p, "/followups") {
			return http.StatusForbidden
		}
		return http.StatusNoContent
	}}
	newTestBot(t, srv, &fakeSearcher{games: []Game{eldenRing}}).OnInteraction(context.Background(), command("hltb", "elden ring"))
	calls := srv.recorded()
	if len(calls) != 3 || calls[2].Body["ephemeral"] != true {
		t.Errorf("calls = %+v", calls)
	}
}

func TestIgnoresOtherInteractions(t *testing.T) {
	srv := &fakeServer{}
	b := newTestBot(t, srv, &fakeSearcher{})
	b.OnInteraction(context.Background(), command("roll", "6"))
	b.OnInteraction(context.Background(), &orbitalbot.Interaction{ID: "i1", Token: "t", Type: "component", CustomID: "x"})
	b.OnInteraction(context.Background(), &orbitalbot.Interaction{ID: "i2", Token: "t", Type: "future_type", Command: "hltb"})
	if calls := srv.recorded(); len(calls) != 0 {
		t.Errorf("calls = %+v", calls)
	}
}

func TestBlankQueryAnswersEphemerally(t *testing.T) {
	srv := &fakeServer{}
	s := &fakeSearcher{}
	newTestBot(t, srv, s).OnInteraction(context.Background(), command("hltb", "   "))
	calls := srv.recorded()
	if len(calls) != 1 || calls[0].Body["type"] != "reply" || calls[0].Body["ephemeral"] != true || s.calls != 0 {
		t.Errorf("calls = %+v, searches %d", calls, s.calls)
	}
}

func TestCache(t *testing.T) {
	next := &fakeSearcher{games: []Game{eldenRing}}
	now := time.Unix(1_800_000_000, 0)
	c := newCachedSearcher(next, 10*time.Minute, 2)
	c.now = func() time.Time { return now }
	ctx := context.Background()

	_, _ = c.Search(ctx, "Elden Ring")
	_, _ = c.Search(ctx, "  elden   RING")
	if next.calls != 1 {
		t.Errorf("searches = %d, want a cache hit", next.calls)
	}
	now = now.Add(11 * time.Minute)
	_, _ = c.Search(ctx, "elden ring")
	if next.calls != 2 {
		t.Errorf("searches = %d, want expiry", next.calls)
	}
	_, _ = c.Search(ctx, "b")
	_, _ = c.Search(ctx, "c") // evicts the oldest
	if len(c.entries) != 2 {
		t.Errorf("%d entries, cap is 2", len(c.entries))
	}

	failing := newCachedSearcher(&fakeSearcher{err: errors.New("down")}, time.Minute, 2)
	_, _ = failing.Search(ctx, "x")
	if len(failing.entries) != 0 {
		t.Error("an error was cached")
	}
}
