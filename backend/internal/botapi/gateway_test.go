package botapi

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/gorilla/websocket"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/service"
)

const (
	testBotID = "rORQp22BVaxvX-tulyD9-Q=="
	testToken = testBotID + ".c2VjcmV0LXNlY3JldC1zZWNyZXQtc2VjcmV0LXNlYw"
)

type fakeBots struct {
	mu       sync.Mutex
	bot      *models.Bot
	commands []models.BotCommand
	// The bot account's custom status (fakeProfile writes it).
	status, statusEmoji string
	// onCommands runs when the gateway loads commands for READY.
	onCommands func()
}

func (f *fakeBots) Commands(string) ([]models.BotCommand, error) {
	f.mu.Lock()
	hook := f.onCommands
	cmds := append([]models.BotCommand{}, f.commands...)
	f.mu.Unlock()
	if hook != nil {
		hook()
	}
	return cmds, nil
}

// SetCommands validates like the service; "taken" is another bot's name.
func (f *fakeBots) SetCommands(_ string, cmds []models.BotCommand) ([]models.BotCommand, error) {
	cmds, err := service.NormalizeBotCommands(cmds)
	if err != nil {
		return nil, err
	}
	for _, c := range cmds {
		if c.Name == "taken" {
			return nil, &service.ErrCommandNameTaken{Name: c.Name}
		}
	}
	f.mu.Lock()
	f.commands = cmds
	f.mu.Unlock()
	return f.Commands(testBotID)
}

// Command implements websocket.BotCommandLookup.
func (f *fakeBots) Command(botID, name string) (*models.BotCommand, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, c := range f.commands {
		if c.Name == name && botID == testBotID {
			c.BotID = botID
			return &c, nil
		}
	}
	return nil, nil
}

func (f *fakeBots) Authenticate(token string) (*models.Bot, *models.User, error) {
	if token != testToken {
		return nil, nil, service.ErrBotAuth
	}
	return f.Lookup(testBotID)
}

func (f *fakeBots) Lookup(string) (*models.Bot, *models.User, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	b := *f.bot
	b.ApprovedIntents = append([]string{}, f.bot.ApprovedIntents...)
	return &b, &models.User{ID: testBotID, Nickname: "Helper Bot", IsBot: true, CustomStatus: f.status, CustomStatusEmoji: f.statusEmoji}, nil
}

func (f *fakeBots) TouchOnline(string) {}

func (f *fakeBots) set(fn func(b *models.Bot)) {
	f.mu.Lock()
	fn(f.bot)
	f.mu.Unlock()
}

type fakePresence struct {
	mu     sync.Mutex
	events []string
}

func (p *fakePresence) BotConnected(u *models.User) { p.add("online") }
func (p *fakePresence) BotHeartbeat(string)         {}
func (p *fakePresence) BotDisconnected(*models.User) {
	p.add("offline")
}
func (p *fakePresence) add(e string) {
	p.mu.Lock()
	p.events = append(p.events, e)
	p.mu.Unlock()
}
func (p *fakePresence) list() string {
	p.mu.Lock()
	defer p.mu.Unlock()
	return strings.Join(p.events, ",")
}

type gwFixture struct {
	gw       *Gateway
	bots     *fakeBots
	presence *fakePresence
	url      string
	clock    time.Time
	clockMu  sync.Mutex
}

func newGW(t *testing.T, status string, intents ...string) *gwFixture {
	t.Helper()
	f := &gwFixture{
		bots:     &fakeBots{bot: &models.Bot{UserID: testBotID, Status: status, ApprovedIntents: intents}},
		presence: &fakePresence{},
		clock:    time.Now(),
	}
	f.gw = NewGateway(f.bots, nil, nil, f.presence)
	f.gw.SetTimings(time.Second, time.Second)
	f.gw.now = func() time.Time {
		f.clockMu.Lock()
		defer f.clockMu.Unlock()
		return f.clock
	}
	srv := httptest.NewServer(f.gw)
	t.Cleanup(srv.Close)
	f.url = "ws" + strings.TrimPrefix(srv.URL, "http") + "/api/bot/v1/gateway"
	return f
}

// advance moves the gateway clock past the identify cooldown.
func (f *gwFixture) advance() {
	f.clockMu.Lock()
	f.clock = f.clock.Add(identifyCooldown + time.Second)
	f.clockMu.Unlock()
}

