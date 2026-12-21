package botapi

import (
	"errors"
	"net/http"
	"time"

	"github.com/gorilla/mux"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/websocket"
)

// Voice: a bot joins a voice room and connects to LiveKit itself. It needs
// connect in the room, and a live gateway connection: closing it takes the
// bot out of the room. What it may publish and hear comes from its room
// permissions (speak, screenshare, listen_voice), which a bot never gets
// from @everyone (permissions.BotVoiceMask).

// Voice is what the voice endpoints need from the hub (websocket.Hub).
type Voice interface {
	JoinVoiceAs(bot *models.User, roomID string) (websocket.BotVoiceSession, error)
	LeaveVoiceAs(bot *models.User, roomID string) error
	SetVoiceStateAs(bot *models.User, roomID string, in websocket.BotMediaState) (models.UserMediaState, error)
}

// Joining and leaving reach every client, so they get a limit of their own.
const (
	voiceLimit  = 5
	voiceWindow = 10 * time.Second
	// Media state changes are broadcast too, but a bot flips them more often
	// (a screen share on and off), so they get a separate, larger budget.
	voiceStateLimit = 10
)

func (a *REST) registerVoice(s *mux.Router, h func(fn func(w http.ResponseWriter, r *http.Request, bot *authed)) http.Handler) {
	s.Handle("/rooms/{id}/voice", h(a.joinVoice)).Methods(http.MethodPost)
	s.Handle("/rooms/{id}/voice", h(a.editVoice)).Methods(http.MethodPatch)
	s.Handle("/rooms/{id}/voice", h(a.leaveVoice)).Methods(http.MethodDelete)
}

func (a *REST) voiceReady(w http.ResponseWriter, b *authed) bool {
	if a.deps.Voice == nil {
		writeError(w, http.StatusServiceUnavailable, "unavailable", "voice is not available")
		return false
	}
	if ok, _, reset := a.limiter.Take("voice|"+b.user.ID, voiceLimit, voiceWindow); !ok {
		writeRateLimited(w, reset)
		return false
	}
	return true
}

// writeVoiceError maps hub voice errors; the rest are permission errors.
func writeVoiceError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, websocket.ErrVoiceUnavailable):
		writeError(w, http.StatusServiceUnavailable, "unavailable", "voice is not available")
	case errors.Is(err, websocket.ErrBotOffline):
		writeError(w, http.StatusConflict, "not_connected", "connect to the gateway before joining voice")
	case errors.Is(err, websocket.ErrRoomFull):
		writeError(w, http.StatusConflict, "room_full", "the room is full")
	case errors.Is(err, websocket.ErrNotInVoice):
		writeError(w, http.StatusConflict, "not_in_voice", "the bot is not in this voice room")
	default:
		writeRBACError(w, err)
	}
}

func (a *REST) joinVoice(w http.ResponseWriter, r *http.Request, b *authed) {
	if !a.voiceReady(w, b) {
		return
	}
	s, err := a.deps.Voice.JoinVoiceAs(b.user, mux.Vars(r)["id"])
	if err != nil {
		writeVoiceError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, VoiceConnection{RoomID: s.RoomID, URL: s.URL, Token: s.Token, Permissions: uint64(s.Permissions)})
}

func (a *REST) editVoice(w http.ResponseWriter, r *http.Request, b *authed) {
	var req VoiceStateEdit
	if !decode(w, r, &req) {
		return
	}
	if a.deps.Voice == nil {
		writeError(w, http.StatusServiceUnavailable, "unavailable", "voice is not available")
		return
	}
	if ok, _, reset := a.limiter.Take("voice-state|"+b.user.ID, voiceStateLimit, voiceWindow); !ok {
		writeRateLimited(w, reset)
		return
	}
	st, err := a.deps.Voice.SetVoiceStateAs(b.user, mux.Vars(r)["id"],
		websocket.BotMediaState{Muted: req.Muted, ScreenSharing: req.ScreenSharing})
	if err != nil {
		writeVoiceError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, VoiceState{UserID: st.UserID, RoomID: st.RoomID, Muted: st.IsMuted,
		Deafened: st.IsDeafened, ScreenSharing: st.IsScreenSharing, Camera: st.IsCameraEnabled})
}

func (a *REST) leaveVoice(w http.ResponseWriter, r *http.Request, b *authed) {
	if !a.voiceReady(w, b) {
		return
	}
	if err := a.deps.Voice.LeaveVoiceAs(b.user, mux.Vars(r)["id"]); err != nil {
		writeVoiceError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
