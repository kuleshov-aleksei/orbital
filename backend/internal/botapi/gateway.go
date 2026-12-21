package botapi

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/permissions"
	"github.com/kuleshov-aleksei/orbital/internal/service"
)

// Gateway timings and limits.
const (
	DefaultHeartbeatInterval = 15 * time.Second
	identifyTimeout          = 10 * time.Second
	identifyCooldown         = 5 * time.Second
	// maxBotFrameBytes limits frames from bots. Frames to bots may be
	// larger (ready carries every command): up to MaxServerFrameBytes.
	maxBotFrameBytes = 16 << 10
	sendBuffer       = 256
	writeTimeout     = 10 * time.Second
	// MaxServerFrameBytes is the documented ceiling of a frame the server
	// sends (llms.txt): 1 MiB of commands, up to 6× after JSON escaping,
	// plus the rooms and roles of ready.
	MaxServerFrameBytes = 8 << 20
	touchOnlineEvery    = time.Minute
)

// Presence shows connected bots as online (websocket.Hub).
type Presence interface {
	BotConnected(user *models.User)
	BotHeartbeat(botID string)
	BotDisconnected(user *models.User)
}

// Bots is what the gateway needs from the bot service.
type Bots interface {
	Authenticate(token string) (*models.Bot, *models.User, error)
	Lookup(botID string) (*models.Bot, *models.User, error)
	TouchOnline(botID string)
	Commands(botID string) ([]models.BotCommand, error)
	SetCommands(botID string, cmds []models.BotCommand) ([]models.BotCommand, error)
}

// Rooms lists rooms (service.RoomService).
type Rooms interface {
	GetRooms() []models.Room
	GetRoom(roomID string) (*models.Room, bool)
}

// Gateway serves GET /api/bot/v1/gateway: one connection per bot, events
// out, heartbeats in.
type Gateway struct {
	bots     Bots
	perms    *service.PermissionService
	rooms    Rooms
	presence Presence

	heartbeat       time.Duration
	identifyTimeout time.Duration
	now             func() time.Time
	upgrader        websocket.Upgrader

	mu           sync.Mutex
	conns        map[string]*conn     // bot id -> its live connection
	lastIdentify map[string]time.Time // bot id -> last identify (rate limit)
	// users looks up message authors (SetUsers); nil names them by id.
	users func(userID string) *models.User

	membersState
}

// NewGateway creates the gateway. presence may be nil (tests).
func NewGateway(bots Bots, perms *service.PermissionService, rooms Rooms, presence Presence) *Gateway {
	return &Gateway{
		bots: bots, perms: perms, rooms: rooms, presence: presence,
		heartbeat: DefaultHeartbeatInterval, identifyTimeout: identifyTimeout, now: time.Now,
		// Bots are not browsers: there is no cookie or ambient credential
		// to protect, every connection must present its token.
		upgrader:     websocket.Upgrader{CheckOrigin: func(*http.Request) bool { return true }},
		conns:        make(map[string]*conn),
		lastIdentify: make(map[string]time.Time),
	}
}

// SetTimings changes the heartbeat interval and identify timeout (tests).
func (g *Gateway) SetTimings(heartbeat, identify time.Duration) {
	g.heartbeat, g.identifyTimeout = heartbeat, identify
}

// conn is one bot connection.
type conn struct {
	g         *Gateway
	ws        *websocket.Conn
	send      chan []byte
	done      chan struct{}
	closeOnce sync.Once

	botID     string
	user      *models.User
	sessionID string

	// intents shrink live when the super admin takes one away.
	intentsMu sync.RWMutex
	intents   []string

	// rooms the bot could view at the last sync (server_events.go).
	roomsMu sync.Mutex
	rooms   map[string]Room

	// seqMu guards seq and the dispatches held back until READY is queued
	// (the connection is registered before its READY snapshot is built).
	seqMu     sync.Mutex
	seq       int64
	readySent bool
	pending   [][]byte

	// What the bot last heard about its access (ready or
	// bot_permissions_update), so unchanged access isn't re-sent.
	accessMu    sync.Mutex
	lastPerms   uint64
	lastIntents string

	lastTouch time.Time

	// pings remembers the messages this connection got as pings, for
	// message_update and message_delete (events.go).
	pings pingMemory
}

