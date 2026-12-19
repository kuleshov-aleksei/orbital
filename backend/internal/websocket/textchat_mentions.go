package websocket

import (
	"log"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/permissions"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatstore"
)

// resolveMentions keeps users that exist and can view the channel, and
// roles that exist; @everyone and Guest are never mentionable.
func (h *Hub) resolveMentions(tc *TextChat, roomID string, users, roles []string) ([]string, []string) {
	ps := h.permissionService()
	keptUsers := make([]string, 0, len(users))
	for _, id := range users {
		if tc.UserExists != nil && !tc.UserExists(id) {
			continue
		}
		if ps != nil && !ps.CanInRoom(ps.SubjectByID(id), roomID, permissions.ViewRoom) {
			continue
		}
		keptUsers = append(keptUsers, id)
	}
	keptRoles := make([]string, 0, len(roles))
	known := map[string]bool{}
	if ps != nil {
		for _, r := range ps.Roles() {
			known[r.ID] = true
		}
	}
	for _, id := range roles {
		if id == models.SystemRoleEveryone || id == models.SystemRoleGuest {
			continue
		}
		if ps != nil && !known[id] {
			continue
		}
		keptRoles = append(keptRoles, id)
	}
	return keptUsers, keptRoles
}

// mentionTargets lists the users a new message pings: direct mentions
// (including the reply ping) and current members of mentioned roles, who
// can view the channel and want mention pings there. Never the sender.
func (h *Hub) mentionTargets(tc *TextChat, msg *chatstore.Message) []string {
	targets := map[string]bool{}
	for _, id := range msg.MentionUserIDs {
		targets[id] = true
	}
	ps := h.permissionService()
	if len(msg.MentionRoleIDs) > 0 && ps != nil {
		for userID, roleIDs := range ps.AllUserRoleIDs() {
			for _, r := range roleIDs {
				if containsString(msg.MentionRoleIDs, r) {
					targets[userID] = true
					break
				}
			}
		}
	}
	// A fired reminder always pings its owner, even in a muted channel:
	// they asked for it.
	reminderFor := ""
	if msg.Command != nil && msg.Command.Name == chatstore.CommandReminder {
		reminderFor = msg.Command.ReminderFor
		targets[reminderFor] = true
	}
	// Every direct message pings the other member like a mention (badge,
	// alert, push), unless they muted the DM.
	if tc.DMOther != nil {
		if other := tc.DMOther(msg.RoomID, msg.SenderID); other != "" {
			targets[other] = true
		}
	}
	delete(targets, msg.SenderID)
	now := tc.Store.Now()
	out := make([]string, 0, len(targets))
	for userID := range targets {
		if ps != nil {
			sub := ps.SubjectByID(userID)
			// Bots get pings through the bot gateway (pingBots), never as
			// text_mention or push.
			if sub.IsBot || !ps.CanInRoom(sub, msg.RoomID, permissions.ViewRoom) {
				continue
			}
		}
		if userID == reminderFor {
			out = append(out, userID)
			continue
		}
		setting, err := tc.Notify.Get(userID, msg.RoomID)
		if err != nil {
			log.Printf("[TextChat] Failed to load notification setting of %s: %v", userID, err)
		} else if !setting.WantsMentions(now) {
			continue
		}
		out = append(out, userID)
	}
	return out
}

// pingMentions sends text_mention to the users a new message pings and
// returns them (pushMessage gives them the mention push).
func (h *Hub) pingMentions(tc *TextChat, msg *chatstore.Message) []string {
	targets := h.mentionTargets(tc, msg)
	for _, userID := range targets {
		h.sendTextToUser(userID, models.WebSocketMessage{
			Type: "text_mention",
			Data: map[string]any{"room_id": msg.RoomID, "message_id": msg.ID, "sender_id": msg.SenderID},
		})
	}
	return targets
}
