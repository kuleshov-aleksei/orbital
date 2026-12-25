package websocket

import (
	"testing"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/permissions"
)

func TestReactionToggle(t *testing.T) {
	f := newTextFixture(t)
	id := f.postAs(t, f.alice, "react to me")
	f.bob.handleTextReactionToggle(map[string]interface{}{"message_id": id, "emoji": "👍"})
	got := messagesOfType(t, f.alice, "text_message_updated")
	if len(got) != 1 {
		t.Fatalf("alice got %d updates", len(got))
	}
	reactions := got[0].Data.(map[string]interface{})["message"].(map[string]interface{})["reactions"].([]interface{})
	if len(reactions) != 1 {
		t.Fatalf("reactions = %v", reactions)
	}
	drain(f.bob)
	f.bob.handleTextReactionToggle(map[string]interface{}{"message_id": id, "emoji": "not an emoji"})
	if code := errorCode(t, f.bob); code != textErrInvalid {
		t.Fatalf("bad emoji code = %s", code)
	}
}

// A read-only channel (SendMessages denied) still allows reacting.
func TestReactionInReadOnlyChannel(t *testing.T) {
	f := newTextFixture(t)
	id := f.postAs(t, f.alice, "announcement")
	f.overwrite(f.text.ID, models.OverwriteSubjectUser, "bob", 0, permissions.SendMessages)
	f.bob.handleTextReactionToggle(map[string]interface{}{"message_id": id, "emoji": "👍"})
	if got := messagesOfType(t, f.alice, "text_message_updated"); len(got) != 1 {
		t.Fatalf("alice got %d updates, want the reaction", len(got))
	}
}
