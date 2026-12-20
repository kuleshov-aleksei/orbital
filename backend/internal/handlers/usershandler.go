package handlers

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/gorilla/mux"
	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/permissions"
	"github.com/kuleshov-aleksei/orbital/internal/repository"
	"github.com/kuleshov-aleksei/orbital/internal/service"
	"github.com/kuleshov-aleksei/orbital/internal/websocket"
)

// UsersHandler handles user-related HTTP requests
type UsersHandler struct {
	userRepo *repository.UserRepository
	hub      *websocket.Hub
	emojis   EmojiLookup
	perms    *service.PermissionService
	// unlisted returns accounts kept out of the user list: bots that were
	// never approved. nil = none.
	unlisted func() map[string]bool
}

// NewUsersHandler creates a new users handler
func NewUsersHandler(userRepo *repository.UserRepository, hub *websocket.Hub) *UsersHandler {
	return &UsersHandler{
		userRepo: userRepo,
		hub:      hub,
	}
}

// SetEmojiLookup enables "custom:<id>" status emojis.
func (h *UsersHandler) SetEmojiLookup(l EmojiLookup) { h.emojis = l }

// SetPermissionService enables GET /api/rooms/{id}/viewers.
func (h *UsersHandler) SetPermissionService(ps *service.PermissionService) { h.perms = ps }

// SetUnlisted sets which accounts stay out of the user list.
func (h *UsersHandler) SetUnlisted(fn func() map[string]bool) { h.unlisted = fn }

// GetRoomViewers returns the IDs of the users who can see a room; the user
// list shows only them while a text channel is open.
// GET /api/rooms/{id}/viewers (auth; 404 unless the caller can see the room)
func (h *UsersHandler) GetRoomViewers(w http.ResponseWriter, r *http.Request) {
	roomID := mux.Vars(r)["id"]
	if _, ok := requireRoomPerm(w, r, h.perms, roomID, permissions.ViewRoom); !ok {
		return
	}
	users, err := h.userRepo.GetAll()
	if err != nil {
		http.Error(w, "Failed to fetch users", http.StatusInternalServerError)
		return
	}
	writeJSON(w, map[string]interface{}{"user_ids": h.perms.RoomViewers(roomID, users)})
}

// GetAllUsers returns a list of all users with public information only
// GET /api/users
func (h *UsersHandler) GetAllUsers(w http.ResponseWriter, r *http.Request) {
	// Fetch all users from repository
	users, err := h.userRepo.GetAll()
	if err != nil {
		http.Error(w, "Failed to fetch users", http.StatusInternalServerError)
		return
	}

	// Convert to PublicUser to avoid exposing sensitive data
	// Include online status from WebSocket hub
	var hidden map[string]bool
	if h.unlisted != nil {
		hidden = h.unlisted()
	}
	publicUsers := make([]models.PublicUser, 0, len(users))
	for _, user := range users {
		if hidden[user.ID] {
			continue
		}
		isOnline := false
		if h.hub != nil {
			isOnline = h.hub.IsUserOnline(user.ID)
		}
		publicUsers = append(publicUsers, models.NewPublicUser(user, isOnline))
	}

	w.Header().Set("Content-Type", "application/json")
	writeJSON(w, publicUsers)
}

// UpdateSoundPack updates the current user's sound pack preference
// PATCH /api/users/me/sound-pack
func (h *UsersHandler) UpdateSoundPack(w http.ResponseWriter, r *http.Request) {
	// Get user from context (set by auth middleware)
	claims, ok := r.Context().Value(userContextKey).(*models.JWTClaims)
	if !ok || claims == nil {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}

	userIDStr := claims.UserID

	// Parse request body
	var req models.UpdateSoundPackRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return
	}

	// Validate sound pack
	if req.SoundPack == "" {
		req.SoundPack = "default"
	}

	// Update in database
	if err := h.userRepo.UpdateSoundPack(userIDStr, req.SoundPack); err != nil {
		http.Error(w, "Failed to update sound pack", http.StatusInternalServerError)
		return
	}

	// Broadcast sound pack change to all connected clients via WebSocket
	if h.hub != nil {
		h.hub.BroadcastSoundPackChange(userIDStr, req.SoundPack)
	}

	w.Header().Set("Content-Type", "application/json")
	writeJSON(w, map[string]string{
		"sound_pack": req.SoundPack,
	})
}

