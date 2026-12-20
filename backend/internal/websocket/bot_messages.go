package websocket

import (
	"context"
	"errors"
	"fmt"
	"log"
	"time"

	"github.com/kuleshov-aleksei/orbital/internal/permissions"
	"github.com/kuleshov-aleksei/orbital/internal/service"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatmedia"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatstore"
)

// Messages and bots.
//
// Bots have no socket on this hub. They act through the bot REST API
// (internal/botapi), which calls the *As methods below: the same checks as
// the socket handlers, with the bot's permission subject. They hear about
// messages through BotEvents, and only about messages that ping them.

// Ping reasons, in the order they are chosen.
const (
	PingMention = "mention"
	PingRole    = "role"
	PingReply   = "reply"
	PingDM      = "dm"
)

// BotEvents receives the message events bots may get (the bot gateway).
type BotEvents interface {
	// MessagePing delivers a new message to a bot it pings.
	MessagePing(botID, reason string, msg *chatstore.Message)
	// MessageUpdated: a message's text was edited.
	MessageUpdated(msg *chatstore.Message)
	// MessageDeleted: a message was deleted.
	MessageDeleted(msg *chatstore.Message)
	// InteractionCreate hands a new interaction to its bot; false when the
	// bot can't get it (offline, or no interactions intent).
	InteractionCreate(ev *InteractionEvent) bool
}

// SetBotEvents connects the bot gateway.
func (h *Hub) SetBotEvents(ev BotEvents) {
	h.mu.Lock()
	h.botEvents = ev
	h.mu.Unlock()
}

func (h *Hub) botEventSink() BotEvents {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return h.botEvents
}

// botPings lists the bots a new message pings, with the reason: a mention
// in the text, a mention of the bot's own (managed) role, a reply with the
// reply ping on, or any message in a DM with the bot. Never the sender,
// never a system message, and only bots that can view the channel. Edits
// never ping (only new messages come here).
func (h *Hub) botPings(tc *TextChat, msg *chatstore.Message) map[string]string {
	ps := h.permissionService()
	if ps == nil || msg.SenderID == chatstore.SystemSenderID {
		return nil
	}
	subjects := map[string]service.Subject{}
	subject := func(id string) service.Subject {
		sub, ok := subjects[id]
		if !ok {
			sub = ps.SubjectByID(id)
			subjects[id] = sub
		}
		return sub
	}
	out := map[string]string{}
	add := func(id, reason string) {
		if _, done := out[id]; !done && id != msg.SenderID && subject(id).IsBot {
			out[id] = reason
		}
	}
	if len(msg.MentionUserIDs) > 0 {
		// mention_user_ids also holds the reply ping: the text tells them apart.
		inText, _ := chatstore.ParseMentions(msg.Content)
		for _, id := range msg.MentionUserIDs {
			if containsString(inText, id) {
				add(id, PingMention)
			}
		}
	}
	if len(msg.MentionRoleIDs) > 0 {
		for _, r := range ps.Roles() {
			if r.ManagedBy != "" && containsString(msg.MentionRoleIDs, r.ID) {
				add(r.ManagedBy, PingRole)
			}
		}
	}
	for _, id := range msg.MentionUserIDs {
		add(id, PingReply)
	}
	if tc.DMOther != nil {
		if other := tc.DMOther(msg.RoomID, msg.SenderID); other != "" {
			add(other, PingDM)
		}
	}
	for id := range out {
		if !ps.CanInRoom(subject(id), msg.RoomID, permissions.ViewRoom) {
			delete(out, id)
		}
	}
	return out
}

// pingBots delivers a new message to the bots it pings.
func (h *Hub) pingBots(tc *TextChat, msg *chatstore.Message) {
	ev := h.botEventSink()
	if ev == nil {
		return
	}
	for botID, reason := range h.botPings(tc, msg) {
		ev.MessagePing(botID, reason, msg)
	}
}

