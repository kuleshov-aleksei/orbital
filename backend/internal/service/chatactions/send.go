package chatactions

import (
	"context"
	"log"
	"slices"

	"github.com/kuleshov-aleksei/orbital/internal/permissions"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatcmd"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatmedia"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatstore"
)

// Message is a new message to send.
type Message struct {
	RoomID    string
	Content   string
	ReplyToID string
	ReplyPing bool
	// UploadIDs are the actor's own uploads in this channel. SpoilerIDs is
	// the subset (images and videos) shown behind a cover; others are ignored.
	UploadIDs  []string
	SpoilerIDs []string
	Poll       *chatstore.PollInput

	// People only.

	// Nonce is the client's id for this send: a resend with the same one
	// never creates a second message.
	Nonce string
	// TZ is the sender's IANA time zone, used by /remindme.
	TZ  string
	GIF *chatstore.GIF
	// Community makes it a community post.
	Community bool

	// Bots only.

	// Interaction marks a public reply to a slash command.
	Interaction *chatstore.Interaction
	// Components: layout, buttons and media galleries. A gallery shows the
	// bot's uploads by id; they are attached to the message too.
	Components []chatstore.Component
}

// Outcome is what became of a send without an error.
type Outcome int

const (
	// Created: the message was stored and shown to everyone.
	Created Outcome = iota
	// Resent: this nonce already created Sent.Message; only the sender needs
	// to be told.
	Resent
	// InFlight: the first send with this nonce is still running and answers.
	InFlight
	// Reminders: /reminders ran. Sent.Reminders is a private answer for the
	// sender; nothing was stored.
	Reminders
)

// Sent is the result of Send.
type Sent struct {
	Outcome Outcome
	Message *chatstore.Message
	// Replied holds the message a resent one replies to.
	Replied   map[string]chatstore.PublicMessage
	Reminders []chatstore.Reminder
	// OriginalID is the message the nonce created before, also when it can't
	// be shown any more (the error is then chatstore.ErrNotFound).
	OriginalID string
}

// maxPendingReminders caps /remindme per user.
const maxPendingReminders = 25

// Send sends a message: SendMessages (and AttachFiles with uploads) in a
// visible channel, within the send limit. Built-in slash commands run for
// people; a bot's text is posted as it is.
func (a *Actions) Send(ctx context.Context, actor Actor, in Message) (Sent, error) {
	if a == nil {
		return Sent{}, ErrUnavailable
	}
	if !a.CanView(actor, in.RoomID) {
		return Sent{}, &Error{chatstore.ErrNotFound, "Channel not found"}
	}
	if err := a.needSend(actor, in.RoomID); err != nil {
		return Sent{}, err
	}
	if in.Nonce == "" {
		return a.send(ctx, actor, in)
	}
	switch id, state := a.nonces.claim(actor.UserID, in.Nonce); state {
	case nonceDone:
		return a.resent(ctx, actor, id)
	case nonceInFlight:
		return Sent{Outcome: InFlight}, nil
	}
	sent, err := a.send(ctx, actor, in)
	if sent.Message == nil {
		// Released, so a retry is processed anew.
		a.nonces.release(actor.UserID, in.Nonce)
	}
	return sent, err
}

// resent finds the message a nonce already created.
func (a *Actions) resent(ctx context.Context, actor Actor, id string) (Sent, error) {
	out := Sent{Outcome: Resent, OriginalID: id}
	msg, err := a.Get(ctx, actor, id)
	if err != nil {
		// Deleted (or hidden) since: nothing to resend, and nothing to retry.
		return out, chatstore.ErrNotFound
	}
	out.Message, out.Replied = msg, a.replied(ctx, msg)
	return out, nil
}

