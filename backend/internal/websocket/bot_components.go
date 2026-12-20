package websocket

import (
	"context"
	"fmt"
	"log"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/permissions"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatstore"
)

// Buttons and modals of bot messages.
//
// A click on a button of a bot's message (stored, or an ephemeral line the
// user got) sends text_interaction_component; the bot gets a component
// interaction and answers like a command: reply, defer, update_message
// (edit the clicked message), defer_update (acknowledge without a visible
// change) or modal (open a form). A submitted form sends
// text_interaction_modal and the bot gets a modal_submit interaction.
//
// The clicking client keeps the button busy until a line or a dismiss with
// the click's nonce arrives.

// Modal limits.
const (
	MaxModalInputs        = 5
	MaxModalTitleRunes    = 45
	MaxInputLabelRunes    = 45
	MaxInputPlaceholder   = 100
	MaxInputValueRunes    = 4000
	TextInputShort        = "short"
	TextInputParagraph    = "paragraph"
	componentUnavailable  = "This button is not available"
	messageNotAvailable   = "This message is no longer available"
	modalNotAvailable     = "This form is no longer available"
	onlyButtonInteraction = "update_message and defer_update answer button clicks only"
)

// TextInput is a field of a modal.
type TextInput struct {
	CustomID    string `json:"custom_id"`
	Label       string `json:"label"`
	Style       string `json:"style"`
	Required    bool   `json:"required"`
	MinLength   *int   `json:"min_length,omitempty"`
	MaxLength   *int   `json:"max_length,omitempty"`
	Placeholder string `json:"placeholder,omitempty"`
	Value       string `json:"value,omitempty"`
}

// Modal is a form a bot opens in answer to a command or a click.
type Modal struct {
	CustomID string      `json:"custom_id"`
	Title    string      `json:"title"`
	Inputs   []TextInput `json:"inputs"`
}

// ModalError is an invalid modal; Path names the field. It matches
// chatstore.ErrInvalid.
type ModalError = chatstore.ComponentError

func modalErr(path, format string, args ...any) error {
	return &ModalError{Path: path, Reason: fmt.Sprintf(format, args...)}
}

func runes(s string) int { return utf8.RuneCountInString(s) }

// NormalizeModal checks a modal and returns a clean copy.
func NormalizeModal(m Modal) (*Modal, error) {
	out := &Modal{CustomID: m.CustomID, Title: strings.TrimSpace(m.Title)}
	if out.CustomID == "" || len(out.CustomID) > chatstore.MaxCustomIDLen || !utf8.ValidString(out.CustomID) {
		return nil, modalErr("custom_id", "1 to %d characters", chatstore.MaxCustomIDLen)
	}
	if out.Title == "" || runes(out.Title) > MaxModalTitleRunes {
		return nil, modalErr("title", "1 to %d characters", MaxModalTitleRunes)
	}
	if len(m.Inputs) == 0 || len(m.Inputs) > MaxModalInputs {
		return nil, modalErr("components", "a modal holds 1 to %d text inputs", MaxModalInputs)
	}
	seen := map[string]bool{}
	for i, in := range m.Inputs {
		p := fmt.Sprintf("components.%d", i)
		t := TextInput{CustomID: in.CustomID, Label: strings.TrimSpace(in.Label), Required: in.Required,
			Placeholder: strings.TrimSpace(in.Placeholder), Value: in.Value}
		if t.CustomID == "" || len(t.CustomID) > chatstore.MaxCustomIDLen || !utf8.ValidString(t.CustomID) {
			return nil, modalErr(p+".custom_id", "1 to %d characters", chatstore.MaxCustomIDLen)
		}
		if seen[t.CustomID] {
			return nil, modalErr(p+".custom_id", "custom_id %q is used twice", t.CustomID)
		}
		seen[t.CustomID] = true
		if t.Label == "" || runes(t.Label) > MaxInputLabelRunes {
			return nil, modalErr(p+".label", "1 to %d characters", MaxInputLabelRunes)
		}
		switch in.Style {
		case "", TextInputShort:
			t.Style = TextInputShort
		case TextInputParagraph:
			t.Style = TextInputParagraph
		default:
			return nil, modalErr(p+".style", "must be short or paragraph")
		}
		if runes(t.Placeholder) > MaxInputPlaceholder {
			return nil, modalErr(p+".placeholder", "at most %d characters", MaxInputPlaceholder)
		}
		minLen, maxLen := 0, MaxInputValueRunes
		if in.MinLength != nil {
			if *in.MinLength < 0 || *in.MinLength > MaxInputValueRunes {
				return nil, modalErr(p+".min_length", "0 to %d", MaxInputValueRunes)
			}
			minLen = *in.MinLength
			t.MinLength = &minLen
		}
		if in.MaxLength != nil {
			if *in.MaxLength < 1 || *in.MaxLength > MaxInputValueRunes {
				return nil, modalErr(p+".max_length", "1 to %d", MaxInputValueRunes)
			}
			maxLen = *in.MaxLength
			t.MaxLength = &maxLen
		}
		if minLen > maxLen {
			return nil, modalErr(p+".min_length", "larger than max_length")
		}
		if !utf8.ValidString(t.Value) || runes(t.Value) > maxLen {
			return nil, modalErr(p+".value", "longer than max_length")
		}
		out.Inputs = append(out.Inputs, t)
	}
	return out, nil
}