// ---- actions of an actor without a socket (bots) ---------------------------

// ErrTextUnavailable: text channels (or attachments) are disabled.
var ErrTextUnavailable = errors.New("text channels are disabled")

// RateLimitedError: the actor is going too fast; retry after RetryAfter.
type RateLimitedError struct{ RetryAfter time.Duration }

func (e *RateLimitedError) Error() string { return "rate limited" }

// missingPermission is chatstore.ErrForbidden naming the permission.
func missingPermission(name string) error {
	return fmt.Errorf("%w: missing permission %s", chatstore.ErrForbidden, name)
}

// actorSubject is the permission subject of a user id.
func actorSubject(ps *service.PermissionService, actorID string) service.Subject {
	if ps == nil {
		return service.Subject{UserID: actorID}
	}
	return ps.SubjectByID(actorID)
}

func actorCan(ps *service.PermissionService, sub service.Subject, roomID string, want permissions.Permission) bool {
	return ps == nil || ps.CanInRoom(sub, roomID, want)
}

// actorTextRoom: the room exists, is a text channel (or DM) and the actor
// can view it. Hidden channels are reported as not found.
func (h *Hub) actorTextRoom(ps *service.PermissionService, sub service.Subject, roomID string) bool {
	if roomID == "" || h.roomService == nil {
		return false
	}
	room, ok := h.roomService.GetRoom(roomID)
	return ok && room.HasChat() && actorCan(ps, sub, roomID, permissions.ViewRoom)
}

// actorMessage loads a message the actor can see.
func (h *Hub) actorMessage(ctx context.Context, tc *TextChat, ps *service.PermissionService, sub service.Subject, id string) (*chatstore.Message, error) {
	msg, err := tc.Store.Get(ctx, id)
	if err != nil {
		return nil, err
	}
	if !h.actorTextRoom(ps, sub, msg.RoomID) {
		return nil, chatstore.ErrNotFound
	}
	return msg, nil
}

// ActorMessage is a new message sent by an actor without a socket.
type ActorMessage struct {
	RoomID    string
	Content   string
	ReplyToID string
	ReplyPing bool
	// UploadIDs are the actor's own uploads (POST .../attachments).
	UploadIDs  []string
	SpoilerIDs []string
	Poll       *chatstore.PollInput
	// Interaction marks a public reply to a slash command.
	Interaction *chatstore.Interaction
	// Components: layout, buttons and media galleries. A gallery shows the
	// actor's uploads by id; they are attached to the message too.
	Components []chatstore.Component
}

// ActorEdit changes an actor's message: nil fields stay as they are; empty
// components remove them.
type ActorEdit struct {
	Content    *string
	Components *[]chatstore.Component
}

