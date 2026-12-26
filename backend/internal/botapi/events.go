package botapi

import (
	"slices"
	"sync"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/permissions"
	"github.com/kuleshov-aleksei/orbital/internal/service"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatstore"
	"github.com/kuleshov-aleksei/orbital/internal/websocket"
)

// Message events. The message actions module (chatactions.BotEvents) decides
// which bots a new message pings; the gateway delivers to connected bots
// with the pings intent. message_update and message_delete reach a bot
// only for messages it received as a ping on this connection, or wrote.
// Nothing is kept for an offline bot: missed events are lost.

// rememberedPings caps the message ids remembered per connection.
const rememberedPings = 2000

// pingMemory remembers the latest pinged message ids of a connection.
type pingMemory struct {
	mu    sync.Mutex
	ids   map[string]bool
	order []string
}

func (m *pingMemory) add(id string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.ids == nil {
		m.ids = make(map[string]bool)
	}
	if m.ids[id] {
		return
	}
	m.ids[id] = true
	m.order = append(m.order, id)
	if len(m.order) > rememberedPings {
		delete(m.ids, m.order[0])
		m.order = m.order[1:]
	}
}

func (m *pingMemory) has(id string) bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.ids[id]
}

// SetUsers sets how message authors are looked up (a live user or nil).
func (g *Gateway) SetUsers(lookup func(userID string) *models.User) {
	g.mu.Lock()
	g.users = lookup
	g.mu.Unlock()
}

func (g *Gateway) userLookup() func(string) *models.User {
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.users
}

// publicUser turns an account into the bot API's User.
func publicUser(id string, lookup func(string) *models.User) User {
	if id == chatstore.SystemSenderID {
		return User{ID: id, Name: "System"}
	}
	if lookup != nil {
		if u := lookup(id); u != nil {
			return User{ID: u.ID, Name: u.Nickname, AvatarURL: u.AvatarURL, IsBot: u.IsBot}
		}
	}
	return User{ID: id, Name: "Deleted user"}
}

// MessageFor converts a stored message to the bot API's Message as the
// viewer (a bot) sees it: its own poll view and reactions.
func MessageFor(msg *chatstore.Message, viewerID string, lookup func(string) *models.User) Message {
	pub := msg.PublicFor(viewerID)
	out := Message{
		ID: pub.ID, RoomID: pub.RoomID, Author: publicUser(pub.SenderID, lookup),
		Content: pub.Content, CreatedAtTS: pub.CreatedAtTS, EditedAtTS: pub.EditedAtTS,
		ReplyToID: pub.ReplyToID, MentionUserIDs: nonNil(pub.MentionUserIDs),
		MentionRoleIDs: nonNil(pub.MentionRoleIDs), Attachments: []Attachment{},
		Reactions: []Reaction{}, Pinned: pub.Pinned,
	}
	if w := pub.Webhook; w != nil {
		out.Author = User{ID: pub.SenderID, Name: w.Name, AvatarURL: w.AvatarURL}
	}
	if i := pub.Interaction; i != nil {
		out.Interaction = &MessageInteraction{Command: i.Command, UserID: i.UserID}
	}
	out.Components = componentsOut(pub.Components)
	for _, a := range pub.Attachments {
		out.Attachments = append(out.Attachments, Attachment{
			ID: a.ID, Kind: a.Kind, Mime: a.Mime, Size: a.Size, Filename: a.Filename,
			Width: a.Width, Height: a.Height, DurationMS: a.DurationMS, Spoiler: a.Spoiler, Removed: a.Removed,
		})
	}
	for _, r := range pub.Reactions {
		out.Reactions = append(out.Reactions, Reaction{Emoji: r.Emoji, Count: len(r.UserIDs), Me: slices.Contains(r.UserIDs, viewerID)})
	}
	if p := pub.Poll; p != nil {
		poll := &Poll{Question: p.Question, Options: []PollOption{}, Multiple: p.Multiple, Anonymous: p.Anonymous,
			AllowChange: p.AllowChange, ClosesAtTS: p.ClosesAtTS, Closed: p.Closed, VoterCount: p.VoterCount}
		for _, o := range p.Options {
			poll.Options = append(poll.Options, PollOption{ID: o.ID, Text: o.Text, Count: o.Count, UserIDs: o.UserIDs})
		}
		out.Poll = poll
	}
	return out
}

