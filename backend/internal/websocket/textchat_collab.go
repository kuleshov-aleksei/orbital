package websocket

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"sync"
	"time"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatactions"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatstore"
)

// Live co-editing of community posts (docs/specs/CHAT_SYSTEM.md §7.19).
//
// Clients edit a Yjs document; the hub never parses it. It relays the
// opaque updates (base64) between the participants of a message and keeps
// enough of them for a late joiner to catch up:
//   - the latest full state each user sent with a commit, and
//   - the updates received in the last collabRecentWindow.
//
// Yjs updates are idempotent and commutative, so overlap is harmless. A
// commit's state is also relayed to the other participants, which heals an
// update a full send buffer dropped.
//
// The first joiner of an empty session seeds the document from the stored
// text; everyone else waits for that seed, so the text is never inserted
// twice.

const (
	// collabMaxUpdate bounds one update (decoded bytes).
	collabMaxUpdate = 64 * 1024
	// collabMaxLog bounds what a session keeps; past it the sender is asked
	// to commit, which compacts the log.
	collabMaxLog = 1024 * 1024
	// collabRecentWindow: updates kept after a commit.
	collabRecentWindow = 10 * time.Second
	// collabUpdateLimit/Window rate limit updates per user and message.
	collabUpdateLimit  = 60
	collabUpdateWindow = 5 * time.Second
)

type collabUpdate struct {
	data string // base64, as received
	size int
	at   time.Time
}

type collabSession struct {
	// id names this session's document lineage: a client whose document
	// came from another session must not merge it (it would duplicate the
	// text) and starts from this session's state instead.
	id        string
	messageID string
	roomID    string
	// content is the stored text when the session started (the seed).
	content string
	// participants: client -> user id.
	participants map[*Client]string
	// seeder is the client asked to seed an empty document; nil once the
	// seed (or any state) arrived.
	seeder *Client
	seeded bool
	// states: the latest full state per user (from commits).
	states map[string]collabUpdate
	recent []collabUpdate
	// contributors sent updates since the last commit, in order.
	contributors []string
	// text is the stored text after the last commit; botText is the one bots
	// know. They hear about a session's edits once, when it ends.
	text, botText string
}

func (s *collabSession) logBytes() int {
	n := 0
	for _, u := range s.states {
		n += u.size
	}
	for _, u := range s.recent {
		n += u.size
	}
	return n
}

func (s *collabSession) log() []string {
	out := make([]string, 0, len(s.states)+len(s.recent))
	for _, u := range s.states {
		out = append(out, u.data)
	}
	for _, u := range s.recent {
		out = append(out, u.data)
	}
	return out
}

func (s *collabSession) userIDs() []string {
	seen := map[string]bool{}
	out := make([]string, 0, len(s.participants))
	for _, id := range s.participants {
		if !seen[id] {
			seen[id] = true
			out = append(out, id)
		}
	}
	return out
}

// collabRegistry holds the open sessions. The zero value is ready to use.
type collabRegistry struct {
	mu       sync.Mutex
	sessions map[string]*collabSession
}

func (h *Hub) collabActive(messageID string) bool {
	h.collab.mu.Lock()
	defer h.collab.mu.Unlock()
	return h.collab.sessions[messageID] != nil
}

func (h *Hub) sendCollab(c *Client, typ string, data map[string]any) {
	h.trySend(c, marshalMessage(models.WebSocketMessage{Type: typ, Data: data}))
}

// broadcastParticipantsLocked tells every participant who is editing.
func (h *Hub) broadcastParticipantsLocked(s *collabSession) {
	data := marshalMessage(models.WebSocketMessage{
		Type: "text_collab_participants",
		Data: map[string]any{"message_id": s.messageID, "user_ids": s.userIDs()},
	})
	for p := range s.participants {
		h.trySend(p, data)
	}
}

type textCollabRequest struct {
	MessageID string `json:"message_id"`
	Update    string `json:"update"`
	Content   string `json:"content"`
	State     string `json:"state"`
}

// collabMessage loads a message the client may edit live, answering with
// an error otherwise.
func (c *Client) collabMessage(messageID, action string) (*chatstore.Message, bool) {
	actions := c.hub.chatActions()
	msg, err := actions.Get(context.Background(), c.permSubject(), messageID)
	if err != nil {
		c.refuse(err, refusal{messageID: messageID})
		return nil, false
	}
	if !msg.Community || !actions.CanEdit(c.permSubject(), msg) {
		sendPermissionDenied(c, action, msg.RoomID)
		c.sendTextError(textErrForbidden, "You can't edit this post", "", messageID)
		return nil, false
	}
	return msg, true
}

