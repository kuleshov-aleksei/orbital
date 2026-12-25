package botapi

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"

	"github.com/gorilla/mux"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/service"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatactions"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatstore"
	"github.com/kuleshov-aleksei/orbital/internal/websocket"
)

// Slash commands and interactions: PUT/GET /commands, the interaction
// callback and follow-ups.

// Interaction callback types.
const (
	CallbackReply         = "reply"
	CallbackDefer         = "defer"
	CallbackUpdateMessage = "update_message"
	CallbackDeferUpdate   = "defer_update"
	CallbackModal         = "modal"
)

// maxCommandsBody fits 50 commands with 25 options of 25 choices each.
const maxCommandsBody = 1 << 20

// ---- conversions ---------------------------------------------------------------

func commandsOut(in []models.BotCommand) []Command {
	out := make([]Command, 0, len(in))
	for _, c := range in {
		cmd := Command{Name: c.Name, Description: c.Description, DefaultPermission: c.DefaultPermission,
			Options: make([]CommandOption, 0, len(c.Options))}
		for _, o := range c.Options {
			opt := CommandOption{Name: o.Name, Type: o.Type, Description: o.Description, Required: o.Required,
				MinValue: o.MinValue, MaxValue: o.MaxValue, MinLength: o.MinLength, MaxLength: o.MaxLength}
			for _, ch := range o.Choices {
				opt.Choices = append(opt.Choices, CommandChoice{Name: ch.Name, Value: ch.Value})
			}
			cmd.Options = append(cmd.Options, opt)
		}
		out = append(out, cmd)
	}
	return out
}

func commandsIn(in []Command) []models.BotCommand {
	out := make([]models.BotCommand, 0, len(in))
	for _, c := range in {
		cmd := models.BotCommand{Name: c.Name, Description: c.Description, DefaultPermission: c.DefaultPermission,
			Options: make([]models.BotCommandOption, 0, len(c.Options))}
		for _, o := range c.Options {
			opt := models.BotCommandOption{Name: o.Name, Type: o.Type, Description: o.Description, Required: o.Required,
				MinValue: o.MinValue, MaxValue: o.MaxValue, MinLength: o.MinLength, MaxLength: o.MaxLength}
			for _, ch := range o.Choices {
				opt.Choices = append(opt.Choices, models.BotCommandChoice{Name: ch.Name, Value: ch.Value})
			}
			cmd.Options = append(cmd.Options, opt)
		}
		out = append(out, cmd)
	}
	return out
}

// ---- commands ------------------------------------------------------------------

func (a *REST) listCommands(w http.ResponseWriter, _ *http.Request, b *authed) {
	cmds, err := a.deps.Bots.Commands(b.user.ID)
	if err != nil {
		writeActionError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, commandsOut(cmds))
}

// putCommands replaces the bot's whole command set (an empty list removes
// them all). Call it on every connect: commands of a bot away for 12 h are
// removed.
func (a *REST) putCommands(w http.ResponseWriter, r *http.Request, b *authed) {
	var req []Command
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxCommandsBody)).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_body", "the body must be a JSON array of commands")
		return
	}
	cmds, err := a.deps.Bots.SetCommands(b.user.ID, commandsIn(req))
	var invalid *service.ErrCommandInvalid
	var taken *service.ErrCommandNameTaken
	switch {
	case errors.As(err, &invalid):
		writeJSON(w, http.StatusBadRequest, Error{Code: "invalid", Message: "invalid commands", Errors: invalid.Fields})
		return
	case errors.As(err, &taken):
		writeJSON(w, http.StatusConflict, Error{Code: "command_name_taken", Message: taken.Error(),
			Errors: map[string]string{"name": taken.Name}})
		return
	case errors.Is(err, service.ErrBotConflict):
		writeError(w, http.StatusForbidden, "not_approved", "the bot is not approved")
		return
	case err != nil:
		writeActionError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, commandsOut(cmds))
}

// ---- interactions --------------------------------------------------------------

// InteractionCallback is the body of POST /interactions/{id}/{token}/callback.
//   - reply answers at once (ephemeral: only the user sees it, no files or
//     polls);
//   - defer shows "<bot> is thinking…" until the first follow-up;
//   - update_message changes the clicked message (content and/or
//     components; clicks only);
//   - defer_update acknowledges a click without a visible change;
//   - modal opens a form: custom_id, title, and text_input components.
type InteractionCallback struct {
	Type       string       `json:"type"`
	Content    *string      `json:"content"`
	Ephemeral  bool         `json:"ephemeral"`
	Poll       *PollCreate  `json:"poll"`
	UploadIDs  []string     `json:"upload_ids"`
	SpoilerIDs []string     `json:"spoiler_ids"`
	Components *[]Component `json:"components"`
	CustomID   string       `json:"custom_id"`
	Title      string       `json:"title"`
}

// Followup is the body of POST /interactions/{token}/followups. Ephemeral
// defaults to the defer's.
type Followup struct {
	Content    string      `json:"content"`
	Ephemeral  *bool       `json:"ephemeral"`
	Poll       *PollCreate `json:"poll"`
	UploadIDs  []string    `json:"upload_ids"`
	SpoilerIDs []string    `json:"spoiler_ids"`
	Components []Component `json:"components"`
}

func deref(s *string) string {
	if s == nil {
		return ""
	}
	return *s
}

