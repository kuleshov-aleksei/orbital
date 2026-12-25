package websocket

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/kuleshov-aleksei/orbital/internal/config"
	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/permissions"
	"github.com/kuleshov-aleksei/orbital/internal/service"
	"github.com/kuleshov-aleksei/orbital/internal/service/servicetest"
)

// fakeSounds maps a sound id to its clip length.
type fakeSounds map[string]time.Duration

func (f fakeSounds) SoundDuration(id string) (time.Duration, bool) {
	d, ok := f[id]
	return d, ok
}

type soundFixture struct {
	hub    *Hub
	ps     *service.PermissionService
	room   *models.Room
	client *Client
}

func newSoundFixture(t *testing.T) *soundFixture {
	t.Helper()
	cfg := &config.Config{WebSocket: config.WebSocketConfig{PingTimeout: 30 * time.Second, PingCheckInterval: time.Hour}}
	rooms := service.NewRoomService(nil, nil)
	room, err := rooms.CreateRoom("R", "general", 10, "voice")
	if err != nil {
		t.Fatal(err)
	}
	ps := service.NewPermissionService(nil, rooms, nil, func(id string) *models.User {
		if id == "owner" {
			return &models.User{ID: id, Role: models.RoleUser}
		}
		u, _ := rooms.GetUserByID(id)
		return u
	})
	if err := ps.LoadFromDB(); err != nil {
		t.Fatal(err)
	}
	hub := NewHub(rooms, nil, nil, nil, nil, cfg)
	hub.SetPermissionService(ps)
	hub.SetSoundboard(fakeSounds{"airhorn": time.Second, "long": 4 * time.Second})

	client := &Client{hub: hub, send: make(chan []byte, 32), roomID: room.ID}
	client.userID = "user-1"
	client.subject = service.Subject{UserID: "user-1"}
	client.handleJoinRoom(map[string]interface{}{"room_id": room.ID, "nickname": "Alice"})
	drain(client)
	return &soundFixture{hub: hub, ps: ps, room: room, client: client}
}

func drain(c *Client) {
	for {
		select {
		case <-c.send:
		default:
			return
		}
	}
}

// nextMessage pops the next queued message, if any.
func nextMessage(t *testing.T, c *Client) (models.WebSocketMessage, bool) {
	t.Helper()
	for {
		select {
		case raw := <-c.send:
			var msg models.WebSocketMessage
			if err := json.Unmarshal(raw, &msg); err != nil {
				t.Fatalf("decode: %v", err)
			}
			return msg, true
		default:
			return models.WebSocketMessage{}, false
		}
	}
}

func TestPlaySoundBroadcastsToRoom(t *testing.T) {
	f := newSoundFixture(t)
	f.client.handlePlaySound(map[string]interface{}{"sound_id": "airhorn"})
	msg, ok := nextMessage(t, f.client)
	if !ok || msg.Type != "sound_played" {
		t.Fatalf("got %+v, want sound_played", msg)
	}
	data := msg.Data.(map[string]interface{})
	if data["sound_id"] != "airhorn" || data["user_id"] != "user-1" || data["room_id"] != f.room.ID {
		t.Fatalf("bad payload: %+v", data)
	}
}

func TestPlaySoundIsThrottled(t *testing.T) {
	f := newSoundFixture(t)
	f.client.handlePlaySound(map[string]interface{}{"sound_id": "airhorn"})
	f.client.handlePlaySound(map[string]interface{}{"sound_id": "airhorn"})
	if msg, ok := nextMessage(t, f.client); !ok || msg.Type != "sound_played" {
		t.Fatalf("first play was not broadcast: %+v", msg)
	}
	msg, ok := nextMessage(t, f.client)
	if !ok || msg.Type != "soundboard_cooldown" {
		t.Fatalf("second play inside the cooldown: got %+v, want soundboard_cooldown", msg)
	}
	data := msg.Data.(map[string]interface{})
	if data["reason"] != SoundCooldownClip {
		t.Fatalf("bad cooldown payload: %+v", data)
	}
	if ms := data["retry_after_ms"].(float64); ms <= 0 || ms > 800 {
		t.Fatalf("retry_after_ms = %v, want within the 800ms cooldown of a 1s clip", ms)
	}
	if extra, ok := nextMessage(t, f.client); ok {
		t.Fatalf("throttled play was still broadcast: %+v", extra)
	}
}

func TestSoundPlayCooldownSequence(t *testing.T) {
	// A 2.5s clip: 2s (80%) three times, then the Fibonacci escalation capped at 1 min.
	want := []time.Duration{2, 2, 2, 5, 8, 13, 21, 34, 55, 60, 60}
	for i, w := range want {
		got, reason := soundPlayCooldown(i+1, 2500*time.Millisecond)
		if got != w*time.Second {
			t.Errorf("play %d: cooldown %v, want %v", i+1, got, w*time.Second)
		}
		wantReason := SoundCooldownClip
		if i >= soundPlayFreeStreak {
			wantReason = SoundCooldownSpam
		}
		if reason != wantReason {
			t.Errorf("play %d: reason %q, want %q", i+1, reason, wantReason)
		}
	}
	// A long clip waits 80% of its length.
	if got, reason := soundPlayCooldown(1, 4*time.Second); got != 3200*time.Millisecond || reason != SoundCooldownClip {
		t.Errorf("4s clip: got %v %q, want 3.2s clip", got, reason)
	}
	// A short clip waits only 80% of itself.
	if got, _ := soundPlayCooldown(1, time.Second); got != 800*time.Millisecond {
		t.Errorf("1s clip: got %v, want 800ms", got)
	}
	// Unknown length (an unreadable file) falls back to a fixed wait.
	if got, _ := soundPlayCooldown(1, 0); got != SoundPlayUnknownCooldown {
		t.Errorf("unknown length: got %v, want %v", got, SoundPlayUnknownCooldown)
	}
}