func (c *conn) frame(f Frame) bool {
	data, ok := c.encodeFrame(f)
	return ok && c.enqueue(data)
}

func (c *conn) encodeFrame(f Frame) ([]byte, bool) {
	data, err := json.Marshal(f)
	if err != nil {
		log.Printf("[BotGateway] Failed to encode %s: %v", f.Op, err)
		return nil, false
	}
	if len(data) > MaxServerFrameBytes {
		// Sent anyway: the documented limit is a promise to bot libraries,
		// and this means a limit elsewhere no longer keeps it.
		log.Printf("[BotGateway] %s %s frame to bot %s is %d bytes, over the documented %d",
			f.Op, f.T, c.botID, len(data), MaxServerFrameBytes)
	}
	return data, true
}

func (c *conn) enqueue(data []byte) bool {
	select {
	case c.send <- data:
		return true
	case <-c.done:
		return false
	default:
		// The bot stopped reading: drop it rather than buffer without end.
		c.closeWith(CloseUnknownError, "send buffer full")
		return false
	}
}

// dispatch sends an event with the next sequence number.
func (c *conn) dispatch(event string, data any) bool {
	c.seqMu.Lock()
	defer c.seqMu.Unlock()
	c.seq++
	f := Frame{Op: OpDispatch, T: event, S: c.seq, D: data}
	if c.readySent {
		return c.frame(f)
	}
	// Before READY: encode now (data may change later) and hold it back.
	enc, ok := c.encodeFrame(f)
	if !ok {
		return false
	}
	if len(c.pending) >= sendBuffer {
		c.closeWith(CloseUnknownError, "send buffer full")
		return false
	}
	c.pending = append(c.pending, enc)
	return true
}

// sendReady queues the READY frame, then the dispatches that came in while
// it was being built, in order.
func (c *conn) sendReady(ready any) {
	c.seqMu.Lock()
	defer c.seqMu.Unlock()
	if !c.frame(Frame{Op: OpReady, D: ready}) {
		c.pending = nil
		return
	}
	c.readySent = true
	for _, data := range c.pending {
		if !c.enqueue(data) {
			break
		}
	}
	c.pending = nil
}

// closeWith sends a close frame with a code and ends the connection. Safe
// from any goroutine and more than once (gorilla allows WriteControl
// concurrently with the writer).
func (c *conn) closeWith(code int, reason string) {
	c.closeOnce.Do(func() {
		msg := websocket.FormatCloseMessage(code, reason)
		_ = c.ws.WriteControl(websocket.CloseMessage, msg, time.Now().Add(time.Second))
		close(c.done)
		_ = c.ws.Close()
	})
}

func (c *conn) writeLoop() {
	for {
		select {
		case data := <-c.send:
			_ = c.ws.SetWriteDeadline(time.Now().Add(writeTimeout))
			if err := c.ws.WriteMessage(websocket.TextMessage, data); err != nil {
				c.closeWith(CloseUnknownError, "write failed")
				return
			}
		case <-c.done:
			return
		}
	}
}

// rejectWith closes a connection that never identified.
func rejectWith(ws *websocket.Conn, code int, reason string) {
	msg := websocket.FormatCloseMessage(code, reason)
	_ = ws.WriteControl(websocket.CloseMessage, msg, time.Now().Add(time.Second))
	_ = ws.Close()
}

