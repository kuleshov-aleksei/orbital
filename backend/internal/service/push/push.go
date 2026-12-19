// Package push sends push notifications: Firebase Cloud Messaging for the
// Android app and Web Push (package webpush) for browsers and the PWA.
package push

import (
	"context"
	"errors"
	"log"
	"time"

	"github.com/kuleshov-aleksei/orbital/internal/metrics"
)

// Device push formats (push_devices.format).
const (
	// FormatNotification devices get a notification Android draws itself
	// (apps without ConversationMessagingService).
	FormatNotification = "notification"
	// FormatMessaging devices get data-only pushes and draw one
	// conversation notification per channel themselves.
	FormatMessaging = "messaging"
	// FormatWebPush devices are browser push subscriptions (platform
	// "web"). They get the same shown notifications as FormatNotification
	// and never a push without one: browsers penalise and eventually
	// revoke subscriptions that receive silent pushes.
	FormatWebPush = "webpush"
)

// ValidFormat reports whether f is a known device format ("" counts as
// FormatNotification).
func ValidFormat(f string) bool {
	return f == "" || f == FormatNotification || f == FormatMessaging || f == FormatWebPush
}

// Device is a registered push token and how it wants its pushes. For
// FormatWebPush the token is the subscription endpoint and P256dh/Auth
// are its encryption keys.
type Device struct {
	Token  string
	Format string
	P256dh string
	Auth   string
}

// Notification is one push. Title/Body/Tag/ChannelID/Data are the
// notification for FormatNotification devices; Conversation is the
// data-only payload for FormatMessaging devices. Either part may be empty,
// and then those devices get nothing.
type Notification struct {
	Title string
	Body  string
	// Tag replaces an earlier notification with the same tag on the device
	// (one notification per channel instead of a stack).
	Tag string
	// Data reaches the app when the user taps the notification.
	Data map[string]string
	// ChannelID is the Android notification channel; "" means
	// AndroidChannelID (mentions).
	ChannelID string
	// Conversation is sent as FCM data only to FormatMessaging devices;
	// the app builds the notification from it
	// (ConversationMessagingService.java).
	Conversation map[string]string
	// Image is a short-lived (presigned) URL of a picture to show in the
	// notification: FCM draws it for FormatNotification devices, browsers
	// through the service worker. "" for none.
	Image string
}

// shown reports whether n has a notification for FormatNotification devices.
func (n Notification) shown() bool {
	return n.Title != "" || n.Body != ""
}

// DataOnly reports whether n carries no notification (the FCM message is
// data only).
func (n Notification) DataOnly() bool {
	return !n.shown()
}

// Sender delivers a notification to device tokens. It returns the tokens
// the provider reported as no longer valid.
type Sender interface {
	Send(ctx context.Context, tokens []string, n Notification) (invalid []string, err error)
}

// WebSender delivers a notification to Web Push subscriptions. It returns
// the tokens (endpoints) of subscriptions that no longer exist.
type WebSender interface {
	Send(ctx context.Context, devices []Device, n Notification) (invalid []string, err error)
}

// DeviceStore is the token storage (repository.PushDeviceRepository).
type DeviceStore interface {
	DevicesForUser(userID string) ([]Device, error)
	// UserIDs lists the users with at least one registered device.
	UserIDs() ([]string, error)
	Delete(token string) error
}

// Service fans notifications out to a user's devices in the background.
type Service struct {
	sender  Sender
	web     WebSender
	webKey  string
	devices DeviceStore
	timeout time.Duration
	// sync runs sends inline (tests).
	sync bool
}

// NewService returns a push service; nil sender or store disables it.
// sender (FCM) may be nil when only Web Push is configured.
func NewService(sender Sender, devices DeviceStore) *Service {
	return &Service{sender: sender, devices: devices, timeout: 15 * time.Second}
}

// NewSyncService is NewService with sends done on the caller's goroutine.
func NewSyncService(sender Sender, devices DeviceStore) *Service {
	s := NewService(sender, devices)
	s.sync = true
	return s
}

// WithWebPush adds Web Push delivery and returns s. publicKey is the VAPID
// key browsers subscribe with.
func (s *Service) WithWebPush(web WebSender, publicKey string) *Service {
	s.web = web
	s.webKey = publicKey
	return s
}

// Enabled reports whether pushes can be sent.
func (s *Service) Enabled() bool {
	return s != nil && (s.sender != nil || s.web != nil) && s.devices != nil
}

// WebPushEnabled reports whether browser subscriptions get pushes.
func (s *Service) WebPushEnabled() bool {
	return s.Enabled() && s.web != nil
}

// WebPushKey is the VAPID public key for PushManager.subscribe(), "" when
// Web Push is off.
func (s *Service) WebPushKey() string {
	if !s.WebPushEnabled() {
		return ""
	}
	return s.webKey
}

