package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"net/url"
	"slices"
	"strings"

	"github.com/gorilla/mux"
	"github.com/kuleshov-aleksei/orbital/internal/config"
	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/permissions"
	"github.com/kuleshov-aleksei/orbital/internal/service"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatstore"
	"github.com/kuleshov-aleksei/orbital/internal/websocket"
)

const (
	maxRoomNameChars = 100
	// maxRoomNameBytes bounds the raw value: 100 longest custom emoji tokens
	// ("<:" + 64-rune shortcode + ":" + 36-char id + ">", up to 4 bytes per rune).
	maxRoomNameBytes = 100 * (2 + 64*4 + 1 + 36 + 1)
)

// validRoomNameLength counts characters, not bytes (emojis and non-Latin
// names are multi-byte), with each custom emoji token counted as one.
func validRoomNameLength(name string) bool {
	if len(name) > maxRoomNameBytes {
		return false
	}
	return chatstore.EmojiTextLength(name) <= maxRoomNameChars
}

// RoomHandler handles room-related HTTP requests
type RoomHandler struct {
	roomService     *service.RoomService
	categoryService *service.CategoryService
	livekitService  *service.LiveKitService
	permissions     *service.PermissionService
	wsHub           *websocket.Hub
	textChat        *websocket.TextChat // nil when text channels are disabled
	emailEnabled    bool                // SMTP configured (verification, password reset)
	// mediaOrigins are object storage origins clients load media from
	// (presigned S3 URLs), advertised in the config's CSP allowlist.
	mediaOrigins []string
	// themeAssets: theme images can be uploaded (S3 configured).
	themeAssets bool
}

// SetThemeAssets reports in /api/config whether theme images work.
func (h *RoomHandler) SetThemeAssets(enabled bool) { h.themeAssets = enabled }

// SetEmailEnabled reports in /api/config whether account email works.
func (h *RoomHandler) SetEmailEnabled(enabled bool) {
	h.emailEnabled = enabled
}

// SetMediaOrigins adds the origins of these URLs (e.g. the S3 public
// endpoint) to the CSP allowlist in /api/config. Values that are not an
// http(s) URL with a host are ignored.
func (h *RoomHandler) SetMediaOrigins(urls ...string) {
	for _, raw := range urls {
		if origin, ok := cspOrigin(raw); ok && !slices.Contains(h.mediaOrigins, origin) {
			h.mediaOrigins = append(h.mediaOrigins, origin)
		}
	}
}

// cspOrigin reduces a URL to a CSP host source: scheme://host[:port], no
// path (a path in a CSP source would also restrict which files match).
func cspOrigin(raw string) (string, bool) {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || u.User != nil {
		return "", false
	}
	return u.Scheme + "://" + strings.ToLower(u.Host), true
}

// SetTextChat enables creating text channels and cleans up their messages
// when they are deleted.
func (h *RoomHandler) SetTextChat(tc *websocket.TextChat) {
	h.textChat = tc
}

// NewRoomHandler creates a new RoomHandler
func NewRoomHandler(roomService *service.RoomService, categoryService *service.CategoryService, livekitService *service.LiveKitService, permissionService *service.PermissionService, wsHub *websocket.Hub) *RoomHandler {
	return &RoomHandler{
		roomService:     roomService,
		categoryService: categoryService,
		livekitService:  livekitService,
		permissions:     permissionService,
		wsHub:           wsHub,
	}
}

// Room action errors wrap the RBAC sentinels, so the user handlers and the
// bot API map them the same way: ErrRBACInvalid → 400, ErrPermissionDenied
// → 403, ErrRBACNotFound → 404, anything else → 500.
func roomInvalid(msg string) error   { return fmt.Errorf("%w: %s", service.ErrRBACInvalid, msg) }
func roomForbidden(msg string) error { return fmt.Errorf("%w: %s", service.ErrPermissionDenied, msg) }
func roomNotFound(msg string) error  { return fmt.Errorf("%w: %s", service.ErrRBACNotFound, msg) }

