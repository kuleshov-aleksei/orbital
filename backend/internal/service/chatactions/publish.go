package chatactions

import (
	"context"
	"errors"
	"log"
	"slices"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/permissions"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatstore"
)

// What follows a stored change: who sees it, who is pinged, what bots hear.

// Ping reasons, in the order they are chosen.
const (
	PingMention = "mention"
	PingRole    = "role"
	PingReply   = "reply"
	PingDM      = "dm"
)

func logUnlessNotFound(err error, format string, args ...any) {
	if !errors.Is(err, chatstore.ErrNotFound) {
		log.Printf(format, args...)
	}
}

// publish shows a stored message, pings people and bots, and looks up its
// link previews. The message exists: a caller that gave up doesn't stop this.
func (a *Actions) publish(ctx context.Context, msg *chatstore.Message, nonce string) {
	ctx = context.WithoutCancel(ctx)
	a.deps.Delivery.NewMessage(NewMessage{
		Message: msg, Replied: a.replied(ctx, msg), Nonce: nonce, Mentioned: a.mentioned(msg),
	})
	a.tellBots(func(ev BotEvents) {
		for botID, reason := range a.botPings(msg) {
			ev.MessagePing(botID, reason, msg)
		}
	})
	if msg.Command == nil && msg.Poll == nil {
		a.deps.Previews.Schedule(msg, a.deps.Delivery.MessageUpdated)
	}
}

func (a *Actions) replied(ctx context.Context, msg *chatstore.Message) map[string]chatstore.PublicMessage {
	if msg.ReplyToID == nil {
		return nil
	}
	replied, err := a.deps.Store.Replied(ctx, msg)
	if err != nil {
		return nil
	}
	return replied
}

// showEdit shows new text to people and refreshes its link previews.
func (a *Actions) showEdit(msg *chatstore.Message) {
	a.deps.Delivery.MessageUpdated(msg)
	a.deps.Previews.Schedule(msg, a.deps.Delivery.MessageUpdated)
}

// shown shows a successful change that isn't a text edit.
func (a *Actions) shown(msg *chatstore.Message, err error) (*chatstore.Message, error) {
	if err != nil {
		return nil, err
	}
	a.deps.Delivery.MessageUpdated(msg)
	return msg, nil
}

// saveFailed takes back a change Meilisearch failed to apply, for people
// and bots alike.
func (a *Actions) saveFailed(rv chatstore.Revert) {
	if rv.Message == nil {
		a.deps.Delivery.MessageDeleted(rv.RoomID, rv.ID, a.deps.Store.NewestSeq(rv.RoomID))
		a.tellBots(func(ev BotEvents) {
			ev.MessageDeleted(&chatstore.Message{ID: rv.ID, RoomID: rv.RoomID, SenderID: rv.SenderID})
		})
	} else {
		a.deps.Delivery.MessageUpdated(rv.Message)
		a.tellBots(func(ev BotEvents) { ev.MessageUpdated(rv.Message) })
	}
	if rv.SenderID != "" {
		a.deps.Delivery.SaveFailed(rv.SenderID, rv.ID)
	}
}

// resolveMentions keeps users that exist and can view the channel, and
// roles that exist; @everyone and Guest are never mentionable.
func (a *Actions) resolveMentions(roomID string, users, roles []string) ([]string, []string) {
	keptUsers := make([]string, 0, len(users))
	for _, id := range users {
		if a.deps.UserExists != nil && !a.deps.UserExists(id) {
			continue
		}
		if a.deps.Perms.CanInRoom(a.deps.Perms.SubjectByID(id), roomID, permissions.ViewRoom) {
			keptUsers = append(keptUsers, id)
		}
	}
	known := map[string]bool{}
	for _, r := range a.deps.Perms.Roles() {
		known[r.ID] = r.ID != models.SystemRoleEveryone && r.ID != models.SystemRoleGuest
	}
	keptRoles := make([]string, 0, len(roles))
	for _, id := range roles {
		if known[id] {
			keptRoles = append(keptRoles, id)
		}
	}
	return keptUsers, keptRoles
}

