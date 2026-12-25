package chatactions

import (
	"context"
	"log"
	"slices"
	"time"

	"github.com/kuleshov-aleksei/orbital/internal/permissions"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatstore"
)

// Edit changes a message: nil fields stay as they are; empty components
// remove them.
type Edit struct {
	Content    *string
	Components *[]chatstore.Component
}

// Edit changes the actor's own message, or a community post they may edit.
// An edit publishes new text, so it needs SendMessages. Edits never ping.
func (a *Actions) Edit(ctx context.Context, actor Actor, messageID string, e Edit) (*chatstore.Message, error) {
	current, err := a.Get(ctx, actor, messageID)
	if err != nil {
		return nil, err
	}
	if err := a.needSend(actor, current.RoomID); err != nil {
		return nil, err
	}
	// Community posts are edited live; a plain edit would be overwritten by
	// the session's next commit.
	if current.Community && a.deps.Delivery.LiveEditActive(current.ID) {
		return nil, invalid("This post is being edited live; open the editor to join")
	}
	var msg *chatstore.Message
	if actor.IsBot || e.Components != nil || e.Content == nil {
		msg, err = a.deps.Store.EditComponentsAs(ctx, messageID, actor.UserID, e.Content, e.Components)
	} else {
		msg, err = a.deps.Store.EditAs(ctx, messageID, actor.UserID, *e.Content, func(m *chatstore.Message) bool {
			return a.CanEdit(actor, m)
		})
	}
	if err != nil {
		return nil, err
	}
	a.showEdit(msg)
	a.tellBots(func(ev BotEvents) { ev.MessageUpdated(msg) })
	return msg, nil
}

// Delete deletes the actor's own message, or any with ManageMessages.
func (a *Actions) Delete(ctx context.Context, actor Actor, messageID string) error {
	if _, err := a.Get(ctx, actor, messageID); err != nil {
		return err
	}
	msg, err := a.deps.Store.Delete(ctx, messageID, actor.UserID, a.manages(actor))
	if err != nil {
		return err
	}
	if msg.Poll != nil {
		a.dropPollDeadline(msg.ID)
	}
	if msg.Command != nil && msg.Command.Name == chatstore.CommandRemindMe {
		// Deleting a /remindme cancels it.
		if err := a.deps.Reminders.DeleteByMessage(msg.ID); err != nil {
			log.Printf("[TextChat] Failed to cancel reminder of message %s: %v", msg.ID, err)
		}
	}
	a.deps.Delivery.MessageDeleted(msg.RoomID, msg.ID, a.deps.Store.NewestSeq(msg.RoomID))
	a.deps.Delivery.CloseLiveEdit(msg.ID, "deleted")
	if a.deps.Media != nil && len(msg.Attachments) > 0 {
		if err := a.deps.Media.RemoveForMessage(msg.ID); err != nil {
			log.Printf("[TextChat] Failed to remove attachments of deleted message %s: %v", msg.ID, err)
		}
	}
	a.tellBots(func(ev BotEvents) { ev.MessageDeleted(msg) })
	return nil
}

// Reaction is how React changes the actor's reaction.
type Reaction int

// Add and Remove are idempotent.
const (
	ToggleReaction Reaction = iota
	AddReaction
	RemoveReaction
)

// React changes the actor's reaction with an emoji. Needs AddReactions.
func (a *Actions) React(ctx context.Context, actor Actor, messageID, emoji string, change Reaction) (*chatstore.Message, error) {
	if err := a.checkReact(ctx, actor, messageID, "react|"); err != nil {
		return nil, err
	}
	var msg *chatstore.Message
	var err error
	if change == ToggleReaction {
		msg, err = a.deps.Store.ToggleReaction(ctx, messageID, actor.UserID, emoji)
	} else {
		msg, err = a.deps.Store.SetReaction(ctx, messageID, actor.UserID, emoji, change == AddReaction)
	}
	return a.shown(msg, err)
}

// maxPollVoteIDs bounds a vote (more than any poll has options).
const maxPollVoteIDs = 2 * chatstore.MaxPollOptions

// Vote replaces the actor's vote; no options retracts it. Voting needs
// AddReactions, like reacting, so read-only channels can vote.
func (a *Actions) Vote(ctx context.Context, actor Actor, messageID string, optionIDs []string) (*chatstore.Message, error) {
	if len(optionIDs) > maxPollVoteIDs {
		return nil, invalid("Too many options")
	}
	if err := a.checkReact(ctx, actor, messageID, "poll|"); err != nil {
		return nil, err
	}
	return a.shown(a.deps.Store.Vote(ctx, messageID, actor.UserID, optionIDs))
}

func (a *Actions) checkReact(ctx context.Context, actor Actor, messageID, limitKey string) error {
	msg, err := a.Get(ctx, actor, messageID)
	if err != nil {
		return err
	}
	if err := a.need(actor, msg.RoomID, permissions.AddReactions, NeedAddReactions); err != nil {
		return err
	}
	return a.allow(limitKey+actor.UserID, 10, 5*time.Second)
}

// ClosePoll ends a poll early: the actor's own, or any with ManageMessages.
// Closing a closed poll returns it unchanged.
func (a *Actions) ClosePoll(ctx context.Context, actor Actor, messageID string) (*chatstore.Message, error) {
	if _, err := a.Get(ctx, actor, messageID); err != nil {
		return nil, err
	}
	msg, changed, err := a.deps.Store.ClosePoll(ctx, messageID, actor.UserID, a.manages(actor))
	if err != nil {
		return nil, err
	}
	if !changed {
		a.deps.Delivery.MessageUpdated(msg) // answers a client's pending state
		return msg, nil
	}
	a.dropPollDeadline(msg.ID)
	a.finishPoll(ctx, msg)
	return msg, nil
}

