package websocket

import (
	"context"
	"log"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatactions"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatstore"
)

// Socket handlers of the message actions: they decode the request, run the
// action (internal/service/chatactions, which has every rule) and answer a
// refusal with text_error. The result reaches the sender like everyone else,
// through chatDelivery.

type textSendRequest struct {
	RoomID    string   `json:"room_id"`
	Content   string   `json:"content"`
	ReplyToID string   `json:"reply_to_id"`
	ReplyPing *bool    `json:"reply_ping"`
	UploadIDs []string `json:"upload_ids"`
	// SpoilerIDs is the subset of UploadIDs (images and videos) shown behind
	// a spoiler cover; other ids are ignored.
	SpoilerIDs []string `json:"spoiler_ids"`
	Nonce      string   `json:"nonce"`
	// TZ is the sender's IANA time zone, used by /remindme.
	TZ string `json:"tz"`
	// GIF is a shared third-party GIF (docs/specs/CHAT_SYSTEM.md §7.17).
	GIF *chatstore.GIF `json:"gif"`
	// Poll makes the message a poll (docs/specs/CHAT_SYSTEM.md §7.18).
	Poll *chatstore.PollInput `json:"poll"`
	// Community makes it a community post (§7.19).
	Community bool `json:"community"`
}

func (c *Client) handleTextMessageSend(data interface{}) {
	var req textSendRequest
	if err := decodeData(data, &req); err != nil || c.identity() == "" {
		return
	}
	if len(req.Nonce) > 64 {
		req.Nonce = req.Nonce[:64]
	}
	sent, err := c.hub.chatActions().Send(context.Background(), c.permSubject(), chatactions.Message{
		RoomID: req.RoomID, Content: req.Content, ReplyToID: req.ReplyToID,
		ReplyPing: req.ReplyPing == nil || *req.ReplyPing, UploadIDs: req.UploadIDs, SpoilerIDs: req.SpoilerIDs,
		Nonce: req.Nonce, TZ: req.TZ, GIF: req.GIF, Poll: req.Poll, Community: req.Community,
	})
	if err != nil {
		c.refuse(err, refusal{action: "text_message_send", denied: "send messages", tooFast: "sending messages",
			nonce: req.Nonce, messageID: sent.OriginalID})
		return
	}
	switch sent.Outcome {
	case chatactions.Resent:
		// To this client only: everyone else has the message already.
		c.hub.trySend(c, marshalMessage(models.WebSocketMessage{Type: "text_message_new",
			Data: newMessagePayload(sent.Message.PublicFor(c.identity()), sent.Replied, req.Nonce)}))
	case chatactions.Reminders:
		c.sendReminders(req.RoomID, req.Nonce, sent.Reminders)
	case chatactions.Created, chatactions.InFlight:
	}
}

type textEditRequest struct {
	MessageID string `json:"message_id"`
	Content   string `json:"content"`
}

func (c *Client) handleTextMessageEdit(data interface{}) {
	var req textEditRequest
	if err := decodeData(data, &req); err != nil || c.identity() == "" || req.MessageID == "" {
		return
	}
	_, err := c.hub.chatActions().Edit(context.Background(), c.permSubject(), req.MessageID, chatactions.Edit{Content: &req.Content})
	c.refuse(err, refusal{action: "text_message_edit", denied: "send messages", messageID: req.MessageID})
}

type textMessageRequest struct {
	MessageID string `json:"message_id"`
}

// handleTextMessageSuppressEmbeds removes a message's link previews.
func (c *Client) handleTextMessageSuppressEmbeds(data interface{}) {
	var req textMessageRequest
	if err := decodeData(data, &req); err != nil || c.identity() == "" || req.MessageID == "" {
		return
	}
	_, err := c.hub.chatActions().HidePreviews(context.Background(), c.permSubject(), req.MessageID)
	c.refuse(err, refusal{action: "text_message_suppress_embeds", forbidden: true, messageID: req.MessageID})
}

func (c *Client) handleTextMessageDelete(data interface{}) {
	var req textMessageRequest
	if err := decodeData(data, &req); err != nil || c.identity() == "" || req.MessageID == "" {
		return
	}
	err := c.hub.chatActions().Delete(context.Background(), c.permSubject(), req.MessageID)
	c.refuse(err, refusal{action: "text_message_delete", forbidden: true, messageID: req.MessageID})
}

type textReactionRequest struct {
	MessageID string `json:"message_id"`
	Emoji     string `json:"emoji"`
}

func (c *Client) handleTextReactionToggle(data interface{}) {
	var req textReactionRequest
	if err := decodeData(data, &req); err != nil || c.identity() == "" || req.MessageID == "" {
		return
	}
	_, err := c.hub.chatActions().React(context.Background(), c.permSubject(), req.MessageID, req.Emoji, chatactions.ToggleReaction)
	c.refuse(err, refusal{action: "text_reaction_toggle", denied: "react", tooFast: "reacting", messageID: req.MessageID})
}

type textPollVoteRequest struct {
	MessageID string   `json:"message_id"`
	OptionIDs []string `json:"option_ids"`
}

