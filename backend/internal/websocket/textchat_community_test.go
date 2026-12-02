package websocket

import (
	"context"
	"fmt"
	"slices"
	"testing"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/permissions"
	"github.com/kuleshov-aleksei/orbital/internal/service"
)

func (f *textFixture) postCommunity(t *testing.T) string {
	t.Helper()
	f.nonceSeq++
	f.alice.handleTextMessageSend(map[string]interface{}{
		"room_id": f.text.ID, "content": "draft", "community": true, "nonce": fmt.Sprintf("c%d", f.nonceSeq),
	})
	got := messagesOfType(t, f.alice, "text_message_new")
	if len(got) != 1 {
		t.Fatal("community post not created")
	}
	msg := got[0].Data.(map[string]interface{})["message"].(map[string]interface{})
	if msg["community"] != true {
		t.Fatalf("community flag missing: %v", msg)
	}
	drain(f.bob)
	return msg["id"].(string)
}

func (f *textFixture) grant(t *testing.T, messageID string, users, roles []string) {
	t.Helper()
	f.alice.handleTextCommunityEditors(map[string]interface{}{"message_id": messageID, "user_ids": users, "role_ids": roles})
	if got := messagesOfType(t, f.alice, "text_message_updated"); len(got) != 1 {
		t.Fatalf("grant not applied (%d updates)", len(got))
	}
	drain(f.bob)
}

func TestCommunityEditNeedsGrant(t *testing.T) {
	f := newTextFixture(t)
	id := f.postCommunity(t)

	f.bob.handleTextMessageEdit(map[string]interface{}{"message_id": id, "content": "hijack"})
	if code := errorCode(t, f.bob); code != textErrForbidden {
		t.Fatalf("edit without grant: %s", code)
	}
	f.bob.handleTextCollabJoin(map[string]interface{}{"message_id": id})
	if code := errorCode(t, f.bob); code != textErrForbidden {
		t.Fatalf("join without grant: %s", code)
	}
	// Only the author manages grants.
	f.bob.handleTextCommunityEditors(map[string]interface{}{"message_id": id, "user_ids": []string{"bob"}})
	if code := errorCode(t, f.bob); code != textErrForbidden {
		t.Fatalf("grant by a non-author: %s", code)
	}

	f.grant(t, id, []string{"bob", "ghost"}, nil)
	msg, _ := f.store.Get(context.Background(), id)
	if !slices.Equal(msg.EditorUserIDs, []string{"bob"}) {
		t.Fatalf("editors = %v, want unknown users dropped", msg.EditorUserIDs)
	}
	f.bob.handleTextMessageEdit(map[string]interface{}{"message_id": id, "content": "improved"})
	msg, _ = f.store.Get(context.Background(), id)
	if msg.Content != "improved" || !slices.Equal(msg.CoAuthorIDs, []string{"bob"}) {
		t.Fatalf("after granted edit: %q, co-authors %v", msg.Content, msg.CoAuthorIDs)
	}
}

func TestCommunityRoleGrant(t *testing.T) {
	f := newTextFixture(t)
	name := "Writers"
	role, err := f.ps.CreateRole(ownerSubject, service.RoleInput{Name: &name})
	if err != nil {
		t.Fatal(err)
	}
	id := f.postCommunity(t)
	f.grant(t, id, nil, []string{role.ID, models.SystemRoleEveryone})
	msg, _ := f.store.Get(context.Background(), id)
	if !slices.Equal(msg.EditorRoleIDs, []string{role.ID}) {
		t.Fatalf("role editors = %v, want @everyone dropped", msg.EditorRoleIDs)
	}

	f.bob.handleTextMessageEdit(map[string]interface{}{"message_id": id, "content": "x"})
	if code := errorCode(t, f.bob); code != textErrForbidden {
		t.Fatalf("edit before getting the role: %s", code)
	}
	if _, err := f.ps.SetUserRoles(ownerSubject, "bob", []string{role.ID}); err != nil {
		t.Fatal(err)
	}
	drain(f.bob)
	f.bob.handleTextMessageEdit(map[string]interface{}{"message_id": id, "content": "by role"})
	if msg, _ := f.store.Get(context.Background(), id); msg.Content != "by role" {
		t.Fatalf("edit with the role: %q", msg.Content)
	}
}