func (c *Client) decodeCollab(data interface{}) (textCollabRequest, bool) {
	var req textCollabRequest
	if err := decodeData(data, &req); err != nil || c.identity() == "" || req.MessageID == "" {
		return req, false
	}
	if c.hub.chatActions() == nil {
		c.refuse(chatactions.ErrUnavailable, refusal{messageID: req.MessageID})
		return req, false
	}
	return req, true
}

// handleTextCollabJoin opens (or joins) the live session of a community
// post and answers with text_collab_state.
func (c *Client) handleTextCollabJoin(data interface{}) {
	req, ok := c.decodeCollab(data)
	if !ok {
		return
	}
	msg, ok := c.collabMessage(req.MessageID, "text_collab_join")
	if !ok {
		return
	}
	h := c.hub
	h.collab.mu.Lock()
	defer h.collab.mu.Unlock()
	if h.collab.sessions == nil {
		h.collab.sessions = map[string]*collabSession{}
	}
	s := h.collab.sessions[msg.ID]
	if s == nil {
		s = &collabSession{
			id: newCollabSessionID(), messageID: msg.ID, roomID: msg.RoomID, content: msg.Content,
			text: msg.Content, botText: msg.Content,
			participants: map[*Client]string{}, states: map[string]collabUpdate{},
		}
		h.collab.sessions[msg.ID] = s
	}
	s.participants[c] = c.identity()
	seed := false
	if !s.seeded && (s.seeder == nil || s.seeder == c) {
		s.seeder = c
		seed = true
	}
	// seeded false (and seed false): the seed is on its way; the client
	// stays read-only until the first relayed update brings it.
	h.sendCollab(c, "text_collab_state", map[string]any{
		"message_id": msg.ID, "session_id": s.id, "updates": s.log(), "seed": seed, "seeded": s.seeded,
		// The stored text now (fresher than the client's copy after a
		// disconnect); a seeder seeds from it.
		"content": msg.Content,
	})
	h.broadcastParticipantsLocked(s)
}

// sendNotSeeded refuses a change made before the document was seeded: it
// can't contain the post's text, so storing it would drop that text.
func (c *Client) sendNotSeeded(messageID string) {
	c.sendTextError(textErrInvalid, "The post is still loading, try again in a moment", "", messageID)
}

// handleTextCollabUpdate relays one Yjs update to the other participants.
func (c *Client) handleTextCollabUpdate(data interface{}) {
	req, ok := c.decodeCollab(data)
	if !ok || req.Update == "" {
		return
	}
	size := base64.StdEncoding.DecodedLen(len(req.Update))
	if size > collabMaxUpdate {
		c.sendTextError(textErrInvalid, "Edit too large", "", req.MessageID)
		return
	}
	userID := c.identity()
	allowed, _ := c.hub.textLimiter.Allow("collab|"+userID+"|"+req.MessageID, collabUpdateLimit, collabUpdateWindow)
	h := c.hub
	h.collab.mu.Lock()
	defer h.collab.mu.Unlock()
	s := h.collab.sessions[req.MessageID]
	if s == nil || s.participants[c] == "" {
		c.hub.trySend(c, collabClosedMessage(req.MessageID, "not_joined"))
		return
	}
	if !s.seeded && s.seeder != c {
		c.sendNotSeeded(req.MessageID)
		return
	}
	// The seed is the stored text, not an edit: it credits nobody and is
	// never refused (the waiting editors need it).
	isSeed := !s.seeded && s.seeder == c
	if isSeed {
		s.seeded, s.seeder = true, nil
	} else {
		if !containsString(s.contributors, userID) {
			s.contributors = append(s.contributors, userID)
		}
		if !allowed || s.logBytes()+size > collabMaxLog {
			// Not relayed, but the client still has the change: its commit
			// carries it (and compacts the log).
			h.sendCollab(c, "text_collab_commit_needed", map[string]any{"message_id": req.MessageID})
			return
		}
	}
	s.recent = append(s.recent, collabUpdate{data: req.Update, size: size, at: time.Now()})
	relay := marshalMessage(models.WebSocketMessage{
		Type: "text_collab_update",
		Data: map[string]any{"message_id": req.MessageID, "update": req.Update, "user_id": userID},
	})
	for p := range s.participants {
		if p != c {
			h.trySend(p, relay)
		}
	}
}

