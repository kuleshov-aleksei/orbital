package botapi

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/mux"

	"github.com/kuleshov-aleksei/orbital/internal/config"
	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/permissions"
	"github.com/kuleshov-aleksei/orbital/internal/service"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatactions"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatstore"
	"github.com/kuleshov-aleksei/orbital/internal/service/servicetest"
	"github.com/kuleshov-aleksei/orbital/internal/websocket"
)

const aliceID = "qkUrdzLDoqslx8EEy2cM7Q=="

// The real hub, permissions, gateway and REST API together: a member pings
// the bot, the bot gets message_create and answers over REST; a channel the
// bot can't view never reaches it.
func TestBotRoundTrip(t *testing.T) {
	ctx := context.Background()
	users := map[string]*models.User{
		aliceID:   {ID: aliceID, Nickname: "Alice", Role: models.RoleUser},
		testBotID: {ID: testBotID, Nickname: "Helper Bot", Role: models.RoleUser, IsBot: true},
	}
	lookup := func(id string) *models.User {
		if id == "owner" {
			return &models.User{ID: id, Role: models.RoleUser}
		}
		return users[id]
	}
	rooms := service.NewRoomService(nil, nil)
	general, _ := rooms.CreateRoom("general", "general", 10, models.RoomTypeText)
	secret, _ := rooms.CreateRoom("secret", "general", 10, models.RoomTypeText)
	ps := service.NewPermissionService(nil, rooms, nil, lookup)
	if err := ps.LoadFromDB(); err != nil {
		t.Fatal(err)
	}
	role, err := ps.CreateManagedRole(testBotID, "Helper Bot")
	if err != nil {
		t.Fatal(err)
	}
	owner := servicetest.GrantAdministrator(t, ps, "owner")
	if _, err := ps.SetOverwrite(owner, models.PermissionOverwrite{
		TargetType: models.OverwriteTargetRoom, TargetID: secret.ID,
		SubjectType: models.OverwriteSubjectRole, SubjectID: role.ID, Deny: uint64(permissions.ViewRoom),
	}); err != nil {
		t.Fatal(err)
	}

	cfg := &config.Config{WebSocket: config.WebSocketConfig{PingTimeout: 30 * time.Second, PingCheckInterval: time.Hour}}
	hub := websocket.NewHub(rooms, nil, nil, nil, nil, cfg)
	hub.SetPermissionService(ps)
	store := chatstore.New(chatstore.NewMemoryEngine(), chatstore.Options{})
	if err := store.Bootstrap(ctx, nil); err != nil {
		t.Fatal(err)
	}
	actions := chatactions.New(chatactions.Deps{Store: store, Rooms: rooms, Perms: ps, Delivery: hub.ChatDelivery(),
		UserExists: func(id string) bool { return users[id] != nil }})
	hub.SetTextChat(&websocket.TextChat{Actions: actions, Store: store, ReadState: chatstore.NewMemoryReadState()})
	alice := ps.SubjectByID(aliceID)

	bots := &fakeBots{bot: &models.Bot{UserID: testBotID, Status: models.BotStatusApproved, RoleID: role.ID,
		ApprovedIntents: []string{models.BotIntentPings}}}
	gw := NewGateway(bots, ps, rooms, nil)
	gw.SetUsers(lookup)
	actions.SetBots(gw)
	hub.SetBotInteractions(gw)
	r := mux.NewRouter()
	r.Handle(Base+"/gateway", gw)
	NewREST(RESTDeps{Bots: bots, Messages: actions, Chat: hub, Perms: ps, Users: lookup}).Register(r)
	srv := httptest.NewServer(r)
	t.Cleanup(srv.Close)

	ws := dial(t, "ws"+strings.TrimPrefix(srv.URL, "http")+Base+"/gateway", authHeader())
	read(t, ws) // hello
	send(t, ws, OpIdentify, Identify{Intents: []string{models.BotIntentPings}})
	fr := read(t, ws)
	var ready Ready
	_ = json.Unmarshal(fr.D, &ready)
	if fr.Op != OpReady || len(ready.Server.Rooms) != 1 || ready.Server.Rooms[0].ID != general.ID {
		t.Fatalf("ready rooms = %+v, want only general", ready.Server.Rooms)
	}

	// A ping in a channel the bot can't view never arrives; one in general does.
	if _, err := actions.Send(ctx, alice, chatactions.Message{RoomID: secret.ID, Content: "<@" + testBotID + "> psst"}); err != nil {
		t.Fatal(err)
	}
	if _, err := actions.Send(ctx, alice, chatactions.Message{RoomID: general.ID, Content: "no ping here"}); err != nil {
		t.Fatal(err)
	}
	ping, err := actions.Send(ctx, alice, chatactions.Message{RoomID: general.ID, Content: "<@" + testBotID + "> weather?"})
	if err != nil {
		t.Fatal(err)
	}
	fr = read(t, ws)
	var mc MessageCreate
	if err := json.Unmarshal(fr.D, &mc); err != nil || fr.T != EventMessageCreate {
		t.Fatalf("frame %s %s", fr.T, fr.D)
	}
	if mc.ID != ping.Message.ID || mc.PingReason != "mention" || mc.Author.Name != "Alice" || mc.Author.IsBot {
		t.Fatalf("message_create %+v", mc)
	}

	// The bot answers over REST, replying to the ping.
	req, _ := http.NewRequest("POST", srv.URL+Base+"/rooms/"+general.ID+"/messages",
		strings.NewReader(`{"content":"Sunny","reply_to_id":"`+ping.Message.ID+`"}`))
	req.Header.Set("Authorization", "Bot "+testToken)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	var reply Message
	_ = json.NewDecoder(resp.Body).Decode(&reply)
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusCreated || reply.ReplyToID == nil || *reply.ReplyToID != ping.Message.ID || reply.Author.ID != testBotID {
		t.Fatalf("reply: %d %+v", resp.StatusCode, reply)
	}
	// Replying pinged alice, not the bot itself.
	if len(reply.MentionUserIDs) != 1 || reply.MentionUserIDs[0] != aliceID {
		t.Fatalf("reply mentions = %v", reply.MentionUserIDs)
	}

	// Alice edits her ping: an update, never a new ping.
	edited := "<@" + testBotID + "> weather in Belgrade?"
	if _, err := actions.Edit(ctx, alice, ping.Message.ID, chatactions.Edit{Content: &edited}); err != nil {
		t.Fatal(err)
	}
	if fr := read(t, ws); fr.T != EventMessageUpdate {
		t.Fatalf("want message_update, got %s %s", fr.T, fr.D)
	}

	// Posting into the channel it can't view is refused like for a user.
	req, _ = http.NewRequest("POST", srv.URL+Base+"/rooms/"+secret.ID+"/messages", strings.NewReader(`{"content":"hi"}`))
	req.Header.Set("Authorization", "Bot "+testToken)
	resp, err = http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("send to a hidden channel: %d, want 404", resp.StatusCode)
	}
}