func newSessionID() string {
	b := make([]byte, 16)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

// bearerToken reads "Authorization: Bot <token>".
func bearerToken(r *http.Request) string {
	h := strings.TrimSpace(r.Header.Get("Authorization"))
	if len(h) > 4 && strings.EqualFold(h[:4], "bot ") {
		return strings.TrimSpace(h[4:])
	}
	return ""
}

// ServeHTTP upgrades and runs one bot connection.
func (g *Gateway) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	ws, err := g.upgrader.Upgrade(w, r, nil)
	if err != nil {
		return // the upgrader answered
	}
	ws.SetReadLimit(maxBotFrameBytes)

	if v := r.URL.Query().Get("v"); v != "" && v != strconv.Itoa(APIVersion) {
		rejectWith(ws, CloseUnsupportedVersion, "unsupported api version")
		return
	}
	hello, _ := json.Marshal(Frame{Op: OpHello, D: Hello{HeartbeatIntervalMS: int(g.heartbeat / time.Millisecond), APIVersion: APIVersion}})
	_ = ws.SetWriteDeadline(time.Now().Add(writeTimeout))
	if err := ws.WriteMessage(websocket.TextMessage, hello); err != nil {
		_ = ws.Close()
		return
	}

	id, ok := readIdentify(ws, g.identifyTimeout)
	if !ok {
		return
	}
	token := bearerToken(r)
	if token == "" {
		token = id.Token
	}
	bot, user, err := g.bots.Authenticate(token)
	if err != nil {
		if !errors.Is(err, service.ErrBotAuth) {
			log.Printf("[BotGateway] Authentication failed: %v", err)
		}
		rejectWith(ws, CloseAuthFailed, "authentication failed")
		return
	}
	switch bot.Status {
	case models.BotStatusApproved:
	case models.BotStatusSuspended:
		rejectWith(ws, CloseSuspended, "bot is suspended")
		return
	default:
		rejectWith(ws, CloseNotApproved, "bot is not approved")
		return
	}
	intents, ok := grantIntents(id.Intents, bot.ApprovedIntents)
	if !ok {
		rejectWith(ws, CloseInvalidIntents, intentRefusal(id.Intents, bot.ApprovedIntents, bot.RequestedIntents))
		return
	}
	if !g.allowIdentify(bot.UserID) {
		rejectWith(ws, CloseRateLimited, "identify rate limited")
		return
	}

	c := &conn{g: g, ws: ws, send: make(chan []byte, sendBuffer), done: make(chan struct{}),
		botID: bot.UserID, user: user, intents: intents, sessionID: newSessionID(), lastTouch: g.now()}
	g.register(c)
	go c.writeLoop()

	if c.hasIntent(models.BotIntentMembers) {
		g.loadMembers()
	}
	// Under roomsMu, so a room change can't slip between the snapshot and
	// the first sync (syncRooms waits, then diffs against this list).
	c.roomsMu.Lock()
	ready := g.ready(c, bot, user)
	c.lastPerms, c.lastIntents = ready.BotUser.Permissions, strings.Join(bot.ApprovedIntents, ",")
	c.rooms = make(map[string]Room)
	for _, r := range ready.Server.Rooms {
		if r.Type != models.RoomTypeDM {
			c.rooms[r.ID] = r
		}
	}
	c.sendReady(ready)
	c.roomsMu.Unlock()
	if g.presence != nil {
		g.presence.BotConnected(user)
	}
	g.bots.TouchOnline(bot.UserID)
	log.Printf("[BotGateway] Bot %s connected (session %s, intents %v)", bot.UserID, c.sessionID, intents)

	c.readLoop()

	g.unregister(c)
	g.bots.TouchOnline(bot.UserID)
	log.Printf("[BotGateway] Bot %s disconnected (session %s)", bot.UserID, c.sessionID)
}

// readIdentify waits for the identify frame; heartbeats before it are
// answered, anything else closes the connection.
func readIdentify(ws *websocket.Conn, timeout time.Duration) (*Identify, bool) {
	deadline := time.Now().Add(timeout)
	for {
		_ = ws.SetReadDeadline(deadline)
		_, data, err := ws.ReadMessage()
		if err != nil {
			var netErr interface{ Timeout() bool }
			if errors.As(err, &netErr) && netErr.Timeout() {
				rejectWith(ws, CloseIdentifyTimeout, "identify timeout")
			} else {
				_ = ws.Close()
			}
			return nil, false
		}
		var f struct {
			Op string          `json:"op"`
			D  json.RawMessage `json:"d"`
		}
		if err := json.Unmarshal(data, &f); err != nil {
			rejectWith(ws, CloseUnknownError, "invalid frame")
			return nil, false
		}
		switch f.Op {
		case OpHeartbeat:
			ack, _ := json.Marshal(Frame{Op: OpHeartbeatAck})
			_ = ws.SetWriteDeadline(time.Now().Add(writeTimeout))
			_ = ws.WriteMessage(websocket.TextMessage, ack)
		case OpIdentify:
			id := &Identify{}
			if len(f.D) > 0 {
				if err := json.Unmarshal(f.D, id); err != nil {
					rejectWith(ws, CloseUnknownError, "invalid identify")
					return nil, false
				}
			}
			return id, true
		default:
			rejectWith(ws, CloseUnknownError, "identify first")
			return nil, false
		}
	}
}