// handleTextPollVote replaces the sender's vote; no options retracts it.
func (c *Client) handleTextPollVote(data interface{}) {
	var req textPollVoteRequest
	if err := decodeData(data, &req); err != nil || c.identity() == "" || req.MessageID == "" {
		return
	}
	_, err := c.hub.chatActions().Vote(context.Background(), c.permSubject(), req.MessageID, req.OptionIDs)
	c.refuse(err, refusal{action: "text_poll_vote", denied: "vote", tooFast: "voting", messageID: req.MessageID})
}

// handleTextPollClose ends a poll early.
func (c *Client) handleTextPollClose(data interface{}) {
	var req textMessageRequest
	if err := decodeData(data, &req); err != nil || c.identity() == "" || req.MessageID == "" {
		return
	}
	_, err := c.hub.chatActions().ClosePoll(context.Background(), c.permSubject(), req.MessageID)
	c.refuse(err, refusal{action: "text_poll_close", forbidden: true, messageID: req.MessageID})
}

type textPinRequest struct {
	MessageID string `json:"message_id"`
	Pinned    bool   `json:"pinned"`
}

func (c *Client) handleTextPin(data interface{}) {
	var req textPinRequest
	if err := decodeData(data, &req); err != nil || c.identity() == "" || req.MessageID == "" {
		return
	}
	_, err := c.hub.chatActions().Pin(context.Background(), c.permSubject(), req.MessageID, req.Pinned)
	c.refuse(err, refusal{action: "text_pin", denied: "pin messages", messageID: req.MessageID})
}

// textReminderUpdateRequest reschedules (DueAtTS, TZ) or cancels a pending
// /remindme (docs/specs/CHAT_SYSTEM.md §7.16).
type textReminderUpdateRequest struct {
	MessageID string `json:"message_id"`
	DueAtTS   int64  `json:"due_at_ts"`
	TZ        string `json:"tz"`
	Cancel    bool   `json:"cancel"`
}

func (c *Client) handleTextReminderUpdate(data interface{}) {
	var req textReminderUpdateRequest
	if err := decodeData(data, &req); err != nil || c.identity() == "" || req.MessageID == "" {
		return
	}
	_, err := c.hub.chatActions().UpdateReminder(context.Background(), c.permSubject(), req.MessageID,
		chatactions.ReminderUpdate{DueAtMS: req.DueAtTS, TZ: req.TZ, Cancel: req.Cancel})
	c.refuse(err, refusal{action: "text_reminder_update", tooFast: "changing reminders", messageID: req.MessageID})
}

type textCommunitySetRequest struct {
	MessageID string `json:"message_id"`
	Community bool   `json:"community"`
}

// handleTextCommunitySet turns a message into a community post or back.
func (c *Client) handleTextCommunitySet(data interface{}) {
	var req textCommunitySetRequest
	if err := decodeData(data, &req); err != nil || c.identity() == "" || req.MessageID == "" {
		return
	}
	_, err := c.hub.chatActions().SetCommunity(context.Background(), c.permSubject(), req.MessageID, req.Community)
	c.refuse(err, refusal{action: "text_community_set", denied: "send messages", messageID: req.MessageID})
}

type textCommunityEditorsRequest struct {
	MessageID string   `json:"message_id"`
	UserIDs   []string `json:"user_ids"`
	RoleIDs   []string `json:"role_ids"`
}

// handleTextCommunityEditors replaces who may edit a community post.
func (c *Client) handleTextCommunityEditors(data interface{}) {
	var req textCommunityEditorsRequest
	if err := decodeData(data, &req); err != nil || c.identity() == "" || req.MessageID == "" {
		return
	}
	_, err := c.hub.chatActions().SetEditors(context.Background(), c.permSubject(), req.MessageID, req.UserIDs, req.RoleIDs)
	c.refuse(err, refusal{action: "text_community_editors", messageID: req.MessageID})
}

type textReadRequest struct {
	RoomID string `json:"room_id"`
	Seq    int64  `json:"seq"`
}

func (c *Client) handleTextChannelRead(data interface{}) {
	tc := c.hub.textChatService()
	userID := c.identity()
	var req textReadRequest
	if err := decodeData(data, &req); err != nil || userID == "" || tc == nil || req.Seq <= 0 {
		return
	}
	if !c.canViewChat(req.RoomID) {
		return
	}
	// Never record a position beyond the newest message.
	if newest := tc.Store.NewestSeq(req.RoomID); req.Seq > newest {
		req.Seq = newest
	}
	if req.Seq <= 0 {
		return
	}
	stored, err := tc.ReadState.Advance(userID, req.RoomID, req.Seq)
	if err != nil {
		log.Printf("[TextChat] Failed to store read state for %s in %s: %v", userID, req.RoomID, err)
		return
	}
	// Reading the channel anywhere ends its push summaries and removes its
	// conversation notification from the phones. Only from a session the user
	// is looking at: a hidden or idle one (an Android WebView behind the lock
	// screen, an idle desktop) still gets the live message that caused the
	// push, and must not remove that push a second later.
	c.mu.RLock()
	inactive := c.inactive
	c.mu.RUnlock()
	if !inactive {
		c.hub.pushRead(tc, userID, req.RoomID)
	}
	c.hub.sendTextToUser(userID, models.WebSocketMessage{
		Type: "text_read_state",
		Data: map[string]any{"room_id": req.RoomID, "last_read_seq": stored},
	})
}
