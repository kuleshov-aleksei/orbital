package websocket

import (
	"context"
	"errors"
	"sync"
	"testing"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/permissions"
	"github.com/kuleshov-aleksei/orbital/internal/ratelimit"
	"github.com/kuleshov-aleksei/orbital/internal/service"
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
	tc := f.hub.textChatService()
	tc.UserExists = func(id string) bool { return users[id] != nil }
	dms := service.NewDirectMessageService(nil, f.hub.roomService)
	ps.SetDirectMessages(dms)
	tc.DMOther = dms.Other
	ev := &recordedBotEvents{}
	f.hub.SetBotEvents(ev)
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
	ctx := context.Background()

	f.send(f.alice, f.text.ID, "just chatting")
	f.expectPings(t)

	f.send(f.alice, f.text.ID, "hey <@"+testBotID+"> what's up")
	f.expectPings(t, botPing{testBotID, PingMention, ""})

	// A mention inside code is literal text.
	f.send(f.alice, f.text.ID, "`<@"+testBotID+">`")
	f.expectPings(t)

	f.send(f.alice, f.text.ID, "calling <@&"+f.roleID+">")
	f.expectPings(t, botPing{testBotID, PingRole, ""})

	// Mention and role at once: one ping, the first reason.
	f.send(f.alice, f.text.ID, "<@&"+f.roleID+"> <@"+testBotID+">")
	f.expectPings(t, botPing{testBotID, PingMention, ""})

	botMsg, err := f.hub.SendAs(ctx, testBotID, ActorMessage{RoomID: f.text.ID, Content: "beep"})
	if err != nil {
		t.Fatal(err)
	}
	f.expectPings(t)                    // never its own message
	f.hub.textLimiter = ratelimit.New() // alice sent 5 messages already
	f.alice.handleTextMessageSend(map[string]any{"room_id": f.text.ID, "content": "nice", "reply_to_id": botMsg.ID, "nonce": "r1"})
	f.expectPings(t, botPing{testBotID, PingReply, ""})
	f.alice.handleTextMessageSend(map[string]any{"room_id": f.text.ID, "content": "quiet", "reply_to_id": botMsg.ID, "reply_ping": false, "nonce": "r2"})
	f.expectPings(t)

	// The bot pinging itself is no ping.
	if _, err := f.hub.SendAs(ctx, testBotID, ActorMessage{RoomID: f.text.ID, Content: "I am <@" + testBotID + ">"}); err != nil {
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
	f.expectPings(t, botPing{testBotID, PingDM, ""})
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

	msg, err := f.store.Create(context.Background(), chatstore.CreateInput{RoomID: f.text.ID, SenderID: "alice", Content: "<@" + testBotID + "> <@bob>"})
	if err != nil {
		t.Fatal(err)
	}
	targets := f.hub.mentionTargets(f.hub.textChatService(), msg)
	if containsString(targets, testBotID) || !containsString(targets, "bob") {
		t.Fatalf("user mention targets = %v, want bob and not the bot", targets)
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

// Bot actions run the users' checks with the bot's subject.
func TestBotActionsCheckPermissions(t *testing.T) {
	f := newBotFixture(t)
	ctx := context.Background()

	if _, err := f.hub.SendAs(ctx, testBotID, ActorMessage{RoomID: f.hidden.ID, Content: "x"}); !errors.Is(err, chatstore.ErrNotFound) {
		t.Fatalf("send to a hidden channel: %v, want not found", err)
	}
	if _, err := f.hub.SendAs(ctx, testBotID, ActorMessage{RoomID: f.voice.ID, Content: "x"}); !errors.Is(err, chatstore.ErrNotFound) {
		t.Fatalf("send to a voice room: %v, want not found", err)
	}

	msg, err := f.hub.SendAs(ctx, testBotID, ActorMessage{RoomID: f.text.ID, Content: "hello humans"})
	if err != nil {
		t.Fatal(err)
	}
	if got := f.createdMessage(t, f.alice); got["content"] != "hello humans" || got["sender_id"] != testBotID {
		t.Fatalf("alice got %v", got)
	}
	drain(f.bob)

	aliceMsg := f.postAs(t, f.alice, "mine")
	if _, err := f.hub.EditAs(ctx, testBotID, aliceMsg, ActorEdit{Content: strp("hacked")}); !errors.Is(err, chatstore.ErrForbidden) {
		t.Fatalf("edit someone else's message: %v, want forbidden", err)
	}
	if err := f.hub.DeleteAs(ctx, testBotID, aliceMsg); !errors.Is(err, chatstore.ErrForbidden) {
		t.Fatalf("delete without manage_messages: %v, want forbidden", err)
	}
	if _, err := f.hub.EditAs(ctx, testBotID, msg.ID, ActorEdit{Content: strp("hello again")}); err != nil {
		t.Fatalf("edit own message: %v", err)
	}
	if got := messagesOfType(t, f.alice, "text_message_updated"); len(got) != 1 {
		t.Fatalf("alice got %d updates, want 1", len(got))
	}

	// Reactions are idempotent.
	for range 2 {
		if _, err := f.hub.ReactAs(ctx, testBotID, aliceMsg, "👍", true); err != nil {
			t.Fatal(err)
		}
	}
	got, _ := f.store.Get(ctx, aliceMsg)
	if len(got.Reactions) != 1 || len(got.Reactions[0].UserIDs) != 1 {
		t.Fatalf("reactions = %+v, want one from the bot", got.Reactions)
	}
	if _, err := f.hub.ReactAs(ctx, testBotID, aliceMsg, "👍", false); err != nil {
		t.Fatal(err)
	}
	if got, _ := f.store.Get(ctx, aliceMsg); len(got.Reactions) != 0 {
		t.Fatalf("reactions after removal = %+v", got.Reactions)
	}

	if err := f.hub.DeleteAs(ctx, testBotID, msg.ID); err != nil {
		t.Fatalf("delete own message: %v", err)
	}
	if got := messagesOfType(t, f.alice, "text_message_deleted"); len(got) != 1 {
		t.Fatalf("alice got %d deletes, want 1", len(got))
	}

	// Without send_messages for the bot's role, sending is refused.
	f.overwrite(f.text.ID, models.OverwriteSubjectRole, f.roleID, 0, permissions.SendMessages)
	if _, err := f.hub.SendAs(ctx, testBotID, ActorMessage{RoomID: f.text.ID, Content: "x"}); !errors.Is(err, chatstore.ErrForbidden) {
		t.Fatalf("send without send_messages: %v, want forbidden", err)
	}
	f.overwrite(f.text.ID, models.OverwriteSubjectRole, f.roleID, 0, permissions.AddReactions)
	if _, err := f.hub.ReactAs(ctx, testBotID, aliceMsg, "👍", true); !errors.Is(err, chatstore.ErrForbidden) {
		t.Fatalf("react without add_reactions: %v, want forbidden", err)
	}
}

// Bots share the users' send rate limit per channel.
func TestBotSendRateLimit(t *testing.T) {
	f := newBotFixture(t)
	ctx := context.Background()
	for i := range textSendLimit {
		if _, err := f.hub.SendAs(ctx, testBotID, ActorMessage{RoomID: f.text.ID, Content: "spam"}); err != nil {
			t.Fatalf("send %d: %v", i, err)
		}
	}
	_, err := f.hub.SendAs(ctx, testBotID, ActorMessage{RoomID: f.text.ID, Content: "spam"})
	var rl *RateLimitedError
	if !errors.As(err, &rl) || rl.RetryAfter <= 0 {
		t.Fatalf("send past the limit: %v, want rate limited", err)
	}
}

// Bots create polls through the poll rules and may close their own.
func TestBotPoll(t *testing.T) {
	f := newBotFixture(t)
	ctx := context.Background()
	if _, err := f.hub.SendAs(ctx, testBotID, ActorMessage{RoomID: f.text.ID,
		Poll: &chatstore.PollInput{Question: "Lunch?", Options: []string{"only one"}}}); !errors.Is(err, chatstore.ErrInvalid) {
		t.Fatalf("poll with one option: %v, want invalid", err)
	}
	poll, err := f.hub.SendAs(ctx, testBotID, ActorMessage{RoomID: f.text.ID,
		Poll: &chatstore.PollInput{Question: "Lunch?", Options: []string{"Pizza", "Soup"}}})
	if err != nil {
		t.Fatal(err)
	}
	drain(f.alice)
	closed, err := f.hub.ClosePollAs(ctx, testBotID, poll.ID)
	if err != nil || !closed.Poll.Closed {
		t.Fatalf("close own poll: %v, closed=%v", err, closed != nil && closed.Poll.Closed)
	}
	// The result is announced like for users.
	if got := messagesOfType(t, f.alice, "text_message_new"); len(got) != 1 {
		t.Fatalf("alice got %d new messages after the close, want the result", len(got))
	}
}

func strp(s string) *string { return &s }
