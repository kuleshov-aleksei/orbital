package service

import (
	"errors"
	"strings"
	"sync"
	"testing"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/permissions"
	"github.com/kuleshov-aleksei/orbital/internal/repository"
)

// Realistic ids: padded URL-safe base64, like generateUserID.
const (
	botOwnerID = "qkUrdzLDoqslx8EEy2cM7Q=="
	botOtherID = "Zx1_c0LDoqslx8EEy2cM7Q=="
	botGuestID = "Gt9rdzLDoqslx8EEy2cM7Q=="
	botAdminID = "AdmndzLDoqslx8EEy2cM7Q=="
)

type kick struct {
	bot  string
	code int
}

type botFixture struct {
	*permFixture
	svc      *BotService
	accounts *AccountService

	mu     sync.Mutex
	kicks  []kick
	access []string
}

func newBotFixture(t *testing.T) *botFixture {
	t.Helper()
	f := &botFixture{permFixture: newPermFixture(t, nil)}
	f.user(t, botAdminID, models.RoleSuperAdmin, false)
	f.user(t, botOwnerID, models.RoleUser, false)
	f.user(t, botOtherID, models.RoleUser, false)
	f.user(t, botGuestID, models.RoleGuest, true)
	f.svc = NewBotService(repository.NewBotRepository(f.db), f.users, f.ps, nil)
	f.svc.OnKick(func(id string, code int, _ string) {
		f.mu.Lock()
		f.kicks = append(f.kicks, kick{id, code})
		f.mu.Unlock()
	})
	f.svc.OnAccessChanged(func(id string) {
		f.mu.Lock()
		f.access = append(f.access, id)
		f.mu.Unlock()
	})
	f.accounts = NewAccountService(f.users, nil, nil)
	f.accounts.SetBots(f.svc)
	f.accounts.SetPermissionForget(f.ps.ForgetUser)
	f.svc.SetEraser(f.accounts.Erase)
	return f
}

func (f *botFixture) kicked(botID string, code int) bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, k := range f.kicks {
		if k.bot == botID && k.code == code {
			return true
		}
	}
	return false
}


func (f *botFixture) create(t *testing.T, perms uint64, intents ...string) (*BotView, string) {
	t.Helper()
	if intents == nil {
		intents = []string{}
	}
	v, token, err := f.svc.Create(botOwnerID, BotInput{Name: ptr("Helper Bot"), Description: ptr("Helps"),
		PrivacyURL: ptr("https://example.com/privacy"), Permissions: ptr(perms), Intents: ptr(intents)})
	if err != nil {
		t.Fatalf("create: %v", err)
	}
	return v, token
}

func (f *botFixture) botPerms(t *testing.T, botID string) permissions.Permission {
	t.Helper()
	return f.ps.ServerPerms(f.ps.SubjectByID(botID))
}

func TestBotCreateIsPendingAndAuthenticates(t *testing.T) {
	f := newBotFixture(t)
	v, token := f.create(t, uint64(permissions.SendMessages), models.BotIntentPings)

	if v.Status != models.BotStatusPending || v.Name != "Helper Bot" || v.OwnerID != botOwnerID {
		t.Fatalf("unexpected view: %+v", v)
	}
	if v.Permissions != 0 || v.RequestedPermissions != uint64(permissions.SendMessages) {
		t.Fatalf("a pending bot has nothing approved: %+v", v)
	}
	if !strings.HasPrefix(token, v.ID+".") {
		t.Fatalf("token %q does not start with the bot id", token)
	}
	u, err := f.users.GetByID(v.ID)
	if err != nil || u == nil || !u.IsBot || u.AuthProvider != models.AuthProviderBot {
		t.Fatalf("bot account: %+v, %v", u, err)
	}
	bot, user, err := f.svc.Authenticate(token)
	if err != nil || bot.UserID != v.ID || user.ID != v.ID {
		t.Fatalf("authenticate: %v", err)
	}
	for _, bad := range []string{"", "nodot", v.ID + ".", v.ID + ".wrong", botOtherID + "." + strings.SplitN(token, ".", 2)[1]} {
		if _, _, err := f.svc.Authenticate(bad); !errors.Is(err, ErrBotAuth) {
			t.Errorf("token %q: want ErrBotAuth, got %v", bad, err)
		}
	}
	if !f.svc.UnlistedIDs()[v.ID] {
		t.Error("a pending bot must stay out of the member list")
	}
}

