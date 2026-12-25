package websocket

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"errors"
	"fmt"
	"log"
	"strings"
	"sync"
	"time"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/permissions"
	"github.com/kuleshov-aleksei/orbital/internal/service"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatactions"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatstore"
)

// Bot slash commands and interactions.
//
// A user runs a bot command with text_interaction_invoke. The hub checks it
// like a message (visible channel, SendMessages, the command's
// default_permission, typed option values), keeps the interaction in memory
// and hands it to the bot gateway. The bot answers through the REST API
// (InteractionReplyAs, InteractionDeferAs, the follow-up methods) within
// interactionAckTimeout, or the user gets "<bot> didn't respond".
//
// Everything the invoking user sees about it goes to the invoking socket
// only, as ephemeral lines keyed by the invoke nonce, so each new state
// replaces the last: the client's local "sending" line, then "thinking",
// the ephemeral reply, "didn't respond" or "failed". Ephemeral replies are
// never stored or broadcast. A public reply is a normal message of the bot
// with an interaction field.

// Interaction timings.
const (
	interactionAckTimeout = 3 * time.Second
	interactionTTL        = 15 * time.Minute
)

// Interaction types: a slash command, a button click, a modal submit.
const (
	InteractionCommand     = "command"
	InteractionComponent   = "component"
	InteractionModalSubmit = "modal_submit"
)

// Interaction errors.
var (
	// ErrUnknownInteraction: no such interaction for this bot, or it expired,
	// was already answered, or timed out.
	ErrUnknownInteraction = errors.New("unknown interaction")
	// ErrInteractionNotAcked: follow-ups need the callback first.
	ErrInteractionNotAcked = errors.New("the interaction has not been acknowledged")
)

// InteractionOption is one checked option value: string, int64, float64,
// bool, or an id (user, channel, role).
type InteractionOption struct {
	Name  string
	Type  string
	Value any
}

// InteractionEvent is a new interaction for a bot (interaction_create).
type InteractionEvent struct {
	ID        string
	Token     string
	Type      string
	BotID     string
	RoomID    string
	UserID    string
	Command   string
	Options   []InteractionOption
	CreatedAt time.Time
	// MessageID is the message whose button was clicked (component, and a
	// modal submit opened from a button). MessageEphemeral: that message
	// is an ephemeral line of the user's, not a stored message; Message is
	// set otherwise.
	MessageID        string
	MessageEphemeral bool
	Message          *chatstore.Message
	// CustomID is the button's (component) or the modal's (modal_submit).
	CustomID string
	// Values are a modal's answers by text input custom_id.
	Values map[string]string
}

// BotInteractions hands interactions to bots (the bot gateway).
type BotInteractions interface {
	// InteractionCreate hands a new interaction to its bot; false when the
	// bot can't get it (offline, or no interactions intent).
	InteractionCreate(ev *InteractionEvent) bool
}

// SetBotInteractions connects the bot gateway.
func (h *Hub) SetBotInteractions(b BotInteractions) {
	h.mu.Lock()
	h.botInteractions = b
	h.mu.Unlock()
}

func (h *Hub) botInteractionSink() BotInteractions {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return h.botInteractions
}

// botActor is a bot's permission subject.
func (h *Hub) botActor(botID string) chatactions.Actor {
	return h.permissionService().SubjectByID(botID)
}

// BotCommandLookup finds a command of an approved bot (service.BotService).
type BotCommandLookup interface {
	Command(botID, name string) (*models.BotCommand, error)
}

// SetBotCommands connects the bot command registry.
func (h *Hub) SetBotCommands(l BotCommandLookup) {
	h.mu.Lock()
	h.botCommands = l
	h.mu.Unlock()
}

func (h *Hub) botCommandLookup() BotCommandLookup {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return h.botCommands
}

// BroadcastBotCommandsChanged tells every client to refetch the bot
// commands of the channel it shows.
func (h *Hub) BroadcastBotCommandsChanged() {
	h.BroadcastToAll(models.WebSocketMessage{Type: "bot_commands_changed", Data: map[string]any{}})
}

