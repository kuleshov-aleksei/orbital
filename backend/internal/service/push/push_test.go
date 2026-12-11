package push

import (
	"context"
	"encoding/json"
	"errors"
	"slices"
	"sync"
	"testing"

	"github.com/kuleshov-aleksei/orbital/internal/service/push/webpush"
)

const (
	alice    = "qkUrdzLDoqslx8EEy2cM7Q=="
	roomID   = "20261110145113MiTbtB"
	endpoint = "https://web.push.apple.com/QGuQyavXutnMH"
)

type memDevices struct {
	devices []Device
	deleted []string
}

func (m *memDevices) DevicesForUser(string) ([]Device, error) { return m.devices, nil }
func (m *memDevices) UserIDs() ([]string, error)              { return []string{alice}, nil }
func (m *memDevices) Delete(token string) error {
	m.deleted = append(m.deleted, token)
	return nil
}

type recFCM struct{ notes []Notification }

func (r *recFCM) Send(_ context.Context, _ []string, n Notification) ([]string, error) {
	r.notes = append(r.notes, n)
	return nil, nil
}

type recWeb struct {
	notes   []Notification
	devices [][]Device
	invalid []string
}

func (r *recWeb) Send(_ context.Context, d []Device, n Notification) ([]string, error) {
	r.notes = append(r.notes, n)
	r.devices = append(r.devices, d)
	return r.invalid, nil
}

func messageNote() Notification {
	return Notification{
		Title: "general", Body: "Alice: hi", Tag: roomID,
		Data: map[string]string{"type": "text_message", "room_id": roomID},
		Conversation: map[string]string{
			"type": "text_message", "room_id": roomID, "text": "hi",
			"sender_avatar": "/api/avatars/qkUrdzLDoqslx8EEy2cM7Q==",
		},
		Image: "https://s3.example.com/chat/rooms/" + roomID + "/thumb.webp?X-Amz-Signature=abc",
	}
}

func TestWebPushGetsOnlyShownNotifications(t *testing.T) {
	devs := &memDevices{devices: []Device{
		{Token: "fcm-old", Format: FormatNotification},
		{Token: "fcm-new", Format: FormatMessaging},
		{Token: endpoint, Format: FormatWebPush, P256dh: "p", Auth: "a"},
	}}
	fcm, web := &recFCM{}, &recWeb{invalid: []string{endpoint}}
	s := NewSyncService(fcm, devs).WithWebPush(web, "BKey")

	s.NotifyUser(alice, messageNote())
	if len(fcm.notes) != 2 || len(web.notes) != 1 {
		t.Fatalf("fcm %d, web %d pushes", len(fcm.notes), len(web.notes))
	}
	if got := web.devices[0]; len(got) != 1 || got[0].P256dh != "p" || got[0].Auth != "a" {
		t.Fatalf("web devices = %+v", got)
	}
	n := web.notes[0]
	if n.Title != "general" || n.Tag != roomID || n.Conversation["sender_avatar"] == "" || n.Conversation["text"] != "" ||
		n.Image != messageNote().Image {
		t.Fatalf("web note = %+v", n)
	}
	// The shown FCM push (older apps) keeps the image; the data-only one
	// carries it in its conversation keys instead.
	if fcm.notes[0].Image != messageNote().Image || fcm.notes[1].Image != "" {
		t.Fatalf("fcm notes = %+v", fcm.notes)
	}
	// A gone subscription is dropped.
	if !slices.Equal(devs.deleted, []string{endpoint}) {
		t.Fatalf("deleted = %v", devs.deleted)
	}

	// Data-only pushes (conversation lines while cooling down, text_read)
	// never reach Web Push.
	web.notes, web.invalid = nil, nil
	s.NotifyUser(alice, Notification{Conversation: map[string]string{"type": "text_read", "room_id": roomID}})
	if len(web.notes) != 0 {
		t.Fatalf("silent web push sent: %+v", web.notes)
	}
}

func TestWebPushWithoutFCM(t *testing.T) {
	devs := &memDevices{devices: []Device{
		{Token: "fcm-old", Format: FormatNotification},
		{Token: endpoint, Format: FormatWebPush},
	}}
	web := &recWeb{}
	s := NewSyncService(nil, devs).WithWebPush(web, "BKey")
	if !s.Enabled() || !s.WebPushEnabled() || s.WebPushKey() != "BKey" {
		t.Fatal("web-only service disabled")
	}
	s.NotifyUser(alice, messageNote())
	if len(web.notes) != 1 {
		t.Fatalf("web pushes = %d", len(web.notes))
	}
	if fcmOnly := NewSyncService(&recFCM{}, devs); fcmOnly.WebPushEnabled() || fcmOnly.WebPushKey() != "" {
		t.Fatal("web push enabled without a web sender")
	}
}

