package handlers

import (
	"encoding/json"
	"errors"
	"io"
	"log"
	"math"
	"mime"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gorilla/mux"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/permissions"
	"github.com/kuleshov-aleksei/orbital/internal/ratelimit"
	"github.com/kuleshov-aleksei/orbital/internal/service"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatactions"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatstore"
	"github.com/kuleshov-aleksei/orbital/internal/service/webhookformat"
)

// WebhookPathPrefix starts the public webhook URLs. They hold a secret:
// never log such a path.
const WebhookPathPrefix = "/api/webhooks/"

const (
	maxWebhookBody = 256 << 10
	// Requests with a wrong id or token, per IP address.
	webhookFailLimit  = 30
	webhookFailWindow = time.Minute
)

// WebhookHandler serves webhooks (docs/specs/WEBHOOKS.md): managing a
// channel's (users with ManageWebhooks there) and the public URLs outside
// services post to.
type WebhookHandler struct {
	webhooks *service.WebhookService
	actions  *chatactions.Actions
	rooms    *service.RoomService
	perms    *service.PermissionService
	fails    *ratelimit.Limiter
}

// NewWebhookHandler creates the handler.
func NewWebhookHandler(webhooks *service.WebhookService, actions *chatactions.Actions, rooms *service.RoomService, perms *service.PermissionService) *WebhookHandler {
	return &WebhookHandler{webhooks: webhooks, actions: actions, rooms: rooms, perms: perms, fails: ratelimit.New()}
}

// ---- managing ---------------------------------------------------------------

type webhookRequest struct {
	Name          *string `json:"name"`
	AllowMentions *bool   `json:"allow_mentions"`
}

// webhookWithToken is the answer that shows the token, once.
type webhookWithToken struct {
	*models.Webhook
	Token string `json:"token"`
}

func writeWebhookError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, service.ErrWebhookNotFound):
		http.Error(w, "Webhook not found", http.StatusNotFound)
	case errors.Is(err, service.ErrWebhookInvalid):
		http.Error(w, strings.TrimPrefix(err.Error(), service.ErrWebhookInvalid.Error()+": "), http.StatusBadRequest)
	case errors.Is(err, service.ErrWebhookLimit):
		http.Error(w, err.Error(), http.StatusConflict)
	case errors.Is(err, service.ErrFileTooLarge):
		http.Error(w, err.Error(), http.StatusRequestEntityTooLarge)
	case errors.Is(err, service.ErrInvalidFileType), errors.Is(err, service.ErrInvalidImageData):
		http.Error(w, err.Error(), http.StatusBadRequest)
	default:
		log.Printf("[Webhooks] %v", err)
		http.Error(w, "Internal server error", http.StatusInternalServerError)
	}
}

// manage checks ManageWebhooks in the {id} text channel.
func (h *WebhookHandler) manage(w http.ResponseWriter, r *http.Request) (roomID, userID string, ok bool) {
	roomID = mux.Vars(r)["id"]
	sub, ok := requireRoomPerm(w, r, h.perms, roomID, permissions.ManageWebhooks)
	if !ok {
		return "", "", false
	}
	if room, found := h.rooms.GetRoom(roomID); !found || room.Type != models.RoomTypeText {
		http.Error(w, "Only text channels have webhooks", http.StatusBadRequest)
		return "", "", false
	}
	w.Header().Set("Content-Type", "application/json")
	return roomID, sub.UserID, true
}

// List handles GET /api/rooms/{id}/webhooks.
func (h *WebhookHandler) List(w http.ResponseWriter, r *http.Request) {
	roomID, _, ok := h.manage(w, r)
	if !ok {
		return
	}
	list, err := h.webhooks.List(roomID)
	if err != nil {
		writeWebhookError(w, err)
		return
	}
	writeJSON(w, list)
}