// SendAs sends a message as actorID, with the checks of text_message_send:
// the channel is visible, SendMessages (and AttachFiles with uploads), the
// per-channel rate limit, and the poll rules. Slash commands don't run:
// the text is posted as it is.
func (h *Hub) SendAs(ctx context.Context, actorID string, in ActorMessage) (*chatstore.Message, error) {
	tc := h.textChatService()
	if tc == nil {
		return nil, ErrTextUnavailable
	}
	ps := h.permissionService()
	sub := actorSubject(ps, actorID)
	if !h.actorTextRoom(ps, sub, in.RoomID) {
		return nil, chatstore.ErrNotFound
	}
	if !actorCan(ps, sub, in.RoomID, permissions.SendMessages) {
		return nil, missingPermission("send_messages")
	}
	for _, id := range chatstore.GalleryAttachmentIDs(in.Components) {
		if !containsString(in.UploadIDs, id) {
			in.UploadIDs = append(in.UploadIDs, id)
		}
	}
	if len(in.UploadIDs) > 0 && !actorCan(ps, sub, in.RoomID, permissions.AttachFiles) {
		return nil, missingPermission("attach_files")
	}
	if ok, retry := h.textLimiter.Allow(actorID+"|"+in.RoomID, textSendLimit, textSendWindow); !ok {
		return nil, &RateLimitedError{RetryAfter: retry}
	}
	poll, err := chatstore.NormalizePoll(in.Poll, tc.Store.Now())
	if err != nil {
		return nil, err
	}
	if poll != nil && len(in.UploadIDs) > 0 {
		return nil, fmt.Errorf("%w: polls can't have attachments", chatstore.ErrInvalid)
	}
	create := chatstore.CreateInput{
		RoomID: in.RoomID, SenderID: actorID, Content: in.Content,
		ReplyToID: in.ReplyToID, ReplyPing: in.ReplyPing, Poll: poll,
		Interaction: in.Interaction, Components: in.Components,
	}
	var msg *chatstore.Message
	if len(in.UploadIDs) == 0 {
		msg, err = tc.Store.Create(ctx, create)
	} else {
		if tc.Media == nil {
			return nil, ErrTextUnavailable
		}
		err = tc.Media.Attach(ctx, actorID, in.RoomID, in.UploadIDs, func(atts []chatstore.Attachment) (string, error) {
			markSpoilers(atts, in.SpoilerIDs)
			create.Attachments = atts
			m, err := tc.Store.Create(ctx, create)
			if err != nil {
				return "", err
			}
			msg = m
			return m.ID, nil
		})
		if errors.Is(err, chatmedia.ErrInvalid) {
			return nil, fmt.Errorf("%w: %s", chatstore.ErrInvalid, err.Error())
		}
		if err != nil && msg != nil {
			log.Printf("[TextChat] Failed to mark uploads attached to %s: %v", msg.ID, err)
			err = nil
		}
	}
	if err != nil {
		return nil, err
	}
	if msg.Poll != nil && msg.Poll.ClosesAtTS != nil {
		err := tc.PollDeadlines.Add(chatstore.PollDeadline{MessageID: msg.ID, RoomID: msg.RoomID, DueAtMS: *msg.Poll.ClosesAtTS})
		if err != nil {
			log.Printf("[TextChat] Failed to store the due date of poll %s: %v", msg.ID, err)
		}
	}
	h.publishNewMessage(tc, msg, "")
	return msg, nil
}

// GetAs returns a message the actor can see.
func (h *Hub) GetAs(ctx context.Context, actorID, messageID string) (*chatstore.Message, error) {
	tc := h.textChatService()
	if tc == nil {
		return nil, ErrTextUnavailable
	}
	ps := h.permissionService()
	return h.actorMessage(ctx, tc, ps, actorSubject(ps, actorID), messageID)
}

// EditAs changes the text or the components of the actor's own message
// (SendMessages, as for users). Edits never ping.
func (h *Hub) EditAs(ctx context.Context, actorID, messageID string, e ActorEdit) (*chatstore.Message, error) {
	tc := h.textChatService()
	if tc == nil {
		return nil, ErrTextUnavailable
	}
	ps := h.permissionService()
	sub := actorSubject(ps, actorID)
	current, err := h.actorMessage(ctx, tc, ps, sub, messageID)
	if err != nil {
		return nil, err
	}
	if !actorCan(ps, sub, current.RoomID, permissions.SendMessages) {
		return nil, missingPermission("send_messages")
	}
	msg, err := tc.Store.EditComponentsAs(ctx, messageID, actorID, e.Content, e.Components)
	if err != nil {
		return nil, err
	}
	h.afterEdit(tc, msg)
	return msg, nil
}

// DeleteAs deletes a message: the actor's own, or any with ManageMessages
// in its channel.
func (h *Hub) DeleteAs(ctx context.Context, actorID, messageID string) error {
	tc := h.textChatService()
	if tc == nil {
		return ErrTextUnavailable
	}
	ps := h.permissionService()
	sub := actorSubject(ps, actorID)
	if _, err := h.actorMessage(ctx, tc, ps, sub, messageID); err != nil {
		return err
	}
	msg, err := tc.Store.Delete(ctx, messageID, actorID, func(roomID string) bool {
		return actorCan(ps, sub, roomID, permissions.ManageMessages)
	})
	if err != nil {
		return err
	}
	h.afterDelete(tc, msg)
	return nil
}