// checkValues checks a submitted form against the modal.
func (m *Modal) checkValues(in map[string]string) (map[string]string, error) {
	out := map[string]string{}
	for _, t := range m.Inputs {
		v := in[t.CustomID]
		if !utf8.ValidString(v) {
			return nil, fmt.Errorf("%s is not valid text", t.Label)
		}
		if t.Style == TextInputShort {
			v = strings.Join(strings.Fields(v), " ")
		} else {
			v = strings.TrimSpace(v)
		}
		n := runes(v)
		switch {
		case v == "" && t.Required:
			return nil, fmt.Errorf("%s is required", t.Label)
		case v != "" && t.MinLength != nil && n < *t.MinLength:
			return nil, fmt.Errorf("%s needs at least %d characters", t.Label, *t.MinLength)
		case n > MaxInputValueRunes || (t.MaxLength != nil && n > *t.MaxLength):
			return nil, fmt.Errorf("%s is too long", t.Label)
		}
		out[t.CustomID] = v
	}
	for id := range in {
		if _, ok := out[id]; !ok {
			return nil, fmt.Errorf("unknown field %s", id)
		}
	}
	return out, nil
}

// ---- starting an interaction ---------------------------------------------------

// startInteraction registers an interaction and hands it to the bot; the
// user is told when the bot can't get it or doesn't answer in time.
func (h *Hub) startInteraction(it *interaction) {
	h.interactions.add(it)
	h.textNonces.complete(it.UserID, it.nonce, it.ID)
	ev := h.botEventSink()
	if ev == nil || !ev.InteractionCreate(&it.InteractionEvent) {
		if h.interactions.timeout(it.ID) {
			h.tellNoResponse(it)
		}
		return
	}
	h.interactions.mu.Lock()
	wait := h.interactions.ackTimeout
	h.interactions.mu.Unlock()
	time.AfterFunc(wait, func() {
		if h.interactions.timeout(it.ID) {
			h.tellNoResponse(it)
		}
	})
}

// claimInteraction takes the nonce and the send limit; false when the
// request must stop (a resend, or too fast: the user was told).
func (h *Hub) claimInteraction(c *Client, userID, roomID, nonce string, fail func(string)) bool {
	if _, state := h.textNonces.claim(userID, nonce); state != nonceNew {
		return false
	}
	if ok, _ := h.textLimiter.Allow(userID+"|"+roomID, textSendLimit, textSendWindow); !ok {
		h.textNonces.release(userID, nonce)
		fail("You are going too fast")
		return false
	}
	return true
}

func interactionNonce(n string) string {
	if len(n) > 64 {
		n = n[:64]
	}
	if n == "" {
		n = "i" + randomHex(8)
	}
	return n
}

// ---- button clicks -------------------------------------------------------------

type interactionComponentRequest struct {
	RoomID    string `json:"room_id"`
	MessageID string `json:"message_id"`
	// Ephemeral: MessageID is an ephemeral line of this user's.
	Ephemeral bool   `json:"ephemeral"`
	CustomID  string `json:"custom_id"`
	Nonce     string `json:"nonce"`
}