func TestBotCreateValidation(t *testing.T) {
	f := newBotFixture(t)
	if _, _, err := f.svc.Create(botGuestID, BotInput{Name: ptr("Guest Bot")}); !errors.Is(err, ErrBotForbidden) {
		t.Errorf("guest: want ErrBotForbidden, got %v", err)
	}
	cases := []BotInput{
		{},
		{Name: ptr("x")},
		{Name: ptr(strings.Repeat("y", 33))},
		{Name: ptr("ok bot"), PrivacyURL: ptr("http://example.com")},
		{Name: ptr("ok bot"), TosURL: ptr("https://user:pw@example.com")},
		{Name: ptr("ok bot"), Description: ptr(strings.Repeat("d", 401))},
		{Name: ptr("ok bot"), Intents: ptr([]string{"everything"})},
	}
	for i, in := range cases {
		if _, _, err := f.svc.Create(botOwnerID, in); !errors.Is(err, ErrBotInvalid) {
			t.Errorf("case %d: want ErrBotInvalid, got %v", i, err)
		}
	}
}

func TestBotOnlyOwnerManages(t *testing.T) {
	f := newBotFixture(t)
	v, _ := f.create(t, 0)
	if _, err := f.svc.GetOwned(botOtherID, v.ID); !errors.Is(err, ErrBotNotFound) {
		t.Errorf("get: %v", err)
	}
	if _, err := f.svc.Update(botOtherID, v.ID, BotInput{Name: ptr("Stolen")}); !errors.Is(err, ErrBotNotFound) {
		t.Errorf("update: %v", err)
	}
	if _, _, err := f.svc.RegenerateToken(botOtherID, v.ID); !errors.Is(err, ErrBotNotFound) {
		t.Errorf("token: %v", err)
	}
	if err := f.svc.Delete(botOtherID, false, v.ID); !errors.Is(err, ErrBotNotFound) {
		t.Errorf("delete: %v", err)
	}
	if _, err := f.svc.OfferTransfer(botOtherID, v.ID, botOtherID); err == nil {
		t.Error("someone else offered the bot")
	}
	list, _, err := f.svc.ListOwned(botOtherID)
	if err != nil || len(list) != 0 {
		t.Errorf("another user lists %d bots (%v)", len(list), err)
	}
}

func TestBotApproveGrantsRequestedThroughManagedRole(t *testing.T) {
	f := newBotFixture(t)
	want := uint64(permissions.SendMessages | permissions.ManageRooms)
	v, _ := f.create(t, want, models.BotIntentPings)

	got, err := f.svc.Approve(botAdminID, v.ID, BotReview{})
	if err != nil {
		t.Fatal(err)
	}
	if got.Status != models.BotStatusApproved || got.Permissions != want || got.RequestedPermissions != 0 {
		t.Fatalf("approved view: %+v", got)
	}
	if len(got.Intents) != 1 || got.Intents[0] != models.BotIntentPings || len(got.RequestedIntents) != 0 {
		t.Fatalf("intents: %+v / %+v", got.Intents, got.RequestedIntents)
	}
	if got.RoleID == "" {
		t.Fatal("no managed role")
	}
	if !f.botPerms(t, v.ID).Has(permissions.ManageRooms) {
		t.Fatal("the bot does not hold its approved permission")
	}
	if f.svc.UnlistedIDs()[v.ID] {
		t.Error("an approved bot belongs in the member list")
	}
}

