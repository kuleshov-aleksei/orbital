package chatactions_test

import (
	"errors"
	"strings"
	"testing"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/permissions"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatactions"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatstore"
)

func (f *fixture) hook() chatactions.Webhook {
	return chatactions.Webhook{ID: "0123456789abcdef0123456789abcdef", RoomID: f.text.ID, Name: "CI", AvatarURL: "/api/avatars/x"}
}

func TestWebhookSend(t *testing.T) {
	f := newFixture(t)
	// Members may not write here; the webhook may.
	f.overwrite(t, f.text, models.OverwriteSubjectRole, models.SystemRoleEveryone, 0, permissions.SendMessages)
	msg, err := f.SendWebhook(ctx, f.hook(), chatactions.WebhookMessage{Content: "/random 1 5", Name: "Deploy"})
	if err != nil {
		t.Fatal(err)
	}
	if msg.Command != nil || !chatstore.IsWebhookSender(msg.SenderID) || msg.Webhook.Name != "Deploy" || msg.Webhook.AvatarURL != "/api/avatars/x" {
		t.Fatalf("%+v", msg)
	}
	if len(f.rec.created) != 1 || f.rec.created[0].Message.Public().Webhook == nil {
		t.Fatal("not shown")
	}
}

func TestWebhookOnlyInTextChannels(t *testing.T) {
	f := newFixture(t)
	dm, _, err := f.dms.Open(f.ps, f.actor(aliceID), bobID, func(id string) *models.User { return &models.User{ID: id} })
	if err != nil {
		t.Fatal(err)
	}
	for name, room := range map[string]string{"voice": f.voice.ID, "deleted": "20261110145113MiTbtB", "dm": dm} {
		w := f.hook()
		w.RoomID = room
		if _, err := f.SendWebhook(ctx, w, chatactions.WebhookMessage{Content: "x"}); !errors.Is(err, chatstore.ErrNotFound) {
			t.Errorf("%s: %v", name, err)
		}
	}
}

func TestWebhookMentions(t *testing.T) {
	f := newFixture(t)
	text := "<@" + aliceID + "> <@" + botID + ">"
	w := f.hook()
	msg, err := f.SendWebhook(ctx, w, chatactions.WebhookMessage{Content: text})
	if err != nil {
		t.Fatal(err)
	}
	if len(msg.MentionUserIDs) != 0 || len(f.rec.created[0].Mentioned) != 0 {
		t.Fatal("mentions are off: nobody may be pinged")
	}
	if msg, err = f.EditWebhook(ctx, w, msg.ID, chatstore.WebhookEdit{Content: strp("again " + text)}); err != nil || len(msg.MentionUserIDs) != 0 {
		t.Fatalf("edit: %v %v", msg, err)
	}
	w.AllowMentions = true
	if _, err = f.SendWebhook(ctx, w, chatactions.WebhookMessage{Content: text}); err != nil {
		t.Fatal(err)
	}
	if got := f.rec.created[1].Mentioned; len(got) != 1 || got[0] != aliceID {
		t.Fatalf("mentioned = %v", got)
	}
	if len(f.rec.botPings) != 0 {
		t.Fatal("a webhook must never reach a bot")
	}
}

func TestWebhookEditAndDeleteOnlyItsOwn(t *testing.T) {
	f := newFixture(t)
	w := f.hook()
	mine, err := f.SendWebhook(ctx, w, chatactions.WebhookMessage{Components: []chatstore.Component{{Type: "text", Content: "running"}}})
	if err != nil {
		t.Fatal(err)
	}
	theirs := f.stored(t, chatstore.CreateInput{RoomID: f.text.ID, SenderID: aliceID, Content: "hi"})
	other := w
	other.ID = strings.Repeat("f", 32)
	for name, c := range map[string]struct {
		w  chatactions.Webhook
		id string
	}{"a member's": {w, theirs}, "another webhook's": {other, mine.ID}} {
		if _, err := f.EditWebhook(ctx, c.w, c.id, chatstore.WebhookEdit{Content: strp("x")}); !errors.Is(err, chatstore.ErrNotFound) {
			t.Errorf("edit %s: %v", name, err)
		}
		if err := f.DeleteWebhookMessage(ctx, c.w, c.id); !errors.Is(err, chatstore.ErrNotFound) {
			t.Errorf("delete %s: %v", name, err)
		}
	}
	comps := []chatstore.Component{{Type: "text", Content: "passed"}}
	got, err := f.EditWebhook(ctx, w, mine.ID, chatstore.WebhookEdit{Components: &comps})
	if err != nil || got.Components[0].Content != "passed" || got.EditedAtTS == nil {
		t.Fatalf("%+v %v", got, err)
	}
	empty := []chatstore.Component{}
	if _, err := f.EditWebhook(ctx, w, mine.ID, chatstore.WebhookEdit{Components: &empty}); !errors.Is(err, chatstore.ErrInvalid) {
		t.Fatalf("empty message: %v", err)
	}
	if err := f.DeleteWebhookMessage(ctx, w, mine.ID); err != nil || len(f.rec.deleted) != 1 {
		t.Fatalf("delete: %v", err)
	}
	// Moderators delete them like any message.
	more, _ := f.SendWebhook(ctx, w, chatactions.WebhookMessage{Content: "spam"})
	if err := f.Delete(ctx, f.actor(aliceID), more.ID); !errors.Is(err, chatstore.ErrForbidden) {
		t.Fatalf("member: %v", err)
	}
	if err := f.Delete(ctx, f.actor(adminID), more.ID); err != nil {
		t.Fatal(err)
	}
}

