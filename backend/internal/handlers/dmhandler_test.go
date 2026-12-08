package handlers

import (
	"encoding/json"
	"net/http"
	"net/url"
	"testing"
	"time"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/permissions"
	"github.com/kuleshov-aleksei/orbital/internal/repository"
	"github.com/kuleshov-aleksei/orbital/internal/service"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatstore"
)

const (
	dmAlice = "qkUrdzLDoqslx8EEy2cM7Q=="
	dmBob   = "Zm9vYmFyYmF6cXV4MTIzNA=="
	dmAdmin = "YWRtaW5hZG1pbmFkbWluMQ=="
)

type dmHandlerFixture struct {
	*textHandlerFixture
	dms *service.DirectMessageService
	dm  *DMHandler
}

func newDMHandlerFixture(t *testing.T) *dmHandlerFixture {
	t.Helper()
	f := &dmHandlerFixture{textHandlerFixture: newTextHandlerFixture(t)}
	for _, id := range []string{dmAlice, dmBob, dmAdmin} {
		u := &models.User{ID: id, Nickname: "n" + id[:4], OriginalNickname: "n" + id[:4], CreatedAt: time.Now(), LastSeen: time.Now(),
			AuthProvider: models.AuthProviderPassword, Role: models.RoleUser}
		if err := f.users.Create(u); err != nil {
			t.Fatal(err)
		}
		f.claims[id] = service.ClaimsFromUser(u)
	}
	adminPerms := uint64(permissions.Administrator)
	name := "Administrators"
	role, err := f.ps.CreateRole(f.ownerSub, service.RoleInput{Name: &name, Permissions: &adminPerms})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.ps.SetUserRoles(f.ownerSub, dmAdmin, []string{role.ID}); err != nil {
		t.Fatal(err)
	}

	f.dms = service.NewDirectMessageService(repository.NewDirectMessageRepository(f.db), f.rooms)
	f.ps.SetDirectMessages(f.dms)
	f.dms.SetOnChange(f.ps.Notify)
	f.text.dms = f.dms
	lookup := func(id string) *models.User {
		u, _ := f.users.GetByID(id)
		if u != nil && u.DeletedAt != nil {
			return nil
		}
		return u
	}
	f.dm = NewDMHandler(f.dms, f.ps, f.store, f.events, lookup)
	return f
}

func (f *dmHandlerFixture) openDM(t *testing.T, as, with string) (int, string) {
	t.Helper()
	rec := f.do(t, as, f.dm.Open, http.MethodPost, nil, map[string]string{"user_id": with})
	var body struct {
		RoomID string `json:"room_id"`
	}
	_ = json.NewDecoder(rec.Body).Decode(&body)
	return rec.Code, body.RoomID
}

// The hard rule: nobody but the two members reads a DM, owner and
// Administrator included, through any endpoint.
func TestDMIsInvisibleToEveryoneButItsMembers(t *testing.T) {
	f := newDMHandlerFixture(t)
	code, roomID := f.openDM(t, dmAlice, dmBob)
	if code != http.StatusOK || roomID == "" {
		t.Fatalf("open DM: %d", code)
	}
	room, _ := f.rooms.GetRoom(roomID)
	f.postAs(t, room, dmAlice, "secret plan")
	f.post(t, f.openText, "public plan")

	for _, outsider := range []string{"owner", dmAdmin, "user", "mod"} {
		vars := map[string]string{"id": roomID}
		if rec := f.query(t, outsider, f.text.GetMessages, http.MethodGet, vars, url.Values{}, nil); rec.Code != http.StatusNotFound {
			t.Fatalf("%s reads DM history: %d, want 404", outsider, rec.Code)
		}
		if rec := f.query(t, outsider, f.text.GetPins, http.MethodGet, vars, url.Values{}, nil); rec.Code != http.StatusNotFound {
			t.Fatalf("%s reads DM pins: %d, want 404", outsider, rec.Code)
		}
		if rec := f.do(t, outsider, f.room.GetRoom, http.MethodGet, vars, nil); rec.Code != http.StatusNotFound {
			t.Fatalf("%s gets the DM room: %d, want 404", outsider, rec.Code)
		}
		if rec := f.do(t, outsider, f.room.DeleteRoom, http.MethodDelete, vars, nil); rec.Code != http.StatusNotFound {
			t.Fatalf("%s deletes the DM: %d, want 404", outsider, rec.Code)
		}
		res := f.search(t, outsider, "plan")
		for _, hit := range res.Hits {
			if hit.Message.RoomID == roomID {
				t.Fatalf("%s found a DM message in search", outsider)
			}
		}
		rec := f.query(t, outsider, f.text.GetUnread, http.MethodGet, nil, url.Values{}, nil)
		var unread struct {
			Channels []UnreadChannel `json:"channels"`
		}
		_ = json.NewDecoder(rec.Body).Decode(&unread)
		for _, ch := range unread.Channels {
			if ch.RoomID == roomID {
				t.Fatalf("%s sees the DM in unread", outsider)
			}
		}
	}

	// Members do read it, and find it by the other person's name.
	if rec := f.query(t, dmBob, f.text.GetMessages, http.MethodGet, map[string]string{"id": roomID}, url.Values{}, nil); rec.Code != http.StatusOK {
		t.Fatalf("bob reads his DM: %d", rec.Code)
	}
	if res := f.search(t, dmBob, "secret in:n"+dmAlice[:4]); len(res.Hits) != 1 {
		t.Fatalf("bob in:<alice> search = %+v", res)
	}
}

