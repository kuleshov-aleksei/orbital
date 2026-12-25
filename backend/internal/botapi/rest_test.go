package botapi

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/gorilla/mux"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/service"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatactions"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatmedia"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatstore"
	"github.com/kuleshov-aleksei/orbital/internal/websocket"
)

const testRoomID = "20261110145113MiTbtB"

// fakeChat records the message actions and hub calls.
type fakeChat struct {
	mu    sync.Mutex
	sends []chatactions.Message
	react []string
	err   error
}

func (f *fakeChat) Send(_ context.Context, actor chatactions.Actor, in chatactions.Message) (chatactions.Sent, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.err != nil {
		return chatactions.Sent{}, f.err
	}
	f.sends = append(f.sends, in)
	return chatactions.Sent{Message: &chatstore.Message{ID: fmt.Sprint(len(f.sends)), RoomID: in.RoomID,
		SenderID: actor.UserID, Content: in.Content}}, nil
}

func (f *fakeChat) Get(context.Context, chatactions.Actor, string) (*chatstore.Message, error) {
	return nil, chatstore.ErrNotFound
}

func (f *fakeChat) Edit(context.Context, chatactions.Actor, string, chatactions.Edit) (*chatstore.Message, error) {
	return nil, chatstore.ErrForbidden
}

func (f *fakeChat) Delete(context.Context, chatactions.Actor, string) error { return nil }

func (f *fakeChat) React(_ context.Context, _ chatactions.Actor, messageID, emoji string, change chatactions.Reaction) (*chatstore.Message, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.react = append(f.react, fmt.Sprintf("%s %s %v", messageID, emoji, change == chatactions.AddReaction))
	return &chatstore.Message{ID: messageID}, nil
}

func (f *fakeChat) ClosePoll(context.Context, chatactions.Actor, string) (*chatstore.Message, error) {
	return nil, chatstore.ErrNotFound
}

func (f *fakeChat) Upload(context.Context, chatactions.Actor, chatmedia.UploadInput) (*chatmedia.UploadResult, error) {
	return nil, chatmedia.ErrUnsupported
}

func (f *fakeChat) MaxUploadBytes() int64 { return 1 << 20 }

func (f *fakeChat) SendTextToUser(string, models.WebSocketMessage) {}

func (f *fakeChat) InteractionReplyAs(context.Context, string, string, string, websocket.InteractionReply) (websocket.InteractionAnswer, error) {
	return websocket.InteractionAnswer{}, websocket.ErrUnknownInteraction
}

func (f *fakeChat) InteractionDeferAs(string, string, string, bool) error {
	return websocket.ErrUnknownInteraction
}

func (f *fakeChat) FollowupAs(context.Context, string, string, websocket.InteractionReply, *bool) (websocket.InteractionAnswer, error) {
	return websocket.InteractionAnswer{}, websocket.ErrInteractionNotAcked
}

func (f *fakeChat) EditFollowupAs(context.Context, string, string, string, chatactions.Edit) (websocket.InteractionAnswer, error) {
	return websocket.InteractionAnswer{}, websocket.ErrUnknownInteraction
}

func (f *fakeChat) InteractionUpdateAs(context.Context, string, string, string, chatactions.Edit) (websocket.InteractionAnswer, error) {
	return websocket.InteractionAnswer{}, websocket.ErrUnknownInteraction
}

func (f *fakeChat) InteractionDeferUpdateAs(string, string, string) error {
	return websocket.ErrUnknownInteraction
}

func (f *fakeChat) InteractionModalAs(string, string, string, websocket.Modal) error {
	return websocket.ErrUnknownInteraction
}

func (f *fakeChat) DeleteFollowupAs(context.Context, string, string, string) error {
	return websocket.ErrUnknownInteraction
}

func (f *fakeChat) sent() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.sends)
}

type restFixture struct {
	bots    *fakeBots
	chat    *fakeChat
	profile *fakeProfile
	srv     *httptest.Server
}

// fakeProfile stands in for handlers.UsersHandler.SetCustomStatus: it
// refuses an overlong status and stores the rest on the fake bot account.
type fakeProfile struct {
	bots  *fakeBots
	calls int
}