func TestCommunityEditNeedsSendMessages(t *testing.T) {
	f := newTextFixture(t)
	id := f.postCommunity(t)
	f.grant(t, id, []string{"bob"}, nil)
	f.overwrite(f.text.ID, models.OverwriteSubjectUser, "bob", 0, permissions.SendMessages)
	f.bob.handleTextCollabJoin(map[string]interface{}{"message_id": id})
	if code := errorCode(t, f.bob); code != textErrForbidden {
		t.Fatalf("join without send_messages: %s", code)
	}
}

func joinCollab(t *testing.T, c *Client, id string) map[string]interface{} {
	t.Helper()
	c.handleTextCollabJoin(map[string]interface{}{"message_id": id})
	got := messagesOfType(t, c, "text_collab_state")
	if len(got) != 1 {
		t.Fatalf("no text_collab_state for %s", c.userID)
	}
	return got[0].Data.(map[string]interface{})
}

func TestCollabSeedsOnceAndRelays(t *testing.T) {
	f := newTextFixture(t)
	id := f.postCommunity(t)
	f.grant(t, id, []string{"bob"}, nil)

	if st := joinCollab(t, f.alice, id); st["seed"] != true {
		t.Fatal("first joiner must seed")
	}
	if st := joinCollab(t, f.bob, id); st["seed"] != false {
		t.Fatal("second joiner must not seed")
	}
	drain(f.alice)

	f.alice.handleTextCollabUpdate(map[string]interface{}{"message_id": id, "update": "c2VlZA=="})
	if got := messagesOfType(t, f.alice, "text_collab_update"); len(got) != 0 {
		t.Fatal("update echoed back to its sender")
	}
	got := messagesOfType(t, f.bob, "text_collab_update")
	if len(got) != 1 || got[0].Data.(map[string]interface{})["update"] != "c2VlZA==" {
		t.Fatalf("relay to bob: %v", got)
	}
	f.bob.handleTextCollabUpdate(map[string]interface{}{"message_id": id, "update": "Ym9i"})
	drain(f.alice)

	// A late joiner gets the log.
	late := f.connect("bob")
	st := joinCollab(t, late, id)
	if updates := st["updates"].([]interface{}); len(updates) != 2 || st["seed"] != false {
		t.Fatalf("late joiner state: %v", st)
	}

	// A plain edit while the session is open is refused.
	f.alice.handleTextMessageEdit(map[string]interface{}{"message_id": id, "content": "plain"})
	if code := errorCode(t, f.alice); code != textErrInvalid {
		t.Fatalf("plain edit during session: %s", code)
	}

	// The commit stores the text and credits both contributors.
	f.alice.handleTextCollabCommit(map[string]interface{}{"message_id": id, "content": "draft, together", "state": "c3RhdGU="})
	if got := messagesOfType(t, f.alice, "text_collab_committed"); len(got) != 1 {
		t.Fatal("commit not acknowledged")
	}
	msg, _ := f.store.Get(context.Background(), id)
	if msg.Content != "draft, together" || !slices.Equal(msg.CoAuthorIDs, []string{"bob"}) {
		t.Fatalf("after commit: %q, co-authors %v", msg.Content, msg.CoAuthorIDs)
	}
	// The commit state heals the other participants.
	if got := messagesOfType(t, f.bob, "text_collab_update"); len(got) != 1 {
		t.Fatalf("commit state relayed %d times", len(got))
	}
}

func TestCollabSeedHandOver(t *testing.T) {
	f := newTextFixture(t)
	id := f.postCommunity(t)
	f.grant(t, id, []string{"bob"}, nil)
	joinCollab(t, f.alice, id)
	joinCollab(t, f.bob, id)
	f.alice.handleTextCollabLeave(map[string]interface{}{"message_id": id})
	got := messagesOfType(t, f.bob, "text_collab_state")
	if len(got) != 1 || got[0].Data.(map[string]interface{})["seed"] != true {
		t.Fatalf("seed not handed over: %v", got)
	}
}

func TestCollabRevokeClosesSession(t *testing.T) {
	f := newTextFixture(t)
	id := f.postCommunity(t)
	f.grant(t, id, []string{"bob"}, nil)
	joinCollab(t, f.alice, id)
	joinCollab(t, f.bob, id)
	drain(f.alice)

	f.grant(t, id, nil, nil) // drains bob: check the store side via a new update
	f.bob.handleTextCollabUpdate(map[string]interface{}{"message_id": id, "update": "eA=="})
	closed := messagesOfType(t, f.bob, "text_collab_closed")
	if len(closed) != 1 {
		t.Fatalf("revoked editor still in the session (%d closed)", len(closed))
	}
	if got := messagesOfType(t, f.alice, "text_collab_update"); len(got) != 0 {
		t.Fatal("update of a revoked editor was relayed")
	}
}

