package chatstore

import (
	"context"
	"net/url"
	"strings"
)

// Messages posted by webhooks (docs/specs/WEBHOOKS.md). A webhook is not a
// user: its name and picture are saved on every message, so old messages
// read the same after it was renamed or deleted.

// webhookSenderPrefix starts the sender_id of a webhook's messages. No user
// id and no mention token can contain a colon.
const webhookSenderPrefix = "webhook:"

const maxImageURLLen = 2048

// Webhook is the author shown on a webhook's message.
type Webhook struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	// AvatarURL is one of our own paths, or empty.
	AvatarURL string `json:"avatar_url"`
}

// SenderID is the sender_id of the webhook's messages.
func (w *Webhook) SenderID() string { return webhookSenderPrefix + w.ID }

func (w *Webhook) clone() *Webhook {
	if w == nil {
		return nil
	}
	c := *w
	return &c
}

// IsWebhookSender reports whether a sender_id is a webhook's.
func IsWebhookSender(senderID string) bool { return strings.HasPrefix(senderID, webhookSenderPrefix) }

func validImageURL(raw string) bool {
	if raw == "" || len(raw) > maxImageURLLen {
		return false
	}
	u, err := url.Parse(raw)
	return err == nil && (u.Scheme == "https" || u.Scheme == "http") && u.Host != "" && u.User == nil
}

// ComponentsText is the text of the text components, for plain-text sinks.
func ComponentsText(in []Component) string { return strings.TrimSpace(componentsSearchText(in)) }

// ImageURLs lists the image components that have no copy yet, without
// duplicates.
func ImageURLs(in []Component) []string {
	var out []string
	eachImage(in, func(c *Component) {
		if c.ImageID == "" && !contains(out, c.URL) {
			out = append(out, c.URL)
		}
	})
	return out
}

func eachImage(in []Component, fn func(c *Component)) {
	for i := range in {
		if in[i].Type == ComponentImage {
			fn(&in[i])
		}
		eachImage(in[i].Children, fn)
	}
}

// WebhookEdit changes a webhook's message: nil fields stay as they are,
// empty components remove them.
type WebhookEdit struct {
	Content    *string
	Components *[]Component
	NoMentions bool
}

// EditWebhook changes a message of this webhook. A message of anyone else,
// or in another channel, is ErrNotFound.
func (s *Service) EditWebhook(ctx context.Context, id, webhookID, roomID string, e WebhookEdit) (*Message, error) {
	return s.mutate(ctx, id, func(m *Message) (map[string]any, error) {
		if m.Webhook == nil || m.Webhook.ID != webhookID || m.RoomID != roomID {
			return nil, ErrNotFound
		}
		if e.Content == nil && e.Components == nil {
			return nil, nil
		}
		if e.Components != nil {
			comps, err := normalizeComponents(*e.Components, nil, true)
			if err != nil {
				return nil, err
			}
			keepImages(comps, m.Components)
			m.Components = comps
		}
		text := m.Content
		if e.Content != nil {
			text = *e.Content
		}
		text, err := normalizeContent(text, len(m.Components) > 0, false)
		if err != nil {
			return nil, err
		}
		now := s.opts.Now().UnixMilli()
		m.Content, m.EditedAtTS = text, &now
		m.ContentSearch = strings.TrimSpace(SearchText(text + componentsSearchText(m.Components)))
		m.MentionUserIDs, m.MentionRoleIDs = []string{}, []string{}
		if !e.NoMentions {
			m.MentionUserIDs, m.MentionRoleIDs = s.mentionsFor(m.RoomID, text, nil)
		}
		m.Embeds = keepEmbeds(m.Embeds, text)
		comps := m.Components
		if comps == nil {
			comps = []Component{}
		}
		return map[string]any{
			"content": m.Content, "content_search": m.ContentSearch, "edited_at_ts": now,
			"mention_user_ids": m.MentionUserIDs, "mention_role_ids": m.MentionRoleIDs,
			"embeds": m.Embeds, "components": comps,
		}, nil
	})
}

// keepImages reuses the copies old already has of the same pictures.
func keepImages(comps, old []Component) {
	have := map[string]Component{}
	eachImage(old, func(c *Component) {
		if c.ImageID != "" {
			have[c.URL] = *c
		}
	})
	eachImage(comps, func(c *Component) {
		if o, ok := have[c.URL]; ok {
			c.ImageID, c.Width, c.Height = o.ImageID, o.Width, o.Height
		}
	})
}

// SetWebhookImages stores the copies made of a webhook message's outside
// pictures: images by their original URL, and the author's picture (empty:
// unchanged). Pictures an edit removed meanwhile are ignored.
func (s *Service) SetWebhookImages(ctx context.Context, id string, images map[string]Embed, avatarURL string) (*Message, error) {
	return s.mutate(ctx, id, func(m *Message) (map[string]any, error) {
		if m.Webhook == nil {
			return nil, ErrNotFound
		}
		fields := map[string]any{}
		eachImage(m.Components, func(c *Component) {
			if e, ok := images[c.URL]; ok && c.ImageID == "" {
				c.ImageID, c.Width, c.Height = e.ImageID, e.ImageWidth, e.ImageHeight
				fields["components"] = m.Components
			}
		})
		if avatarURL != "" && m.Webhook.AvatarURL != avatarURL {
			m.Webhook.AvatarURL = avatarURL
			fields["webhook"] = m.Webhook
		}
		return fields, nil
	})
}
