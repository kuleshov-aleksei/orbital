package websocket

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/permissions"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatactions"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatstore"
)

// fakeCommands is a command registry keyed by "bot|name".
type fakeCommands map[string]*models.BotCommand

func (f fakeCommands) Command(botID, name string) (*models.BotCommand, error) {
	return f[botID+"|"+name], nil
}

func float(v float64) *float64 { return &v }

func newInteractionFixture(t *testing.T) *botFixture {
	t.Helper()
	f := newBotFixture(t)
	f.hub.SetBotCommands(fakeCommands{
		testBotID + "|weather": {BotID: testBotID, Name: "weather", Description: "Weather", Options: []models.BotCommandOption{
			{Name: "city", Type: models.BotOptionString, Description: "City", Required: true},
			{Name: "days", Type: models.BotOptionInteger, Description: "Days", MinValue: float(1), MaxValue: float(7)},
			{Name: "who", Type: models.BotOptionUser, Description: "Who"},
			{Name: "where", Type: models.BotOptionChannel, Description: "Where"},
			{Name: "units", Type: models.BotOptionString, Description: "Units", Choices: []models.BotCommandChoice{
				{Name: "Metric", Value: "metric"}, {Name: "Imperial", Value: "imperial"}}},
		}},
		testBotID + "|purge": {BotID: testBotID, Name: "purge", Description: "Purge",
			DefaultPermission: uint64(permissions.ManageMessages), Options: []models.BotCommandOption{}},
	})
	return f
}

func (f *botFixture) invoke(c *Client, command, nonce string, options map[string]any) {
	c.handleTextInteractionInvoke(map[string]any{"room_id": f.text.ID, "bot_id": testBotID,
		"command": command, "options": options, "nonce": nonce})
}

// ephemerals pops the ephemeral lines a socket got.
func ephemerals(t *testing.T, c *Client) []map[string]any {
	t.Helper()
	var out []map[string]any
	for _, m := range messagesOfType(t, c, "text_ephemeral") {
		out = append(out, m.Data.(map[string]any)["ephemeral"].(map[string]any))
	}
	return out
}

func (f *botFixture) interactions() []*InteractionEvent {
	f.events.mu.Lock()
	defer f.events.mu.Unlock()
	out := f.events.interactions
	f.events.interactions = nil
	return out
}

func expectStatus(t *testing.T, c *Client, status, id string) map[string]any {
	t.Helper()
	got := ephemerals(t, c)
	if len(got) != 1 || got[0]["kind"] != ephemeralBotStatus || got[0]["status"] != status || got[0]["id"] != id {
		t.Fatalf("ephemerals = %+v, want one %s line %s", got, status, id)
	}
	return got[0]
}

// Invalid invocations never reach the bot; the user gets "failed" with why.
func TestInteractionInvokeRefusals(t *testing.T) {
	f := newInteractionFixture(t)
	cases := []struct {
		name, command string
		options       map[string]any
	}{
		{"unknown command", "nope", nil},
		{"missing required", "weather", map[string]any{}},
		{"wrong type", "weather", map[string]any{"city": 5}},
		{"out of range", "weather", map[string]any{"city": "Oslo", "days": 9}},
		{"not a whole number", "weather", map[string]any{"city": "Oslo", "days": 2.5}},
		{"not a choice", "weather", map[string]any{"city": "Oslo", "units": "kelvin"}},
		{"unknown user", "weather", map[string]any{"city": "Oslo", "who": "qkUrdzLDoqslx8EEy2cM7Q=="}},
		{"hidden channel", "weather", map[string]any{"city": "Oslo", "where": f.hidden.ID}},
		{"unknown option", "weather", map[string]any{"city": "Oslo", "color": "red"}},
		{"missing default_permission", "purge", nil},
	}
	for i, tc := range cases {
		nonce := "n" + string(rune('a'+i))
		f.invoke(f.bob, tc.command, nonce, tc.options)
		got := expectStatus(t, f.bob, botStatusFailed, nonce)
		if got["message"] == "" {
			t.Fatalf("%s: no reason", tc.name)
		}
		if n := len(f.interactions()); n != 0 {
			t.Fatalf("%s: bot got %d interactions", tc.name, n)
		}
	}

	// Without send_messages in the channel the command is refused too.
	f.overwrite(f.text.ID, models.OverwriteSubjectUser, "bob", 0, permissions.SendMessages)
	f.invoke(f.bob, "weather", "nz", map[string]any{"city": "Oslo"})
	expectStatus(t, f.bob, botStatusFailed, "nz")
	if len(f.interactions()) != 0 {
		t.Fatal("invoked without send_messages")
	}
}

