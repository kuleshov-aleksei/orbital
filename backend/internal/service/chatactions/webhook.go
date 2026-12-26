package chatactions

import (
	"context"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatstore"
	"github.com/kuleshov-aleksei/orbital/internal/service/linkpreview"
)

// Webhook is a webhook acting in its channel. It is not an Actor: it has no
// account or permissions, its token (checked by the caller) is what lets it
// post, also where members may not write.
type Webhook struct {
	ID            string
	RoomID        string
	Name          string
	AvatarURL     string
	AllowMentions bool
}

// WebhookMessage is a new message of a webhook.
type WebhookMessage struct {
	Content    string
	Components []chatstore.Component
	// Name replaces the webhook's name on this message.
	Name string
	// AvatarURL is an outside picture for this message; it is copied in the
	// background and the webhook's own shows until then.
	AvatarURL string
}

// webhookRoom checks that the webhook's channel is still a text channel.
func (a *Actions) webhookRoom(w Webhook) error {
	if a == nil {
		return ErrUnavailable
	}
	if room := a.chatRoom(w.RoomID); room == nil || room.Type != models.RoomTypeText {
		return &Error{chatstore.ErrNotFound, "Channel not found"}
	}
	return nil
}

// SendWebhook posts a webhook's message, within the send limit of a member.
func (a *Actions) SendWebhook(ctx context.Context, w Webhook, in WebhookMessage) (*chatstore.Message, error) {
	if err := a.webhookRoom(w); err != nil {
		return nil, err
	}
	author := &chatstore.Webhook{ID: w.ID, Name: w.Name, AvatarURL: w.AvatarURL}
	if in.Name != "" {
		author.Name = in.Name
	}
	if err := a.allowSend(author.SenderID(), w.RoomID); err != nil {
		return nil, err
	}
	msg, err := a.deps.Store.Create(ctx, chatstore.CreateInput{
		RoomID: w.RoomID, Content: in.Content, Components: in.Components,
		Webhook: author, NoMentions: !w.AllowMentions,
	})
	if err != nil {
		return nil, err
	}
	a.publish(ctx, msg, "")
	a.copyImages(msg, in.AvatarURL)
	return msg, nil
}

// EditWebhook changes a message this webhook sent. Edits never ping.
func (a *Actions) EditWebhook(ctx context.Context, w Webhook, messageID string, e chatstore.WebhookEdit) (*chatstore.Message, error) {
	if err := a.webhookRoom(w); err != nil {
		return nil, err
	}
	if err := a.allow("webhook-edit|"+w.ID, SendLimit, SendWindow); err != nil {
		return nil, err
	}
	e.NoMentions = !w.AllowMentions
	msg, err := a.deps.Store.EditWebhook(ctx, messageID, w.ID, w.RoomID, e)
	if err != nil {
		return nil, err
	}
	a.showEdit(msg)
	a.tellBots(func(ev BotEvents) { ev.MessageUpdated(msg) })
	a.copyImages(msg, "")
	return msg, nil
}

// DeleteWebhookMessage deletes a message this webhook sent.
func (a *Actions) DeleteWebhookMessage(ctx context.Context, w Webhook, messageID string) error {
	if err := a.webhookRoom(w); err != nil {
		return err
	}
	if err := a.allow("webhook-edit|"+w.ID, SendLimit, SendWindow); err != nil {
		return err
	}
	msg, err := a.deps.Store.Get(ctx, messageID)
	if err != nil {
		return err
	}
	if msg.Webhook == nil || msg.Webhook.ID != w.ID || msg.RoomID != w.RoomID {
		return chatstore.ErrNotFound
	}
	msg, err = a.deps.Store.Delete(ctx, messageID, msg.SenderID, nil)
	if err != nil {
		return err
	}
	a.deps.Delivery.MessageDeleted(msg.RoomID, msg.ID, a.deps.Store.NewestSeq(msg.RoomID))
	a.tellBots(func(ev BotEvents) { ev.MessageDeleted(msg) })
	return nil
}

// copyImages fetches the outside pictures of a webhook's message in the
// background, so viewers never load anything from the sender's server.
func (a *Actions) copyImages(msg *chatstore.Message, avatarURL string) {
	urls := chatstore.ImageURLs(msg.Components)
	if avatarURL != "" {
		urls = append(urls, avatarURL)
	}
	a.deps.Previews.ScheduleImages(urls, func(images map[string]chatstore.Embed) {
		avatar := ""
		if e, ok := images[avatarURL]; ok {
			avatar = linkpreview.ImagePath(e.ImageID)
		}
		updated, err := a.deps.Store.SetWebhookImages(context.Background(), msg.ID, images, avatar)
		if err != nil {
			logUnlessNotFound(err, "[Webhooks] Failed to store pictures of message %s: %v", msg.ID, err)
			return
		}
		a.deps.Delivery.MessageUpdated(updated)
	})
}
