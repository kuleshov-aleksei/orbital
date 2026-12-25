package websocket

import (
	"sync"
	"testing"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/permissions"
	"github.com/kuleshov-aleksei/orbital/internal/service"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatactions"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatstore"
	"github.com/kuleshov-aleksei/orbital/internal/service/servicetest"
)

const testBotID = "Rb0tdzLDoqslx8EEy2cM7Q=="

type botPing struct{ botID, reason, messageID string }

// recordedBotEvents is a fake bot gateway.
type recordedBotEvents struct {
	mu      sync.Mutex
	pings   []botPing
	updated []string
	deleted []string
	// interactions are the delivered interactions; refuse makes the bot
	// look offline.
	interactions []*InteractionEvent
	refuse       bool
}

func (r *recordedBotEvents) InteractionCreate(ev *InteractionEvent) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.refuse {
		return false
	}
	r.interactions = append(r.interactions, ev)
	return true
}

func (r *recordedBotEvents) MessagePing(botID, reason string, msg *chatstore.Message) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.pings = append(r.pings, botPing{botID, reason, msg.ID})
}

func (r *recordedBotEvents) MessageUpdated(msg *chatstore.Message) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.updated = append(r.updated, msg.ID)
}

func (r *recordedBotEvents) MessageDeleted(msg *chatstore.Message) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.deleted = append(r.deleted, msg.ID)
}

// take returns and clears the recorded pings.
func (r *recordedBotEvents) take() []botPing {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := r.pings
	r.pings = nil
	return out
}

type botFixture struct {
	*textFixture
	events *recordedBotEvents
	roleID string
	dms    *service.DirectMessageService
}

// newBotFixture is the text fixture plus a bot account with its managed
// role, and DMs.
func newBotFixture(t *testing.T) *botFixture {
	t.Helper()
	f := newTextFixture(t)
	users := map[string]*models.User{
		"alice":             {ID: "alice", Nickname: "alice", Role: models.RoleUser},
		"bob":               {ID: "bob", Nickname: "bob", Role: models.RoleUser},
		testBotID:           {ID: testBotID, Nickname: "Robo", Role: models.RoleUser, IsBot: true},
		ownerSubject.UserID: {ID: ownerSubject.UserID, Role: models.RoleUser},
	}
	ps := service.NewPermissionService(nil, f.hub.roomService, nil, func(id string) *models.User { return users[id] })
	if err := ps.LoadFromDB(); err != nil {
		t.Fatal(err)
	}
	servicetest.GrantAdministrator(t, ps, ownerSubject.UserID)
	f.ps = ps
	f.hub.SetPermissionService(ps)
	f.overwrite(f.hidden.ID, models.OverwriteSubjectRole, models.SystemRoleEveryone, 0, permissions.ViewRoom)
	f.overwrite(f.hidden.ID, models.OverwriteSubjectUser, "alice", permissions.ViewRoom, 0)
	role, err := ps.CreateManagedRole(testBotID, "Robo")
	if err != nil {
		t.Fatal(err)
	}
	f.deps.Perms = ps
	f.deps.UserExists = func(id string) bool { return users[id] != nil }
	dms := service.NewDirectMessageService(nil, f.hub.roomService)
	ps.SetDirectMessages(dms)
	f.deps.DMOther = dms.Other
	ev := &recordedBotEvents{}
	f.hub.SetBotInteractions(ev)
	f.rewire().SetBots(ev)
	return &botFixture{textFixture: f, events: ev, roleID: role.ID, dms: dms}
}

func (f *botFixture) expectPings(t *testing.T, want ...botPing) {
	t.Helper()
	got := f.events.take()
	if len(got) != len(want) {
		t.Fatalf("pings = %+v, want %+v", got, want)
	}
	for i := range want {
		if got[i].botID != want[i].botID || got[i].reason != want[i].reason {
			t.Fatalf("ping %d = %+v, want %+v", i, got[i], want[i])
		}
	}
}

