package service

import (
	"crypto/rand"
	"fmt"
	"log"
	"math/big"
	"sync"
	"time"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/repository"
)

// RoomService manages rooms and users
type RoomService struct {
	rooms           map[string]*models.Room
	members         map[string]map[string]*models.RoomMember // room_id -> user_id -> member (ephemeral)
	users           map[string]*models.User
	categoryService *CategoryService
	roomRepo        *repository.RoomRepository
	userRepo        *repository.UserRepository
	mu              sync.RWMutex
	// observer hears about voice joins and leaves and room changes (the bot
	// gateway). Called after rs.mu is released. Set once at startup.
	observer RoomObserver
}

// RoomObserver hears about changes to rooms and who is in them.
type RoomObserver interface {
	// VoiceJoined: a user entered a room (not on a rejoin of the same room).
	VoiceJoined(roomID, userID string)
	// VoiceLeft: a user left a room (left, timed out, kicked, room deleted).
	VoiceLeft(roomID, userID string)
	// RoomsChanged: a room was created, edited, moved or deleted.
	RoomsChanged()
}

// SetObserver registers the room observer.
func (rs *RoomService) SetObserver(o RoomObserver) { rs.observer = o }

func (rs *RoomService) roomsChanged() {
	if rs.observer != nil {
		rs.observer.RoomsChanged()
	}
}

// NewRoomService creates a new RoomService
func NewRoomService(roomRepo *repository.RoomRepository, userRepo *repository.UserRepository) *RoomService {
	return &RoomService{
		rooms:    make(map[string]*models.Room),
		members:  make(map[string]map[string]*models.RoomMember),
		users:    make(map[string]*models.User),
		roomRepo: roomRepo,
		userRepo: userRepo,
	}
}

// SetCategoryService sets the category service for resolving category names
func (rs *RoomService) SetCategoryService(cs *CategoryService) {
	rs.categoryService = cs
}

// LoadFromDB loads all rooms and users from the database into memory
func (rs *RoomService) LoadFromDB() error {
	rs.mu.Lock()
	defer rs.mu.Unlock()

	// Clear existing data
	rs.rooms = make(map[string]*models.Room)
	rs.members = make(map[string]map[string]*models.RoomMember)
	rs.users = make(map[string]*models.User)

	// Load users from database
	if rs.userRepo != nil {
		users, err := rs.userRepo.GetAll()
		if err != nil {
			return err
		}
		for _, user := range users {
			rs.users[user.ID] = user
		}
		log.Printf("Loaded %d users from database", len(users))
	}

	// Load rooms from database
	if rs.roomRepo != nil {
		rooms, err := rs.roomRepo.GetAll()
		if err != nil {
			return err
		}
		for _, room := range rooms {
			rs.rooms[room.ID] = room
			rs.members[room.ID] = make(map[string]*models.RoomMember)
		}
		log.Printf("Loaded %d rooms from database", len(rooms))
	}

	return nil
}

// CreateRoom creates a new room
func (rs *RoomService) CreateRoom(name, category string, maxUsers int, roomType string, world ...string) (room *models.Room, err error) {
	defer func() {
		if err == nil {
			rs.roomsChanged()
		}
	}()
	rs.mu.Lock()
	defer rs.mu.Unlock()

	roomID := generateID()

	// Calculate next sort order for this category
	maxSortOrder := 0
	for _, r := range rs.rooms {
		if r.Category == category && r.SortOrder > maxSortOrder {
			maxSortOrder = r.SortOrder
		}
	}

	if roomType == "" {
		roomType = "voice"
	}

	worldValue := "default"
	if len(world) > 0 && world[0] != "" {
		worldValue = world[0]
	}

	room = &models.Room{
		ID:        roomID,
		Name:      name,
		OwnerID:   "",
		MaxUsers:  maxUsers,
		Type:      roomType,
		CreatedAt: time.Now(),
		Category:  category,
		SortOrder: maxSortOrder + 1,
		World:     worldValue,
		// New rooms inherit their category's permissions until customised.
		PermissionsSynced: true,
	}

	// Save to database first
	if rs.roomRepo != nil {
		if err := rs.roomRepo.Create(room); err != nil {
			return nil, err
		}
	}

	rs.rooms[roomID] = room
	rs.members[roomID] = make(map[string]*models.RoomMember)

	log.Printf("Created room: %s (%s)", roomID, name)
	return room, nil
}