// SetInteractionTimeout changes how long a bot has to answer (tests).
func (h *Hub) SetInteractionTimeout(d time.Duration) {
	h.interactions.mu.Lock()
	h.interactions.ackTimeout = d
	h.interactions.mu.Unlock()
}

// ---- registry ----------------------------------------------------------------

type interactionState int

const (
	interactionPending interactionState = iota
	// interactionAnswering: a callback is running; it ends acked, or
	// pending again when it failed.
	interactionAnswering
	interactionAcked
	// interactionDead: timed out; only expiry removes it.
	interactionDead
)

// interaction is a live interaction. Fields below the event are guarded by
// the registry's mu.
type interaction struct {
	InteractionEvent
	client  *Client
	nonce   string
	expires time.Time

	state    interactionState
	deadline time.Time
	// deferEphemeral is the default visibility of follow-ups after an
	// ephemeral defer.
	deferEphemeral bool
	// thinking: a "thinking" line (id = nonce) waits for the first follow-up.
	thinking bool
	// replies are the answers the bot may edit or delete: message ids
	// (public) or ephemeral line ids, mapped to "is ephemeral".
	replies map[string]bool
	// modal is the form the bot opened in answer, until it is submitted.
	modal *Modal
}

// ephemeralLine is a bot's ephemeral answer, kept while its buttons may be
// clicked.
type ephemeralLine struct {
	botID      string
	userID     string
	roomID     string
	command    string
	content    string
	components []chatstore.Component
	expires    time.Time
}

type interactionRegistry struct {
	mu      sync.Mutex
	byID    map[string]*interaction
	byToken map[string]*interaction
	// lines are the ephemeral answers by user id + "|" + line id.
	lines      map[string]*ephemeralLine
	ackTimeout time.Duration
	now        func() time.Time
}

func newInteractionRegistry() *interactionRegistry {
	return &interactionRegistry{byID: map[string]*interaction{}, byToken: map[string]*interaction{},
		lines: map[string]*ephemeralLine{}, ackTimeout: interactionAckTimeout, now: time.Now}
}

func randomHex(n int) string {
	b := make([]byte, n)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

// add registers a new interaction and drops expired ones.
func (r *interactionRegistry) add(it *interaction) {
	r.mu.Lock()
	defer r.mu.Unlock()
	now := r.now()
	for id, old := range r.byID {
		if now.After(old.expires) {
			delete(r.byID, id)
			delete(r.byToken, old.Token)
		}
	}
	for key, l := range r.lines {
		if now.After(l.expires) {
			delete(r.lines, key)
		}
	}
	it.expires = now.Add(interactionTTL)
	it.deadline = now.Add(r.ackTimeout)
	it.replies = map[string]bool{}
	r.byID[it.ID] = it
	r.byToken[it.Token] = it
}

// live returns a bot's unexpired interaction; the caller holds mu.
func (r *interactionRegistry) liveLocked(it *interaction, botID string) *interaction {
	if it == nil || it.BotID != botID || r.now().After(it.expires) {
		return nil
	}
	return it
}

// beginAnswer moves a pending interaction to answering (callbacks).
func (r *interactionRegistry) beginAnswer(botID, id, token string) (*interaction, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	it := r.liveLocked(r.byID[id], botID)
	if it == nil || subtle.ConstantTimeCompare([]byte(it.Token), []byte(token)) != 1 || it.state != interactionPending {
		return nil, ErrUnknownInteraction
	}
	it.state = interactionAnswering
	return it, nil
}

// endAnswer settles a callback. A failed one goes back to pending while the
// bot still has time; past the deadline it reports true: the interaction
// died and the user must be told.
func (r *interactionRegistry) endAnswer(it *interaction, ok bool, apply func(it *interaction)) (died bool) {
	r.mu.Lock()
	defer r.mu.Unlock()
	switch {
	case ok:
		it.state = interactionAcked
		if apply != nil {
			apply(it)
		}
	case r.now().Before(it.deadline):
		it.state = interactionPending
	default:
		it.state = interactionDead
		return true
	}
	return false
}

// timeout kills a pending interaction; true when it did.
func (r *interactionRegistry) timeout(id string) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	it := r.byID[id]
	if it == nil || it.state != interactionPending {
		return false
	}
	it.state = interactionDead
	return true
}

