package websocket

import (
	"errors"
	"fmt"
	"log"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/permissions"
	"github.com/kuleshov-aleksei/orbital/internal/service"
)

// Bots in voice rooms. A bot has no user socket: the Bot API joins it
// (JoinVoiceAs), the gateway heartbeat keeps it a member (BotHeartbeat) and
// the gateway closing removes it (BotDisconnected). Joining goes through
// RoomService like a person's, so presence, room_user_joined and the
// gateway's voice_state_update work unchanged. Its media flows through
// LiveKit with a token minted here: publish sources from its room
// permissions, subscribing only with ListenVoice (service.grantFor).

// Bot voice errors. Permission and lookup failures use the PermissionService
// errors (service.ErrRBACNotFound, ErrPermissionDenied, ErrRBACInvalid).
var (
	ErrVoiceUnavailable = errors.New("voice is not available")
	ErrBotOffline       = errors.New("the bot is not connected to the gateway")
	ErrRoomFull         = errors.New("the room is full")
	ErrNotInVoice       = errors.New("the bot is not in this voice room")
)

// BotVoiceSession is what a bot needs to connect to LiveKit.
type BotVoiceSession struct {
	RoomID string
	Token  string
	URL    string
	// Permissions are the bot's permissions in the room, which decide what
	// the token may publish and whether it may subscribe.
	Permissions permissions.Permission
}

// BotMediaState changes a bot's shown media flags; nil leaves one as it is.
type BotMediaState struct {
	Muted         *bool
	ScreenSharing *bool
}

// voiceRoomFor checks that the bot may join roomID. Rooms it can't view
// are not found, as for people.
func (h *Hub) voiceRoomFor(bot *models.User, roomID string) (*models.Room, permissions.Permission, error) {
	ps := h.permissionService()
	if ps == nil || h.roomService == nil {
		return nil, 0, ErrVoiceUnavailable
	}
	room, ok := h.roomService.GetRoom(roomID)
	if !ok || room.IsDM() {
		return nil, 0, service.ErrRBACNotFound
	}
	perms := ps.RoomPerms(service.SubjectFromUser(bot), roomID)
	if !perms.Has(permissions.ViewRoom) {
		return nil, 0, service.ErrRBACNotFound
	}
	return room, perms, nil
}

// JoinVoiceAs puts a bot in a voice room and mints its LiveKit token. A bot
// is in at most one room: joining another leaves the first. Joining the room
// it is already in returns a fresh token (for a LiveKit reconnect).
func (h *Hub) JoinVoiceAs(bot *models.User, roomID string) (BotVoiceSession, error) {
	if bot == nil || !bot.IsBot {
		return BotVoiceSession{}, service.ErrRBACNotFound
	}
	if h.livekitService == nil || !h.livekitService.IsHealthy() {
		return BotVoiceSession{}, ErrVoiceUnavailable
	}
	room, perms, err := h.voiceRoomFor(bot, roomID)
	if err != nil {
		return BotVoiceSession{}, err
	}
	if room.HasChat() {
		return BotVoiceSession{}, fmt.Errorf("%w: text channels have no voice", service.ErrRBACInvalid)
	}
	if !perms.Has(permissions.Connect) {
		return BotVoiceSession{}, fmt.Errorf("%w: missing connect permission", service.ErrPermissionDenied)
	}
	// Without the gateway nothing would keep the bot a member or take it
	// out again.
	if !h.IsUserOnline(bot.ID) {
		return BotVoiceSession{}, ErrBotOffline
	}

	// The room it is in now: left only once the new join and its token
	// succeeded, so a failed move (room full, no token) keeps it where it was.
	prev, inPrev := h.roomService.GetUserRoomID(bot.ID)
	inPrev = inPrev && prev != roomID

	if _, err := h.livekitService.CreateRoom(roomID, room.MaxUsers); err != nil {
		// Usually "already exists"; the token below still works.
		log.Printf("[BotVoice] LiveKit CreateRoom for %s: %v", roomID, err)
	}

	alreadyIn := h.roomService.IsUserInRoom(roomID, bot.ID)
	_, preview, err := h.roomService.JoinRoom(roomID, bot.ID, bot.Nickname)
	if err != nil {
		var re *service.RoomError
		if errors.As(err, &re) && re.Message == "Room is full" {
			return BotVoiceSession{}, ErrRoomFull
		}
		return BotVoiceSession{}, err
	}

	token, err := h.livekitService.GenerateAccessToken(service.LiveKitTokenData{
		UserID: bot.ID, Nickname: bot.Nickname, Avatar: bot.AvatarURL, RoomID: roomID,
		Permissions: perms, IsBot: true,
	})
	if err != nil {
		if !alreadyIn {
			h.RemoveUserFromRoom(roomID, bot.ID, "left")
		}
		return BotVoiceSession{}, fmt.Errorf("livekit token: %w", err)
	}
	if inPrev {
		h.leaveBotVoice(prev, bot.ID)
	}
	// The token carries these permissions; a later change is pushed live.
	h.swapAppliedGrant(roomID+"|"+bot.ID, perms)

	if alreadyIn {
		// Permissions may have changed since the first join.
		h.enforceMediaState(roomID, bot.ID, perms, true)
	} else {
		// Shown deafened from the start when it can't hear the room.
		if state, ok := h.roomService.GetUserMediaState(roomID, bot.ID); ok {
			h.roomService.UpdateUserMediaState(roomID, bot.ID, models.UpdateMediaStateRequest{
				RoomID: roomID, IsMuted: state.IsMuted, IsDeafened: botDeafened(perms),
				IsScreenSharing: state.IsScreenSharing, IsCameraEnabled: state.IsCameraEnabled,
			})
		}
		if preview != nil {
			preview.IsDeafened = botDeafened(perms)
		}
		h.refreshPresence(bot.ID)
		if preview != nil {
			h.BroadcastRoomScoped(roomID, models.WebSocketMessage{
				Type: "room_user_joined",
				Data: map[string]interface{}{"room_id": roomID, "user": preview},
			})
		}
		h.BroadcastToRoom(roomID, models.WebSocketMessage{Type: "room_users", Data: h.roomService.GetRoomUsers(roomID)})
		log.Printf("[BotVoice] Bot %s joined voice room %s", bot.ID, roomID)
	}

	return BotVoiceSession{RoomID: roomID, Token: token, URL: h.livekitService.BotURL(), Permissions: perms}, nil
}