// handleTextCollabCommit stores the session's text (sent by a participant
// together with its full Yjs state) and credits the contributors.
func (c *Client) handleTextCollabCommit(data interface{}) {
	req, ok := c.decodeCollab(data)
	if !ok {
		return
	}
	if _, ok := c.collabMessage(req.MessageID, "text_collab_commit"); !ok {
		return
	}
	h := c.hub
	stateSize := base64.StdEncoding.DecodedLen(len(req.State))
	if stateSize > collabMaxLog/2 {
		c.sendTextError(textErrInvalid, "Edit too large", "", req.MessageID)
		return
	}

	h.collab.mu.Lock()
	s := h.collab.sessions[req.MessageID]
	if s == nil || s.participants[c] == "" {
		h.collab.mu.Unlock()
		c.hub.trySend(c, collabClosedMessage(req.MessageID, "not_joined"))
		return
	}
	if !s.seeded {
		h.collab.mu.Unlock()
		c.sendNotSeeded(req.MessageID)
		return
	}
	session := s
	contributors := append([]string{}, s.contributors...)
	h.collab.mu.Unlock()

	ended := false
	err := h.chatActions().CommitLiveEdit(context.Background(), req.MessageID, req.Content, contributors, func(msg *chatstore.Message) {
		ended = h.collabStored(c, session, req, stateSize, contributors, msg.Content)
	})
	if err != nil {
		c.refuse(err, refusal{messageID: req.MessageID})
		return
	}
	if ended {
		h.tellBotsCollabEdited(session)
	}
}

// collabStored records a stored commit in its session, relays the state to
// the other participants and acknowledges it. True when everyone left while
// the text was being stored.
func (h *Hub) collabStored(c *Client, session *collabSession, req textCollabRequest, stateSize int, contributors []string, text string) (ended bool) {
	userID := c.identity()
	h.collab.mu.Lock()
	defer h.collab.mu.Unlock()
	session.text = text
	ended = h.collab.sessions[req.MessageID] != session
	if s := h.collab.sessions[req.MessageID]; s != nil {
		// Only those credited are cleared: updates that raced the commit
		// keep their author for the next one.
		kept := s.contributors[:0]
		for _, id := range s.contributors {
			if !containsString(contributors, id) {
				kept = append(kept, id)
			}
		}
		s.contributors = kept
		if req.State != "" {
			now := time.Now()
			s.states[userID] = collabUpdate{data: req.State, size: stateSize, at: now}
			s.seeded, s.seeder = true, nil
			recent := s.recent[:0]
			for _, u := range s.recent {
				if now.Sub(u.at) < collabRecentWindow {
					recent = append(recent, u)
				}
			}
			s.recent = recent
			relay := marshalMessage(models.WebSocketMessage{
				Type: "text_collab_update",
				Data: map[string]any{"message_id": req.MessageID, "update": req.State, "user_id": userID},
			})
			for p := range s.participants {
				if p != c {
					h.trySend(p, relay)
				}
			}
		}
		h.sendCollab(c, "text_collab_committed", map[string]any{"message_id": req.MessageID})
	}
	return ended
}

// handleTextCollabLeave ends the client's part in a session.
func (c *Client) handleTextCollabLeave(data interface{}) {
	var req textCollabRequest
	if err := decodeData(data, &req); err != nil || req.MessageID == "" {
		return
	}
	h := c.hub
	h.collab.mu.Lock()
	s := h.collab.sessions[req.MessageID]
	ended := s != nil && h.leaveCollabLocked(s, c)
	h.collab.mu.Unlock()
	if ended {
		h.tellBotsCollabEdited(s)
	}
}

// leaveCollabAll drops a closed socket from every session.
func (h *Hub) leaveCollabAll(c *Client) {
	var ended []*collabSession
	h.collab.mu.Lock()
	for _, s := range h.collab.sessions {
		if h.leaveCollabLocked(s, c) {
			ended = append(ended, s)
		}
	}
	h.collab.mu.Unlock()
	for _, s := range ended {
		h.tellBotsCollabEdited(s)
	}
}