// Valid options reach the bot typed and in the command's order.
func TestInteractionInvokeDelivers(t *testing.T) {
	f := newInteractionFixture(t)
	f.invoke(f.alice, "weather", "n1", map[string]any{"units": "metric", "city": "Oslo", "days": 3.0,
		"who": "bob", "where": f.hidden.ID})
	got := f.interactions()
	if len(got) != 1 {
		t.Fatalf("interactions = %d", len(got))
	}
	ev := got[0]
	if ev.UserID != "alice" || ev.RoomID != f.text.ID || ev.Command != "weather" || ev.Type != InteractionCommand ||
		ev.Token == "" || ev.ID == "" {
		t.Fatalf("event %+v", ev)
	}
	want := []InteractionOption{{"city", "string", "Oslo"}, {"days", "integer", int64(3)}, {"who", "user", "bob"},
		{"where", "channel", f.hidden.ID}, {"units", "string", "metric"}}
	if len(ev.Options) != len(want) {
		t.Fatalf("options %+v", ev.Options)
	}
	for i := range want {
		if ev.Options[i] != want[i] {
			t.Fatalf("option %d = %+v, want %+v", i, ev.Options[i], want[i])
		}
	}
	// A resend of the same nonce runs nothing twice.
	f.invoke(f.alice, "weather", "n1", map[string]any{"city": "Oslo"})
	if len(f.interactions()) != 0 {
		t.Fatal("a resend invoked again")
	}
}

// An offline bot, or one that never answers, gets the user "didn't respond";
// a late callback is refused.
func TestInteractionNoResponse(t *testing.T) {
	f := newInteractionFixture(t)
	f.events.refuse = true
	f.invoke(f.bob, "weather", "n1", map[string]any{"city": "Oslo"})
	expectStatus(t, f.bob, botStatusNoResponse, "n1")

	f.events.refuse = false
	f.hub.SetInteractionTimeout(20 * time.Millisecond)
	f.invoke(f.bob, "weather", "n2", map[string]any{"city": "Oslo"})
	ev := f.interactions()[0]
	time.Sleep(80 * time.Millisecond)
	expectStatus(t, f.bob, botStatusNoResponse, "n2")
	_, err := f.hub.InteractionReplyAs(context.Background(), testBotID, ev.ID, ev.Token, InteractionReply{Content: "late"})
	if !errors.Is(err, ErrUnknownInteraction) {
		t.Fatalf("late reply: %v", err)
	}
}

