package handlers

import (
	"encoding/json"
	"errors"
	"log"
	"net/http"

	"github.com/gorilla/mux"
	"github.com/kuleshov-aleksei/orbital/internal/service"
)

// AliasNotifier tells the owner's other devices about a changed private name
// (websocket.Hub.SendToUserEverywhere).
type AliasNotifier interface {
	SendToUserEverywhere(userID string, message interface{})
}

// UserAliasHandler serves private names: what the caller calls other users.
// No permission bit: a private name only changes what the caller sees.
type UserAliasHandler struct {
	aliases *service.UserAliasService
	notify  AliasNotifier
}

func NewUserAliasHandler(aliases *service.UserAliasService, notify AliasNotifier) *UserAliasHandler {
	return &UserAliasHandler{aliases: aliases, notify: notify}
}

// UserAliasEvent is the user_alias WebSocket payload (owner's sockets only).
// An empty name means the private name was removed.
type UserAliasEvent struct {
	UserID string `json:"user_id"`
	Name   string `json:"name"`
}

// List returns the caller's private names.
// GET /api/users/aliases → {"aliases": {"<user_id>": "name"}}
func (h *UserAliasHandler) List(w http.ResponseWriter, r *http.Request) {
	ownerID := UserIDFromContext(r.Context())
	if ownerID == "" {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	aliases, err := h.aliases.List(ownerID)
	if err != nil {
		log.Printf("[Aliases] Failed to list private names of %s: %v", ownerID, err)
		http.Error(w, "Failed to load private names", http.StatusInternalServerError)
		return
	}
	writeJSON(w, map[string]interface{}{"aliases": aliases})
}

// Set saves (or with an empty name removes) the caller's private name for a user.
// PUT /api/users/{id}/alias {"name": "..."}
func (h *UserAliasHandler) Set(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Name string `json:"name"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&req); err != nil {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return
	}
	h.save(w, r, req.Name)
}

// Delete removes the caller's private name for a user.
// DELETE /api/users/{id}/alias
func (h *UserAliasHandler) Delete(w http.ResponseWriter, r *http.Request) {
	h.save(w, r, "")
}

func (h *UserAliasHandler) save(w http.ResponseWriter, r *http.Request, name string) {
	ownerID := UserIDFromContext(r.Context())
	if ownerID == "" {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	targetID := mux.Vars(r)["id"]
	stored, err := h.aliases.Set(ownerID, targetID, name)
	switch {
	case errors.Is(err, service.ErrAliasSelf), errors.Is(err, service.ErrAliasTooLong):
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	case errors.Is(err, service.ErrAliasUnknownUser):
		http.Error(w, err.Error(), http.StatusNotFound)
		return
	case err != nil:
		log.Printf("[Aliases] Failed to save private name %s → %s: %v", ownerID, targetID, err)
		http.Error(w, "Failed to save private name", http.StatusInternalServerError)
		return
	}
	event := UserAliasEvent{UserID: targetID, Name: stored}
	if h.notify != nil {
		h.notify.SendToUserEverywhere(ownerID, map[string]interface{}{"type": "user_alias", "data": event})
	}
	writeJSON(w, event)
}