func (a *Actions) dropPollDeadline(messageID string) {
	if err := a.deps.PollDeadlines.DeleteByMessage(messageID); err != nil {
		log.Printf("[TextChat] Failed to drop the due date of poll %s: %v", messageID, err)
	}
}

// Pin pins or unpins a message. Needs ManageMessages, except in a DM, where
// both members may (DMs never grant it).
func (a *Actions) Pin(ctx context.Context, actor Actor, messageID string, pinned bool) (*chatstore.Message, error) {
	msg, err := a.Get(ctx, actor, messageID)
	if err != nil {
		return nil, err
	}
	if room := a.chatRoom(msg.RoomID); room == nil || !room.IsDM() {
		if err := a.need(actor, msg.RoomID, permissions.ManageMessages, NeedManageMessages); err != nil {
			return nil, err
		}
	}
	msg, changed, err := a.deps.Store.SetPinned(ctx, messageID, actor.UserID, pinned)
	if err != nil {
		return nil, err
	}
	if changed {
		a.deps.Delivery.MessageUpdated(msg)
	}
	return msg, nil
}

// HidePreviews removes a message's link previews: the actor's own message,
// or any with ManageMessages.
func (a *Actions) HidePreviews(ctx context.Context, actor Actor, messageID string) (*chatstore.Message, error) {
	if _, err := a.Get(ctx, actor, messageID); err != nil {
		return nil, err
	}
	return a.shown(a.deps.Store.SuppressEmbeds(ctx, messageID, actor.UserID, a.manages(actor)))
}

// ---- community posts ---------------------------------------------------------

// CanEdit: the author, or (on a community post) a granted user or a holder
// of a granted role. Everyone also needs SendMessages in the channel, since
// an edit publishes text.
func (a *Actions) CanEdit(actor Actor, msg *chatstore.Message) bool {
	if a == nil || actor.UserID == "" || !a.deps.Perms.CanInRoom(actor, msg.RoomID, permissions.SendMessages) {
		return false
	}
	if msg.SenderID == actor.UserID {
		return msg.Command == nil && msg.Poll == nil
	}
	if !msg.Community {
		return false
	}
	if slices.Contains(msg.EditorUserIDs, actor.UserID) {
		return true
	}
	return len(msg.EditorRoleIDs) > 0 && slices.ContainsFunc(a.deps.Perms.UserRoleIDs(actor.UserID), func(id string) bool {
		return slices.Contains(msg.EditorRoleIDs, id)
	})
}

// SetCommunity turns the actor's own message into a community post or back.
func (a *Actions) SetCommunity(ctx context.Context, actor Actor, messageID string, on bool) (*chatstore.Message, error) {
	current, err := a.Get(ctx, actor, messageID)
	if err != nil {
		return nil, err
	}
	if err := a.needSend(actor, current.RoomID); err != nil {
		return nil, err
	}
	msg, err := a.shown(a.deps.Store.SetCommunity(ctx, messageID, actor.UserID, on))
	if err == nil && !msg.Community {
		a.deps.Delivery.CloseLiveEdit(msg.ID, "not_community")
	}
	return msg, err
}

// SetEditors replaces who may edit the actor's community post. Unknown
// users, users who can't see the channel, unknown roles, @everyone and
// Guest are dropped.
func (a *Actions) SetEditors(ctx context.Context, actor Actor, messageID string, userIDs, roleIDs []string) (*chatstore.Message, error) {
	current, err := a.Get(ctx, actor, messageID)
	if err != nil {
		return nil, err
	}
	if len(userIDs) > chatstore.MaxCommunityEditors || len(roleIDs) > chatstore.MaxCommunityEditors {
		return nil, invalid("Too many editors")
	}
	users, roles := a.resolveMentions(current.RoomID, userIDs, roleIDs)
	msg, err := a.shown(a.deps.Store.SetEditors(ctx, messageID, actor.UserID, users, roles))
	if err == nil {
		a.deps.Delivery.RecheckLiveEdit(msg.ID)
	}
	return msg, err
}

// CommitLiveEdit stores the text of a live co-editing session and credits
// the contributors. The session checked its editors (CanEdit). stored runs
// after the text is saved and before anyone else sees it. Bots are told by
// LiveEditEnded, not on every commit.
func (a *Actions) CommitLiveEdit(ctx context.Context, messageID, content string, contributors []string, stored func(msg *chatstore.Message)) error {
	if a == nil {
		return ErrUnavailable
	}
	msg, changed, err := a.deps.Store.CommitCollab(ctx, messageID, content, contributors)
	if err != nil {
		return err
	}
	stored(msg)
	if changed {
		a.showEdit(msg)
	}
	return nil
}

// LiveEditEnded tells bots about the text a finished session left. A
// deleted post was already reported as deleted.
func (a *Actions) LiveEditEnded(ctx context.Context, messageID string) {
	if a == nil {
		return
	}
	a.tellBots(func(ev BotEvents) {
		msg, err := a.deps.Store.Get(ctx, messageID)
		if err != nil {
			logUnlessNotFound(err, "[TextChat] Failed to tell bots about the live edit of %s: %v", messageID, err)
			return
		}
		ev.MessageUpdated(msg)
	})
}