// acked returns a bot's acknowledged interaction by token (follow-ups).
func (r *interactionRegistry) acked(botID, token string) (*interaction, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	it := r.liveLocked(r.byToken[token], botID)
	switch {
	case it == nil || it.state == interactionDead:
		return nil, ErrUnknownInteraction
	case it.state != interactionAcked:
		return nil, ErrInteractionNotAcked
	}
	return it, nil
}

// ---- what the invoking user sees ---------------------------------------------

// Ephemeral line kinds and bot statuses.
const (
	ephemeralBot       = "bot"
	ephemeralBotStatus = "bot_status"

	botStatusThinking   = "thinking"
	botStatusNoResponse = "no_response"
	botStatusFailed     = "failed"
)

func (h *Hub) sendBotStatus(c *Client, tc *TextChat, roomID, id, botID, command, status, message string) {
	body := map[string]any{"kind": ephemeralBotStatus, "bot_id": botID, "command": command, "status": status}
	if message != "" {
		body["message"] = message
	}
	if status == botStatusThinking {
		body["expires_at_ts"] = tc.Store.Now().Add(interactionTTL).UnixMilli()
	}
	c.sendEphemeralID(tc, roomID, id, body)
}

func (h *Hub) sendBotReply(it *interaction, tc *TextChat, id, content string, components []chatstore.Component) {
	h.sendLine(it.client, tc, id, &ephemeralLine{
		botID: it.BotID, userID: it.UserID, roomID: it.RoomID, command: it.Command,
		content: content, components: components,
	})
}

func dismissEphemeral(c *Client, roomID, id string) {
	c.hub.trySend(c, marshalMessage(models.WebSocketMessage{Type: "text_ephemeral_dismiss",
		Data: map[string]string{"room_id": roomID, "id": id}}))
}

func (h *Hub) tellNoResponse(it *interaction) {
	if tc := h.textChatService(); tc != nil {
		h.sendBotStatus(it.client, tc, it.RoomID, it.nonce, it.BotID, it.Command, botStatusNoResponse, "")
	}
}

// ---- invoke --------------------------------------------------------------------

type interactionInvokeRequest struct {
	RoomID  string         `json:"room_id"`
	BotID   string         `json:"bot_id"`
	Command string         `json:"command"`
	Options map[string]any `json:"options"`
	Nonce   string         `json:"nonce"`
}

