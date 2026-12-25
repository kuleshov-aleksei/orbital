package botapi

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"math"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gorilla/mux"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/ratelimit"
	"github.com/kuleshov-aleksei/orbital/internal/service"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatactions"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatmedia"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatstore"
	"github.com/kuleshov-aleksei/orbital/internal/websocket"
)

// REST API v1: /api/bot/v1/..., authenticated with
// "Authorization: Bot <token>". Handlers are thin: every message action goes
// through the message actions module, which runs the users' permission checks
// with the bot's subject.

// Base is the path prefix of API v1.
const Base = "/api/bot/v1"

// Limits.
const (
	globalLimit     = 50
	globalWindow    = time.Second
	maxJSONBody     = 64 << 10
	multipartMemory = 8 << 20
)

// Messages are the message actions (chatactions.Actions; a nil one answers
// that text channels are disabled).
type Messages interface {
	Send(ctx context.Context, actor chatactions.Actor, in chatactions.Message) (chatactions.Sent, error)
	Get(ctx context.Context, actor chatactions.Actor, messageID string) (*chatstore.Message, error)
	Edit(ctx context.Context, actor chatactions.Actor, messageID string, e chatactions.Edit) (*chatstore.Message, error)
	Delete(ctx context.Context, actor chatactions.Actor, messageID string) error
	React(ctx context.Context, actor chatactions.Actor, messageID, emoji string, change chatactions.Reaction) (*chatstore.Message, error)
	ClosePoll(ctx context.Context, actor chatactions.Actor, messageID string) (*chatstore.Message, error)
	Upload(ctx context.Context, actor chatactions.Actor, in chatmedia.UploadInput) (*chatmedia.UploadResult, error)
	MaxUploadBytes() int64
}

// Chat answers interactions and reaches users' sockets (websocket.Hub).
type Chat interface {
	SendTextToUser(userID string, message models.WebSocketMessage)

	InteractionReplyAs(ctx context.Context, botID, id, token string, r websocket.InteractionReply) (websocket.InteractionAnswer, error)
	InteractionDeferAs(botID, id, token string, ephemeral bool) error
	FollowupAs(ctx context.Context, botID, token string, r websocket.InteractionReply, ephemeral *bool) (websocket.InteractionAnswer, error)
	EditFollowupAs(ctx context.Context, botID, token, id string, e chatactions.Edit) (websocket.InteractionAnswer, error)
	InteractionUpdateAs(ctx context.Context, botID, id, token string, e chatactions.Edit) (websocket.InteractionAnswer, error)
	InteractionDeferUpdateAs(botID, id, token string) error
	InteractionModalAs(botID, id, token string, m websocket.Modal) error
	DeleteFollowupAs(ctx context.Context, botID, token, id string) error
}

// DMs opens direct messages (service.DirectMessageService).
type DMs interface {
	Open(ps *service.PermissionService, sub service.Subject, targetID string,
		lookup func(userID string) *models.User) (roomID string, created bool, err error)
}

// RESTDeps are the REST API's collaborators.
type RESTDeps struct {
	Bots     Bots
	Messages Messages
	Chat     Chat
	Perms    *service.PermissionService
	// DMs may be nil (direct messages disabled).
	DMs DMs
	// Users returns a live user or nil.
	Users func(userID string) *models.User
	// Rooms, categories and members (manage.go). Each may be nil: its
	// endpoints then answer 503 or an empty list.
	RoomActions RoomActions
	RoomState   RoomState
	Categories  Categories
	Members     MemberList
	// Profile sets the bot's custom status (handlers.UsersHandler). May be
	// nil: PATCH /me then answers 503.
	Profile Profile
	// Voice joins voice rooms (websocket.Hub). May be nil: the voice
	// endpoints then answer 503.
	Voice Voice
}

// Profile changes an account's profile with the user rules.
type Profile interface {
	SetCustomStatus(userID, status, emoji string) (models.CustomStatusResponse, error)
}