func (a *Actions) send(ctx context.Context, actor Actor, in Message) (Sent, error) {
	for _, id := range chatstore.GalleryAttachmentIDs(in.Components) {
		if !slices.Contains(in.UploadIDs, id) {
			in.UploadIDs = append(in.UploadIDs, id)
		}
	}
	if len(in.UploadIDs) > 0 {
		if err := a.need(actor, in.RoomID, permissions.AttachFiles, NeedAttachFiles); err != nil {
			return Sent{}, err
		}
	}
	if err := a.allowSend(actor.UserID, in.RoomID); err != nil {
		return Sent{}, err
	}
	gif, err := chatstore.NormalizeGIF(in.GIF)
	if err != nil {
		return Sent{}, err
	}
	poll, err := chatstore.NormalizePoll(in.Poll, a.deps.Store.Now())
	if err != nil {
		return Sent{}, err
	}
	if poll != nil && (len(in.UploadIDs) > 0 || gif != nil) {
		return Sent{}, invalid("Polls can't have attachments or GIFs")
	}
	create := chatstore.CreateInput{
		RoomID: in.RoomID, SenderID: actor.UserID, Content: in.Content,
		ReplyToID: in.ReplyToID, ReplyPing: in.ReplyPing, GIF: gif, Poll: poll,
		Community:   in.Community && poll == nil,
		Interaction: in.Interaction, Components: in.Components,
	}
	var reminder *chatcmd.ReminderSpec
	// A poll's text is a caption, never a slash command.
	if inv, ok := chatcmd.Parse(in.Content); ok && poll == nil && !actor.IsBot {
		if len(in.UploadIDs) > 0 {
			return Sent{}, invalid("Commands can't have attachments")
		}
		if inv.Name == chatstore.CommandReminders {
			return a.listReminders(actor, in.RoomID, inv)
		}
		if create.Command, reminder, err = a.runCommand(actor, inv, in.TZ); err != nil {
			return Sent{}, err
		}
		create.Community = false // a command result is never edited
	}
	msg, err := a.store(ctx, actor, in, create)
	if err != nil {
		return Sent{}, err
	}
	if in.Nonce != "" {
		a.nonces.complete(actor.UserID, in.Nonce, msg.ID)
	}
	if reminder != nil {
		err := a.deps.Reminders.Add(chatstore.Reminder{
			UserID: actor.UserID, RoomID: msg.RoomID, MessageID: msg.ID,
			DueAtMS: reminder.DueAt.UnixMilli(), TZ: reminder.TZ, Note: reminder.Note,
		})
		if err != nil {
			log.Printf("[TextChat] Failed to store reminder of message %s: %v", msg.ID, err)
		}
	}
	if msg.Poll != nil && msg.Poll.ClosesAtTS != nil {
		err := a.deps.PollDeadlines.Add(chatstore.PollDeadline{MessageID: msg.ID, RoomID: msg.RoomID, DueAtMS: *msg.Poll.ClosesAtTS})
		if err != nil {
			log.Printf("[TextChat] Failed to store the due date of poll %s: %v", msg.ID, err)
		}
	}
	a.publish(ctx, msg, in.Nonce)
	return Sent{Outcome: Created, Message: msg}, nil
}

// store creates the message, with its uploads attached.
func (a *Actions) store(ctx context.Context, actor Actor, in Message, create chatstore.CreateInput) (*chatstore.Message, error) {
	if len(in.UploadIDs) == 0 {
		return a.deps.Store.Create(ctx, create)
	}
	if a.deps.Media == nil {
		return nil, &Error{ErrUnavailable, "Attachments are disabled"}
	}
	var msg *chatstore.Message
	err := a.deps.Media.Attach(ctx, actor.UserID, in.RoomID, in.UploadIDs, func(atts []chatstore.Attachment) (string, error) {
		markSpoilers(atts, in.SpoilerIDs)
		create.Attachments = atts
		m, err := a.deps.Store.Create(ctx, create)
		if err != nil {
			return "", err
		}
		msg = m
		return m.ID, nil
	})
	if err != nil && msg != nil {
		// The message exists; only the bookkeeping update failed.
		log.Printf("[TextChat] Failed to mark uploads attached to %s: %v", msg.ID, err)
		err = nil
	}
	return msg, err
}

// markSpoilers flags the images and videos whose ids the sender listed.
func markSpoilers(atts []chatstore.Attachment, ids []string) {
	for i := range atts {
		k := atts[i].Kind
		if (k == chatmedia.KindImage || k == chatmedia.KindVideo) && slices.Contains(ids, atts[i].ID) {
			atts[i].Spoiler = true
		}
	}
}

// runCommand turns a slash command into its result. A /remindme also
// returns the reminder to store once the message exists.
func (a *Actions) runCommand(actor Actor, inv *chatcmd.Invocation, tz string) (*chatstore.Command, *chatcmd.ReminderSpec, error) {
	if inv.Name == chatstore.CommandRemindMe {
		n, err := a.deps.Reminders.CountPending(actor.UserID)
		if err != nil {
			log.Printf("[TextChat] Failed to count reminders of %s: %v", actor.UserID, err)
			return nil, nil, &Error{ErrFailed, "Couldn't save the reminder"}
		}
		if n >= maxPendingReminders {
			return nil, nil, invalid("You have too many pending reminders")
		}
	}
	cmd, reminder, err := chatcmd.Execute(inv, a.deps.Store.Now(), tz)
	if err != nil {
		if chatcmd.IsUsage(err) {
			return nil, nil, invalid(err.Error())
		}
		log.Printf("[TextChat] Command /%s failed: %v", inv.Name, err)
		return nil, nil, &Error{ErrFailed, "The command failed"}
	}
	return cmd, reminder, nil
}

// listReminders answers /reminders with the sender's pending reminders in
// the channel, soonest first.
func (a *Actions) listReminders(actor Actor, roomID string, inv *chatcmd.Invocation) (Sent, error) {
	if inv.Args != "" {
		return Sent{}, invalid(chatcmd.Usage(inv.Name))
	}
	pending, err := a.deps.Reminders.ListPending(actor.UserID, roomID)
	if err != nil {
		log.Printf("[TextChat] Failed to list reminders of %s: %v", actor.UserID, err)
		return Sent{}, &Error{ErrFailed, "Couldn't load your reminders"}
	}
	return Sent{Outcome: Reminders, Reminders: pending}, nil
}
