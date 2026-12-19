package websocket

import (
	"log"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatcmd"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatstore"
)

// Ephemeral replies (docs/specs/CHAT_SYSTEM.md §7.20): a private answer to
// one command, sent to the sending socket only and never stored. The client
// shows it as "Only visible to you" until it is dismissed or the page
// reloads. Never write one to the message store or broadcast it.

// ephemeralReminder is one row of a /reminders reply.
type ephemeralReminder struct {
	MessageID string `json:"message_id"`
	DueAtTS   int64  `json:"due_at_ts"`
	TZ        string `json:"tz,omitempty"`
	Note      string `json:"note,omitempty"`
}

// sendEphemeral answers c with text_ephemeral. The reply's id is the send
// nonce, so a resend replaces the reply instead of adding another.
func (c *Client) sendEphemeral(tc *TextChat, roomID, nonce string, body map[string]any) {
	id := nonce
	if id == "" {
		id = "t" + tc.Store.Now().Format("20060102150405.000000000")
	}
	c.sendEphemeralLine(tc, roomID, id, nonce, body)
}

// sendEphemeralID sends an ephemeral line with a chosen id: a line with the
// same id replaces it on the client (bot interactions).
func (c *Client) sendEphemeralID(tc *TextChat, roomID, id string, body map[string]any) {
	c.sendEphemeralLine(tc, roomID, id, "", body)
}

func (c *Client) sendEphemeralLine(tc *TextChat, roomID, id, nonce string, body map[string]any) {
	body["id"] = id
	body["room_id"] = roomID
	body["created_at_ts"] = tc.Store.Now().UnixMilli()
	data := map[string]any{"room_id": roomID, "ephemeral": body}
	if nonce != "" {
		data["nonce"] = nonce
	}
	c.hub.trySend(c, marshalMessage(models.WebSocketMessage{Type: "text_ephemeral", Data: data}))
}

// listReminders answers /reminders with the sender's pending reminders in
// this channel, soonest first.
func (c *Client) listReminders(tc *TextChat, userID, roomID, nonce string, inv *chatcmd.Invocation) {
	if inv.Args != "" {
		c.sendTextError(textErrInvalid, chatcmd.Usage(inv.Name), nonce, "")
		return
	}
	if tc.Reminders == nil {
		c.sendTextError(textErrUnavailable, "Reminders are unavailable", nonce, "")
		return
	}
	pending, err := tc.Reminders.ListPending(userID, roomID)
	if err != nil {
		log.Printf("[TextChat] Failed to list reminders of %s: %v", userID, err)
		c.sendTextError(textErrWriteFailed, "Couldn't load your reminders", nonce, "")
		return
	}
	rows := make([]ephemeralReminder, 0, len(pending))
	for _, r := range pending {
		rows = append(rows, ephemeralReminder{MessageID: r.MessageID, DueAtTS: r.DueAtMS, TZ: r.TZ, Note: r.Note})
	}
	c.sendEphemeral(tc, roomID, nonce, map[string]any{
		"kind": chatstore.CommandReminders, "reminders": rows,
	})
}
