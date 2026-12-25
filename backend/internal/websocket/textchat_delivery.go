package websocket

import (
	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatactions"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatstore"
)

// chatDelivery shows the results of message actions over this hub's sockets
// (chatactions.Delivery).
type chatDelivery struct{ h *Hub }

// ChatDelivery is the hub's side of the message actions module.
func (h *Hub) ChatDelivery() chatactions.Delivery { return chatDelivery{h} }

func (d chatDelivery) NewMessage(n chatactions.NewMessage) {
	msg := n.Message
	d.h.broadcastMessageEvent(msg, "text_message_new", func(pub chatstore.PublicMessage) map[string]any {
		return newMessagePayload(pub, n.Replied, n.Nonce)
	})
	for _, userID := range n.Mentioned {
		d.h.sendTextToUser(userID, models.WebSocketMessage{
			Type: "text_mention",
			Data: map[string]any{"room_id": msg.RoomID, "message_id": msg.ID, "sender_id": msg.SenderID},
		})
	}
	if tc := d.h.textChatService(); tc != nil {
		d.h.pushMessage(tc, msg, n.Mentioned)
	}
}

func newMessagePayload(pub chatstore.PublicMessage, replied map[string]chatstore.PublicMessage, nonce string) map[string]any {
	payload := map[string]any{"room_id": pub.RoomID, "message": pub}
	if nonce != "" {
		payload["nonce"] = nonce
	}
	if replied != nil {
		payload["replied"] = replied
	}
	return payload
}

func (d chatDelivery) MessageUpdated(msg *chatstore.Message) {
	d.h.broadcastMessageEvent(msg, "text_message_updated", func(pub chatstore.PublicMessage) map[string]any {
		return map[string]any{"room_id": msg.RoomID, "id": msg.ID, "message": pub}
	})
}

func (d chatDelivery) MessageDeleted(roomID, messageID string, newestSeq int64) {
	d.h.broadcastText(roomID, models.WebSocketMessage{
		Type: "text_message_deleted",
		Data: map[string]any{"room_id": roomID, "id": messageID, "newest_seq": newestSeq},
	})
}

func (d chatDelivery) SaveFailed(userID, messageID string) {
	d.h.sendTextToUser(userID, models.WebSocketMessage{
		Type: "text_error",
		Data: map[string]string{"code": textErrWriteFailed, "message_id": messageID,
			"message": "A message change could not be saved"},
	})
}

func (d chatDelivery) LiveEditActive(messageID string) bool   { return d.h.collabActive(messageID) }
func (d chatDelivery) CloseLiveEdit(messageID, reason string) { d.h.closeCollab(messageID, reason) }
func (d chatDelivery) RecheckLiveEdit(messageID string)       { d.h.revalidateCollab(messageID) }