func dial(t *testing.T, url string, header http.Header) *websocket.Conn {
	t.Helper()
	ws, _, err := websocket.DefaultDialer.Dial(url, header)
	if err != nil {
		t.Fatalf("dial: %v", err)
	}
	t.Cleanup(func() { _ = ws.Close() })
	return ws
}

type gotFrame struct {
	Op string          `json:"op"`
	T  string          `json:"t"`
	S  int64           `json:"s"`
	D  json.RawMessage `json:"d"`
}

func read(t *testing.T, ws *websocket.Conn) gotFrame {
	t.Helper()
	_ = ws.SetReadDeadline(time.Now().Add(3 * time.Second))
	_, data, err := ws.ReadMessage()
	if err != nil {
		t.Fatalf("read: %v", err)
	}
	var f gotFrame
	if err := json.Unmarshal(data, &f); err != nil {
		t.Fatal(err)
	}
	return f
}

// closeCode reads until the connection closes and returns its close code.
func closeCode(t *testing.T, ws *websocket.Conn) int {
	t.Helper()
	_ = ws.SetReadDeadline(time.Now().Add(5 * time.Second))
	for {
		if _, _, err := ws.ReadMessage(); err != nil {
			var ce *websocket.CloseError
			if errors.As(err, &ce) {
				return ce.Code
			}
			t.Fatalf("closed without a close frame: %v", err)
		}
	}
}

// closeFrame reads until the close frame and returns its code and reason.
func closeFrame(t *testing.T, ws *websocket.Conn) (int, string) {
	t.Helper()
	_ = ws.SetReadDeadline(time.Now().Add(5 * time.Second))
	for {
		if _, _, err := ws.ReadMessage(); err != nil {
			var ce *websocket.CloseError
			if errors.As(err, &ce) {
				return ce.Code, ce.Text
			}
			t.Fatalf("closed without a close frame: %v", err)
		}
	}
}

func send(t *testing.T, ws *websocket.Conn, op string, d any) {
	t.Helper()
	if err := ws.WriteJSON(map[string]any{"op": op, "d": d}); err != nil {
		t.Fatal(err)
	}
}

func authHeader() http.Header {
	return http.Header{"Authorization": {"Bot " + testToken}}
}

// connect dials, checks hello, identifies and returns the ready payload.
func (f *gwFixture) connect(t *testing.T, intents ...string) (*websocket.Conn, Ready) {
	t.Helper()
	ws := dial(t, f.url, authHeader())
	hello := read(t, ws)
	if hello.Op != OpHello {
		t.Fatalf("first frame %q", hello.Op)
	}
	if intents == nil {
		intents = []string{}
	}
	send(t, ws, OpIdentify, Identify{Intents: intents})
	fr := read(t, ws)
	if fr.Op != OpReady {
		t.Fatalf("want ready, got %q", fr.Op)
	}
	var ready Ready
	if err := json.Unmarshal(fr.D, &ready); err != nil {
		t.Fatal(err)
	}
	return ws, ready
}

func TestGatewayHelloIdentifyReadyHeartbeat(t *testing.T) {
	f := newGW(t, models.BotStatusApproved, models.BotIntentPings, models.BotIntentVoiceStates)
	ws := dial(t, f.url, authHeader())
	hello := read(t, ws)
	var h Hello
	_ = json.Unmarshal(hello.D, &h)
	if hello.Op != OpHello || h.APIVersion != APIVersion || h.HeartbeatIntervalMS != 1000 {
		t.Fatalf("hello: %+v %+v", hello, h)
	}
	send(t, ws, OpIdentify, Identify{Intents: []string{models.BotIntentVoiceStates, models.BotIntentPings, models.BotIntentPings}})
	fr := read(t, ws)
	var ready Ready
	_ = json.Unmarshal(fr.D, &ready)
	if fr.Op != OpReady || ready.SessionID == "" || ready.BotUser.ID != testBotID {
		t.Fatalf("ready: %+v", ready)
	}
	if strings.Join(ready.GrantedIntents, ",") != "pings,voice_states" {
		t.Fatalf("granted %v", ready.GrantedIntents)
	}
	if ready.Server.Rooms == nil || ready.Commands == nil || ready.Warnings == nil {
		t.Fatal("ready lists must be [] not null")
	}
	send(t, ws, OpHeartbeat, nil)
	if ack := read(t, ws); ack.Op != OpHeartbeatAck {
		t.Fatalf("want heartbeat_ack, got %q", ack.Op)
	}
	// Unknown ops are ignored (newer libraries).
	send(t, ws, "something_new", nil)
	send(t, ws, OpHeartbeat, nil)
	if ack := read(t, ws); ack.Op != OpHeartbeatAck {
		t.Fatalf("unknown op broke the connection: %q", ack.Op)
	}
	if !f.gw.Connected(testBotID) || f.presence.list() != "online" {
		t.Fatalf("presence %q", f.presence.list())
	}
	_ = ws.Close()
	waitFor(t, func() bool { return f.presence.list() == "online,offline" })
}