// handleTextInteractionInvoke runs a bot's slash command.
func (c *Client) handleTextInteractionInvoke(data interface{}) {
	h := c.hub
	tc := h.textChatService()
	userID := c.identity()
	var req interactionInvokeRequest
	if err := decodeData(data, &req); err != nil || userID == "" {
		return
	}
	req.Nonce = interactionNonce(req.Nonce)
	if tc == nil {
		c.sendTextError(textErrUnavailable, "Text channels are disabled", req.Nonce, "")
		return
	}
	fail := func(msg string) {
		h.sendBotStatus(c, tc, req.RoomID, req.Nonce, req.BotID, req.Command, botStatusFailed, msg)
	}
	if !c.canViewChat(req.RoomID) {
		fail("Channel not found")
		return
	}
	ps := h.permissionService()
	if !h.canInRoom(ps, c, req.RoomID, permissions.SendMessages) {
		sendPermissionDenied(c, "text_interaction_invoke", req.RoomID)
		fail("You don't have permission to use commands here")
		return
	}
	lookup := h.botCommandLookup()
	if lookup == nil {
		fail("Bot commands are unavailable")
		return
	}
	cmd, err := lookup.Command(req.BotID, req.Command)
	if err != nil {
		log.Printf("[TextChat] Failed to look up command %s of bot %s: %v", req.Command, req.BotID, err)
		fail("Bot commands are temporarily unavailable")
		return
	}
	if cmd == nil || (ps != nil && !ps.CanInRoom(ps.SubjectByID(req.BotID), req.RoomID, permissions.ViewRoom)) {
		fail("This command is not available here")
		return
	}
	if ps != nil && !ps.RoomPerms(c.permSubject(), req.RoomID).Has(permissions.Permission(cmd.DefaultPermission)) {
		fail("You don't have permission to use this command")
		return
	}
	options, err := h.checkOptions(c, ps, tc, cmd, req.Options)
	if err != nil {
		fail(sentence(err.Error()))
		return
	}
	if !h.claimInteraction(c, req.RoomID, req.Nonce, fail) {
		return // a resend (the first one is being or was answered), or too fast
	}
	h.startInteraction(&interaction{
		InteractionEvent: InteractionEvent{
			ID: "i" + randomHex(12), Token: randomHex(32), Type: InteractionCommand,
			BotID: req.BotID, RoomID: req.RoomID, UserID: userID, Command: cmd.Name,
			Options: options, CreatedAt: tc.Store.Now(),
		},
		client: c, nonce: req.Nonce,
	})
}

// checkOptions checks the values against the command's options, in the
// command's order: types and bounds, choices, required ones present, and
// that users, channels and roles exist and are visible to the invoker.
func (h *Hub) checkOptions(c *Client, ps *service.PermissionService, tc *TextChat, cmd *models.BotCommand, in map[string]any) ([]InteractionOption, error) {
	known := map[string]bool{}
	out := []InteractionOption{}
	for i := range cmd.Options {
		o := &cmd.Options[i]
		known[o.Name] = true
		raw, ok := in[o.Name]
		if !ok || raw == nil {
			if o.Required {
				return nil, fmt.Errorf("option %s is required", o.Name)
			}
			continue
		}
		v, err := service.OptionValue(o, raw, true)
		if err != nil {
			return nil, fmt.Errorf("option %s %s", o.Name, err.Error())
		}
		switch o.Type {
		case models.BotOptionUser:
			if tc.UserExists != nil && !tc.UserExists(v.(string)) {
				return nil, fmt.Errorf("option %s: user not found", o.Name)
			}
		case models.BotOptionChannel:
			if h.roomService == nil {
				return nil, fmt.Errorf("option %s: channel not found", o.Name)
			}
			if _, found := h.roomService.GetRoom(v.(string)); !found || !h.canInRoom(ps, c, v.(string), permissions.ViewRoom) {
				return nil, fmt.Errorf("option %s: channel not found", o.Name)
			}
		case models.BotOptionRole:
			if !roleExists(ps, v.(string)) {
				return nil, fmt.Errorf("option %s: role not found", o.Name)
			}
		}
		out = append(out, InteractionOption{Name: o.Name, Type: o.Type, Value: v})
	}
	for name := range in {
		if !known[name] {
			return nil, fmt.Errorf("unknown option %s", name)
		}
	}
	return out, nil
}

// sentence starts an error text with a capital letter, for users.
func sentence(s string) string {
	if s == "" {
		return s
	}
	return strings.ToUpper(s[:1]) + s[1:]
}

func roleExists(ps *service.PermissionService, id string) bool {
	if ps == nil {
		return false
	}
	for _, r := range ps.Roles() {
		if r.ID == id {
			return true
		}
	}
	return false
}

// ---- answers from the bot ------------------------------------------------------

// InteractionReply is a bot's answer: the callback's reply or a follow-up.
// Ephemeral answers carry text only.
type InteractionReply struct {
	Content    string
	Ephemeral  bool
	Poll       *chatstore.PollInput
	UploadIDs  []string
	SpoilerIDs []string
	Components []chatstore.Component
}

