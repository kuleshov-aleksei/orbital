// Package chatactions owns every message action: what a person or a bot (the
// actor) does that creates, changes or removes a message in a text channel or
// direct message.
//
// Each action checks that the actor can see the channel (a hidden one is
// "not found"), their permission and the rate limit, stores the change and
// runs everything that follows it: showing it to the viewers, pings, pushes,
// bot events, link previews, reminders and poll deadlines. Callers (the
// WebSocket handlers, the Bot API, the upload endpoint) decode input and
// translate errors, nothing else. Nothing may change a stored message around
// this package.
package chatactions

import (
	"context"
	"errors"
	"log"
	"sync"
	"time"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/permissions"
	"github.com/kuleshov-aleksei/orbital/internal/ratelimit"
	"github.com/kuleshov-aleksei/orbital/internal/service"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatmedia"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatstore"
	"github.com/kuleshov-aleksei/orbital/internal/service/linkpreview"
)

// Actor is the person or bot performing an action.
type Actor = service.Subject

// SendLimit messages per SendWindow, per actor and channel.
const (
	SendLimit  = 5
	SendWindow = 5 * time.Second
)

// Delivery shows the results of actions to people. The Hub is the real one.
type Delivery interface {
	// NewMessage shows a message to everyone who can see its channel, and
	// pings and pushes it.
	NewMessage(NewMessage)
	// MessageUpdated shows a message's new state to the channel's viewers.
	MessageUpdated(msg *chatstore.Message)
	// MessageDeleted removes a message for the channel's viewers.
	MessageDeleted(roomID, messageID string, newestSeq int64)
	// SaveFailed tells an author their change could not be stored.
	SaveFailed(userID, messageID string)

	// LiveEditActive reports whether a live co-editing session of the post
	// is open.
	LiveEditActive(messageID string) bool
	// CloseLiveEdit ends the post's session for everyone.
	CloseLiveEdit(messageID, reason string)
	// RecheckLiveEdit removes editors who may no longer edit the post.
	RecheckLiveEdit(messageID string)
}

// NewMessage is a new message to show.
type NewMessage struct {
	Message *chatstore.Message
	// Replied holds the message it replies to, by id; nil without one.
	Replied map[string]chatstore.PublicMessage
	// Nonce is the sender's id for the send; may be empty.
	Nonce string
	// Mentioned are the people to ping (never bots).
	Mentioned []string
}

// BotEvents receives the message events bots may get (the bot gateway).
type BotEvents interface {
	// MessagePing delivers a new message to a bot it pings.
	MessagePing(botID, reason string, msg *chatstore.Message)
	// MessageUpdated: a message's text was edited.
	MessageUpdated(msg *chatstore.Message)
	// MessageDeleted: a message was deleted. Only its id, channel and sender
	// are sure to be set.
	MessageDeleted(msg *chatstore.Message)
}

// Deps are the module's collaborators. Store, Rooms, Perms and Delivery are
// required.
type Deps struct {
	Store    *chatstore.Service
	Rooms    *service.RoomService
	Perms    *service.PermissionService
	Delivery Delivery

	// Media stores attachments; nil when they are disabled.
	Media *chatmedia.Service
	// Previews makes link previews; nil disables them.
	Previews *linkpreview.Service
	// Notify, Reminders and PollDeadlines default to in-memory stores.
	Notify        chatstore.NotifyStore
	Reminders     chatstore.ReminderStore
	PollDeadlines chatstore.PollDeadlineStore
	// UserExists filters mentions of unknown users; nil accepts every id.
	UserExists func(userID string) bool
	// DMOther returns the other member of a direct message ("" if roomID is
	// not a DM or userID not in it); nil disables DM pings.
	DMOther func(roomID, userID string) string
}

// Actions performs message actions. A nil *Actions is valid and means text
// channels are disabled: every action returns ErrUnavailable.
type Actions struct {
	deps    Deps
	limiter *ratelimit.Limiter
	nonces  *sentNonces

	botsMu sync.RWMutex
	bots   BotEvents
}