func TestBotApproveWithFewerPermissions(t *testing.T) {
	f := newBotFixture(t)
	v, _ := f.create(t, uint64(permissions.SendMessages|permissions.Administrator))
	got, err := f.svc.Approve(botAdminID, v.ID, BotReview{Permissions: ptr(uint64(permissions.SendMessages))})
	if err != nil {
		t.Fatal(err)
	}
	if got.Permissions != uint64(permissions.SendMessages) {
		t.Fatalf("permissions %d", got.Permissions)
	}
	if f.botPerms(t, v.ID).Has(permissions.Administrator) {
		t.Fatal("Administrator was not granted, yet the bot has it")
	}
}

func TestBotOwnerIncreaseWaitsDecreaseApplies(t *testing.T) {
	f := newBotFixture(t)
	v, _ := f.create(t, uint64(permissions.SendMessages|permissions.ManageRooms), models.BotIntentPings)
	if _, err := f.svc.Approve(botAdminID, v.ID, BotReview{}); err != nil {
		t.Fatal(err)
	}

	// Ask for KickMembers on top: it waits for review.
	more := uint64(permissions.SendMessages | permissions.ManageRooms | permissions.KickMembers)
	got, err := f.svc.Update(botOwnerID, v.ID, BotInput{Permissions: ptr(more)})
	if err != nil {
		t.Fatal(err)
	}
	if got.RequestedPermissions != uint64(permissions.KickMembers) {
		t.Fatalf("requested %d", got.RequestedPermissions)
	}
	if f.botPerms(t, v.ID).Has(permissions.KickMembers) {
		t.Fatal("an unapproved increase took effect")
	}

	// Drop ManageRooms (and the pending request): applies at once.
	f.access = nil
	got, err = f.svc.Update(botOwnerID, v.ID, BotInput{Permissions: ptr(uint64(permissions.SendMessages))})
	if err != nil {
		t.Fatal(err)
	}
	if got.Permissions != uint64(permissions.SendMessages) || got.RequestedPermissions != 0 {
		t.Fatalf("after decrease: %+v", got)
	}
	if f.botPerms(t, v.ID).Has(permissions.ManageRooms) {
		t.Fatal("the removed permission still applies")
	}
	if len(f.access) == 0 {
		t.Error("the gateway was not told about the change")
	}

	// Ask for an intent: pending. Drop the approved one: applies and the
	// live connection is closed so it identifies again.
	got, err = f.svc.Update(botOwnerID, v.ID, BotInput{Intents: ptr([]string{models.BotIntentVoiceStates})})
	if err != nil {
		t.Fatal(err)
	}
	if len(got.Intents) != 0 || len(got.RequestedIntents) != 1 || got.RequestedIntents[0] != models.BotIntentVoiceStates {
		t.Fatalf("intents %+v / %+v", got.Intents, got.RequestedIntents)
	}
	if !f.kicked(v.ID, BotCloseInvalidIntents) {
		t.Error("dropping an approved intent did not close the connection")
	}

	// The super admin approves the pending requests.
	if _, err := f.svc.Update(botOwnerID, v.ID, BotInput{Permissions: ptr(uint64(permissions.SendMessages | permissions.KickMembers))}); err != nil {
		t.Fatal(err)
	}
	got, err = f.svc.Approve(botAdminID, v.ID, BotReview{})
	if err != nil {
		t.Fatal(err)
	}
	if !f.botPerms(t, v.ID).Has(permissions.KickMembers) || len(got.Intents) != 1 {
		t.Fatalf("approved requests did not apply: %+v", got)
	}
}

