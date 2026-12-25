package websocket

import (
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/kuleshov-aleksei/orbital/internal/config"
	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/permissions"
	"github.com/kuleshov-aleksei/orbital/internal/repository"
	"github.com/kuleshov-aleksei/orbital/internal/service"
	"github.com/kuleshov-aleksei/orbital/internal/storage"
)

// fakeLiveKit answers the room API and records who was removed.
type fakeLiveKit struct {
	mu      sync.Mutex
	removed []string
}

func (l *fakeLiveKit) take() string {
	l.mu.Lock()
	defer l.mu.Unlock()
	out := strings.Join(l.removed, ",")
	l.removed = nil
	return out
}

func (l *fakeLiveKit) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if strings.HasSuffix(r.URL.Path, "/RemoveParticipant") {
		body, _ := io.ReadAll(r.Body)
		// RoomParticipantIdentity{room, identity}: two short protobuf
		// strings, each a tag byte, a length byte and the text.
		identity := body[2+int(body[1]):][2:]
		l.mu.Lock()
		l.removed = append(l.removed, string(identity))
		l.mu.Unlock()
	}
	w.Header().Set("Content-Type", "application/protobuf") // an empty message
}

type callFixture struct {
	*botFixture
	livekit  *fakeLiveKit
	sessions *storage.DB
}