// GetRooms returns all available rooms
func (rs *RoomService) GetRooms() []models.Room {
	rs.mu.RLock()
	defer rs.mu.RUnlock()

	rooms := make([]models.Room, 0, len(rs.rooms))
	for _, room := range rs.rooms {
		roomCopy := *room // Create copy
		roomCopy.UserCount = rs.getRoomUserCount(room.ID)
		rooms = append(rooms, roomCopy)
	}

	return rooms
}

// GetRoomsWithPreview returns all rooms with preview user information
func (rs *RoomService) GetRoomsWithPreview() []models.RoomPreview {
	rs.mu.RLock()
	defer rs.mu.RUnlock()

	rooms := make([]models.RoomPreview, 0, len(rs.rooms))
	for _, room := range rs.rooms {
		preview := models.RoomPreview{
			ID:        room.ID,
			Name:      room.Name,
			OwnerID:   room.OwnerID,
			MaxUsers:  room.MaxUsers,
			Type:      room.Type,
			UserCount: rs.getRoomUserCount(room.ID),
			CreatedAt: room.CreatedAt,
			Category:  room.Category,
			SortOrder: room.SortOrder,
			World:     room.World,
			Users:     rs.getRoomPreviewUsers(room.ID),

			PermissionsSynced: room.PermissionsSynced,
		}

		// Resolve category name if category service is available
		if rs.categoryService != nil {
			if category, exists := rs.categoryService.GetCategory(room.Category); exists {
				preview.CategoryName = category.Name
			}
		}

		rooms = append(rooms, preview)
	}

	return rooms
}

// getRoomPreviewUsers returns limited user information for room preview
func (rs *RoomService) getRoomPreviewUsers(roomID string) []models.RoomPreviewUser {
	users := make([]models.RoomPreviewUser, 0)

	if members, exists := rs.members[roomID]; exists {
		for userID, member := range members {
			if user, exists := rs.users[userID]; exists {
				soundPack := user.SoundPack
				if soundPack == "" {
					soundPack = "default"
				}
				previewUser := models.RoomPreviewUser{
					ID:              user.ID,
					Nickname:        user.Nickname,
					Role:            member.Role,
					IsMuted:         member.IsMuted,
					IsDeafened:      member.IsDeafened,
					IsSpeaking:      member.IsSpeaking,
					IsScreenSharing: member.IsScreenSharing,
					IsCameraEnabled: member.IsCameraEnabled,
					SoundPack:       soundPack,
				}

				users = append(users, previewUser)
			}
		}
	}

	return users
}

// GetRoom returns a specific room
func (rs *RoomService) GetRoom(roomID string) (*models.Room, bool) {
	rs.mu.RLock()
	defer rs.mu.RUnlock()

	room, exists := rs.rooms[roomID]
	if !exists {
		return nil, false
	}

	// Copy room and add user count
	roomCopy := *room
	roomCopy.UserCount = rs.getRoomUserCount(roomID)
	return &roomCopy, true
}

