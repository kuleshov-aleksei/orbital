package websocket

import (
	"encoding/json"
	"log"
	"time"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/permissions"
)

// Soundboard play cooldown. After each accepted play a user waits 80% of the
// clip's length (SoundPlayUnknownCooldown when the file couldn't be
// measured). From the
// (soundPlayFreeStreak+1)-th play in a row the wait grows along the Fibonacci
// sequence (5s, 8s, 13s, 21s, ...) up to SoundPlayMaxCooldown. Staying quiet
// for SoundPlayStreakReset after a cooldown ends forgives the streak.
const (
	SoundPlayUnknownCooldown = 2 * time.Second
	SoundPlayMaxCooldown     = time.Minute
	SoundPlayStreakReset     = 30 * time.Second
	soundPlayClipShare       = 0.8
	soundPlayFreeStreak      = 3
)

// Why a user can't play right now (sent to the client for display).
const (
	SoundCooldownClip = "clip" // the regular wait after a play
	SoundCooldownSpam = "spam" // the escalated wait after repeated plays
)

// soundPlayState is one user's cooldown: when it ends, why, and how many
// plays in a row led to it.
type soundPlayState struct {
	until  time.Time
	streak int
	reason string
}

// SoundLookup is the part of the soundboard service the hub needs.
type SoundLookup interface {
	// SoundDuration reports whether the sound exists and its length (0 when unknown).
	SoundDuration(id string) (time.Duration, bool)
}

// soundSpamCooldown is the escalated wait for the streak-th play in a row (0
// while the streak is within the free plays).
func soundSpamCooldown(streak int) time.Duration {
	if streak <= soundPlayFreeStreak {
		return 0
	}
	a, b := 3*time.Second, 5*time.Second
	for i := soundPlayFreeStreak + 1; i < streak && b < SoundPlayMaxCooldown; i++ {
		a, b = b, a+b
	}
	return min(b, SoundPlayMaxCooldown)
}

// soundPlayCooldown is the wait after the streak-th play in a row of a clip
// that lasts clip (0 if unknown), and why.
func soundPlayCooldown(streak int, clip time.Duration) (time.Duration, string) {
	base := SoundPlayUnknownCooldown
	if clip > 0 {
		base = time.Duration(float64(clip) * soundPlayClipShare)
	}
	base = min(base, SoundPlayMaxCooldown)
	if spam := soundSpamCooldown(streak); spam > base {
		return spam, SoundCooldownSpam
	}
	return base, SoundCooldownClip
}

// SetSoundboard wires the soundboard library used to validate play_sound.
func (h *Hub) SetSoundboard(s SoundLookup) {
	h.mu.Lock()
	h.soundboard = s
	h.mu.Unlock()
}

func (h *Hub) soundLookup() SoundLookup {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return h.soundboard
}

// allowSoundPlay applies the per-user cooldown and, when the play is accepted,
// starts the next one. It returns how long the user must wait from now (the
// remaining wait when refused) and why. It is keyed by user, not by
// connection, so opening extra sockets does not bypass it.
func (h *Hub) allowSoundPlay(userID string, clip time.Duration, now time.Time) (ok bool, wait time.Duration, reason string) {
	h.soundMu.Lock()
	defer h.soundMu.Unlock()
	if h.soundPlays == nil {
		h.soundPlays = make(map[string]*soundPlayState)
	}
	st := h.soundPlays[userID]
	if st == nil {
		st = &soundPlayState{}
		h.soundPlays[userID] = st
	}
	if now.Before(st.until) {
		return false, st.until.Sub(now), st.reason
	}
	if now.Sub(st.until) >= SoundPlayStreakReset {
		st.streak = 0
	}
	st.streak++
	wait, reason = soundPlayCooldown(st.streak, clip)
	st.until = now.Add(wait)
	st.reason = reason
	return true, wait, reason
}

// soundCooldownMessage tells a user's clients how long the soundboard is
// blocked for them and why.
func soundCooldownMessage(wait time.Duration, reason string) models.WebSocketMessage {
	return models.WebSocketMessage{
		Type: "soundboard_cooldown",
		Data: map[string]any{
			"retry_after_ms": wait.Milliseconds(),
			"reason":         reason,
		},
	}
}

// BroadcastSoundboardUpdated tells every connected client to refresh its
// soundboard library (after an upload, edit or delete).
func (h *Hub) BroadcastSoundboardUpdated() {
	h.BroadcastToAll(models.WebSocketMessage{Type: "soundboard_updated", Data: map[string]any{}})
}

// handlePlaySound validates a play_sound request and fans it out to the room.
// Every client plays the clip locally (preloaded), applying its own volume.
func (c *Client) handlePlaySound(data interface{}) {
	c.mu.RLock()
	userID := c.userID
	roomID := c.roomID
	c.mu.RUnlock()

	if userID == "" {
		return
	}
	if roomID == "" || c.hub.roomService == nil || !c.hub.roomService.IsUserInRoom(roomID, userID) {
		c.send <- marshalMessage(models.WebSocketMessage{
			Type: "error",
			Data: map[string]string{"message": "You are not in this room"},
		})
		return
	}
	if !c.hub.canInRoom(c.hub.permissionService(), c, roomID, permissions.UseSoundboard) {
		log.Printf("[Soundboard] Rejecting play from user %s in room %s: missing use_soundboard", userID, roomID)
		sendPermissionDenied(c, "play_sound", roomID)
		return
	}

	var req models.PlaySoundRequest
	jsonData, _ := json.Marshal(data)
	if err := json.Unmarshal(jsonData, &req); err != nil || req.SoundID == "" {
		log.Printf("[Soundboard] Invalid play_sound payload from %s", userID)
		return
	}
	lookup := c.hub.soundLookup()
	var (
		clip   time.Duration
		exists bool
	)
	if lookup != nil {
		clip, exists = lookup.SoundDuration(req.SoundID)
	}
	if !exists {
		c.send <- marshalMessage(models.WebSocketMessage{
			Type: "error",
			Data: map[string]string{"message": "Sound not found"},
		})
		return
	}
	ok, wait, reason := c.hub.allowSoundPlay(userID, clip, time.Now())
	if !ok {
		// Only the asking connection: its cooldown display was out of date.
		c.hub.trySend(c, marshalMessage(soundCooldownMessage(wait, reason)))
		return
	}

	c.hub.BroadcastToRoom(roomID, models.WebSocketMessage{
		Type: "sound_played",
		Data: map[string]string{
			"room_id":  roomID,
			"sound_id": req.SoundID,
			"user_id":  userID,
		},
	})
	// Every connection of the user, so each open soundboard shows the wait.
	c.hub.SendToUserEverywhere(userID, soundCooldownMessage(wait, reason))
}
