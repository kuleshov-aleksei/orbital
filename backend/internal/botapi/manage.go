package botapi

import (
	"context"
	"errors"
	"log"
	"net/http"
	"slices"
	"strings"

	"github.com/gorilla/mux"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/permissions"
	"github.com/kuleshov-aleksei/orbital/internal/service"
)

// Roles, rooms, overwrites, members and voice states. Every action runs
// the PermissionService and room handler checks with the bot's subject:
// manage_roles and the role hierarchy for roles, manage_rooms for rooms,
// both for overwrites. Rooms a bot can't view answer 404, as for users.

// RoomActions creates, edits and deletes rooms (handlers.RoomHandler), with
// the same checks and broadcasts as the user API.
type RoomActions interface {
	CreateRoomAs(sub service.Subject, req models.CreateRoomRequest) (*models.Room, error)
	UpdateRoomAs(sub service.Subject, roomID string, req models.UpdateRoomRequest) (*models.Room, error)
	DeleteRoomAs(ctx context.Context, sub service.Subject, roomID string) error
}

// RoomState reads rooms and who is in them (service.RoomService).
type RoomState interface {
	GetRoom(roomID string) (*models.Room, bool)
	GetRooms() []models.Room
	GetRoomUsers(roomID string) []models.RoomUser
}

// Categories lists room categories (service.CategoryService).
type Categories interface {
	GetCategories() []models.Category
}

// MemberList reads members as bots see them (the gateway).
type MemberList interface {
	Members() ([]Member, error)
	Member(userID string) *Member
}

// Category is a room category the bot can see.
type Category struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Position int    `json:"position"`
}

// RoleCreate is the body of POST /roles.
type RoleCreate struct {
	Name            string `json:"name"`
	Color           string `json:"color"`
	Permissions     uint64 `json:"permissions"`
	DenyPermissions uint64 `json:"deny_permissions"`
}

// RoleEdit is the body of PATCH /roles/{id}: a missing field stays.
type RoleEdit struct {
	Name            *string `json:"name"`
	Color           *string `json:"color"`
	Permissions     *uint64 `json:"permissions"`
	DenyPermissions *uint64 `json:"deny_permissions"`
}

// RoomCreate is the body of POST /rooms. Type is voice (the default) or
// text. Without category_id the room goes to the "general" category.
type RoomCreate struct {
	Name       string `json:"name"`
	Type       string `json:"type"`
	CategoryID string `json:"category_id"`
	MaxUsers   int    `json:"max_users"`
}

// RoomEdit is the body of PATCH /rooms/{id}: a missing field stays.
type RoomEdit struct {
	Name       string `json:"name"`
	CategoryID string `json:"category_id"`
	MaxUsers   int    `json:"max_users"`
}

// Overwrite is a room permission overwrite. SubjectType is role or user.
type Overwrite struct {
	SubjectType string `json:"subject_type"`
	SubjectID   string `json:"subject_id"`
	Allow       uint64 `json:"allow"`
	Deny        uint64 `json:"deny"`
}

// OverwriteSet is the body of PUT /rooms/{id}/overwrites/{type}/{id}.
type OverwriteSet struct {
	Allow uint64 `json:"allow"`
	Deny  uint64 `json:"deny"`
}

