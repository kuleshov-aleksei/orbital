package botapi

import (
	"log"
	"slices"
	"sort"
	"sync"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/permissions"
	"github.com/kuleshov-aleksei/orbital/internal/service"
)

// Server events: voice_states, rooms and members. Their sources call in
// without knowing about bots (service.RoomObserver,
// UserRepository.SetOnChange, PermissionService.Subscribe); the gateway
// works out what each bot may see and what changed for it.
//
// Rooms are diffed per connection: each one remembers the rooms it last
// heard about, so a permission change that hides or shows a room becomes a
// room_delete or room_create for that bot alone. Members are diffed once
// for the gateway, while a bot with the members intent is connected.

// memberQueueSize bounds the member changes waiting for the worker.
const memberQueueSize = 1024

// ---- rooms -----------------------------------------------------------------

// roomOut is a room as a bot sees it, with its own permissions there.
func roomOut(room *models.Room, perms uint64) Room {
	return Room{ID: room.ID, Name: room.Name, Type: room.Type, CategoryID: room.Category,
		Position: room.SortOrder, MaxUsers: maxUsersOf(room), Permissions: perms}
}

func maxUsersOf(room *models.Room) int {
	if room.HasChat() {
		return 0
	}
	return room.MaxUsers
}

// visibleRooms lists the rooms (not direct messages) a bot can view.
func (g *Gateway) visibleRooms(user *models.User) map[string]Room {
	out := make(map[string]Room)
	if g.perms == nil || g.rooms == nil {
		return out
	}
	sub := service.SubjectFromUser(user)
	for _, room := range g.rooms.GetRooms() {
		if room.IsDM() {
			continue
		}
		p := g.perms.RoomPerms(sub, room.ID)
		if p.Has(permissions.ViewRoom) {
			out[room.ID] = roomOut(&room, uint64(p))
		}
	}
	return out
}

// syncRooms brings one connection up to date: room_create for rooms it
// can now see, room_update for changed ones, room_delete for rooms gone or
// hidden. The list is kept whatever the intents (voice events use it for
// rooms already deleted); only bots with the rooms intent hear about it.
func (g *Gateway) syncRooms(c *conn) {
	c.roomsMu.Lock()
	defer c.roomsMu.Unlock()
	if c.rooms == nil {
		return // not ready yet: the ready snapshot is still being built
	}
	now := g.visibleRooms(c.user)
	old := c.rooms
	c.rooms = now
	if !c.hasIntent(models.BotIntentRooms) {
		return
	}
	for _, id := range sortedKeys(old) {
		if _, ok := now[id]; !ok {
			c.dispatch(EventRoomDelete, old[id])
		}
	}
	for _, id := range sortedKeys(now) {
		prev, ok := old[id]
		switch {
		case !ok:
			c.dispatch(EventRoomCreate, now[id])
		case prev != now[id]:
			c.dispatch(EventRoomUpdate, now[id])
		}
	}
}

func sortedKeys[V any](m map[string]V) []string {
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	return keys
}

// knowsRoom: the room was visible to the connection at its last sync.
func (c *conn) knowsRoom(roomID string) bool {
	c.roomsMu.Lock()
	defer c.roomsMu.Unlock()
	_, ok := c.rooms[roomID]
	return ok
}

// connections lists the live connections.
func (g *Gateway) connections() []*conn {
	g.mu.Lock()
	defer g.mu.Unlock()
	out := make([]*conn, 0, len(g.conns))
	for _, c := range g.conns {
		out = append(out, c)
	}
	return out
}

// RoomsChanged re-syncs every connection's rooms (service.RoomObserver).
func (g *Gateway) RoomsChanged() {
	for _, c := range g.connections() {
		g.syncRooms(c)
	}
}

// ---- voice -----------------------------------------------------------------

// seesVoiceIn: the bot may hear about voice in the room. A room deleted a
// moment ago is judged by the bot's last room list (voice leaves come
// before the room's deletion is synced).
func (g *Gateway) seesVoiceIn(c *conn, roomID string) bool {
	if g.rooms != nil {
		if _, ok := g.rooms.GetRoom(roomID); !ok {
			return c.knowsRoom(roomID)
		}
	}
	return g.canView(c, roomID)
}

func (g *Gateway) voiceState(roomID string, ev VoiceStateUpdate) {
	for _, c := range g.connections() {
		if c.hasIntent(models.BotIntentVoiceStates) && g.seesVoiceIn(c, roomID) {
			c.dispatch(EventVoiceStateUpdate, ev)
		}
	}
}

// VoiceJoined sends voice_state_update (service.RoomObserver).
func (g *Gateway) VoiceJoined(roomID, userID string) {
	g.voiceState(roomID, VoiceStateUpdate{UserID: userID, RoomID: &roomID})
}

// VoiceLeft sends voice_state_update with room_id null
// (service.RoomObserver).
func (g *Gateway) VoiceLeft(roomID, userID string) {
	g.voiceState(roomID, VoiceStateUpdate{UserID: userID, PrevRoomID: &roomID})
}

// ---- members ---------------------------------------------------------------

// SetMembers sets how the member list is read: every live account, and the
// bots not listed yet (pending or rejected), which stay hidden.
func (g *Gateway) SetMembers(list func() ([]*models.User, error), unlisted func() map[string]bool) {
	g.membersMu.Lock()
	g.listUsers, g.unlisted = list, unlisted
	g.membersMu.Unlock()
}

