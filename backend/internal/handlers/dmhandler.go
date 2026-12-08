package handlers

import (
	"encoding/json"
	"errors"
	"log"
	"net/http"

	"github.com/gorilla/mux"
	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/permissions"
	"github.com/kuleshov-aleksei/orbital/internal/service"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatstore"
)

// DMHandler serves direct messages (docs/specs/CHAT_SYSTEM.md "Direct
// messages"). Messages themselves go through the text chat API and socket
// events: a DM is a room of type "dm" that only its two members can see.
type DMHandler struct {
	dms         *service.DirectMessageService
	permissions *service.PermissionService
	store       *chatstore.Service // nil: text chat (and so DMs) disabled
	events      TextEventSender
	// userLookup returns a live (not deleted) user, or nil.
	userLookup func(userID string) *models.User
}

// NewDMHandler creates the handler. store and events may be nil.
func NewDMHandler(dms *service.DirectMessageService, ps *service.PermissionService, store *chatstore.Service,
	events TextEventSender, userLookup func(string) *models.User) *DMHandler {
	return &DMHandler{dms: dms, permissions: ps, store: store, events: events, userLookup: userLookup}
}

// DMEntry is one direct message in GET /api/dms.
type DMEntry struct {
	RoomID      string `json:"room_id"`
	OtherUserID string `json:"other_user_id"`
	// LastMessage is the newest message (nil if none yet or the store is
	// unavailable); the client sorts by it and hides empty DMs.
	LastMessage *chatstore.PublicMessage `json:"last_message"`
}

// List handles GET /api/dms: the caller's direct messages.
func (h *DMHandler) List(w http.ResponseWriter, r *http.Request) {
	sub, ok := subjectFromRequest(r)
	if !ok {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	out := make([]DMEntry, 0)
	for _, dm := range h.dms.ListFor(sub.UserID) {
		entry := DMEntry{RoomID: dm.RoomID, OtherUserID: dm.OtherUserID}
		if h.store != nil && h.store.Ready() && h.store.NewestSeq(dm.RoomID) > 0 {
			page, err := h.store.History(r.Context(), chatstore.HistoryQuery{RoomID: dm.RoomID, Limit: 1, ViewerID: sub.UserID})
			if err != nil {
				log.Printf("[DM] Failed to load the newest message of %s: %v", dm.RoomID, err)
			} else if len(page.Messages) > 0 {
				entry.LastMessage = &page.Messages[len(page.Messages)-1]
			}
		}
		out = append(out, entry)
	}
	writeJSON(w, map[string]any{"dms": out, "blocked": h.dms.BlockedBy(sub.UserID)})
}

// Open handles POST /api/dms {"user_id": "..."}: returns the caller's DM
// with that user, creating it on first use.
func (h *DMHandler) Open(w http.ResponseWriter, r *http.Request) {
	sub, ok := subjectFromRequest(r)
	if !ok {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	if h.store == nil {
		http.Error(w, "Direct messages are disabled", http.StatusServiceUnavailable)
		return
	}
	var req struct {
		UserID string `json:"user_id"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&req); err != nil || req.UserID == "" {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return
	}
	if req.UserID == sub.UserID {
		http.Error(w, service.ErrDMSelf.Error(), http.StatusBadRequest)
		return
	}
	// An existing DM is always reopened (to read it), whatever changed since.
	if roomID := h.dms.RoomFor(sub.UserID, req.UserID); roomID != "" {
		if h.permissions.CanInRoom(sub, roomID, permissions.ViewRoom) {
			writeJSON(w, map[string]any{"room_id": roomID, "other_user_id": req.UserID, "created": false})
			return
		}
	}
	target := h.userLookup(req.UserID)
	if target == nil {
		http.Error(w, "User not found", http.StatusNotFound)
		return
	}
	if !h.permissions.CanServer(sub, permissions.SendDirectMessages) {
		http.Error(w, "Missing permission", http.StatusForbidden)
		return
	}
	if !h.permissions.CanServer(service.SubjectFromUser(target), permissions.SendDirectMessages) {
		http.Error(w, "This user can't receive direct messages", http.StatusForbidden)
		return
	}
	if h.dms.Blocked(sub.UserID, req.UserID) {
		http.Error(w, "Direct messages with this user are blocked", http.StatusForbidden)
		return
	}
	room, created, err := h.dms.GetOrCreate(sub.UserID, req.UserID)
	if err != nil {
		log.Printf("[DM] Failed to open a direct message %s → %s: %v", sub.UserID, req.UserID, err)
		http.Error(w, "Failed to open direct message", http.StatusInternalServerError)
		return
	}
	if created && h.events != nil {
		h.events.SendTextToUser(sub.UserID, dmCreatedEvent(room.ID, req.UserID))
		h.events.SendTextToUser(req.UserID, dmCreatedEvent(room.ID, sub.UserID))
	}
	writeJSON(w, map[string]any{"room_id": room.ID, "other_user_id": req.UserID, "created": created})
}

func dmCreatedEvent(roomID, otherID string) models.WebSocketMessage {
	return models.WebSocketMessage{Type: "dm_created", Data: map[string]string{"room_id": roomID, "other_user_id": otherID}}
}

// Block handles PUT /api/users/{id}/block: no direct messages either way.
func (h *DMHandler) Block(w http.ResponseWriter, r *http.Request) { h.setBlocked(w, r, true) }

// Unblock handles DELETE /api/users/{id}/block.
func (h *DMHandler) Unblock(w http.ResponseWriter, r *http.Request) { h.setBlocked(w, r, false) }

func (h *DMHandler) setBlocked(w http.ResponseWriter, r *http.Request, on bool) {
	sub, ok := subjectFromRequest(r)
	if !ok {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	targetID := mux.Vars(r)["id"]
	if on && h.userLookup(targetID) == nil {
		http.Error(w, "User not found", http.StatusNotFound)
		return
	}
	err := h.dms.SetBlocked(sub.UserID, targetID, on)
	switch {
	case errors.Is(err, service.ErrDMSelf):
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	case err != nil:
		log.Printf("[DM] Failed to change a block %s → %s: %v", sub.UserID, targetID, err)
		http.Error(w, "Failed to save", http.StatusInternalServerError)
		return
	}
	blocked := h.dms.BlockedBy(sub.UserID)
	if h.events != nil {
		// The blocker's other devices; the blocked user only notices that
		// sending stopped (their permissions are refreshed).
		h.events.SendTextToUser(sub.UserID, models.WebSocketMessage{Type: "dm_blocks", Data: map[string]any{"blocked": blocked}})
	}
	writeJSON(w, map[string]any{"blocked": blocked})
}