// writeRoomError answers a failed room action with its message.
func writeRoomError(w http.ResponseWriter, err error) {
	for _, c := range []struct {
		sentinel error
		status   int
	}{
		{service.ErrRBACInvalid, http.StatusBadRequest},
		{service.ErrPermissionDenied, http.StatusForbidden},
		{service.ErrRBACNotFound, http.StatusNotFound},
	} {
		if errors.Is(err, c.sentinel) {
			http.Error(w, strings.TrimPrefix(err.Error(), c.sentinel.Error()+": "), c.status)
			return
		}
	}
	http.Error(w, err.Error(), http.StatusInternalServerError)
}

// roomJSON is a room as the user API returns it.
func (h *RoomHandler) roomJSON(room *models.Room) map[string]interface{} {
	categoryName := ""
	if h.categoryService != nil {
		if category, exists := h.categoryService.GetCategory(room.Category); exists {
			categoryName = category.Name
		}
	}
	return map[string]interface{}{
		"id":            room.ID,
		"name":          room.Name,
		"owner_id":      room.OwnerID,
		"max_users":     room.MaxUsers,
		"type":          room.Type,
		"user_count":    room.UserCount,
		"created_at":    room.CreatedAt,
		"category":      room.Category,
		"category_name": categoryName,
		"sort_order":    room.SortOrder,
		"world":         room.World,

		"permissions_synced": room.PermissionsSynced,
	}
}