// JoinRoom adds a user to a room
func (rs *RoomService) JoinRoom(roomID, userID, nickname string) (*models.User, *models.RoomPreviewUser, error) {
	joined := false
	defer func() {
		if joined && rs.observer != nil {
			rs.observer.VoiceJoined(roomID, userID)
		}
	}()
	rs.mu.Lock()
	defer rs.mu.Unlock()

	// Check if room exists
	room, exists := rs.rooms[roomID]
	if !exists {
		return nil, nil, &RoomError{Message: "Room not found"}
	}

	// Check if room is full. Existing members may rejoin even when the room is
	// at capacity so reconnects do not fail.
	var existingMember *models.RoomMember
	if rs.members[roomID] != nil {
		existingMember = rs.members[roomID][userID]
	}
	if existingMember == nil && rs.getRoomUserCount(roomID) >= room.MaxUsers {
		return nil, nil, &RoomError{Message: "Room is full"}
	}

	// Joining must never create a user row. A token whose user was deleted
	// must not be able to resurrect the account by joining a room.
	var user *models.User
	if rs.userRepo != nil {
		dbUser, err := rs.userRepo.GetByID(userID)
		if err != nil {
			return nil, nil, &RoomError{Message: "Failed to load user"}
		}
		if dbUser == nil {
			return nil, nil, &RoomError{Message: "User not found"}
		}
		user = dbUser
		rs.users[userID] = user
	} else {
		// Memory-only mode has no persistent user store; keep the legacy
		// in-memory behavior there.
		user = rs.users[userID]
		if user == nil {
			user = &models.User{
				ID:        userID,
				Nickname:  nickname,
				Status:    "online",
				CreatedAt: time.Now(),
				LastSeen:  time.Now(),
			}
			rs.users[userID] = user
		}
	}

	if user.Nickname != nickname {
		// Update nickname if it's different
		user.Nickname = nickname
		user.LastSeen = time.Now()

		// Update nickname in database (only nickname, not avatar_url)
		if rs.userRepo != nil {
			if err := rs.userRepo.UpdateNickname(userID, nickname, user.LastSeen); err != nil {
				log.Printf("Failed to update user nickname in database: %v", err)
			}
		}
	}

	// Check if member already exists to preserve their state
	member := existingMember

	if member == nil {
		now := time.Now()
		// Create new member only if doesn't exist
		member = &models.RoomMember{
			RoomID:       roomID,
			UserID:       userID,
			JoinedAt:     now,
			Role:         "member",
			IsSpeaking:   false,
			IsMuted:      false,
			IsDeafened:   false,
			LastPingTime: now,
		}

		if rs.members[roomID] == nil {
			rs.members[roomID] = make(map[string]*models.RoomMember)
		}

		// Set owner if this is the first user
		if len(rs.members[roomID]) == 0 {
			member.Role = "owner"
			room.OwnerID = userID

			// Update room owner in database
			if rs.roomRepo != nil {
				if err := rs.roomRepo.Update(room); err != nil {
					log.Printf("Failed to update room owner in database: %v", err)
				}
			}
		}

		rs.members[roomID][userID] = member
		joined = true
	}

	// Update last seen timestamp
	user.LastSeen = time.Now()
	user.LastSeen = time.Now()

	log.Printf("User %s joined room %s", userID, roomID)
	soundPack := user.SoundPack
	if soundPack == "" {
		soundPack = "default"
	}
	return user, &models.RoomPreviewUser{
		ID:              user.ID,
		Nickname:        user.Nickname,
		Role:            member.Role,
		IsMuted:         member.IsMuted,
		IsDeafened:      member.IsDeafened,
		IsSpeaking:      member.IsSpeaking,
		IsScreenSharing: member.IsScreenSharing,
		IsCameraEnabled: member.IsCameraEnabled,
		SoundPack:       soundPack,
	}, nil
}

// LeaveRoom removes a user from a room
func (rs *RoomService) LeaveRoom(roomID, userID string) *models.RoomPreviewUser {
	left := false
	defer func() {
		if left && rs.observer != nil {
			rs.observer.VoiceLeft(roomID, userID)
		}
	}()
	rs.mu.Lock()
	defer rs.mu.Unlock()

	var leftUser *models.RoomPreviewUser

	var member *models.RoomMember
	if rs.members[roomID] != nil {
		if m, exists := rs.members[roomID][userID]; exists {
			member = m
		}
	}

	if user, exists := rs.users[userID]; exists {
		user.LastSeen = time.Now()
		soundPack := user.SoundPack
		if soundPack == "" {
			soundPack = "default"
		}
		leftUser = &models.RoomPreviewUser{
			ID:              user.ID,
			Nickname:        user.Nickname,
			Role:            "member",
			IsMuted:         false,
			IsDeafened:      false,
			IsSpeaking:      false,
			IsScreenSharing: false,
			SoundPack:       soundPack,
		}
		if member != nil {
			leftUser.Role = member.Role
			leftUser.IsMuted = member.IsMuted
			leftUser.IsDeafened = member.IsDeafened
			leftUser.IsSpeaking = member.IsSpeaking
			leftUser.IsScreenSharing = member.IsScreenSharing
			leftUser.IsCameraEnabled = member.IsCameraEnabled
		}
	}

	if member != nil {
		delete(rs.members[roomID], userID)
		left = true
	}

	log.Printf("User %s left room %s", userID, roomID)
	return leftUser
}

