package handlers

import (
	"fmt"
	"io"
	"net/http"

	"github.com/gorilla/mux"
	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/repository"
	"github.com/kuleshov-aleksei/orbital/internal/service"
	"github.com/kuleshov-aleksei/orbital/internal/websocket"
)

type AvatarHandler struct {
	avatarService *service.AvatarService
	userRepo      *repository.UserRepository
	hub           *websocket.Hub
}

// NewAvatarHandler returns the avatar handler. hub may be nil (no broadcast).
func NewAvatarHandler(avatarService *service.AvatarService, userRepo *repository.UserRepository, hub *websocket.Hub) *AvatarHandler {
	return &AvatarHandler{
		avatarService: avatarService,
		userRepo:      userRepo,
		hub:           hub,
	}
}

type AvatarUploadResponse struct {
	AvatarURL string `json:"avatar_url"`
}

func (h *AvatarHandler) UploadAvatar(w http.ResponseWriter, r *http.Request) {
	claims, ok := r.Context().Value(userContextKey).(*models.JWTClaims)
	if !ok || claims == nil {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}

	if claims.IsGuest {
		http.Error(w, "Guests cannot upload avatars", http.StatusForbidden)
		return
	}

	if r.ContentLength > service.MaxAvatarSize {
		http.Error(w, "File size exceeds 5MB limit", http.StatusRequestEntityTooLarge)
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, service.MaxAvatarSize)

	err := r.ParseMultipartForm(service.MaxAvatarSize)
	if err != nil {
		http.Error(w, "Failed to parse multipart form", http.StatusBadRequest)
		return
	}

	file, _, err := r.FormFile("avatar")
	if err != nil {
		http.Error(w, "No avatar file provided", http.StatusBadRequest)
		return
	}
	defer func() { _ = file.Close() }()

	fileData, err := io.ReadAll(file)
	if err != nil {
		http.Error(w, "Failed to read file", http.StatusInternalServerError)
		return
	}

	user, err := h.userRepo.GetByID(claims.UserID)
	if err != nil || user == nil {
		http.Error(w, "User not found", http.StatusNotFound)
		return
	}

	result, err := h.avatarService.UploadAvatar(claims.UserID, fileData, user.AvatarURL)
	if err != nil {
		switch err {
		case service.ErrFileTooLarge:
			http.Error(w, err.Error(), http.StatusRequestEntityTooLarge)
		case service.ErrInvalidFileType, service.ErrInvalidImageData:
			http.Error(w, err.Error(), http.StatusBadRequest)
		default:
			http.Error(w, "Failed to process avatar", http.StatusInternalServerError)
		}
		return
	}

	if err := h.userRepo.UpdateAvatarURL(claims.UserID, result.AvatarURL); err != nil {
		http.Error(w, "Failed to update avatar URL", http.StatusInternalServerError)
		return
	}

	// Other clients draw avatars from their user list; without this they
	// keep the old (now deleted) picture until the next online_users.
	if h.hub != nil {
		h.hub.BroadcastAvatarChange(claims.UserID, result.AvatarURL)
	}

	w.Header().Set("Content-Type", "application/json")
	writeJSON(w, AvatarUploadResponse{
		AvatarURL: result.AvatarURL,
	})
}

func (h *AvatarHandler) GetAvatar(w http.ResponseWriter, r *http.Request) {
	vars := mux.Vars(r)
	guid := vars["guid"]

	if guid == "" {
		http.Error(w, "Invalid avatar ID", http.StatusBadRequest)
		return
	}

	filePath, err := h.avatarService.GetAvatarPath(guid)
	if err != nil {
		http.Error(w, "Avatar not found", http.StatusNotFound)
		return
	}

	w.Header().Set("Content-Type", "image/jpeg")
	w.Header().Set("Cache-Control", "public, max-age=31536000")
	w.Header().Set("Content-Disposition", fmt.Sprintf("inline; filename=\"%s.jpg\"", guid))

	http.ServeFile(w, r, filePath)
}