// UpdateCustomStatus updates the current user's custom status text
// PATCH /api/users/me/custom-status
func (h *UsersHandler) UpdateCustomStatus(w http.ResponseWriter, r *http.Request) {
	claims, ok := r.Context().Value(userContextKey).(*models.JWTClaims)
	if !ok || claims == nil {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}

	var req models.UpdateCustomStatusRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&req); err != nil {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return
	}

	result, err := h.SetCustomStatus(claims.UserID, req.CustomStatus, req.CustomStatusEmoji)
	if errors.Is(err, service.ErrRBACInvalid) {
		http.Error(w, strings.TrimPrefix(err.Error(), service.ErrRBACInvalid.Error()+": "), http.StatusBadRequest)
		return
	}
	if err != nil {
		http.Error(w, "Failed to update custom status", http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	writeJSON(w, result)
}

// SetCustomStatus checks, stores and broadcasts a custom status. Shared by
// the user API and the bot API (PATCH /api/bot/v1/me). Invalid input
// wraps service.ErrRBACInvalid.
func (h *UsersHandler) SetCustomStatus(userID, status, emoji string) (models.CustomStatusResponse, error) {
	status = normalizeCustomStatus(status)
	if utf8.RuneCountInString(status) > models.MaxCustomStatusLength {
		return models.CustomStatusResponse{}, fmt.Errorf("%w: %s", service.ErrRBACInvalid, "Custom status is too long")
	}
	emoji = strings.TrimSpace(emoji)
	if err := validateEmojiRef(emoji, h.emojis); err != nil {
		return models.CustomStatusResponse{}, fmt.Errorf("%w: %s", service.ErrRBACInvalid, err.Error())
	}
	if err := h.userRepo.UpdateCustomStatus(userID, status, emoji); err != nil {
		return models.CustomStatusResponse{}, err
	}
	result := models.CustomStatusResponse{UserID: userID, CustomStatus: status, CustomStatusEmoji: emoji}
	if h.hub != nil {
		h.hub.BroadcastCustomStatusChange(result)
	}
	return result, nil
}

// UpdateTypingPhrases replaces the current user's typing indicator phrases
// ("{name} is smashing the keyboard"). An empty list restores "is typing…".
// PATCH /api/users/me/typing-phrases
func (h *UsersHandler) UpdateTypingPhrases(w http.ResponseWriter, r *http.Request) {
	claims, ok := r.Context().Value(userContextKey).(*models.JWTClaims)
	if !ok || claims == nil {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}

	var req models.UpdateTypingPhrasesRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&req); err != nil {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return
	}

	phrases, err := normalizeTypingPhrases(req.TypingPhrases)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}

	if err := h.userRepo.UpdateTypingPhrases(claims.UserID, phrases); err != nil {
		http.Error(w, "Failed to update typing phrases", http.StatusInternalServerError)
		return
	}

	result := models.TypingPhrasesResponse{UserID: claims.UserID, TypingPhrases: phrases}
	if h.hub != nil {
		h.hub.BroadcastTypingPhrasesChange(result)
	}

	w.Header().Set("Content-Type", "application/json")
	writeJSON(w, result)
}

