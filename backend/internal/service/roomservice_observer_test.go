package service

import (
	"strings"
	"sync"
	"testing"

	"github.com/kuleshov-aleksei/orbital/internal/models"
)

type recordObserver struct {
	mu     sync.Mutex
	events []string
	rs     *RoomService
}

func (o *recordObserver) add(e string) {
	o.mu.Lock()
	o.events = append(o.events, e)
	o.mu.Unlock()
}

// The observer runs after the lock is released: reading the service from
// it must not deadlock.
func (o *recordObserver) VoiceJoined(roomID, userID string) {
	_, _ = o.rs.GetRoom(roomID)
	o.add("join:" + userID)
}
func (o *recordObserver) VoiceLeft(roomID, userID string) { o.add("leave:" + userID) }
func (o *recordObserver) RoomsChanged() {
	_ = o.rs.GetRooms()
	o.add("rooms")
}

func (o *recordObserver) take() string {
	o.mu.Lock()
	defer o.mu.Unlock()
	out := strings.Join(o.events, ",")
	o.events = nil
	return out
}

func TestRoomObserver(t *testing.T) {
	const alice, bob = "qkUrdzLDoqslx8EEy2cM7Q==", "Zm9vYmFyYmF6cXV4MTIzNA=="
	rs := NewRoomService(nil, nil)
	o := &recordObserver{rs: rs}
	rs.SetObserver(o)

	room, err := rs.CreateRoom("hall", "", 10, models.RoomTypeVoice)
	if err != nil {
		t.Fatal(err)
	}
	if got := o.take(); got != "rooms" {
		t.Fatalf("create: %q", got)
	}
	for _, id := range []string{alice, alice, bob} { // a rejoin is not a join
		if _, _, err := rs.JoinRoom(room.ID, id, "x"); err != nil {
			t.Fatal(err)
		}
	}
	if got := o.take(); got != "join:"+alice+",join:"+bob {
		t.Fatalf("joins: %q", got)
	}
	if left, empty := rs.LeaveRoom(room.ID, alice); left == nil || left.ID != alice || empty {
		t.Fatalf("leave = %+v, empty %v", left, empty)
	}
	if left, empty := rs.LeaveRoom(room.ID, alice); left != nil || empty { // not a member any more
		t.Fatalf("second leave = %+v, empty %v", left, empty)
	}
	if got := o.take(); got != "leave:"+alice {
		t.Fatalf("leave: %q", got)
	}
	if _, err := rs.UpdateRoom(room.ID, "Hall", 0, "", ""); err != nil {
		t.Fatal(err)
	}
	if err := rs.SetPermissionsSynced(room.ID, false); err != nil {
		t.Fatal(err)
	}
	if got := o.take(); got != "rooms" {
		t.Fatalf("update: %q", got)
	}
	// Deleting reports the members' leaves, then the room change.
	if err := rs.DeleteRoom(room.ID); err != nil {
		t.Fatal(err)
	}
	if got := o.take(); got != "leave:"+bob+",rooms" {
		t.Fatalf("delete: %q", got)
	}
	if _, err := rs.UpdateRoom("missing", "x", 0, "", ""); err == nil || o.take() != "" {
		t.Fatal("a failed update must not notify")
	}
}