// An ephemeral reply goes to the invoking socket only and is never stored;
// the token answers once, and only for its own bot.
func TestInteractionEphemeralReply(t *testing.T) {
	f := newInteractionFixture(t)
	other := f.connect("bob") // bob's second socket
	f.invoke(f.bob, "weather", "n1", map[string]any{"city": "Oslo"})
	ev := f.interactions()[0]
	ctx := context.Background()

	if _, err := f.hub.InteractionReplyAs(ctx, "qkUrdzLDoqslx8EEy2cM7Q==", ev.ID, ev.Token, InteractionReply{Content: "x"}); !errors.Is(err, ErrUnknownInteraction) {
		t.Fatalf("another bot answered: %v", err)
	}
	if _, err := f.hub.InteractionReplyAs(ctx, testBotID, ev.ID, "wrong", InteractionReply{Content: "x"}); !errors.Is(err, ErrUnknownInteraction) {
		t.Fatalf("wrong token answered: %v", err)
	}
	ans, err := f.hub.InteractionReplyAs(ctx, testBotID, ev.ID, ev.Token, InteractionReply{Content: "Sunny, 21°", Ephemeral: true})
	if err != nil || ans.Ephemeral == nil || ans.Ephemeral.ID != "n1" {
		t.Fatalf("reply: %+v %v", ans, err)
	}
	got := ephemerals(t, f.bob)
	if len(got) != 1 || got[0]["kind"] != ephemeralBot || got[0]["content"] != "Sunny, 21°" || got[0]["id"] != "n1" ||
		got[0]["bot_id"] != testBotID {
		t.Fatalf("ephemerals = %+v", got)
	}
	if n := len(ephemerals(t, other)) + len(ephemerals(t, f.alice)); n != 0 {
		t.Fatalf("%d copies went to other sockets", n)
	}
	if msgs := len(messagesOfType(t, f.alice, "text_message_new")); msgs != 0 {
		t.Fatal("an ephemeral reply was broadcast")
	}
	page, err := f.store.History(ctx, chatstore.HistoryQuery{RoomID: f.text.ID, Limit: 50})
	if err != nil || len(page.Messages) != 0 {
		t.Fatalf("stored %d messages (%v)", len(page.Messages), err)
	}
	if _, err := f.hub.InteractionReplyAs(ctx, testBotID, ev.ID, ev.Token, InteractionReply{Content: "again"}); !errors.Is(err, ErrUnknownInteraction) {
		t.Fatalf("second callback: %v", err)
	}
	// Polls and files can't be ephemeral.
	f.invoke(f.bob, "weather", "n2", map[string]any{"city": "Oslo"})
	ev = f.interactions()[0]
	_, err = f.hub.InteractionReplyAs(ctx, testBotID, ev.ID, ev.Token, InteractionReply{Ephemeral: true,
		Poll: &chatstore.PollInput{Question: "q", Options: []string{"a", "b"}}})
	if !errors.Is(err, chatstore.ErrInvalid) {
		t.Fatalf("ephemeral poll: %v", err)
	}
}

// A public reply is the bot's message with the interaction; the user's
// pending line is dismissed.
func TestInteractionPublicReply(t *testing.T) {
	f := newInteractionFixture(t)
	f.invoke(f.bob, "weather", "n1", map[string]any{"city": "Oslo"})
	ev := f.interactions()[0]
	ans, err := f.hub.InteractionReplyAs(context.Background(), testBotID, ev.ID, ev.Token, InteractionReply{Content: "Sunny"})
	if err != nil || ans.Message == nil {
		t.Fatalf("reply: %+v %v", ans, err)
	}
	if i := ans.Message.Interaction; i == nil || i.Command != "weather" || i.UserID != "bob" || ans.Message.SenderID != testBotID {
		t.Fatalf("message %+v", ans.Message)
	}
	msg := f.createdMessage(t, f.alice)
	if msg["interaction"].(map[string]any)["user_id"] != "bob" {
		t.Fatalf("broadcast %+v", msg)
	}
	if got := messagesOfType(t, f.bob, "text_ephemeral_dismiss"); len(got) != 1 {
		t.Fatalf("dismiss = %+v", got)
	}
}

// Without send_messages the public reply fails; the bot may still answer
// ephemerally within the window.
func TestInteractionPublicReplyNeedsSendMessages(t *testing.T) {
	f := newInteractionFixture(t)
	f.overwrite(f.text.ID, models.OverwriteSubjectRole, f.roleID, 0, permissions.SendMessages)
	f.invoke(f.bob, "weather", "n1", map[string]any{"city": "Oslo"})
	ev := f.interactions()[0]
	ctx := context.Background()
	if _, err := f.hub.InteractionReplyAs(ctx, testBotID, ev.ID, ev.Token, InteractionReply{Content: "x"}); !errors.Is(err, chatstore.ErrForbidden) {
		t.Fatalf("public reply without send_messages: %v", err)
	}
	if _, err := f.hub.InteractionReplyAs(ctx, testBotID, ev.ID, ev.Token, InteractionReply{Content: "x", Ephemeral: true}); err != nil {
		t.Fatalf("ephemeral retry: %v", err)
	}
}

