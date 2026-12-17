package handlers

import (
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"time"

	"github.com/gorilla/mux"
	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/service/ny2026"
)

// NY2026Notifier tells clients a tree changed.
type NY2026Notifier interface {
	BroadcastNY2026TreeUpdated(ownerID string, ornaments []models.NY2026Ornament)
}

// NY2026Handler serves the Christmas 2026 advent calendar and trees. Every
// signed-in user takes part; the rules live in ny2026.Service.
type NY2026Handler struct {
	svc      *ny2026.Service
	notifier NY2026Notifier
}

func NewNY2026Handler(svc *ny2026.Service, notifier NY2026Notifier) *NY2026Handler {
	return &NY2026Handler{svc: svc, notifier: notifier}
}

func writeNY2026Error(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, ny2026.ErrUnknownDay), errors.Is(err, ny2026.ErrUserNotFound):
		sendJSONError(w, err.Error(), http.StatusNotFound)
	case errors.Is(err, ny2026.ErrDayLocked), errors.Is(err, ny2026.ErrToyLocked), errors.Is(err, ny2026.ErrOwnTree),
		errors.Is(err, ny2026.ErrSeasonDisabled):
		sendJSONError(w, err.Error(), http.StatusForbidden)
	case errors.Is(err, ny2026.ErrDayOpened):
		sendJSONError(w, err.Error(), http.StatusConflict)
	case errors.Is(err, ny2026.ErrTooManyOrnaments), errors.Is(err, ny2026.ErrInvalidPlacement):
		sendJSONError(w, err.Error(), http.StatusBadRequest)
	default:
		log.Printf("[NY2026Handler] %v", err)
		sendJSONError(w, "Something went wrong", http.StatusInternalServerError)
	}
}

// requestLocation is the caller's zone from ?tz= (IANA), UTC when missing or
// unknown. Calendar days are counted in it.
func requestLocation(r *http.Request) *time.Location {
	if tz := r.URL.Query().Get("tz"); tz != "" {
		if loc, err := time.LoadLocation(tz); err == nil {
			return loc
		}
	}
	return time.UTC
}

// GetState returns the caller's advent calendar.
// GET /api/ny2026/me?tz=Europe/Berlin
func (h *NY2026Handler) GetState(w http.ResponseWriter, r *http.Request) {
	sub, ok := subjectFromRequest(r)
	if !ok {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	st, err := h.svc.State(sub.UserID, requestLocation(r))
	if err != nil {
		writeNY2026Error(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	writeJSON(w, st)
}

// OpenDay opens one calendar cell and grants a toy.
// POST /api/ny2026/calendar/{date}/open?tz=Europe/Berlin
func (h *NY2026Handler) OpenDay(w http.ResponseWriter, r *http.Request) {
	sub, ok := subjectFromRequest(r)
	if !ok {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	date := mux.Vars(r)["date"]
	u, err := h.svc.Open(sub.UserID, date, requestLocation(r))
	if err != nil {
		writeNY2026Error(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	writeJSON(w, map[string]string{"date": date, "toy_id": u.ToyID})
}

type ny2026TreeResponse struct {
	OwnerID   string                  `json:"owner_id"`
	Ornaments []models.NY2026Ornament `json:"ornaments"`
}

// GetTree returns every toy on a user's tree.
// GET /api/ny2026/trees/{userId}
func (h *NY2026Handler) GetTree(w http.ResponseWriter, r *http.Request) {
	if _, ok := subjectFromRequest(r); !ok {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	ownerID := mux.Vars(r)["userId"]
	ornaments, err := h.svc.Tree(ownerID)
	if err != nil {
		writeNY2026Error(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	writeJSON(w, ny2026TreeResponse{OwnerID: ownerID, Ornaments: ornaments})
}

// SaveOrnaments replaces the caller's toys on another user's tree.
// PUT /api/ny2026/trees/{userId}/ornaments  {"ornaments": [{toy_id, x, y, rotation}]}
func (h *NY2026Handler) SaveOrnaments(w http.ResponseWriter, r *http.Request) {
	sub, ok := subjectFromRequest(r)
	if !ok {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	var req models.NY2026SaveOrnamentsRequest
	if err := json.NewDecoder(io.LimitReader(r.Body, 4*1024)).Decode(&req); err != nil {
		sendJSONError(w, "Invalid request body", http.StatusBadRequest)
		return
	}
	ownerID := mux.Vars(r)["userId"]
	ornaments, err := h.svc.SaveOrnaments(sub.UserID, ownerID, req.Ornaments)
	if err != nil {
		writeNY2026Error(w, err)
		return
	}
	if h.notifier != nil {
		h.notifier.BroadcastNY2026TreeUpdated(ownerID, ornaments)
	}
	w.Header().Set("Content-Type", "application/json")
	writeJSON(w, ny2026TreeResponse{OwnerID: ownerID, Ornaments: ornaments})
}