// newCallFixture is the bot fixture with in-call chat, call records and a
// LiveKit that records removals.
func newCallFixture(t *testing.T) *callFixture {
	t.Helper()
	f := &callFixture{botFixture: newBotFixture(t), livekit: &fakeLiveKit{}}
	srv := httptest.NewServer(f.livekit)
	t.Cleanup(srv.Close)
	lk, err := service.NewLiveKitService(&config.LiveKitConfig{URL: srv.URL, APIKey: "test_key", APISecret: testLiveKitSecret})
	if err != nil {
		t.Fatal(err)
	}
	db, err := storage.NewDB(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	if err := db.RunMigrations(); err != nil {
		t.Fatal(err)
	}
	f.sessions = db
	f.hub.livekitService = lk
	f.hub.chatService = service.NewChatService()
	f.hub.sessionRepo = repository.NewSessionRepository(db)
	return f
}

// join puts a member in the call the way a joined client is, with a call
// record that was last seen 20 seconds ago.
func (f *callFixture) join(t *testing.T, userID string, sockets ...*Client) {
	t.Helper()
	if _, _, err := f.hub.roomService.JoinRoom(f.voice.ID, userID, userID); err != nil {
		t.Fatal(err)
	}
	if u, ok := f.hub.roomService.GetUserByID(userID); ok {
		u.IsBot = userID == testBotID
	}
	for _, c := range sockets {
		f.hub.subscribeClientToRoom(c, f.voice.ID)
	}
	f.hub.swapAppliedGrant(f.voice.ID+"|"+userID, permissions.Connect)
	seen := time.Now().Add(-20 * time.Second)
	if err := f.hub.sessionRepo.Create(&models.UserSession{UserID: userID, RoomID: f.voice.ID, FirstSeen: seen, LastSeen: seen}); err != nil {
		t.Fatal(err)
	}
}

func (f *callFixture) chat(t *testing.T) {
	t.Helper()
	if _, err := f.hub.chatService.AddMessage(f.voice.ID, "alice", "hello"); err != nil {
		t.Fatal(err)
	}
}

func (f *callFixture) sinceLastSeen(t *testing.T, userID string) time.Duration {
	t.Helper()
	s, err := f.hub.sessionRepo.FindRecentByUserRoom(userID, f.voice.ID, time.Now().Add(-time.Hour))
	if err != nil || s == nil {
		t.Fatalf("call record of %s: %v, %v", userID, s, err)
	}
	return time.Since(s.LastSeen)
}

// Every way out has every effect; the differences are the columns.
func TestLeaveCallEffects(t *testing.T) {
	for _, tc := range []struct {
		reason       LeaveReason
		userID       string
		leavesAudio  bool
		toldDirectly bool
	}{
		{LeaveReasonLeft, "bob", true, false},
		{LeaveReasonTimeout, "bob", false, false}, // audio may outlive the socket
		{LeaveReasonKicked, "bob", true, true},
		{LeaveReasonPermissionRevoked, "bob", true, true},
		{LeaveReasonAccountDeleted, "bob", true, true},
		{LeaveReasonRoomDeleted, "bob", false, true}, // the LiveKit room goes as a whole
		{LeaveReasonLeft, testBotID, true, false},
		{LeaveReasonTimeout, testBotID, true, false}, // nothing would reconnect it
		{LeaveReasonKicked, testBotID, true, true},
	} {
		t.Run(string(tc.reason)+"/"+tc.userID, func(t *testing.T) {
			f := newCallFixture(t)
			// The leaver can't see the room, so only a direct message reaches them.
			f.overwrite(f.voice.ID, models.OverwriteSubjectUser, "bob", 0, permissions.ViewRoom)
			leaver := f.bob
			if tc.userID != "bob" {
				leaver = f.connect(tc.userID)
				f.overwrite(f.voice.ID, models.OverwriteSubjectUser, tc.userID, 0, permissions.ViewRoom)
			}
			f.join(t, "alice", f.alice)
			f.join(t, tc.userID, leaver)
			f.chat(t)
			f.hub.presence = map[string]presenceState{tc.userID: {Away: true}} // stale
			drain(f.alice)
			drain(leaver)

			if !f.hub.LeaveCall(f.voice.ID, tc.userID, tc.reason) {
				t.Fatal("LeaveCall = false for a member")
			}

			if f.hub.roomService.IsUserInRoom(f.voice.ID, tc.userID) {
				t.Error("still a member")
			}
			want := ""
			if tc.leavesAudio {
				want = tc.userID
			}
			if got := f.livekit.take(); got != want {
				t.Errorf("removed from LiveKit: %q, want %q", got, want)
			}
			if d := f.sinceLastSeen(t, tc.userID); d > 10*time.Second {
				t.Errorf("the call record ends %v ago", d)
			}
			if f.hub.roomClients[f.voice.ID][leaver] || !f.hub.roomClients[f.voice.ID][f.alice] {
				t.Error("want only the leaver unsubscribed")
			}
			if _, ok := f.hub.appliedGrants[f.voice.ID+"|"+tc.userID]; ok {
				t.Error("the applied grant is still remembered")
			}
			if f.hub.presence[tc.userID].Away {
				t.Error("presence was not refreshed")
			}
			if len(f.hub.chatService.GetMessages(f.voice.ID)) != 1 {
				t.Error("chat must stay while someone is in the call")
			}
			seen := drainAll(t, f.alice)
			if !hasMessage(seen, "room_users") {
				t.Error("the others got no room_users")
			}
			var reason any
			for _, m := range seen {
				if m.Type == "room_user_left" {
					reason = m.Data.(map[string]any)["reason"]
				}
			}
			if reason != string(tc.reason) {
				t.Errorf("room_user_left reason = %v", reason)
			}
			if got := hasMessage(drainAll(t, leaver), "room_user_left"); got != tc.toldDirectly {
				t.Errorf("told directly = %v, want %v", got, tc.toldDirectly)
			}
		})
	}
}

// The last member out ends the call, whoever it is and however they leave.
func TestLastMemberOutClearsChat(t *testing.T) {
	for _, reason := range []LeaveReason{LeaveReasonLeft, LeaveReasonTimeout, LeaveReasonKicked, LeaveReasonPermissionRevoked} {
		f := newCallFixture(t)
		f.join(t, "alice", f.alice)
		f.join(t, testBotID)
		f.chat(t)

		f.hub.LeaveCall(f.voice.ID, "alice", LeaveReasonLeft)
		if len(f.hub.chatService.GetMessages(f.voice.ID)) != 1 {
			t.Fatalf("%s: chat cleared while the bot is still in the call", reason)
		}
		f.hub.LeaveCall(f.voice.ID, testBotID, reason)
		if n := len(f.hub.chatService.GetMessages(f.voice.ID)); n != 0 {
			t.Errorf("%s: %d messages left for the next call", reason, n)
		}
	}
}

// The frontend leaves over REST and then over the socket.
func TestSecondLeaveDoesNothing(t *testing.T) {
	f := newCallFixture(t)
	f.join(t, "alice", f.alice)
	f.join(t, "bob", f.bob)
	f.bob.roomID = f.voice.ID
	f.hub.LeaveCall(f.voice.ID, "bob", LeaveReasonLeft)
	f.livekit.take()
	drain(f.alice)

	f.hub.subscribeClientToRoom(f.bob, f.voice.ID)
	f.bob.handleLeaveRoom(nil)
	if msgs := drainAll(t, f.alice); len(msgs) != 0 || f.livekit.take() != "" {
		t.Fatalf("the second leave had effects: %+v", msgs)
	}
	if f.hub.roomClients[f.voice.ID][f.bob] {
		t.Fatal("the leaving socket must be unsubscribed anyway")
	}
}

// Older clients may leave over the socket only.
func TestSocketLeaveIsComplete(t *testing.T) {
	f := newCallFixture(t)
	f.join(t, "alice", f.alice)
	f.join(t, "bob", f.bob)
	f.bob.roomID = f.voice.ID
	drain(f.alice)
	f.bob.handleLeaveRoom(nil)
	if f.livekit.take() != "bob" || !hasMessage(drainAll(t, f.alice), "room_user_left") {
		t.Fatal("a socket leave must end the call for the user completely")
	}
}

// A client that was taken out of the call may keep its room socket open for a
// while. Neither its pings nor the socket closing may stretch the ended call.
func TestCallRecordEndsWithMembership(t *testing.T) {
	record := func(t *testing.T, member bool, use func(*Client)) time.Duration {
		t.Helper()
		f := newCallFixture(t)
		f.join(t, "alice", f.alice) // last seen 20 seconds ago
		f.alice.roomID = f.voice.ID
		if !member {
			f.hub.roomService.LeaveRoom(f.voice.ID, "alice")
		}
		use(f.alice)
		return f.sinceLastSeen(t, "alice")
	}
	uses := map[string]func(*Client){
		"ping":   func(c *Client) { c.handlePing(map[string]any{"user_id": "alice"}) },
		"closed": func(c *Client) { c.hub.touchCallRecord(c.userID, c.roomID) },
	}
	for name, use := range uses {
		if d := record(t, false, use); d < 15*time.Second {
			t.Errorf("%s: extended the call of a former member (last seen %v ago)", name, d)
		}
		if d := record(t, true, use); d > 10*time.Second {
			t.Errorf("%s: the call of a member was not kept current (last seen %v ago)", name, d)
		}
	}
}

func TestEndCall(t *testing.T) {
	f := newCallFixture(t)
	f.join(t, "alice", f.alice)
	f.join(t, "bob", f.bob)
	f.chat(t)
	f.hub.EndCall(f.voice.ID)
	if n := len(f.hub.roomService.GetRoomMemberIDs(f.voice.ID)); n != 0 {
		t.Errorf("%d members left", n)
	}
	if len(f.hub.chatService.GetMessages(f.voice.ID)) != 0 {
		t.Error("chat left")
	}
	for _, id := range []string{"alice", "bob"} {
		if d := f.sinceLastSeen(t, id); d > 10*time.Second {
			t.Errorf("the call record of %s ends %v ago", id, d)
		}
	}
}

func TestPingTimeoutLeavesCall(t *testing.T) {
	f := newCallFixture(t)
	f.hub.cfg.WebSocket.PingTimeout = time.Nanosecond
	f.join(t, "alice")
	f.join(t, testBotID)
	time.Sleep(time.Millisecond)
	f.hub.checkPingTimeouts()
	if n := len(f.hub.roomService.GetRoomMemberIDs(f.voice.ID)); n != 0 {
		t.Fatalf("%d members left", n)
	}
	if got := f.livekit.take(); got != testBotID {
		t.Fatalf("removed from LiveKit: %q, want only the bot", got)
	}
}
