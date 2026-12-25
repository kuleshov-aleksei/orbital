package websocket

import (
	"context"
	"errors"
	"testing"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatactions"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatstore"
)

func buttonRow(buttons ...chatstore.Component) chatstore.Component {
	return chatstore.Component{Type: chatstore.ComponentRow, Children: buttons}
}

func button(id string) chatstore.Component {
	return chatstore.Component{Type: chatstore.ComponentButton, Label: id, CustomID: id}
}

func (f *botFixture) click(c *Client, roomID, messageID, customID, nonce string, ephemeral bool) {
	c.handleTextInteractionComponent(map[string]any{"room_id": roomID, "message_id": messageID,
		"custom_id": customID, "nonce": nonce, "ephemeral": ephemeral})
}

// typed pops a socket's queue and keeps the messages of one type.
func typed(t *testing.T, all []models.WebSocketMessage, typ string) []map[string]any {
	t.Helper()
	var out []map[string]any
	for _, m := range all {
		if m.Type == typ {
			out = append(out, m.Data.(map[string]any))
		}
	}
	return out
}

// A click on a bot message's button reaches the bot; clicks on missing,
// disabled or link buttons, or on messages of people, never do.
func TestComponentClick(t *testing.T) {
	f := newInteractionFixture(t)
	ctx := context.Background()
	link := chatstore.Component{Type: chatstore.ComponentButton, Style: chatstore.ButtonLink, Label: "Docs", URL: "https://example.com"}
	off := button("off")
	off.Disabled = true
	msg, err := f.sendAs(testBotID, chatactions.Message{RoomID: f.text.ID, Content: "Pick",
		Components: []chatstore.Component{buttonRow(button("go"), off, link)}})
	if err != nil {
		t.Fatal(err)
	}
	// A person's message with buttons (stored directly: people can't send them).
	hm, err := f.store.Create(ctx, chatstore.CreateInput{RoomID: f.text.ID, SenderID: "alice", Content: "plain",
		Components: []chatstore.Component{buttonRow(button("go"))}})
	if err != nil {
		t.Fatal(err)
	}
	human := hm.ID
	drain(f.alice)
	drain(f.bob)

	for i, tc := range []struct{ room, msg, id string }{
		{f.text.ID, msg.ID, "nope"},
		{f.text.ID, msg.ID, "off"},
		{f.text.ID, msg.ID, ""},
		{f.text.ID, human, "go"},
		{f.hidden.ID, msg.ID, "go"},
	} {
		nonce := "x" + string(rune('a'+i))
		f.click(f.bob, tc.room, tc.msg, tc.id, nonce, false)
		expectStatus(t, f.bob, botStatusFailed, nonce)
	}
	if n := len(f.interactions()); n != 0 {
		t.Fatalf("refused clicks reached the bot %d times", n)
	}

	f.click(f.bob, f.text.ID, msg.ID, "go", "c1", false)
	got := f.interactions()
	if len(got) != 1 {
		t.Fatalf("interactions = %d", len(got))
	}
	ev := got[0]
	if ev.Type != InteractionComponent || ev.BotID != testBotID || ev.UserID != "bob" || ev.MessageID != msg.ID ||
		ev.CustomID != "go" || ev.Message == nil || ev.MessageEphemeral || ev.Command != "" {
		t.Fatalf("event %+v", ev)
	}

	// update_message edits the clicked message and settles the click.
	done := []chatstore.Component{buttonRow(chatstore.Component{Type: chatstore.ComponentButton, Label: "Done", CustomID: "go", Disabled: true})}
	text := "Picked"
	ans, err := f.hub.InteractionUpdateAs(ctx, testBotID, ev.ID, ev.Token, chatactions.Edit{Content: &text, Components: &done})
	if err != nil || ans.Message == nil || ans.Message.Content != "Picked" || !ans.Message.Components[0].Children[0].Disabled {
		t.Fatalf("update: %+v %v", ans, err)
	}
	all := drainAll(t, f.bob)
	if len(typed(t, all, "text_message_updated")) != 1 || len(typed(t, all, "text_ephemeral_dismiss")) != 1 {
		t.Fatalf("bob got %+v", all)
	}
	// The button is now disabled.
	f.click(f.bob, f.text.ID, msg.ID, "go", "c2", false)
	expectStatus(t, f.bob, botStatusFailed, "c2")
}

