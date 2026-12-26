package wrapped

import (
	"cmp"
	"slices"
	"time"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatstore"
)

// statsVersion is Stats.V. Bump it when a field changes meaning, so later
// years can still read old rows.
const statsVersion = 1

// minCall is the shortest stay that counts as joining a call or as being
// active on a day: shorter rows are mostly reconnect noise.
const minCall = time.Minute

// slotSeconds is the resolution of Chat.Slots. Half an hour keeps local days
// exact in zones with half-hour offsets.
const slotSeconds = 1800

// Stats is the stored summary of one user's year (wrapped_stats.stats). It
// holds nothing that depends on a time zone: View derives days and hours
// from Calls and Slots in the viewer's zone.
type Stats struct {
	V int `json:"v"`
	// Since is when the server's call history starts (unix seconds, 0 = no
	// calls at all), so the summary doesn't claim to cover the whole year.
	Since int64  `json:"since"`
	Voice *Voice `json:"voice,omitempty"`
	Files int    `json:"files"`
	// Chat is nil until Meilisearch was scanned at least once.
	Chat *Chat `json:"chat,omitempty"`
}

// Voice is a user's time in calls.
type Voice struct {
	Seconds int64 `json:"seconds"`
	// CompanySeconds is the part with somebody else in the same room.
	CompanySeconds int64 `json:"company_seconds"`
	Joins          int   `json:"joins"`
	// Calls are [start, end] in unix seconds: sorted, never overlapping.
	Calls [][2]int64 `json:"calls"`
	// The room with the most time; the name as it was when computed.
	RoomID      string `json:"room_id,omitempty"`
	RoomName    string `json:"room_name,omitempty"`
	RoomSeconds int64  `json:"room_seconds,omitempty"`
}

// Chat is a user's activity in text channels (direct messages left out).
type Chat struct {
	Messages int `json:"messages"`
	GIFs     int `json:"gifs"`
	// Slots are [unix time / slotSeconds, messages sent], sorted.
	Slots             [][2]int64 `json:"slots"`
	ReactionsGiven    int        `json:"reactions_given"`
	ReactionsReceived int        `json:"reactions_received"`
	// Emojis the user reacted with, most used first.
	Emojis []EmojiCount `json:"emojis"`
}

// EmojiCount is one reaction emoji (chatstore.Reaction.Emoji) and its uses.
type EmojiCount struct {
	Emoji string `json:"emoji"`
	Count int    `json:"count"`
}

type span = [2]int64

// merge sorts spans and joins the ones that overlap or touch.
func merge(in []span) []span {
	in = slices.Clone(in)
	slices.SortFunc(in, func(a, b span) int { return cmp.Compare(a[0], b[0]) })
	out := make([]span, 0, len(in))
	for _, s := range in {
		if n := len(out); n > 0 && s[0] <= out[n-1][1] {
			out[n-1][1] = max(out[n-1][1], s[1])
		} else {
			out = append(out, s)
		}
	}
	return out
}

func total(spans []span) (sum int64) {
	for _, s := range spans {
		sum += s[1] - s[0]
	}
	return sum
}

// overlap returns the parts that two merged lists share.
func overlap(a, b []span) []span {
	var out []span
	for i, j := 0, 0; i < len(a) && j < len(b); {
		if from, to := max(a[i][0], b[j][0]), min(a[i][1], b[j][1]); from < to {
			out = append(out, span{from, to})
		}
		if a[i][1] < b[j][1] {
			i++
		} else {
			j++
		}
	}
	return out
}