func derefComponents(c *[]Component) []Component {
	if c == nil {
		return nil
	}
	return *c
}

func pollIn(p *PollCreate) *chatstore.PollInput {
	if p == nil {
		return nil
	}
	return &chatstore.PollInput{Question: p.Question, Options: p.Options, Multiple: p.Multiple,
		Anonymous: p.Anonymous, AllowChange: p.AllowChange, ClosesAtTS: p.ClosesAtTS}
}

// writeInteractionError maps interaction errors, then the usual ones.
func writeInteractionError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, websocket.ErrUnknownInteraction):
		writeError(w, http.StatusNotFound, "unknown_interaction", "unknown, answered or expired interaction")
	case errors.Is(err, websocket.ErrInteractionNotAcked):
		writeError(w, http.StatusBadRequest, "interaction_not_acknowledged", "answer the callback before follow-ups")
	default:
		writeActionError(w, err)
	}
}

// answer writes an interaction answer as a Message.
func (a *REST) answer(w http.ResponseWriter, status int, ans websocket.InteractionAnswer, b *authed) {
	if ans.Message != nil {
		a.message(w, status, ans.Message, b)
		return
	}
	e := ans.Ephemeral
	writeJSON(w, status, Message{
		ID: e.ID, RoomID: e.RoomID, Author: User{ID: b.user.ID, Name: b.user.Nickname, AvatarURL: b.user.AvatarURL, IsBot: true},
		Content: e.Content, Components: componentsOut(e.Components), CreatedAtTS: e.CreatedAtTS,
		MentionUserIDs: []string{}, MentionRoleIDs: []string{},
		Attachments: []Attachment{}, Reactions: []Reaction{}, Ephemeral: true,
	})
}

func (a *REST) callback(w http.ResponseWriter, r *http.Request, b *authed) {
	var req InteractionCallback
	if !decode(w, r, &req) {
		return
	}
	vars := mux.Vars(r)
	id, token := vars["id"], vars["token"]
	var err error
	switch req.Type {
	case CallbackReply:
		_, err = a.deps.Chat.InteractionReplyAs(r.Context(), b.user.ID, id, token, websocket.InteractionReply{
			Content: deref(req.Content), Ephemeral: req.Ephemeral, Poll: pollIn(req.Poll),
			UploadIDs: req.UploadIDs, SpoilerIDs: req.SpoilerIDs, Components: componentsIn(derefComponents(req.Components)),
		})
	case CallbackDefer:
		err = a.deps.Chat.InteractionDeferAs(b.user.ID, id, token, req.Ephemeral)
	case CallbackUpdateMessage:
		if req.Content == nil && req.Components == nil {
			writeError(w, http.StatusBadRequest, "invalid", "send content or components")
			return
		}
		_, err = a.deps.Chat.InteractionUpdateAs(r.Context(), b.user.ID, id, token,
			chatactions.Edit{Content: req.Content, Components: componentsEdit(req.Components)})
	case CallbackDeferUpdate:
		err = a.deps.Chat.InteractionDeferUpdateAs(b.user.ID, id, token)
	case CallbackModal:
		inputs := derefComponents(req.Components)
		for i, c := range inputs {
			if c.Type != "text_input" {
				writeJSON(w, http.StatusBadRequest, Error{Code: "invalid", Message: "a modal holds text inputs only",
					Errors: map[string]string{fmt.Sprintf("components.%d.type", i): "must be text_input"}})
				return
			}
		}
		err = a.deps.Chat.InteractionModalAs(b.user.ID, id, token, modalIn(req.CustomID, req.Title, inputs))
	default:
		writeError(w, http.StatusBadRequest, "invalid", "type must be reply, defer, update_message, defer_update or modal")
		return
	}
	if err != nil {
		writeInteractionError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (a *REST) followup(w http.ResponseWriter, r *http.Request, b *authed) {
	var req Followup
	if !decode(w, r, &req) {
		return
	}
	ans, err := a.deps.Chat.FollowupAs(r.Context(), b.user.ID, mux.Vars(r)["token"], websocket.InteractionReply{
		Content: req.Content, Poll: pollIn(req.Poll), UploadIDs: req.UploadIDs, SpoilerIDs: req.SpoilerIDs,
		Components: componentsIn(req.Components),
	}, req.Ephemeral)
	if err != nil {
		writeInteractionError(w, err)
		return
	}
	a.answer(w, http.StatusCreated, ans, b)
}

func (a *REST) editFollowup(w http.ResponseWriter, r *http.Request, b *authed) {
	var req EditMessage
	if !decode(w, r, &req) {
		return
	}
	vars := mux.Vars(r)
	if req.Content == nil && req.Components == nil {
		writeError(w, http.StatusBadRequest, "invalid", "send content or components")
		return
	}
	ans, err := a.deps.Chat.EditFollowupAs(r.Context(), b.user.ID, vars["token"], vars["message_id"], req.actorEdit())
	if err != nil {
		writeInteractionError(w, err)
		return
	}
	a.answer(w, http.StatusOK, ans, b)
}

func (a *REST) deleteFollowup(w http.ResponseWriter, r *http.Request, b *authed) {
	vars := mux.Vars(r)
	if err := a.deps.Chat.DeleteFollowupAs(r.Context(), b.user.ID, vars["token"], vars["message_id"]); err != nil {
		writeInteractionError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