// update_message and defer_update answer clicks only; a refused one leaves
// the interaction open.
func TestUpdateMessageNeedsAClick(t *testing.T) {
	f := newInteractionFixture(t)
	ctx := context.Background()
	f.invoke(f.bob, "weather", "n1", map[string]any{"city": "Oslo"})
	ev := f.interactions()[0]
	text := "x"
	if _, err := f.hub.InteractionUpdateAs(ctx, testBotID, ev.ID, ev.Token, chatactions.Edit{Content: &text}); !errors.Is(err, chatstore.ErrInvalid) {
		t.Fatalf("update of a command: %v", err)
	}
	if err := f.hub.InteractionDeferUpdateAs(testBotID, ev.ID, ev.Token); !errors.Is(err, chatstore.ErrInvalid) {
		t.Fatalf("defer_update of a command: %v", err)
	}
	if _, err := f.hub.InteractionReplyAs(ctx, testBotID, ev.ID, ev.Token, InteractionReply{Content: "ok", Ephemeral: true}); err != nil {
		t.Fatalf("reply after refused updates: %v", err)
	}

	msg, err := f.sendAs(testBotID, chatactions.Message{RoomID: f.text.ID, Content: "Pick",
		Components: []chatstore.Component{buttonRow(button("go"))}})
	if err != nil {
		t.Fatal(err)
	}
	drain(f.bob)
	f.click(f.bob, f.text.ID, msg.ID, "go", "c1", false)
	ev = f.interactions()[0]
	if err := f.hub.InteractionDeferUpdateAs(testBotID, ev.ID, ev.Token); err != nil {
		t.Fatal(err)
	}
	if got := typed(t, drainAll(t, f.bob), "text_ephemeral_dismiss"); len(got) != 1 || got[0]["id"] != "c1" {
		t.Fatalf("dismiss = %+v", got)
	}
	// Follow-ups work after defer_update.
	if _, err := f.hub.FollowupAs(ctx, testBotID, ev.Token, InteractionReply{Content: "Saved"}, nil); err != nil {
		t.Fatal(err)
	}
}

// Buttons on an ephemeral answer work for the user who got it, and
// update_message replaces that line.
func TestEphemeralButtons(t *testing.T) {
	f := newInteractionFixture(t)
	ctx := context.Background()
	f.invoke(f.bob, "weather", "n1", map[string]any{"city": "Oslo"})
	ev := f.interactions()[0]
	_, err := f.hub.InteractionReplyAs(ctx, testBotID, ev.ID, ev.Token, InteractionReply{Content: "Sunny", Ephemeral: true,
		Components: []chatstore.Component{buttonRow(button("more"))}})
	if err != nil {
		t.Fatal(err)
	}
	line := ephemerals(t, f.bob)
	if len(line) != 1 || line[0]["components"] == nil {
		t.Fatalf("line %+v", line)
	}
	// Galleries need files, which ephemeral answers can't carry.
	f.invoke(f.bob, "weather", "n2", map[string]any{"city": "Oslo"})
	ev2 := f.interactions()[0]
	_, err = f.hub.InteractionReplyAs(ctx, testBotID, ev2.ID, ev2.Token, InteractionReply{Content: "x", Ephemeral: true,
		Components: []chatstore.Component{{Type: chatstore.ComponentMediaGallery, Items: []chatstore.GalleryItem{{AttachmentID: "f1"}}}}})
	if !errors.Is(err, chatstore.ErrInvalid) {
		t.Fatalf("ephemeral gallery: %v", err)
	}

	// Alice never got the line.
	f.click(f.alice, f.text.ID, "n1", "more", "a1", true)
	expectStatus(t, f.alice, botStatusFailed, "a1")

	f.click(f.bob, f.text.ID, "n1", "more", "c1", true)
	got := f.interactions()
	if len(got) != 1 || !got[0].MessageEphemeral || got[0].MessageID != "n1" || got[0].Message != nil {
		t.Fatalf("click %+v", got)
	}
	text := "Sunny all week"
	ans, err := f.hub.InteractionUpdateAs(ctx, testBotID, got[0].ID, got[0].Token, chatactions.Edit{Content: &text, Components: &[]chatstore.Component{}})
	if err != nil || ans.Ephemeral == nil || ans.Ephemeral.ID != "n1" {
		t.Fatalf("update: %+v %v", ans, err)
	}
	all := drainAll(t, f.bob)
	lines := typed(t, all, "text_ephemeral")
	if len(lines) != 1 {
		t.Fatalf("lines %+v", all)
	}
	e := lines[0]["ephemeral"].(map[string]any)
	if e["id"] != "n1" || e["content"] != text || e["components"] != nil || e["command"] != "weather" {
		t.Fatalf("updated line %+v", e)
	}
	// Without buttons left, a click is refused.
	f.click(f.bob, f.text.ID, "n1", "more", "c2", true)
	expectStatus(t, f.bob, botStatusFailed, "c2")
}

func (f *botFixture) submit(c *Client, interactionID, customID, nonce string, values map[string]string) {
	c.handleTextInteractionModal(map[string]any{"interaction_id": interactionID, "custom_id": customID,
		"nonce": nonce, "values": values})
}

func textErrors(t *testing.T, c *Client) []map[string]any {
	t.Helper()
	return typed(t, drainAll(t, c), "text_error")
}