// REST serves the bot REST API.
type REST struct {
	deps    RESTDeps
	limiter *ratelimit.Limiter
	idem    *idempotency
}

// NewREST creates the REST API.
func NewREST(deps RESTDeps) *REST {
	return &REST{deps: deps, limiter: ratelimit.New(), idem: newIdempotency()}
}

// Register adds the routes under Base to r. The gateway is registered
// separately (before this, so the catch-all 404 doesn't take it).
func (a *REST) Register(r *mux.Router) {
	s := r.PathPrefix(Base).Subrouter()
	h := func(fn func(w http.ResponseWriter, r *http.Request, bot *authed)) http.Handler {
		return a.authed(fn)
	}
	s.Handle("/me", h(a.me)).Methods(http.MethodGet)
	s.Handle("/me", h(a.editMe)).Methods(http.MethodPatch)
	s.Handle("/users/{id}", h(a.user)).Methods(http.MethodGet)
	s.Handle("/rooms/{id}/messages", h(a.createMessage)).Methods(http.MethodPost)
	s.Handle("/rooms/{id}/attachments", h(a.upload)).Methods(http.MethodPost)
	s.Handle("/messages/{id}", h(a.getMessage)).Methods(http.MethodGet)
	s.Handle("/messages/{id}", h(a.editMessage)).Methods(http.MethodPatch)
	s.Handle("/messages/{id}", h(a.deleteMessage)).Methods(http.MethodDelete)
	s.Handle("/messages/{id}/reactions/{emoji}", h(a.react(true))).Methods(http.MethodPut)
	s.Handle("/messages/{id}/reactions/{emoji}", h(a.react(false))).Methods(http.MethodDelete)
	s.Handle("/messages/{id}/poll/close", h(a.closePoll)).Methods(http.MethodPost)
	s.Handle("/dms", h(a.openDM)).Methods(http.MethodPost)
	s.Handle("/commands", h(a.listCommands)).Methods(http.MethodGet)
	s.Handle("/commands", h(a.putCommands)).Methods(http.MethodPut)
	s.Handle("/interactions/{id}/{token}/callback", h(a.callback)).Methods(http.MethodPost)
	s.Handle("/interactions/{token}/followups", h(a.followup)).Methods(http.MethodPost)
	s.Handle("/interactions/{token}/followups/{message_id}", h(a.editFollowup)).Methods(http.MethodPatch)
	s.Handle("/interactions/{token}/followups/{message_id}", h(a.deleteFollowup)).Methods(http.MethodDelete)
	a.registerManage(s, h)
	a.registerVoice(s, h)
	registerDocs(s)
	s.PathPrefix("/").Handler(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		writeError(w, http.StatusNotFound, "not_found", "unknown endpoint")
	}))
}

// ---- errors ----------------------------------------------------------------

// Error is the body of every error response.
type Error struct {
	Code         string            `json:"code"`
	Message      string            `json:"message"`
	Errors       map[string]string `json:"errors,omitempty"`
	RetryAfterMS int64             `json:"retry_after_ms,omitempty"`
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	if v != nil {
		if err := json.NewEncoder(w).Encode(v); err != nil {
			log.Printf("[BotAPI] Failed to write a response: %v", err)
		}
	}
}

func writeError(w http.ResponseWriter, status int, code, message string) {
	writeJSON(w, status, Error{Code: code, Message: message})
}

func writeRateLimited(w http.ResponseWriter, retry time.Duration) {
	w.Header().Set("Retry-After", strconv.Itoa(max(1, int(math.Ceil(retry.Seconds())))))
	writeJSON(w, http.StatusTooManyRequests, Error{Code: "rate_limited", Message: "too many requests",
		RetryAfterMS: max(1, retry.Milliseconds())})
}