type fakeWebClient struct {
	mu   sync.Mutex
	sent map[string]webPayload
	opts webpush.Options
	errs map[string]error
}

func (f *fakeWebClient) Send(_ context.Context, sub webpush.Subscription, payload []byte, opts webpush.Options) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	var p webPayload
	_ = json.Unmarshal(payload, &p)
	f.sent[sub.Endpoint] = p
	f.opts = opts
	return f.errs[sub.Endpoint]
}

func TestWebPushSender(t *testing.T) {
	const gone = "https://fcm.googleapis.com/fcm/send/gone"
	const broken = "https://updates.push.services.mozilla.com/wpush/v2/broken"
	fc := &fakeWebClient{sent: map[string]webPayload{}, errs: map[string]error{
		gone:   webpush.ErrGone,
		broken: errors.New("webpush: 403 Forbidden: BadJwtToken"),
	}}
	w := &WebPushSender{client: fc}
	n := messageNote()
	n.Tag = "mention:" + roomID
	n.Data["type"] = "text_mention"
	invalid, err := w.Send(context.Background(), []Device{{Token: endpoint}, {Token: gone}, {Token: broken}}, n)
	if !slices.Equal(invalid, []string{gone}) {
		t.Fatalf("invalid = %v", invalid)
	}
	if err == nil || !errors.Is(err, fc.errs[broken]) {
		t.Fatalf("err = %v", err)
	}
	p := fc.sent[endpoint]
	if p.Title != "general" || p.Body != "Alice: hi" || p.Tag != "mention:"+roomID ||
		p.Icon != "/api/avatars/qkUrdzLDoqslx8EEy2cM7Q==" || p.Data["room_id"] != roomID || p.Image != n.Image {
		t.Fatalf("payload = %+v", p)
	}
	if fc.opts.Urgency != webpush.UrgencyHigh || fc.opts.Topic != "m"+roomID {
		t.Fatalf("opts = %+v", fc.opts)
	}
}

func TestWebTopic(t *testing.T) {
	for tag, want := range map[string]string{
		roomID:              roomID,
		"mention:" + roomID: "m" + roomID,
		"":                  "",
		"mention:":          "",
		"a/b:c=d":           "abcd",
		"0123456789012345678901234567890123456789": "01234567890123456789012345678901",
	} {
		if got := webTopic(tag); got != want {
			t.Errorf("webTopic(%q) = %q, want %q", tag, got, want)
		}
	}
}

type errWeb struct {
	errs    map[string]error
	invalid map[string]bool
	notes   []Notification
}

func (e *errWeb) Send(_ context.Context, d []Device, n Notification) ([]string, error) {
	e.notes = append(e.notes, n)
	if e.invalid[d[0].Token] {
		return []string{d[0].Token}, nil
	}
	return nil, e.errs[d[0].Token]
}

func TestTestWebPush(t *testing.T) {
	const fcmEndpoint = "https://fcm.googleapis.com/fcm/send/dVnUq0yLq7c"
	const goneEndpoint = "https://updates.push.services.mozilla.com/wpush/v2/gAAAAA"
	devs := &memDevices{devices: []Device{
		{Token: "fcm-old", Format: FormatNotification},
		{Token: endpoint, Format: FormatWebPush},
		{Token: fcmEndpoint, Format: FormatWebPush},
		{Token: goneEndpoint, Format: FormatWebPush},
	}}
	web := &errWeb{
		errs:    map[string]error{fcmEndpoint: errors.New("web push to fcm.googleapis.com: 403 Forbidden")},
		invalid: map[string]bool{goneEndpoint: true},
	}
	s := NewSyncService(nil, devs).WithWebPush(web, "BKey")

	res, err := s.TestWebPush(context.Background(), alice)
	if err != nil {
		t.Fatal(err)
	}
	if len(res) != 3 || len(web.notes) != 3 {
		t.Fatalf("results = %+v, sent %d", res, len(web.notes))
	}
	if res[0].Endpoint != endpoint || res[0].Host != "web.push.apple.com" || res[0].Error != "" {
		t.Fatalf("ok result = %+v", res[0])
	}
	if res[1].Host != "fcm.googleapis.com" || res[1].Error == "" {
		t.Fatalf("failed result = %+v", res[1])
	}
	if res[2].Error == "" || !slices.Equal(devs.deleted, []string{goneEndpoint}) {
		t.Fatalf("gone result = %+v, deleted %v", res[2], devs.deleted)
	}
	if web.notes[0].Title == "" || web.notes[0].Body == "" {
		t.Fatalf("test push has nothing to show: %+v", web.notes[0])
	}

	if _, err := NewSyncService(&recFCM{}, devs).TestWebPush(context.Background(), alice); !errors.Is(err, ErrWebPushOff) {
		t.Fatalf("fcm-only err = %v", err)
	}
}
