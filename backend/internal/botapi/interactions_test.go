package botapi

import (
	"encoding/json"
	"net/http"
	"testing"
	"time"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatstore"
	"github.com/kuleshov-aleksei/orbital/internal/websocket"
)

const weatherJSON = `{"name":"weather","description":"Show the weather","options":[
	{"name":"city","type":"string","description":"City","required":true,"max_length":100},
	{"name":"days","type":"integer","description":"Days","choices":[{"name":"One","value":1},{"name":"Three","value":3}]}]}`

func TestRESTCommands(t *testing.T) {
	f := newRESTFixture(t, models.BotStatusApproved)
	resp, body := f.do(t, "PUT", "/commands", "["+weatherJSON+"]", nil)
	var got []Command
	if resp.StatusCode != http.StatusOK || json.Unmarshal(body, &got) != nil || len(got) != 1 || len(got[0].Options) != 2 {
		t.Fatalf("put: %d %s", resp.StatusCode, body)
	}
	resp, body = f.do(t, "GET", "/commands", "", nil)
	if resp.StatusCode != http.StatusOK || string(body) != `[{"name":"weather","description":"Show the weather","default_permission":0,"options":[{"name":"city","type":"string","description":"City","required":true,"max_length":100},{"name":"days","type":"integer","description":"Days","required":false,"choices":[{"name":"One","value":1},{"name":"Three","value":3}]}]}]`+"\n" {
		t.Fatalf("get: %d %s", resp.StatusCode, body)
	}

	for _, tc := range []struct {
		body   string
		status int
		code   string
	}{
		{`[{"name":"remindme","description":"Mine now"}]`, http.StatusConflict, "command_name_taken"},
		{`[{"name":"taken","description":"Another bot's"}]`, http.StatusConflict, "command_name_taken"},
		{`[{"name":"Bad Name","description":"x"}]`, http.StatusBadRequest, "invalid"},
		{`{"name":"weather"}`, http.StatusBadRequest, "invalid_body"},
	} {
		resp, body := f.do(t, "PUT", "/commands", tc.body, nil)
		if resp.StatusCode != tc.status || errCode(t, body) != tc.code {
			t.Errorf("%s: %d %s", tc.body, resp.StatusCode, body)
		}
	}
	// A refused PUT keeps the current set.
	if cmds, _ := f.bots.Commands(testBotID); len(cmds) != 1 {
		t.Fatalf("commands after refused PUTs: %+v", cmds)
	}
	// An empty list removes them all.
	if resp, _ := f.do(t, "PUT", "/commands", "[]", nil); resp.StatusCode != http.StatusOK {
		t.Fatalf("clear: %d", resp.StatusCode)
	}
	if cmds, _ := f.bots.Commands(testBotID); len(cmds) != 0 {
		t.Fatal("not cleared")
	}
}

func TestRESTInteractionErrors(t *testing.T) {
	f := newRESTFixture(t, models.BotStatusApproved)
	for _, tc := range []struct {
		method, path, body string
		status             int
		code               string
	}{
		{"POST", "/interactions/i1/tok/callback", `{"type":"reply","content":"hi"}`, http.StatusNotFound, "unknown_interaction"},
		{"POST", "/interactions/i1/tok/callback", `{"type":"defer"}`, http.StatusNotFound, "unknown_interaction"},
		{"POST", "/interactions/i1/tok/callback", `{"type":"modal","custom_id":"f","title":"T","components":[{"type":"row"}]}`, http.StatusBadRequest, "invalid"},
		{"POST", "/interactions/i1/tok/callback", `{"type":"modal","custom_id":"f","title":"T","components":[{"type":"text_input","custom_id":"a","label":"A"}]}`, http.StatusNotFound, "unknown_interaction"},
		{"POST", "/interactions/i1/tok/callback", `{"type":"update_message"}`, http.StatusBadRequest, "invalid"},
		{"POST", "/interactions/i1/tok/callback", `{"type":"update_message","components":[]}`, http.StatusNotFound, "unknown_interaction"},
		{"POST", "/interactions/i1/tok/callback", `{"type":"defer_update"}`, http.StatusNotFound, "unknown_interaction"},
		{"PATCH", "/interactions/tok/followups/m1", `{}`, http.StatusBadRequest, "invalid"},
		{"POST", "/interactions/i1/tok/callback", `{"type":"shout"}`, http.StatusBadRequest, "invalid"},
		{"POST", "/interactions/tok/followups", `{"content":"hi"}`, http.StatusBadRequest, "interaction_not_acknowledged"},
		{"PATCH", "/interactions/tok/followups/m1", `{"content":"hi"}`, http.StatusNotFound, "unknown_interaction"},
		{"DELETE", "/interactions/tok/followups/m1", ``, http.StatusNotFound, "unknown_interaction"},
	} {
		resp, body := f.do(t, tc.method, tc.path, tc.body, nil)
		if resp.StatusCode != tc.status || errCode(t, body) != tc.code {
			t.Errorf("%s %s %s: %d %s", tc.method, tc.path, tc.body, resp.StatusCode, body)
		}
	}
}