// KickUser removes a user from a room (admin action)
func (rs *RoomService) KickUser(roomID, userID string) *models.RoomPreviewUser {
	left := false
	defer func() {
		if left && rs.observer != nil {
			rs.observer.VoiceLeft(roomID, userID)
		}
	}()
	rs.mu.Lock()
	defer rs.mu.Unlock()

	var kickedUser *models.RoomPreviewUser

	var member *models.RoomMember
	if rs.members[roomID] != nil {
		if m, exists := rs.members[roomID][userID]; exists {
			member = m
		}
	}

	if user, exists := rs.users[userID]; exists {
		soundPack := user.SoundPack
		if soundPack == "" {
			soundPack = "default"
		}
		kickedUser = &models.RoomPreviewUser{
			ID:              user.ID,
			Nickname:        user.Nickname,
			Role:            "member",
			IsMuted:         false,
			IsDeafened:      false,
			IsSpeaking:      false,
			IsScreenSharing: false,
			SoundPack:       soundPack,
		}
		if member != nil {
			kickedUser.Role = member.Role
			kickedUser.IsMuted = member.IsMuted
			kickedUser.IsDeafened = member.IsDeafened
			kickedUser.IsSpeaking = member.IsSpeaking
			kickedUser.IsScreenSharing = member.IsScreenSharing
			kickedUser.IsCameraEnabled = member.IsCameraEnabled
		}
	}

	if member != nil {
		delete(rs.members[roomID], userID)
		left = true
	}

	log.Printf("User %s kicked from room %s", userID, roomID)
	return kickedUser
}

// GetRoomUsers returns all users in a room with member-specific information
func (rs *RoomService) GetRoomUsers(roomID string) []models.RoomUser {
	rs.mu.RLock()
	defer rs.mu.RUnlock()

	var users []models.RoomUser

	if members, exists := rs.members[roomID]; exists {
		for userID := range members {
			if user, exists := rs.users[userID]; exists {
				soundPack := user.SoundPack
				if soundPack == "" {
					soundPack = "default"
				}
				roomUser := models.RoomUser{
					ID:        user.ID,
					Nickname:  user.Nickname,
					Status:    user.Status,
					SoundPack: soundPack,
					CreatedAt: user.CreatedAt,
					LastSeen:  user.LastSeen,
				}

				// Add member-specific info
				if member := members[userID]; member != nil {
					roomUser.IsSpeaking = member.IsSpeaking
					roomUser.IsMuted = member.IsMuted
					roomUser.IsDeafened = member.IsDeafened
					roomUser.IsScreenSharing = member.IsScreenSharing
					roomUser.IsCameraEnabled = member.IsCameraEnabled
					roomUser.ScreenShareQuality = member.ScreenShareQuality
					roomUser.JoinedAt = member.JoinedAt
					roomUser.Role = member.Role
				}

				users = append(users, roomUser)
			}
		}
	}

	return users
}

// UpdateUserSpeakingStatus updates user's speaking status in a room
func (rs *RoomService) UpdateUserSpeakingStatus(roomID, userID string, isSpeaking bool) {
	rs.mu.Lock()
	defer rs.mu.Unlock()

	if rs.members[roomID] != nil {
		if member, exists := rs.members[roomID][userID]; exists {
			member.IsSpeaking = isSpeaking
		}
	}

	if user, exists := rs.users[userID]; exists {
		user.IsSpeaking = isSpeaking
		user.LastSeen = time.Now()
	}
}

// UpdateUserMuteStatus updates user's mute status
func (rs *RoomService) UpdateUserMuteStatus(roomID, userID string, isMuted bool) {
	rs.mu.Lock()
	defer rs.mu.Unlock()

	if rs.members[roomID] != nil {
		if member, exists := rs.members[roomID][userID]; exists {
			member.IsMuted = isMuted
		}
	}

	if user, exists := rs.users[userID]; exists {
		user.IsMuted = isMuted
		user.LastSeen = time.Now()
	}
}

