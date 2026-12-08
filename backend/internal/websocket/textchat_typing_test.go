package websocket

import (
	"testing"
)

func TestTypingIndicator(t *testing.T) {
	f := newTextFixture(t)
	f.alice.handleTextTyping(map[string]interface{}{"room_id": f.text.ID})
	f.alice.handleTextTyping(map[string]interface{}{"room_id": f.text.ID}) // throttled
	if got := messagesOfType(t, f.bob, "text_typing"); len(got) != 1 {
		t.Fatalf("bob got %d typing events", len(got))
	}
	if got := messagesOfType(t, f.alice, "text_typing"); len(got) != 0 {
		t.Fatal("typing echoed to the typist")
	}
	f.alice.handleTextTyping(map[string]interface{}{"room_id": f.hidden.ID})
	if got := messagesOfType(t, f.bob, "text_typing"); len(got) != 0 {
		t.Fatal("bob saw typing in a hidden channel")
	}
}

func TestTypingIndicatorRelaysPhraseIndex(t *testing.T) {
	f := newTextFixture(t)
	f.alice.handleTextTyping(map[string]interface{}{"room_id": f.text.ID, "phrase": 2})
	got := messagesOfType(t, f.bob, "text_typing")
	if len(got) != 1 {
		t.Fatalf("bob got %d typing events", len(got))
	}
	if phrase, _ := got[0].Data.(map[string]interface{})["phrase"].(float64); phrase != 2 {
		t.Fatalf("phrase = %v, want 2", got[0].Data)
	}

	// Out of range: still a typing event, without a phrase.
	f.bob.handleTextTyping(map[string]interface{}{"room_id": f.text.ID, "phrase": 99})
	got = messagesOfType(t, f.alice, "text_typing")
	if len(got) != 1 {
		t.Fatalf("alice got %d typing events", len(got))
	}
	if _, has := got[0].Data.(map[string]interface{})["phrase"]; has {
		t.Fatalf("out-of-range phrase relayed: %v", got[0].Data)
	}
}