// writeActionError maps hub, store and media errors to responses.
func writeActionError(w http.ResponseWriter, err error) {
	var rl *chatactions.RateLimitedError
	var compErr *chatstore.ComponentError
	switch {
	case errors.As(err, &rl):
		writeRateLimited(w, rl.RetryAfter)
	case errors.Is(err, chatactions.ErrUnavailable):
		writeError(w, http.StatusServiceUnavailable, "unavailable", "text channels or attachments are disabled")
	case errors.Is(err, chatstore.ErrNotFound), errors.Is(err, chatmedia.ErrNotFound):
		writeError(w, http.StatusNotFound, "not_found", "not found")
	case errors.Is(err, chatstore.ErrForbidden), errors.Is(err, chatmedia.ErrForbidden):
		writeError(w, http.StatusForbidden, "forbidden", strings.TrimPrefix(err.Error(), chatstore.ErrForbidden.Error()+": "))
	case errors.As(err, &compErr):
		writeJSON(w, http.StatusBadRequest, Error{Code: "invalid", Message: compErr.Error(),
			Errors: map[string]string{compErr.Path: compErr.Reason}})
	case errors.Is(err, chatstore.ErrInvalid):
		writeError(w, http.StatusBadRequest, "invalid", strings.TrimPrefix(err.Error(), chatstore.ErrInvalid.Error()+": "))
	case errors.Is(err, chatmedia.ErrInvalid), errors.Is(err, chatmedia.ErrBadImage):
		writeError(w, http.StatusBadRequest, "invalid", err.Error())
	case errors.Is(err, chatmedia.ErrUnsupported):
		writeError(w, http.StatusUnsupportedMediaType, "unsupported_type", "this file type is not supported")
	case errors.Is(err, chatmedia.ErrTooLarge):
		writeError(w, http.StatusRequestEntityTooLarge, "file_too_large", "the file is too large")
	case errors.Is(err, chatmedia.ErrFileExceedsQuota), errors.Is(err, chatmedia.ErrQuotaProtectedFull):
		writeError(w, http.StatusRequestEntityTooLarge, "quota_exceeded", "the bot's attachment quota is full")
	case errors.Is(err, chatmedia.ErrUnavailable):
		log.Printf("[BotAPI] %v", err)
		writeError(w, http.StatusServiceUnavailable, "unavailable", "file storage is unavailable")
	default:
		log.Printf("[BotAPI] Action failed: %v", err)
		writeError(w, http.StatusServiceUnavailable, "unavailable", "temporarily unavailable, retry later")
	}
}

// ---- auth, rate limits, idempotency ----------------------------------------

// authed is the bot behind a request.
type authed struct {
	bot  *models.Bot
	user *models.User
}

func (a *REST) authed(fn func(w http.ResponseWriter, r *http.Request, bot *authed)) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		token := bearerToken(r)
		if token == "" {
			writeError(w, http.StatusUnauthorized, "auth_failed", `missing "Authorization: Bot <token>" header`)
			return
		}
		bot, user, err := a.deps.Bots.Authenticate(token)
		if err != nil {
			if !errors.Is(err, service.ErrBotAuth) {
				log.Printf("[BotAPI] Authentication failed: %v", err)
			}
			writeError(w, http.StatusUnauthorized, "auth_failed", "invalid token")
			return
		}
		switch bot.Status {
		case models.BotStatusApproved:
		case models.BotStatusSuspended:
			writeError(w, http.StatusForbidden, "suspended", "the bot is suspended")
			return
		default:
			writeError(w, http.StatusForbidden, "not_approved", "the bot is not approved")
			return
		}
		ok, remaining, reset := a.limiter.Take("bot|"+bot.UserID, globalLimit, globalWindow)
		h := w.Header()
		h.Set("X-RateLimit-Limit", strconv.Itoa(globalLimit))
		h.Set("X-RateLimit-Remaining", strconv.Itoa(remaining))
		h.Set("X-RateLimit-Reset", strconv.FormatFloat(reset.Seconds(), 'f', 3, 64))
		if !ok {
			writeRateLimited(w, reset)
			return
		}
		b := &authed{bot: bot, user: user}
		if r.Method == http.MethodPost {
			if key := r.Header.Get("Idempotency-Key"); key != "" {
				a.idem.serve(w, r, bot.UserID, key, func(w http.ResponseWriter) { fn(w, r, b) })
				return
			}
		}
		fn(w, r, b)
	})
}

