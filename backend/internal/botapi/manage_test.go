package botapi

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/gorilla/mux"
	"github.com/gorilla/websocket"

	"github.com/kuleshov-aleksei/orbital/internal/config"
	"github.com/kuleshov-aleksei/orbital/internal/handlers"
	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/permissions"
	"github.com/kuleshov-aleksei/orbital/internal/service"
	"github.com/kuleshov-aleksei/orbital/internal/service/servicetest"
	orbws "github.com/kuleshov-aleksei/orbital/internal/websocket"
)

const bobID = "Zm9vYmFyYmF6cXV4MTIzNA=="

// manageFixture: real rooms, categories, permissions and room handler, the
// gateway and the REST API, with a bot holding a managed role.
type manageFixture struct {
	t      *testing.T
	srv    *httptest.Server
	ps     *service.PermissionService
	rooms  *service.RoomService
	cats   *service.CategoryService
	gw     *Gateway
	bots   *fakeBots
	role   *models.Role
	owner  service.Subject
	usersM sync.Mutex
	users  map[string]*models.User
}

func newManage(t *testing.T, intents ...string) *manageFixture {
	t.Helper()
	f := &manageFixture{t: t, users: map[string]*models.User{
		aliceID:   {ID: aliceID, Nickname: "Alice", Role: models.RoleUser},
		testBotID: {ID: testBotID, Nickname: "Helper Bot", Role: models.RoleUser, IsBot: true},
	}}
	lookup := func(id string) *models.User {
		if id == "owner" {
			return &models.User{ID: id, Role: models.RoleUser}
		}
		f.usersM.Lock()
		defer f.usersM.Unlock()
		return f.users[id]
	}
	f.rooms = service.NewRoomService(nil, nil)
	f.cats = service.NewCategoryService(nil)
	f.rooms.SetCategoryService(f.cats)
	f.ps = service.NewPermissionService(nil, f.rooms, f.cats, lookup)
	if err := f.ps.LoadFromDB(); err != nil {
		t.Fatal(err)
	}
	f.owner = servicetest.GrantAdministrator(t, f.ps, "owner")
	role, err := f.ps.CreateManagedRole(testBotID, "Helper Bot")
	if err != nil {
		t.Fatal(err)
	}
	f.role = role
	f.bots = &fakeBots{bot: &models.Bot{UserID: testBotID, Status: models.BotStatusApproved, RoleID: role.ID,
		ApprovedIntents: intents}}
	f.gw = NewGateway(f.bots, f.ps, f.rooms, nil)
	f.gw.SetUsers(lookup)
	f.gw.SetMembers(func() ([]*models.User, error) {
		f.usersM.Lock()
		defer f.usersM.Unlock()
		out := []*models.User{}
		for _, u := range f.users {
			out = append(out, u)
		}
		return out, nil
	}, func() map[string]bool { return map[string]bool{bobID: true} })
	f.rooms.SetObserver(f.gw)
	f.ps.Subscribe(func(service.PermissionChange) { f.gw.PermissionsChanged() })

	hub := orbws.NewHub(f.rooms, nil, nil, nil, nil,
		&config.Config{WebSocket: config.WebSocketConfig{PingTimeout: 30 * time.Second, PingCheckInterval: time.Hour}})
	hub.SetPermissionService(f.ps)

	r := mux.NewRouter()
	r.Handle(Base+"/gateway", f.gw)
	NewREST(RESTDeps{Bots: f.bots, Perms: f.ps, Users: lookup,
		RoomActions: handlers.NewRoomHandler(f.rooms, f.cats, nil, f.ps, hub),
		RoomState:   f.rooms, Categories: f.cats, Members: f.gw}).Register(r)
	f.srv = httptest.NewServer(r)
	t.Cleanup(f.srv.Close)
	return f
}

func (f *manageFixture) grant(perms permissions.Permission) {
	f.t.Helper()
	if err := f.ps.SetManagedRolePermissions(f.role.ID, uint64(perms)); err != nil {
		f.t.Fatal(err)
	}
}