// UpdateUserDeafenStatus updates user's deafen status
func (rs *RoomService) UpdateUserDeafenStatus(roomID, userID string, isDeafened bool) {
	rs.mu.Lock()
	defer rs.mu.Unlock()

	if rs.members[roomID] != nil {
		if member, exists := rs.members[roomID][userID]; exists {
			member.IsDeafened = isDeafened
		}
	}

	if user, exists := rs.users[userID]; exists {
		user.IsDeafened = isDeafened
		user.LastSeen = time.Now()
	}
}

// UpdateUserMediaState replaces the member's full media state snapshot.
// ok is false when the user is not a member of the room; changed reports
// whether any field differed from the stored state.
func (rs *RoomService) UpdateUserMediaState(roomID, userID string, state models.UpdateMediaStateRequest) (changed bool, ok bool) {
	rs.mu.Lock()
	defer rs.mu.Unlock()

	if rs.members[roomID] == nil {
		return false, false
	}
	member, exists := rs.members[roomID][userID]
	if !exists {
		return false, false
	}

	changed = member.IsMuted != state.IsMuted ||
		member.IsDeafened != state.IsDeafened ||
		member.IsScreenSharing != state.IsScreenSharing ||
		member.IsCameraEnabled != state.IsCameraEnabled

	member.IsMuted = state.IsMuted
	member.IsDeafened = state.IsDeafened
	member.IsScreenSharing = state.IsScreenSharing
	member.IsCameraEnabled = state.IsCameraEnabled

	if user, exists := rs.users[userID]; exists {
		user.IsMuted = state.IsMuted
		user.IsDeafened = state.IsDeafened
		user.LastSeen = time.Now()
	}

	return changed, true
}

// GetUserMediaState returns the member's current media state snapshot.
func (rs *RoomService) GetUserMediaState(roomID, userID string) (models.UserMediaState, bool) {
	rs.mu.RLock()
	defer rs.mu.RUnlock()

	if rs.members[roomID] == nil {
		return models.UserMediaState{}, false
	}
	member, exists := rs.members[roomID][userID]
	if !exists {
		return models.UserMediaState{}, false
	}
	return memberMediaState(member), true
}

// GetAllMediaStates returns the media state of every member in every room.
func (rs *RoomService) GetAllMediaStates() []models.UserMediaState {
	rs.mu.RLock()
	defer rs.mu.RUnlock()

	states := make([]models.UserMediaState, 0)
	for _, members := range rs.members {
		for _, member := range members {
			states = append(states, memberMediaState(member))
		}
	}
	return states
}

func memberMediaState(member *models.RoomMember) models.UserMediaState {
	return models.UserMediaState{
		UserID:          member.UserID,
		RoomID:          member.RoomID,
		IsMuted:         member.IsMuted,
		IsDeafened:      member.IsDeafened,
		IsScreenSharing: member.IsScreenSharing,
		IsCameraEnabled: member.IsCameraEnabled,
	}
}

// IsUserInRoom reports whether the user has actually joined the room.
func (rs *RoomService) IsUserInRoom(roomID, userID string) bool {
	rs.mu.RLock()
	defer rs.mu.RUnlock()
	return rs.members[roomID] != nil && rs.members[roomID][userID] != nil
}

// UpdateUserNickname updates user's nickname
func (rs *RoomService) UpdateUserNickname(roomID, userID, nickname string) error {
	rs.mu.Lock()
	defer rs.mu.Unlock()

	var user *models.User

	if existingUser, exists := rs.users[userID]; exists {
		user = existingUser
	} else if rs.userRepo != nil {
		var err error
		user, err = rs.userRepo.GetByID(userID)
		if err != nil {
			return fmt.Errorf("failed to get user: %w", err)
		}
		if user == nil {
			return &RoomError{Message: "User not found"}
		}
	} else {
		return &RoomError{Message: "User not found"}
	}

	user.Nickname = nickname
	user.LastSeen = time.Now()

	// Update in database
	if rs.userRepo != nil {
		if err := rs.userRepo.UpdateNickname(userID, nickname, user.LastSeen); err != nil {
			return err
		}
	}

	return nil
}

