package handlers

import (
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"

	"github.com/gorilla/mux"

	"github.com/kuleshov-aleksei/orbital/internal/service"
)

// BotHandler serves the developer portal (/api/developers/...: a user's own
// bots) and the super admin's bot review (/api/admin/bots/...). The service
// checks ownership; guests are refused here and again in the service.
type BotHandler struct {
	bots *service.BotService
}

// NewBotHandler creates the handler.
func NewBotHandler(bots *service.BotService) *BotHandler {
	return &BotHandler{bots: bots}
}

// BotIDPattern matches bot (user) ids in routes: 16 bytes, padded base64url.
const BotIDPattern = "{id:[A-Za-z0-9_=-]{22,24}}"

func writeBotError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, service.ErrBotNotFound):
		http.Error(w, "Bot not found", http.StatusNotFound)
	case errors.Is(err, service.ErrBotForbidden):
		http.Error(w, err.Error(), http.StatusForbidden)
	case errors.Is(err, service.ErrBotInvalid):
		http.Error(w, err.Error(), http.StatusBadRequest)
	case errors.Is(err, service.ErrBotConflict):
		http.Error(w, err.Error(), http.StatusConflict)
	case errors.Is(err, service.ErrFileTooLarge):
		http.Error(w, err.Error(), http.StatusRequestEntityTooLarge)
	case errors.Is(err, service.ErrInvalidFileType), errors.Is(err, service.ErrInvalidImageData):
		http.Error(w, err.Error(), http.StatusBadRequest)
	default:
		log.Printf("[Bots] %v", err)
		http.Error(w, "Internal server error", http.StatusInternalServerError)
	}
}

// developer returns the caller's id, refusing guests (403).
func developer(w http.ResponseWriter, r *http.Request) (string, bool) {
	userID := UserIDFromContext(r.Context())
	if userID == "" {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return "", false
	}
	if IsGuestFromContext(r.Context()) {
		http.Error(w, "Guests cannot create or manage bots", http.StatusForbidden)
		return "", false
	}
	return userID, true
}

// readBody decodes a JSON body of at most 16 KB. An empty body is fine.
func readBody(w http.ResponseWriter, r *http.Request, v any) bool {
	if r.Body == nil || r.ContentLength == 0 {
		return true
	}
	r.Body = http.MaxBytesReader(w, r.Body, 16<<10)
	if err := json.NewDecoder(r.Body).Decode(v); err != nil && !errors.Is(err, io.EOF) {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return false
	}
	return true
}

type botRequest struct {
	Name        *string   `json:"name"`
	Description *string   `json:"description"`
	PrivacyURL  *string   `json:"privacy_url"`
	TosURL      *string   `json:"tos_url"`
	Permissions *uint64   `json:"permissions"`
	Intents     *[]string `json:"intents"`
}

func (req botRequest) input() service.BotInput {
	return service.BotInput{Name: req.Name, Description: req.Description, PrivacyURL: req.PrivacyURL,
		TosURL: req.TosURL, Permissions: req.Permissions, Intents: req.Intents}
}

type botWithToken struct {
	Bot   *service.BotView `json:"bot"`
	Token string           `json:"token"`
}

// ---- developer portal --------------------------------------------------------

// List handles GET /api/developers/bots: the caller's bots and the bots
// offered to them.
func (h *BotHandler) List(w http.ResponseWriter, r *http.Request) {
	userID, ok := developer(w, r)
	if !ok {
		return
	}
	bots, offered, err := h.bots.ListOwned(userID)
	if err != nil {
		writeBotError(w, err)
		return
	}
	writeJSON(w, map[string]any{"bots": bots, "transfers": offered})
}

