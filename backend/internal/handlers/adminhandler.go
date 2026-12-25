package handlers

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"

	"github.com/gorilla/mux"
	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/repository"
	"github.com/kuleshov-aleksei/orbital/internal/service"
	"github.com/kuleshov-aleksei/orbital/internal/websocket"
)

// EnableStats enables stats collection for a room (superadmin)
func (h *AdminHandler) EnableStats(w http.ResponseWriter, r *http.Request) {
	vars := mux.Vars(r)
	roomID := vars["id"]
	if roomID == "" {
		http.Error(w, "Missing room ID", http.StatusBadRequest)
		return
	}

	if h.wsHub != nil {
		h.wsHub.EnableStatsCollection(roomID)
	}

	w.Header().Set("Content-Type", "application/json")
	writeJSON(w, map[string]string{
		"status":  "success",
		"message": "Stats collection enabled for room",
	})
}

// DisableStats disables stats collection for a room (superadmin)
func (h *AdminHandler) DisableStats(w http.ResponseWriter, r *http.Request) {
	vars := mux.Vars(r)
	roomID := vars["id"]
	if roomID == "" {
		http.Error(w, "Missing room ID", http.StatusBadRequest)
		return
	}

	if h.wsHub != nil {
		h.wsHub.DisableStatsCollection(roomID)
	}

	w.Header().Set("Content-Type", "application/json")
	writeJSON(w, map[string]string{
		"status":  "success",
		"message": "Stats collection disabled for room",
	})
}

// GetStatsStatus returns which rooms have stats collection enabled (superadmin)
func (h *AdminHandler) GetStatsStatus(w http.ResponseWriter, r *http.Request) {
	var statuses []models.StatsStatus
	if h.wsHub != nil {
		statuses = h.wsHub.GetEnabledRooms()
	} else {
		statuses = make([]models.StatsStatus, 0)
	}

	w.Header().Set("Content-Type", "application/json")
	writeJSON(w, statuses)
}

// statsRoom is a voice room the stats page can collect from: only what its
// picker shows.
type statsRoom struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	UserCount int    `json:"user_count"`
}

// ListStatsRooms returns the voice rooms (superadmin)
func (h *AdminHandler) ListStatsRooms(w http.ResponseWriter, _ *http.Request) {
	out := []statsRoom{}
	for _, room := range h.rooms.GetRooms() {
		if !room.HasChat() {
			out = append(out, statsRoom{ID: room.ID, Name: room.Name, UserCount: room.UserCount})
		}
	}
	writeJSON(w, out)
}

// GetRoomStats returns the latest stats of a room's participants (superadmin).
// The console polls it.
func (h *AdminHandler) GetRoomStats(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, h.wsHub.RoomStats(mux.Vars(r)["id"]))
}