func TestCollabRevokeNotifiesEditor(t *testing.T) {
	f := newTextFixture(t)
	id := f.postCommunity(t)
	f.grant(t, id, []string{"bob"}, nil)
	joinCollab(t, f.bob, id)
	f.alice.handleTextCommunityEditors(map[string]interface{}{"message_id": id, "user_ids": []string{}})
	closed := messagesOfType(t, f.bob, "text_collab_closed")
	if len(closed) != 1 || closed[0].Data.(map[string]interface{})["reason"] != "access_revoked" {
		t.Fatalf("closed = %v", closed)
	}
}

func TestCollabClosedOnDelete(t *testing.T) {
	f := newTextFixture(t)
	id := f.postCommunity(t)
	f.grant(t, id, []string{"bob"}, nil)
	joinCollab(t, f.bob, id)
	f.alice.handleTextMessageDelete(map[string]interface{}{"message_id": id})
	if closed := messagesOfType(t, f.bob, "text_collab_closed"); len(closed) != 1 {
		t.Fatal("session not closed on delete")
	}
	if f.hub.collabActive(id) {
		t.Fatal("session still open")
	}
}

func TestCollabLeaveOnDisconnect(t *testing.T) {
	f := newTextFixture(t)
	id := f.postCommunity(t)
	joinCollab(t, f.alice, id)
	f.hub.leaveCollabAll(f.alice)
	if f.hub.collabActive(id) {
		t.Fatal("empty session kept")
	}
}

// A second editor who joins before the seed arrived waits: they can't send
// changes or commit a document that lacks the post's text.
func TestCollabWaitsForSeed(t *testing.T) {
	f := newTextFixture(t)
	id := f.postCommunity(t)
	f.grant(t, id, []string{"bob"}, nil)

	joinCollab(t, f.alice, id) // seeder, hasn't sent the seed yet
	st := joinCollab(t, f.bob, id)
	if st["seed"] != false || st["seeded"] != false {
		t.Fatalf("second joiner before the seed: %v", st)
	}
	drain(f.alice)

	f.bob.handleTextCollabUpdate(map[string]interface{}{"message_id": id, "update": "eA=="})
	if code := errorCode(t, f.bob); code != textErrInvalid {
		t.Fatalf("update before the seed: %s", code)
	}
	if got := messagesOfType(t, f.alice, "text_collab_update"); len(got) != 0 {
		t.Fatal("an unseeded change was relayed")
	}
	f.bob.handleTextCollabCommit(map[string]interface{}{"message_id": id, "content": "only mine", "state": "eA=="})
	if code := errorCode(t, f.bob); code != textErrInvalid {
		t.Fatalf("commit before the seed: %s", code)
	}
	if msg, _ := f.store.Get(context.Background(), id); msg.Content != "draft" {
		t.Fatalf("post overwritten before the seed: %q", msg.Content)
	}

	// The seed arrives: bob gets it and may edit.
	f.alice.handleTextCollabUpdate(map[string]interface{}{"message_id": id, "update": "c2VlZA=="})
	if got := messagesOfType(t, f.bob, "text_collab_update"); len(got) != 1 {
		t.Fatalf("seed relayed %d times", len(got))
	}
	f.bob.handleTextCollabUpdate(map[string]interface{}{"message_id": id, "update": "eA=="})
	if got := messagesOfType(t, f.alice, "text_collab_update"); len(got) != 1 {
		t.Fatal("bob's change after the seed was not relayed")
	}
	if st := joinCollab(t, f.connect("bob"), id); st["seeded"] != true {
		t.Fatalf("late joiner after the seed: %v", st)
	}
}

