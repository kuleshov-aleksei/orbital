package service

import (
	"errors"
	"testing"
	"time"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/permissions"
	"github.com/kuleshov-aleksei/orbital/internal/repository"
)

const (
	dmAliceID = "qkUrdzLDoqslx8EEy2cM7Q=="
	dmBobID   = "Zm9vYmFyYmF6cXV4MTIzNA=="
	dmOwnerID = "b3duZXJvd25lcm93bmVyMQ=="
	dmAdminID = "YWRtaW5hZG1pbmFkbWluMQ=="
	dmEveID   = "ZXZlZXZlZXZlZXZlZXZlMQ=="
	dmGuestID = "Z3Vlc3RndWVzdGd1ZXN0MQ=="
)

type dmFixture struct {
	*permFixture
	dms                                  *DirectMessageService
	alice, bob, owner, admin, eve, guest Subject
}

func newDMFixture(t *testing.T) *dmFixture {
	t.Helper()
	f := &dmFixture{permFixture: newPermFixture(t, nil)}
	// Like main.go: deleted accounts have no permissions.
	f.ps.userLookup = func(id string) *models.User {
		u, _ := f.users.GetByID(id)
		if u != nil && u.DeletedAt != nil {
			return nil
		}
		return u
	}
	f.dms = NewDirectMessageService(repository.NewDirectMessageRepository(f.db), f.rooms)
	f.ps.SetDirectMessages(f.dms)
	f.dms.SetOnChange(f.ps.Notify)

	f.alice = f.user(t, dmAliceID, models.RoleUser, false)
	f.bob = f.user(t, dmBobID, models.RoleUser, false)
	f.owner = f.user(t, dmOwnerID, models.RoleSuperAdmin, false)
	f.admin = f.user(t, dmAdminID, models.RoleUser, false)
	f.eve = f.user(t, dmEveID, models.RoleUser, false)
	f.guest = f.user(t, dmGuestID, models.RoleUser, true)

	adminRole, err := f.ps.CreateRole(f.owner, RoleInput{Name: ptr("Admins"), Permissions: ptr(uint64(permissions.Administrator))})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.ps.SetUserRoles(f.owner, f.admin.UserID, []string{adminRole.ID}); err != nil {
		t.Fatal(err)
	}
	f.admin = f.ps.SubjectByID(f.admin.UserID)
	return f
}

func (f *dmFixture) open(t *testing.T, a, b Subject) *models.Room {
	t.Helper()
	room, _, err := f.dms.GetOrCreate(a.UserID, b.UserID)
	if err != nil {
		t.Fatal(err)
	}
	return room
}

func TestDMOnlyMembersCanSeeIt(t *testing.T) {
	f := newDMFixture(t)
	room := f.open(t, f.alice, f.bob)

	for name, sub := range map[string]Subject{"alice": f.alice, "bob": f.bob} {
		p := f.ps.RoomPerms(sub, room.ID)
		if !p.Has(permissions.ViewRoom | permissions.SendMessages | permissions.AddReactions | permissions.AttachFiles) {
			t.Fatalf("%s perms = %b, want view+send+react+attach", name, p)
		}
		if p&(permissions.ManageMessages|permissions.ManageRooms|permissions.Connect) != 0 {
			t.Fatalf("%s perms = %b: a DM never grants moderation, management or voice", name, p)
		}
	}
	// Nobody else, however powerful.
	for name, sub := range map[string]Subject{"owner": f.owner, "administrator": f.admin, "eve": f.eve, "guest": f.guest} {
		if p := f.ps.RoomPerms(sub, room.ID); p != 0 {
			t.Fatalf("%s perms in someone else's DM = %b, want 0", name, p)
		}
		if _, ok := f.ps.Me(sub).Rooms[room.ID]; ok {
			t.Fatalf("%s's permission snapshot lists someone else's DM", name)
		}
	}
	all := []*models.User{}
	for _, id := range []string{dmAliceID, dmBobID, dmOwnerID, dmAdminID, dmEveID, dmGuestID} {
		u, _ := f.users.GetByID(id)
		all = append(all, u)
	}
	if got := f.ps.RoomViewers(room.ID, all); !sameIDs(got, dmAliceID, dmBobID) {
		t.Fatalf("viewers = %v, want only the two members", got)
	}
}

func TestDMRefusesOverwrites(t *testing.T) {
	f := newDMFixture(t)
	room := f.open(t, f.alice, f.bob)
	// Not even the owner can add an overwrite to get into a DM.
	_, err := f.ps.SetOverwrite(f.owner, models.PermissionOverwrite{
		TargetType: models.OverwriteTargetRoom, TargetID: room.ID,
		SubjectType: models.OverwriteSubjectUser, SubjectID: dmEveID, Allow: uint64(permissions.ViewRoom),
	})
	if !errors.Is(err, ErrRBACNotFound) {
		t.Fatalf("overwrite on a DM: err = %v, want not found", err)
	}
	if err := f.ps.SetRoomSynced(f.owner, room.ID, false); !errors.Is(err, ErrRBACNotFound) {
		t.Fatalf("sync toggle on a DM: err = %v, want not found", err)
	}
	if p := f.ps.RoomPerms(f.eve, room.ID); p != 0 {
		t.Fatalf("eve perms = %b", p)
	}
}

