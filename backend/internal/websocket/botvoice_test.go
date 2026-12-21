package websocket

import (
	"errors"
	"testing"

	livekit "github.com/livekit/protocol/livekit"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/permissions"
	"github.com/kuleshov-aleksei/orbital/internal/service"
)

// newBotVoiceFixture is the bot fixture with an unreachable LiveKit
// (withUnreachableLiveKit) and live permission changes.
func newBotVoiceFixture(t *testing.T) (*botFixture, *models.User) {
	t.Helper()
	f := newBotFixture(t)
	withUnreachableLiveKit(t, f.hub)
	f.ps.Subscribe(f.hub.OnPermissionsChanged)
	bot := &models.User{ID: testBotID, Nickname: "Robo", Role: models.RoleUser, IsBot: true}
	return f, bot
}

func (f *botFixture) setBotPerms(t *testing.T, p permissions.Permission) {
	t.Helper()
	if err := f.ps.SetManagedRolePermissions(f.roleID, uint64(p)); err != nil {
		t.Fatal(err)
	}
}

func TestBotJoinVoiceNeedsItsOwnConnect(t *testing.T) {
	f, bot := newBotVoiceFixture(t)
	f.hub.BotConnected(bot)

	// @everyone has connect, but it never reaches a bot.
	if _, err := f.hub.JoinVoiceAs(bot, f.voice.ID); !errors.Is(err, service.ErrPermissionDenied) {
		t.Fatalf("join without its own connect: err = %v, want permission denied", err)
	}
	// Nor does an @everyone room overwrite.
	f.overwrite(f.voice.ID, models.OverwriteSubjectRole, models.SystemRoleEveryone, permissions.Connect, 0)
	if _, err := f.hub.JoinVoiceAs(bot, f.voice.ID); !errors.Is(err, service.ErrPermissionDenied) {
		t.Fatalf("join with an @everyone overwrite: err = %v, want permission denied", err)
	}
	if f.hub.roomService.IsUserInRoom(f.voice.ID, bot.ID) {
		t.Fatal("a refused bot must not be in the room")
	}
}

func TestBotJoinVoiceRefusals(t *testing.T) {
	f, bot := newBotVoiceFixture(t)
	f.setBotPerms(t, permissions.Connect|permissions.Speak)

	if _, err := f.hub.JoinVoiceAs(bot, f.voice.ID); !errors.Is(err, ErrBotOffline) {
		t.Fatalf("join without a gateway connection: err = %v, want ErrBotOffline", err)
	}
	f.hub.BotConnected(bot)
	if _, err := f.hub.JoinVoiceAs(bot, f.text.ID); !errors.Is(err, service.ErrRBACInvalid) {
		t.Fatalf("join a text channel: err = %v, want invalid", err)
	}
	if _, err := f.hub.JoinVoiceAs(bot, f.hidden.ID); !errors.Is(err, service.ErrRBACNotFound) {
		t.Fatalf("join a hidden room: err = %v, want not found", err)
	}
	if _, err := f.hub.JoinVoiceAs(bot, "20261110145113NoRoom"); !errors.Is(err, service.ErrRBACNotFound) {
		t.Fatalf("join an unknown room: err = %v, want not found", err)
	}
	person := &models.User{ID: "alice", Nickname: "alice"}
	if _, err := f.hub.JoinVoiceAs(person, f.voice.ID); !errors.Is(err, service.ErrRBACNotFound) {
		t.Fatalf("a person through the bot path: err = %v, want not found", err)
	}

	f.hub.livekitService = nil
	if _, err := f.hub.JoinVoiceAs(bot, f.voice.ID); !errors.Is(err, ErrVoiceUnavailable) {
		t.Fatalf("join without LiveKit: err = %v, want ErrVoiceUnavailable", err)
	}
}