func (a *REST) registerManage(s *mux.Router, h func(fn func(w http.ResponseWriter, r *http.Request, bot *authed)) http.Handler) {
	s.Handle("/roles", h(a.listRoles)).Methods(http.MethodGet)
	s.Handle("/roles", h(a.createRole)).Methods(http.MethodPost)
	s.Handle("/roles/{id}", h(a.editRole)).Methods(http.MethodPatch)
	s.Handle("/roles/{id}", h(a.deleteRole)).Methods(http.MethodDelete)
	s.Handle("/members", h(a.listMembers)).Methods(http.MethodGet)
	s.Handle("/members/{user_id}", h(a.member)).Methods(http.MethodGet)
	s.Handle("/members/{user_id}/roles/{role_id}", h(a.memberRole(true))).Methods(http.MethodPut)
	s.Handle("/members/{user_id}/roles/{role_id}", h(a.memberRole(false))).Methods(http.MethodDelete)
	s.Handle("/categories", h(a.listCategories)).Methods(http.MethodGet)
	s.Handle("/rooms", h(a.listRooms)).Methods(http.MethodGet)
	s.Handle("/rooms", h(a.createRoom)).Methods(http.MethodPost)
	s.Handle("/rooms/{id}", h(a.getRoom)).Methods(http.MethodGet)
	s.Handle("/rooms/{id}", h(a.editRoom)).Methods(http.MethodPatch)
	s.Handle("/rooms/{id}", h(a.deleteRoom)).Methods(http.MethodDelete)
	s.Handle("/rooms/{id}/overwrites", h(a.listOverwrites)).Methods(http.MethodGet)
	s.Handle("/rooms/{id}/overwrites/{subject_type}/{subject_id}", h(a.putOverwrite)).Methods(http.MethodPut)
	s.Handle("/rooms/{id}/overwrites/{subject_type}/{subject_id}", h(a.deleteOverwrite)).Methods(http.MethodDelete)
	s.Handle("/rooms/{id}/voice-states", h(a.voiceStates)).Methods(http.MethodGet)
}

func (b *authed) subject() service.Subject { return service.SubjectFromUser(b.user) }

// writeRBACError maps PermissionService and room action errors.
func writeRBACError(w http.ResponseWriter, err error) {
	msg := func(sentinel error) string { return strings.TrimPrefix(err.Error(), sentinel.Error()+": ") }
	switch {
	case errors.Is(err, service.ErrRBACNotFound):
		writeError(w, http.StatusNotFound, "not_found", "not found")
	case errors.Is(err, service.ErrPermissionDenied):
		writeError(w, http.StatusForbidden, "forbidden", msg(service.ErrPermissionDenied))
	case errors.Is(err, service.ErrRBACInvalid):
		writeError(w, http.StatusBadRequest, "invalid", msg(service.ErrRBACInvalid))
	default:
		log.Printf("[BotAPI] Management action failed: %v", err)
		writeError(w, http.StatusServiceUnavailable, "unavailable", "temporarily unavailable, retry later")
	}
}

// manageReady answers 503 when the server runs without RBAC (tests, a
// memory-only setup).
func (a *REST) manageReady(w http.ResponseWriter) bool {
	if a.deps.Perms == nil {
		writeError(w, http.StatusServiceUnavailable, "unavailable", "roles are not available")
		return false
	}
	return true
}

// ---- roles -----------------------------------------------------------------

func (a *REST) findRole(id string) (models.Role, bool) {
	for _, r := range a.deps.Perms.Roles() {
		if r.ID == id {
			return r, true
		}
	}
	return models.Role{}, false
}

func (a *REST) listRoles(w http.ResponseWriter, _ *http.Request, _ *authed) {
	if !a.manageReady(w) {
		return
	}
	out := []Role{}
	for _, r := range a.deps.Perms.Roles() {
		out = append(out, roleOut(r))
	}
	writeJSON(w, http.StatusOK, out)
}

func (a *REST) createRole(w http.ResponseWriter, r *http.Request, b *authed) {
	if !a.manageReady(w) {
		return
	}
	var req RoleCreate
	if !decode(w, r, &req) {
		return
	}
	role, err := a.deps.Perms.CreateRole(b.subject(), service.RoleInput{
		Name: &req.Name, Color: &req.Color, Permissions: &req.Permissions, DenyPermissions: &req.DenyPermissions})
	if err != nil {
		writeRBACError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, roleOut(*role))
}