func TestGatewayTokenInIdentify(t *testing.T) {
	f := newGW(t, models.BotStatusApproved)
	ws := dial(t, f.url, nil)
	read(t, ws)
	send(t, ws, OpIdentify, Identify{Token: testToken, Intents: []string{}})
	if fr := read(t, ws); fr.Op != OpReady {
		t.Fatalf("want ready, got %q", fr.Op)
	}
}

func TestGatewayRefusals(t *testing.T) {
	cases := []struct {
		name    string
		status  string
		header  http.Header
		intents []string
		query   string
		want    int
	}{
		{"bad token", models.BotStatusApproved, http.Header{"Authorization": {"Bot " + testBotID + ".wrong"}}, nil, "", CloseAuthFailed},
		{"no token", models.BotStatusApproved, nil, nil, "", CloseAuthFailed},
		{"pending", models.BotStatusPending, authHeader(), nil, "", CloseNotApproved},
		{"rejected", models.BotStatusRejected, authHeader(), nil, "", CloseNotApproved},
		{"suspended", models.BotStatusSuspended, authHeader(), nil, "", CloseSuspended},
		{"unapproved intent", models.BotStatusApproved, authHeader(), []string{models.BotIntentMembers}, "", CloseInvalidIntents},
		{"unknown intent", models.BotStatusApproved, authHeader(), []string{"all_messages"}, "", CloseInvalidIntents},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			f := newGW(t, c.status, models.BotIntentPings)
			ws := dial(t, f.url+c.query, c.header)
			read(t, ws)
			intents := c.intents
			if intents == nil {
				intents = []string{}
			}
			send(t, ws, OpIdentify, Identify{Intents: intents})
			if got := closeCode(t, ws); got != c.want {
				t.Fatalf("close code %d, want %d", got, c.want)
			}
			if f.gw.Connected(testBotID) || f.presence.list() != "" {
				t.Fatal("a refused bot counts as connected")
			}
		})
	}
}

// The 4004 reason names the intents at fault, so the operator knows what to
// ask for or wait on.
func TestIntentRefusal(t *testing.T) {
	cases := []struct {
		requested, approved, pending []string
		want                         string
	}{
		{[]string{"interactions", "voice_states"}, []string{"interactions"}, nil, "intent not approved: voice_states"},
		{[]string{"interactions", "voice_states"}, []string{"interactions"}, []string{"voice_states"}, "intent awaiting review: voice_states"},
		{[]string{"members", "rooms", "voice_states"}, nil, []string{"rooms"}, "intent not approved: members,voice_states; awaiting review: rooms"},
		{[]string{"pings", "all_messages", "x"}, []string{"pings"}, nil, "intent 2 unknown"},
		{[]string{"members", strings.Repeat("y", 500)}, nil, nil, "intent not approved: members; 1 unknown"},
	}
	for _, c := range cases {
		if got := intentRefusal(c.requested, c.approved, c.pending); got != c.want {
			t.Errorf("intentRefusal(%v, %v, %v) = %q, want %q", c.requested, c.approved, c.pending, got, c.want)
		}
	}
	all := append(append([]string{}, models.BotIntents...), models.BotIntents...)
	if got := intentRefusal(all, nil, nil); len(got) > 123 {
		t.Errorf("reason of %d bytes, a close frame holds 123", len(got))
	}
}

func TestGatewayIntentRefusalReason(t *testing.T) {
	f := newGW(t, models.BotStatusApproved, models.BotIntentInteractions)
	ws := dial(t, f.url, authHeader())
	read(t, ws)
	send(t, ws, OpIdentify, Identify{Intents: []string{models.BotIntentInteractions, models.BotIntentVoiceStates}})
	code, reason := closeFrame(t, ws)
	if code != CloseInvalidIntents || reason != "intent not approved: voice_states" {
		t.Fatalf("closed with %d %q", code, reason)
	}
}

