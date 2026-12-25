package chatactions

import (
	"context"
	"errors"
	"log"
	"time"
	"unicode"

	"github.com/kuleshov-aleksei/orbital/internal/permissions"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatcmd"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatstore"
)

// Reminders and poll deadlines: what happens to messages when time passes.

// ReminderUpdate moves (DueAtMS, TZ) or cancels a pending /remindme.
type ReminderUpdate struct {
	DueAtMS int64
	TZ      string
	Cancel  bool
}

// UpdateReminder lets the owner of a pending /remindme move or cancel it.
// The reminder is changed first, so one that fires meanwhile is reported as
// fired instead of showing a date it won't keep; the message is updated
// second and the reminder is restored if that fails.
func (a *Actions) UpdateReminder(ctx context.Context, actor Actor, messageID string, up ReminderUpdate) (*chatstore.Message, error) {
	msg, err := a.Get(ctx, actor, messageID)
	if err != nil {
		return nil, err
	}
	if err := chatstore.CheckReminderOwner(msg, actor.UserID); err != nil {
		if errors.Is(err, chatstore.ErrForbidden) {
			return nil, &PermissionError{RoomID: msg.RoomID}
		}
		return nil, err
	}
	if err := a.allow("reminder|"+actor.UserID, 10, 10*time.Second); err != nil {
		return nil, err
	}
	change := chatstore.ReminderChange{Cancel: up.Cancel}
	var undo func() error
	var found bool
	if up.Cancel {
		var cancelled *chatstore.Reminder
		cancelled, err = a.deps.Reminders.Cancel(msg.ID)
		found = cancelled != nil
		undo = func() error { return a.deps.Reminders.Add(*cancelled) }
	} else {
		loc, zone := chatcmd.LoadZone(up.TZ)
		if err := chatcmd.ValidateDue(time.UnixMilli(up.DueAtMS), a.deps.Store.Now().In(loc)); err != nil {
			return nil, invalid(capitalize(err.Error()))
		}
		change.DueAtMS, change.TZ = up.DueAtMS, zone
		found, err = a.deps.Reminders.Reschedule(msg.ID, change.DueAtMS, change.TZ)
		dueAt, tz := msg.Command.DueAtTS, msg.Command.TZ
		undo = func() error {
			_, err := a.deps.Reminders.Reschedule(msg.ID, dueAt, tz)
			return err
		}
	}
	if err != nil {
		log.Printf("[TextChat] Failed to update the reminder of %s: %v", msg.ID, err)
		return nil, &Error{ErrFailed, "Couldn't save the reminder"}
	}
	if !found {
		return nil, invalid("This reminder already fired")
	}
	updated, err := a.deps.Store.UpdateReminder(ctx, msg.ID, actor.UserID, change)
	if err != nil {
		if err := undo(); err != nil {
			log.Printf("[TextChat] Failed to restore the reminder of %s: %v", msg.ID, err)
		}
	}
	return a.shown(updated, err)
}

func capitalize(s string) string {
	r := []rune(s)
	if len(r) > 0 {
		r[0] = unicode.ToUpper(r[0])
	}
	return string(r)
}

// dueInterval is how often Run looks for due reminders and polls.
const dueInterval = 15 * time.Second

// Run fires due reminders and closes due polls until ctx ends. What came
// due while the server was down is done on the first tick.
func (a *Actions) Run(ctx context.Context) {
	ticker := time.NewTicker(dueInterval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case now := <-ticker.C:
			a.RunDue(ctx, now)
		}
	}
}

// RunDue does everything due by now.
func (a *Actions) RunDue(ctx context.Context, now time.Time) {
	a.fireReminders(ctx, now)
	a.closeDuePolls(ctx, now)
}

