package websocket

import (
	"context"
	"fmt"
	"log"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/kuleshov-aleksei/orbital/internal/permissions"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatmedia"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatstore"
	"github.com/kuleshov-aleksei/orbital/internal/service/push"
)

// Push notifications for text channels (docs/specs/CHAT_SYSTEM.md §7.4).
//
// Every message pushes to users with no active session whose channel is not
// muted. Devices come in three formats (push.Format*):
//
//   - messaging (current apps): every message goes out as a data-only push
//     and the app adds it to one conversation notification per channel,
//     alerting once (ConversationMessagingService.java). Reading the channel
//     anywhere sends a data-only "text_read" that removes it.
//   - notification (older apps): mentions push at once (channel "mentions").
//     Other messages push the first one as a preview, then stay quiet for
//     pushCooldown; messages that arrive meanwhile are summed up in one
//     "N new messages" push when the cooldown ends, which replaces the
//     preview (same tag). Reading the channel resets the count.
//   - webpush (browsers, the PWA): the same pushes as notification. They
//     never get the data-only ones (browsers revoke silent pushes); the
//     web client closes a channel's notifications itself when it is read.

// pushCooldown is the minimum gap between two message pushes of a channel.
const pushCooldown = 60 * time.Second

// pushPreviewRunes caps the message preview in a push notification.
const pushPreviewRunes = 140

type pushKey struct {
	userID string
	roomID string
}

type pushState struct {
	// missed counts messages since the user last read the channel.
	missed int
	// unsent counts messages that arrived during the current cooldown.
	unsent    int
	lastMsgID string
	// senders of the missed messages, in order of first message.
	senders []string
	// timer is the running cooldown; nil when none is running.
	timer *time.Timer
}

// pushThrottle tracks the cooldown per (user, channel). It never calls out
// while holding its lock.
type pushThrottle struct {
	mu       sync.Mutex
	cooldown time.Duration
	states   map[pushKey]*pushState
}

func newPushThrottle(cooldown time.Duration) *pushThrottle {
	return &pushThrottle{cooldown: cooldown, states: map[pushKey]*pushState{}}
}

// count records a missed message.
func (t *pushThrottle) count(k pushKey, msgID, senderID string) *pushState {
	st := t.states[k]
	if st == nil {
		st = &pushState{}
		t.states[k] = st
	}
	st.missed++
	st.lastMsgID = msgID
	if !containsString(st.senders, senderID) {
		st.senders = append(st.senders, senderID)
	}
	return st
}

// message counts a message and reports whether to push its preview now
// (no cooldown running; one starts and calls flush when it ends).
func (t *pushThrottle) message(k pushKey, msgID, senderID string, flush func()) bool {
	t.mu.Lock()
	defer t.mu.Unlock()
	st := t.count(k, msgID, senderID)
	if st.timer == nil {
		st.timer = time.AfterFunc(t.cooldown, flush)
		return true
	}
	st.unsent++
	return false
}

// mention counts a message that got its own (mention) push.
func (t *pushThrottle) mention(k pushKey, msgID, senderID string) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.count(k, msgID, senderID)
}

// pushSummary is what a cooldown's summary push reports.
type pushSummary struct {
	missed    int
	lastMsgID string
	senders   []string
}

// take ends the cooldown. It returns the summary to push, if messages
// arrived during it.
func (t *pushThrottle) take(k pushKey) (pushSummary, bool) {
	t.mu.Lock()
	defer t.mu.Unlock()
	st := t.states[k]
	if st == nil {
		return pushSummary{}, false
	}
	st.timer = nil
	if st.unsent == 0 {
		return pushSummary{}, false
	}
	st.unsent = 0
	return pushSummary{missed: st.missed, lastMsgID: st.lastMsgID, senders: append([]string(nil), st.senders...)}, true
}

// restart starts a new cooldown after a summary push, unless one already
// runs (a message pushed its preview in between).
func (t *pushThrottle) restart(k pushKey, flush func()) {
	t.mu.Lock()
	defer t.mu.Unlock()
	if st := t.states[k]; st != nil && st.timer == nil {
		st.timer = time.AfterFunc(t.cooldown, flush)
	}
}

