package websocket

import (
	"context"
	"errors"
	"log"
	"time"
	"unicode"

	"github.com/kuleshov-aleksei/orbital/internal/permissions"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatcmd"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatstore"
)

// reminderInterval is how often due /remindme reminders are fired.
const reminderInterval = 15 * time.Second

// StartReminders runs FireReminders (and ClosePollsDue) periodically until ctx ends. Reminders
// that came due while the server was down fire on the first tick.
func (h *Hub) StartReminders(ctx context.Context) {
	go func() {
		ticker := time.NewTicker(reminderInterval)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case now := <-ticker.C:
				h.FireReminders(now)
				h.ClosePollsDue(now)
			}
		}
	}()
}

// FireReminders posts every due reminder as a system message in its
// channel: a reply to the /remindme message that mentions its owner.
func (h *Hub) FireReminders(now time.Time) {
	tc := h.textChatService()
	if tc == nil || tc.Reminders == nil || tc.Store == nil {
		return
	}
	due, err := tc.Reminders.TakeDue(now.UnixMilli())
	if err != nil {
		log.Printf("[TextChat] Failed to load due reminders: %v", err)
		return
	}
	for _, r := range due {
		if !h.reminderDeliverable(r) {
			continue
		}
		msg, err := h.postReminder(tc, r)
		if err != nil {
			// Meilisearch is down: keep the reminder for the next tick.
			log.Printf("[TextChat] Failed to post reminder %d: %v", r.ID, err)
			if err := tc.Reminders.Add(r); err != nil {
				log.Printf("[TextChat] Lost reminder %d: %v", r.ID, err)
			}
			continue
		}
		h.publishNewMessage(tc, msg, "")
	}
}

// reminderDeliverable: the channel still exists and its owner can see it.
func (h *Hub) reminderDeliverable(r chatstore.Reminder) bool {
	if h.roomService != nil {
		if room, ok := h.roomService.GetRoom(r.RoomID); !ok || !room.HasChat() {
			return false
		}
	}
	if ps := h.permissionService(); ps != nil && !ps.CanInRoom(ps.SubjectByID(r.UserID), r.RoomID, permissions.ViewRoom) {
		return false
	}
	return true
}

func (h *Hub) postReminder(tc *TextChat, r chatstore.Reminder) (*chatstore.Message, error) {
	ctx := context.Background()
	in := chatstore.CreateInput{
		RoomID:    r.RoomID,
		SenderID:  chatstore.SystemSenderID,
		Content:   "<@" + r.UserID + ">",
		ReplyToID: r.MessageID,
		ReplyPing: true,
		Command: &chatstore.Command{
			Name: chatstore.CommandReminder, ReminderFor: r.UserID,
			DueAtTS: r.DueAtMS, TZ: r.TZ, Note: r.Note,
		},
	}
	if r.Note != "" {
		in.Content += " " + r.Note
	}
	// The /remindme message is normally gone only when it was deleted (which
	// cancels the reminder); if it vanished anyway, post without the reply.
	if _, err := tc.Store.Get(ctx, r.MessageID); errors.Is(err, chatstore.ErrNotFound) {
		in.ReplyToID = ""
	}
	return tc.Store.Create(ctx, in)
}

// textReminderUpdateRequest reschedules (DueAtTS, TZ) or cancels a pending
// /remindme (docs/specs/CHAT_SYSTEM.md §7.16).
type textReminderUpdateRequest struct {
	MessageID string `json:"message_id"`
	DueAtTS   int64  `json:"due_at_ts"`
	TZ        string `json:"tz"`
	Cancel    bool   `json:"cancel"`
}

// handleTextReminderUpdate lets the owner of a pending /remindme move or
// cancel it. The reminder store is changed first, so a reminder that fires
// meanwhile is reported as fired instead of showing a date it won't keep;
// the message is updated second and the store change is undone if that fails.
func (c *Client) handleTextReminderUpdate(data interface{}) {
	tc := c.hub.textChatService()
	userID := c.identity()
	var req textReminderUpdateRequest
	if err := decodeData(data, &req); err != nil || userID == "" || req.MessageID == "" {
		return
	}
	if tc == nil || tc.Reminders == nil {
		c.sendTextError(textErrUnavailable, "Text channels are disabled", "", req.MessageID)
		return
	}
	msg, err := c.visibleMessage(tc, req.MessageID)
	if err != nil {
		c.sendStoreError(err, "", req.MessageID)
		return
	}
	if err := chatstore.CheckReminderOwner(msg, userID); err != nil {
		if errors.Is(err, chatstore.ErrForbidden) {
			sendPermissionDenied(c, "text_reminder_update", msg.RoomID)
		}
		c.sendStoreError(err, "", req.MessageID)
		return
	}
	if ok, _ := c.hub.textLimiter.Allow("reminder|"+userID, 10, 10*time.Second); !ok {
		c.sendTextError(textErrRateLimited, "You are changing reminders too fast", "", req.MessageID)
		return
	}

	change := chatstore.ReminderChange{Cancel: req.Cancel}
	var cancelled *chatstore.Reminder
	if req.Cancel {
		cancelled, err = tc.Reminders.Cancel(msg.ID)
		if err == nil && cancelled == nil {
			c.sendTextError(textErrInvalid, "This reminder already fired", "", req.MessageID)
			return
		}
	} else {
		loc, zone := chatcmd.LoadZone(req.TZ)
		if err := chatcmd.ValidateDue(time.UnixMilli(req.DueAtTS), tc.Store.Now().In(loc)); err != nil {
			c.sendTextError(textErrInvalid, capitalize(err.Error()), "", req.MessageID)
			return
		}
		change.DueAtMS, change.TZ = req.DueAtTS, zone
		var found bool
		found, err = tc.Reminders.Reschedule(msg.ID, change.DueAtMS, change.TZ)
		if err == nil && !found {
			c.sendTextError(textErrInvalid, "This reminder already fired", "", req.MessageID)
			return
		}
	}
	if err != nil {
		log.Printf("[TextChat] Failed to update the reminder of %s: %v", msg.ID, err)
		c.sendTextError(textErrWriteFailed, "Couldn't save the reminder", "", req.MessageID)
		return
	}

	updated, err := tc.Store.UpdateReminder(context.Background(), msg.ID, userID, change)
	if err != nil {
		c.undoReminderChange(tc, msg, cancelled)
		c.sendStoreError(err, "", req.MessageID)
		return
	}
	c.hub.broadcastUpdated(updated)
}

// undoReminderChange restores the store after the message update failed.
func (c *Client) undoReminderChange(tc *TextChat, msg *chatstore.Message, cancelled *chatstore.Reminder) {
	var err error
	if cancelled != nil {
		err = tc.Reminders.Add(*cancelled)
	} else {
		_, err = tc.Reminders.Reschedule(msg.ID, msg.Command.DueAtTS, msg.Command.TZ)
	}
	if err != nil {
		log.Printf("[TextChat] Failed to restore the reminder of %s: %v", msg.ID, err)
	}
}

func capitalize(s string) string {
	r := []rune(s)
	if len(r) > 0 {
		r[0] = unicode.ToUpper(r[0])
	}
	return string(r)
}
