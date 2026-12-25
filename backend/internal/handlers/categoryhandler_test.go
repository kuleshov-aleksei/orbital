package handlers

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	gorilla "github.com/gorilla/websocket"
	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/permissions"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatstore"
)

func (f *textHandlerFixture) newCategoryWith(t *testing.T, roomType string) (*models.Category, *models.Room) {
	t.Helper()
	cat, err := f.cats.CreateCategory("Projects")
	if err != nil {
		t.Fatal(err)
	}
	room, err := f.rooms.CreateRoom("inner", cat.ID, 5, roomType)
	if err != nil {
		t.Fatal(err)
	}
	return cat, room
}

func (f *textHandlerFixture) deleteCategory(t *testing.T, as, categoryID string, req models.DeleteCategoryRequest) (int, string) {
	t.Helper()
	rec := f.do(t, as, f.category.DeleteCategory, http.MethodDelete, map[string]string{"id": categoryID}, req)
	return rec.Code, rec.Body.String()
}

func (f *textHandlerFixture) roomMessages(t *testing.T, roomID string) int {
	t.Helper()
	page, err := f.store.History(context.Background(), chatstore.HistoryQuery{RoomID: roomID, Limit: 10})
	if err != nil {
		t.Fatal(err)
	}
	return len(page.Messages)
}

func (f *textHandlerFixture) rowsFor(t *testing.T, table, roomID string) int {
	t.Helper()
	var n int
	if err := f.db.QueryRow(`SELECT COUNT(*) FROM `+table+` WHERE room_id = ?`, roomID).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

// Deleting a category with its rooms leaves nothing of a text channel behind.
func TestDeleteCategoryRemovesTextChannelData(t *testing.T) {
	f := newTextHandlerFixture(t)
	cat, room := f.newCategoryWith(t, models.RoomTypeText)
	m := f.post(t, room, "secret plans")
	if _, err := f.readState.Advance("user", room.ID, m.Seq); err != nil {
		t.Fatal(err)
	}
	if f.rowsFor(t, "text_read_state", room.ID) != 1 {
		t.Fatal("setup: no read state")
	}

	if code, body := f.deleteCategory(t, "mod", cat.ID, models.DeleteCategoryRequest{DeleteRooms: true}); code != http.StatusOK {
		t.Fatalf("delete: %d %s", code, body)
	}
	if _, ok := f.rooms.GetRoom(room.ID); ok {
		t.Fatal("the room still exists")
	}
	if n := f.roomMessages(t, room.ID); n != 0 {
		t.Errorf("%d messages left", n)
	}
	if n := f.rowsFor(t, "text_read_state", room.ID); n != 0 {
		t.Errorf("%d read states left", n)
	}
}

// One room the actor may not delete protects the whole category, and the
// answer doesn't give away a hidden room.
func TestDeleteCategoryRefusedForProtectedRoom(t *testing.T) {
	f := newTextHandlerFixture(t)
	cat, room := f.newCategoryWith(t, models.RoomTypeText)
	hidden, err := f.rooms.CreateRoom("board-only", cat.ID, 5, models.RoomTypeText)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.ps.SetOverwrite(f.ownerSub, models.PermissionOverwrite{TargetType: models.OverwriteTargetRoom, TargetID: hidden.ID,
		SubjectType: models.OverwriteSubjectRole, SubjectID: models.SystemRoleEveryone,
		Deny: uint64(permissions.ViewRoom)}); err != nil {
		t.Fatal(err)
	}
	f.post(t, room, "keep me")

	code, body := f.deleteCategory(t, "mod", cat.ID, models.DeleteCategoryRequest{DeleteRooms: true})
	if code != http.StatusForbidden {
		t.Fatalf("delete: %d %s, want 403", code, body)
	}
	if strings.Contains(body, hidden.Name) || strings.Contains(body, hidden.ID) {
		t.Errorf("the answer names the hidden room: %s", body)
	}
	if _, ok := f.cats.GetCategory(cat.ID); !ok {
		t.Error("the category is gone")
	}
	for _, id := range []string{room.ID, hidden.ID} {
		if _, ok := f.rooms.GetRoom(id); !ok {
			t.Errorf("room %s is gone", id)
		}
	}
	if f.roomMessages(t, room.ID) != 1 {
		t.Error("messages are gone")
	}

	if code, body := f.deleteCategory(t, "owner", cat.ID, models.DeleteCategoryRequest{DeleteRooms: true}); code != http.StatusOK {
		t.Fatalf("owner: %d %s", code, body)
	}
}

// Moved rooms are announced in the shape clients read (like UpdateRoom).
func TestDeleteCategoryAnnouncesMovedRooms(t *testing.T) {
	f := newTextHandlerFixture(t)
	cat, room := f.newCategoryWith(t, models.RoomTypeVoice)
	conn := f.connect(t, "user")

	if code, body := f.deleteCategory(t, "mod", cat.ID, models.DeleteCategoryRequest{}); code != http.StatusOK {
		t.Fatalf("delete: %d %s", code, body)
	}
	var data struct {
		RoomID      string       `json:"room_id"`
		Room        *models.Room `json:"room"`
		OldCategory string       `json:"old_category"`
	}
	if err := json.Unmarshal(waitEvent(t, conn, "room_updated"), &data); err != nil {
		t.Fatal(err)
	}
	if data.RoomID != room.ID || data.Room == nil || data.Room.Category != f.cats.GetGeneralCategoryID() || data.OldCategory != cat.ID {
		t.Fatalf("room_updated = %+v", data)
	}
}

// waitEvent reads until an event of this type and returns its data.
func waitEvent(t *testing.T, conn *gorilla.Conn, typ string) json.RawMessage {
	t.Helper()
	for {
		var msg struct {
			Type string          `json:"type"`
			Data json.RawMessage `json:"data"`
		}
		if err := conn.ReadJSON(&msg); err != nil {
			t.Fatalf("waiting for %s: %v", typ, err)
		}
		if msg.Type == typ {
			return msg.Data
		}
	}
}

// connect opens a global WebSocket as this user.
func (f *rbacFixture) connect(t *testing.T, userID string) *gorilla.Conn {
	t.Helper()
	user, err := f.users.GetByID(userID)
	if err != nil {
		t.Fatal(err)
	}
	token, _, err := f.auth.GenerateJWT(user)
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		f.hub.HandleWebSocket("", w, r)
	}))
	t.Cleanup(srv.Close)
	conn, _, err := gorilla.DefaultDialer.Dial("ws"+strings.TrimPrefix(srv.URL, "http")+"?token="+url.QueryEscape(token), nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = conn.Close() })
	if err := conn.SetReadDeadline(time.Now().Add(5 * time.Second)); err != nil {
		t.Fatal(err)
	}
	// Registered with the hub once its own user_online arrives.
	waitEvent(t, conn, "user_online")
	return conn
}