// Defer shows "thinking"; the first follow-up replaces it; follow-ups can
// be edited and deleted; before the callback they are refused.
func TestInteractionDeferAndFollowups(t *testing.T) {
	f := newInteractionFixture(t)
	ctx := context.Background()
	f.invoke(f.bob, "weather", "n1", map[string]any{"city": "Oslo"})
	ev := f.interactions()[0]

	if _, err := f.hub.FollowupAs(ctx, testBotID, ev.Token, InteractionReply{Content: "early"}, nil); !errors.Is(err, ErrInteractionNotAcked) {
		t.Fatalf("follow-up before the callback: %v", err)
	}
	if err := f.hub.InteractionDeferAs(testBotID, ev.ID, ev.Token, true); err != nil {
		t.Fatal(err)
	}
	expectStatus(t, f.bob, botStatusThinking, "n1")

	first, err := f.hub.FollowupAs(ctx, testBotID, ev.Token, InteractionReply{Content: "Sunny"}, nil)
	if err != nil || first.Ephemeral == nil || first.Ephemeral.ID != "n1" {
		t.Fatalf("first follow-up (ephemeral by default): %+v %v", first, err)
	}
	if got := ephemerals(t, f.bob); len(got) != 1 || got[0]["kind"] != ephemeralBot {
		t.Fatalf("ephemerals = %+v", got)
	}
	public := false
	second, err := f.hub.FollowupAs(ctx, testBotID, ev.Token, InteractionReply{Content: "Shared forecast"}, &public)
	if err != nil || second.Message == nil {
		t.Fatalf("public follow-up: %+v %v", second, err)
	}
	drain(f.alice)
	if len(messagesOfType(t, f.bob, "text_ephemeral_dismiss")) != 0 {
		t.Fatal("a later follow-up dismissed a line")
	}

	edited, err := f.hub.EditFollowupAs(ctx, testBotID, ev.Token, "n1", chatactions.Edit{Content: strp("Cloudy")})
	if err != nil || edited.Ephemeral == nil || edited.Ephemeral.Content != "Cloudy" {
		t.Fatalf("edit ephemeral: %+v %v", edited, err)
	}
	if got := ephemerals(t, f.bob); len(got) != 1 || got[0]["content"] != "Cloudy" || got[0]["id"] != "n1" {
		t.Fatalf("edited line = %+v", got)
	}
	if _, err := f.hub.EditFollowupAs(ctx, testBotID, ev.Token, second.Message.ID, chatactions.Edit{Content: strp("Shared: cloudy")}); err != nil {
		t.Fatalf("edit public: %v", err)
	}
	if err := f.hub.DeleteFollowupAs(ctx, testBotID, ev.Token, "n1"); err != nil {
		t.Fatal(err)
	}
	if got := messagesOfType(t, f.bob, "text_ephemeral_dismiss"); len(got) != 1 {
		t.Fatalf("delete ephemeral: %+v", got)
	}
	if _, err := f.hub.EditFollowupAs(ctx, testBotID, ev.Token, "someone-elses", chatactions.Edit{Content: strp("x")}); !errors.Is(err, chatstore.ErrNotFound) {
		t.Fatalf("edit of an unknown answer: %v", err)
	}
	// After 15 minutes the token is dead.
	f.hub.interactions.now = func() time.Time { return time.Now().Add(interactionTTL + time.Minute) }
	if _, err := f.hub.FollowupAs(ctx, testBotID, ev.Token, InteractionReply{Content: "late"}, nil); !errors.Is(err, ErrUnknownInteraction) {
		t.Fatalf("expired follow-up: %v", err)
	}
}