// New creates the module and connects it to the store's and the media
// service's callbacks. It panics without a required dependency: a missing
// permission service must never mean "everything is allowed".
func New(d Deps) *Actions {
	if d.Store == nil || d.Rooms == nil || d.Perms == nil || d.Delivery == nil {
		panic("chatactions: Store, Rooms, Perms and Delivery are required")
	}
	if d.Notify == nil {
		d.Notify = chatstore.NewMemoryNotify()
	}
	if d.Reminders == nil {
		d.Reminders = chatstore.NewMemoryReminders()
	}
	if d.PollDeadlines == nil {
		d.PollDeadlines = chatstore.NewMemoryPollDeadlines()
	}
	a := &Actions{deps: d, limiter: ratelimit.New(), nonces: newSentNonces()}
	d.Store.SetRevertHandler(a.saveFailed)
	d.Store.SetMentionResolver(a.resolveMentions)
	if d.Media != nil {
		d.Media.SetMessageHook(a.attachmentChanged)
	}
	return a
}

// SetBots connects the bot gateway.
func (a *Actions) SetBots(ev BotEvents) {
	if a == nil {
		return
	}
	a.botsMu.Lock()
	a.bots = ev
	a.botsMu.Unlock()
}

// tellBots runs fn with the bot gateway, if there is one.
func (a *Actions) tellBots(fn func(ev BotEvents)) {
	a.botsMu.RLock()
	ev := a.bots
	a.botsMu.RUnlock()
	if ev != nil {
		fn(ev)
	}
}

// ---- errors ----------------------------------------------------------------

// Actions return chatstore.ErrNotFound, ErrForbidden and ErrInvalid,
// chatmedia's upload errors, and the errors below.
var (
	// ErrUnavailable: text channels (or attachments) are disabled.
	ErrUnavailable = errors.New("text channels are disabled")
	// ErrFailed: something could not be saved or loaded.
	ErrFailed = errors.New("failed")
)

// Error is a refusal with a text for the actor. errors.Is matches its Kind.
type Error struct {
	Kind error
	Text string
}

func (e *Error) Error() string { return e.Text }
func (e *Error) Unwrap() error { return e.Kind }

func invalid(text string) error { return &Error{chatstore.ErrInvalid, text} }

// PermissionError is chatstore.ErrForbidden naming what is missing in which
// channel. Permission is empty when no permission would help (not the owner).
type PermissionError struct {
	Permission string
	RoomID     string
}

func (e *PermissionError) Error() string {
	if e.Permission == "" {
		return chatstore.ErrForbidden.Error()
	}
	return "missing permission " + e.Permission
}
func (e *PermissionError) Unwrap() error { return chatstore.ErrForbidden }

// RateLimitedError: the actor is going too fast; retry after RetryAfter.
type RateLimitedError struct{ RetryAfter time.Duration }

func (e *RateLimitedError) Error() string { return "rate limited" }

// Permission names in PermissionError.
const (
	NeedSendMessages   = "send_messages"
	NeedAttachFiles    = "attach_files"
	NeedAddReactions   = "add_reactions"
	NeedManageMessages = "manage_messages"
)

// ---- checks ----------------------------------------------------------------

// CanView: the room exists, is a text channel or DM, and the actor sees it.
func (a *Actions) CanView(actor Actor, roomID string) bool {
	return a != nil && a.chatRoom(roomID) != nil && a.deps.Perms.CanInRoom(actor, roomID, permissions.ViewRoom)
}

func (a *Actions) chatRoom(roomID string) *models.Room {
	if roomID == "" {
		return nil
	}
	room, ok := a.deps.Rooms.GetRoom(roomID)
	if !ok || !room.HasChat() {
		return nil
	}
	return room
}