// mentioned lists the people a new message pings: direct mentions
// (including the reply ping) and current members of mentioned roles, who
// can view the channel and want mention pings there. Never the sender.
func (a *Actions) mentioned(msg *chatstore.Message) []string {
	targets := map[string]bool{}
	for _, id := range msg.MentionUserIDs {
		targets[id] = true
	}
	if len(msg.MentionRoleIDs) > 0 {
		for userID, roleIDs := range a.deps.Perms.AllUserRoleIDs() {
			if slices.ContainsFunc(roleIDs, func(r string) bool { return slices.Contains(msg.MentionRoleIDs, r) }) {
				targets[userID] = true
			}
		}
	}
	// A fired reminder always pings its owner, even in a muted channel:
	// they asked for it.
	reminderFor := ""
	if msg.Command != nil && msg.Command.Name == chatstore.CommandReminder {
		reminderFor = msg.Command.ReminderFor
		targets[reminderFor] = true
	}
	// Every direct message pings the other member like a mention (badge,
	// alert, push), unless they muted the DM.
	if other := a.dmOther(msg); other != "" {
		targets[other] = true
	}
	delete(targets, msg.SenderID)
	now := a.deps.Store.Now()
	out := make([]string, 0, len(targets))
	for userID := range targets {
		sub := a.deps.Perms.SubjectByID(userID)
		// Bots get pings through the bot gateway (botPings), never as a
		// mention or push.
		if sub.IsBot || !a.deps.Perms.CanInRoom(sub, msg.RoomID, permissions.ViewRoom) {
			continue
		}
		if userID != reminderFor {
			setting, err := a.deps.Notify.Get(userID, msg.RoomID)
			if err != nil {
				log.Printf("[TextChat] Failed to load notification setting of %s: %v", userID, err)
			} else if !setting.WantsMentions(now) {
				continue
			}
		}
		out = append(out, userID)
	}
	return out
}

func (a *Actions) dmOther(msg *chatstore.Message) string {
	if a.deps.DMOther == nil {
		return ""
	}
	return a.deps.DMOther(msg.RoomID, msg.SenderID)
}

// botPings lists the bots a new message pings, with the reason: a mention
// in the text, a mention of the bot's own (managed) role, a reply with the
// reply ping on, or any message in a DM with the bot. Never the sender,
// never for a system or webhook message, and only bots that can view the channel.
func (a *Actions) botPings(msg *chatstore.Message) map[string]string {
	if msg.SenderID == chatstore.SystemSenderID || msg.Webhook != nil {
		return nil
	}
	out := map[string]string{}
	add := func(id, reason string) {
		if _, done := out[id]; done || id == msg.SenderID {
			return
		}
		if sub := a.deps.Perms.SubjectByID(id); sub.IsBot && a.deps.Perms.CanInRoom(sub, msg.RoomID, permissions.ViewRoom) {
			out[id] = reason
		}
	}
	if len(msg.MentionUserIDs) > 0 {
		// mention_user_ids also holds the reply ping: the text tells them apart.
		inText, _ := chatstore.ParseMentions(msg.Content)
		for _, id := range msg.MentionUserIDs {
			if slices.Contains(inText, id) {
				add(id, PingMention)
			}
		}
	}
	if len(msg.MentionRoleIDs) > 0 {
		for _, r := range a.deps.Perms.Roles() {
			if r.ManagedBy != "" && slices.Contains(msg.MentionRoleIDs, r.ID) {
				add(r.ManagedBy, PingRole)
			}
		}
	}
	for _, id := range msg.MentionUserIDs {
		add(id, PingReply)
	}
	if other := a.dmOther(msg); other != "" {
		add(other, PingDM)
	}
	return out
}