// CreateRoom handles POST /api/rooms
func (h *RoomHandler) CreateRoom(w http.ResponseWriter, r *http.Request) {
	var req models.CreateRoomRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return
	}
	sub, ok := subjectFromRequest(r)
	if !ok {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	room, err := h.CreateRoomAs(sub, req)
	if err != nil {
		writeRoomError(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	writeJSON(w, h.roomJSON(room))
}

// CreateRoomAs creates a room for sub (a user or a bot): manage_rooms in
// the category, or server-wide when the category is created on the way.
// req.CategoryID, when set, must name an existing category; otherwise
// req.Category is a category name, created when missing.
func (h *RoomHandler) CreateRoomAs(sub service.Subject, req models.CreateRoomRequest) (*models.Room, error) {
	if req.Name == "" {
		return nil, roomInvalid("Room name is required")
	}
	if !validRoomNameLength(req.Name) {
		return nil, roomInvalid("Room name too long (max 100 characters)")
	}
	if req.MaxUsers < config.RoomConfig.MinUsers || req.MaxUsers > config.RoomConfig.MaxUsers {
		req.MaxUsers = config.RoomConfig.DefaultMaxUsers
	}
	if req.Type == "" {
		req.Type = models.RoomTypeVoice
	}
	if !models.ValidRoomType(req.Type) || req.Type == models.RoomTypeDM {
		return nil, roomInvalid("Unknown room type")
	}
	if req.Type == models.RoomTypeText && h.textChat == nil {
		return nil, roomInvalid("Text channels are not enabled on this server")
	}

	categoryExists := false
	categoryID := ""
	if req.CategoryID != "" {
		if _, ok := h.categoryService.GetCategory(req.CategoryID); !ok {
			return nil, roomInvalid("Category not found")
		}
		categoryExists, categoryID = true, req.CategoryID
	} else {
		if req.Category == "" {
			req.Category = "general"
		}
		for _, cat := range h.categoryService.GetCategories() {
			if cat.Name == req.Category {
				categoryExists = true
				categoryID = cat.ID
				break
			}
		}
	}

	// Creating in an existing category needs manage_rooms there; auto-creating
	// a category needs manage_rooms server-wide.
	if categoryExists {
		if !h.permissions.CategoryPerms(sub, categoryID).Has(permissions.ManageRooms) {
			return nil, roomForbidden("Missing permission")
		}
	} else if !h.permissions.CanServer(sub, permissions.ManageRooms) {
		return nil, roomForbidden("Missing permission")
	}

	if !categoryExists {
		newCategory, err := h.categoryService.CreateCategory(req.Category)
		if err != nil {
			return nil, roomInvalid("Failed to create category: " + err.Error())
		}
		categoryID = newCategory.ID
		log.Printf("Auto-created category: %s (ID: %s)", req.Category, categoryID)
		if h.wsHub != nil {
			h.wsHub.BroadcastToAll(map[string]interface{}{
				"type": "category_created",
				"data": newCategory,
			})
		}
	}

	room, err := h.roomService.CreateRoom(req.Name, categoryID, req.MaxUsers, req.Type, req.World)
	if err != nil {
		return nil, err
	}

	// Broadcast room creation to clients that can see it
	if h.wsHub != nil {
		h.wsHub.BroadcastRoomScoped(room.ID, map[string]interface{}{
			"type": "room_created",
			"data": h.roomJSON(room),
		})
		// Per-room permission maps changed for everyone.
		h.wsHub.BroadcastPermissionsUpdated("room_created")
	}
	return room, nil
}

// GetRooms handles GET /api/rooms
func (h *RoomHandler) GetRooms(w http.ResponseWriter, r *http.Request) {
	sub, ok := subjectFromRequest(r)
	if !ok {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}

	// Check if preview is requested
	includePreview := r.URL.Query().Get("preview") == "true"

	// Only rooms the user can see (VIEW_ROOM)
	var rooms interface{}
	if includePreview {
		visible := make([]models.RoomPreview, 0)
		for _, room := range h.roomService.GetRoomsWithPreview() {
			// Direct messages are listed by GET /api/dms, never with channels.
			if room.Type != models.RoomTypeDM && h.permissions.CanInRoom(sub, room.ID, permissions.ViewRoom) {
				visible = append(visible, room)
			}
		}
		rooms = visible
	} else {
		visible := make([]models.Room, 0)
		for _, room := range h.roomService.GetRooms() {
			if !room.IsDM() && h.permissions.CanInRoom(sub, room.ID, permissions.ViewRoom) {
				visible = append(visible, room)
			}
		}
		rooms = visible
	}

	w.Header().Set("Content-Type", "application/json")
	writeJSON(w, rooms)
}

// GetRoom handles GET /api/rooms/{id}
func (h *RoomHandler) GetRoom(w http.ResponseWriter, r *http.Request) {
	vars := mux.Vars(r)
	roomID := vars["id"]

	if _, ok := requireRoomPerm(w, r, h.permissions, roomID, permissions.ViewRoom); !ok {
		return
	}
	room, exists := h.roomService.GetRoom(roomID)
	if !exists {
		http.Error(w, "Room not found", http.StatusNotFound)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	writeJSON(w, room)
}

// GetRoomUsers handles GET /api/rooms/{id}/users
func (h *RoomHandler) GetRoomUsers(w http.ResponseWriter, r *http.Request) {
	vars := mux.Vars(r)
	roomID := vars["id"]

	if _, ok := requireRoomPerm(w, r, h.permissions, roomID, permissions.ViewRoom); !ok {
		return
	}
	users := h.roomService.GetRoomUsers(roomID)

	w.Header().Set("Content-Type", "application/json")
	writeJSON(w, users)
}

// JoinRoom handles POST /api/rooms/{id}/join
// Requires authentication (AuthMiddleware): the joined user is always the
// JWT-authenticated user; a user_id in the body that doesn't match is rejected.
func (h *RoomHandler) JoinRoom(w http.ResponseWriter, r *http.Request) {
	vars := mux.Vars(r)
	roomID := vars["id"]

	claims, ok := r.Context().Value(userContextKey).(*models.JWTClaims)
	if !ok || claims == nil || claims.UserID == "" {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}

	var req models.JoinRoomRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return
	}

	// Identity comes from the JWT, never from the request body
	if req.UserID != "" && req.UserID != claims.UserID {
		log.Printf("JoinRoom rejected: user_id mismatch (authenticated=%s, requested=%s)", claims.UserID, req.UserID)
		http.Error(w, "user_id does not match authenticated user", http.StatusForbidden)
		return
	}
	req.UserID = claims.UserID

	if _, ok := requireRoomPerm(w, r, h.permissions, roomID, permissions.ViewRoom|permissions.Connect); !ok {
		return
	}
	if room, exists := h.roomService.GetRoom(roomID); exists && room.HasChat() {
		http.Error(w, "Text channels cannot be joined", http.StatusBadRequest)
		return
	}

	if req.Nickname == "" {
		if len(req.UserID) >= 8 {
			req.Nickname = "User-" + req.UserID[:8]
		} else {
			req.Nickname = "User-" + req.UserID
		}
	}

	user, previewUser, err := h.roomService.JoinRoom(roomID, req.UserID, req.Nickname)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}

	// Broadcast room user joined event to all clients
	if h.wsHub != nil && previewUser != nil {
		roomUserJoinedMessage := map[string]interface{}{
			"type": "room_user_joined",
			"data": map[string]interface{}{
				"room_id": roomID,
				"user":    previewUser,
			},
		}
		h.wsHub.BroadcastRoomScoped(roomID, roomUserJoinedMessage)
	}

	w.Header().Set("Content-Type", "application/json")
	writeJSON(w, user)
}

// LeaveRoom handles POST /api/rooms/{id}/leave
// Requires authentication (AuthMiddleware): users can only remove themselves.
func (h *RoomHandler) LeaveRoom(w http.ResponseWriter, r *http.Request) {
	vars := mux.Vars(r)
	roomID := vars["id"]

	claims, ok := r.Context().Value(userContextKey).(*models.JWTClaims)
	if !ok || claims == nil || claims.UserID == "" {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}

	var req struct {
		UserID string `json:"user_id"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return
	}

	if req.UserID != "" && req.UserID != claims.UserID {
		log.Printf("LeaveRoom rejected: user_id mismatch (authenticated=%s, requested=%s)", claims.UserID, req.UserID)
		http.Error(w, "user_id does not match authenticated user", http.StatusForbidden)
		return
	}
	req.UserID = claims.UserID

	leftUser := h.roomService.LeaveRoom(roomID, req.UserID)

	// Remove from LiveKit
	if leftUser != nil && h.livekitService != nil {
		if err := h.livekitService.RemoveParticipant(roomID, req.UserID); err != nil {
			log.Printf("Failed to remove user %s from LiveKit room %s: %v", req.UserID, roomID, err)
		}
	}

	// Broadcast room user left event to clients that can see the room
	if h.wsHub != nil && leftUser != nil {
		roomUserLeftMessage := map[string]interface{}{
			"type": "room_user_left",
			"data": map[string]interface{}{
				"room_id": roomID,
				"user":    leftUser,
			},
		}
		h.wsHub.BroadcastRoomScoped(roomID, roomUserLeftMessage)
	}

	w.Header().Set("Content-Type", "application/json")
	writeJSON(w, map[string]string{"status": "success"})
}

// KickUser handles POST /api/rooms/{room_id}/kick/{user_id}
// Requires kick_members in the room and outranking the target.
func (h *RoomHandler) KickUser(w http.ResponseWriter, r *http.Request) {
	vars := mux.Vars(r)
	roomID := vars["room_id"]
	userID := vars["user_id"]

	actor, ok := requireRoomPerm(w, r, h.permissions, roomID, permissions.KickMembers)
	if !ok {
		return
	}
	if !h.permissions.CanTarget(actor, h.permissions.SubjectByID(userID)) {
		http.Error(w, "Cannot kick a user with an equal or higher role", http.StatusForbidden)
		return
	}

	if h.wsHub != nil {
		if !h.wsHub.RemoveUserFromRoom(roomID, userID, "kicked") {
			http.Error(w, "User not found in room", http.StatusNotFound)
			return
		}
	} else {
		if h.roomService.KickUser(roomID, userID) == nil {
			http.Error(w, "User not found in room", http.StatusNotFound)
			return
		}
		if h.livekitService != nil {
			if err := h.livekitService.RemoveParticipant(roomID, userID); err != nil {
				log.Printf("Failed to remove user %s from LiveKit room %s: %v", userID, roomID, err)
			}
		}
	}

	w.Header().Set("Content-Type", "application/json")
	writeJSON(w, map[string]string{"status": "success"})
}

// UpdateRoom handles PUT /api/rooms/{id}
func (h *RoomHandler) UpdateRoom(w http.ResponseWriter, r *http.Request) {
	sub, ok := subjectFromRequest(r)
	if !ok {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	roomID := mux.Vars(r)["id"]
	// Permission first: a body error must not reveal that the room exists.
	if _, ok := requireRoomPerm(w, r, h.permissions, roomID, permissions.ManageRooms); !ok {
		return
	}
	var req models.UpdateRoomRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return
	}
	room, err := h.UpdateRoomAs(sub, roomID, req)
	if err != nil {
		writeRoomError(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	writeJSON(w, room)
}

// UpdateRoomAs edits a room for sub: manage_rooms in the room, and in the
// target category when it moves. A room sub can't view is not found.
func (h *RoomHandler) UpdateRoomAs(sub service.Subject, roomID string, req models.UpdateRoomRequest) (*models.Room, error) {
	perms := h.permissions.RoomPerms(sub, roomID)
	if !perms.Has(permissions.ViewRoom) {
		return nil, roomNotFound("Room not found")
	}
	if !perms.Has(permissions.ManageRooms) {
		return nil, roomForbidden("Missing permission")
	}
	if req.Name != "" && !validRoomNameLength(req.Name) {
		return nil, roomInvalid("Room name too long (max 100 characters)")
	}
	if req.MaxUsers > 0 && (req.MaxUsers < config.RoomConfig.MinUsers || req.MaxUsers > config.RoomConfig.MaxUsers) {
		return nil, roomInvalid("Max users must be between 2 and 10")
	}

	currentRoom, exists := h.roomService.GetRoom(roomID)
	if !exists {
		return nil, roomNotFound("Room not found")
	}
	if currentRoom.IsDM() {
		return nil, roomInvalid("Direct messages cannot be edited")
	}
	if req.Type != "" && req.Type != currentRoom.Type {
		if !models.ValidRoomType(req.Type) || req.Type == models.RoomTypeDM {
			return nil, roomInvalid("Unknown room type")
		}
		// Text history would be orphaned (or appear) on a type switch.
		if req.Type == models.RoomTypeText || currentRoom.IsText() {
			return nil, roomInvalid("Cannot convert between text and voice channels")
		}
	}

	// Resolve category ID if category name is provided
	categoryID := req.Category
	if categoryID != "" {
		found := false
		for _, cat := range h.categoryService.GetCategories() {
			if cat.ID == categoryID || cat.Name == categoryID {
				categoryID = cat.ID
				found = true
				break
			}
		}
		if !found {
			return nil, roomInvalid("Category not found")
		}
		// Moving into another category needs manage_rooms there too.
		if categoryID != currentRoom.Category && !h.permissions.CategoryPerms(sub, categoryID).Has(permissions.ManageRooms) {
			return nil, roomForbidden("Missing permission in target category")
		}
	}

	room, err := h.roomService.UpdateRoom(roomID, req.Name, req.MaxUsers, categoryID, req.Type, req.World)
	if err != nil {
		return nil, roomInvalid(err.Error())
	}

	// Broadcast room update to clients that can see the room
	if h.wsHub != nil {
		h.wsHub.BroadcastRoomScoped(roomID, map[string]interface{}{
			"type": "room_updated",
			"data": map[string]interface{}{
				"room_id":      roomID,
				"room":         room,
				"old_category": currentRoom.Category,
			},
		})
	}
	// A synced room that changed category inherits different overwrites.
	if room.Category != currentRoom.Category {
		h.permissions.Notify("room_category_changed")
	}
	return room, nil
}

// DeleteRoom handles DELETE /api/rooms/{id}
func (h *RoomHandler) DeleteRoom(w http.ResponseWriter, r *http.Request) {
	sub, ok := subjectFromRequest(r)
	if !ok {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	if err := h.DeleteRoomAs(r.Context(), sub, mux.Vars(r)["id"]); err != nil {
		writeRoomError(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	writeJSON(w, map[string]string{"status": "success"})
}

// DeleteRoomAs deletes a room and everything in it for sub (manage_rooms
// in the room). A room sub can't view is not found.
func (h *RoomHandler) DeleteRoomAs(ctx context.Context, sub service.Subject, roomID string) error {
	perms := h.permissions.RoomPerms(sub, roomID)
	if !perms.Has(permissions.ViewRoom) {
		return roomNotFound("Room not found")
	}
	if !perms.Has(permissions.ManageRooms) {
		return roomForbidden("Missing permission")
	}
	room, exists := h.roomService.GetRoom(roomID)
	if !exists {
		return roomNotFound("Room not found")
	}
	if room.IsDM() {
		return roomInvalid("Direct messages cannot be deleted")
	}

	if err := h.roomService.DeleteRoom(roomID); err != nil {
		return err
	}
	h.permissions.ForgetTarget(models.OverwriteTargetRoom, roomID)
	if room.HasChat() && h.textChat != nil {
		if err := h.textChat.Store.DeleteRoom(ctx, roomID); err != nil {
			log.Printf("Failed to delete messages of text channel %s: %v", roomID, err)
		}
		if err := h.textChat.ReadState.DeleteRoom(roomID); err != nil {
			log.Printf("Failed to delete read state of text channel %s: %v", roomID, err)
		}
		if h.textChat.Notify != nil {
			if err := h.textChat.Notify.DeleteRoom(roomID); err != nil {
				log.Printf("Failed to delete notification settings of text channel %s: %v", roomID, err)
			}
		}
		if h.textChat.Media != nil {
			if err := h.textChat.Media.RemoveRoom(roomID); err != nil {
				log.Printf("Failed to remove attachments of text channel %s: %v", roomID, err)
			}
		}
	}
	// Disconnect anyone still in the LiveKit room.
	if !room.HasChat() && h.livekitService != nil {
		if err := h.livekitService.DeleteRoom(roomID); err != nil {
			log.Printf("Failed to delete LiveKit room %s: %v", roomID, err)
		}
	}

	// Broadcast room deletion to all connected clients
	if h.wsHub != nil {
		h.wsHub.BroadcastToAll(map[string]interface{}{
			"type": "room_deleted",
			"data": map[string]interface{}{
				"room_id":  roomID,
				"category": room.Category,
			},
		})
	}
	return nil
}

// UpdateRoomOrder handles PUT /api/rooms/order
func (h *RoomHandler) UpdateRoomOrder(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Orders map[string]int `json:"orders"` // room_id -> sort_order
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return
	}

	// Validate request
	if len(req.Orders) == 0 {
		http.Error(w, "No room orders provided", http.StatusBadRequest)
		return
	}

	if err := h.roomService.UpdateRoomSortOrder(req.Orders); err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}

	// Broadcast room order update to all connected clients
	if h.wsHub != nil {
		h.wsHub.BroadcastRoomOrder(req.Orders)
	}

	w.Header().Set("Content-Type", "application/json")
	writeJSON(w, map[string]string{"status": "success"})
}

// RoomConfigResponse represents the room configuration response
type RoomConfigResponse struct {
	MinUsers        int `json:"min_users"`
	MaxUsers        int `json:"max_users"`
	DefaultMaxUsers int `json:"default_max_users"`
}

// AppConfigResponse represents the general application configuration response
type AppConfigResponse struct {
	Room RoomConfigResponse `json:"room"`
	// TextChannels reports whether text channels can be created (Meilisearch configured).
	TextChannels bool `json:"text_channels"`
	// Attachments reports whether text channel attachments are enabled (S3 configured).
	Attachments *AttachmentsConfig `json:"attachments,omitempty"`
	// GIFProvider is the configured GIF search provider; empty when off (§7.17).
	GIFProvider string `json:"gif_provider,omitempty"`
	// Email reports whether verification and password reset mail can be sent.
	Email bool `json:"email"`
	// WebPushKey is the VAPID public key browsers subscribe with; empty when
	// Web Push is off.
	WebPushKey string `json:"web_push_key,omitempty"`
	// CSP lists the outside hosts clients may load images and media from;
	// the client narrows its Content-Security-Policy to them (and itself).
	CSP CSPConfig `json:"csp"`
	// Themes: what the theme gallery supports (docs/specs/THEMES.md).
	Themes ThemesConfig `json:"themes"`
}

// ThemesConfig is the client view of theme features.
type ThemesConfig struct {
	// Assets: background images and url() images can be uploaded.
	Assets bool `json:"assets"`
}

// CSPConfig holds CSP host sources (origins or `https://*.domain`), never a
// bare scheme like `https:`.
type CSPConfig struct {
	Img   []string `json:"img"`
	Media []string `json:"media"`
}

// cspConfig builds the allowlist: object storage (attachments, link preview
// thumbnails, theme assets) and the GIF providers' media hosts.
func (h *RoomHandler) cspConfig() CSPConfig {
	sources := append(append([]string{}, h.mediaOrigins...), chatstore.GIFMediaSources()...)
	return CSPConfig{Img: sources, Media: append([]string{}, sources...)}
}

// AttachmentsConfig is the client view of the attachment limits.
type AttachmentsConfig struct {
	MaxImageBytes int64 `json:"max_image_bytes"`
	MaxAudioBytes int64 `json:"max_audio_bytes"`
	MaxVideoBytes int64 `json:"max_video_bytes"`
	QuotaBytes    int64 `json:"quota_bytes"`
	MaxPerMessage int   `json:"max_per_message"`
	// ContentSearch: images are read by OCR/CLIP (CHAT_ML_URL set).
	ContentSearch bool `json:"content_search"`
}

// GetConfig handles GET /api/config
func (h *RoomHandler) GetConfig(w http.ResponseWriter, r *http.Request) {
	cfg := AppConfigResponse{
		Room: RoomConfigResponse{
			MinUsers:        config.RoomConfig.MinUsers,
			MaxUsers:        config.RoomConfig.MaxUsers,
			DefaultMaxUsers: config.RoomConfig.DefaultMaxUsers,
		},
		TextChannels: h.textChat != nil,
		Email:        h.emailEnabled,
		CSP:          h.cspConfig(),
		Themes:       ThemesConfig{Assets: h.themeAssets},
	}
	if h.textChat != nil && h.textChat.Media != nil {
		l := h.textChat.Media.Limits()
		cfg.Attachments = &AttachmentsConfig{
			MaxImageBytes: l.MaxImageBytes, MaxAudioBytes: l.MaxAudioBytes, MaxVideoBytes: l.MaxVideoBytes,
			QuotaBytes: l.QuotaBytes, MaxPerMessage: chatstore.MaxAttachmentsPerMessage,
			ContentSearch: h.textChat.Media.ExtractionEnabled(),
		}
	}
	if h.textChat != nil {
		cfg.GIFProvider = h.textChat.GIFProvider
		cfg.WebPushKey = h.textChat.Push.WebPushKey()
	}

	w.Header().Set("Content-Type", "application/json")
	writeJSON(w, cfg)
}