// call sends a bot request and returns the status and body.
func (f *manageFixture) call(method, path, body string) (int, string) {
	f.t.Helper()
	var rd io.Reader
	if body != "" {
		rd = strings.NewReader(body)
	}
	req, _ := http.NewRequest(method, f.srv.URL+Base+path, rd)
	req.Header.Set("Authorization", "Bot "+testToken)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		f.t.Fatal(err)
	}
	defer func() { _ = resp.Body.Close() }()
	data, _ := io.ReadAll(resp.Body)
	return resp.StatusCode, string(data)
}

func (f *manageFixture) want(status int, method, path, body string) string {
	f.t.Helper()
	got, out := f.call(method, path, body)
	if got != status {
		f.t.Fatalf("%s %s: %d %s, want %d", method, path, got, out, status)
	}
	return out
}

func TestBotRoles(t *testing.T) {
	f := newManage(t)

	// Without manage_roles nothing changes.
	f.want(http.StatusForbidden, "POST", "/roles", `{"name":"DJ"}`)
	f.grant(permissions.ManageRoles | permissions.ViewRoom)

	var dj Role
	_ = json.Unmarshal([]byte(f.want(http.StatusCreated, "POST", "/roles", `{"name":"DJ","color":"#ff0000"}`)), &dj)
	if dj.Name != "DJ" || dj.ID == "" {
		t.Fatalf("created %+v", dj)
	}
	// Granting bits the bot doesn't hold is refused.
	f.want(http.StatusForbidden, "POST", "/roles", `{"name":"Admin","permissions":`+jsonBits(permissions.Administrator)+`}`)
	f.want(http.StatusOK, "PATCH", "/roles/"+dj.ID, `{"name":"Disc Jockey"}`)
	f.want(http.StatusNotFound, "PATCH", "/roles/missing", `{"name":"x"}`)

	// Its own role is the superadmin's to change.
	f.want(http.StatusForbidden, "PATCH", "/roles/"+f.role.ID, `{"color":"#00ff00"}`)
	f.want(http.StatusForbidden, "DELETE", "/roles/"+f.role.ID, "")

	// A role above the bot is out of reach.
	high, err := f.ps.CreateRole(f.owner, service.RoleInput{Name: strp("Mods")})
	if err != nil {
		t.Fatal(err)
	}
	if err := f.ps.ReorderRoles(f.owner, map[string]int{high.ID: 10}); err != nil {
		t.Fatal(err)
	}
	f.want(http.StatusForbidden, "PATCH", "/roles/"+high.ID, `{"name":"Mine"}`)
	f.want(http.StatusForbidden, "PUT", "/members/"+aliceID+"/roles/"+high.ID, "")

	// Members: add and remove, both idempotent.
	f.want(http.StatusNoContent, "PUT", "/members/"+aliceID+"/roles/"+dj.ID, "")
	f.want(http.StatusNoContent, "PUT", "/members/"+aliceID+"/roles/"+dj.ID, "")
	if !slices.Contains(f.ps.UserRoleIDs(aliceID), dj.ID) {
		t.Fatal("alice didn't get the role")
	}
	f.want(http.StatusNoContent, "DELETE", "/members/"+aliceID+"/roles/"+dj.ID, "")
	f.want(http.StatusNoContent, "DELETE", "/members/"+aliceID+"/roles/"+dj.ID, "")
	if slices.Contains(f.ps.UserRoleIDs(aliceID), dj.ID) {
		t.Fatal("alice kept the role")
	}
	f.want(http.StatusNotFound, "PUT", "/members/nobody/roles/"+dj.ID, "")
	// Only the superadmin gives a bot another role.
	f.want(http.StatusForbidden, "PUT", "/members/"+testBotID+"/roles/"+dj.ID, "")

	var roles []Role
	_ = json.Unmarshal([]byte(f.want(http.StatusOK, "GET", "/roles", "")), &roles)
	if !slices.ContainsFunc(roles, func(r Role) bool { return r.ID == f.role.ID && r.ManagedBy == testBotID }) ||
		!slices.ContainsFunc(roles, func(r Role) bool { return r.System == models.SystemRoleEveryone }) {
		t.Fatalf("roles %+v", roles)
	}
	f.want(http.StatusNoContent, "DELETE", "/roles/"+dj.ID, "")
}