// decode reads a JSON body (unknown fields are ignored).
func decode(w http.ResponseWriter, r *http.Request, out any) bool {
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxJSONBody)).Decode(out); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_body", "the body must be a JSON object")
		return false
	}
	return true
}

// ---- self and users --------------------------------------------------------

func (a *REST) me(w http.ResponseWriter, _ *http.Request, b *authed) {
	var perms uint64
	if a.deps.Perms != nil {
		perms = uint64(a.deps.Perms.ServerPerms(service.SubjectFromUser(b.user)))
	}
	writeJSON(w, http.StatusOK, botUserOf(b.user, b.bot, perms))
}

func botUserOf(user *models.User, bot *models.Bot, perms uint64) BotUser {
	return BotUser{ID: user.ID, Name: user.Nickname, AvatarURL: user.AvatarURL, RoleID: bot.RoleID,
		Permissions: perms, CustomStatus: user.CustomStatus, CustomStatusEmoji: user.CustomStatusEmoji}
}

// EditMe is the body of PATCH /me: a missing field stays as it is; "" clears
// it. The custom status is at most 128 characters; the emoji is one unicode
// emoji or "custom:<id>" of a custom emoji of the server.
type EditMe struct {
	CustomStatus      *string `json:"custom_status"`
	CustomStatusEmoji *string `json:"custom_status_emoji"`
}

func (a *REST) editMe(w http.ResponseWriter, r *http.Request, b *authed) {
	var req EditMe
	if !decode(w, r, &req) {
		return
	}
	if a.deps.Profile == nil {
		writeError(w, http.StatusServiceUnavailable, "unavailable", "temporarily unavailable, retry later")
		return
	}
	status, emoji := b.user.CustomStatus, b.user.CustomStatusEmoji
	if req.CustomStatus != nil {
		status = *req.CustomStatus
	}
	if req.CustomStatusEmoji != nil {
		emoji = *req.CustomStatusEmoji
	}
	res, err := a.deps.Profile.SetCustomStatus(b.user.ID, status, emoji)
	if err != nil {
		writeRBACError(w, err)
		return
	}
	user := *b.user
	user.CustomStatus, user.CustomStatusEmoji = res.CustomStatus, res.CustomStatusEmoji
	var perms uint64
	if a.deps.Perms != nil {
		perms = uint64(a.deps.Perms.ServerPerms(service.SubjectFromUser(&user)))
	}
	writeJSON(w, http.StatusOK, botUserOf(&user, b.bot, perms))
}

func (a *REST) user(w http.ResponseWriter, r *http.Request, _ *authed) {
	id := mux.Vars(r)["id"]
	u := a.deps.Users(id)
	if u == nil {
		writeError(w, http.StatusNotFound, "not_found", "user not found")
		return
	}
	writeJSON(w, http.StatusOK, User{ID: u.ID, Name: u.Nickname, AvatarURL: u.AvatarURL, IsBot: u.IsBot})
}

// ---- messages --------------------------------------------------------------

// PollCreate is a new poll.
type PollCreate struct {
	Question    string   `json:"question"`
	Options     []string `json:"options"`
	Multiple    bool     `json:"multiple"`
	Anonymous   bool     `json:"anonymous"`
	AllowChange bool     `json:"allow_change"`
	ClosesAtTS  *int64   `json:"closes_at_ts"`
}