func (p *fakeProfile) SetCustomStatus(userID, status, emoji string) (models.CustomStatusResponse, error) {
	p.calls++
	if len([]rune(status)) > models.MaxCustomStatusLength {
		return models.CustomStatusResponse{}, fmt.Errorf("%w: %s", service.ErrRBACInvalid, "Custom status is too long")
	}
	p.bots.mu.Lock()
	p.bots.status, p.bots.statusEmoji = status, emoji
	p.bots.mu.Unlock()
	return models.CustomStatusResponse{UserID: userID, CustomStatus: status, CustomStatusEmoji: emoji}, nil
}

func newRESTFixture(t *testing.T, status string) *restFixture {
	t.Helper()
	f := &restFixture{
		bots: &fakeBots{bot: &models.Bot{UserID: testBotID, Status: status}},
		chat: &fakeChat{},
	}
	f.profile = &fakeProfile{bots: f.bots}
	r := mux.NewRouter()
	NewREST(RESTDeps{Bots: f.bots, Messages: f.chat, Chat: f.chat, Profile: f.profile, Users: func(id string) *models.User {
		if id == testBotID {
			return &models.User{ID: testBotID, Nickname: "Helper Bot", IsBot: true}
		}
		return nil
	}}).Register(r)
	f.srv = httptest.NewServer(r)
	t.Cleanup(f.srv.Close)
	return f
}

func (f *restFixture) do(t *testing.T, method, path, body string, header http.Header) (*http.Response, []byte) {
	t.Helper()
	req, err := http.NewRequest(method, f.srv.URL+Base+path, strings.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	for k, v := range header {
		req.Header[k] = v
	}
	if _, ok := header["Authorization"]; !ok {
		req.Header.Set("Authorization", "Bot "+testToken)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = resp.Body.Close() }()
	var buf bytes.Buffer
	_, _ = buf.ReadFrom(resp.Body)
	return resp, buf.Bytes()
}

func errCode(t *testing.T, body []byte) string {
	t.Helper()
	var e Error
	if err := json.Unmarshal(body, &e); err != nil {
		t.Fatalf("error body %q: %v", body, err)
	}
	return e.Code
}

func TestRESTAuth(t *testing.T) {
	f := newRESTFixture(t, models.BotStatusApproved)
	resp, body := f.do(t, "GET", "/me", "", http.Header{"Authorization": {""}})
	if resp.StatusCode != http.StatusUnauthorized || errCode(t, body) != "auth_failed" {
		t.Fatalf("no token: %d %s", resp.StatusCode, body)
	}
	resp, body = f.do(t, "GET", "/me", "", http.Header{"Authorization": {"Bot " + testBotID + ".wrong"}})
	if resp.StatusCode != http.StatusUnauthorized || errCode(t, body) != "auth_failed" {
		t.Fatalf("bad token: %d %s", resp.StatusCode, body)
	}
	// A user's bearer JWT is not a bot token.
	resp, _ = f.do(t, "GET", "/me", "", http.Header{"Authorization": {"Bearer " + testToken}})
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("bearer scheme: %d", resp.StatusCode)
	}
	resp, body = f.do(t, "GET", "/me", "", nil)
	var me BotUser
	if resp.StatusCode != http.StatusOK || json.Unmarshal(body, &me) != nil || me.ID != testBotID {
		t.Fatalf("me: %d %s", resp.StatusCode, body)
	}
	if resp.Header.Get("X-RateLimit-Limit") != "50" || resp.Header.Get("X-RateLimit-Remaining") == "" || resp.Header.Get("X-RateLimit-Reset") == "" {
		t.Fatalf("rate limit headers: %v", resp.Header)
	}

	for status, code := range map[string]string{
		models.BotStatusPending: "not_approved", models.BotStatusRejected: "not_approved", models.BotStatusSuspended: "suspended",
	} {
		f.bots.set(func(b *models.Bot) { b.Status = status })
		resp, body := f.do(t, "POST", "/rooms/"+testRoomID+"/messages", `{"content":"hi"}`, nil)
		if resp.StatusCode != http.StatusForbidden || errCode(t, body) != code {
			t.Fatalf("%s bot: %d %s", status, resp.StatusCode, body)
		}
	}
	if f.chat.sent() != 0 {
		t.Fatal("an unapproved bot sent a message")
	}
	resp, body = f.do(t, "GET", "/nothing/here", "", nil)
	if resp.StatusCode != http.StatusNotFound || errCode(t, body) != "not_found" {
		t.Fatalf("unknown endpoint: %d %s", resp.StatusCode, body)
	}
}