// A bot opens a form; only the user it was opened for submits it, once,
// with valid values.
func TestModal(t *testing.T) {
	f := newInteractionFixture(t)
	f.invoke(f.bob, "weather", "n1", map[string]any{"city": "Oslo"})
	ev := f.interactions()[0]
	maxLen := 10
	if err := f.hub.InteractionModalAs(testBotID, ev.ID, ev.Token, Modal{CustomID: "form", Title: "Feedback"}); !errors.Is(err, chatstore.ErrInvalid) {
		t.Fatalf("modal without inputs: %v", err)
	}
	modal := Modal{CustomID: "form", Title: "Feedback", Inputs: []TextInput{
		{CustomID: "name", Label: "Name", Required: true, MaxLength: &maxLen},
		{CustomID: "notes", Label: "Notes", Style: TextInputParagraph},
	}}
	if err := f.hub.InteractionModalAs(testBotID, ev.ID, ev.Token, modal); err != nil {
		t.Fatal(err)
	}
	all := drainAll(t, f.bob)
	open := typed(t, all, "text_interaction_modal_open")
	if len(open) != 1 || open[0]["interaction_id"] != ev.ID || open[0]["title"] != "Feedback" || open[0]["nonce"] != "n1" {
		t.Fatalf("open = %+v", all)
	}
	if d := typed(t, all, "text_ephemeral_dismiss"); len(d) != 1 {
		t.Fatalf("the sending line stays: %+v", all)
	}

	f.submit(f.alice, ev.ID, "form", "a1", map[string]string{"name": "Al"})
	if len(textErrors(t, f.alice)) != 1 {
		t.Fatal("another user submitted the form")
	}
	for i, values := range []map[string]string{
		{"notes": "x"},
		{"name": "   "},
		{"name": "far too long a name"},
		{"name": "Bo", "extra": "x"},
	} {
		f.submit(f.bob, ev.ID, "form", "b"+string(rune('a'+i)), values)
		if len(textErrors(t, f.bob)) != 1 {
			t.Fatalf("values %v accepted", values)
		}
	}
	if len(f.interactions()) != 0 {
		t.Fatal("an invalid form reached the bot")
	}
	f.submit(f.bob, ev.ID, "form", "s1", map[string]string{"name": "  Bo\nB ", "notes": " fine \n"})
	got := f.interactions()
	if len(got) != 1 {
		t.Fatalf("submits = %d", len(got))
	}
	sub := got[0]
	if sub.Type != InteractionModalSubmit || sub.CustomID != "form" || sub.Command != "weather" ||
		sub.Values["name"] != "Bo B" || sub.Values["notes"] != "fine" || sub.UserID != "bob" {
		t.Fatalf("submit %+v", sub)
	}
	f.submit(f.bob, ev.ID, "form", "s2", map[string]string{"name": "Bo"})
	if len(textErrors(t, f.bob)) != 1 || len(f.interactions()) != 0 {
		t.Fatal("submitted twice")
	}
	if err := f.hub.InteractionModalAs(testBotID, sub.ID, sub.Token, modal); !errors.Is(err, chatstore.ErrInvalid) {
		t.Fatalf("modal from a modal submit: %v", err)
	}
	if _, err := f.hub.InteractionReplyAs(context.Background(), testBotID, sub.ID, sub.Token, InteractionReply{Content: "Thanks", Ephemeral: true}); err != nil {
		t.Fatal(err)
	}
}

func TestNormalizeModal(t *testing.T) {
	neg, big := -1, MaxInputValueRunes+1
	one := 1
	for name, m := range map[string]Modal{
		"no custom_id":   {Title: "T", Inputs: []TextInput{{CustomID: "a", Label: "A"}}},
		"no title":       {CustomID: "f", Inputs: []TextInput{{CustomID: "a", Label: "A"}}},
		"six inputs":     {CustomID: "f", Title: "T", Inputs: make([]TextInput, 6)},
		"duplicate":      {CustomID: "f", Title: "T", Inputs: []TextInput{{CustomID: "a", Label: "A"}, {CustomID: "a", Label: "B"}}},
		"no label":       {CustomID: "f", Title: "T", Inputs: []TextInput{{CustomID: "a"}}},
		"bad style":      {CustomID: "f", Title: "T", Inputs: []TextInput{{CustomID: "a", Label: "A", Style: "huge"}}},
		"negative min":   {CustomID: "f", Title: "T", Inputs: []TextInput{{CustomID: "a", Label: "A", MinLength: &neg}}},
		"max too big":    {CustomID: "f", Title: "T", Inputs: []TextInput{{CustomID: "a", Label: "A", MaxLength: &big}}},
		"value too long": {CustomID: "f", Title: "T", Inputs: []TextInput{{CustomID: "a", Label: "A", MaxLength: &one, Value: "ab"}}},
		"min above max":  {CustomID: "f", Title: "T", Inputs: []TextInput{{CustomID: "a", Label: "A", MinLength: &big, MaxLength: &one}}},
	} {
		if _, err := NormalizeModal(m); !errors.Is(err, chatstore.ErrInvalid) {
			t.Errorf("%s: %v", name, err)
		}
	}
}
