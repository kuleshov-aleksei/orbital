package websocket

import (
	"bytes"
	"compress/gzip"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"maps"
	"time"

	"github.com/kuleshov-aleksei/orbital/internal/models"
)

const (
	defaultStatsIntervalMs    = 15000
	maxStatsCompressedBytes   = 1 << 20
	maxStatsDecompressedBytes = 2 << 20
)

var errStatsBatchTooLarge = fmt.Errorf("stats batch exceeds size limit")

func (h *Hub) EnableStatsCollection(roomID string) {
	h.mu.Lock()
	h.statsEnabledRooms[roomID] = true
	if h.statsRoomData[roomID] == nil {
		h.statsRoomData[roomID] = make(map[string]models.ClientStatsBatch)
	}
	h.mu.Unlock()

	log.Printf("[Stats] Stats collection enabled for room %s", roomID)

	h.BroadcastToRoom(roomID, models.WebSocketMessage{
		Type: "enable_stats_collection",
		Data: models.EnableStatsCommand{
			RoomID:     roomID,
			Action:     "enable",
			IntervalMs: defaultStatsIntervalMs,
		},
	})
}

func (h *Hub) DisableStatsCollection(roomID string) {
	h.mu.Lock()
	delete(h.statsEnabledRooms, roomID)
	delete(h.statsRoomData, roomID)
	h.mu.Unlock()

	log.Printf("[Stats] Stats collection disabled for room %s", roomID)

	h.BroadcastToRoom(roomID, models.WebSocketMessage{
		Type: "disable_stats_collection",
		Data: models.EnableStatsCommand{
			RoomID: roomID,
			Action: "disable",
		},
	})
}

func (h *Hub) IsStatsEnabled(roomID string) bool {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return h.statsEnabledRooms[roomID]
}

func (h *Hub) GetEnabledRooms() []models.StatsStatus {
	h.mu.RLock()
	defer h.mu.RUnlock()

	statuses := make([]models.StatsStatus, 0, len(h.statsEnabledRooms))
	for roomID, enabled := range h.statsEnabledRooms {
		statuses = append(statuses, models.StatsStatus{
			RoomID:  roomID,
			Enabled: enabled,
		})
	}
	return statuses
}

// RoomStats returns the latest batch of every participant of a room.
func (h *Hub) RoomStats(roomID string) models.RoomStatsMessage {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return models.RoomStatsMessage{RoomID: roomID, Reports: maps.Clone(h.statsRoomData[roomID])}
}

func decodeStatsBatch(dataStr string) ([]byte, error) {
	if base64.StdEncoding.DecodedLen(len(dataStr)) > maxStatsCompressedBytes {
		return nil, errStatsBatchTooLarge
	}

	compressed, err := base64.StdEncoding.DecodeString(dataStr)
	if err != nil {
		return nil, fmt.Errorf("base64 decode: %w", err)
	}
	if len(compressed) > maxStatsCompressedBytes {
		return nil, errStatsBatchTooLarge
	}

	reader, err := gzip.NewReader(bytes.NewReader(compressed))
	if err != nil {
		return nil, fmt.Errorf("gzip reader: %w", err)
	}
	defer func() { _ = reader.Close() }()

	raw, err := io.ReadAll(io.LimitReader(reader, maxStatsDecompressedBytes+1))
	if err != nil {
		return nil, fmt.Errorf("decompress: %w", err)
	}
	if len(raw) > maxStatsDecompressedBytes {
		return nil, errStatsBatchTooLarge
	}
	return raw, nil
}

func (c *Client) handleClientStatsBatch(data interface{}) {
	dataStr, ok := data.(string)
	if !ok {
		log.Printf("[Stats] client_stats_batch data is not a string")
		return
	}

	c.mu.RLock()
	userID := c.userID
	roomID := c.roomID
	c.mu.RUnlock()

	if roomID == "" || c.hub.roomService == nil || !c.hub.roomService.IsUserInRoom(roomID, userID) {
		log.Printf("[Stats] Rejecting stats batch from user %s: not a member of room %s", userID, roomID)
		return
	}

	raw, err := decodeStatsBatch(dataStr)
	if err != nil {
		log.Printf("[Stats] Rejecting stats batch: %v", err)
		return
	}

	var batch models.ClientStatsBatch
	if err := json.Unmarshal(raw, &batch); err != nil {
		log.Printf("[Stats] Failed to unmarshal stats batch: %v", err)
		return
	}

	if batch.RoomID != roomID || batch.ReporterID != userID {
		log.Printf("[Stats] Stats batch room/user mismatch: client=%s/%s, batch=%s/%s",
			roomID, userID, batch.RoomID, batch.ReporterID)
		return
	}

	if !c.hub.IsStatsEnabled(roomID) {
		return
	}

	batch.Timestamp = time.Now().UnixMilli()

	c.hub.mu.Lock()
	roomData, ok := c.hub.statsRoomData[roomID]
	if !ok {
		roomData = make(map[string]models.ClientStatsBatch)
		c.hub.statsRoomData[roomID] = roomData
	}

	roomData[userID] = batch
	c.hub.mu.Unlock()
}

func (h *Hub) CleanupRoomStats(roomID string) {
	h.mu.Lock()
	delete(h.statsEnabledRooms, roomID)
	delete(h.statsRoomData, roomID)
	h.mu.Unlock()
	log.Printf("[Stats] Cleaned up stats data for room %s", roomID)
}

func (c *Client) handleRequestStatsState(data interface{}) {
	c.mu.RLock()
	userID := c.userID
	roomID := c.roomID
	c.mu.RUnlock()
	if roomID == "" || c.hub.roomService == nil || !c.hub.roomService.IsUserInRoom(roomID, userID) {
		return
	}

	if c.hub.IsStatsEnabled(roomID) {
		msg := models.WebSocketMessage{
			Type: "enable_stats_collection",
			Data: models.EnableStatsCommand{
				RoomID:     roomID,
				Action:     "enable",
				IntervalMs: defaultStatsIntervalMs,
			},
		}
		c.send <- marshalMessage(msg)
	}
}
