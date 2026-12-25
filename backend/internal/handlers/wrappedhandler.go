package handlers

import (
	"encoding/json"
	"errors"
	"log"
	"net/http"

	"github.com/kuleshov-aleksei/orbital/internal/permissions"
	"github.com/kuleshov-aleksei/orbital/internal/service"
	"github.com/kuleshov-aleksei/orbital/internal/service/wrapped"
)

// WrappedHandler serves Orbital Wrapped (service/wrapped). A user only ever
// gets their own summary: no route takes a user id.
type WrappedHandler struct {
	svc   *wrapped.Service
	perms *service.PermissionService
}

func NewWrappedHandler(svc *wrapped.Service, perms *service.PermissionService) *WrappedHandler {
	return &WrappedHandler{svc: svc, perms: perms}
}

// Me returns the caller's summary.
// GET /api/wrapped/me?tz=Europe/Berlin
func (h *WrappedHandler) Me(w http.ResponseWriter, r *http.Request) {
	sub, ok := subjectFromRequest(r)
	if !ok {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	view, err := h.svc.Me(sub.UserID, requestLocation(r), func(roomID string) bool {
		return h.perms.CanInRoom(sub, roomID, permissions.ViewRoom)
	})
	if err != nil {
		log.Printf("[Wrapped] Failed to load a summary: %v", err)
		sendJSONError(w, "Something went wrong", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	writeJSON(w, view)
}

// Seen records that the caller opened Wrapped, so it won't open by itself.
// POST /api/wrapped/seen
func (h *WrappedHandler) Seen(w http.ResponseWriter, r *http.Request) {
	sub, ok := subjectFromRequest(r)
	if !ok {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	if err := h.svc.MarkSeen(sub.UserID); err != nil {
		log.Printf("[Wrapped] Failed to mark as seen: %v", err)
		sendJSONError(w, "Something went wrong", http.StatusInternalServerError)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// WrappedMessage is the body of GET/PUT /api/superadmin/wrapped-message.
type WrappedMessage struct {
	Message string `json:"message"`
}

// GetMessage handles GET /api/superadmin/wrapped-message (superadmin).
func (h *WrappedHandler) GetMessage(w http.ResponseWriter, _ *http.Request) {
	message, err := h.svc.Message()
	if err != nil {
		log.Printf("[Wrapped] Failed to load the outro message: %v", err)
		sendJSONError(w, "Something went wrong", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	writeJSON(w, WrappedMessage{Message: message})
}

// UpdateMessage handles PUT /api/superadmin/wrapped-message (superadmin; "" =
// no message).
func (h *WrappedHandler) UpdateMessage(w http.ResponseWriter, r *http.Request) {
	var req WrappedMessage
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16*1024)).Decode(&req); err != nil {
		sendJSONError(w, "Invalid request body", http.StatusBadRequest)
		return
	}
	if err := h.svc.SetMessage(req.Message); err != nil {
		if errors.Is(err, wrapped.ErrMessageTooLong) {
			sendJSONError(w, err.Error(), http.StatusBadRequest)
			return
		}
		log.Printf("[Wrapped] Failed to save the outro message: %v", err)
		sendJSONError(w, "Something went wrong", http.StatusInternalServerError)
		return
	}
	h.GetMessage(w, r)
}