// computeVoice builds the voice part for every user in sessions, cut to
// [from, to). skip leaves a user out entirely (bots are no company).
func computeVoice(sessions []*models.UserSession, from, to time.Time, skip func(userID string) bool, roomName func(roomID string) string) (byUser map[string]*Voice, since int64) {
	byUser = map[string]*Voice{}
	perRoom := map[string]map[string][]span{} // room -> user -> spans
	for _, s := range sessions {
		start, end := max(s.FirstSeen.Unix(), from.Unix()), min(s.LastSeen.Unix(), to.Unix())
		if end <= start || skip(s.UserID) {
			continue
		}
		if since == 0 || start < since {
			since = start
		}
		v := byUser[s.UserID]
		if v == nil {
			v = &Voice{}
			byUser[s.UserID] = v
		}
		if end-start >= int64(minCall/time.Second) {
			v.Joins++
		}
		v.Calls = append(v.Calls, span{start, end})
		if perRoom[s.RoomID] == nil {
			perRoom[s.RoomID] = map[string][]span{}
		}
		perRoom[s.RoomID][s.UserID] = append(perRoom[s.RoomID][s.UserID], span{start, end})
	}

	company := map[string][]span{}
	for roomID, users := range perRoom {
		for userID := range users {
			users[userID] = merge(users[userID])
		}
		for userID, own := range users {
			var others []span
			for other, spans := range users {
				if other != userID {
					others = append(others, spans...)
				}
			}
			company[userID] = append(company[userID], overlap(own, merge(others))...)
			v, secs := byUser[userID], total(own)
			// Ties go to the smaller id, so the result doesn't flip between starts.
			if secs > v.RoomSeconds || (secs == v.RoomSeconds && roomID < v.RoomID) {
				v.RoomID, v.RoomName, v.RoomSeconds = roomID, roomName(roomID), secs
			}
		}
	}
	for userID, v := range byUser {
		v.Calls = merge(v.Calls)
		v.Seconds = total(v.Calls)
		v.CompanySeconds = total(merge(company[userID]))
	}
	return byUser, since
}

// chatCounter collects the chat part while messages are scanned.
type chatCounter struct {
	countRoom func(roomID string) bool
	byUser    map[string]*Chat
	slots     map[string]map[int64]int64
	emojis    map[string]map[string]int
}

func newChatCounter(countRoom func(roomID string) bool) *chatCounter {
	return &chatCounter{
		countRoom: countRoom, byUser: map[string]*Chat{},
		slots: map[string]map[int64]int64{}, emojis: map[string]map[string]int{},
	}
}

func (c *chatCounter) user(id string) *Chat {
	if c.byUser[id] == nil {
		c.byUser[id] = &Chat{}
		c.slots[id] = map[int64]int64{}
		c.emojis[id] = map[string]int{}
	}
	return c.byUser[id]
}

func (c *chatCounter) add(m chatstore.StatsMessage) {
	if !c.countRoom(m.RoomID) {
		return
	}
	// A webhook is nobody's: only the reactions to its messages count.
	sender := &Chat{}
	if !chatstore.IsWebhookSender(m.SenderID) {
		sender = c.user(m.SenderID)
		c.slots[m.SenderID][m.CreatedAtTS/1000/slotSeconds]++
	}
	sender.Messages++
	if m.GIF != nil {
		sender.GIFs++
	}
	for _, r := range m.Reactions {
		for _, userID := range r.UserIDs {
			c.user(userID).ReactionsGiven++
			c.emojis[userID][r.Emoji]++
			if userID != m.SenderID {
				sender.ReactionsReceived++
			}
		}
	}
}

func (c *chatCounter) result() map[string]*Chat {
	for id, chat := range c.byUser {
		chat.Slots = make([][2]int64, 0, len(c.slots[id]))
		for slot, n := range c.slots[id] {
			chat.Slots = append(chat.Slots, [2]int64{slot, n})
		}
		slices.SortFunc(chat.Slots, func(a, b [2]int64) int { return cmp.Compare(a[0], b[0]) })
		chat.Emojis = make([]EmojiCount, 0, len(c.emojis[id]))
		for emoji, n := range c.emojis[id] {
			chat.Emojis = append(chat.Emojis, EmojiCount{Emoji: emoji, Count: n})
		}
		slices.SortFunc(chat.Emojis, func(a, b EmojiCount) int {
			return cmp.Or(cmp.Compare(b.Count, a.Count), cmp.Compare(a.Emoji, b.Emoji))
		})
	}
	return c.byUser
}
