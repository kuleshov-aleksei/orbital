package websocket

import (
	"errors"
	"fmt"
	"testing"

	"github.com/kuleshov-aleksei/orbital/internal/service/chatactions"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatstore"
)

// The codes and texts clients get for a refused action.
func TestRefusalsOnTheWire(t *testing.T) {
	f := newTextFixture(t)
	r := refusal{action: "text_reaction_toggle", denied: "react", tooFast: "reacting", nonce: "n1", messageID: "m1"}
	forbidden := r
	forbidden.forbidden = true
	for i, tc := range []struct {
		err        error
		r          refusal
		code, text string
		denied     bool
	}{
		{&chatactions.PermissionError{Permission: chatactions.NeedAddReactions, RoomID: f.text.ID}, r, textErrForbidden, "You don't have permission to react here", true},
		{&chatactions.PermissionError{Permission: chatactions.NeedAttachFiles, RoomID: f.text.ID}, r, textErrForbidden, "You don't have permission to attach files here", true},
		{&chatactions.PermissionError{RoomID: f.text.ID}, r, textErrForbidden, "You can't do that", true},
		{&chatactions.RateLimitedError{}, r, textErrRateLimited, "You are reacting too fast", false},
		{&chatactions.Error{Kind: chatstore.ErrNotFound, Text: "Channel not found"}, r, textErrNotFound, "Channel not found", false},
		{&chatactions.Error{Kind: chatactions.ErrFailed, Text: "Couldn't save the reminder"}, r, textErrWriteFailed, "Couldn't save the reminder", false},
		{&chatactions.Error{Kind: chatactions.ErrUnavailable, Text: "Attachments are disabled"}, r, textErrUnavailable, "Attachments are disabled", false},
		{chatactions.ErrUnavailable, r, textErrUnavailable, "Text channels are disabled", false},
		{chatstore.ErrNotFound, r, textErrNotFound, "Message not found", false},
		{chatstore.ErrForbidden, r, textErrForbidden, "You can't do that", false},
		{chatstore.ErrForbidden, forbidden, textErrForbidden, "You can't do that", true},
		{errors.New("meilisearch is down"), r, textErrUnavailable, "Chat is temporarily unavailable", false},
	} {
		f.alice.refuse(tc.err, tc.r)
		denied := false
		msg, _ := nextMessage(t, f.alice)
		if msg.Type == "permission_denied" {
			denied = true
			msg, _ = nextMessage(t, f.alice)
		}
		data := fmt.Sprint(msg.Data)
		want := fmt.Sprint(map[string]interface{}{"code": tc.code, "message": tc.text, "nonce": "n1", "message_id": "m1"})
		if msg.Type != "text_error" || data != want || denied != tc.denied {
			t.Errorf("%d: %s %s (denied %v), want %s (denied %v)", i, msg.Type, data, denied, want, tc.denied)
		}
	}
	f.alice.refuse(nil, r)
	if _, ok := nextMessage(t, f.alice); ok {
		t.Error("success was answered as a refusal")
	}
}