func (a *Actions) need(actor Actor, roomID string, perm permissions.Permission, name string) error {
	if !a.deps.Perms.CanInRoom(actor, roomID, perm) {
		return &PermissionError{Permission: name, RoomID: roomID}
	}
	return nil
}

func (a *Actions) needSend(actor Actor, roomID string) error {
	return a.need(actor, roomID, permissions.SendMessages, NeedSendMessages)
}

func (a *Actions) allow(key string, limit int, window time.Duration) error {
	if ok, retry := a.limiter.Allow(key, limit, window); !ok {
		return &RateLimitedError{RetryAfter: retry}
	}
	return nil
}

func (a *Actions) allowSend(userID, roomID string) error {
	return a.allow(userID+"|"+roomID, SendLimit, SendWindow)
}

// manages tells the store who may act on other people's messages.
func (a *Actions) manages(actor Actor) func(roomID string) bool {
	return func(roomID string) bool { return a.deps.Perms.CanInRoom(actor, roomID, permissions.ManageMessages) }
}

// Get returns a message the actor can see.
func (a *Actions) Get(ctx context.Context, actor Actor, messageID string) (*chatstore.Message, error) {
	if a == nil {
		return nil, ErrUnavailable
	}
	msg, err := a.deps.Store.Get(ctx, messageID)
	if err != nil {
		return nil, err
	}
	if !a.CanView(actor, msg.RoomID) {
		return nil, chatstore.ErrNotFound
	}
	return msg, nil
}

// ClaimInteraction counts a bot command, click or form like a message: it
// shares the send limit and the nonces. False without an error is a resend
// of one already running or answered.
func (a *Actions) ClaimInteraction(actor Actor, roomID, nonce string) (bool, error) {
	if a == nil {
		return false, ErrUnavailable
	}
	if _, state := a.nonces.claim(actor.UserID, nonce); state != nonceNew {
		return false, nil
	}
	if err := a.allowSend(actor.UserID, roomID); err != nil {
		a.nonces.release(actor.UserID, nonce)
		return false, err
	}
	return true, nil
}

// ---- uploads ---------------------------------------------------------------

// MaxUploadBytes is the largest attachment accepted (0: attachments off).
func (a *Actions) MaxUploadBytes() int64 {
	if a == nil || a.deps.Media == nil {
		return 0
	}
	return a.deps.Media.MaxUploadBytes()
}

// CheckUpload reports why the actor may not upload to the channel, so a
// caller can refuse before reading the file. Upload checks it again.
func (a *Actions) CheckUpload(actor Actor, roomID string) error {
	if a == nil || a.deps.Media == nil {
		return ErrUnavailable
	}
	if !a.CanView(actor, roomID) {
		return chatstore.ErrNotFound
	}
	if err := a.needSend(actor, roomID); err != nil {
		return err
	}
	return a.need(actor, roomID, permissions.AttachFiles, NeedAttachFiles)
}

// Upload stores a file the actor can then attach to a message in the
// channel. The actor's quota applies.
func (a *Actions) Upload(ctx context.Context, actor Actor, in chatmedia.UploadInput) (*chatmedia.UploadResult, error) {
	if err := a.CheckUpload(actor, in.RoomID); err != nil {
		return nil, err
	}
	in.UploaderID = actor.UserID
	return a.deps.Media.Upload(ctx, in)
}

// attachmentChanged updates the message holding a processed or removed file.
func (a *Actions) attachmentChanged(ctx context.Context, rec *chatmedia.Record, apply func(att *chatstore.Attachment) bool) {
	msg, err := a.deps.Store.SetAttachmentState(ctx, rec.MessageID, rec.ID, apply)
	if err != nil {
		if !errors.Is(err, chatstore.ErrNotFound) {
			log.Printf("[TextChat] Failed to update attachment %s in message %s: %v", rec.ID, rec.MessageID, err)
		}
		return
	}
	a.deps.Delivery.MessageUpdated(msg)
}