func TestBotRejectAndDeclineRequests(t *testing.T) {
	f := newBotFixture(t)
	v, _ := f.create(t, uint64(permissions.SendMessages))
	got, err := f.svc.Reject(botAdminID, v.ID, "no description")
	if err != nil {
		t.Fatal(err)
	}
	if got.Status != models.BotStatusRejected || got.StatusReason != "no description" {
		t.Fatalf("rejected view: %+v", got)
	}
	if !f.svc.UnlistedIDs()[v.ID] {
		t.Error("a rejected bot must stay out of the member list")
	}
	if _, err := f.svc.Reject(botAdminID, v.ID, ""); !errors.Is(err, ErrBotConflict) {
		t.Errorf("rejecting twice: %v", err)
	}

	// Approved bot with a pending increase: reject declines the request only.
	if _, err := f.svc.Approve(botAdminID, v.ID, BotReview{}); err != nil {
		t.Fatal(err)
	}
	if _, err := f.svc.Update(botOwnerID, v.ID, BotInput{Permissions: ptr(uint64(permissions.SendMessages | permissions.ManageRoles))}); err != nil {
		t.Fatal(err)
	}
	got, err = f.svc.Reject(botAdminID, v.ID, "not needed")
	if err != nil {
		t.Fatal(err)
	}
	if got.Status != models.BotStatusApproved || got.RequestedPermissions != 0 || got.Permissions != uint64(permissions.SendMessages) {
		t.Fatalf("declined requests: %+v", got)
	}
}

func TestBotSuspendKicksAndSuperAdminCanStrip(t *testing.T) {
	f := newBotFixture(t)
	v, _ := f.create(t, uint64(permissions.SendMessages|permissions.KickMembers))
	if _, err := f.svc.SetSuspended(botAdminID, v.ID, true, ""); !errors.Is(err, ErrBotConflict) {
		t.Errorf("suspending a pending bot: %v", err)
	}
	if _, err := f.svc.Approve(botAdminID, v.ID, BotReview{}); err != nil {
		t.Fatal(err)
	}
	got, err := f.svc.SetSuspended(botAdminID, v.ID, true, "spam")
	if err != nil || got.Status != models.BotStatusSuspended {
		t.Fatalf("suspend: %+v, %v", got, err)
	}
	if !f.kicked(v.ID, BotCloseSuspended) {
		t.Error("suspension did not close the connection")
	}
	// A rogue bot loses rights at once, suspended or not.
	if _, err := f.svc.SetAccess(botAdminID, v.ID, BotReview{Permissions: ptr(uint64(0))}); err != nil {
		t.Fatal(err)
	}
	if f.botPerms(t, v.ID).Has(permissions.KickMembers) {
		t.Fatal("stripped permission still applies")
	}
	if got, err := f.svc.SetSuspended(botAdminID, v.ID, false, ""); err != nil || got.Status != models.BotStatusApproved {
		t.Fatalf("unsuspend: %+v, %v", got, err)
	}
}

func TestBotRegenerateTokenRevokesOld(t *testing.T) {
	f := newBotFixture(t)
	v, old := f.create(t, 0)
	_, fresh, err := f.svc.RegenerateToken(botOwnerID, v.ID)
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := f.svc.Authenticate(old); !errors.Is(err, ErrBotAuth) {
		t.Errorf("old token still works: %v", err)
	}
	if _, _, err := f.svc.Authenticate(fresh); err != nil {
		t.Errorf("new token: %v", err)
	}
	if !f.kicked(v.ID, BotCloseTokenRegenerated) {
		t.Error("the live connection was not closed")
	}
}