// CreateMessage is the body of POST /rooms/{id}/messages. ReplyPing
// defaults to true, as for users.
type CreateMessage struct {
	Content    string      `json:"content"`
	ReplyToID  string      `json:"reply_to_id"`
	ReplyPing  *bool       `json:"reply_ping"`
	UploadIDs  []string    `json:"upload_ids"`
	SpoilerIDs []string    `json:"spoiler_ids"`
	Poll       *PollCreate `json:"poll"`
	// Components: layout, buttons and media galleries. Content stays the
	// plain-text fallback and is required with them.
	Components []Component `json:"components"`
}

// EditMessage is the body of PATCH /messages/{id}: a missing field stays
// as it is; components [] removes them.
type EditMessage struct {
	Content    *string      `json:"content"`
	Components *[]Component `json:"components"`
}

func (e EditMessage) actorEdit() chatactions.Edit {
	return chatactions.Edit{Content: e.Content, Components: componentsEdit(e.Components)}
}

func (a *REST) message(w http.ResponseWriter, status int, msg *chatstore.Message, b *authed) {
	writeJSON(w, status, MessageFor(msg, b.user.ID, a.deps.Users))
}

func (a *REST) createMessage(w http.ResponseWriter, r *http.Request, b *authed) {
	var req CreateMessage
	if !decode(w, r, &req) {
		return
	}
	in := chatactions.Message{
		RoomID: mux.Vars(r)["id"], Content: req.Content, ReplyToID: req.ReplyToID,
		ReplyPing: req.ReplyPing == nil || *req.ReplyPing, UploadIDs: req.UploadIDs, SpoilerIDs: req.SpoilerIDs,
		Components: componentsIn(req.Components),
	}
	in.Poll = pollIn(req.Poll)
	sent, err := a.deps.Messages.Send(r.Context(), b.subject(), in)
	if err != nil {
		writeActionError(w, err)
		return
	}
	a.message(w, http.StatusCreated, sent.Message, b)
}

func (a *REST) getMessage(w http.ResponseWriter, r *http.Request, b *authed) {
	msg, err := a.deps.Messages.Get(r.Context(), b.subject(), mux.Vars(r)["id"])
	if err != nil {
		writeActionError(w, err)
		return
	}
	a.message(w, http.StatusOK, msg, b)
}

func (a *REST) editMessage(w http.ResponseWriter, r *http.Request, b *authed) {
	var req EditMessage
	if !decode(w, r, &req) {
		return
	}
	if req.Content == nil && req.Components == nil {
		writeError(w, http.StatusBadRequest, "invalid", "send content or components")
		return
	}
	msg, err := a.deps.Messages.Edit(r.Context(), b.subject(), mux.Vars(r)["id"], req.actorEdit())
	if err != nil {
		writeActionError(w, err)
		return
	}
	a.message(w, http.StatusOK, msg, b)
}