// ready lists the registered commands; interactions reach only a bot with
// the interactions intent.
func TestGatewayCommandsAndInteractions(t *testing.T) {
	f := newGW(t, models.BotStatusApproved, models.BotIntentPings, models.BotIntentInteractions)
	if _, err := f.bots.SetCommands(testBotID, commandsIn([]Command{{Name: "weather", Description: "Weather"}})); err != nil {
		t.Fatal(err)
	}
	ev := &websocket.InteractionEvent{ID: "i1", Token: "tok", Type: websocket.InteractionCommand, BotID: testBotID,
		RoomID: testRoomID, UserID: aliceID, Command: "weather", CreatedAt: time.UnixMilli(1_700_000_000_000),
		Options: []websocket.InteractionOption{{Name: "city", Type: "string", Value: "Oslo"}}}

	ws, ready := f.connect(t, models.BotIntentPings)
	if len(ready.Commands) != 1 || ready.Commands[0].Name != "weather" {
		t.Fatalf("ready commands %+v", ready.Commands)
	}
	if f.gw.InteractionCreate(ev) {
		t.Fatal("delivered without the interactions intent")
	}
	_ = ws.Close()
	f.advance()

	ws, _ = f.connect(t, models.BotIntentInteractions)
	if !f.gw.InteractionCreate(ev) {
		t.Fatal("not delivered")
	}
	fr := read(t, ws)
	if fr.T != EventInteractionCreate || string(fr.D) != `{"id":"i1","token":"tok","type":"command","room_id":"20261110145113MiTbtB","user":{"id":"qkUrdzLDoqslx8EEy2cM7Q==","name":"Deleted user","is_bot":false},"command":"weather","options":[{"name":"city","type":"string","value":"Oslo"}],"created_at_ts":1700000000000}` {
		t.Fatalf("frame %s %s", fr.T, fr.D)
	}

	// A click carries the message (as the bot sees it), the button's custom_id.
	click := &websocket.InteractionEvent{ID: "i2", Token: "tok2", Type: websocket.InteractionComponent, BotID: testBotID,
		RoomID: testRoomID, UserID: aliceID, CreatedAt: time.UnixMilli(1_700_000_000_000), MessageID: "42", CustomID: "go",
		Message: &chatstore.Message{ID: "42", RoomID: testRoomID, SenderID: testBotID, Content: "Pick",
			Components: []chatstore.Component{{Type: "row", Children: []chatstore.Component{{Type: "button", Style: "primary", Label: "Go", CustomID: "go"}}}}}}
	if !f.gw.InteractionCreate(click) {
		t.Fatal("click not delivered")
	}
	var got Interaction
	fr = read(t, ws)
	if err := json.Unmarshal(fr.D, &got); err != nil {
		t.Fatal(err)
	}
	if got.Type != "component" || got.CustomID != "go" || got.MessageID != "42" || got.Message == nil ||
		len(got.Message.Components) != 1 || got.Message.Components[0].Children[0].Label != "Go" || got.Options == nil {
		t.Fatalf("click frame %s", fr.D)
	}
	if f.gw.InteractionCreate(&websocket.InteractionEvent{BotID: "qkUrdzLDoqslx8EEy2cM7Q=="}) {
		t.Fatal("delivered to an offline bot")
	}
}