func TestBotTransferNeedsAcceptance(t *testing.T) {
	f := newBotFixture(t)
	v, oldToken := f.create(t, 0)
	if _, err := f.svc.OfferTransfer(botOwnerID, v.ID, botGuestID); !errors.Is(err, ErrBotInvalid) {
		t.Errorf("offer to a guest: %v", err)
	}
	if _, err := f.svc.OfferTransfer(botOwnerID, v.ID, v.ID); !errors.Is(err, ErrBotInvalid) {
		t.Errorf("offer to a bot: %v", err)
	}
	if _, err := f.svc.OfferTransfer(botOwnerID, v.ID, botOtherID); err != nil {
		t.Fatal(err)
	}
	// Still the owner's until accepted; only the recipient may answer.
	if _, err := f.svc.GetOwned(botOwnerID, v.ID); err != nil {
		t.Fatalf("owner lost the bot before acceptance: %v", err)
	}
	if _, err := f.svc.AnswerTransfer(botGuestID, v.ID, true); err == nil {
		t.Error("someone else accepted the transfer")
	}
	_, offered, err := f.svc.ListOwned(botOtherID)
	if err != nil || len(offered) != 1 {
		t.Fatalf("offered: %d, %v", len(offered), err)
	}
	if _, err := f.svc.AnswerTransfer(botOtherID, v.ID, true); err != nil {
		t.Fatal(err)
	}
	if _, err := f.svc.GetOwned(botOwnerID, v.ID); !errors.Is(err, ErrBotNotFound) {
		t.Errorf("old owner still owns it: %v", err)
	}
	if _, err := f.svc.GetOwned(botOtherID, v.ID); err != nil {
		t.Errorf("new owner: %v", err)
	}
	// The old owner's token and live connection end with the transfer.
	if _, _, err := f.svc.Authenticate(oldToken); !errors.Is(err, ErrBotAuth) {
		t.Errorf("old owner's token still works after transfer: %v", err)
	}
	if !f.kicked(v.ID, BotCloseTokenRegenerated) {
		t.Error("gateway connection not closed on transfer")
	}
	_, newToken, err := f.svc.RegenerateToken(botOtherID, v.ID)
	if err != nil {
		t.Fatal(err)
	}
	// Declined: nothing changes.
	if _, err := f.svc.OfferTransfer(botOtherID, v.ID, botOwnerID); err != nil {
		t.Fatal(err)
	}
	if _, err := f.svc.AnswerTransfer(botOwnerID, v.ID, false); err != nil {
		t.Fatal(err)
	}
	if _, err := f.svc.GetOwned(botOtherID, v.ID); err != nil {
		t.Errorf("declined transfer moved the bot: %v", err)
	}
	if _, _, err := f.svc.Authenticate(newToken); err != nil {
		t.Errorf("declined transfer revoked the token: %v", err)
	}
}

func TestBotDeleteErasesAccountAndRole(t *testing.T) {
	f := newBotFixture(t)
	v, token := f.create(t, uint64(permissions.SendMessages))
	got, err := f.svc.Approve(botAdminID, v.ID, BotReview{})
	if err != nil {
		t.Fatal(err)
	}
	if err := f.svc.Delete(botOwnerID, false, v.ID); err != nil {
		t.Fatal(err)
	}
	u, _ := f.users.GetByID(v.ID)
	if u == nil || u.DeletedAt == nil || u.Nickname != repository.DeletedBotNickname {
		t.Fatalf("tombstone: %+v", u)
	}
	if !f.kicked(v.ID, BotCloseDeleted) {
		t.Error("the connection was not closed")
	}
	if _, _, err := f.svc.Authenticate(token); !errors.Is(err, ErrBotAuth) {
		t.Errorf("deleted bot's token: %v", err)
	}
	for _, r := range f.ps.Roles() {
		if r.ID == got.RoleID {
			t.Fatal("the managed role survived")
		}
	}
	reloaded := NewPermissionService(repository.NewRBACRepository(f.db), f.rooms, f.cats, nil)
	if err := reloaded.LoadFromDB(); err != nil {
		t.Fatal(err)
	}
	for _, r := range reloaded.Roles() {
		if r.ManagedBy == v.ID {
			t.Fatal("the managed role is still in the database")
		}
	}
}

func TestOwnerDeletionDeletesTheirBots(t *testing.T) {
	f := newBotFixture(t)
	v, _ := f.create(t, 0)
	if _, err := f.svc.OfferTransfer(botOwnerID, v.ID, botOtherID); err != nil {
		t.Fatal(err)
	}
	if err := f.accounts.Erase(botOwnerID); err != nil {
		t.Fatal(err)
	}
	u, _ := f.users.GetByID(v.ID)
	if u == nil || u.DeletedAt == nil {
		t.Fatalf("the owner's bot survived: %+v", u)
	}
	if _, offered, _ := f.svc.ListOwned(botOtherID); len(offered) != 0 {
		t.Error("a transfer of a deleted bot is still offered")
	}
}