func TestRESTEditMe(t *testing.T) {
	f := newRESTFixture(t, models.BotStatusPending)
	resp, body := f.do(t, "PATCH", "/me", `{"custom_status":"hi"}`, nil)
	if resp.StatusCode != http.StatusForbidden || errCode(t, body) != "not_approved" || f.profile.calls != 0 {
		t.Fatalf("pending bot: %d %s", resp.StatusCode, body)
	}
	f.bots.set(func(b *models.Bot) { b.Status = models.BotStatusApproved })

	long := strings.Repeat("a", models.MaxCustomStatusLength+1)
	resp, body = f.do(t, "PATCH", "/me", `{"custom_status":"`+long+`"}`, nil)
	if resp.StatusCode != http.StatusBadRequest || errCode(t, body) != "invalid" {
		t.Fatalf("too long: %d %s", resp.StatusCode, body)
	}
	resp, body = f.do(t, "PATCH", "/me", `{"custom_status":`, nil)
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("bad JSON: %d %s", resp.StatusCode, body)
	}

	me := func(method, body string) BotUser {
		t.Helper()
		resp, raw := f.do(t, method, "/me", body, nil)
		var u BotUser
		if resp.StatusCode != http.StatusOK || json.Unmarshal(raw, &u) != nil {
			t.Fatalf("%s /me %s: %d %s", method, body, resp.StatusCode, raw)
		}
		return u
	}
	if u := me("PATCH", `{"custom_status":"Rolling dice","custom_status_emoji":"🎲"}`); u.CustomStatus != "Rolling dice" || u.CustomStatusEmoji != "🎲" || u.ID != testBotID {
		t.Fatalf("set: %+v", u)
	}
	if u := me("GET", ""); u.CustomStatus != "Rolling dice" || u.CustomStatusEmoji != "🎲" {
		t.Fatalf("GET after set: %+v", u)
	}
	// A missing field stays; "" clears.
	if u := me("PATCH", `{"custom_status_emoji":"🎯"}`); u.CustomStatus != "Rolling dice" || u.CustomStatusEmoji != "🎯" {
		t.Fatalf("emoji only: %+v", u)
	}
	if u := me("PATCH", `{"custom_status":""}`); u.CustomStatus != "" || u.CustomStatusEmoji != "🎯" {
		t.Fatalf("clear text: %+v", u)
	}
}

