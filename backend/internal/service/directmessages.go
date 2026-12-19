package service

import (
	"errors"
	"sort"
	"sync"
	"time"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/permissions"
	"github.com/kuleshov-aleksei/orbital/internal/repository"
)

// Direct messages (docs/specs/CHAT_SYSTEM.md "Direct messages").
//
// A DM is a rooms row with type "dm" whose two members live here. Everything
// keyed by room id (chat store, broadcasts, unread, push, attachments) works
// unchanged; PermissionService gives the two members a fixed permission set
// and everyone else nothing (Administrator and the owner included).

var (
	// ErrDMSelf: a user cannot message themselves.
	ErrDMSelf = errors.New("cannot message yourself")
	// ErrDMUserNotFound: the other user doesn't exist (or was deleted).
	ErrDMUserNotFound = errors.New("user not found")
	// ErrDMNoPermission: the caller lacks send_direct_messages.
	ErrDMNoPermission = errors.New("missing permission")
	// ErrDMCantReceive: the other user lacks send_direct_messages.
	ErrDMCantReceive = errors.New("this user can't receive direct messages")
	// ErrDMBlocked: one of the two blocked the other.
	ErrDMBlocked = errors.New("direct messages with this user are blocked")
)

// DMSummary is one of a user's direct messages.
type DMSummary struct {
	RoomID      string `json:"room_id"`
	OtherUserID string `json:"other_user_id"`
}

type dmPair [2]string // sorted: [0] < [1]

func makePair(a, b string) dmPair {
	if a > b {
		a, b = b, a
	}
	return dmPair{a, b}
}

type blockKey struct{ blocker, blocked string }

// DirectMessageService keeps DM membership and user blocks in memory.
type DirectMessageService struct {
	repo  *repository.DirectMessageRepository
	rooms *RoomService

	// createMu serializes GetOrCreate so a pair never gets two rooms.
	createMu sync.Mutex

	mu     sync.RWMutex
	byRoom map[string]dmPair
	byPair map[dmPair]string
	blocks map[blockKey]bool

	// onChange is called after a block changes (PermissionService.Notify),
	// so sockets and permission snapshots pick it up live.
	onChange func(reason string)
}

// NewDirectMessageService creates the service. repo may be nil (memory only).
func NewDirectMessageService(repo *repository.DirectMessageRepository, rooms *RoomService) *DirectMessageService {
	return &DirectMessageService{
		repo:   repo,
		rooms:  rooms,
		byRoom: map[string]dmPair{},
		byPair: map[dmPair]string{},
		blocks: map[blockKey]bool{},
	}
}

// SetOnChange registers the block change listener.
func (s *DirectMessageService) SetOnChange(fn func(reason string)) { s.onChange = fn }

// LoadFromDB fills the cache.
func (s *DirectMessageService) LoadFromDB() error {
	if s.repo == nil {
		return nil
	}
	pairs, err := s.repo.AllPairs()
	if err != nil {
		return err
	}
	blocks, err := s.repo.AllBlocks()
	if err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, p := range pairs {
		k := dmPair{p.UserLo, p.UserHi}
		s.byRoom[p.RoomID] = k
		s.byPair[k] = p.RoomID
	}
	for _, b := range blocks {
		s.blocks[blockKey{b.BlockerID, b.BlockedID}] = true
	}
	return nil
}

// Members returns the two members of a DM room (ok=false if it is not one).
func (s *DirectMessageService) Members(roomID string) (a, b string, ok bool) {
	if s == nil {
		return "", "", false
	}
	s.mu.RLock()
	defer s.mu.RUnlock()
	p, ok := s.byRoom[roomID]
	return p[0], p[1], ok
}

// IsMember reports whether userID is one of the DM's two members.
func (s *DirectMessageService) IsMember(roomID, userID string) bool {
	a, b, ok := s.Members(roomID)
	return ok && userID != "" && (userID == a || userID == b)
}

// Other returns the member of a DM that is not userID ("" if userID is not
// a member).
func (s *DirectMessageService) Other(roomID, userID string) string {
	a, b, ok := s.Members(roomID)
	switch {
	case !ok:
		return ""
	case userID == a:
		return b
	case userID == b:
		return a
	}
	return ""
}

// RoomFor returns the DM room of two users ("" if none).
func (s *DirectMessageService) RoomFor(a, b string) string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.byPair[makePair(a, b)]
}

// ListFor returns the user's direct messages (by room id, stable order).
func (s *DirectMessageService) ListFor(userID string) []DMSummary {
	out := []DMSummary{}
	if s == nil || userID == "" {
		return out
	}
	s.mu.RLock()
	for roomID, p := range s.byRoom {
		switch userID {
		case p[0]:
			out = append(out, DMSummary{RoomID: roomID, OtherUserID: p[1]})
		case p[1]:
			out = append(out, DMSummary{RoomID: roomID, OtherUserID: p[0]})
		}
	}
	s.mu.RUnlock()
	sort.Slice(out, func(i, j int) bool { return out[i].RoomID < out[j].RoomID })
	return out
}