func TestManagedRoleIsProtected(t *testing.T) {
	f := newBotFixture(t)
	v, _ := f.create(t, uint64(permissions.SendMessages))
	got, err := f.svc.Approve(botAdminID, v.ID, BotReview{})
	if err != nil {
		t.Fatal(err)
	}
	// A role manager below the owner (Administrator: every bit).
	mod := f.user(t, "ModrdzLDoqslx8EEy2cM7Q==", models.RoleUser, false)
	owner := f.ps.SubjectByID(botAdminID)
	adminRole, err := f.ps.CreateRole(owner, RoleInput{Name: ptr("Mods"), Permissions: ptr(uint64(permissions.Administrator))})
	if err != nil {
		t.Fatal(err)
	}
	if err := f.ps.ReorderRoles(owner, map[string]int{adminRole.ID: 10}); err != nil {
		t.Fatal(err)
	}
	if _, err := f.ps.SetUserRoles(owner, mod.UserID, []string{adminRole.ID}); err != nil {
		t.Fatal(err)
	}

	if err := f.ps.DeleteRole(mod, got.RoleID); !errors.Is(err, ErrRBACInvalid) {
		t.Errorf("delete: %v", err)
	}
	if _, err := f.ps.UpdateRole(mod, got.RoleID, RoleInput{Permissions: ptr(uint64(permissions.All))}); !errors.Is(err, ErrPermissionDenied) {
		t.Errorf("perms by a manager: %v", err)
	}
	if _, err := f.ps.UpdateRole(mod, got.RoleID, RoleInput{Name: ptr("Renamed")}); !errors.Is(err, ErrRBACInvalid) {
		t.Errorf("rename: %v", err)
	}
	if _, err := f.ps.UpdateRole(mod, got.RoleID, RoleInput{Color: ptr("#ff0000")}); err != nil {
		t.Errorf("colour: %v", err)
	}
	if _, err := f.ps.SetUserRoles(mod, botOtherID, []string{got.RoleID}); !errors.Is(err, ErrRBACInvalid) {
		t.Errorf("assign to someone else: %v", err)
	}
	// Changing the bot's other roles keeps its managed role.
	final, err := f.ps.SetUserRoles(mod, v.ID, nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(final) != 1 || final[0] != got.RoleID {
		t.Fatalf("managed role dropped: %v", final)
	}
	// Another role would widen what the super admin approved: only the
	// owner may add one to a bot.
	low, err := f.ps.CreateRole(owner, RoleInput{Name: ptr("Helpers"), Permissions: ptr(uint64(permissions.ManageRooms))})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.ps.SetUserRoles(mod, v.ID, []string{low.ID}); !errors.Is(err, ErrPermissionDenied) {
		t.Errorf("manager adding a role to a bot: %v", err)
	}
	if _, err := f.ps.SetUserRoles(owner, v.ID, []string{low.ID}); err != nil {
		t.Errorf("owner adding a role to a bot: %v", err)
	}
	if final, err := f.ps.SetUserRoles(mod, v.ID, nil); err != nil || len(final) != 1 {
		t.Errorf("manager removing a bot's extra role: %v %v", final, err)
	}
	// The super admin may edit its permissions directly.
	if _, err := f.ps.UpdateRole(owner, got.RoleID, RoleInput{Permissions: ptr(uint64(0))}); err != nil {
		t.Errorf("owner: %v", err)
	}
}

func TestBotAccountsCannotSignIn(t *testing.T) {
	f := newBotFixture(t)
	v, _ := f.create(t, 0)
	u, _ := f.users.GetByID(v.ID)
	auth := &AuthService{}
	if _, _, err := auth.StartSession(u, SessionMeta{}); !errors.Is(err, ErrBotAccount) {
		t.Errorf("start session: %v", err)
	}
	if _, _, err := auth.GenerateJWT(u); !errors.Is(err, ErrBotAccount) {
		t.Errorf("jwt: %v", err)
	}
	if err := auth.CheckSession(&models.JWTClaims{UserID: u.ID}, u); !errors.Is(err, ErrBotAccount) {
		t.Errorf("check session: %v", err)
	}
}

func TestBotProfileOnlyOnceListed(t *testing.T) {
	f := newBotFixture(t)
	v, _ := f.create(t, 0)
	if _, err := f.svc.Profile(v.ID); !errors.Is(err, ErrBotNotFound) {
		t.Fatalf("pending bot profile: %v", err)
	}
	if _, err := f.svc.Approve(botAdminID, v.ID, BotReview{}); err != nil {
		t.Fatal(err)
	}
	p, err := f.svc.Profile(v.ID)
	if err != nil || p.ID != v.ID || p.Description != "Helps" {
		t.Fatalf("approved bot profile: %+v, %v", p, err)
	}
}

func TestBotOfficialMarkIsSuperAdminsAndClearedOnTransfer(t *testing.T) {
	f := newBotFixture(t)
	var changed []*models.User
	f.svc.SetUserChanged(func(u *models.User) {
		f.mu.Lock()
		changed = append(changed, u)
		f.mu.Unlock()
	})
	v, _ := f.create(t, 0)
	if _, err := f.svc.SetOfficial(botAdminID, v.ID, true); !errors.Is(err, ErrBotConflict) {
		t.Errorf("marking a pending bot official: %v", err)
	}
	if _, err := f.svc.Approve(botAdminID, v.ID, BotReview{}); err != nil {
		t.Fatal(err)
	}
	f.mu.Lock()
	changed = nil
	f.mu.Unlock()

	got, err := f.svc.SetOfficial(botAdminID, v.ID, true)
	if err != nil || !got.Official {
		t.Fatalf("set official: %+v, %v", got, err)
	}
	f.mu.Lock()
	if len(changed) != 1 || !changed[0].IsOfficialBot {
		t.Fatalf("members were not told: %+v", changed)
	}
	f.mu.Unlock()
	// Every read of the account carries the mark (member list, broadcasts).
	if u, err := f.users.GetByID(v.ID); err != nil || !u.IsOfficialBot || !models.NewPublicUser(u, false).IsOfficialBot {
		t.Fatalf("GetByID: %+v, %v", u, err)
	}
	all, err := f.users.GetAll()
	if err != nil {
		t.Fatal(err)
	}
	for _, u := range all {
		if u.IsOfficialBot != (u.ID == v.ID) {
			t.Errorf("GetAll: %s official=%v", u.ID, u.IsOfficialBot)
		}
	}
	// Suspended bots keep it; it can be taken away.
	if _, err := f.svc.SetSuspended(botAdminID, v.ID, true, ""); err != nil {
		t.Fatal(err)
	}
	if got, err := f.svc.SetOfficial(botAdminID, v.ID, false); err != nil || got.Official {
		t.Fatalf("unset official: %+v, %v", got, err)
	}
	if u, _ := f.users.GetByID(v.ID); u.IsOfficialBot {
		t.Fatal("the mark is still read after removal")
	}
	if _, err := f.svc.SetSuspended(botAdminID, v.ID, false, ""); err != nil {
		t.Fatal(err)
	}

	// The new owner runs other code: a transfer clears the mark.
	if _, err := f.svc.SetOfficial(botAdminID, v.ID, true); err != nil {
		t.Fatal(err)
	}
	if _, err := f.svc.OfferTransfer(botOwnerID, v.ID, botOtherID); err != nil {
		t.Fatal(err)
	}
	moved, err := f.svc.AnswerTransfer(botOtherID, v.ID, true)
	if err != nil || moved.Official {
		t.Fatalf("transfer kept the mark: %+v, %v", moved, err)
	}
	f.mu.Lock()
	last := changed[len(changed)-1]
	f.mu.Unlock()
	if last.ID != v.ID || last.IsOfficialBot {
		t.Fatalf("members were not told the mark is gone: %+v", last)
	}
}