// ReactAs adds (on) or removes the actor's reaction; AddReactions either
// way, as for users. Idempotent.
func (h *Hub) ReactAs(ctx context.Context, actorID, messageID, emoji string, on bool) (*chatstore.Message, error) {
	tc := h.textChatService()
	if tc == nil {
		return nil, ErrTextUnavailable
	}
	ps := h.permissionService()
	sub := actorSubject(ps, actorID)
	msg, err := h.actorMessage(ctx, tc, ps, sub, messageID)
	if err != nil {
		return nil, err
	}
	if !actorCan(ps, sub, msg.RoomID, permissions.AddReactions) {
		return nil, missingPermission("add_reactions")
	}
	if ok, retry := h.textLimiter.Allow("react|"+actorID, 10, 5*time.Second); !ok {
		return nil, &RateLimitedError{RetryAfter: retry}
	}
	updated, err := tc.Store.SetReaction(ctx, messageID, actorID, emoji, on)
	if err != nil {
		return nil, err
	}
	h.broadcastUpdated(updated)
	return updated, nil
}

// ClosePollAs ends a poll early: the actor's own, or any with
// ManageMessages. Closing a closed poll returns it unchanged.
func (h *Hub) ClosePollAs(ctx context.Context, actorID, messageID string) (*chatstore.Message, error) {
	tc := h.textChatService()
	if tc == nil {
		return nil, ErrTextUnavailable
	}
	ps := h.permissionService()
	sub := actorSubject(ps, actorID)
	if _, err := h.actorMessage(ctx, tc, ps, sub, messageID); err != nil {
		return nil, err
	}
	msg, changed, err := tc.Store.ClosePoll(ctx, messageID, actorID, func(roomID string) bool {
		return actorCan(ps, sub, roomID, permissions.ManageMessages)
	})
	if err != nil {
		return nil, err
	}
	if changed {
		if err := tc.PollDeadlines.DeleteByMessage(msg.ID); err != nil {
			log.Printf("[TextChat] Failed to drop the due date of poll %s: %v", msg.ID, err)
		}
		h.finishPoll(tc, msg)
	}
	return msg, nil
}

// MaxUploadBytes is the largest attachment accepted (0: attachments off).
func (h *Hub) MaxUploadBytes() int64 {
	tc := h.textChatService()
	if tc == nil || tc.Media == nil {
		return 0
	}
	return tc.Media.MaxUploadBytes()
}

// UploadAs stores a pending attachment for the actor, with the checks of
// POST /api/rooms/{id}/attachments: a visible text channel, SendMessages
// and AttachFiles. The actor's quota applies (the same as a user's).
func (h *Hub) UploadAs(ctx context.Context, actorID, roomID, filename string, file chatmedia.File, size int64) (*chatmedia.UploadResult, error) {
	tc := h.textChatService()
	if tc == nil || tc.Media == nil {
		return nil, ErrTextUnavailable
	}
	ps := h.permissionService()
	sub := actorSubject(ps, actorID)
	if !h.actorTextRoom(ps, sub, roomID) {
		return nil, chatstore.ErrNotFound
	}
	if !actorCan(ps, sub, roomID, permissions.SendMessages) {
		return nil, missingPermission("send_messages")
	}
	if !actorCan(ps, sub, roomID, permissions.AttachFiles) {
		return nil, missingPermission("attach_files")
	}
	return tc.Media.Upload(ctx, chatmedia.UploadInput{
		RoomID: roomID, UploaderID: actorID, Filename: filename, File: file, Size: size,
	})
}