func TestGatewayUnsupportedVersion(t *testing.T) {
	f := newGW(t, models.BotStatusApproved)
	ws := dial(t, f.url+"?v=2", authHeader())
	if got := closeCode(t, ws); got != CloseUnsupportedVersion {
		t.Fatalf("close code %d", got)
	}
}

func TestGatewayIdentifyTimeout(t *testing.T) {
	f := newGW(t, models.BotStatusApproved)
	f.gw.SetTimings(time.Second, 100*time.Millisecond)
	ws := dial(t, f.url, authHeader())
	read(t, ws)
	if got := closeCode(t, ws); got != CloseIdentifyTimeout {
		t.Fatalf("close code %d", got)
	}
}

func TestGatewayHeartbeatTimeout(t *testing.T) {
	f := newGW(t, models.BotStatusApproved)
	f.gw.SetTimings(100*time.Millisecond, time.Second)
	ws, _ := f.connect(t)
	if got := closeCode(t, ws); got != CloseHeartbeatTimeout {
		t.Fatalf("close code %d", got)
	}
	waitFor(t, func() bool { return !f.gw.Connected(testBotID) })
}

func TestGatewayNewConnectionTakesOver(t *testing.T) {
	f := newGW(t, models.BotStatusApproved)
	first, _ := f.connect(t)

	// A second identify within the cooldown is refused.
	ws := dial(t, f.url, authHeader())
	read(t, ws)
	send(t, ws, OpIdentify, Identify{Intents: []string{}})
	if got := closeCode(t, ws); got != CloseRateLimited {
		t.Fatalf("close code %d", got)
	}

	f.advance()
	second, _ := f.connect(t)
	if got := closeCode(t, first); got != CloseAlreadyConnected {
		t.Fatalf("old connection close code %d", got)
	}
	// The old connection going away must not mark the bot offline.
	send(t, second, OpHeartbeat, nil)
	if ack := read(t, second); ack.Op != OpHeartbeatAck {
		t.Fatal("new connection broken")
	}
	if !f.gw.Connected(testBotID) || strings.Contains(f.presence.list(), "offline") {
		t.Fatalf("presence %q", f.presence.list())
	}
}

func TestGatewayKick(t *testing.T) {
	f := newGW(t, models.BotStatusApproved)
	ws, _ := f.connect(t)
	f.gw.Kick(testBotID, CloseTokenRegenerated, "token regenerated")
	if got := closeCode(t, ws); got != CloseTokenRegenerated {
		t.Fatalf("close code %d", got)
	}
	waitFor(t, func() bool { return f.presence.list() == "online,offline" })
}

func TestGatewayPermissionsUpdateOnlyWhenChanged(t *testing.T) {
	f := newGW(t, models.BotStatusApproved, models.BotIntentPings)
	ws, _ := f.connect(t, models.BotIntentPings)

	f.gw.PermissionsChanged() // nothing changed: nothing sent
	f.bots.set(func(b *models.Bot) { b.ApprovedIntents = []string{models.BotIntentPings, models.BotIntentRooms} })
	f.gw.AccessChanged(testBotID)

	fr := read(t, ws)
	if fr.Op != OpDispatch || fr.T != EventBotPermissionsUpdate || fr.S != 1 {
		t.Fatalf("dispatch: %+v", fr)
	}
	var upd PermissionsUpdate
	_ = json.Unmarshal(fr.D, &upd)
	if strings.Join(upd.Intents, ",") != "pings,rooms" {
		t.Fatalf("intents %v", upd.Intents)
	}
}

func waitFor(t *testing.T, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		if cond() {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("condition not met in time")
}

// An event that arrives while READY is being built goes out after READY,
// numbered from 1.
func TestGatewayDispatchWaitsForReady(t *testing.T) {
	f := newGW(t, models.BotStatusApproved)
	f.bots.mu.Lock()
	f.bots.onCommands = func() {
		if c := f.gw.get(testBotID); c != nil {
			c.dispatch("test_event", map[string]string{"x": "1"})
		}
	}
	f.bots.mu.Unlock()
	ws, _ := f.connect(t) // fails unless the first frame after hello is READY
	fr := read(t, ws)
	if fr.Op != OpDispatch || fr.T != "test_event" || fr.S != 1 {
		t.Fatalf("held-back dispatch: %+v", fr)
	}
}