// tellBotsCollabEdited sends bots the text a finished session left, unless
// it is the one they know. A deleted post was already reported as deleted.
// Must not be called with collab.mu held.
func (h *Hub) tellBotsCollabEdited(s *collabSession) {
	h.collab.mu.Lock()
	edited := s.text != s.botText
	s.botText = s.text
	h.collab.mu.Unlock()
	if edited {
		h.chatActions().LiveEditEnded(context.Background(), s.messageID)
	}
}

// leaveCollabLocked removes a participant and reports whether that ended
// the session; the caller then calls tellBotsCollabEdited without the lock.
func (h *Hub) leaveCollabLocked(s *collabSession, c *Client) bool {
	if _, ok := s.participants[c]; !ok {
		return false
	}
	userID := s.participants[c]
	delete(s.participants, c)
	if len(s.participants) == 0 {
		// The next join seeds again from the stored text.
		delete(h.collab.sessions, s.messageID)
		return true
	}
	if s.seeder == c && !s.seeded {
		// The seeder left before seeding: hand it to someone still waiting.
		for p := range s.participants {
			s.seeder = p
			h.sendCollab(p, "text_collab_state", map[string]any{
				"message_id": s.messageID, "session_id": s.id, "updates": []string{},
				"seed": true, "seeded": false, "content": s.content,
			})
			break
		}
	}
	if containsString(s.contributors, userID) && !s.hasUser(userID) {
		// They typed and left before saving: the others' documents hold
		// the change, so one of them saves it (commits are idempotent).
		data := marshalMessage(models.WebSocketMessage{
			Type: "text_collab_commit_needed", Data: map[string]any{"message_id": s.messageID},
		})
		for p := range s.participants {
			h.trySend(p, data)
		}
	}
	h.broadcastParticipantsLocked(s)
	return false
}

func (s *collabSession) hasUser(userID string) bool {
	for _, id := range s.participants {
		if id == userID {
			return true
		}
	}
	return false
}

func newCollabSessionID() string {
	b := make([]byte, 9)
	_, _ = rand.Read(b)
	return base64.RawURLEncoding.EncodeToString(b)
}

// closeCollab ends a session for everyone (post deleted or no longer a
// community post).
func (h *Hub) closeCollab(messageID, reason string) {
	h.collab.mu.Lock()
	s := h.collab.sessions[messageID]
	if s == nil {
		h.collab.mu.Unlock()
		return
	}
	data := collabClosedMessage(messageID, reason)
	for p := range s.participants {
		h.trySend(p, data)
	}
	delete(h.collab.sessions, messageID)
	h.collab.mu.Unlock()
	h.tellBotsCollabEdited(s)
}

// revalidateCollab removes participants of one session (or of all, with
// messageID "") who may no longer edit, e.g. after a grant was revoked or a
// role or channel permission changed.
func (h *Hub) revalidateCollab(messageID string) {
	tc := h.textChatService()
	if tc == nil {
		return
	}
	h.collab.mu.Lock()
	ids := make([]string, 0, len(h.collab.sessions))
	for id := range h.collab.sessions {
		if messageID == "" || id == messageID {
			ids = append(ids, id)
		}
	}
	h.collab.mu.Unlock()
	for _, id := range ids {
		msg, err := tc.Store.Get(context.Background(), id)
		if errors.Is(err, chatstore.ErrNotFound) {
			h.closeCollab(id, "deleted")
			continue
		}
		if err != nil {
			continue // store unavailable: keep the session
		}
		if !msg.Community {
			h.closeCollab(id, "not_community")
			continue
		}
		h.collab.mu.Lock()
		s, ended := h.collab.sessions[id], false
		if s != nil {
			for p := range s.participants {
				// CanEdit takes no hub locks besides permissions.
				if !h.chatActions().CanEdit(p.permSubject(), msg) {
					h.trySend(p, collabClosedMessage(id, "access_revoked"))
					ended = h.leaveCollabLocked(s, p) || ended
				}
			}
		}
		h.collab.mu.Unlock()
		if ended {
			h.tellBotsCollabEdited(s)
		}
	}
}

// collabClosedMessage tells a participant their session ended.
func collabClosedMessage(messageID, reason string) []byte {
	return marshalMessage(models.WebSocketMessage{
		Type: "text_collab_closed",
		Data: map[string]string{"message_id": messageID, "reason": reason},
	})
}