func TestRESTCreateMessage(t *testing.T) {
	f := newRESTFixture(t, models.BotStatusApproved)
	resp, body := f.do(t, "POST", "/rooms/"+testRoomID+"/messages",
		`{"content":"hello","reply_to_id":"7","some_future_field":1}`, nil)
	var msg Message
	if resp.StatusCode != http.StatusCreated || json.Unmarshal(body, &msg) != nil {
		t.Fatalf("create: %d %s", resp.StatusCode, body)
	}
	if msg.Content != "hello" || msg.RoomID != testRoomID || msg.Author.ID != testBotID || !msg.Author.IsBot || msg.Author.Name != "Helper Bot" {
		t.Fatalf("message %+v", msg)
	}
	if msg.Attachments == nil || msg.Reactions == nil || msg.MentionUserIDs == nil {
		t.Fatal("message lists must be [] not null")
	}
	if in := f.chat.sends[0]; !in.ReplyPing || in.ReplyToID != "7" {
		t.Fatalf("reply ping defaults to on: %+v", in)
	}

	resp, body = f.do(t, "POST", "/rooms/"+testRoomID+"/messages",
		`{"content":"x","components":[{"type":"row","children":[{"type":"button","label":"Go","custom_id":"go"}]}]}`, nil)
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("components: %d %s", resp.StatusCode, body)
	}
	if in := f.chat.sends[len(f.chat.sends)-1]; len(in.Components) != 1 || in.Components[0].Children[0].CustomID != "go" {
		t.Fatalf("components not passed on: %+v", in.Components)
	}
	resp, body = f.do(t, "POST", "/rooms/"+testRoomID+"/messages", `not json`, nil)
	if resp.StatusCode != http.StatusBadRequest || errCode(t, body) != "invalid_body" {
		t.Fatalf("bad body: %d %s", resp.StatusCode, body)
	}

	f.chat.err = &chatstore.ComponentError{Path: "components.0.children.0.url", Reason: "must be an https URL"}
	resp, body = f.do(t, "POST", "/rooms/"+testRoomID+"/messages", `{"content":"x"}`, nil)
	if resp.StatusCode != http.StatusBadRequest || !strings.Contains(string(body), `"components.0.children.0.url":"must be an https URL"`) {
		t.Fatalf("component error: %d %s", resp.StatusCode, body)
	}

	f.chat.err = fmt.Errorf("%w: missing permission send_messages", chatstore.ErrForbidden)
	resp, body = f.do(t, "POST", "/rooms/"+testRoomID+"/messages", `{"content":"x"}`, nil)
	var e Error
	_ = json.Unmarshal(body, &e)
	if resp.StatusCode != http.StatusForbidden || e.Code != "forbidden" || e.Message != "missing permission send_messages" {
		t.Fatalf("forbidden: %d %s", resp.StatusCode, body)
	}
	f.chat.err = &chatactions.RateLimitedError{RetryAfter: 1500 * time.Millisecond}
	resp, body = f.do(t, "POST", "/rooms/"+testRoomID+"/messages", `{"content":"x"}`, nil)
	_ = json.Unmarshal(body, &e)
	if resp.StatusCode != http.StatusTooManyRequests || e.Code != "rate_limited" || e.RetryAfterMS != 1500 || resp.Header.Get("Retry-After") != "2" {
		t.Fatalf("rate limited: %d %s %v", resp.StatusCode, body, resp.Header)
	}

	resp, body = f.do(t, "PATCH", "/messages/5", `{"content":"x"}`, nil)
	if resp.StatusCode != http.StatusForbidden {
		t.Fatalf("edit refused by the hub: %d %s", resp.StatusCode, body)
	}
	resp, _ = f.do(t, "GET", "/messages/5", "", nil)
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("hidden message: %d", resp.StatusCode)
	}
	resp, body = f.do(t, "POST", "/rooms/"+testRoomID+"/attachments", "", nil)
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("upload without a file: %d %s", resp.StatusCode, body)
	}
}

func TestRESTReactionEmojiInPath(t *testing.T) {
	f := newRESTFixture(t, models.BotStatusApproved)
	for _, tc := range []struct{ method, emoji, want string }{
		{"PUT", "👍", "9 👍 true"},
		{"DELETE", "👍", "9 👍 false"},
		{"PUT", "custom:0b7c3a52-4f7e-4a56-9b1c-2f8f0d4f1a11", "9 custom:0b7c3a52-4f7e-4a56-9b1c-2f8f0d4f1a11 true"},
	} {
		resp, body := f.do(t, tc.method, "/messages/9/reactions/"+url.PathEscape(tc.emoji), "", nil)
		if resp.StatusCode != http.StatusNoContent {
			t.Fatalf("%s %s: %d %s", tc.method, tc.emoji, resp.StatusCode, body)
		}
		if got := f.chat.react[len(f.chat.react)-1]; got != tc.want {
			t.Fatalf("hub got %q, want %q", got, tc.want)
		}
	}
}

