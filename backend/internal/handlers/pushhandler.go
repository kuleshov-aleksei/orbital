package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"net/http"

	"github.com/kuleshov-aleksei/orbital/internal/service/push"
	"github.com/kuleshov-aleksei/orbital/internal/service/push/webpush"
)

// PushDeviceStore stores push tokens (repository.PushDeviceRepository).
type PushDeviceStore interface {
	Upsert(token, userID, platform, sessionID, format, p256dh, auth string) error
	DeleteForUser(userID, token string) error
}

// PushHandler registers devices for push notifications: the Android app
// (FCM tokens) and browsers (Web Push subscriptions).
type PushHandler struct {
	devices PushDeviceStore
}

func NewPushHandler(devices PushDeviceStore) *PushHandler {
	return &PushHandler{devices: devices}
}

// maxPushTokenLen bounds FCM registration tokens (~160-250 chars today)
// and Web Push endpoints (~200-500).
const maxPushTokenLen = 4096

type pushDeviceRequest struct {
	Token    string `json:"token"`
	Platform string `json:"platform"`
	// Format is push.FormatNotification (default, older apps),
	// push.FormatMessaging (the app draws conversation notifications) or
	// push.FormatWebPush (platform "web": token is the subscription endpoint).
	Format string `json:"format"`
	// Keys of a Web Push subscription (PushSubscription.toJSON().keys).
	Keys struct {
		P256dh string `json:"p256dh"`
		Auth   string `json:"auth"`
	} `json:"keys"`
}

func decodePushDevice(w http.ResponseWriter, r *http.Request) (pushDeviceRequest, bool) {
	var req pushDeviceRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192)).Decode(&req); err != nil {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return req, false
	}
	if req.Token == "" || len(req.Token) > maxPushTokenLen {
		http.Error(w, "token is required", http.StatusBadRequest)
		return req, false
	}
	return req, true
}

// RegisterDevice handles POST /api/push/devices {token, platform, format?, keys?}.
func (h *PushHandler) RegisterDevice(w http.ResponseWriter, r *http.Request) {
	userID := UserIDFromContext(r.Context())
	if userID == "" {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	req, ok := decodePushDevice(w, r)
	if !ok {
		return
	}
	if msg := validatePushDevice(req); msg != "" {
		http.Error(w, msg, http.StatusBadRequest)
		return
	}
	if err := h.devices.Upsert(req.Token, userID, req.Platform, SessionIDFromContext(r.Context()), req.Format,
		req.Keys.P256dh, req.Keys.Auth); err != nil {
		log.Printf("[Push] Failed to register device of %s: %v", userID, err)
		http.Error(w, "Internal server error", http.StatusInternalServerError)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// validatePushDevice returns why a registration is refused, or "".
func validatePushDevice(req pushDeviceRequest) string {
	if !push.ValidFormat(req.Format) {
		return "unknown format"
	}
	switch req.Platform {
	case "android":
		if req.Format == push.FormatWebPush {
			return "android devices can't use webpush"
		}
		if req.Keys.P256dh != "" || req.Keys.Auth != "" {
			return "keys are for web push only"
		}
	case "web":
		if req.Format != push.FormatWebPush {
			return "web devices must use webpush"
		}
		// The server POSTs to the endpoint: only known push services.
		if !webpush.AllowedEndpoint(req.Token) {
			return "endpoint is not a known push service"
		}
		if !webpush.ValidKeys(req.Keys.P256dh, req.Keys.Auth) {
			return "invalid subscription keys"
		}
	default:
		return "platform must be android or web"
	}
	return ""
}

// UnregisterDevice handles DELETE /api/push/devices {token} (logout).
func (h *PushHandler) UnregisterDevice(w http.ResponseWriter, r *http.Request) {
	userID := UserIDFromContext(r.Context())
	if userID == "" {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	req, ok := decodePushDevice(w, r)
	if !ok {
		return
	}
	if err := h.devices.DeleteForUser(userID, req.Token); err != nil {
		log.Printf("[Push] Failed to unregister device of %s: %v", userID, err)
		http.Error(w, "Internal server error", http.StatusInternalServerError)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// WebPushTester sends test pushes (push.Service).
type WebPushTester interface {
	TestWebPush(ctx context.Context, userID string) ([]push.WebPushTestResult, error)
}

// TestWebPush handles POST /api/push/test (development only): a test
// notification to each of the caller's browser subscriptions, answered with
// {results: [{endpoint, host, error?}]}. It skips the active-session rule
// that silently suppresses real message pushes.
func TestWebPush(tester WebPushTester) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		userID := UserIDFromContext(r.Context())
		if userID == "" {
			http.Error(w, "Unauthorized", http.StatusUnauthorized)
			return
		}
		results, err := tester.TestWebPush(r.Context(), userID)
		if errors.Is(err, push.ErrWebPushOff) {
			http.Error(w, "Web push is not configured", http.StatusServiceUnavailable)
			return
		}
		if err != nil {
			log.Printf("[Push] Test push for %s failed: %v", userID, err)
			http.Error(w, "Internal server error", http.StatusInternalServerError)
			return
		}
		writeJSON(w, map[string]any{"results": results})
	}
}