// Seeding is not editing: a granted editor who only opened the editor
// first is not credited.
func TestCollabSeedCreditsNobody(t *testing.T) {
	f := newTextFixture(t)
	id := f.postCommunity(t)
	f.grant(t, id, []string{"bob"}, nil)
	joinCollab(t, f.bob, id)
	f.bob.handleTextCollabUpdate(map[string]interface{}{"message_id": id, "update": "c2VlZA=="})
	joinCollab(t, f.alice, id)
	f.alice.handleTextCollabUpdate(map[string]interface{}{"message_id": id, "update": "YQ=="})
	f.alice.handleTextCollabCommit(map[string]interface{}{"message_id": id, "content": "draft!", "state": "YQ=="})
	if msg, _ := f.store.Get(context.Background(), id); len(msg.CoAuthorIDs) != 0 {
		t.Fatalf("seeding credited %v", msg.CoAuthorIDs)
	}
}

// A typist who leaves before saving makes the others save their change.
func TestCollabLeavingContributorTriggersSave(t *testing.T) {
	f := newTextFixture(t)
	id := f.postCommunity(t)
	f.grant(t, id, []string{"bob"}, nil)
	joinCollab(t, f.alice, id)
	f.alice.handleTextCollabUpdate(map[string]interface{}{"message_id": id, "update": "c2VlZA=="})
	joinCollab(t, f.bob, id)
	drain(f.alice)

	// bob types and drops before his debounced save.
	f.bob.handleTextCollabUpdate(map[string]interface{}{"message_id": id, "update": "Ym9i"})
	drain(f.alice)
	f.hub.leaveCollabAll(f.bob)
	if got := messagesOfType(t, f.alice, "text_collab_commit_needed"); len(got) != 1 {
		t.Fatalf("remaining editor asked to save %d times", len(got))
	}
}

func TestCollabLeavingReaderDoesNotTriggerSave(t *testing.T) {
	f := newTextFixture(t)
	id := f.postCommunity(t)
	f.grant(t, id, []string{"bob"}, nil)
	joinCollab(t, f.alice, id)
	f.alice.handleTextCollabUpdate(map[string]interface{}{"message_id": id, "update": "c2VlZA=="})
	f.alice.handleTextCollabCommit(map[string]interface{}{"message_id": id, "content": "draft", "state": "c2VlZA=="})
	joinCollab(t, f.bob, id)
	drain(f.alice)
	f.hub.leaveCollabAll(f.bob)
	if got := messagesOfType(t, f.alice, "text_collab_commit_needed"); len(got) != 0 {
		t.Fatal("a reader leaving asked for a save")
	}
}

// Each new session is a new document lineage; the handover carries the
// stored text.
func TestCollabSessionIDs(t *testing.T) {
	f := newTextFixture(t)
	id := f.postCommunity(t)
	f.grant(t, id, []string{"bob"}, nil)
	first := joinCollab(t, f.alice, id)["session_id"]
	if second := joinCollab(t, f.bob, id)["session_id"]; second != first {
		t.Fatalf("same session, different ids: %v %v", first, second)
	}
	f.alice.handleTextCollabLeave(map[string]interface{}{"message_id": id})
	handover := messagesOfType(t, f.bob, "text_collab_state")
	if len(handover) != 1 {
		t.Fatal("no seed handover")
	}
	data := handover[0].Data.(map[string]interface{})
	if data["session_id"] != first || data["content"] != "draft" || data["seed"] != true {
		t.Fatalf("handover = %v", data)
	}
	f.bob.handleTextCollabLeave(map[string]interface{}{"message_id": id})
	if third := joinCollab(t, f.alice, id)["session_id"]; third == first || third == "" {
		t.Fatalf("a new session reused id %v", third)
	}
}

// Saving text that is already stored acks without a broadcast.
func TestCollabUnchangedCommitIsQuiet(t *testing.T) {
	f := newTextFixture(t)
	id := f.postCommunity(t)
	joinCollab(t, f.alice, id)
	f.alice.handleTextCollabUpdate(map[string]interface{}{"message_id": id, "update": "c2VlZA=="})
	f.alice.handleTextCollabCommit(map[string]interface{}{"message_id": id, "content": "changed", "state": "c2VlZA=="})
	drain(f.alice)
	drain(f.bob)
	f.alice.handleTextCollabCommit(map[string]interface{}{"message_id": id, "content": "changed", "state": "c2VlZA=="})
	if got := messagesOfType(t, f.alice, "text_collab_committed"); len(got) != 1 {
		t.Fatal("repeated commit not acknowledged")
	}
	if got := messagesOfType(t, f.bob, "text_message_updated"); len(got) != 0 {
		t.Fatal("repeated commit broadcast an update")
	}
}