// handleTextInteractionComponent runs a click on a bot message's button.
// The user needs to view the channel; the button must exist, be enabled
// and belong to a message of a bot that can view the channel.
func (c *Client) handleTextInteractionComponent(data interface{}) {
	h := c.hub
	tc := h.textChatService()
	userID := c.identity()
	var req interactionComponentRequest
	if err := decodeData(data, &req); err != nil || userID == "" || req.MessageID == "" {
		return
	}
	req.Nonce = interactionNonce(req.Nonce)
	if tc == nil {
		c.sendTextError(textErrUnavailable, "Text channels are disabled", req.Nonce, "")
		return
	}
	botID := ""
	fail := func(msg string) {
		h.sendBotStatus(c, tc, req.RoomID, req.Nonce, botID, "", botStatusFailed, msg)
	}
	if _, ok := c.textRoom(req.RoomID); !ok {
		fail("Channel not found")
		return
	}
	ps := h.permissionService()
	var button *chatstore.Component
	var msg *chatstore.Message
	if req.Ephemeral {
		h.interactions.mu.Lock()
		l := h.interactions.lines[userID+"|"+req.MessageID]
		if l != nil && l.roomID == req.RoomID && !h.interactions.now().After(l.expires) {
			botID = l.botID
			if b := chatstore.FindButton(l.components, req.CustomID); b != nil {
				cp := *b
				button = &cp
			}
		}
		h.interactions.mu.Unlock()
		if botID == "" {
			fail(messageNotAvailable)
			return
		}
	} else {
		m, err := tc.Store.Get(context.Background(), req.MessageID)
		if err != nil || m.RoomID != req.RoomID || ps == nil || !ps.SubjectByID(m.SenderID).IsBot {
			if err != nil && err != chatstore.ErrNotFound {
				log.Printf("[TextChat] Failed to load message %s for a button click: %v", req.MessageID, err)
			}
			fail(messageNotAvailable)
			return
		}
		botID, msg = m.SenderID, m
		button = chatstore.FindButton(m.Components, req.CustomID)
	}
	if button == nil || button.Disabled || button.Style == chatstore.ButtonLink ||
		(ps != nil && !ps.CanInRoom(ps.SubjectByID(botID), req.RoomID, permissions.ViewRoom)) {
		fail(componentUnavailable)
		return
	}
	if !h.claimInteraction(c, userID, req.RoomID, req.Nonce, fail) {
		return
	}
	h.startInteraction(&interaction{
		InteractionEvent: InteractionEvent{
			ID: "i" + randomHex(12), Token: randomHex(32), Type: InteractionComponent,
			BotID: botID, RoomID: req.RoomID, UserID: userID, CreatedAt: tc.Store.Now(),
			MessageID: req.MessageID, MessageEphemeral: req.Ephemeral, Message: msg, CustomID: req.CustomID,
		},
		client: c, nonce: req.Nonce,
	})
}

// ---- modal submits -------------------------------------------------------------

type interactionModalRequest struct {
	InteractionID string            `json:"interaction_id"`
	CustomID      string            `json:"custom_id"`
	Values        map[string]string `json:"values"`
	Nonce         string            `json:"nonce"`
}

// handleTextInteractionModal sends a filled-in form to the bot that opened
// it. Only the user it was opened for may submit it, once.
func (c *Client) handleTextInteractionModal(data interface{}) {
	h := c.hub
	tc := h.textChatService()
	userID := c.identity()
	var req interactionModalRequest
	if err := decodeData(data, &req); err != nil || userID == "" || req.InteractionID == "" {
		return
	}
	req.Nonce = interactionNonce(req.Nonce)
	if tc == nil {
		c.sendTextError(textErrUnavailable, "Text channels are disabled", req.Nonce, "")
		return
	}
	reg := h.interactions
	reg.mu.Lock()
	parent := reg.byID[req.InteractionID]
	var modal *Modal
	if parent != nil && parent.UserID == userID && !reg.now().After(parent.expires) &&
		parent.modal != nil && parent.modal.CustomID == req.CustomID {
		modal = parent.modal
	}
	reg.mu.Unlock()
	if modal == nil {
		// No room is known for sure: answer in the one the client names.
		c.sendTextError(textErrInvalid, modalNotAvailable, req.Nonce, "")
		return
	}
	fail := func(msg string) {
		h.sendBotStatus(c, tc, parent.RoomID, req.Nonce, parent.BotID, parent.Command, botStatusFailed, msg)
	}
	if _, ok := c.textRoom(parent.RoomID); !ok {
		fail("Channel not found")
		return
	}
	values, err := modal.checkValues(req.Values)
	if err != nil {
		c.sendTextError(textErrInvalid, sentence(err.Error()), req.Nonce, "")
		return
	}
	if !h.claimInteraction(c, userID, parent.RoomID, req.Nonce, fail) {
		return
	}
	reg.mu.Lock()
	if parent.modal != modal {
		reg.mu.Unlock()
		return // submitted meanwhile
	}
	parent.modal = nil
	reg.mu.Unlock()

	ev := InteractionEvent{
		ID: "i" + randomHex(12), Token: randomHex(32), Type: InteractionModalSubmit,
		BotID: parent.BotID, RoomID: parent.RoomID, UserID: userID, Command: parent.Command,
		CreatedAt: tc.Store.Now(), MessageID: parent.MessageID, MessageEphemeral: parent.MessageEphemeral,
		CustomID: modal.CustomID, Values: values,
	}
	if ev.MessageID != "" && !ev.MessageEphemeral {
		if m, err := tc.Store.Get(context.Background(), ev.MessageID); err == nil {
			ev.Message = m
		} else {
			ev.MessageID = ""
		}
	}
	h.startInteraction(&interaction{InteractionEvent: ev, client: c, nonce: req.Nonce})
}

// ---- answers that need components ----------------------------------------------

