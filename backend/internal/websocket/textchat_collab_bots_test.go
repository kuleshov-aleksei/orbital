package websocket

import "testing"

// liveEdit opens a session as alice (who seeds it) and commits text.
func (f *botFixture) liveEdit(t *testing.T, id string, texts ...string) {
	t.Helper()
	joinCollab(t, f.alice, id)
	f.alice.handleTextCollabUpdate(map[string]interface{}{"message_id": id, "update": "c2VlZA=="})
	for _, text := range texts {
		f.alice.handleTextCollabCommit(map[string]interface{}{"message_id": id, "content": text, "state": "c3RhdGU="})
	}
	drain(f.alice)
}

func (f *botFixture) expectUpdates(t *testing.T, want int) {
	t.Helper()
	f.events.mu.Lock()
	defer f.events.mu.Unlock()
	if len(f.events.updated) != want {
		t.Fatalf("bots got %d updates, want %d", len(f.events.updated), want)
	}
}

// Bots hear about a live edit once, however the session ends.
func TestCollabTellsBotsWhenSessionEnds(t *testing.T) {
	ends := map[string]func(f *botFixture, id string){
		"leave": func(f *botFixture, id string) {
			f.alice.handleTextCollabLeave(map[string]interface{}{"message_id": id})
		},
		"disconnect": func(f *botFixture, _ string) { f.hub.leaveCollabAll(f.alice) },
		"no longer a community post": func(f *botFixture, id string) {
			f.alice.handleTextCommunitySet(map[string]interface{}{"message_id": id, "community": false})
		},
	}
	for name, end := range ends {
		t.Run(name, func(t *testing.T) {
			f := newBotFixture(t)
			id := f.postCommunity(t)
			f.liveEdit(t, id, "draft one", "draft two")
			f.expectUpdates(t, 0)
			end(f, id)
			f.expectUpdates(t, 1)
			f.hub.leaveCollabAll(f.alice)
			f.expectUpdates(t, 1)
		})
	}
}

func TestCollabUnchangedTextTellsNoBots(t *testing.T) {
	f := newBotFixture(t)
	id := f.postCommunity(t)
	f.liveEdit(t, id, "typed", "draft") // typed and undone
	f.hub.leaveCollabAll(f.alice)
	f.expectUpdates(t, 0)
}

func TestCollabDeletedPostOnlyReportsDelete(t *testing.T) {
	f := newBotFixture(t)
	id := f.postCommunity(t)
	f.liveEdit(t, id, "changed")
	f.alice.handleTextMessageDelete(map[string]interface{}{"message_id": id})
	f.expectUpdates(t, 0)
	if len(f.events.deleted) != 1 {
		t.Fatalf("deletes = %v, want 1", f.events.deleted)
	}
}

// The last editor's save may finish after the session closed.
func TestCollabTellsBotsOfLateCommit(t *testing.T) {
	f := newBotFixture(t)
	id := f.postCommunity(t)
	f.liveEdit(t, id)
	s := f.hub.collab.sessions[id]
	f.hub.leaveCollabAll(f.alice)
	f.expectUpdates(t, 0)
	s.text = "stored late" // what a finishing commit records
	f.hub.tellBotsCollabEdited(s)
	f.hub.tellBotsCollabEdited(s)
	f.expectUpdates(t, 1)
}