// fireReminders posts every due reminder as a system message in its
// channel: a reply to the /remindme message that mentions its owner.
func (a *Actions) fireReminders(ctx context.Context, now time.Time) {
	due, err := a.deps.Reminders.TakeDue(now.UnixMilli())
	if err != nil {
		log.Printf("[TextChat] Failed to load due reminders: %v", err)
		return
	}
	for _, r := range due {
		// The channel is gone, or its owner can't see it any more.
		if a.chatRoom(r.RoomID) == nil || !a.deps.Perms.CanInRoom(a.deps.Perms.SubjectByID(r.UserID), r.RoomID, permissions.ViewRoom) {
			continue
		}
		msg, err := a.postReminder(ctx, r)
		if err != nil {
			// Meilisearch is down: keep the reminder for the next tick.
			log.Printf("[TextChat] Failed to post reminder %d: %v", r.ID, err)
			if err := a.deps.Reminders.Add(r); err != nil {
				log.Printf("[TextChat] Lost reminder %d: %v", r.ID, err)
			}
			continue
		}
		a.publish(ctx, msg, "")
	}
}

func (a *Actions) postReminder(ctx context.Context, r chatstore.Reminder) (*chatstore.Message, error) {
	in := chatstore.CreateInput{
		RoomID:    r.RoomID,
		SenderID:  chatstore.SystemSenderID,
		Content:   "<@" + r.UserID + ">",
		ReplyToID: r.MessageID,
		ReplyPing: true,
		Command: &chatstore.Command{
			Name: chatstore.CommandReminder, ReminderFor: r.UserID,
			DueAtTS: r.DueAtMS, TZ: r.TZ, Note: r.Note,
		},
	}
	if r.Note != "" {
		in.Content += " " + r.Note
	}
	// The /remindme message is normally gone only when it was deleted (which
	// cancels the reminder); if it vanished anyway, post without the reply.
	if _, err := a.deps.Store.Get(ctx, r.MessageID); errors.Is(err, chatstore.ErrNotFound) {
		in.ReplyToID = ""
	}
	return a.deps.Store.Create(ctx, in)
}

// closeDuePolls closes every poll whose due date passed.
func (a *Actions) closeDuePolls(ctx context.Context, now time.Time) {
	due, err := a.deps.PollDeadlines.TakeDue(now.UnixMilli())
	if err != nil {
		log.Printf("[TextChat] Failed to load due polls: %v", err)
		return
	}
	for _, d := range due {
		msg, changed, err := a.deps.Store.ClosePoll(ctx, d.MessageID, chatstore.SystemSenderID, nil)
		switch {
		case errors.Is(err, chatstore.ErrNotFound) || errors.Is(err, chatstore.ErrInvalid):
			continue // deleted meanwhile
		case err != nil:
			// Meilisearch is down: keep the deadline for the next tick.
			log.Printf("[TextChat] Failed to close poll %s: %v", d.MessageID, err)
			if err := a.deps.PollDeadlines.Add(d); err != nil {
				log.Printf("[TextChat] Lost the due date of poll %s: %v", d.MessageID, err)
			}
			continue
		case !changed:
			continue // ended early, already announced
		}
		a.finishPoll(ctx, msg)
	}
}

// finishPoll shows a just-closed poll and announces its result: a system
// message replying to it (no ping).
func (a *Actions) finishPoll(ctx context.Context, poll *chatstore.Message) {
	ctx = context.WithoutCancel(ctx)
	a.deps.Delivery.MessageUpdated(poll)
	if a.chatRoom(poll.RoomID) == nil {
		return
	}
	winners, top, voters := poll.Poll.PollResult()
	topVotes, voterCount := int64(top), int64(voters)
	msg, err := a.deps.Store.Create(ctx, chatstore.CreateInput{
		RoomID:    poll.RoomID,
		SenderID:  chatstore.SystemSenderID,
		Content:   "Poll ended: " + poll.Poll.Question,
		ReplyToID: poll.ID,
		Command: &chatstore.Command{
			Name: chatstore.CommandPollClosed, PollID: poll.ID,
			Options: winners, Result: &topVotes, Voters: &voterCount,
		},
	})
	if err != nil {
		log.Printf("[TextChat] Failed to announce the end of poll %s: %v", poll.ID, err)
		return
	}
	a.publish(ctx, msg, "")
}