// A retried POST with the same Idempotency-Key acts once.
func TestRESTIdempotency(t *testing.T) {
	f := newRESTFixture(t, models.BotStatusApproved)
	key := http.Header{"Idempotency-Key": {"order-1"}}
	resp1, body1 := f.do(t, "POST", "/rooms/"+testRoomID+"/messages", `{"content":"once"}`, key)
	resp2, body2 := f.do(t, "POST", "/rooms/"+testRoomID+"/messages", `{"content":"once"}`, key)
	if resp1.StatusCode != http.StatusCreated || resp2.StatusCode != http.StatusCreated || !bytes.Equal(body1, body2) {
		t.Fatalf("replay: %d %s / %d %s", resp1.StatusCode, body1, resp2.StatusCode, body2)
	}
	if resp2.Header.Get("Idempotent-Replayed") != "true" || resp2.Header.Get("Content-Type") != "application/json" {
		t.Fatalf("replay headers: %v", resp2.Header)
	}
	if f.chat.sent() != 1 {
		t.Fatalf("sent %d messages, want 1", f.chat.sent())
	}
	// Another key, or another channel, acts again.
	f.do(t, "POST", "/rooms/"+testRoomID+"/messages", `{"content":"twice"}`, http.Header{"Idempotency-Key": {"order-2"}})
	f.do(t, "POST", "/rooms/20261110145113OtherR/messages", `{"content":"x"}`, key)
	if f.chat.sent() != 3 {
		t.Fatalf("sent %d messages, want 3", f.chat.sent())
	}
	// A rate-limited answer isn't kept: the retry runs anew.
	f.chat.err = &chatactions.RateLimitedError{RetryAfter: time.Second}
	key3 := http.Header{"Idempotency-Key": {"order-3"}}
	if resp, _ := f.do(t, "POST", "/rooms/"+testRoomID+"/messages", `{"content":"x"}`, key3); resp.StatusCode != http.StatusTooManyRequests {
		t.Fatalf("want 429, got %d", resp.StatusCode)
	}
	f.chat.err = nil
	if resp, _ := f.do(t, "POST", "/rooms/"+testRoomID+"/messages", `{"content":"x"}`, key3); resp.StatusCode != http.StatusCreated {
		t.Fatalf("retry after 429: %d", resp.StatusCode)
	}
	resp, body := f.do(t, "POST", "/rooms/"+testRoomID+"/messages", `{}`, http.Header{"Idempotency-Key": {strings.Repeat("k", 65)}})
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("long key: %d %s", resp.StatusCode, body)
	}
}

func TestRESTGlobalRateLimit(t *testing.T) {
	f := newRESTFixture(t, models.BotStatusApproved)
	var last *http.Response
	var body []byte
	for range globalLimit + 1 {
		last, body = f.do(t, "GET", "/me", "", nil)
	}
	if last.StatusCode != http.StatusTooManyRequests || errCode(t, body) != "rate_limited" || last.Header.Get("X-RateLimit-Remaining") != "0" {
		t.Fatalf("request %d: %d %s", globalLimit+1, last.StatusCode, body)
	}
}

// Gateway message events: pings only with the pings intent; updates and
// deletes only for messages the connection was pinged with, or wrote.
func TestGatewayMessageEvents(t *testing.T) {
	f := newGW(t, models.BotStatusApproved, models.BotIntentPings)
	ws, _ := f.connect(t, models.BotIntentPings)

	pinged := &chatstore.Message{ID: "100", RoomID: testRoomID, SenderID: "alice", Content: "<@" + testBotID + "> hi"}
	f.gw.MessagePing(testBotID, "mention", pinged)
	fr := read(t, ws)
	var mc MessageCreate
	if err := json.Unmarshal(fr.D, &mc); err != nil || fr.T != EventMessageCreate || fr.S != 1 {
		t.Fatalf("frame %+v: %v", fr, err)
	}
	if mc.PingReason != "mention" || mc.ID != "100" || mc.Author.ID != "alice" || mc.Author.Name != "Deleted user" {
		t.Fatalf("message_create %+v", mc)
	}

	other := &chatstore.Message{ID: "101", RoomID: testRoomID, SenderID: "alice", Content: "not for you"}
	own := &chatstore.Message{ID: "102", RoomID: testRoomID, SenderID: testBotID, Content: "mine"}
	f.gw.MessageUpdated(other) // never pinged: nothing
	f.gw.MessageUpdated(pinged)
	f.gw.MessageDeleted(other)
	f.gw.MessageDeleted(own)
	if fr := read(t, ws); fr.T != EventMessageUpdate || !strings.Contains(string(fr.D), `"id":"100"`) {
		t.Fatalf("want message_update of 100, got %s %s", fr.T, fr.D)
	}
	if fr := read(t, ws); fr.T != EventMessageDelete || string(fr.D) != `{"id":"102","room_id":"`+testRoomID+`"}` {
		t.Fatalf("want message_delete of 102, got %s %s", fr.T, fr.D)
	}

	// Without the pings intent, nothing is delivered.
	_ = ws.Close()
	f.advance()
	ws2, _ := f.connect(t)
	f.gw.MessagePing(testBotID, "dm", pinged)
	send(t, ws2, OpHeartbeat, nil)
	if fr := read(t, ws2); fr.Op != OpHeartbeatAck {
		t.Fatalf("a bot without the pings intent got %s %s", fr.T, fr.D)
	}
}