func TestBotJoinVoiceGrantsAndLeaves(t *testing.T) {
	f, bot := newBotVoiceFixture(t)
	f.setBotPerms(t, permissions.Connect|permissions.Speak)
	f.hub.BotConnected(bot)
	drain(f.alice)

	s, err := f.hub.JoinVoiceAs(bot, f.voice.ID)
	if err != nil {
		t.Fatal(err)
	}
	if s.URL != testBotLiveKitURL || s.RoomID != f.voice.ID {
		t.Fatalf("session = %+v", s)
	}
	if !f.hub.roomService.IsUserInRoom(f.voice.ID, bot.ID) {
		t.Fatal("the bot must be a member of the room")
	}
	if !hasMessage(drainAll(t, f.alice), "room_user_joined") {
		t.Fatal("people who can see the room must hear about the join")
	}
	g := videoGrant(t, s.Token)
	if g.Room != f.voice.ID || g.GetCanSubscribe() || g.GetCanPublishData() {
		t.Fatalf("grant = %+v: a bot without listen_voice must not subscribe", g)
	}
	if !g.GetCanPublishSource(livekit.TrackSource_MICROPHONE) || g.GetCanPublishSource(livekit.TrackSource_SCREEN_SHARE) {
		t.Fatalf("sources = %v, want microphone only", g.GetCanPublishSources())
	}

	// Listening is the bot's own permission too.
	f.setBotPerms(t, permissions.Connect|permissions.Speak|permissions.ListenVoice)
	s, err = f.hub.JoinVoiceAs(bot, f.voice.ID)
	if err != nil {
		t.Fatal(err)
	}
	if !videoGrant(t, s.Token).GetCanSubscribe() {
		t.Fatal("listen_voice must let the bot subscribe")
	}

	if err := f.hub.LeaveVoiceAs(bot, f.voice.ID); err != nil {
		t.Fatal(err)
	}
	if f.hub.roomService.IsUserInRoom(f.voice.ID, bot.ID) {
		t.Fatal("the bot must have left")
	}
	if err := f.hub.LeaveVoiceAs(bot, f.voice.ID); err != nil {
		t.Fatalf("leaving twice: %v", err)
	}
	if err := f.hub.LeaveVoiceAs(bot, f.hidden.ID); !errors.Is(err, service.ErrRBACNotFound) {
		t.Fatalf("leave a hidden room: err = %v, want not found", err)
	}
}

