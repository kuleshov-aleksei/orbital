package botapi

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gorilla/mux"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/permissions"
	"github.com/kuleshov-aleksei/orbital/internal/service"
	"github.com/kuleshov-aleksei/orbital/internal/websocket"
)

// fakeVoice answers with err, or a session for testRoomID.
type fakeVoice struct {
	err    error
	edits  []websocket.BotMediaState
	leaves int
}

func (v *fakeVoice) JoinVoiceAs(bot *models.User, roomID string) (websocket.BotVoiceSession, error) {
	if v.err != nil {
		return websocket.BotVoiceSession{}, v.err
	}
	return websocket.BotVoiceSession{RoomID: roomID, URL: "ws://livekit:7880", Token: "lk." + bot.ID,
		Permissions: permissions.Connect | permissions.Speak}, nil
}

func (v *fakeVoice) LeaveVoiceAs(*models.User, string) error {
	v.leaves++
	return v.err
}

func (v *fakeVoice) SetVoiceStateAs(bot *models.User, roomID string, in websocket.BotMediaState) (models.UserMediaState, error) {
	if v.err != nil {
		return models.UserMediaState{}, v.err
	}
	v.edits = append(v.edits, in)
	return models.UserMediaState{UserID: bot.ID, RoomID: roomID, IsMuted: in.Muted != nil && *in.Muted}, nil
}

func newVoiceFixture(t *testing.T, voice Voice) *restFixture {
	t.Helper()
	f := &restFixture{bots: &fakeBots{bot: &models.Bot{UserID: testBotID, Status: models.BotStatusApproved}}, chat: &fakeChat{}}
	r := mux.NewRouter()
	NewREST(RESTDeps{Bots: f.bots, Messages: f.chat, Chat: f.chat, Voice: voice, Users: func(string) *models.User { return nil }}).Register(r)
	f.srv = httptest.NewServer(r)
	t.Cleanup(f.srv.Close)
	return f
}

func TestVoiceJoinAndLeave(t *testing.T) {
	v := &fakeVoice{}
	f := newVoiceFixture(t, v)

	resp, body := f.do(t, "POST", "/rooms/"+testRoomID+"/voice", "", nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("join: %d %s", resp.StatusCode, body)
	}
	var vc VoiceConnection
	if err := json.Unmarshal(body, &vc); err != nil {
		t.Fatal(err)
	}
	if vc.RoomID != testRoomID || vc.URL != "ws://livekit:7880" || vc.Token == "" ||
		vc.Permissions != uint64(permissions.Connect|permissions.Speak) {
		t.Fatalf("connection = %+v", vc)
	}

	resp, body = f.do(t, "PATCH", "/rooms/"+testRoomID+"/voice", `{"muted":true}`, nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("edit: %d %s", resp.StatusCode, body)
	}
	var st VoiceState
	if err := json.Unmarshal(body, &st); err != nil {
		t.Fatal(err)
	}
	if !st.Muted || len(v.edits) != 1 || v.edits[0].ScreenSharing != nil {
		t.Fatalf("state = %+v, edits = %+v: a missing field must stay nil", st, v.edits)
	}

	resp, body = f.do(t, "DELETE", "/rooms/"+testRoomID+"/voice", "", nil)
	if resp.StatusCode != http.StatusNoContent || v.leaves != 1 {
		t.Fatalf("leave: %d %s", resp.StatusCode, body)
	}
}

func TestVoiceErrors(t *testing.T) {
	cases := []struct {
		err    error
		status int
		code   string
	}{
		{service.ErrRBACNotFound, http.StatusNotFound, "not_found"},
		{fmt.Errorf("%w: missing connect permission", service.ErrPermissionDenied), http.StatusForbidden, "forbidden"},
		{fmt.Errorf("%w: text channels have no voice", service.ErrRBACInvalid), http.StatusBadRequest, "invalid"},
		{websocket.ErrBotOffline, http.StatusConflict, "not_connected"},
		{websocket.ErrRoomFull, http.StatusConflict, "room_full"},
		{websocket.ErrNotInVoice, http.StatusConflict, "not_in_voice"},
		{websocket.ErrVoiceUnavailable, http.StatusServiceUnavailable, "unavailable"},
	}
	for _, c := range cases {
		f := newVoiceFixture(t, &fakeVoice{err: c.err})
		resp, body := f.do(t, "POST", "/rooms/"+testRoomID+"/voice", "", nil)
		if resp.StatusCode != c.status || errCode(t, body) != c.code {
			t.Errorf("%v: %d %s, want %d %s", c.err, resp.StatusCode, body, c.status, c.code)
		}
	}

	// Without a hub (no LiveKit wiring) every voice route answers 503.
	f := newVoiceFixture(t, nil)
	for _, m := range []string{"POST", "PATCH", "DELETE"} {
		resp, body := f.do(t, m, "/rooms/"+testRoomID+"/voice", "{}", nil)
		if resp.StatusCode != http.StatusServiceUnavailable {
			t.Errorf("%s without voice: %d %s", m, resp.StatusCode, body)
		}
	}
}

func TestVoiceRateLimit(t *testing.T) {
	f := newVoiceFixture(t, &fakeVoice{})
	for i := 0; i < voiceLimit; i++ {
		if resp, body := f.do(t, "POST", "/rooms/"+testRoomID+"/voice", "", nil); resp.StatusCode != http.StatusOK {
			t.Fatalf("join %d: %d %s", i, resp.StatusCode, body)
		}
	}
	resp, body := f.do(t, "DELETE", "/rooms/"+testRoomID+"/voice", "", nil)
	if resp.StatusCode != http.StatusTooManyRequests || errCode(t, body) != "rate_limited" {
		t.Fatalf("over the voice limit: %d %s", resp.StatusCode, body)
	}
}

// Media state changes reach every client too: they have their own limit.
func TestVoiceStateRateLimit(t *testing.T) {
	f := newVoiceFixture(t, &fakeVoice{})
	for i := 0; i < voiceStateLimit; i++ {
		if resp, body := f.do(t, "PATCH", "/rooms/"+testRoomID+"/voice", `{"muted":true}`, nil); resp.StatusCode != http.StatusOK {
			t.Fatalf("edit %d: %d %s", i, resp.StatusCode, body)
		}
	}
	resp, body := f.do(t, "PATCH", "/rooms/"+testRoomID+"/voice", `{"muted":false}`, nil)
	if resp.StatusCode != http.StatusTooManyRequests || errCode(t, body) != "rate_limited" {
		t.Fatalf("over the voice state limit: %d %s", resp.StatusCode, body)
	}
}