// UsersWithDevices lists the users who can receive pushes at all.
func (s *Service) UsersWithDevices() []string {
	if !s.Enabled() {
		return nil
	}
	ids, err := s.devices.UserIDs()
	if err != nil {
		log.Printf("[Push] Failed to list users with devices: %v", err)
		return nil
	}
	return ids
}

// NotifyUser sends n to every device of userID. It never blocks on the
// provider: the send runs in the background with a timeout.
func (s *Service) NotifyUser(userID string, n Notification) {
	if !s.Enabled() {
		return
	}
	devices, err := s.devices.DevicesForUser(userID)
	if err != nil {
		log.Printf("[Push] Failed to load devices of %s: %v", userID, err)
		return
	}
	var shown, data []string
	var web []Device
	for _, d := range devices {
		switch d.Format {
		case FormatWebPush:
			web = append(web, d)
		case FormatMessaging:
			data = append(data, d.Token)
		default:
			shown = append(shown, d.Token)
		}
	}
	note := Notification{Title: n.Title, Body: n.Body, Tag: n.Tag, Data: n.Data, ChannelID: n.ChannelID, Image: n.Image}
	var batches []batch
	if s.sender != nil && len(shown) > 0 && n.shown() {
		batches = append(batches, batch{tokens: shown, note: note})
	}
	if s.sender != nil && len(data) > 0 && n.Conversation != nil {
		batches = append(batches, batch{tokens: data, note: Notification{Data: n.Conversation}})
	}
	// Web Push only ever gets a notification it can show. The sender's
	// avatar comes from the conversation line, when there is one.
	if s.web != nil && len(web) > 0 && n.shown() {
		if avatar := n.Conversation["sender_avatar"]; avatar != "" {
			note.Conversation = map[string]string{"sender_avatar": avatar}
		}
		batches = append(batches, batch{web: web, note: note})
	}
	if len(batches) == 0 {
		return
	}
	if s.sync {
		s.send(userID, batches)
		return
	}
	go s.send(userID, batches)
}

type batch struct {
	tokens []string
	// web is set for a Web Push batch (tokens is then unused).
	web  []Device
	note Notification
}

func (s *Service) send(userID string, batches []batch) {
	ctx, cancel := context.WithTimeout(context.Background(), s.timeout)
	defer cancel()
	for _, b := range batches {
		var invalid []string
		var err error
		start := time.Now()
		if b.web != nil {
			invalid, err = s.web.Send(ctx, b.web, b.note)
			metrics.Observe(metrics.ServicePushWebPush, start, err)
		} else {
			invalid, err = s.sender.Send(ctx, b.tokens, b.note)
			metrics.Observe(metrics.ServicePushFCM, start, err)
		}
		if err != nil {
			log.Printf("[Push] Failed to notify %s: %v", userID, err)
		}
		for _, t := range invalid {
			if err := s.devices.Delete(t); err != nil {
				log.Printf("[Push] Failed to drop invalid token: %v", err)
			}
		}
	}
}

// WebPushTestResult is the outcome of a test push to one browser
// subscription: Error is "" when the push service accepted it.
type WebPushTestResult struct {
	Endpoint string `json:"endpoint"`
	Host     string `json:"host"`
	Error    string `json:"error,omitempty"`
}

// ErrWebPushOff is returned by TestWebPush when Web Push isn't configured.
var ErrWebPushOff = errors.New("web push is not configured")

// TestWebPush sends a test notification to each browser subscription of
// userID, one at a time and right away (no active-session rule, no
// cooldown), and reports how each push service answered. A development
// aid: the route is only registered in development mode.
func (s *Service) TestWebPush(ctx context.Context, userID string) ([]WebPushTestResult, error) {
	if !s.WebPushEnabled() {
		return nil, ErrWebPushOff
	}
	devices, err := s.devices.DevicesForUser(userID)
	if err != nil {
		return nil, err
	}
	note := Notification{
		Title: "Orbital test",
		Body:  "Web Push works on this device.",
		Tag:   "test",
		Data:  map[string]string{"type": "test"},
	}
	ctx, cancel := context.WithTimeout(ctx, s.timeout)
	defer cancel()
	results := []WebPushTestResult{}
	for _, d := range devices {
		if d.Format != FormatWebPush {
			continue
		}
		res := WebPushTestResult{Endpoint: d.Token, Host: endpointHost(d.Token)}
		invalid, err := s.web.Send(ctx, []Device{d}, note)
		switch {
		case len(invalid) > 0:
			res.Error = "subscription is gone (removed)"
			if err := s.devices.Delete(d.Token); err != nil {
				log.Printf("[Push] Failed to drop invalid token: %v", err)
			}
		case err != nil:
			res.Error = err.Error()
		}
		results = append(results, res)
	}
	return results, nil
}
