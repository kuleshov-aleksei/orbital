package push

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/kuleshov-aleksei/orbital/internal/service/push/webpush"
)

// webPushTTL is how long a push service keeps a message for an offline
// browser.
const webPushTTL = 24 * time.Hour

// webPayload is what the service worker reads (frontend/sw/sw.template.js).
type webPayload struct {
	Title string            `json:"title"`
	Body  string            `json:"body"`
	Tag   string            `json:"tag,omitempty"`
	Icon  string            `json:"icon,omitempty"`
	Image string            `json:"image,omitempty"`
	Data  map[string]string `json:"data,omitempty"`
}

// webClient is webpush.Client (faked in tests).
type webClient interface {
	Send(ctx context.Context, sub webpush.Subscription, payload []byte, opts webpush.Options) error
}

// WebPushSender delivers notifications to browser push subscriptions.
type WebPushSender struct {
	client webClient
}

// NewWebPushSender sends through c.
func NewWebPushSender(c *webpush.Client) *WebPushSender {
	return &WebPushSender{client: c}
}

// webTopic turns a notification tag into a Topic header value (at most 32
// base64url characters), so a newer push for the same channel replaces an
// undelivered older one. "" when the tag has nothing usable.
func webTopic(tag string) string {
	prefix := ""
	if rest, ok := strings.CutPrefix(tag, "mention:"); ok {
		prefix, tag = "m", rest
	}
	var b strings.Builder
	b.WriteString(prefix)
	for _, r := range tag {
		if b.Len() >= 32 {
			break
		}
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' || r == '_' {
			b.WriteRune(r)
		}
	}
	if b.Len() == len(prefix) {
		return ""
	}
	return b.String()
}

func (w *WebPushSender) Send(ctx context.Context, devices []Device, n Notification) ([]string, error) {
	payload, err := json.Marshal(webPayload{
		Title: n.Title,
		Body:  n.Body,
		Tag:   n.Tag,
		Icon:  n.Conversation["sender_avatar"],
		Image: n.Image,
		Data:  n.Data,
	})
	if err != nil {
		return nil, err
	}
	opts := webpush.Options{TTL: webPushTTL, Urgency: webpush.UrgencyNormal, Topic: webTopic(n.Tag)}
	if n.Data["type"] == "text_mention" {
		opts.Urgency = webpush.UrgencyHigh
	}

	var (
		mu      sync.Mutex
		invalid []string
		errs    []error
		wg      sync.WaitGroup
	)
	for _, d := range devices {
		wg.Go(func() {
			sub := webpush.Subscription{Endpoint: d.Token, P256dh: d.P256dh, Auth: d.Auth}
			err := w.client.Send(ctx, sub, payload, opts)
			mu.Lock()
			defer mu.Unlock()
			switch {
			case err == nil:
			case errors.Is(err, webpush.ErrGone):
				invalid = append(invalid, d.Token)
			default:
				// Service.send logs it. The endpoint path is a capability
				// URL, so only its host goes into the error.
				errs = append(errs, fmt.Errorf("web push to %s: %w", endpointHost(d.Token), err))
			}
		})
	}
	wg.Wait()
	return invalid, errors.Join(errs...)
}

// endpointHost is the push service of an endpoint, for logs.
func endpointHost(endpoint string) string {
	rest, ok := strings.CutPrefix(endpoint, "https://")
	if !ok {
		return "?"
	}
	host, _, _ := strings.Cut(rest, "/")
	return host
}
