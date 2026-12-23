package chatstore

import (
	"context"
	"time"
)

// statsScanTimeout bounds one ScanStats run over the whole index.
const statsScanTimeout = 5 * time.Minute

// StatsMessage is what usage statistics may know about a message: who, where
// and when, never its text.
type StatsMessage struct {
	RoomID      string     `json:"room_id"`
	SenderID    string     `json:"sender_id"`
	CreatedAtTS int64      `json:"created_at_ts"`
	Reactions   []Reaction `json:"reactions"`
	GIF         *GIF       `json:"gif"`
}

// statsFields are the document fields ScanStats asks for (no content).
var statsFields = []string{"room_id", "sender_id", "created_at_ts", "reactions", "gif"}

// ScanStats calls fn for every non-deleted message created in [from, to)
// (unix ms). Rooms are not filtered: direct messages are included, so the
// caller must skip rooms it has no business counting.
func (s *Service) ScanStats(ctx context.Context, from, to int64, fn func(StatsMessage)) error {
	if !s.ready.Load() {
		return ErrUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, statsScanTimeout)
	defer cancel()
	return engineErr(s.eng.ScanStats(ctx, from, to, fn))
}