// UpdateUserPingTime updates user's last ping time in a room
func (rs *RoomService) UpdateUserPingTime(roomID, userID string) {
	rs.mu.Lock()
	defer rs.mu.Unlock()

	if rs.members[roomID] != nil {
		if member, exists := rs.members[roomID][userID]; exists {
			member.LastPingTime = time.Now()
		}
	}

	if user, exists := rs.users[userID]; exists {
		user.LastSeen = time.Now()
	}
}

// ForgetUser drops a deleted account from the in-memory user store.
func (rs *RoomService) ForgetUser(userID string) {
	rs.mu.Lock()
	defer rs.mu.Unlock()
	delete(rs.users, userID)
}

// GetUserByID returns a user by their ID from the in-memory store
func (rs *RoomService) GetUserByID(userID string) (*models.User, bool) {
	rs.mu.RLock()
	defer rs.mu.RUnlock()

	user, exists := rs.users[userID]
	return user, exists
}

// CheckPingTimeouts checks for users who haven't pinged within timeout and returns them
func (rs *RoomService) CheckPingTimeouts(timeout time.Duration) []struct {
	RoomID string
	UserID string
} {
	rs.mu.RLock()
	defer rs.mu.RUnlock()

	now := time.Now()
	timedOutUsers := make([]struct {
		RoomID string
		UserID string
	}, 0)

	for roomID, members := range rs.members {
		for userID, member := range members {
			if now.Sub(member.LastPingTime) > timeout {
				timedOutUsers = append(timedOutUsers, struct {
					RoomID string
					UserID string
				}{RoomID: roomID, UserID: userID})
			}
		}
	}

	return timedOutUsers
}

// UpdateRoomCategory updates a room's category
func (rs *RoomService) UpdateRoomCategory(roomID string, categoryID string) (err error) {
	defer func() {
		if err == nil {
			rs.roomsChanged()
		}
	}()
	rs.mu.Lock()
	defer rs.mu.Unlock()

	room, exists := rs.rooms[roomID]
	if !exists {
		return &RoomError{Message: "Room not found"}
	}

	room.Category = categoryID
	if rs.roomRepo != nil {
		return rs.roomRepo.Update(room)
	}
	return nil
}

// UpdateRoom updates a room's name, max users, and optionally category
func (rs *RoomService) UpdateRoom(roomID string, name string, maxUsers int, categoryID string, roomType string, world ...string) (_ *models.Room, err error) {
	defer func() {
		if err == nil {
			rs.roomsChanged()
		}
	}()
	rs.mu.Lock()
	defer rs.mu.Unlock()

	room, exists := rs.rooms[roomID]
	if !exists {
		return nil, &RoomError{Message: "Room not found"}
	}

	// Validate max users only if it's being updated (maxUsers > 0)
	if maxUsers > 0 && (maxUsers < 2 || maxUsers > 10) {
		return nil, &RoomError{Message: "Max users must be between 2 and 10"}
	}

	// Update fields
	if name != "" {
		room.Name = name
	}
	// Only update maxUsers if it's being changed (> 0)
	if maxUsers > 0 {
		room.MaxUsers = maxUsers
	}
	if categoryID != "" {
		room.Category = categoryID
	}
	if roomType != "" {
		room.Type = roomType
	}
	if len(world) > 0 && world[0] != "" {
		room.World = world[0]
	}

	// Update in database
	if rs.roomRepo != nil {
		if err := rs.roomRepo.Update(room); err != nil {
			return nil, err
		}
	}

	return room, nil
}

// GetRoomsByCategory returns all rooms in a specific category
func (rs *RoomService) GetRoomsByCategory(categoryID string) []*models.Room {
	rs.mu.RLock()
	defer rs.mu.RUnlock()

	var rooms []*models.Room
	for _, room := range rs.rooms {
		if room.Category == categoryID && !room.IsDM() {
			rooms = append(rooms, room)
		}
	}

	return rooms
}

// UpdateRoomSortOrder updates the sort order of rooms
func (rs *RoomService) UpdateRoomSortOrder(roomOrders map[string]int) (err error) {
	defer func() {
		if err == nil {
			rs.roomsChanged()
		}
	}()
	rs.mu.Lock()
	defer rs.mu.Unlock()

	// Update in-memory rooms
	for roomID, sortOrder := range roomOrders {
		if room, exists := rs.rooms[roomID]; exists {
			room.SortOrder = sortOrder
		}
	}

	// Update in database
	if rs.roomRepo != nil {
		if err := rs.roomRepo.UpdateSortOrders(roomOrders); err != nil {
			return err
		}
	}

	return nil
}