// normalizeTypingPhrases cleans each phrase to one trimmed line, drops empty
// ones and duplicates, and checks the limits: at most MaxTypingPhrases, each
// at most MaxTypingPhraseLength runes with exactly one {name} and some text
// besides it. Always returns a non-nil slice.
func normalizeTypingPhrases(in []string) ([]string, error) {
	out := make([]string, 0, len(in))
	seen := make(map[string]bool, len(in))
	for _, raw := range in {
		p := normalizeCustomStatus(raw)
		if p == "" || seen[p] {
			continue
		}
		if utf8.RuneCountInString(p) > models.MaxTypingPhraseLength {
			return nil, errors.New("typing phrase is too long")
		}
		if strings.Count(p, models.TypingPhraseNameToken) != 1 {
			return nil, errors.New("each typing phrase must contain {name} exactly once")
		}
		if strings.TrimSpace(strings.Replace(p, models.TypingPhraseNameToken, "", 1)) == "" {
			return nil, errors.New("typing phrase needs some text besides {name}")
		}
		seen[p] = true
		out = append(out, p)
	}
	if len(out) > models.MaxTypingPhrases {
		return nil, errors.New("too many typing phrases")
	}
	return out, nil
}

// Emoji references are stored as opaque strings so new kinds can be added later:
//   - unicode emoji: the emoji itself, e.g. "🎮" or "👍🏽"
//   - custom emoji:  "custom:<id>" where id is a row in custom_emojis
const (
	customEmojiPrefix    = "custom:"
	maxStatusEmojiBytes  = 32 // fits long ZWJ sequences (families, flags with tags)
	maxStatusEmojiRunes  = 12
	combiningKeycapRune  = '\u20E3'
	regionalIndicatorMin = '\U0001F1E6'
	regionalIndicatorMax = '\U0001F1FF'
)

var (
	errUnsupportedEmoji = errors.New("unsupported status emoji")
	errUnknownEmoji     = errors.New("unknown custom emoji")
)

// EmojiLookup is the part of the custom emoji library needed to validate refs.
type EmojiLookup interface {
	EmojiExists(id string) bool
}

// validateEmojiRef accepts an empty string, a single unicode emoji, or
// "custom:<id>" when id exists in lookup (a nil lookup rejects custom refs).
func validateEmojiRef(emoji string, lookup EmojiLookup) error {
	if id, ok := strings.CutPrefix(emoji, customEmojiPrefix); ok {
		if lookup == nil || id == "" || !lookup.EmojiExists(id) {
			return errUnknownEmoji
		}
		return nil
	}
	return validateStatusEmoji(emoji)
}

// validateStatusEmoji accepts an empty string (no emoji) or a single unicode emoji.
// It is deliberately loose: it rejects plain text/whitespace, not every non-emoji symbol.
// Custom refs are rejected here; use validateEmojiRef.
func validateStatusEmoji(emoji string) error {
	if emoji == "" {
		return nil
	}
	if strings.HasPrefix(emoji, customEmojiPrefix) {
		return errUnknownEmoji
	}
	if len(emoji) > maxStatusEmojiBytes || utf8.RuneCountInString(emoji) > maxStatusEmojiRunes {
		return errUnsupportedEmoji
	}
	hasSymbol := false
	for _, r := range emoji {
		if unicode.IsSpace(r) || unicode.IsControl(r) || unicode.IsLetter(r) {
			return errUnsupportedEmoji
		}
		if unicode.Is(unicode.So, r) || r == combiningKeycapRune ||
			(r >= regionalIndicatorMin && r <= regionalIndicatorMax) {
			hasSymbol = true
		}
	}
	if !hasSymbol {
		return errUnsupportedEmoji
	}
	return nil
}

// normalizeCustomStatus collapses the status to a single trimmed line:
// newlines/tabs become spaces and other control characters are dropped.
func normalizeCustomStatus(s string) string {
	cleaned := strings.Map(func(r rune) rune {
		if r == '\n' || r == '\r' || r == '\t' {
			return ' '
		}
		if unicode.IsControl(r) {
			return -1
		}
		return r
	}, s)
	return strings.TrimSpace(cleaned)
}
