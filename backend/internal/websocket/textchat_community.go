package websocket

import (
	"context"
	"slices"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/permissions"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatstore"
)

// Community posts (docs/specs/CHAT_SYSTEM.md §7.19): the author grants edit
// access to users and roles; edits go through a live co-editing session
// (textchat_collab.go).

// canEditCommunity: the author, or (on a community post) a granted user or
// a holder of a granted role. Everyone also needs SendMessages in the
// channel, since an edit publishes text.
func (h *Hub) canEditCommunity(c *Client, msg *chatstore.Message) bool {
	userID := c.identity()
	if userID == "" || !h.canInRoom(h.permissionService(), c, msg.RoomID, permissions.SendMessages) {
		return false
	}
	if msg.SenderID == userID {
		return msg.Command == nil && msg.Poll == nil
	}
	if !msg.Community {
		return false
	}
	if slices.Contains(msg.EditorUserIDs, userID) {
		return true
	}
	if len(msg.EditorRoleIDs) == 0 {
		return false
	}
	ps := h.permissionService()
	if ps == nil {
		return false
	}
	for _, r := range ps.UserRoleIDs(userID) {
		if slices.Contains(msg.EditorRoleIDs, r) {
			return true
		}
	}
	return false
}

type textCommunitySetRequest struct {
	MessageID string `json:"message_id"`
	Community bool   `json:"community"`
}

// handleTextCommunitySet turns a message into a community post or back
// (author only).
func (c *Client) handleTextCommunitySet(data interface{}) {
	tc := c.hub.textChatService()
	userID := c.identity()
	var req textCommunitySetRequest
	if err := decodeData(data, &req); err != nil || userID == "" || req.MessageID == "" {
		return
	}
	if tc == nil {
		c.sendTextError(textErrUnavailable, "Text channels are disabled", "", req.MessageID)
		return
	}
	current, err := c.visibleMessage(tc, req.MessageID)
	if err != nil {
		c.sendStoreError(err, "", req.MessageID)
		return
	}
	if !c.hub.canInRoom(c.hub.permissionService(), c, current.RoomID, permissions.SendMessages) {
		sendPermissionDenied(c, "text_community_set", current.RoomID)
		c.sendTextError(textErrForbidden, "You don't have permission to send messages here", "", req.MessageID)
		return
	}
	msg, err := tc.Store.SetCommunity(context.Background(), req.MessageID, userID, req.Community)
	if err != nil {
		c.sendStoreError(err, "", req.MessageID)
		return
	}
	c.hub.broadcastUpdated(msg)
	if !msg.Community {
		c.hub.closeCollab(msg.ID, "not_community")
	}
}

type textCommunityEditorsRequest struct {
	MessageID string   `json:"message_id"`
	UserIDs   []string `json:"user_ids"`
	RoleIDs   []string `json:"role_ids"`
}

// handleTextCommunityEditors replaces who may edit a community post
// (author only). Unknown users, users who can't see the channel, unknown
// roles, @everyone and Guest are dropped.
func (c *Client) handleTextCommunityEditors(data interface{}) {
	tc := c.hub.textChatService()
	userID := c.identity()
	var req textCommunityEditorsRequest
	if err := decodeData(data, &req); err != nil || userID == "" || req.MessageID == "" {
		return
	}
	if tc == nil {
		c.sendTextError(textErrUnavailable, "Text channels are disabled", "", req.MessageID)
		return
	}
	current, err := c.visibleMessage(tc, req.MessageID)
	if err != nil {
		c.sendStoreError(err, "", req.MessageID)
		return
	}
	if len(req.UserIDs) > chatstore.MaxCommunityEditors || len(req.RoleIDs) > chatstore.MaxCommunityEditors {
		c.sendTextError(textErrInvalid, "Too many editors", "", req.MessageID)
		return
	}
	users, roles := c.hub.resolveMentions(tc, current.RoomID, req.UserIDs, req.RoleIDs)
	msg, err := tc.Store.SetEditors(context.Background(), req.MessageID, userID, users, roles)
	if err != nil {
		c.sendStoreError(err, "", req.MessageID)
		return
	}
	c.hub.broadcastUpdated(msg)
	c.hub.revalidateCollab(msg.ID)
}

// collabClosedMessage tells a participant their session ended.
func collabClosedMessage(messageID, reason string) []byte {
	return marshalMessage(models.WebSocketMessage{
		Type: "text_collab_closed",
		Data: map[string]string{"message_id": messageID, "reason": reason},
	})
}