// reset forgets a channel's count (the user read it). It reports whether
// anything was pushed for the channel since the last reset.
func (t *pushThrottle) reset(k pushKey) bool {
	if t == nil {
		return false
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	st := t.states[k]
	if st == nil {
		return false
	}
	if st.timer != nil {
		st.timer.Stop()
	}
	delete(t.states, k)
	return true
}

// pushMessage sends the pushes for a new message. mentioned are the users
// to ping (they can view the channel and want mentions).
func (h *Hub) pushMessage(tc *TextChat, msg *chatstore.Message, mentioned []string) {
	if !tc.Push.Enabled() {
		return
	}
	isMentioned := make(map[string]bool, len(mentioned))
	for _, id := range mentioned {
		isMentioned[id] = true
	}
	var mentionNote, previewNote *push.Notification
	// Presigned once, and only when someone actually gets a push.
	image := sync.OnceValue(func() string { return h.pushImage(tc, msg) })
	// A DM's other member is in mentioned (chatactions pings them).
	for _, userID := range tc.Push.UsersWithDevices() {
		if userID == msg.SenderID {
			continue
		}
		k := pushKey{userID: userID, roomID: msg.RoomID}
		if isMentioned[userID] {
			if h.userIsActive(userID) {
				h.logPushSkipped(userID, msg.RoomID)
				continue
			}
			h.textPushes.mention(k, msg.ID, msg.SenderID)
			note := h.noteFor(tc, msg, true, userID, image, &mentionNote)
			tc.Push.NotifyUser(userID, note)
			continue
		}
		if !h.wantsMessagePush(tc, userID, msg.RoomID) {
			continue
		}
		if h.userIsActive(userID) {
			h.logPushSkipped(userID, msg.RoomID)
			continue
		}
		note := h.noteFor(tc, msg, false, userID, image, &previewNote)
		if h.textPushes.message(k, msg.ID, msg.SenderID, func() { h.flushPush(tc, k) }) {
			tc.Push.NotifyUser(userID, note)
			continue
		}
		// Cooling down: older apps wait for the summary, conversation
		// notifications still get the message (they alert only once).
		tc.Push.NotifyUser(userID, push.Notification{Conversation: note.Conversation})
	}
}

// logPushSkipped notes, in development only, a push held back because one
// of the user's sessions is active (or they talk in a call): otherwise a
// missing push leaves no trace when testing on a second device.
func (h *Hub) logPushSkipped(userID, roomID string) {
	if h.cfg != nil && h.cfg.IsDevelopment() {
		log.Printf("[Push] Skipped push to %s for %s: a session is active or the mic is open", userID, roomID)
	}
}

// noteFor returns the recipient's notification: built once per message and
// shared, unless the recipient has a private name for someone in it.
func (h *Hub) noteFor(tc *TextChat, msg *chatstore.Message, mention bool, userID string, image func() string, shared **push.Notification) push.Notification {
	if aliases := recipientAliases(tc, userID, msg); aliases != nil {
		return h.messageNotification(tc, msg, mention, aliases, image())
	}
	if *shared == nil {
		n := h.messageNotification(tc, msg, mention, nil, image())
		*shared = &n
	}
	return **shared
}

// recipientAliases returns the recipient's private names when one of them
// names someone in this message (the sender or a mention), else nil: the
// shared notification then reads the same for them.
func recipientAliases(tc *TextChat, userID string, msg *chatstore.Message) map[string]string {
	if tc.Aliases == nil {
		return nil
	}
	aliases := tc.Aliases(userID)
	if len(aliases) == 0 {
		return nil
	}
	if aliases[msg.SenderID] != "" {
		return aliases
	}
	texts := []string{msg.Content}
	if msg.Poll != nil {
		texts = append(texts, msg.Poll.Question)
	}
	if msg.Command != nil {
		texts = append(texts, msg.Command.Note)
	}
	for target := range aliases {
		for _, t := range texts {
			if strings.Contains(t, target) {
				return aliases
			}
		}
	}
	return nil
}

// pushRead removes a channel's conversation notification from the user's
// devices after they read it anywhere. Only sent when something was pushed
// for it since the last read, so reading along on the desktop doesn't
// push to the phone on every message.
func (h *Hub) pushRead(tc *TextChat, userID, roomID string) {
	if !h.textPushes.reset(pushKey{userID: userID, roomID: roomID}) || tc == nil || !tc.Push.Enabled() {
		return
	}
	tc.Push.NotifyUser(userID, push.Notification{
		Conversation: map[string]string{"type": "text_read", "room_id": roomID},
	})
}

// flushPush runs when a cooldown ends: it sums up the messages that
// arrived during it, if the user still can't see them. Only older apps
// (push.FormatNotification) get the summary; it has no Conversation.
func (h *Hub) flushPush(tc *TextChat, k pushKey) {
	sum, ok := h.textPushes.take(k)
	if !ok || !h.wantsMessagePush(tc, k.userID, k.roomID) || h.userIsActive(k.userID) {
		return
	}
	h.textPushes.restart(k, func() { h.flushPush(tc, k) })
	tc.Push.NotifyUser(k.userID, push.Notification{
		Title:     h.pushTitle(k.roomID),
		Body:      summaryBody(sum.missed, senderNames(tc, sum.senders, k.userID)),
		Tag:       k.roomID,
		Data:      map[string]string{"type": "text_message", "room_id": k.roomID, "message_id": sum.lastMsgID},
		ChannelID: push.MessagesChannelID,
	})
}

// pushSummaryNames is how many senders a summary names before "N others".
const pushSummaryNames = 2

// senderNames resolves sender ids to the names the viewer sees (their
// private name for a sender, else the nickname), dropping unknown ones.
func senderNames(tc *TextChat, ids []string, viewerID string) []string {
	names := make([]string, 0, len(ids))
	var aliases map[string]string
	if tc.Aliases != nil {
		aliases = tc.Aliases(viewerID)
	}
	for _, id := range ids {
		if name := aliases[id]; name != "" {
			names = append(names, name)
			continue
		}
		if tc.UserName == nil {
			continue
		}
		if name := tc.UserName(id); name != "" {
			names = append(names, name)
		}
	}
	return names
}

// summaryBody: "6 new messages from Alice", "... from Alice and Bob",
// "... from Alice, Bob and 2 others"; without known names just "6 new messages".
func summaryBody(missed int, names []string) string {
	body := fmt.Sprintf("%d new messages", missed)
	switch n := len(names); {
	case n == 0:
		return body
	case n == 1:
		return body + " from " + names[0]
	case n <= pushSummaryNames+1:
		return body + " from " + strings.Join(names[:n-1], ", ") + " and " + names[n-1]
	default:
		others := n - pushSummaryNames
		return fmt.Sprintf("%s from %s and %d others", body, strings.Join(names[:pushSummaryNames], ", "), others)
	}
}

// wantsMessagePush: the user can view the channel and hasn't muted it
// (no_mentions still gets message pushes).
func (h *Hub) wantsMessagePush(tc *TextChat, userID, roomID string) bool {
	if h.roomService != nil {
		if _, ok := h.roomService.GetRoom(roomID); !ok {
			return false
		}
	}
	if ps := h.permissionService(); ps != nil && !ps.CanInRoom(ps.SubjectByID(userID), roomID, permissions.ViewRoom) {
		return false
	}
	setting, err := tc.Notify.Get(userID, roomID)
	if err != nil {
		log.Printf("[TextChat] Failed to load notification setting of %s: %v", userID, err)
		return true
	}
	return setting.Effective(tc.Store.Now()).Mode != chatstore.NotifyMuted
}

// isDMRoom reports whether roomID is a direct message.
func (h *Hub) isDMRoom(roomID string) bool {
	if h.roomService == nil {
		return false
	}
	room, ok := h.roomService.GetRoom(roomID)
	return ok && room.IsDM()
}

// pushTitle is "#channel" without custom emoji, or "Orbital".
func (h *Hub) pushTitle(roomID string) string {
	if h.roomService != nil {
		if room, ok := h.roomService.GetRoom(roomID); ok {
			if name := strings.TrimSpace(chatstore.PlainText(room.Name, nil, nil)); name != "" {
				return "#" + name
			}
		}
	}
	return "Orbital"
}

// messageNotification renders the push for one message:
// "#channel" / "Sender: preview". Mentions get their own tag and channel so
// message summaries never replace them.
// messageNotification builds the push for a message. aliases are the
// recipient's private names (nil for the shared notification); image is the
// presigned thumbnail URL from pushImage ("" for none).
func (h *Hub) messageNotification(tc *TextChat, msg *chatstore.Message, mention bool, aliases map[string]string, image string) push.Notification {
	userName := func(id string) string {
		if name := aliases[id]; name != "" {
			return name
		}
		if tc.UserName != nil {
			return tc.UserName(id)
		}
		return ""
	}
	roleNames := map[string]string{}
	if ps := h.permissionService(); ps != nil {
		for _, r := range ps.Roles() {
			roleNames[r.ID] = r.Name
		}
	}
	roleName := func(id string) string { return roleNames[id] }

	sender := userName(msg.SenderID)
	if msg.SenderID == chatstore.SystemSenderID {
		sender = "Reminder"
		if msg.Command != nil && msg.Command.Name == chatstore.CommandPollClosed {
			sender = "Poll"
		}
	}
	if msg.Webhook != nil {
		sender = msg.Webhook.Name
	}
	if sender == "" {
		sender = "Someone"
	}
	content := msg.Content
	if content == "" && msg.Webhook != nil {
		content = chatstore.ComponentsText(msg.Components)
	}
	text := strings.Join(strings.Fields(chatstore.PlainText(content, userName, roleName)), " ")
	// The message's own text, drawn as a line under the image (the app shows
	// an image line without its text).
	caption := text
	switch {
	case msg.Poll != nil:
		text = "created a poll: " + strings.Join(strings.Fields(chatstore.PlainText(msg.Poll.Question, userName, roleName)), " ")
	case msg.Command != nil && msg.Command.Name == chatstore.CommandPollClosed:
		// "Poll ended: <question>" plus the leading option.
		text += pollWinnerSummary(msg.Command, func(s string) string {
			return strings.Join(strings.Fields(chatstore.PlainText(s, userName, roleName)), " ")
		})
	case msg.Command != nil:
		note := strings.Join(strings.Fields(chatstore.PlainText(msg.Command.Note, userName, roleName)), " ")
		text = commandSummary(msg.Command, note)
	}
	switch {
	case text != "":
	case len(msg.Attachments) > 0:
		text = attachmentSummary(msg.Attachments)
	case msg.GIF != nil:
		text = "sent a GIF"
	case strings.TrimSpace(msg.Content) != "":
		// Only custom emoji, which a notification can't show.
		text = "sent an emoji"
	}
	text = truncatePreview(text)
	body := sender
	if text != "" {
		body += ": " + text
	}
	title := h.pushTitle(msg.RoomID)
	if h.isDMRoom(msg.RoomID) {
		title = sender // a DM is titled after the person, as the recipient names them
	}
	n := push.Notification{
		Title:     title,
		Body:      body,
		Tag:       msg.RoomID,
		Data:      map[string]string{"type": "text_message", "room_id": msg.RoomID, "message_id": msg.ID},
		ChannelID: push.MessagesChannelID,
		// One line of the channel's conversation notification
		// (ConversationMessagingService.java reads these keys).
		Conversation: map[string]string{
			"type":       "text_message",
			"room_id":    msg.RoomID,
			"message_id": msg.ID,
			"title":      title,
			"sender_id":  msg.SenderID,
			"sender":     sender,
			"text":       text,
			"ts":         strconv.FormatInt(msg.CreatedAtTS, 10),
		},
	}
	// The app draws it as the sender's icon; usually a relative /api/avatars/
	// path, which the app resolves against its backend URL.
	if msg.Webhook != nil {
		if msg.Webhook.AvatarURL != "" {
			n.Conversation["sender_avatar"] = msg.Webhook.AvatarURL
		}
	} else if tc.UserAvatar != nil {
		if avatar := tc.UserAvatar(msg.SenderID); avatar != "" {
			n.Conversation["sender_avatar"] = avatar
		}
	}
	if image != "" {
		n.Image = image
		n.Conversation["image"] = image
		n.Conversation["caption"] = truncatePreview(caption)
	}
	if mention {
		n.Tag = "mention:" + msg.RoomID
		n.Data["type"] = "text_mention"
		n.Conversation["type"] = "text_mention"
		n.ChannelID = push.AndroidChannelID
	}
	return n
}

// pushImageTimeout bounds the lookup and presigning of a push image.
const pushImageTimeout = 5 * time.Second

// pushImage is a presigned URL of the thumbnail of the message's first
// image, shown in the notification; "" when there is none. Spoilered and
// removed images are never shown. The URL expires after a few minutes
// (chatmedia urlTTL): a push delivered later just shows its text.
func (h *Hub) pushImage(tc *TextChat, msg *chatstore.Message) string {
	if tc.Media == nil {
		return ""
	}
	id := ""
	for _, a := range msg.Attachments {
		if a.Kind == chatmedia.KindImage && !a.Spoiler && a.Removed == "" {
			id = a.ID
			break
		}
	}
	if id == "" {
		return ""
	}
	rec, err := tc.Media.Get(id)
	if err != nil {
		log.Printf("[Push] Failed to load attachment %s of %s: %v", id, msg.ID, err)
		return ""
	}
	ctx, cancel := context.WithTimeout(context.Background(), pushImageTimeout)
	defer cancel()
	u, _, err := tc.Media.URL(ctx, rec, "thumb")
	if err != nil {
		log.Printf("[Push] Failed to presign the image of %s: %v", msg.ID, err)
		return ""
	}
	return u
}

// attachmentSummary is the push text of a message with only attachments.
func attachmentSummary(atts []chatstore.Attachment) string {
	for _, a := range atts {
		if a.Kind != chatmedia.KindImage {
			return "sent an attachment"
		}
	}
	if len(atts) == 1 {
		return "sent an image"
	}
	return fmt.Sprintf("sent %d images", len(atts))
}

// truncatePreview caps a push text at pushPreviewRunes.
func truncatePreview(text string) string {
	if r := []rune(text); len(r) > pushPreviewRunes {
		return strings.TrimSpace(string(r[:pushPreviewRunes-1])) + "…"
	}
	return text
}

// pollWinnerSummary is " — <winner> (N votes)" for a closed poll.
func pollWinnerSummary(c *chatstore.Command, plain func(string) string) string {
	if len(c.Options) == 0 || c.Result == nil {
		return " — no votes"
	}
	if len(c.Options) > 1 {
		return fmt.Sprintf(" — tie, %d votes each", *c.Result)
	}
	return fmt.Sprintf(" — %s (%d votes)", plain(c.Options[0]), *c.Result)
}

// commandSummary is the push text of a slash command result.
func commandSummary(c *chatstore.Command, note string) string {
	switch c.Name {
	case chatstore.CommandD20:
		if c.Result == nil {
			return "rolled a d20"
		}
		text := fmt.Sprintf("rolled a d20: %d", *c.Result)
		switch c.Label {
		case chatstore.LabelCriticalSuccess:
			text += " — Critical Success"
		case chatstore.LabelCriticalFailure:
			text += " — Critical Failure"
		}
		return text
	case chatstore.CommandRandom, chatstore.CommandVRandom:
		if c.ResultIndex != nil && *c.ResultIndex < len(c.Options) {
			return "picked " + c.Options[*c.ResultIndex]
		}
		if c.Result != nil && c.Min != nil && c.Max != nil {
			return fmt.Sprintf("rolled %d (%d–%d)", *c.Result, *c.Min, *c.Max)
		}
	case chatstore.CommandRemindMe:
		return "set a reminder"
	case chatstore.CommandReminder:
		if note == "" {
			return "you asked to be reminded"
		}
		return note
	}
	return ""
}
