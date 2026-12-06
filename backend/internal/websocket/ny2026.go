package websocket

import (
	"github.com/kuleshov-aleksei/orbital/internal/models"
)

// BroadcastNY2026TreeUpdated sends a tree's toys to every client, so the
// owner's call overlay and anyone looking at that tree update live
// (Christmas 2026 seasonal update).
func (h *Hub) BroadcastNY2026TreeUpdated(ownerID string, ornaments []models.NY2026Ornament) {
	if ornaments == nil {
		ornaments = []models.NY2026Ornament{}
	}
	h.BroadcastToAll(models.WebSocketMessage{
		Type: "ny2026_tree_updated",
		Data: map[string]any{"owner_id": ownerID, "ornaments": ornaments},
	})
}