// GetAnalyticsReport returns pre-calculated usage analytics (superadmin)
func (h *AdminHandler) GetAnalyticsReport(w http.ResponseWriter, r *http.Request) {
	if h.analyticsService == nil {
		http.Error(w, "Analytics service not available", http.StatusInternalServerError)
		return
	}

	report, err := h.analyticsService.GetReport()
	if err != nil {
		http.Error(w, "Failed to load analytics report: "+err.Error(), http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	writeJSON(w, report)
}

// AdminHandler handles admin-related HTTP requests
type AdminHandler struct {
	rooms            *service.RoomService
	userRepo         *repository.UserRepository
	debugLogService  *service.DebugLogService
	analyticsService *service.AnalyticsService
	permissions      *service.PermissionService
	wsHub            *websocket.Hub
	accounts         *service.AccountService
}

// SetPermissionService lets user deletion drop cached role assignments.
func (h *AdminHandler) SetPermissionService(ps *service.PermissionService) {
	h.permissions = ps
}

// SetAccountService sets the erase path used to delete users.
func (h *AdminHandler) SetAccountService(accounts *service.AccountService) {
	h.accounts = accounts
}

// NewAdminHandlerWithHub creates a new admin handler with hub and debug log service
func NewAdminHandlerWithHub(rooms *service.RoomService, userRepo *repository.UserRepository, debugLogService *service.DebugLogService, analyticsService *service.AnalyticsService, wsHub *websocket.Hub) *AdminHandler {
	return &AdminHandler{
		rooms:            rooms,
		userRepo:         userRepo,
		debugLogService:  debugLogService,
		analyticsService: analyticsService,
		wsHub:            wsHub,
	}
}

// ListUsers returns all users with their roles (superadmin)
func (h *AdminHandler) ListUsers(w http.ResponseWriter, r *http.Request) {
	users, err := h.userRepo.GetAll()
	if err != nil {
		http.Error(w, "Failed to fetch users: "+err.Error(), http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	writeJSON(w, users)
}

// DeleteUser deletes a user (superadmin)
func (h *AdminHandler) DeleteUser(w http.ResponseWriter, r *http.Request) {
	vars := mux.Vars(r)
	targetUserID := vars["id"]
	if targetUserID == "" {
		http.Error(w, "Missing user ID", http.StatusBadRequest)
		return
	}

	targetUser, err := h.userRepo.GetByID(targetUserID)
	if err != nil {
		http.Error(w, "Failed to get user: "+err.Error(), http.StatusInternalServerError)
		return
	}
	if targetUser == nil || targetUser.DeletedAt != nil {
		http.Error(w, "User not found", http.StatusNotFound)
		return
	}

	if h.accounts == nil {
		http.Error(w, "Account deletion not available", http.StatusServiceUnavailable)
		return
	}
	if err := h.accounts.Erase(targetUserID); err != nil {
		http.Error(w, "Failed to delete user: "+err.Error(), http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	writeJSON(w, map[string]string{
		"status":  "success",
		"message": "User deleted",
	})
}

// DeleteAllGuests deletes all guest users (superadmin)
func (h *AdminHandler) DeleteAllGuests(w http.ResponseWriter, r *http.Request) {
	guestIDs, err := h.userRepo.GetGuestIDs()
	if err != nil {
		http.Error(w, "Failed to fetch guest users: "+err.Error(), http.StatusInternalServerError)
		return
	}

	if h.accounts == nil {
		http.Error(w, "Account deletion not available", http.StatusServiceUnavailable)
		return
	}
	var deletedCount int64
	for _, id := range guestIDs {
		if err := h.accounts.Erase(id); err != nil {
			http.Error(w, "Failed to delete guests: "+err.Error(), http.StatusInternalServerError)
			return
		}
		deletedCount++
	}

	w.Header().Set("Content-Type", "application/json")
	writeJSON(w, map[string]interface{}{
		"status":        "success",
		"message":       "Guest users deleted",
		"deleted_count": deletedCount,
	})
}

// UploadDebugLog handles uploading debug logs from clients
func (h *AdminHandler) UploadDebugLog(w http.ResponseWriter, r *http.Request) {
	claims, ok := r.Context().Value(userContextKey).(*models.JWTClaims)
	if !ok || claims == nil {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}

	if r.ContentLength > service.MaxDebugLogSize {
		http.Error(w, "Log upload exceeds 20MB limit", http.StatusRequestEntityTooLarge)
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, service.MaxDebugLogSize)

	var req models.DebugLogUploadRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return
	}

	if req.Logs == "" {
		http.Error(w, "Missing required fields", http.StatusBadRequest)
		return
	}

	if h.debugLogService == nil {
		http.Error(w, "Debug log service not available", http.StatusInternalServerError)
		return
	}

	// Identity comes from the authenticated session, never the request body.
	debugLog, err := h.debugLogService.SaveLog(claims.UserID, claims.Nickname, req.Version, req.SystemInfo, req.Logs)
	if err != nil {
		if errors.Is(err, service.ErrDebugLogQuotaExceeded) {
			http.Error(w, err.Error(), http.StatusInsufficientStorage)
			return
		}
		http.Error(w, "Failed to save logs: "+err.Error(), http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	writeJSON(w, map[string]interface{}{
		"status":  "success",
		"message": "Logs uploaded successfully",
		"log_id":  debugLog.ID,
	})
}

// ListDebugLogs returns all debug logs (superadmin)
func (h *AdminHandler) ListDebugLogs(w http.ResponseWriter, r *http.Request) {
	if h.debugLogService == nil {
		http.Error(w, "Debug log service not available", http.StatusInternalServerError)
		return
	}

	logs, err := h.debugLogService.GetAllLogs()
	if err != nil {
		http.Error(w, "Failed to fetch logs: "+err.Error(), http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	writeJSON(w, logs)
}

// GetDebugLog returns a specific debug log file content (superadmin)
func (h *AdminHandler) GetDebugLog(w http.ResponseWriter, r *http.Request) {
	vars := mux.Vars(r)
	logIDStr := vars["id"]
	if logIDStr == "" {
		http.Error(w, "Missing log ID", http.StatusBadRequest)
		return
	}

	logID, err := strconv.ParseInt(logIDStr, 10, 64)
	if err != nil {
		http.Error(w, "Invalid log ID", http.StatusBadRequest)
		return
	}

	if h.debugLogService == nil {
		http.Error(w, "Debug log service not available", http.StatusInternalServerError)
		return
	}

	debugLog, content, err := h.debugLogService.GetLog(logID)
	if err != nil {
		http.Error(w, "Failed to fetch log: "+err.Error(), http.StatusInternalServerError)
		return
	}

	if debugLog == nil {
		http.Error(w, "Log not found", http.StatusNotFound)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	writeJSON(w, map[string]interface{}{
		"log":     debugLog,
		"content": content,
	})
}

// DeleteDebugLog deletes a debug log (superadmin)
func (h *AdminHandler) DeleteDebugLog(w http.ResponseWriter, r *http.Request) {
	vars := mux.Vars(r)
	logIDStr := vars["id"]
	if logIDStr == "" {
		http.Error(w, "Missing log ID", http.StatusBadRequest)
		return
	}

	logID, err := strconv.ParseInt(logIDStr, 10, 64)
	if err != nil {
		http.Error(w, "Invalid log ID", http.StatusBadRequest)
		return
	}

	if h.debugLogService == nil {
		http.Error(w, "Debug log service not available", http.StatusInternalServerError)
		return
	}

	if err := h.debugLogService.DeleteLog(logID); err != nil {
		http.Error(w, "Failed to delete log: "+err.Error(), http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	writeJSON(w, map[string]string{
		"status":  "success",
		"message": "Log deleted successfully",
	})
}