// The bot hears about a message only when it pings it, with the reason.
func TestBotPingReasons(t *testing.T) {
	f := newBotFixture(t)

	f.send(f.alice, f.text.ID, "just chatting")
	f.expectPings(t)

	f.send(f.alice, f.text.ID, "hey <@"+testBotID+"> what's up")
	f.expectPings(t, botPing{testBotID, chatactions.PingMention, ""})

	// A mention inside code is literal text.
	f.send(f.alice, f.text.ID, "`<@"+testBotID+">`")
	f.expectPings(t)

	f.send(f.alice, f.text.ID, "calling <@&"+f.roleID+">")
	f.expectPings(t, botPing{testBotID, chatactions.PingRole, ""})

	// Mention and role at once: one ping, the first reason.
	f.send(f.alice, f.text.ID, "<@&"+f.roleID+"> <@"+testBotID+">")
	f.expectPings(t, botPing{testBotID, chatactions.PingMention, ""})

	botMsg, err := f.sendAs(testBotID, chatactions.Message{RoomID: f.text.ID, Content: "beep"})
	if err != nil {
		t.Fatal(err)
	}
	f.expectPings(t)             // never its own message
	f.rewire().SetBots(f.events) // alice sent 5 messages already
	f.alice.handleTextMessageSend(map[string]any{"room_id": f.text.ID, "content": "nice", "reply_to_id": botMsg.ID, "nonce": "r1"})
	f.expectPings(t, botPing{testBotID, chatactions.PingReply, ""})
	f.alice.handleTextMessageSend(map[string]any{"room_id": f.text.ID, "content": "quiet", "reply_to_id": botMsg.ID, "reply_ping": false, "nonce": "r2"})
	f.expectPings(t)

	// The bot pinging itself is no ping.
	if _, err := f.sendAs(testBotID, chatactions.Message{RoomID: f.text.ID, Content: "I am <@" + testBotID + ">"}); err != nil {
		t.Fatal(err)
	}
	f.expectPings(t)

	// Every DM message pings the bot.
	room, _, err := f.dms.GetOrCreate("alice", testBotID)
	if err != nil {
		t.Fatal(err)
	}
	drain(f.bob)
	f.send(f.alice, room.ID, "hello there")
	f.expectPings(t, botPing{testBotID, chatactions.PingDM, ""})
	// The DM is private: bob is not told.
	if got := messagesOfType(t, f.bob, "text_message_new"); len(got) != 0 {
		t.Fatal("bob saw a DM message")
	}
	drain(f.alice)
}

// A bot that can't view the channel isn't pinged there, and bots never
// get the users' text_mention or pushes.
func TestBotPingNeedsViewRoom(t *testing.T) {
	f := newBotFixture(t)
	f.send(f.alice, f.hidden.ID, "<@"+testBotID+"> <@&"+f.roleID+">")
	f.expectPings(t)

	f.send(f.alice, f.text.ID, "<@"+testBotID+"> <@bob>")
	if n := mentionPings(t, f.bob); n != 1 {
		t.Fatalf("bob got %d mentions, want 1", n)
	}
}

// Edits never ping; they reach the gateway as updates only.
func TestBotEditIsNotAPing(t *testing.T) {
	f := newBotFixture(t)
	id := f.postAs(t, f.alice, "plain")
	f.alice.handleTextMessageEdit(map[string]any{"message_id": id, "content": "now <@" + testBotID + ">"})
	f.expectPings(t)
	if len(f.events.updated) != 1 || f.events.updated[0] != id {
		t.Fatalf("updates = %v, want [%s]", f.events.updated, id)
	}
	f.alice.handleTextMessageDelete(map[string]any{"message_id": id})
	if len(f.events.deleted) != 1 || f.events.deleted[0] != id {
		t.Fatalf("deletes = %v, want [%s]", f.events.deleted, id)
	}
}

func strp(s string) *string { return &s }