func TestAllowSoundPlayEscalatesAndResets(t *testing.T) {
	hub := &Hub{}
	const user = "qkUrdzLDoqslx8EEy2cM7Q=="
	now := time.Now()
	// Play again the moment each cooldown ends.
	for i, w := range []time.Duration{2, 2, 2, 5, 8} {
		ok, wait, _ := hub.allowSoundPlay(user, 2500*time.Millisecond, now)
		if !ok || wait != w*time.Second {
			t.Fatalf("play %d: ok=%v wait=%v, want %v", i+1, ok, wait, w*time.Second)
		}
		if ok, left, reason := hub.allowSoundPlay(user, 2500*time.Millisecond, now.Add(wait-time.Millisecond)); ok || left != time.Millisecond {
			t.Fatalf("play %d: early retry ok=%v left=%v", i+1, ok, left)
		} else if i >= soundPlayFreeStreak && reason != SoundCooldownSpam {
			t.Fatalf("play %d: reason %q, want spam", i+1, reason)
		}
		now = now.Add(wait)
	}
	// Quiet just short of the reset keeps the streak growing.
	now = now.Add(SoundPlayStreakReset - time.Second)
	if _, wait, _ := hub.allowSoundPlay(user, 2500*time.Millisecond, now); wait != 13*time.Second {
		t.Fatalf("after a short break: wait %v, want 13s", wait)
	}
	// A long enough break forgives it.
	now = now.Add(13*time.Second + SoundPlayStreakReset)
	if _, wait, reason := hub.allowSoundPlay(user, 2500*time.Millisecond, now); wait != 2*time.Second || reason != SoundCooldownClip {
		t.Fatalf("after the reset: wait %v %q, want 2s clip", wait, reason)
	}
}

func TestPlaySoundCooldownUsesClipLength(t *testing.T) {
	f := newSoundFixture(t)
	now := time.Now()
	if ok, wait, _ := f.hub.allowSoundPlay("user-1", 4*time.Second, now); !ok || wait != 3200*time.Millisecond {
		t.Fatalf("got ok=%v wait=%v, want 3.2s", ok, wait)
	}
	if ok, _, _ := f.hub.allowSoundPlay("user-1", time.Second, now.Add(3*time.Second)); ok {
		t.Fatal("play inside 80% of the previous clip was allowed")
	}
}

func TestPlaySoundRejectsUnknownSound(t *testing.T) {
	f := newSoundFixture(t)
	f.client.handlePlaySound(map[string]interface{}{"sound_id": "nope"})
	if msg, _ := nextMessage(t, f.client); msg.Type != "error" {
		t.Fatalf("got %q, want error", msg.Type)
	}
}

func TestPlaySoundRequiresMembership(t *testing.T) {
	f := newSoundFixture(t)
	outsider := &Client{hub: f.hub, send: make(chan []byte, 8), roomID: f.room.ID}
	outsider.userID = "user-2"
	outsider.subject = service.Subject{UserID: "user-2"}
	outsider.handlePlaySound(map[string]interface{}{"sound_id": "airhorn"})
	if msg, _ := nextMessage(t, outsider); msg.Type != "error" {
		t.Fatalf("got %q, want error", msg.Type)
	}
	if msg, ok := nextMessage(t, f.client); ok {
		t.Fatalf("room received a play from a non-member: %+v", msg)
	}
}

func TestPlaySoundRequiresUseSoundboard(t *testing.T) {
	f := newSoundFixture(t)
	owner := servicetest.GrantAdministrator(t, f.ps, "owner")
	if _, err := f.ps.SetOverwrite(owner, models.PermissionOverwrite{
		TargetType: models.OverwriteTargetRoom, TargetID: f.room.ID,
		SubjectType: models.OverwriteSubjectRole, SubjectID: models.SystemRoleEveryone,
		Deny: uint64(permissions.UseSoundboard),
	}); err != nil {
		t.Fatal(err)
	}
	drain(f.client) // permissions_updated etc.

	f.client.handlePlaySound(map[string]interface{}{"sound_id": "airhorn"})
	msg, ok := nextMessage(t, f.client)
	if !ok || msg.Type != "permission_denied" {
		t.Fatalf("got %+v, want permission_denied", msg)
	}
	if data := msg.Data.(map[string]interface{}); data["action"] != "play_sound" {
		t.Fatalf("bad denied payload: %+v", data)
	}
	if extra, ok := nextMessage(t, f.client); ok {
		t.Fatalf("denied play was still broadcast: %+v", extra)
	}
}