func TestDMNeverListedWithChannelsOrJoinable(t *testing.T) {
	f := newDMHandlerFixture(t)
	_, roomID := f.openDM(t, dmAlice, dmBob)
	for _, preview := range []string{"", "true"} {
		rec := f.query(t, dmAlice, f.room.GetRooms, http.MethodGet, nil, url.Values{"preview": {preview}}, nil)
		var rooms []struct {
			ID string `json:"id"`
		}
		_ = json.NewDecoder(rec.Body).Decode(&rooms)
		for _, r := range rooms {
			if r.ID == roomID {
				t.Fatalf("GET /api/rooms?preview=%s lists the DM", preview)
			}
		}
	}
	if rec := f.do(t, dmAlice, f.room.JoinRoom, http.MethodPost, map[string]string{"id": roomID}, map[string]string{"nickname": "a"}); rec.Code == http.StatusOK {
		t.Fatal("a DM was joined as a voice room")
	}
	if rec := f.do(t, dmAlice, f.livekit.GenerateToken, http.MethodPost, nil, map[string]string{"room_id": roomID}); rec.Code == http.StatusOK {
		t.Fatal("LiveKit token issued for a DM")
	}
	if rec := f.do(t, dmAlice, f.room.UpdateRoom, http.MethodPut, map[string]string{"id": roomID}, map[string]string{"name": "x"}); rec.Code != http.StatusForbidden {
		t.Fatalf("member renames the DM: %d, want 403", rec.Code)
	}
}

func TestDMOpenRules(t *testing.T) {
	f := newDMHandlerFixture(t)
	code, first := f.openDM(t, dmAlice, dmBob)
	if code != http.StatusOK {
		t.Fatalf("open: %d", code)
	}
	if got := f.events.sent; !containsAll(got, dmAlice+":dm_created", dmBob+":dm_created") {
		t.Fatalf("events = %v, want dm_created to both", got)
	}
	if code, again := f.openDM(t, dmBob, dmAlice); code != http.StatusOK || again != first {
		t.Fatalf("reopen from bob: %d %s, want %s", code, again, first)
	}
	if code, _ := f.openDM(t, dmAlice, dmAlice); code != http.StatusBadRequest {
		t.Fatalf("self DM: %d, want 400", code)
	}
	if code, _ := f.openDM(t, dmAlice, "bm9ib2R5bm9ib2R5bm9ib2R5"); code != http.StatusNotFound {
		t.Fatalf("unknown user: %d, want 404", code)
	}
	// Guests have no send_direct_messages: they can't start one, and can't be messaged.
	if code, _ := f.openDM(t, "guest", dmAlice); code != http.StatusForbidden {
		t.Fatalf("guest starts a DM: %d, want 403", code)
	}
	if code, _ := f.openDM(t, dmAlice, "guest"); code != http.StatusForbidden {
		t.Fatalf("DM to a guest: %d, want 403", code)
	}

	// A block stops new DMs both ways; the existing one still opens to read.
	if rec := f.do(t, dmBob, f.dm.Block, http.MethodPut, map[string]string{"id": dmAdmin}, nil); rec.Code != http.StatusOK {
		t.Fatalf("block: %d", rec.Code)
	}
	if code, _ := f.openDM(t, dmAdmin, dmBob); code != http.StatusForbidden {
		t.Fatalf("DM from a blocked user: %d, want 403", code)
	}
	if code, _ := f.openDM(t, dmBob, dmAdmin); code != http.StatusForbidden {
		t.Fatalf("DM to a user you blocked: %d, want 403", code)
	}
	if rec := f.do(t, dmBob, f.dm.Block, http.MethodPut, map[string]string{"id": dmAlice}, nil); rec.Code != http.StatusOK {
		t.Fatalf("block alice: %d", rec.Code)
	}
	if code, again := f.openDM(t, dmAlice, dmBob); code != http.StatusOK || again != first {
		t.Fatalf("reopen a blocked DM to read: %d", code)
	}
	if f.ps.CanInRoom(service.SubjectFromClaims(f.claims[dmAlice]), first, permissions.SendMessages) {
		t.Fatal("alice can still send to bob after bob blocked her")
	}
	rec := f.do(t, dmBob, f.dm.List, http.MethodGet, nil, nil)
	var list struct {
		DMs     []DMEntry `json:"dms"`
		Blocked []string  `json:"blocked"`
	}
	_ = json.NewDecoder(rec.Body).Decode(&list)
	if len(list.DMs) != 1 || list.DMs[0].RoomID != first || list.DMs[0].OtherUserID != dmAlice || len(list.Blocked) != 2 {
		t.Fatalf("bob's list = %+v", list)
	}
	if rec := f.do(t, dmBob, f.dm.Unblock, http.MethodDelete, map[string]string{"id": dmAlice}, nil); rec.Code != http.StatusOK {
		t.Fatalf("unblock: %d", rec.Code)
	}
	if !f.ps.CanInRoom(service.SubjectFromClaims(f.claims[dmAlice]), first, permissions.SendMessages) {
		t.Fatal("alice still can't send after the unblock")
	}
}