func TestDMGetOrCreateIsPerPair(t *testing.T) {
	f := newDMFixture(t)
	a, created, err := f.dms.GetOrCreate(dmAliceID, dmBobID)
	if err != nil || !created {
		t.Fatalf("first open: created=%v err=%v", created, err)
	}
	b, created, err := f.dms.GetOrCreate(dmBobID, dmAliceID)
	if err != nil || created || b.ID != a.ID {
		t.Fatalf("reopen from the other side: room %s created=%v err=%v, want %s", b.ID, created, err, a.ID)
	}
	if !a.IsDM() || a.Category != "" {
		t.Fatalf("room = %+v, want a dm without category", a)
	}
	if _, _, err := f.dms.GetOrCreate(dmAliceID, dmAliceID); !errors.Is(err, ErrDMSelf) {
		t.Fatalf("self DM: err = %v", err)
	}

	// Survives a restart.
	again := NewDirectMessageService(repository.NewDirectMessageRepository(f.db), f.rooms)
	if err := again.LoadFromDB(); err != nil {
		t.Fatal(err)
	}
	if got := again.RoomFor(dmBobID, dmAliceID); got != a.ID {
		t.Fatalf("after reload RoomFor = %q, want %q", got, a.ID)
	}
	if got := again.ListFor(dmAliceID); len(got) != 1 || got[0].OtherUserID != dmBobID {
		t.Fatalf("ListFor = %+v", got)
	}
}

func TestDMChannelListsSkipDMs(t *testing.T) {
	f := newDMFixture(t)
	f.open(t, f.alice, f.bob)
	if rooms := f.rooms.GetRoomsByCategory(""); len(rooms) != 0 {
		t.Fatalf("GetRoomsByCategory(\"\") = %d rooms, want none", len(rooms))
	}
}

func TestDMBlockStopsSendingBothWays(t *testing.T) {
	f := newDMFixture(t)
	room := f.open(t, f.alice, f.bob)
	notified := 0
	f.ps.Subscribe(func(PermissionChange) { notified++ })

	if err := f.dms.SetBlocked(dmAliceID, dmBobID, true); err != nil {
		t.Fatal(err)
	}
	if notified != 1 {
		t.Fatalf("block notified %d times, want 1 (live permission refresh)", notified)
	}
	for name, sub := range map[string]Subject{"alice": f.alice, "bob": f.bob} {
		p := f.ps.RoomPerms(sub, room.ID)
		if !p.Has(permissions.ViewRoom) || p.Has(permissions.SendMessages) || p.Has(permissions.AddReactions) || p.Has(permissions.AttachFiles) {
			t.Fatalf("%s perms while blocked = %b, want read only", name, p)
		}
	}
	if got := f.dms.BlockedBy(dmAliceID); !sameIDs(got, dmBobID) {
		t.Fatalf("BlockedBy = %v", got)
	}
	if err := f.dms.SetBlocked(dmAliceID, dmBobID, false); err != nil {
		t.Fatal(err)
	}
	if !f.ps.CanInRoom(f.bob, room.ID, permissions.SendMessages) {
		t.Fatal("unblocked: bob still can't send")
	}
	if err := f.dms.SetBlocked(dmAliceID, dmAliceID, true); !errors.Is(err, ErrDMSelf) {
		t.Fatalf("self block: err = %v", err)
	}
}

func TestDMNeedsTheSendPermission(t *testing.T) {
	f := newDMFixture(t)
	// A guest (send_direct_messages denied by default) in a DM, e.g. one
	// started before the guest restriction: reads, never sends.
	room := f.open(t, f.alice, f.guest)
	p := f.ps.RoomPerms(f.guest, room.ID)
	if !p.Has(permissions.ViewRoom) || p.Has(permissions.SendMessages) || p.Has(permissions.AddReactions) {
		t.Fatalf("guest perms = %b, want read only", p)
	}
	if !f.ps.CanInRoom(f.alice, room.ID, permissions.SendMessages) {
		t.Fatal("alice lost send in her own DM")
	}
	if f.ps.CanServer(f.guest, permissions.SendDirectMessages) {
		t.Fatal("guests must not get send_direct_messages by default")
	}
	if !f.ps.CanServer(f.alice, permissions.SendDirectMessages) {
		t.Fatal("@everyone must get send_direct_messages by default")
	}
}

func TestDMWithDeletedAccountIsReadOnly(t *testing.T) {
	f := newDMFixture(t)
	room := f.open(t, f.alice, f.bob)
	if err := f.dms.SetBlocked(dmBobID, dmAliceID, true); err != nil {
		t.Fatal(err)
	}
	if err := f.users.Erase(dmBobID, time.Now()); err != nil {
		t.Fatal(err)
	}
	f.dms.ForgetUser(dmBobID)
	if f.dms.Blocked(dmAliceID, dmBobID) {
		t.Fatal("blocks of a deleted account must be forgotten")
	}
	blocks, err := repository.NewDirectMessageRepository(f.db).AllBlocks()
	if err != nil || len(blocks) != 0 {
		t.Fatalf("blocks in the database after erase = %v (err %v)", blocks, err)
	}
	// The DM stays for alice to read, but nobody answers any more.
	if got := f.dms.RoomFor(dmAliceID, dmBobID); got != room.ID {
		t.Fatalf("DM gone after the other account was deleted")
	}
	p := f.ps.RoomPerms(f.alice, room.ID)
	if !p.Has(permissions.ViewRoom) || p.Has(permissions.SendMessages) || p.Has(permissions.AddReactions) {
		t.Fatalf("alice perms after bob's deletion = %b, want read only", p)
	}
}