// editLine changes an ephemeral answer of the user's and sends it again
// under the same id.
func (h *Hub) editLine(_ context.Context, tc *TextChat, it *interaction, id string, e ActorEdit) (InteractionAnswer, error) {
	reg := h.interactions
	reg.mu.Lock()
	l := reg.lines[it.UserID+"|"+id]
	var line ephemeralLine
	if l != nil {
		line = *l
	}
	reg.mu.Unlock()
	if l == nil || line.botID != it.BotID {
		return InteractionAnswer{}, chatstore.ErrNotFound
	}
	r := InteractionReply{Content: line.content, Components: line.components, Ephemeral: true}
	if e.Content != nil {
		r.Content = *e.Content
	}
	if e.Components != nil {
		r.Components = *e.Components
	}
	content, comps, err := checkEphemeral(&r)
	if err != nil {
		return InteractionAnswer{}, err
	}
	line.content, line.components = content, comps
	h.sendLine(it.client, tc, id, &line)
	return InteractionAnswer{Ephemeral: &EphemeralReply{ID: id, RoomID: line.roomID, Content: content,
		Components: comps, CreatedAtTS: tc.Store.Now().UnixMilli()}}, nil
}

// sendLine sends a bot's ephemeral answer and keeps it for its buttons.
func (h *Hub) sendLine(c *Client, tc *TextChat, id string, l *ephemeralLine) {
	body := map[string]any{"kind": ephemeralBot, "bot_id": l.botID, "command": l.command, "content": l.content}
	if len(l.components) > 0 {
		body["components"] = l.components
	}
	c.sendEphemeralID(tc, l.roomID, id, body)
	reg := h.interactions
	reg.mu.Lock()
	l.expires = reg.now().Add(interactionTTL)
	reg.lines[l.userID+"|"+id] = l
	reg.mu.Unlock()
}

// buttonAnswer starts a callback that changes the clicked message.
func (h *Hub) buttonAnswer(botID, id, token string) (*interaction, error) {
	it, err := h.interactions.beginAnswer(botID, id, token)
	if err != nil {
		return nil, err
	}
	if it.MessageID == "" {
		h.interactions.endAnswer(it, false, nil)
		return nil, fmt.Errorf("%w: %s", chatstore.ErrInvalid, onlyButtonInteraction)
	}
	return it, nil
}

// InteractionUpdateAs answers a click by changing the clicked message
// (callback type update_message).
func (h *Hub) InteractionUpdateAs(ctx context.Context, botID, id, token string, e ActorEdit) (InteractionAnswer, error) {
	tc := h.textChatService()
	if tc == nil {
		return InteractionAnswer{}, ErrTextUnavailable
	}
	it, err := h.buttonAnswer(botID, id, token)
	if err != nil {
		return InteractionAnswer{}, err
	}
	var ans InteractionAnswer
	if it.MessageEphemeral {
		ans, err = h.editLine(ctx, tc, it, it.MessageID, e)
	} else {
		var msg *chatstore.Message
		msg, err = h.EditAs(ctx, botID, it.MessageID, e)
		ans.Message = msg
	}
	if h.interactions.endAnswer(it, err == nil, nil) {
		h.tellNoResponse(it)
	}
	if err != nil {
		return InteractionAnswer{}, err
	}
	dismissEphemeral(it.client, it.RoomID, it.nonce)
	return ans, nil
}

// InteractionDeferUpdateAs acknowledges a click without a visible change
// (callback type defer_update); follow-ups may come later.
func (h *Hub) InteractionDeferUpdateAs(botID, id, token string) error {
	it, err := h.buttonAnswer(botID, id, token)
	if err != nil {
		return err
	}
	h.interactions.endAnswer(it, true, nil)
	dismissEphemeral(it.client, it.RoomID, it.nonce)
	return nil
}

// InteractionModalAs answers a command or a click with a form (callback
// type modal). A modal submit can't open another one.
func (h *Hub) InteractionModalAs(botID, id, token string, m Modal) error {
	modal, err := NormalizeModal(m)
	if err != nil {
		return err
	}
	it, err := h.interactions.beginAnswer(botID, id, token)
	if err != nil {
		return err
	}
	if it.Type == InteractionModalSubmit {
		h.interactions.endAnswer(it, false, nil)
		return fmt.Errorf("%w: a modal submit can't open another modal", chatstore.ErrInvalid)
	}
	h.interactions.endAnswer(it, true, func(it *interaction) { it.modal = modal })
	h.trySend(it.client, marshalMessage(models.WebSocketMessage{Type: "text_interaction_modal_open", Data: map[string]any{
		"room_id": it.RoomID, "interaction_id": it.ID, "nonce": it.nonce, "bot_id": it.BotID,
		"custom_id": modal.CustomID, "title": modal.Title, "inputs": modal.Inputs,
	}}))
	dismissEphemeral(it.client, it.RoomID, it.nonce)
	return nil
}