// Open returns sub's DM with the target user, creating it on first use,
// under the rules for starting one: both sides need send_direct_messages
// and neither blocked the other. An existing DM the caller can still view
// is always reopened (to read it), whatever changed since. Users and bots
// (POST /api/bot/v1/dms) share this path. lookup returns a live user or nil.
func (s *DirectMessageService) Open(ps *PermissionService, sub Subject, targetID string,
	lookup func(userID string) *models.User) (roomID string, created bool, err error) {
	if targetID == sub.UserID {
		return "", false, ErrDMSelf
	}
	if id := s.RoomFor(sub.UserID, targetID); id != "" && ps.CanInRoom(sub, id, permissions.ViewRoom) {
		return id, false, nil
	}
	target := lookup(targetID)
	if target == nil {
		return "", false, ErrDMUserNotFound
	}
	if !ps.CanServer(sub, permissions.SendDirectMessages) {
		return "", false, ErrDMNoPermission
	}
	if !ps.CanServer(SubjectFromUser(target), permissions.SendDirectMessages) {
		return "", false, ErrDMCantReceive
	}
	if s.Blocked(sub.UserID, targetID) {
		return "", false, ErrDMBlocked
	}
	room, created, err := s.GetOrCreate(sub.UserID, targetID)
	if err != nil {
		return "", false, err
	}
	return room.ID, created, nil
}

// GetOrCreate returns the pair's DM room, creating it on first use. The
// caller checks who may start it (permission, blocks, deleted users).
func (s *DirectMessageService) GetOrCreate(a, b string) (room *models.Room, created bool, err error) {
	if a == b {
		return nil, false, ErrDMSelf
	}
	s.createMu.Lock()
	defer s.createMu.Unlock()
	k := makePair(a, b)
	if id := s.RoomFor(a, b); id != "" {
		if r, ok := s.rooms.GetRoom(id); ok {
			return r, false, nil
		}
	}
	r, err := s.rooms.CreateRoom("", "", 2, models.RoomTypeDM)
	if err != nil {
		return nil, false, err
	}
	if s.repo != nil {
		if err := s.repo.AddPair(repository.DMPair{RoomID: r.ID, UserLo: k[0], UserHi: k[1]}, time.Now()); err != nil {
			_ = s.rooms.DeleteRoom(r.ID)
			return nil, false, err
		}
	}
	s.mu.Lock()
	if stale, ok := s.byPair[k]; ok {
		delete(s.byRoom, stale)
	}
	s.byRoom[r.ID] = k
	s.byPair[k] = r.ID
	s.mu.Unlock()
	return r, true, nil
}

// Blocked reports whether either user blocked the other.
func (s *DirectMessageService) Blocked(a, b string) bool {
	if s == nil {
		return false
	}
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.blocks[blockKey{a, b}] || s.blocks[blockKey{b, a}]
}

// HasBlocked reports whether blocker blocked blocked (one direction).
func (s *DirectMessageService) HasBlocked(blocker, blocked string) bool {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.blocks[blockKey{blocker, blocked}]
}

// BlockedBy returns the users blocker has blocked, sorted.
func (s *DirectMessageService) BlockedBy(blocker string) []string {
	out := []string{}
	s.mu.RLock()
	for k := range s.blocks {
		if k.blocker == blocker {
			out = append(out, k.blocked)
		}
	}
	s.mu.RUnlock()
	sort.Strings(out)
	return out
}

// SetBlocked blocks (on=true) or unblocks blocked for blocker.
func (s *DirectMessageService) SetBlocked(blocker, blocked string, on bool) error {
	if blocker == blocked {
		return ErrDMSelf
	}
	if s.repo != nil {
		var err error
		if on {
			err = s.repo.AddBlock(blocker, blocked, time.Now())
		} else {
			err = s.repo.RemoveBlock(blocker, blocked)
		}
		if err != nil {
			return err
		}
	}
	k := blockKey{blocker, blocked}
	s.mu.Lock()
	changed := s.blocks[k] != on
	if on {
		s.blocks[k] = true
	} else {
		delete(s.blocks, k)
	}
	s.mu.Unlock()
	if changed && s.onChange != nil {
		s.onChange("dm_block_changed")
	}
	return nil
}

// ForgetUser drops the cached blocks of a deleted account (the rows are
// erased with it). Its DMs stay: the other member keeps the history.
func (s *DirectMessageService) ForgetUser(userID string) {
	if s == nil {
		return
	}
	s.mu.Lock()
	for k := range s.blocks {
		if k.blocker == userID || k.blocked == userID {
			delete(s.blocks, k)
		}
	}
	s.mu.Unlock()
}
