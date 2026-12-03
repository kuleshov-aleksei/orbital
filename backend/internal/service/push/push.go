// Package push sends mobile push notifications (Firebase Cloud Messaging).
package push

import (
	"context"
	"log"
	"time"
)

// Device push formats (push_devices.format).
const (
	// FormatNotification devices get a notification Android draws itself
	// (apps without ConversationMessagingService).
	FormatNotification = "notification"
	// FormatMessaging devices get data-only pushes and draw one
	// conversation notification per channel themselves.
	FormatMessaging = "messaging"
)

// ValidFormat reports whether f is a known device format ("" counts as
// FormatNotification).
func ValidFormat(f string) bool {
	return f == "" || f == FormatNotification || f == FormatMessaging
}

// Device is a registered push token and how it wants its pushes.
type Device struct {
	Token  string
	Format string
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
	devices DeviceStore
	timeout time.Duration
	// sync runs sends inline (tests).
	sync bool
}

// NewService returns a push service; nil sender or store disables it.
func NewService(sender Sender, devices DeviceStore) *Service {
	return &Service{sender: sender, devices: devices, timeout: 15 * time.Second}
}

// NewSyncService is NewService with sends done on the caller's goroutine.
func NewSyncService(sender Sender, devices DeviceStore) *Service {
	s := NewService(sender, devices)
	s.sync = true
	return s
}

// Enabled reports whether pushes can be sent.
func (s *Service) Enabled() bool {
	return s != nil && s.sender != nil && s.devices != nil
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
	for _, d := range devices {
		if d.Format == FormatMessaging {
			data = append(data, d.Token)
		} else {
			shown = append(shown, d.Token)
		}
	}
	var batches []batch
	if len(shown) > 0 && n.shown() {
		batches = append(batches, batch{tokens: shown, note: Notification{
			Title: n.Title, Body: n.Body, Tag: n.Tag, Data: n.Data, ChannelID: n.ChannelID,
		}})
	}
	if len(data) > 0 && n.Conversation != nil {
		batches = append(batches, batch{tokens: data, note: Notification{Data: n.Conversation}})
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
	note   Notification
}

func (s *Service) send(userID string, batches []batch) {
	ctx, cancel := context.WithTimeout(context.Background(), s.timeout)
	defer cancel()
	for _, b := range batches {
		invalid, err := s.sender.Send(ctx, b.tokens, b.note)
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