// DeleteRoom removes a room completely
func (rs *RoomService) DeleteRoom(roomID string) (err error) {
	var left []string
	defer func() {
		if err != nil || rs.observer == nil {
			return
		}
		for _, userID := range left {
			rs.observer.VoiceLeft(roomID, userID)
		}
		rs.observer.RoomsChanged()
	}()
	rs.mu.Lock()
	defer rs.mu.Unlock()

	if _, exists := rs.rooms[roomID]; !exists {
		return &RoomError{Message: "Room not found"}
	}

	// Remove all members first
	if members, exists := rs.members[roomID]; exists {
		for userID := range members {
			if user, exists := rs.users[userID]; exists {
				user.LastSeen = time.Now()

				// Update last_seen in database
				if rs.userRepo != nil {
					if err := rs.userRepo.UpdateLastSeen(userID, user.LastSeen); err != nil {
						log.Printf("Failed to update user last_seen in database: %v", err)
					}
				}
			}
		}
	}

	// Delete from database
	if rs.roomRepo != nil {
		if err := rs.roomRepo.Delete(roomID); err != nil {
			return err
		}
	}

	// Delete room and its members from memory
	for userID := range rs.members[roomID] {
		left = append(left, userID)
	}
	delete(rs.rooms, roomID)
	delete(rs.members, roomID)

	log.Printf("Deleted room: %s", roomID)
	return nil
}

// SetPermissionsSynced toggles whether a room inherits its category's
// permission overwrites.
//
// It doesn't tell the observer: PermissionService calls it under its own
// lock, and notifies everyone itself afterwards.
func (rs *RoomService) SetPermissionsSynced(roomID string, synced bool) error {
	rs.mu.Lock()
	defer rs.mu.Unlock()

	room, exists := rs.rooms[roomID]
	if !exists {
		return &RoomError{Message: "Room not found"}
	}
	prev := room.PermissionsSynced
	room.PermissionsSynced = synced
	if rs.roomRepo != nil {
		if err := rs.roomRepo.Update(room); err != nil {
			room.PermissionsSynced = prev
			return err
		}
	}
	return nil
}

// GetRoomMemberIDs returns the IDs of users currently in a room.
func (rs *RoomService) GetRoomMemberIDs(roomID string) []string {
	rs.mu.RLock()
	defer rs.mu.RUnlock()

	ids := make([]string, 0, len(rs.members[roomID]))
	for userID := range rs.members[roomID] {
		ids = append(ids, userID)
	}
	return ids
}

// GetUserRoomID returns the room the user is currently in, if any.
func (rs *RoomService) GetUserRoomID(userID string) (string, bool) {
	rs.mu.RLock()
	defer rs.mu.RUnlock()

	for roomID, members := range rs.members {
		if _, ok := members[userID]; ok {
			return roomID, true
		}
	}
	return "", false
}

// Helper methods
func (rs *RoomService) getRoomUserCount(roomID string) int {
	if members, exists := rs.members[roomID]; exists {
		return len(members)
	}
	return 0
}

// Add UserCount field to Room struct for responses
type RoomWithUserCount struct {
	models.Room
	UserCount int `json:"user_count"`
}

// Custom error type
type RoomError struct {
	Message string
}

func (e *RoomError) Error() string {
	return e.Message
}

// Simple ID generator
func generateID() string {
	return time.Now().Format("20060102150405") + randomString(6)
}

// randomString returns length characters from [a-zA-Z0-9], drawn with
// crypto/rand. (Picking them from the clock gave every character the same
// value and two IDs made in the same tick collided.)
func randomString(length int) string {
	const charset = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"
	size := big.NewInt(int64(len(charset)))
	b := make([]byte, length)
	for i := range b {
		n, err := rand.Int(rand.Reader, size)
		if err != nil {
			panic("crypto/rand failed: " + err.Error())
		}
		b[i] = charset[n.Int64()]
	}
	return string(b)
}