func nonNil(s []string) []string {
	if s == nil {
		return []string{}
	}
	return s
}

func (c *conn) hasIntent(intent string) bool {
	c.intentsMu.RLock()
	defer c.intentsMu.RUnlock()
	return slices.Contains(c.intents, intent)
}

// canView re-checks that the bot still sees the room.
func (g *Gateway) canView(c *conn, roomID string) bool {
	return g.perms == nil || g.perms.CanInRoom(service.SubjectFromUser(c.user), roomID, permissions.ViewRoom)
}

// MessagePing delivers a new message that pings a bot (chatactions.BotEvents).
func (g *Gateway) MessagePing(botID, reason string, msg *chatstore.Message) {
	c := g.get(botID)
	if c == nil || !c.hasIntent(models.BotIntentPings) {
		return
	}
	c.pings.add(msg.ID)
	c.dispatch(EventMessageCreate, MessageCreate{Message: MessageFor(msg, botID, g.userLookup()), PingReason: reason})
}

// followers are the connected bots that get updates of a message: those it
// pinged on this connection, and its author.
func (g *Gateway) followers(msg *chatstore.Message) []*conn {
	g.mu.Lock()
	conns := make([]*conn, 0, len(g.conns))
	for _, c := range g.conns {
		conns = append(conns, c)
	}
	g.mu.Unlock()
	out := conns[:0]
	for _, c := range conns {
		if !c.hasIntent(models.BotIntentPings) {
			continue
		}
		if (c.botID == msg.SenderID || c.pings.has(msg.ID)) && g.canView(c, msg.RoomID) {
			out = append(out, c)
		}
	}
	return out
}

// MessageUpdated sends message_update (chatactions.BotEvents).
func (g *Gateway) MessageUpdated(msg *chatstore.Message) {
	lookup := g.userLookup()
	for _, c := range g.followers(msg) {
		c.dispatch(EventMessageUpdate, MessageFor(msg, c.botID, lookup))
	}
}

// MessageDeleted sends message_delete (chatactions.BotEvents).
func (g *Gateway) MessageDeleted(msg *chatstore.Message) {
	for _, c := range g.followers(msg) {
		c.dispatch(EventMessageDelete, MessageDelete{ID: msg.ID, RoomID: msg.RoomID})
	}
}

// InteractionCreate delivers a new interaction to its bot
// (websocket.BotInteractions). False when the bot is offline, lacks the
// interactions intent or can't view the channel: the user is then told the
// bot didn't respond.
func (g *Gateway) InteractionCreate(ev *websocket.InteractionEvent) bool {
	c := g.get(ev.BotID)
	if c == nil || !c.hasIntent(models.BotIntentInteractions) || !g.canView(c, ev.RoomID) {
		return false
	}
	opts := make([]InteractionOption, 0, len(ev.Options))
	for _, o := range ev.Options {
		opts = append(opts, InteractionOption{Name: o.Name, Type: o.Type, Value: o.Value})
	}
	lookup := g.userLookup()
	out := Interaction{
		ID: ev.ID, Token: ev.Token, Type: ev.Type, RoomID: ev.RoomID,
		User: publicUser(ev.UserID, lookup), Command: ev.Command, Options: opts,
		CreatedAtTS: ev.CreatedAt.UnixMilli(),
		MessageID:   ev.MessageID, MessageEphemeral: ev.MessageEphemeral, CustomID: ev.CustomID, Values: ev.Values,
	}
	if ev.Message != nil {
		m := MessageFor(ev.Message, ev.BotID, lookup)
		out.Message = &m
	}
	return c.dispatch(EventInteractionCreate, out)
}