// LeaveVoiceAs takes a bot out of a voice room (and LiveKit). Leaving a room
// the bot is not in succeeds.
func (h *Hub) LeaveVoiceAs(bot *models.User, roomID string) error {
	if bot == nil || !bot.IsBot {
		return service.ErrRBACNotFound
	}
	if h.roomService != nil && h.roomService.IsUserInRoom(roomID, bot.ID) {
		h.leaveBotVoice(roomID, bot.ID)
		return nil
	}
	_, _, err := h.voiceRoomFor(bot, roomID)
	return err
}

func (h *Hub) leaveBotVoice(roomID, botID string) {
	if h.RemoveUserFromRoom(roomID, botID, "left") {
		h.forgetAppliedGrant(roomID + "|" + botID)
		h.refreshPresence(botID)
		log.Printf("[BotVoice] Bot %s left voice room %s", botID, roomID)
	}
}

// SetVoiceStateAs changes the media flags people see for a bot in a voice
// room. Screen sharing needs the Screenshare permission.
func (h *Hub) SetVoiceStateAs(bot *models.User, roomID string, in BotMediaState) (models.UserMediaState, error) {
	if bot == nil || !bot.IsBot {
		return models.UserMediaState{}, service.ErrRBACNotFound
	}
	_, perms, err := h.voiceRoomFor(bot, roomID)
	if err != nil {
		return models.UserMediaState{}, err
	}
	state, ok := h.roomService.GetUserMediaState(roomID, bot.ID)
	if !ok {
		return models.UserMediaState{}, ErrNotInVoice
	}
	if in.ScreenSharing != nil && *in.ScreenSharing && !perms.Has(permissions.Screenshare) {
		return models.UserMediaState{}, fmt.Errorf("%w: missing screenshare permission", service.ErrPermissionDenied)
	}
	req := models.UpdateMediaStateRequest{
		RoomID: roomID, IsMuted: state.IsMuted, IsDeafened: botDeafened(perms),
		IsScreenSharing: state.IsScreenSharing, IsCameraEnabled: state.IsCameraEnabled,
	}
	if in.Muted != nil {
		req.IsMuted = *in.Muted
	}
	if in.ScreenSharing != nil {
		req.IsScreenSharing = *in.ScreenSharing
	}
	changed, ok := h.roomService.UpdateUserMediaState(roomID, bot.ID, req)
	if !ok {
		return models.UserMediaState{}, ErrNotInVoice
	}
	out := models.UserMediaState{
		UserID: bot.ID, RoomID: roomID,
		IsMuted: req.IsMuted, IsDeafened: req.IsDeafened,
		IsScreenSharing: req.IsScreenSharing, IsCameraEnabled: req.IsCameraEnabled,
	}
	if changed {
		h.BroadcastRoomScoped(roomID, models.WebSocketMessage{Type: "user_media_state", Data: out})
	}
	return out, nil
}

// botDeafened is the deafened flag people see for a bot: on exactly when
// it can't hear the room, as a deafened person can't.
func botDeafened(perms permissions.Permission) bool { return !perms.Has(permissions.ListenVoice) }

// botVoiceRoom is the voice room a bot is in, if any.
func (h *Hub) botVoiceRoom(botID string) (string, bool) {
	if h.roomService == nil {
		return "", false
	}
	return h.roomService.GetUserRoomID(botID)
}