// Create handles POST /api/rooms/{id}/webhooks {name, allow_mentions?}.
func (h *WebhookHandler) Create(w http.ResponseWriter, r *http.Request) {
	roomID, userID, ok := h.manage(w, r)
	if !ok {
		return
	}
	var req webhookRequest
	if !readBody(w, r, &req) {
		return
	}
	name := ""
	if req.Name != nil {
		name = *req.Name
	}
	hook, token, err := h.webhooks.Create(roomID, userID, name, req.AllowMentions != nil && *req.AllowMentions)
	if err != nil {
		writeWebhookError(w, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusCreated)
	writeJSON(w, webhookWithToken{hook, token})
}

// Update handles PATCH /api/rooms/{id}/webhooks/{webhook_id}.
func (h *WebhookHandler) Update(w http.ResponseWriter, r *http.Request) {
	roomID, _, ok := h.manage(w, r)
	if !ok {
		return
	}
	var req webhookRequest
	if !readBody(w, r, &req) {
		return
	}
	hook, err := h.webhooks.Update(roomID, mux.Vars(r)["webhook_id"], req.Name, req.AllowMentions)
	if err != nil {
		writeWebhookError(w, err)
		return
	}
	writeJSON(w, hook)
}

// ResetToken handles POST /api/rooms/{id}/webhooks/{webhook_id}/token.
func (h *WebhookHandler) ResetToken(w http.ResponseWriter, r *http.Request) {
	roomID, _, ok := h.manage(w, r)
	if !ok {
		return
	}
	hook, token, err := h.webhooks.ResetToken(roomID, mux.Vars(r)["webhook_id"])
	if err != nil {
		writeWebhookError(w, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, webhookWithToken{hook, token})
}

// SetAvatar handles PUT /api/rooms/{id}/webhooks/{webhook_id}/avatar: a
// multipart form with an "avatar" file, or an empty body to remove it.
func (h *WebhookHandler) SetAvatar(w http.ResponseWriter, r *http.Request) {
	roomID, _, ok := h.manage(w, r)
	if !ok {
		return
	}
	var data []byte
	if r.ContentLength != 0 {
		r.Body = http.MaxBytesReader(w, r.Body, service.MaxAvatarSize)
		file, _, err := r.FormFile("avatar")
		if err != nil {
			http.Error(w, "No avatar file provided, or it is larger than 5MB", http.StatusBadRequest)
			return
		}
		defer func() { _ = file.Close() }()
		if data, err = io.ReadAll(file); err != nil || len(data) == 0 {
			http.Error(w, "Failed to read file", http.StatusBadRequest)
			return
		}
	}
	hook, err := h.webhooks.SetAvatar(roomID, mux.Vars(r)["webhook_id"], data)
	if err != nil {
		writeWebhookError(w, err)
		return
	}
	writeJSON(w, hook)
}

// Delete handles DELETE /api/rooms/{id}/webhooks/{webhook_id}.
func (h *WebhookHandler) Delete(w http.ResponseWriter, r *http.Request) {
	roomID, _, ok := h.manage(w, r)
	if !ok {
		return
	}
	if err := h.webhooks.Delete(roomID, mux.Vars(r)["webhook_id"]); err != nil {
		writeWebhookError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// ---- the public URLs ----------------------------------------------------------

// hookError is the error body senders get, shaped like Discord's.
type hookError struct {
	Message string            `json:"message"`
	Errors  map[string]string `json:"errors,omitempty"`
	// RetryAfter is in seconds (429 only).
	RetryAfter float64 `json:"retry_after,omitempty"`
}

func writeHookError(w http.ResponseWriter, status int, body hookError) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	if body.RetryAfter > 0 {
		w.Header().Set("Retry-After", strconv.Itoa(int(math.Ceil(body.RetryAfter))))
	}
	w.WriteHeader(status)
	writeJSON(w, body)
}

func writeHookFailure(w http.ResponseWriter, err error) {
	var limited *chatactions.RateLimitedError
	var component *chatstore.ComponentError
	switch {
	case errors.As(err, &limited):
		writeHookError(w, http.StatusTooManyRequests, hookError{Message: "You are being rate limited.", RetryAfter: max(limited.RetryAfter.Seconds(), 0.1)})
	case errors.As(err, &component):
		writeHookError(w, http.StatusBadRequest, hookError{Message: "Invalid components", Errors: map[string]string{component.Path: component.Reason}})
	case errors.Is(err, chatstore.ErrInvalid):
		writeHookError(w, http.StatusBadRequest, hookError{Message: err.Error()})
	case errors.Is(err, chatstore.ErrNotFound):
		writeHookError(w, http.StatusNotFound, hookError{Message: "Not found"})
	case errors.Is(err, chatactions.ErrUnavailable), errors.Is(err, chatstore.ErrUnavailable):
		writeHookError(w, http.StatusServiceUnavailable, hookError{Message: "Text channels are not available right now"})
	default:
		log.Printf("[Webhooks] Request failed: %v", err)
		writeHookError(w, http.StatusInternalServerError, hookError{Message: "Internal server error"})
	}
}

// authenticate resolves the URL's id and token.
func (h *WebhookHandler) authenticate(w http.ResponseWriter, r *http.Request) (chatactions.Webhook, bool) {
	vars := mux.Vars(r)
	hook, err := h.webhooks.Authenticate(vars["webhook_id"], vars["token"])
	if errors.Is(err, service.ErrWebhookNotFound) {
		if ok, retry := h.fails.Allow(ratelimit.ClientIP(r), webhookFailLimit, webhookFailWindow); !ok {
			writeHookFailure(w, &chatactions.RateLimitedError{RetryAfter: retry})
			return chatactions.Webhook{}, false
		}
		writeHookError(w, http.StatusNotFound, hookError{Message: "Unknown Webhook"})
		return chatactions.Webhook{}, false
	}
	if err != nil {
		writeHookFailure(w, err)
		return chatactions.Webhook{}, false
	}
	return chatactions.Webhook{
		ID: hook.ID, RoomID: hook.RoomID, Name: hook.Name, AvatarURL: hook.AvatarURL, AllowMentions: hook.AllowMentions,
	}, true
}

// readHook reads the body: JSON, or a form with it in payload_json.
func readHook(w http.ResponseWriter, r *http.Request) (webhookformat.Message, bool) {
	r.Body = http.MaxBytesReader(w, r.Body, maxWebhookBody)
	fail := func(err error, message string) (webhookformat.Message, bool) {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			writeHookError(w, http.StatusRequestEntityTooLarge, hookError{Message: "The body is larger than 256 KB; files are not supported"})
		} else {
			writeHookError(w, http.StatusBadRequest, hookError{Message: message})
		}
		return webhookformat.Message{}, false
	}
	var body []byte
	switch mediaType, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type")); mediaType {
	case "multipart/form-data", "application/x-www-form-urlencoded":
		if err := r.ParseMultipartForm(maxWebhookBody); err != nil && !errors.Is(err, http.ErrNotMultipart) {
			return fail(err, "The form could not be read")
		}
		if r.MultipartForm != nil {
			defer func() { _ = r.MultipartForm.RemoveAll() }()
			if len(r.MultipartForm.File) > 0 {
				return fail(nil, "Files are not supported")
			}
		}
		body = []byte(r.PostFormValue("payload_json"))
		if len(body) == 0 { // plain form fields, as in curl -d content=hi
			body, _ = json.Marshal(map[string]string{
				"content": r.PostFormValue("content"), "username": r.PostFormValue("username"), "avatar_url": r.PostFormValue("avatar_url"),
			})
		}
	default:
		var err error
		if body, err = io.ReadAll(r.Body); err != nil {
			return fail(err, "The body could not be read")
		}
	}
	msg, err := webhookformat.Parse(body)
	if err != nil {
		return fail(err, err.Error())
	}
	return msg, true
}

// hookMessage is a posted message as senders get it, with Discord's names.
type hookMessage struct {
	ID              string                `json:"id"`
	ChannelID       string                `json:"channel_id"`
	WebhookID       string                `json:"webhook_id"`
	Content         string                `json:"content"`
	Timestamp       string                `json:"timestamp"`
	EditedTimestamp *string               `json:"edited_timestamp"`
	Author          hookAuthor            `json:"author"`
	Components      []chatstore.Component `json:"components"`
}

type hookAuthor struct {
	ID       string `json:"id"`
	Username string `json:"username"`
	Bot      bool   `json:"bot"`
}

func writeHookMessage(w http.ResponseWriter, m *chatstore.Message) {
	stamp := func(ms int64) string { return time.UnixMilli(ms).UTC().Format(time.RFC3339Nano) }
	out := hookMessage{
		ID: m.ID, ChannelID: m.RoomID, WebhookID: m.Webhook.ID, Content: m.Content, Timestamp: stamp(m.CreatedAtTS),
		Author: hookAuthor{ID: m.Webhook.ID, Username: m.Webhook.Name, Bot: true}, Components: m.Components,
	}
	if m.EditedAtTS != nil {
		s := stamp(*m.EditedAtTS)
		out.EditedTimestamp = &s
	}
	if out.Components == nil {
		out.Components = []chatstore.Component{}
	}
	w.Header().Set("Content-Type", "application/json")
	writeJSON(w, out)
}

// Send handles POST /api/webhooks/{webhook_id}/{token}[?wait=true].
func (h *WebhookHandler) Send(w http.ResponseWriter, r *http.Request) {
	hook, ok := h.authenticate(w, r)
	if !ok {
		return
	}
	in, ok := readHook(w, r)
	if !ok {
		return
	}
	out := chatactions.WebhookMessage{Name: in.Username, AvatarURL: in.AvatarURL}
	if in.Content != nil {
		out.Content = *in.Content
	}
	if in.Components != nil {
		out.Components = *in.Components
	}
	msg, err := h.actions.SendWebhook(r.Context(), hook, out)
	if err != nil {
		writeHookFailure(w, err)
		return
	}
	h.webhooks.Used(hook.ID)
	if wait, _ := strconv.ParseBool(r.URL.Query().Get("wait")); wait {
		writeHookMessage(w, msg)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// EditMessage handles PATCH /api/webhooks/{webhook_id}/{token}/messages/{message_id}.
func (h *WebhookHandler) EditMessage(w http.ResponseWriter, r *http.Request) {
	hook, ok := h.authenticate(w, r)
	if !ok {
		return
	}
	in, ok := readHook(w, r)
	if !ok {
		return
	}
	msg, err := h.actions.EditWebhook(r.Context(), hook, mux.Vars(r)["message_id"], chatstore.WebhookEdit{Content: in.Content, Components: in.Components})
	if err != nil {
		writeHookFailure(w, err)
		return
	}
	writeHookMessage(w, msg)
}

// DeleteMessage handles DELETE /api/webhooks/{webhook_id}/{token}/messages/{message_id}.
func (h *WebhookHandler) DeleteMessage(w http.ResponseWriter, r *http.Request) {
	hook, ok := h.authenticate(w, r)
	if !ok {
		return
	}
	if err := h.actions.DeleteWebhookMessage(r.Context(), hook, mux.Vars(r)["message_id"]); err != nil {
		writeHookFailure(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// Routes registers every webhook route.
func (h *WebhookHandler) Routes(r *mux.Router, auth func(http.Handler) http.Handler) {
	manage := func(path string, fn http.HandlerFunc, method string) {
		r.Handle("/api/rooms/{id}/webhooks"+path, auth(fn)).Methods(method)
	}
	manage("", h.List, http.MethodGet)
	manage("", h.Create, http.MethodPost)
	manage("/{webhook_id}", h.Update, http.MethodPatch)
	manage("/{webhook_id}", h.Delete, http.MethodDelete)
	manage("/{webhook_id}/token", h.ResetToken, http.MethodPost)
	manage("/{webhook_id}/avatar", h.SetAvatar, http.MethodPut)

	const public = WebhookPathPrefix + "{webhook_id}/{token}"
	r.HandleFunc(public, h.Send).Methods(http.MethodPost)
	r.HandleFunc(public+"/messages/{message_id}", h.EditMessage).Methods(http.MethodPatch)
	r.HandleFunc(public+"/messages/{message_id}", h.DeleteMessage).Methods(http.MethodDelete)
}

// LoggablePath is the path to write to logs: a webhook URL without its secret.
func LoggablePath(r *http.Request) string {
	rest, ok := strings.CutPrefix(r.URL.Path, WebhookPathPrefix)
	if !ok {
		return r.URL.Path
	}
	id, _, _ := strings.Cut(rest, "/")
	return WebhookPathPrefix + id + "/***"
}