// memberFor is a member as bots see it.
func (g *Gateway) memberFor(u *models.User) Member {
	roles := []string{}
	if g.perms != nil {
		roles = g.perms.UserRoleIDs(u.ID)
	}
	return Member{User: User{ID: u.ID, Name: u.Nickname, AvatarURL: u.AvatarURL, IsBot: u.IsBot}, RoleIDs: roles}
}

func sameMember(a, b Member) bool {
	return a.User == b.User && slices.Equal(a.RoleIDs, b.RoleIDs)
}

// Members lists every member (GET /members), sorted by id.
func (g *Gateway) Members() ([]Member, error) {
	g.membersMu.Lock()
	list, unlisted := g.listUsers, g.unlisted
	g.membersMu.Unlock()
	if list == nil {
		return []Member{}, nil
	}
	users, err := list()
	if err != nil {
		return nil, err
	}
	hidden := map[string]bool{}
	if unlisted != nil {
		hidden = unlisted()
	}
	out := make([]Member, 0, len(users))
	for _, u := range users {
		if !hidden[u.ID] {
			out = append(out, g.memberFor(u))
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].User.ID < out[j].User.ID })
	return out, nil
}

// Member returns one member, or nil (GET /members/{user_id}).
func (g *Gateway) Member(userID string) *Member {
	g.membersMu.Lock()
	unlisted := g.unlisted
	g.membersMu.Unlock()
	if unlisted != nil && unlisted()[userID] {
		return nil
	}
	u := g.userLookup()
	if u == nil {
		return nil
	}
	user := u(userID)
	if user == nil {
		return nil
	}
	m := g.memberFor(user)
	return &m
}

// MemberChanged queues a check of one member (UserRepository.SetOnChange,
// bot approvals). It may run under the caller's locks, so it only queues.
func (g *Gateway) MemberChanged(userID string) { g.queueMember(userID) }

// queueMember hands an id ("" = everyone) to the member worker.
func (g *Gateway) queueMember(userID string) {
	g.memberWorker.Do(func() {
		g.memberQueue = make(chan string, memberQueueSize)
		go g.runMembers()
	})
	select {
	case g.memberQueue <- userID:
	default:
		log.Printf("[BotGateway] Member queue full, dropped a change of %s", userID)
	}
}

func (g *Gateway) runMembers() {
	for id := range g.memberQueue {
		g.syncMembers(id)
	}
}

// membersWanted: a connected bot has the members intent.
func (g *Gateway) membersWanted() bool {
	for _, c := range g.connections() {
		if c.hasIntent(models.BotIntentMembers) {
			return true
		}
	}
	return false
}

// loadMembers takes the baseline the next changes are compared with, when
// there is none. Called at identify of a bot with the members intent.
func (g *Gateway) loadMembers() {
	g.membersMu.Lock()
	loaded := g.members != nil
	g.membersMu.Unlock()
	if loaded {
		return
	}
	list, err := g.Members()
	if err != nil {
		log.Printf("[BotGateway] Failed to list members: %v", err)
		return
	}
	known := make(map[string]Member, len(list))
	for _, m := range list {
		known[m.User.ID] = m
	}
	g.membersMu.Lock()
	if g.members == nil {
		g.members = known
	}
	g.membersMu.Unlock()
}

// syncMembers compares one member ("" = everyone) with the baseline and
// sends member_add, member_update or member_remove to bots with the
// members intent. Without such a bot the baseline is dropped, and taken
// again when one connects.
func (g *Gateway) syncMembers(userID string) {
	if !g.membersWanted() {
		g.membersMu.Lock()
		g.members = nil
		g.membersMu.Unlock()
		return
	}
	g.loadMembers()
	now := map[string]*Member{}
	if userID == "" {
		list, err := g.Members()
		if err != nil {
			log.Printf("[BotGateway] Failed to list members: %v", err)
			return
		}
		for i := range list {
			now[list[i].User.ID] = &list[i]
		}
	} else {
		now[userID] = g.Member(userID)
	}

	type change struct {
		event string
		data  any
	}
	var changes []change
	g.membersMu.Lock()
	if g.members == nil {
		g.membersMu.Unlock()
		return
	}
	ids := sortedKeys(now)
	if userID == "" {
		for id := range g.members {
			if _, ok := now[id]; !ok {
				now[id] = nil
				ids = append(ids, id)
			}
		}
	}
	for _, id := range ids {
		prev, had := g.members[id]
		m := now[id]
		switch {
		case m == nil && had:
			delete(g.members, id)
			changes = append(changes, change{EventMemberRemove, MemberRemove{UserID: id}})
		case m == nil:
		case !had:
			g.members[id] = *m
			changes = append(changes, change{EventMemberAdd, *m})
		case !sameMember(prev, *m):
			g.members[id] = *m
			changes = append(changes, change{EventMemberUpdate, *m})
		}
	}
	g.membersMu.Unlock()
	if len(changes) == 0 {
		return
	}
	for _, c := range g.connections() {
		if !c.hasIntent(models.BotIntentMembers) {
			continue
		}
		for _, ch := range changes {
			c.dispatch(ch.event, ch.data)
		}
	}
}

// membersState is the gateway's member baseline.
type membersState struct {
	membersMu sync.Mutex
	members   map[string]Member // nil while no bot wants members
	listUsers func() ([]*models.User, error)
	unlisted  func() map[string]bool

	memberWorker sync.Once
	memberQueue  chan string
}
