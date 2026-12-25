package websocket

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"time"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/permissions"
	"github.com/kuleshov-aleksei/orbital/internal/ratelimit"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatactions"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatmedia"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatstore"
	"github.com/kuleshov-aleksei/orbital/internal/service/immichml"
	"github.com/kuleshov-aleksei/orbital/internal/service/push"
)

// Text channel timings.
const (
	// One typing event per user and channel every 3 s.
	textTypingWindow = 3 * time.Second
	// How often expired mutes are pushed to their owners.
	muteExpiryInterval = 10 * time.Second
)

// TextChat bundles the text channel store, read state and notification
// settings for the hub.
type TextChat struct {
	// Actions sends, edits and deletes messages (built with ChatDelivery).
	Actions   *chatactions.Actions
	Store     *chatstore.Service
	ReadState chatstore.ReadStateStore
	Notify    chatstore.NotifyStore
	// UserExists checks the user options of bot commands; nil accepts every id.
	UserExists func(userID string) bool
	// Media stores attachments; nil when S3 is not configured.
	Media *chatmedia.Service
	// ML reads image contents (OCR, embeddings); nil when disabled.
	ML *immichml.Client
	// SemanticThreshold is the minimum score of images found by meaning.
	SemanticThreshold float64
	// Push notifies users with no active session about new messages
	// (textchat_push.go); nil or disabled sends nothing.
	Push *push.Service
	// UserName resolves a user id to a display name for push text.
	UserName func(userID string) string
	// UserAvatar resolves a user id to their avatar URL ("" for none), shown
	// next to their lines in conversation pushes; nil sends none.
	UserAvatar func(userID string) string
	// Aliases returns the private names a user gave others (target id →
	// name), so their pushes read like their app; nil disables them.
	Aliases func(ownerID string) map[string]string
	// GIFProvider is the configured third-party GIF search provider ("klipy"
	// or "giphy"; empty when GIF search is off). The search itself runs in
	// the client, see docs/specs/CHAT_SYSTEM.md §7.17.
	GIFProvider string
}

// SetTextChat enables text channel messaging over WebSocket.
func (h *Hub) SetTextChat(tc *TextChat) {
	h.mu.Lock()
	h.textChat = tc
	if h.textLimiter == nil {
		h.textLimiter = ratelimit.New()
	}
	if h.textPushes == nil {
		h.textPushes = newPushThrottle(pushCooldown)
	}
	h.mu.Unlock()
	if tc != nil && tc.Notify == nil {
		tc.Notify = chatstore.NewMemoryNotify()
	}
	if tc != nil && tc.Media != nil && tc.Store != nil && tc.ML != nil {
		ml, store := tc.ML, tc.Store
		// Search-only fields: no broadcast, clients never see them.
		tc.Media.SetExtractor(immichml.NewExtractor(ml), func(ctx context.Context, messageID, text string, vectors [][]float32) error {
			err := store.SetAttachmentContent(ctx, messageID, text, vectors, ml.CLIPEnabled())
			if errors.Is(err, chatstore.ErrNotFound) {
				return nil // message deleted meanwhile
			}
			return err
		})
		if ml.CLIPEnabled() {
			store.SetQueryEmbedder(ml.EmbedText, tc.SemanticThreshold)
		}
	}
}

func (h *Hub) textChatService() *TextChat {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return h.textChat
}

// isGlobalClient: text channel events go to the global socket only, so a
// user in a call (room socket + global socket) gets each event once.
func isGlobalClient(c *Client) bool {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.roomID == ""
}

// broadcastText sends a text channel event to every global socket that can
// see the channel (VIEW_ROOM is re-checked per event, so permission changes
// apply immediately).
func (h *Hub) broadcastText(roomID string, message models.WebSocketMessage) {
	data := marshalMessage(message)
	ps := h.permissionService()
	h.mu.RLock()
	targets := make([]*Client, 0, len(h.clients))
	for client := range h.clients {
		targets = append(targets, client)
	}
	h.mu.RUnlock()
	for _, client := range targets {
		if !isGlobalClient(client) || !h.canInRoom(ps, client, roomID, permissions.ViewRoom) {
			continue
		}
		h.trySend(client, data)
	}
}

// broadcastTextFor is broadcastText with a payload built per recipient
// (poll messages: each viewer gets their own results view).
func (h *Hub) broadcastTextFor(roomID string, build func(c *Client) models.WebSocketMessage) {
	ps := h.permissionService()
	h.mu.RLock()
	targets := make([]*Client, 0, len(h.clients))
	for client := range h.clients {
		targets = append(targets, client)
	}
	h.mu.RUnlock()
	for _, client := range targets {
		if !isGlobalClient(client) || !h.canInRoom(ps, client, roomID, permissions.ViewRoom) {
			continue
		}
		h.trySend(client, marshalMessage(build(client)))
	}
}