func TestDMListShowsTheNewestMessage(t *testing.T) {
	f := newDMHandlerFixture(t)
	_, roomID := f.openDM(t, dmAlice, dmBob)
	room, _ := f.rooms.GetRoom(roomID)
	f.postAs(t, room, dmAlice, "first")
	f.postAs(t, room, dmBob, "second")
	rec := f.do(t, dmAlice, f.dm.List, http.MethodGet, nil, nil)
	var list struct {
		DMs []DMEntry `json:"dms"`
	}
	_ = json.NewDecoder(rec.Body).Decode(&list)
	if len(list.DMs) != 1 || list.DMs[0].LastMessage == nil || list.DMs[0].LastMessage.Content != "second" {
		t.Fatalf("list = %+v", list.DMs)
	}
	// Someone else's list never mentions it.
	rec = f.do(t, dmAdmin, f.dm.List, http.MethodGet, nil, nil)
	_ = json.NewDecoder(rec.Body).Decode(&list)
	if len(list.DMs) != 0 {
		t.Fatalf("admin's DM list = %+v", list.DMs)
	}
}

func containsAll(have []string, want ...string) bool {
	set := map[string]bool{}
	for _, h := range have {
		set[h] = true
	}
	for _, w := range want {
		if !set[w] {
			return false
		}
	}
	return true
}

// Every DM message pings the other member live, so the unread count after a
// reconnect must include plain messages too, not only explicit mentions.
func TestUnreadCountsEveryIncomingDirectMessage(t *testing.T) {
	f := newDMHandlerFixture(t)
	room, _, err := f.dms.GetOrCreate(dmAlice, dmBob)
	if err != nil {
		t.Fatal(err)
	}
	f.postAs(t, room, dmAlice, "hi")
	f.postAs(t, room, dmAlice, "are you there?")
	f.postAs(t, room, dmBob, "my own message")

	unread := func(as string) UnreadChannel {
		rec := f.do(t, as, f.text.GetUnread, http.MethodGet, nil, nil)
		var body struct {
			Channels []UnreadChannel `json:"channels"`
		}
		_ = json.Unmarshal(rec.Body.Bytes(), &body)
		for _, c := range body.Channels {
			if c.RoomID == room.ID {
				return c
			}
		}
		t.Fatalf("%s: DM missing from unread", as)
		return UnreadChannel{}
	}
	if c := unread(dmBob); c.MentionCount != 2 {
		t.Fatalf("bob = %+v, want 2", c)
	}
	if c := unread(dmAlice); c.MentionCount != 1 {
		t.Fatalf("alice = %+v, want 1", c)
	}
	// A muted DM has no badge, like the live ping.
	if err := f.notify.Set(dmBob, room.ID, chatstore.NotifySetting{Mode: chatstore.NotifyMuted}); err != nil {
		t.Fatal(err)
	}
	if c := unread(dmBob); c.MentionCount != 0 {
		t.Fatalf("muted bob = %+v, want 0", c)
	}
}