// grantIntents checks the requested intents: every one must be approved.
// They come back once each, in the canonical order.
func grantIntents(requested, approved []string) ([]string, bool) {
	ok := make(map[string]bool, len(approved))
	for _, i := range approved {
		ok[i] = true
	}
	want := make(map[string]bool, len(requested))
	for _, i := range requested {
		if !ok[i] {
			return nil, false
		}
		want[i] = true
	}
	out := []string{}
	for _, i := range models.BotIntents {
		if want[i] {
			out = append(out, i)
		}
	}
	return out, true
}

// intentRefusal is the 4004 close reason: which requested intents the bot
// may not use, and why (unknown, awaiting review, or never asked for), so the
// operator knows what to fix. A close reason holds at most 123 bytes, and
// unknown names come from the client: they are cut short and counted only.
func intentRefusal(requested, approved, pending []string) string {
	known := make(map[string]bool, len(models.BotIntents))
	for _, i := range models.BotIntents {
		known[i] = true
	}
	var waiting, missing []string
	unknown := 0
	for _, i := range requested {
		switch {
		case slices.Contains(approved, i):
		case !known[i]:
			unknown++
		case slices.Contains(pending, i):
			waiting = append(waiting, i)
		default:
			missing = append(missing, i)
		}
	}
	var parts []string
	if len(missing) > 0 {
		parts = append(parts, "not approved: "+strings.Join(missing, ","))
	}
	if len(waiting) > 0 {
		parts = append(parts, "awaiting review: "+strings.Join(waiting, ","))
	}
	if unknown > 0 {
		parts = append(parts, strconv.Itoa(unknown)+" unknown")
	}
	reason := "intent " + strings.Join(parts, "; ")
	if len(parts) == 0 {
		reason = "intent not approved"
	}
	if len(reason) > 123 {
		reason = reason[:120] + "..."
	}
	return reason
}

// allowIdentify allows one identify per bot every identifyCooldown.
func (g *Gateway) allowIdentify(botID string) bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	now := g.now()
	if last, ok := g.lastIdentify[botID]; ok && now.Sub(last) < identifyCooldown {
		return false
	}
	g.lastIdentify[botID] = now
	for id, t := range g.lastIdentify {
		if now.Sub(t) > time.Minute {
			delete(g.lastIdentify, id)
		}
	}
	return true
}

// register makes c the bot's connection; an older one is closed (4005).
func (g *Gateway) register(c *conn) {
	g.mu.Lock()
	old := g.conns[c.botID]
	g.conns[c.botID] = c
	g.mu.Unlock()
	if old != nil {
		old.closeWith(CloseAlreadyConnected, "another connection took over")
	}
}

// unregister forgets c and marks the bot offline, unless a newer
// connection already took its place.
func (g *Gateway) unregister(c *conn) {
	c.closeWith(CloseUnknownError, "")
	g.mu.Lock()
	current := g.conns[c.botID] == c
	if current {
		delete(g.conns, c.botID)
	}
	g.mu.Unlock()
	if current && g.presence != nil {
		g.presence.BotDisconnected(c.user)
	}
}

func (g *Gateway) get(botID string) *conn {
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.conns[botID]
}

// Connected reports whether a bot has a live connection.
func (g *Gateway) Connected(botID string) bool { return g.get(botID) != nil }

func (c *conn) readLoop() {
	timeout := 2*c.g.heartbeat + c.g.heartbeat/2
	for {
		_ = c.ws.SetReadDeadline(time.Now().Add(timeout))
		_, data, err := c.ws.ReadMessage()
		if err != nil {
			var netErr interface{ Timeout() bool }
			if errors.As(err, &netErr) && netErr.Timeout() {
				c.closeWith(CloseHeartbeatTimeout, "heartbeat timeout")
			}
			return
		}
		var f struct {
			Op string `json:"op"`
		}
		if err := json.Unmarshal(data, &f); err != nil {
			c.closeWith(CloseUnknownError, "invalid frame")
			return
		}
		switch f.Op {
		case OpHeartbeat:
			c.frame(Frame{Op: OpHeartbeatAck})
			if c.g.presence != nil {
				c.g.presence.BotHeartbeat(c.botID)
			}
			if now := c.g.now(); now.Sub(c.lastTouch) >= touchOnlineEvery {
				c.lastTouch = now
				c.g.bots.TouchOnline(c.botID)
			}
		case OpIdentify:
			c.closeWith(CloseUnknownError, "already identified")
			return
		default:
			// Unknown ops are ignored: newer libraries may send ops this
			// server doesn't know yet.
		}
	}
}