// ownRole refuses changes to the bot's own managed role: its permissions
// are what the super admin approved.
func ownRole(w http.ResponseWriter, b *authed, role models.Role) bool {
	if role.ManagedBy == b.bot.UserID {
		writeError(w, http.StatusForbidden, "forbidden", "a bot can't change its own role")
		return true
	}
	return false
}

func (a *REST) editRole(w http.ResponseWriter, r *http.Request, b *authed) {
	if !a.manageReady(w) {
		return
	}
	role, ok := a.findRole(mux.Vars(r)["id"])
	if !ok {
		writeError(w, http.StatusNotFound, "not_found", "role not found")
		return
	}
	if ownRole(w, b, role) {
		return
	}
	var req RoleEdit
	if !decode(w, r, &req) {
		return
	}
	updated, err := a.deps.Perms.UpdateRole(b.subject(), role.ID, service.RoleInput{
		Name: req.Name, Color: req.Color, Permissions: req.Permissions, DenyPermissions: req.DenyPermissions})
	if err != nil {
		writeRBACError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, roleOut(*updated))
}

func (a *REST) deleteRole(w http.ResponseWriter, r *http.Request, b *authed) {
	if !a.manageReady(w) {
		return
	}
	role, ok := a.findRole(mux.Vars(r)["id"])
	if !ok {
		writeError(w, http.StatusNotFound, "not_found", "role not found")
		return
	}
	if ownRole(w, b, role) {
		return
	}
	if err := a.deps.Perms.DeleteRole(b.subject(), role.ID); err != nil {
		writeRBACError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// ---- members ---------------------------------------------------------------

func (a *REST) listMembers(w http.ResponseWriter, _ *http.Request, b *authed) {
	// The whole member list is what the members intent is for: a bot
	// without it sees users only one by one.
	if !slices.Contains(b.bot.ApprovedIntents, models.BotIntentMembers) {
		writeError(w, http.StatusForbidden, "missing_intent", "the members intent is not approved for this bot")
		return
	}
	if a.deps.Members == nil {
		writeJSON(w, http.StatusOK, []Member{})
		return
	}
	list, err := a.deps.Members.Members()
	if err != nil {
		writeRBACError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, list)
}

func (a *REST) member(w http.ResponseWriter, r *http.Request, _ *authed) {
	var m *Member
	if a.deps.Members != nil {
		m = a.deps.Members.Member(mux.Vars(r)["user_id"])
	}
	if m == nil {
		writeError(w, http.StatusNotFound, "not_found", "member not found")
		return
	}
	writeJSON(w, http.StatusOK, m)
}

// memberRole handles PUT (add) and DELETE /members/{user_id}/roles/{role_id}.
// Both are idempotent. The hierarchy applies; only the server owner may give
// a bot another role.
func (a *REST) memberRole(add bool) func(w http.ResponseWriter, r *http.Request, b *authed) {
	return func(w http.ResponseWriter, r *http.Request, b *authed) {
		if !a.manageReady(w) {
			return
		}
		vars := mux.Vars(r)
		userID, roleID := vars["user_id"], vars["role_id"]
		if a.deps.Users(userID) == nil {
			writeError(w, http.StatusNotFound, "not_found", "member not found")
			return
		}
		role, ok := a.findRole(roleID)
		if !ok {
			writeError(w, http.StatusNotFound, "not_found", "role not found")
			return
		}
		if ownRole(w, b, role) {
			return
		}
		current := a.deps.Perms.UserRoleIDs(userID)
		has := slices.Contains(current, roleID)
		if has == add {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next := slices.DeleteFunc(slices.Clone(current), func(id string) bool { return id == roleID })
		if add {
			next = append(next, roleID)
		}
		if _, err := a.deps.Perms.SetUserRoles(b.subject(), userID, next); err != nil {
			writeRBACError(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

// ---- categories and rooms --------------------------------------------------

func (a *REST) listCategories(w http.ResponseWriter, _ *http.Request, b *authed) {
	out := []Category{}
	if a.deps.Categories != nil && a.deps.Perms != nil {
		sub := b.subject()
		for _, c := range a.deps.Categories.GetCategories() {
			if a.deps.Perms.CanSeeCategory(sub, c.ID) {
				out = append(out, Category{ID: c.ID, Name: c.Name, Position: c.SortOrder})
			}
		}
	}
	writeJSON(w, http.StatusOK, out)
}

// viewRoom returns a room the bot can view (not a direct message), or
// answers 404.
func (a *REST) viewRoom(w http.ResponseWriter, b *authed, roomID string) (*models.Room, permissions.Permission, bool) {
	if a.deps.RoomState == nil || a.deps.Perms == nil {
		writeError(w, http.StatusNotFound, "not_found", "room not found")
		return nil, 0, false
	}
	room, ok := a.deps.RoomState.GetRoom(roomID)
	if !ok || room.IsDM() {
		writeError(w, http.StatusNotFound, "not_found", "room not found")
		return nil, 0, false
	}
	perms := a.deps.Perms.RoomPerms(b.subject(), roomID)
	if !perms.Has(permissions.ViewRoom) {
		writeError(w, http.StatusNotFound, "not_found", "room not found")
		return nil, 0, false
	}
	return room, perms, true
}

// roomFor is a room with the bot's permissions in it.
func (a *REST) roomFor(b *authed, room *models.Room) Room {
	return roomOut(room, uint64(a.deps.Perms.RoomPerms(b.subject(), room.ID)))
}

func (a *REST) listRooms(w http.ResponseWriter, _ *http.Request, b *authed) {
	out := []Room{}
	if a.deps.RoomState != nil && a.deps.Perms != nil {
		sub := b.subject()
		for _, room := range a.deps.RoomState.GetRooms() {
			if room.IsDM() {
				continue
			}
			if p := a.deps.Perms.RoomPerms(sub, room.ID); p.Has(permissions.ViewRoom) {
				out = append(out, roomOut(&room, uint64(p)))
			}
		}
	}
	writeJSON(w, http.StatusOK, out)
}

func (a *REST) getRoom(w http.ResponseWriter, r *http.Request, b *authed) {
	room, perms, ok := a.viewRoom(w, b, mux.Vars(r)["id"])
	if !ok {
		return
	}
	writeJSON(w, http.StatusOK, roomOut(room, uint64(perms)))
}

func (a *REST) roomsReady(w http.ResponseWriter) bool {
	if a.deps.RoomActions == nil || a.deps.Perms == nil {
		writeError(w, http.StatusServiceUnavailable, "unavailable", "rooms are not available")
		return false
	}
	return true
}

func (a *REST) createRoom(w http.ResponseWriter, r *http.Request, b *authed) {
	if !a.roomsReady(w) {
		return
	}
	var req RoomCreate
	if !decode(w, r, &req) {
		return
	}
	switch req.Type {
	case "", models.RoomTypeVoice, models.RoomTypeText:
	default:
		writeError(w, http.StatusBadRequest, "invalid", "type must be voice or text")
		return
	}
	room, err := a.deps.RoomActions.CreateRoomAs(b.subject(), models.CreateRoomRequest{
		Name: req.Name, Type: req.Type, CategoryID: req.CategoryID, MaxUsers: req.MaxUsers})
	if err != nil {
		writeRBACError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, a.roomFor(b, room))
}

func (a *REST) editRoom(w http.ResponseWriter, r *http.Request, b *authed) {
	if !a.roomsReady(w) {
		return
	}
	var req RoomEdit
	if !decode(w, r, &req) {
		return
	}
	room, err := a.deps.RoomActions.UpdateRoomAs(b.subject(), mux.Vars(r)["id"], models.UpdateRoomRequest{
		Name: req.Name, Category: req.CategoryID, MaxUsers: req.MaxUsers})
	if err != nil {
		writeRBACError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, a.roomFor(b, room))
}

func (a *REST) deleteRoom(w http.ResponseWriter, r *http.Request, b *authed) {
	if !a.roomsReady(w) {
		return
	}
	if err := a.deps.RoomActions.DeleteRoomAs(r.Context(), b.subject(), mux.Vars(r)["id"]); err != nil {
		writeRBACError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// ---- overwrites ------------------------------------------------------------

func (a *REST) listOverwrites(w http.ResponseWriter, r *http.Request, b *authed) {
	room, perms, ok := a.viewRoom(w, b, mux.Vars(r)["id"])
	if !ok {
		return
	}
	// Overwrites reveal who can see what: manage_rooms, as for users.
	if !perms.Has(permissions.ManageRooms) {
		writeError(w, http.StatusForbidden, "forbidden", "manage_rooms required")
		return
	}
	out := []Overwrite{}
	for _, o := range a.deps.Perms.Overwrites(models.OverwriteTargetRoom, room.ID) {
		out = append(out, Overwrite{SubjectType: o.SubjectType, SubjectID: o.SubjectID, Allow: o.Allow, Deny: o.Deny})
	}
	writeJSON(w, http.StatusOK, out)
}

// ownSubject refuses overwrites on the bot itself or its own role: they
// would change what the super admin approved.
func ownSubject(w http.ResponseWriter, b *authed, subjectType, subjectID string) bool {
	if (subjectType == models.OverwriteSubjectUser && subjectID == b.bot.UserID) ||
		(subjectType == models.OverwriteSubjectRole && subjectID == b.bot.RoleID) {
		writeError(w, http.StatusForbidden, "forbidden", "a bot can't change its own overwrites")
		return true
	}
	return false
}

func (a *REST) putOverwrite(w http.ResponseWriter, r *http.Request, b *authed) {
	vars := mux.Vars(r)
	room, _, ok := a.viewRoom(w, b, vars["id"])
	if !ok || ownSubject(w, b, vars["subject_type"], vars["subject_id"]) {
		return
	}
	var req OverwriteSet
	if !decode(w, r, &req) {
		return
	}
	o, err := a.deps.Perms.SetOverwrite(b.subject(), models.PermissionOverwrite{
		TargetType: models.OverwriteTargetRoom, TargetID: room.ID,
		SubjectType: vars["subject_type"], SubjectID: vars["subject_id"], Allow: req.Allow, Deny: req.Deny,
	})
	if err != nil {
		writeRBACError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, Overwrite{SubjectType: o.SubjectType, SubjectID: o.SubjectID, Allow: o.Allow, Deny: o.Deny})
}

func (a *REST) deleteOverwrite(w http.ResponseWriter, r *http.Request, b *authed) {
	vars := mux.Vars(r)
	room, _, ok := a.viewRoom(w, b, vars["id"])
	if !ok || ownSubject(w, b, vars["subject_type"], vars["subject_id"]) {
		return
	}
	if err := a.deps.Perms.DeleteOverwrite(b.subject(), models.OverwriteTargetRoom, room.ID,
		vars["subject_type"], vars["subject_id"]); err != nil {
		writeRBACError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// ---- voice -----------------------------------------------------------------

func (a *REST) voiceStates(w http.ResponseWriter, r *http.Request, b *authed) {
	room, _, ok := a.viewRoom(w, b, mux.Vars(r)["id"])
	if !ok {
		return
	}
	out := []VoiceState{}
	if !room.HasChat() {
		for _, u := range a.deps.RoomState.GetRoomUsers(room.ID) {
			out = append(out, VoiceState{UserID: u.ID, RoomID: room.ID, Muted: u.IsMuted, Deafened: u.IsDeafened,
				ScreenSharing: u.IsScreenSharing, Camera: u.IsCameraEnabled})
		}
	}
	writeJSON(w, http.StatusOK, out)
}
