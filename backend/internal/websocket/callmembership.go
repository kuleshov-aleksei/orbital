package websocket

import (
	"log"

	"github.com/kuleshov-aleksei/orbital/internal/models"
)

// Leaving a call. Every way out of a voice room (the Leave button, a ping
// timeout, a kick, a lost permission, a deleted account or room, a bot
// hanging up) goes through LeaveCall, so none of them can skip a step.
// A closed socket is not a way out: the member stays until the ping timeout,
// which gives the client time to reconnect.

// LeaveReason is why a call member left. Clients get it in room_user_left.
type LeaveReason string

const (
	LeaveReasonLeft              LeaveReason = "left"
	LeaveReasonTimeout           LeaveReason = "timeout"
	LeaveReasonKicked            LeaveReason = "kicked"
	LeaveReasonPermissionRevoked LeaveReason = "permission_revoked"
	LeaveReasonAccountDeleted    LeaveReason = "account_deleted"
	LeaveReasonRoomDeleted       LeaveReason = "room_deleted"
)

// leavesLiveKit reports whether leaving also disconnects the member's audio.
func (r LeaveReason) leavesLiveKit(isBot bool) bool {
	switch r {
	case LeaveReasonTimeout:
		// A person's audio may still work while their WebSocket is down;
		// reconnecting joins them again. A bot has no client that would.
		return isBot
	case LeaveReasonRoomDeleted:
		return false // the whole LiveKit room is deleted
	default:
		return true
	}
}

// forced reports whether someone else ended the membership. The member may
// then no longer see the room, so they are told directly.
func (r LeaveReason) forced() bool {
	return r != LeaveReasonLeft && r != LeaveReasonTimeout
}

// LeaveCall takes a user or bot out of a call and does everything that comes
// with it. Returns false, without side effects, if they are not in it: the
// frontend leaves over REST and then over the socket.
func (h *Hub) LeaveCall(roomID, userID string, reason LeaveReason) bool {
	if h.roomService == nil {
		return false
	}
	isBot := false
	if u, ok := h.roomService.GetUserByID(userID); ok {
		isBot = u.IsBot
	}
	left, empty := h.roomService.LeaveRoom(roomID, userID)
	if left == nil {
		return false
	}
	log.Printf("[Call] %s left room %s (%s)", userID, roomID, reason)

	// The call is over. Before LiveKit, which can take seconds: whoever joins
	// meanwhile starts a new call.
	if empty {
		h.ClearChatHistory(roomID)
	}
	if h.livekitService != nil && reason.leavesLiveKit(isBot) {
		if err := h.livekitService.RemoveParticipant(roomID, userID); err != nil {
			log.Printf("[Call] Failed to remove %s from LiveKit room %s: %v", userID, roomID, err)
		}
	}
	h.updateSessionLastSeen(userID, roomID)
	h.unsubscribeUserFromRoom(userID, roomID)
	h.forgetAppliedGrant(roomID + "|" + userID)
	h.refreshPresence(userID)

	msg := models.WebSocketMessage{
		Type: "room_user_left",
		Data: map[string]interface{}{"room_id": roomID, "user": left, "reason": reason},
	}
	h.BroadcastRoomScoped(roomID, msg)
	if reason.forced() {
		h.SendToUserEverywhere(userID, msg)
	}
	h.BroadcastToRoom(roomID, models.WebSocketMessage{Type: "room_users", Data: h.roomService.GetRoomUsers(roomID)})
	return true
}

// EndCall takes everyone out of a room that is about to be deleted.
func (h *Hub) EndCall(roomID string) {
	if h.roomService == nil {
		return
	}
	for _, userID := range h.roomService.GetRoomMemberIDs(roomID) {
		h.LeaveCall(roomID, userID, LeaveReasonRoomDeleted)
	}
}

// unsubscribeUserFromRoom stops room events to every socket of a user.
func (h *Hub) unsubscribeUserFromRoom(userID, roomID string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for client := range h.roomClients[roomID] {
		if client.userID == userID {
			delete(h.roomClients[roomID], client)
		}
	}
	if len(h.roomClients[roomID]) == 0 {
		delete(h.roomClients, roomID)
	}
}