func (a *REST) deleteMessage(w http.ResponseWriter, r *http.Request, b *authed) {
	if err := a.deps.Messages.Delete(r.Context(), b.subject(), mux.Vars(r)["id"]); err != nil {
		writeActionError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// react handles PUT (on) and DELETE /messages/{id}/reactions/{emoji}. The
// emoji is URL-encoded: a unicode emoji or custom:<id>.
func (a *REST) react(on bool) func(w http.ResponseWriter, r *http.Request, b *authed) {
	change := chatactions.RemoveReaction
	if on {
		change = chatactions.AddReaction
	}
	return func(w http.ResponseWriter, r *http.Request, b *authed) {
		vars := mux.Vars(r)
		if _, err := a.deps.Messages.React(r.Context(), b.subject(), vars["id"], vars["emoji"], change); err != nil {
			writeActionError(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

func (a *REST) closePoll(w http.ResponseWriter, r *http.Request, b *authed) {
	msg, err := a.deps.Messages.ClosePoll(r.Context(), b.subject(), mux.Vars(r)["id"])
	if err != nil {
		writeActionError(w, err)
		return
	}
	a.message(w, http.StatusOK, msg, b)
}

// ---- attachments -----------------------------------------------------------

// Upload is the answer to POST /rooms/{id}/attachments: send UploadID in a
// message's upload_ids (in this channel) to attach the file.
type Upload struct {
	UploadID   string     `json:"upload_id"`
	Attachment Attachment `json:"attachment"`
}

func (a *REST) upload(w http.ResponseWriter, r *http.Request, b *authed) {
	limit := a.deps.Messages.MaxUploadBytes()
	if limit <= 0 {
		writeActionError(w, chatactions.ErrUnavailable)
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, limit+(1<<20))
	if err := r.ParseMultipartForm(multipartMemory); err != nil {
		var tooBig *http.MaxBytesError
		if errors.As(err, &tooBig) {
			writeActionError(w, chatmedia.ErrTooLarge)
			return
		}
		writeError(w, http.StatusBadRequest, "invalid_body", `send multipart/form-data with a "file" field`)
		return
	}
	defer func() { _ = r.MultipartForm.RemoveAll() }()
	file, header, err := r.FormFile("file")
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_body", `missing the "file" field`)
		return
	}
	defer func() { _ = file.Close() }()
	res, err := a.deps.Messages.Upload(r.Context(), b.subject(), chatmedia.UploadInput{
		RoomID: mux.Vars(r)["id"], Filename: header.Filename, File: file, Size: header.Size,
	})
	if err != nil {
		writeActionError(w, err)
		return
	}
	rec := res.Record
	writeJSON(w, http.StatusCreated, Upload{UploadID: rec.ID, Attachment: Attachment{
		ID: rec.ID, Kind: rec.Kind, Mime: rec.Mime, Size: rec.SizeBytes, Filename: rec.Filename,
		Width: rec.Width, Height: rec.Height, DurationMS: rec.DurationMS,
	}})
}

// ---- direct messages -------------------------------------------------------

// OpenDM is the body of POST /dms.
type OpenDM struct {
	UserID string `json:"user_id"`
}

// DM is the answer to POST /dms.
type DM struct {
	RoomID  string `json:"room_id"`
	Created bool   `json:"created"`
}

func (a *REST) openDM(w http.ResponseWriter, r *http.Request, b *authed) {
	if a.deps.DMs == nil || a.deps.Perms == nil {
		writeActionError(w, chatactions.ErrUnavailable)
		return
	}
	var req OpenDM
	if !decode(w, r, &req) {
		return
	}
	if req.UserID == "" {
		writeError(w, http.StatusBadRequest, "invalid", "user_id is required")
		return
	}
	roomID, created, err := a.deps.DMs.Open(a.deps.Perms, service.SubjectFromUser(b.user), req.UserID, a.deps.Users)
	switch {
	case errors.Is(err, service.ErrDMSelf):
		writeError(w, http.StatusBadRequest, "invalid", err.Error())
		return
	case errors.Is(err, service.ErrDMUserNotFound):
		writeError(w, http.StatusNotFound, "not_found", "user not found")
		return
	case errors.Is(err, service.ErrDMNoPermission):
		writeError(w, http.StatusForbidden, "forbidden", "missing permission send_direct_messages")
		return
	case errors.Is(err, service.ErrDMCantReceive), errors.Is(err, service.ErrDMBlocked):
		writeError(w, http.StatusForbidden, "forbidden", err.Error())
		return
	case err != nil:
		log.Printf("[BotAPI] Failed to open a direct message %s → %s: %v", b.user.ID, req.UserID, err)
		writeError(w, http.StatusServiceUnavailable, "unavailable", "failed to open the direct message")
		return
	}
	if created {
		for _, pair := range [][2]string{{b.user.ID, req.UserID}, {req.UserID, b.user.ID}} {
			a.deps.Chat.SendTextToUser(pair[0], models.WebSocketMessage{Type: "dm_created",
				Data: map[string]string{"room_id": roomID, "other_user_id": pair[1]}})
		}
	}
	writeJSON(w, http.StatusOK, DM{RoomID: roomID, Created: created})
}