func jsonBits(p permissions.Permission) string {
	b, _ := json.Marshal(uint64(p))
	return string(b)
}

func strp(s string) *string { return &s }

func TestBotMembers(t *testing.T) {
	f := newManage(t)
	f.want(http.StatusForbidden, "GET", "/members", "")
	var m Member
	_ = json.Unmarshal([]byte(f.want(http.StatusOK, "GET", "/members/"+aliceID, "")), &m)
	if m.User.Name != "Alice" || m.RoleIDs == nil {
		t.Fatalf("member %+v", m)
	}
	// An unlisted (pending) bot doesn't exist for other bots.
	f.usersM.Lock()
	f.users[bobID] = &models.User{ID: bobID, Nickname: "Pending Bot", IsBot: true}
	f.usersM.Unlock()
	f.want(http.StatusNotFound, "GET", "/members/"+bobID, "")

	f.bots.set(func(b *models.Bot) { b.ApprovedIntents = []string{models.BotIntentMembers} })
	var list []Member
	_ = json.Unmarshal([]byte(f.want(http.StatusOK, "GET", "/members", "")), &list)
	if len(list) != 2 || slices.ContainsFunc(list, func(m Member) bool { return m.User.ID == bobID }) {
		t.Fatalf("members %+v", list)
	}
}

func TestBotRooms(t *testing.T) {
	f := newManage(t)
	general, _ := f.cats.CreateCategory("general")
	secret, _ := f.rooms.CreateRoom("secret", general.ID, 10, models.RoomTypeVoice)
	if _, err := f.ps.SetOverwrite(f.owner, models.PermissionOverwrite{
		TargetType: models.OverwriteTargetRoom, TargetID: secret.ID,
		SubjectType: models.OverwriteSubjectRole, SubjectID: f.role.ID, Deny: uint64(permissions.ViewRoom),
	}); err != nil {
		t.Fatal(err)
	}

	f.want(http.StatusForbidden, "POST", "/rooms", `{"name":"Lounge"}`)
	f.grant(permissions.ManageRooms)
	f.want(http.StatusBadRequest, "POST", "/rooms", `{"name":"x","type":"dm"}`)
	f.want(http.StatusBadRequest, "POST", "/rooms", `{"name":"x","category_id":"missing"}`)
	var lounge Room
	_ = json.Unmarshal([]byte(f.want(http.StatusCreated, "POST", "/rooms",
		`{"name":"Lounge","category_id":"`+general.ID+`","max_users":5}`)), &lounge)
	if lounge.Name != "Lounge" || lounge.Type != models.RoomTypeVoice || lounge.MaxUsers != 5 || lounge.CategoryID != general.ID {
		t.Fatalf("created %+v", lounge)
	}
	f.want(http.StatusOK, "PATCH", "/rooms/"+lounge.ID, `{"name":"Big lounge"}`)
	if r, _ := f.rooms.GetRoom(lounge.ID); r.Name != "Big lounge" {
		t.Fatalf("name %q", r.Name)
	}

	// A room the bot can't view doesn't exist for it.
	f.want(http.StatusNotFound, "GET", "/rooms/"+secret.ID, "")
	f.want(http.StatusNotFound, "PATCH", "/rooms/"+secret.ID, `{"name":"mine"}`)
	f.want(http.StatusNotFound, "DELETE", "/rooms/"+secret.ID, "")
	f.want(http.StatusNotFound, "PUT", "/rooms/"+secret.ID+"/overwrites/role/"+f.role.ID, `{"allow":1}`)
	var rooms []Room
	_ = json.Unmarshal([]byte(f.want(http.StatusOK, "GET", "/rooms", "")), &rooms)
	if len(rooms) != 1 || rooms[0].ID != lounge.ID {
		t.Fatalf("rooms %+v", rooms)
	}

	// Overwrites need manage_roles too, and never on the bot itself.
	everyone := ""
	for _, r := range f.ps.Roles() {
		if r.SystemKey == models.SystemRoleEveryone {
			everyone = r.ID
		}
	}
	f.want(http.StatusForbidden, "PUT", "/rooms/"+lounge.ID+"/overwrites/role/"+everyone, `{"deny":`+jsonBits(permissions.Connect)+`}`)
	f.grant(permissions.ManageRooms | permissions.ManageRoles | permissions.Connect)
	f.want(http.StatusForbidden, "PUT", "/rooms/"+lounge.ID+"/overwrites/role/"+f.role.ID, `{"allow":1}`)
	f.want(http.StatusForbidden, "PUT", "/rooms/"+lounge.ID+"/overwrites/user/"+testBotID, `{"allow":1}`)
	// (An @everyone deny would apply to the bot too, so it couldn't undo it:
	// the same rule as for users.)
	f.want(http.StatusOK, "PUT", "/rooms/"+lounge.ID+"/overwrites/user/"+aliceID, `{"deny":`+jsonBits(permissions.Connect)+`}`)
	var ows []Overwrite
	_ = json.Unmarshal([]byte(f.want(http.StatusOK, "GET", "/rooms/"+lounge.ID+"/overwrites", "")), &ows)
	if len(ows) != 1 || ows[0].SubjectID != aliceID || ows[0].Deny != uint64(permissions.Connect) {
		t.Fatalf("overwrites %+v", ows)
	}
	f.want(http.StatusNoContent, "DELETE", "/rooms/"+lounge.ID+"/overwrites/user/"+aliceID, "")

	// Voice states.
	if _, _, err := f.rooms.JoinRoom(lounge.ID, aliceID, "Alice"); err != nil {
		t.Fatal(err)
	}
	var states []VoiceState
	_ = json.Unmarshal([]byte(f.want(http.StatusOK, "GET", "/rooms/"+lounge.ID+"/voice-states", "")), &states)
	if len(states) != 1 || states[0].UserID != aliceID {
		t.Fatalf("voice states %+v", states)
	}

	f.want(http.StatusNoContent, "DELETE", "/rooms/"+lounge.ID, "")
	if _, ok := f.rooms.GetRoom(lounge.ID); ok {
		t.Fatal("room still there")
	}
}