// EphemeralReply is an ephemeral answer as the bot sees it (never stored).
type EphemeralReply struct {
	ID          string
	RoomID      string
	Content     string
	Components  []chatstore.Component
	CreatedAtTS int64
}

// InteractionAnswer is what a follow-up became: a message or an ephemeral
// line.
type InteractionAnswer struct {
	Message   *chatstore.Message
	Ephemeral *EphemeralReply
}

// checkEphemeral validates an ephemeral answer before anything is sent:
// text and components, no files (so no media galleries) and no poll.
func checkEphemeral(r *InteractionReply) (string, []chatstore.Component, error) {
	if r.Poll != nil || len(r.UploadIDs) > 0 {
		return "", nil, fmt.Errorf("%w: ephemeral replies carry no files or polls", chatstore.ErrInvalid)
	}
	comps, err := chatstore.NormalizeComponents(r.Components, nil)
	if err != nil {
		return "", nil, err
	}
	content, err := chatstore.NormalizeText(r.Content)
	return content, comps, err
}

// postAnswer sends an answer of an interaction: a public message of the bot
// or an ephemeral line with the given id.
func (h *Hub) postAnswer(ctx context.Context, tc *TextChat, it *interaction, r InteractionReply, ephemeralID string) (InteractionAnswer, error) {
	if r.Ephemeral {
		content, comps, err := checkEphemeral(&r)
		if err != nil {
			return InteractionAnswer{}, err
		}
		h.sendBotReply(it, tc, ephemeralID, content, comps)
		return InteractionAnswer{Ephemeral: &EphemeralReply{ID: ephemeralID, RoomID: it.RoomID, Content: content,
			Components: comps, CreatedAtTS: tc.Store.Now().UnixMilli()}}, nil
	}
	var mark *chatstore.Interaction
	if it.Command != "" {
		mark = &chatstore.Interaction{Command: it.Command, UserID: it.UserID}
	}
	sent, err := h.chatActions().Send(ctx, h.botActor(it.BotID), chatactions.Message{
		RoomID: it.RoomID, Content: r.Content, Poll: r.Poll, UploadIDs: r.UploadIDs, SpoilerIDs: r.SpoilerIDs,
		Interaction: mark, Components: r.Components,
	})
	if err != nil {
		return InteractionAnswer{}, err
	}
	return InteractionAnswer{Message: sent.Message}, nil
}

// InteractionReplyAs answers an interaction (callback type reply).
func (h *Hub) InteractionReplyAs(ctx context.Context, botID, id, token string, r InteractionReply) (InteractionAnswer, error) {
	tc := h.textChatService()
	if tc == nil {
		return InteractionAnswer{}, chatactions.ErrUnavailable
	}
	if r.Ephemeral {
		if _, _, err := checkEphemeral(&r); err != nil {
			return InteractionAnswer{}, err
		}
	}
	it, err := h.interactions.beginAnswer(botID, id, token)
	if err != nil {
		return InteractionAnswer{}, err
	}
	ans, err := h.postAnswer(ctx, tc, it, r, it.nonce)
	if h.interactions.endAnswer(it, err == nil, func(it *interaction) {
		if ans.Message != nil {
			it.replies[ans.Message.ID] = false
		} else {
			it.replies[it.nonce] = true
		}
	}) {
		h.tellNoResponse(it)
	}
	if err != nil {
		return InteractionAnswer{}, err
	}
	if ans.Message != nil {
		dismissEphemeral(it.client, it.RoomID, it.nonce)
	}
	return ans, nil
}

