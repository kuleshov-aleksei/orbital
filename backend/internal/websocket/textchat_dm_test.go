package websocket

import (
	"testing"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/service"
)

// Direct messages over the socket: events and pings reach the two members
// only; nobody else (the owner included) can post into one.
func TestDMEventsReachOnlyTheMembers(t *testing.T) {
	f := newTextFixture(t)
	dms := service.NewDirectMessageService(nil, f.hub.roomService)
	f.ps.SetDirectMessages(dms)
	f.hub.textChatService().DMOther = dms.Other
	room, _, err := dms.GetOrCreate("alice", "bob")
	if err != nil {
		t.Fatal(err)
	}
	owner := f.connect("owner")
	owner.subject = service.Subject{UserID: "owner", IsOwner: true}
	carol := f.connect("carol")

	f.send(f.alice, room.ID, "just between us")
	if msg := f.createdMessage(t, f.bob); msg["content"] != "just between us" {
		t.Fatalf("bob got %v", msg)
	}
	drain(f.alice)
	for _, c := range []*Client{owner, carol} {
		if got := messagesOfType(t, c, "text_message_new"); len(got) != 0 {
			t.Fatalf("%s received a DM message", c.userID)
		}
	}

	// The other member is pinged like a mention (badge, alert, push).
	f.send(f.alice, room.ID, "ping?")
	if n := mentionPings(t, f.bob); n != 1 {
		t.Fatalf("bob got %d pings for a DM message, want 1", n)
	}
	drain(f.alice)

	// The owner can't write into someone else's DM.
	f.send(owner, room.ID, "hello from the owner")
	if code := errorCode(t, owner); code != textErrNotFound {
		t.Fatalf("owner send into a DM: %s, want %s", code, textErrNotFound)
	}
	if got := messagesOfType(t, f.bob, "text_message_new"); len(got) != 0 {
		t.Fatal("the owner's message reached the DM")
	}

	// A block makes the DM read-only both ways.
	if err := dms.SetBlocked("bob", "alice", true); err != nil {
		t.Fatal(err)
	}
	f.send(f.alice, room.ID, "still there?")
	if code := errorCode(t, f.alice); code != textErrForbidden {
		t.Fatalf("send while blocked: %s, want %s", code, textErrForbidden)
	}
	if got := messagesOfType(t, f.bob, "text_message_new"); len(got) != 0 {
		t.Fatal("a message got through the block")
	}
	if !room.IsDM() || room.Type != models.RoomTypeDM {
		t.Fatalf("room = %+v", room)
	}
}