// broadcastMessageEvent sends an event carrying a message. Poll messages
// are rendered per viewer (never broadcast Public() for them: it would hide
// the results from voters); others are marshaled once.
func (h *Hub) broadcastMessageEvent(msg *chatstore.Message, typ string, data func(pub chatstore.PublicMessage) map[string]any) {
	if msg.Poll == nil {
		h.broadcastText(msg.RoomID, models.WebSocketMessage{Type: typ, Data: data(msg.Public())})
		return
	}
	h.broadcastTextFor(msg.RoomID, func(c *Client) models.WebSocketMessage {
		return models.WebSocketMessage{Type: typ, Data: data(msg.PublicFor(c.identity()))}
	})
}

// sendTextToUser sends an event to all global sockets of one user.
func (h *Hub) sendTextToUser(userID string, message models.WebSocketMessage) {
	data := marshalMessage(message)
	h.mu.RLock()
	targets := make([]*Client, 0)
	for client := range h.clients {
		if client.userID == userID {
			targets = append(targets, client)
		}
	}
	h.mu.RUnlock()
	for _, client := range targets {
		if isGlobalClient(client) {
			h.trySend(client, data)
		}
	}
}

// Text error codes sent in text_error.
const (
	textErrUnavailable = "chat_unavailable"
	textErrRateLimited = "rate_limited"
	textErrInvalid     = "invalid"
	textErrNotFound    = "not_found"
	textErrForbidden   = "forbidden"
	textErrWriteFailed = "write_failed"
)

func (c *Client) sendTextError(code, message, nonce, messageID string) {
	data := map[string]string{"code": code, "message": message}
	if nonce != "" {
		data["nonce"] = nonce
	}
	if messageID != "" {
		data["message_id"] = messageID
	}
	c.hub.trySend(c, marshalMessage(models.WebSocketMessage{Type: "text_error", Data: data}))
}

// refusal is how a handler words a refused action.
type refusal struct {
	// action names the request in permission_denied.
	action string
	// denied completes "You don't have permission to ... here".
	denied string
	// tooFast completes "You are ... too fast".
	tooFast string
	// forbidden also sends permission_denied when the store refuses the
	// actor (someone else's message without the permission for it).
	forbidden        bool
	nonce, messageID string
}

// refuse answers a failed action with text_error (and permission_denied for
// a missing permission). It does nothing without an error.
func (c *Client) refuse(err error, r refusal) {
	var perm *chatactions.PermissionError
	var limited *chatactions.RateLimitedError
	var told *chatactions.Error
	fail := func(code, text string) { c.sendTextError(code, text, r.nonce, r.messageID) }
	switch {
	case err == nil:
	case errors.As(err, &perm):
		sendPermissionDenied(c, r.action, perm.RoomID)
		switch perm.Permission {
		case "":
			fail(textErrForbidden, "You can't do that")
		case chatactions.NeedAttachFiles:
			fail(textErrForbidden, "You don't have permission to attach files here")
		default:
			fail(textErrForbidden, "You don't have permission to "+r.denied+" here")
		}
	case errors.As(err, &limited):
		fail(textErrRateLimited, "You are "+r.tooFast+" too fast")
	case errors.As(err, &told):
		fail(textErrorCode(told.Kind), told.Text)
	case errors.Is(err, chatactions.ErrUnavailable):
		fail(textErrUnavailable, "Text channels are disabled")
	case errors.Is(err, chatstore.ErrInvalid), errors.Is(err, chatmedia.ErrInvalid):
		fail(textErrInvalid, err.Error())
	case errors.Is(err, chatstore.ErrNotFound):
		fail(textErrNotFound, "Message not found")
	case errors.Is(err, chatstore.ErrForbidden):
		if r.forbidden {
			sendPermissionDenied(c, r.action, "")
		}
		fail(textErrForbidden, "You can't do that")
	default:
		log.Printf("[TextChat] Store error: %v", err)
		fail(textErrUnavailable, "Chat is temporarily unavailable")
	}
}

func textErrorCode(kind error) string {
	switch kind {
	case chatstore.ErrInvalid:
		return textErrInvalid
	case chatstore.ErrNotFound:
		return textErrNotFound
	case chatactions.ErrFailed:
		return textErrWriteFailed
	default:
		return textErrUnavailable
	}
}

func decodeData(data interface{}, out any) error {
	raw, err := json.Marshal(data)
	if err != nil {
		return err
	}
	return json.Unmarshal(raw, out)
}

func (c *Client) identity() string {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.userID
}

// chatActions is the message actions module; nil (every action then
// answers "unavailable") while text channels are disabled.
func (h *Hub) chatActions() *chatactions.Actions {
	if tc := h.textChatService(); tc != nil {
		return tc.Actions
	}
	return nil
}

// canViewChat: the room exists, is a text channel or DM, and the client can
// see it.
func (c *Client) canViewChat(roomID string) bool {
	return c.hub.chatActions().CanView(c.permSubject(), roomID)
}

// BroadcastTextEvent lets REST handlers emit text channel events.
func (h *Hub) BroadcastTextEvent(roomID string, message models.WebSocketMessage) {
	h.broadcastText(roomID, message)
}

// SendTextToUser sends an event to all global sockets of one user (REST
// handlers use it for notification settings).
func (h *Hub) SendTextToUser(userID string, message models.WebSocketMessage) {
	h.sendTextToUser(userID, message)
}

func containsString(list []string, v string) bool {
	for _, x := range list {
		if x == v {
			return true
		}
	}
	return false
}