// nextEvent reads the next dispatch, skipping bot_permissions_update.
func nextEvent(t *testing.T, ws *websocket.Conn) gotFrame {
	t.Helper()
	for {
		fr := read(t, ws)
		if fr.Op == OpDispatch && fr.T != EventBotPermissionsUpdate {
			return fr
		}
	}
}

func wantEvent(t *testing.T, ws *websocket.Conn, event string, out any) {
	t.Helper()
	fr := nextEvent(t, ws)
	if fr.T != event {
		t.Fatalf("got %s %s, want %s", fr.T, fr.D, event)
	}
	if out != nil {
		if err := json.Unmarshal(fr.D, out); err != nil {
			t.Fatal(err)
		}
	}
}

func TestServerEvents(t *testing.T) {
	all := []string{models.BotIntentVoiceStates, models.BotIntentMembers, models.BotIntentRooms}
	f := newManage(t, all...)
	general, _ := f.cats.CreateCategory("general")
	hall, _ := f.rooms.CreateRoom("hall", general.ID, 10, models.RoomTypeVoice)

	ws := dial(t, "ws"+strings.TrimPrefix(f.srv.URL, "http")+Base+"/gateway", authHeader())
	read(t, ws) // hello
	send(t, ws, OpIdentify, Identify{Intents: all})
	if fr := read(t, ws); fr.Op != OpReady {
		t.Fatalf("want ready, got %s", fr.Op)
	}

	// Rooms: create, edit, hide.
	lounge, _ := f.rooms.CreateRoom("lounge", general.ID, 10, models.RoomTypeVoice)
	var room Room
	wantEvent(t, ws, EventRoomCreate, &room)
	if room.ID != lounge.ID || room.Name != "lounge" {
		t.Fatalf("room_create %+v", room)
	}
	if _, err := f.rooms.UpdateRoom(lounge.ID, "Lounge", 0, "", ""); err != nil {
		t.Fatal(err)
	}
	wantEvent(t, ws, EventRoomUpdate, &room)
	if room.Name != "Lounge" {
		t.Fatalf("room_update %+v", room)
	}
	if _, err := f.ps.SetOverwrite(f.owner, models.PermissionOverwrite{
		TargetType: models.OverwriteTargetRoom, TargetID: lounge.ID,
		SubjectType: models.OverwriteSubjectRole, SubjectID: f.role.ID, Deny: uint64(permissions.ViewRoom),
	}); err != nil {
		t.Fatal(err)
	}
	wantEvent(t, ws, EventRoomDelete, &room)
	if room.ID != lounge.ID {
		t.Fatalf("room_delete %+v", room)
	}

	// Voice: a join in the hidden room never arrives, one in hall does.
	if _, _, err := f.rooms.JoinRoom(lounge.ID, aliceID, "Alice"); err != nil {
		t.Fatal(err)
	}
	f.rooms.LeaveRoom(lounge.ID, aliceID)
	if _, _, err := f.rooms.JoinRoom(hall.ID, aliceID, "Alice"); err != nil {
		t.Fatal(err)
	}
	var vs VoiceStateUpdate
	wantEvent(t, ws, EventVoiceStateUpdate, &vs)
	if vs.UserID != aliceID || vs.RoomID == nil || *vs.RoomID != hall.ID || vs.PrevRoomID != nil {
		t.Fatalf("join %+v", vs)
	}
	f.rooms.LeaveRoom(hall.ID, aliceID)
	wantEvent(t, ws, EventVoiceStateUpdate, &vs)
	if vs.RoomID != nil || vs.PrevRoomID == nil || *vs.PrevRoomID != hall.ID {
		t.Fatalf("leave %+v", vs)
	}

	// Members: add, roles, rename, remove. An unlisted bot stays hidden.
	carol := "Y2Fyb2wtY2Fyb2wtY2Fybw=="
	f.usersM.Lock()
	f.users[carol] = &models.User{ID: carol, Nickname: "Carol"}
	f.users[bobID] = &models.User{ID: bobID, Nickname: "Pending Bot", IsBot: true}
	f.usersM.Unlock()
	f.gw.MemberChanged(bobID)
	f.gw.MemberChanged(carol)
	var m Member
	wantEvent(t, ws, EventMemberAdd, &m)
	if m.User.ID != carol || m.User.Name != "Carol" {
		t.Fatalf("member_add %+v", m)
	}
	dj, err := f.ps.CreateRole(f.owner, service.RoleInput{Name: strp("DJ")})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.ps.SetUserRoles(f.owner, carol, []string{dj.ID}); err != nil {
		t.Fatal(err)
	}
	wantEvent(t, ws, EventMemberUpdate, &m)
	if m.User.ID != carol || !slices.Equal(m.RoleIDs, []string{dj.ID}) {
		t.Fatalf("member_update %+v", m)
	}
	f.usersM.Lock()
	delete(f.users, carol)
	f.usersM.Unlock()
	f.gw.MemberChanged(carol)
	var rm MemberRemove
	wantEvent(t, ws, EventMemberRemove, &rm)
	if rm.UserID != carol {
		t.Fatalf("member_remove %+v", rm)
	}

	// The superadmin takes voice_states away: voice events stop at once.
	f.bots.set(func(b *models.Bot) {
		b.ApprovedIntents = []string{models.BotIntentMembers, models.BotIntentRooms}
	})
	f.gw.AccessChanged(testBotID)
	if _, _, err := f.rooms.JoinRoom(hall.ID, aliceID, "Alice"); err != nil {
		t.Fatal(err)
	}
	if _, err := f.rooms.UpdateRoom(hall.ID, "Hall", 0, "", ""); err != nil {
		t.Fatal(err)
	}
	wantEvent(t, ws, EventRoomUpdate, &room)
	if room.ID != hall.ID {
		t.Fatalf("room_update %+v", room)
	}

	// Deleting a room the bot sees: room_delete.
	if err := f.rooms.DeleteRoom(hall.ID); err != nil {
		t.Fatal(err)
	}
	wantEvent(t, ws, EventRoomDelete, &room)
}