func TestWebhookLimitsAndComponents(t *testing.T) {
	f := newFixture(t)
	w := f.hook()
	bad := [][]chatstore.Component{
		{{Type: "row", Children: []chatstore.Component{{Type: "button", Label: "x", CustomID: "x"}}}},
		{{Type: "image", URL: "file:///etc/passwd"}},
	}
	other := w
	other.ID = strings.Repeat("a", 32)
	for i, c := range bad {
		if _, err := f.SendWebhook(ctx, other, chatactions.WebhookMessage{Components: c}); !errors.Is(err, chatstore.ErrInvalid) {
			t.Errorf("%d: %v", i, err)
		}
	}
	// Bots still can't send outside images.
	if _, err := chatstore.NormalizeComponents([]chatstore.Component{{Type: "image", URL: "https://example.com/a.png"}}, nil); err == nil {
		t.Error("image accepted outside webhooks")
	}
	// A sender can't claim one of our stored copies.
	msg, err := f.SendWebhook(ctx, other, chatactions.WebhookMessage{Components: []chatstore.Component{{Type: "image", URL: "https://example.com/a.png", ImageID: "forged"}}})
	if err != nil || msg.Components[0].ImageID != "" {
		t.Fatalf("%+v %v", msg, err)
	}
	for range chatactions.SendLimit {
		if _, err := f.SendWebhook(ctx, w, chatactions.WebhookMessage{Content: "x"}); err != nil {
			t.Fatal(err)
		}
	}
	var limited *chatactions.RateLimitedError
	if _, err := f.SendWebhook(ctx, w, chatactions.WebhookMessage{Content: "x"}); !errors.As(err, &limited) {
		t.Fatalf("%v", err)
	}
}

func TestReplyToWebhookPingsNobody(t *testing.T) {
	f := newFixture(t)
	msg, err := f.SendWebhook(ctx, f.hook(), chatactions.WebhookMessage{Content: "x"})
	if err != nil {
		t.Fatal(err)
	}
	sent, err := f.Send(ctx, f.actor(aliceID), chatactions.Message{RoomID: f.text.ID, Content: "nice", ReplyToID: msg.ID, ReplyPing: true})
	if err != nil || len(sent.Message.MentionUserIDs) != 0 {
		t.Fatalf("%+v %v", sent.Message, err)
	}
}

func TestSetWebhookImages(t *testing.T) {
	f := newFixture(t)
	const url = "https://example.com/a.png"
	img := []chatstore.Component{{Type: "container", Children: []chatstore.Component{{Type: "image", URL: url}}}}
	msg, err := f.SendWebhook(ctx, f.hook(), chatactions.WebhookMessage{Components: img})
	if err != nil {
		t.Fatal(err)
	}
	got, err := f.store.SetWebhookImages(ctx, msg.ID, map[string]chatstore.Embed{url: {ImageID: "copy", ImageWidth: 4, ImageHeight: 3}}, "/api/embeds/a/image")
	if err != nil || got.Components[0].Children[0].ImageID != "copy" || got.Webhook.AvatarURL != "/api/embeds/a/image" {
		t.Fatalf("%+v %v", got, err)
	}
	// An edit with the same picture keeps the copy.
	got, err = f.EditWebhook(ctx, f.hook(), msg.ID, chatstore.WebhookEdit{Components: &img})
	if err != nil || got.Components[0].Children[0].ImageID != "copy" {
		t.Fatalf("%+v %v", got, err)
	}
}