// ready builds the snapshot sent after identify.
func (g *Gateway) ready(c *conn, bot *models.Bot, user *models.User) Ready {
	return Ready{
		SessionID:      c.sessionID,
		BotUser:        botUserOf(user, bot, g.serverPerms(user)),
		Server:         g.snapshot(user),
		Commands:       g.commands(bot.UserID),
		GrantedIntents: c.intents,
		Warnings:       []string{},
	}
}

// commands lists the bot's registered commands for ready.
func (g *Gateway) commands(botID string) []Command {
	cmds, err := g.bots.Commands(botID)
	if err != nil {
		log.Printf("[BotGateway] Failed to load the commands of %s: %v", botID, err)
	}
	return commandsOut(cmds)
}

func (g *Gateway) serverPerms(user *models.User) uint64 {
	if g.perms == nil {
		return 0
	}
	return uint64(g.perms.ServerPerms(service.SubjectFromUser(user)))
}

// snapshot lists the rooms the bot can view (its DMs included) and every
// role.
func (g *Gateway) snapshot(user *models.User) ServerSnapshot {
	snap := ServerSnapshot{Rooms: []Room{}, Roles: []Role{}}
	if g.perms == nil {
		return snap
	}
	sub := service.SubjectFromUser(user)
	if g.rooms != nil {
		for _, room := range g.rooms.GetRooms() {
			p := g.perms.RoomPerms(sub, room.ID)
			if !p.Has(permissions.ViewRoom) {
				continue
			}
			snap.Rooms = append(snap.Rooms, roomOut(&room, uint64(p)))
		}
	}
	for _, r := range g.perms.Roles() {
		snap.Roles = append(snap.Roles, roleOut(r))
	}
	return snap
}

// Kick closes a bot's connection with a close code (BotService.OnKick).
func (g *Gateway) Kick(botID string, code int, reason string) {
	if c := g.get(botID); c != nil {
		c.closeWith(code, reason)
	}
}

// AccessChanged sends bot_permissions_update to a connected bot
// (BotService.OnAccessChanged).
func (g *Gateway) AccessChanged(botID string) {
	c := g.get(botID)
	if c == nil {
		return
	}
	bot, user, err := g.bots.Lookup(botID)
	if err != nil {
		return
	}
	c.keepIntents(bot.ApprovedIntents)
	perms, intents := g.serverPerms(user), strings.Join(bot.ApprovedIntents, ",")
	c.accessMu.Lock()
	changed := perms != c.lastPerms || intents != c.lastIntents
	c.lastPerms, c.lastIntents = perms, intents
	c.accessMu.Unlock()
	if changed {
		c.dispatch(EventBotPermissionsUpdate, PermissionsUpdate{Permissions: perms, Intents: append([]string{}, bot.ApprovedIntents...)})
	}
}

// PermissionsChanged re-sends permissions to every connected bot after any
// role or overwrite change (PermissionService.Subscribe): a role above the
// bot or @everyone may have changed what it can do, which rooms it sees,
// and members' roles.
func (g *Gateway) PermissionsChanged() {
	for _, c := range g.connections() {
		g.AccessChanged(c.botID)
		g.syncRooms(c)
	}
	g.queueMember("")
}

// keepIntents drops the intents no longer approved. New approvals need a
// reconnect (identify picks the intents).
func (c *conn) keepIntents(approved []string) {
	c.intentsMu.Lock()
	defer c.intentsMu.Unlock()
	kept := c.intents[:0:0]
	for _, i := range c.intents {
		if slices.Contains(approved, i) {
			kept = append(kept, i)
		}
	}
	c.intents = kept
}

// roleOut is a role as bots see it.
func roleOut(r models.Role) Role {
	return Role{ID: r.ID, Name: r.Name, Color: r.Color, Position: r.Position, Permissions: r.Permissions,
		DenyPermissions: r.DenyPermissions, ManagedBy: r.ManagedBy, System: r.SystemKey}
}
