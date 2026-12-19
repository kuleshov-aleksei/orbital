package websocket

import (
	"github.com/kuleshov-aleksei/orbital/internal/models"
)

// Bot presence (docs/specs/BOTS.md §8.8). Bots never open a user socket:
// the bot gateway (internal/botapi) reports their connection here, and the
// member list shows them like any user. Heartbeats call BotHeartbeat well
// inside the 30 s online window (isUserOnlineLocked).

// BotConnected marks a bot online and tells every client.
func (h *Hub) BotConnected(user *models.User) {
	h.UpdateUserPing(user.ID)
	h.BroadcastToAll(models.WebSocketMessage{Type: "user_online", Data: h.onlinePublicUser(user)})
}

// BotHeartbeat keeps a connected bot online.
func (h *Hub) BotHeartbeat(botID string) {
	h.UpdateUserPing(botID)
}

// BotDisconnected marks a bot offline at once (it has exactly one
// connection) and tells every client.
func (h *Hub) BotDisconnected(user *models.User) {
	h.mu.Lock()
	delete(h.onlineUsers, user.ID)
	h.mu.Unlock()
	h.forgetPresence(user.ID)
	h.BroadcastToAll(models.WebSocketMessage{Type: "user_offline", Data: models.NewPublicUser(user, false)})
}

// BotProfileChanged sends a bot's new name or avatar (or its first
// listing, once approved) to every client as user_updated: the full public
// user, which clients merge into their user list.
func (h *Hub) BotProfileChanged(user *models.User) {
	pu := models.NewPublicUser(user, false)
	if h.IsUserOnline(user.ID) {
		pu = h.onlinePublicUser(user)
	}
	h.BroadcastToAll(models.WebSocketMessage{Type: "user_updated", Data: pu})
}