func TestBotVoiceState(t *testing.T) {
	f, bot := newBotVoiceFixture(t)
	f.setBotPerms(t, permissions.Connect|permissions.Speak)
	f.hub.BotConnected(bot)
	yes := true

	if _, err := f.hub.SetVoiceStateAs(bot, f.voice.ID, BotMediaState{Muted: &yes}); !errors.Is(err, ErrNotInVoice) {
		t.Fatalf("outside the room: err = %v, want ErrNotInVoice", err)
	}
	if _, err := f.hub.JoinVoiceAs(bot, f.voice.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := f.hub.SetVoiceStateAs(bot, f.voice.ID, BotMediaState{ScreenSharing: &yes}); !errors.Is(err, service.ErrPermissionDenied) {
		t.Fatalf("screen sharing without screenshare: err = %v, want permission denied", err)
	}
	drain(f.alice)
	st, err := f.hub.SetVoiceStateAs(bot, f.voice.ID, BotMediaState{Muted: &yes})
	if err != nil {
		t.Fatal(err)
	}
	if !st.IsMuted || st.IsScreenSharing {
		t.Fatalf("state = %+v", st)
	}
	if !hasMessage(drainAll(t, f.alice), "user_media_state") {
		t.Fatal("people must see the new flags")
	}

	f.setBotPerms(t, permissions.Connect|permissions.Speak|permissions.Screenshare)
	if st, err = f.hub.SetVoiceStateAs(bot, f.voice.ID, BotMediaState{ScreenSharing: &yes}); err != nil || !st.IsScreenSharing || !st.IsMuted {
		t.Fatalf("state = %+v, err = %v", st, err)
	}
	// Losing screenshare clears the flag live.
	f.setBotPerms(t, permissions.Connect|permissions.Speak)
	if got, _ := f.hub.roomService.GetUserMediaState(f.voice.ID, bot.ID); got.IsScreenSharing {
		t.Fatal("losing screenshare must clear the flag")
	}
}

func TestBotVoiceEndsWithAccessOrGateway(t *testing.T) {
	f, bot := newBotVoiceFixture(t)
	f.setBotPerms(t, permissions.Connect|permissions.Speak)
	f.hub.BotConnected(bot)

	if _, err := f.hub.JoinVoiceAs(bot, f.voice.ID); err != nil {
		t.Fatal(err)
	}
	// Taking connect away removes the bot live.
	f.setBotPerms(t, permissions.Speak)
	if f.hub.roomService.IsUserInRoom(f.voice.ID, bot.ID) {
		t.Fatal("losing connect must remove the bot from the room")
	}

	f.setBotPerms(t, permissions.Connect|permissions.Speak)
	if _, err := f.hub.JoinVoiceAs(bot, f.voice.ID); err != nil {
		t.Fatal(err)
	}
	// Heartbeats keep the membership fresh; the gateway closing ends it.
	f.hub.BotHeartbeat(bot.ID)
	f.hub.BotDisconnected(bot)
	if f.hub.roomService.IsUserInRoom(f.voice.ID, bot.ID) {
		t.Fatal("the gateway closing must remove the bot from the room")
	}
}

func TestBotJoinVoiceMovesBetweenRooms(t *testing.T) {
	f, bot := newBotVoiceFixture(t)
	f.setBotPerms(t, permissions.Connect|permissions.Speak)
	f.hub.BotConnected(bot)
	other, err := f.hub.roomService.CreateRoom("music", "general", 10, models.RoomTypeVoice)
	if err != nil {
		t.Fatal(err)
	}

	if _, err := f.hub.JoinVoiceAs(bot, f.voice.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := f.hub.JoinVoiceAs(bot, other.ID); err != nil {
		t.Fatal(err)
	}
	if f.hub.roomService.IsUserInRoom(f.voice.ID, bot.ID) || !f.hub.roomService.IsUserInRoom(other.ID, bot.ID) {
		t.Fatal("a bot is in one voice room at a time")
	}
}

func TestBotJoinVoiceFullRoom(t *testing.T) {
	f, bot := newBotVoiceFixture(t)
	f.setBotPerms(t, permissions.Connect)
	f.hub.BotConnected(bot)
	small, err := f.hub.roomService.CreateRoom("duo", "general", 1, models.RoomTypeVoice)
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := f.hub.roomService.JoinRoom(small.ID, "alice", "alice"); err != nil {
		t.Fatal(err)
	}
	if _, err := f.hub.JoinVoiceAs(bot, small.ID); !errors.Is(err, ErrRoomFull) {
		t.Fatalf("join a full room: err = %v, want ErrRoomFull", err)
	}
}

// A move into a full room fails without taking the bot out of the room it
// is in.
func TestBotJoinVoiceFailedMoveKeepsRoom(t *testing.T) {
	f, bot := newBotVoiceFixture(t)
	f.setBotPerms(t, permissions.Connect|permissions.Speak)
	f.hub.BotConnected(bot)
	small, err := f.hub.roomService.CreateRoom("duo", "general", 1, models.RoomTypeVoice)
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := f.hub.roomService.JoinRoom(small.ID, "qkUrdzLDoqslx8EEy2cM7Q==", "alice"); err != nil {
		t.Fatal(err)
	}

	if _, err := f.hub.JoinVoiceAs(bot, f.voice.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := f.hub.JoinVoiceAs(bot, small.ID); !errors.Is(err, ErrRoomFull) {
		t.Fatalf("move into a full room: err = %v, want ErrRoomFull", err)
	}
	if !f.hub.roomService.IsUserInRoom(f.voice.ID, bot.ID) {
		t.Fatal("a failed move must keep the bot in its room")
	}
	if f.hub.roomService.IsUserInRoom(small.ID, bot.ID) {
		t.Fatal("the bot must not be in the full room")
	}
}

func hasMessage(msgs []models.WebSocketMessage, typ string) bool {
	for _, m := range msgs {
		if m.Type == typ {
			return true
		}
	}
	return false
}

func TestBotDeafenedUnlessItCanListen(t *testing.T) {
	f, bot := newBotVoiceFixture(t)
	f.setBotPerms(t, permissions.Connect|permissions.Speak)
	f.hub.BotConnected(bot)
	drain(f.alice)

	if _, err := f.hub.JoinVoiceAs(bot, f.voice.ID); err != nil {
		t.Fatal(err)
	}
	deafened := func() bool {
		st, ok := f.hub.roomService.GetUserMediaState(f.voice.ID, bot.ID)
		if !ok {
			t.Fatal("the bot must be in the room")
		}
		return st.IsDeafened
	}
	if !deafened() {
		t.Fatal("a bot without listen_voice must show as deafened from its join")
	}
	var joined bool
	for _, m := range drainAll(t, f.alice) {
		if m.Type != "room_user_joined" {
			continue
		}
		data, _ := m.Data.(map[string]interface{})
		if u, ok := data["user"].(map[string]interface{}); ok && u["is_deafened"] == true {
			joined = true
		}
	}
	if !joined {
		t.Fatal("room_user_joined must already show the bot deafened")
	}

	// It can't undeafen itself: the flag follows listen_voice.
	no := false
	if st, err := f.hub.SetVoiceStateAs(bot, f.voice.ID, BotMediaState{Muted: &no}); err != nil || !st.IsDeafened {
		t.Fatalf("state = %+v, err = %v", st, err)
	}

	f.setBotPerms(t, permissions.Connect|permissions.Speak|permissions.ListenVoice)
	if deafened() {
		t.Fatal("granting listen_voice must clear the flag live")
	}
	f.setBotPerms(t, permissions.Connect|permissions.Speak)
	if !deafened() {
		t.Fatal("losing listen_voice must set the flag live")
	}

	// A room override counts like the role.
	f.overwrite(f.voice.ID, models.OverwriteSubjectUser, bot.ID, permissions.ListenVoice, 0)
	if deafened() {
		t.Fatal("a member override granting listen_voice must clear the flag")
	}
}