// InteractionDeferAs acknowledges an interaction without an answer yet: the
// user sees "<bot> is thinking…" until the first follow-up. Follow-ups
// default to ephemeral after an ephemeral defer.
func (h *Hub) InteractionDeferAs(botID, id, token string, ephemeral bool) error {
	tc := h.textChatService()
	if tc == nil {
		return chatactions.ErrUnavailable
	}
	it, err := h.interactions.beginAnswer(botID, id, token)
	if err != nil {
		return err
	}
	h.interactions.endAnswer(it, true, func(it *interaction) {
		it.deferEphemeral, it.thinking = ephemeral, true
	})
	h.sendBotStatus(it.client, tc, it.RoomID, it.nonce, it.BotID, it.Command, botStatusThinking, "")
	return nil
}

// FollowupAs sends a follow-up answer. Ephemeral nil takes the default
// (ephemeral after an ephemeral defer). The first follow-up after a defer
// takes the place of the "thinking" line.
func (h *Hub) FollowupAs(ctx context.Context, botID, token string, r InteractionReply, ephemeral *bool) (InteractionAnswer, error) {
	tc := h.textChatService()
	if tc == nil {
		return InteractionAnswer{}, chatactions.ErrUnavailable
	}
	it, err := h.interactions.acked(botID, token)
	if err != nil {
		return InteractionAnswer{}, err
	}
	reg := h.interactions
	reg.mu.Lock()
	r.Ephemeral = it.deferEphemeral
	if ephemeral != nil {
		r.Ephemeral = *ephemeral
	}
	replaceThinking := it.thinking
	id := "e" + randomHex(8)
	if replaceThinking && r.Ephemeral {
		id = it.nonce
	}
	reg.mu.Unlock()

	ans, err := h.postAnswer(ctx, tc, it, r, id)
	if err != nil {
		return InteractionAnswer{}, err
	}
	reg.mu.Lock()
	if ans.Message != nil {
		it.replies[ans.Message.ID] = false
	} else {
		it.replies[id] = true
	}
	it.thinking = false
	reg.mu.Unlock()
	if replaceThinking && ans.Message != nil {
		dismissEphemeral(it.client, it.RoomID, it.nonce)
	}
	return ans, nil
}

// reply finds an answer of an interaction the bot may change.
func (h *Hub) reply(botID, token, id string) (*interaction, bool, error) {
	it, err := h.interactions.acked(botID, token)
	if err != nil {
		return nil, false, err
	}
	h.interactions.mu.Lock()
	ephemeral, ok := it.replies[id]
	h.interactions.mu.Unlock()
	if !ok {
		return nil, false, chatstore.ErrNotFound
	}
	return it, ephemeral, nil
}

// EditFollowupAs changes the text or components of an answer (the reply or
// a follow-up).
func (h *Hub) EditFollowupAs(ctx context.Context, botID, token, id string, e chatactions.Edit) (InteractionAnswer, error) {
	tc := h.textChatService()
	if tc == nil {
		return InteractionAnswer{}, chatactions.ErrUnavailable
	}
	it, ephemeral, err := h.reply(botID, token, id)
	if err != nil {
		return InteractionAnswer{}, err
	}
	if !ephemeral {
		msg, err := h.chatActions().Edit(ctx, h.botActor(botID), id, e)
		if err != nil {
			return InteractionAnswer{}, err
		}
		return InteractionAnswer{Message: msg}, nil
	}
	return h.editLine(ctx, tc, it, id, e)
}

// DeleteFollowupAs deletes an answer (the reply or a follow-up).
func (h *Hub) DeleteFollowupAs(ctx context.Context, botID, token, id string) error {
	it, ephemeral, err := h.reply(botID, token, id)
	if err != nil {
		return err
	}
	if ephemeral {
		dismissEphemeral(it.client, it.RoomID, id)
		h.interactions.mu.Lock()
		delete(h.interactions.lines, it.UserID+"|"+id)
		h.interactions.mu.Unlock()
	} else if err := h.chatActions().Delete(ctx, h.botActor(botID), id); err != nil {
		return err
	}
	h.interactions.mu.Lock()
	delete(it.replies, id)
	h.interactions.mu.Unlock()
	return nil
}