// Create handles POST /api/developers/bots. The token is in the response
// once; it is never shown again.
func (h *BotHandler) Create(w http.ResponseWriter, r *http.Request) {
	userID, ok := developer(w, r)
	if !ok {
		return
	}
	var req botRequest
	if !readBody(w, r, &req) {
		return
	}
	v, token, err := h.bots.Create(userID, req.input())
	if err != nil {
		writeBotError(w, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusCreated)
	writeJSON(w, botWithToken{Bot: v, Token: token})
}

// Get handles GET /api/developers/bots/{id}.
func (h *BotHandler) Get(w http.ResponseWriter, r *http.Request) {
	userID, ok := developer(w, r)
	if !ok {
		return
	}
	v, err := h.bots.GetOwned(userID, mux.Vars(r)["id"])
	if err != nil {
		writeBotError(w, err)
		return
	}
	writeJSON(w, v)
}

// Profile handles GET /api/bots/{id}/profile: a listed bot's description
// and links, for its profile popover. Open to every signed-in member.
func (h *BotHandler) Profile(w http.ResponseWriter, r *http.Request) {
	p, err := h.bots.Profile(mux.Vars(r)["id"])
	if err != nil {
		writeBotError(w, err)
		return
	}
	writeJSON(w, p)
}

// RoomCommands handles GET /api/rooms/{id}/bot-commands: the bot slash
// commands the user may run in this channel (composer autocomplete).
func (h *BotHandler) RoomCommands(w http.ResponseWriter, r *http.Request) {
	userID := UserIDFromContext(r.Context())
	if userID == "" {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	cmds, err := h.bots.CommandsFor(userID, mux.Vars(r)["id"])
	if err != nil {
		writeBotError(w, err)
		return
	}
	writeJSON(w, cmds)
}

// Update handles PATCH /api/developers/bots/{id}.
func (h *BotHandler) Update(w http.ResponseWriter, r *http.Request) {
	userID, ok := developer(w, r)
	if !ok {
		return
	}
	var req botRequest
	if !readBody(w, r, &req) {
		return
	}
	v, err := h.bots.Update(userID, mux.Vars(r)["id"], req.input())
	if err != nil {
		writeBotError(w, err)
		return
	}
	writeJSON(w, v)
}

// Delete handles DELETE /api/developers/bots/{id}.
func (h *BotHandler) Delete(w http.ResponseWriter, r *http.Request) {
	userID, ok := developer(w, r)
	if !ok {
		return
	}
	if err := h.bots.Delete(userID, false, mux.Vars(r)["id"]); err != nil {
		writeBotError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// RegenerateToken handles POST /api/developers/bots/{id}/token.
func (h *BotHandler) RegenerateToken(w http.ResponseWriter, r *http.Request) {
	userID, ok := developer(w, r)
	if !ok {
		return
	}
	v, token, err := h.bots.RegenerateToken(userID, mux.Vars(r)["id"])
	if err != nil {
		writeBotError(w, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, botWithToken{Bot: v, Token: token})
}

// UploadAvatar handles POST /api/developers/bots/{id}/avatar (multipart,
// field "avatar"), with the same limits as user avatars.
func (h *BotHandler) UploadAvatar(w http.ResponseWriter, r *http.Request) {
	userID, ok := developer(w, r)
	if !ok {
		return
	}
	if r.ContentLength > service.MaxAvatarSize {
		http.Error(w, "File size exceeds 5MB limit", http.StatusRequestEntityTooLarge)
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, service.MaxAvatarSize)
	if err := r.ParseMultipartForm(service.MaxAvatarSize); err != nil {
		http.Error(w, "Failed to parse multipart form", http.StatusBadRequest)
		return
	}
	file, _, err := r.FormFile("avatar")
	if err != nil {
		http.Error(w, "No avatar file provided", http.StatusBadRequest)
		return
	}
	defer func() { _ = file.Close() }()
	data, err := io.ReadAll(file)
	if err != nil {
		http.Error(w, "Failed to read file", http.StatusBadRequest)
		return
	}
	v, err := h.bots.SetAvatar(userID, mux.Vars(r)["id"], data)
	if err != nil {
		writeBotError(w, err)
		return
	}
	writeJSON(w, v)
}

type transferRequest struct {
	UserID string `json:"user_id"`
}

// OfferTransfer handles POST /api/developers/bots/{id}/transfer {user_id}.
func (h *BotHandler) OfferTransfer(w http.ResponseWriter, r *http.Request) {
	userID, ok := developer(w, r)
	if !ok {
		return
	}
	var req transferRequest
	if !readBody(w, r, &req) {
		return
	}
	if req.UserID == "" {
		http.Error(w, "user_id is required", http.StatusBadRequest)
		return
	}
	v, err := h.bots.OfferTransfer(userID, mux.Vars(r)["id"], req.UserID)
	if err != nil {
		writeBotError(w, err)
		return
	}
	writeJSON(w, v)
}

// CancelTransfer handles DELETE /api/developers/bots/{id}/transfer.
func (h *BotHandler) CancelTransfer(w http.ResponseWriter, r *http.Request) {
	userID, ok := developer(w, r)
	if !ok {
		return
	}
	v, err := h.bots.CancelTransfer(userID, mux.Vars(r)["id"])
	if err != nil {
		writeBotError(w, err)
		return
	}
	writeJSON(w, v)
}

// AnswerTransfer returns the handler of POST
// /api/developers/transfers/{id}/accept and .../decline.
func (h *BotHandler) AnswerTransfer(accept bool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		userID, ok := developer(w, r)
		if !ok {
			return
		}
		v, err := h.bots.AnswerTransfer(userID, mux.Vars(r)["id"], accept)
		if err != nil {
			writeBotError(w, err)
			return
		}
		if v == nil {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		writeJSON(w, v)
	}
}

// ---- super admin (routes on the super-admin router) --------------------------

// AdminList handles GET /api/admin/bots.
func (h *BotHandler) AdminList(w http.ResponseWriter, r *http.Request) {
	list, err := h.bots.ListAll()
	if err != nil {
		writeBotError(w, err)
		return
	}
	writeJSON(w, map[string]any{"bots": list})
}

type botReviewRequest struct {
	Permissions *uint64   `json:"permissions"`
	Intents     *[]string `json:"intents"`
	Reason      string    `json:"reason"`
}

func (req botReviewRequest) review() service.BotReview {
	return service.BotReview{Permissions: req.Permissions, Intents: req.Intents, Reason: req.Reason}
}

// AdminAction returns the handler of POST /api/admin/bots/{id}/{action}:
// approve, reject, suspend, unsuspend, official, unofficial.
func (h *BotHandler) AdminAction(action string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		adminID := UserIDFromContext(r.Context())
		if adminID == "" || !IsSuperAdminFromContext(r.Context()) {
			http.Error(w, "Forbidden", http.StatusForbidden)
			return
		}
		var req botReviewRequest
		if !readBody(w, r, &req) {
			return
		}
		id := mux.Vars(r)["id"]
		var (
			v   *service.BotView
			err error
		)
		switch action {
		case "approve":
			v, err = h.bots.Approve(adminID, id, req.review())
		case "reject":
			v, err = h.bots.Reject(adminID, id, req.Reason)
		case "suspend":
			v, err = h.bots.SetSuspended(adminID, id, true, req.Reason)
		case "unsuspend":
			v, err = h.bots.SetSuspended(adminID, id, false, "")
		case "official":
			v, err = h.bots.SetOfficial(adminID, id, true)
		case "unofficial":
			v, err = h.bots.SetOfficial(adminID, id, false)
		default:
			http.NotFound(w, r)
			return
		}
		if err != nil {
			writeBotError(w, err)
			return
		}
		writeJSON(w, v)
	}
}

// AdminUpdate handles PATCH /api/admin/bots/{id} {permissions?, intents?}.
func (h *BotHandler) AdminUpdate(w http.ResponseWriter, r *http.Request) {
	adminID := UserIDFromContext(r.Context())
	if adminID == "" || !IsSuperAdminFromContext(r.Context()) {
		http.Error(w, "Forbidden", http.StatusForbidden)
		return
	}
	var req botReviewRequest
	if !readBody(w, r, &req) {
		return
	}
	v, err := h.bots.SetAccess(adminID, mux.Vars(r)["id"], req.review())
	if err != nil {
		writeBotError(w, err)
		return
	}
	writeJSON(w, v)
}

// AdminDelete handles DELETE /api/admin/bots/{id}.
func (h *BotHandler) AdminDelete(w http.ResponseWriter, r *http.Request) {
	adminID := UserIDFromContext(r.Context())
	if adminID == "" || !IsSuperAdminFromContext(r.Context()) {
		http.Error(w, "Forbidden", http.StatusForbidden)
		return
	}
	if err := h.bots.Delete(adminID, true, mux.Vars(r)["id"]); err != nil {
		writeBotError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
