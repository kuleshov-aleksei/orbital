package webpush

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// Urgency values (RFC 8030 §5.3).
const (
	UrgencyNormal = "normal"
	UrgencyHigh   = "high"
)

// ErrGone means the subscription no longer exists (404/410): drop it.
var ErrGone = errors.New("webpush: subscription gone")

// Options are the per-message delivery hints (RFC 8030 §5).
type Options struct {
	// TTL is how long the push service keeps an undelivered message.
	TTL time.Duration
	// Urgency is UrgencyNormal (default) or UrgencyHigh.
	Urgency string
	// Topic replaces an undelivered message with the same topic. At most
	// 32 characters of the base64url alphabet; other values are dropped.
	Topic string
}

var topicPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{1,32}$`)

// Client posts encrypted messages to push services.
type Client struct {
	VAPID *VAPID
	HTTP  *http.Client
	// AllowEndpoint vets endpoints before any request; nil allows all
	// (tests against a local server).
	AllowEndpoint func(string) bool
}

// NewClient returns a client with a 10 s request timeout that only talks
// to known push services (AllowedEndpoint).
func NewClient(v *VAPID) *Client {
	return &Client{
		VAPID: v,
		HTTP: &http.Client{
			Timeout: 10 * time.Second,
			// A push service answers directly; never follow a redirect elsewhere.
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		},
		AllowEndpoint: AllowedEndpoint,
	}
}

// Send encrypts payload and delivers it to the subscription's push service.
// It returns ErrGone when the subscription has expired or was revoked;
// other failures include the service's reason (Apple answers with JSON
// such as {"reason":"BadJwtToken"}).
func (c *Client) Send(ctx context.Context, sub Subscription, payload []byte, opts Options) error {
	if c.AllowEndpoint != nil && !c.AllowEndpoint(sub.Endpoint) {
		return ErrGone // not a push service: drop the registration
	}
	body, err := Encrypt(payload, sub)
	if err != nil {
		return err
	}
	auth, err := c.VAPID.Header(sub.Endpoint)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, sub.Endpoint, bytes.NewReader(body))
	if err != nil {
		return err
	}
	ttl := max(int(opts.TTL.Seconds()), 0)
	req.Header.Set("Authorization", auth)
	req.Header.Set("Content-Encoding", "aes128gcm")
	req.Header.Set("Content-Type", "application/octet-stream")
	req.Header.Set("TTL", strconv.Itoa(ttl))
	if opts.Urgency != "" {
		req.Header.Set("Urgency", opts.Urgency)
	}
	if topicPattern.MatchString(opts.Topic) {
		req.Header.Set("Topic", opts.Topic)
	}
	resp, err := c.HTTP.Do(req)
	if err != nil {
		// Drop the URL: the endpoint path identifies the subscription.
		var ue *url.Error
		if errors.As(err, &ue) {
			return fmt.Errorf("webpush: %s: %w", ue.Op, ue.Err)
		}
		return err
	}
	defer func() { _ = resp.Body.Close() }()
	reason, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
	switch {
	case resp.StatusCode >= 200 && resp.StatusCode < 300:
		return nil
	case resp.StatusCode == http.StatusNotFound || resp.StatusCode == http.StatusGone:
		return ErrGone
	default:
		return fmt.Errorf("webpush: %s: %s", resp.Status, strings.TrimSpace(string(reason)))
	}
}

// pushHosts are the push services browsers subscribe with: Chrome, Edge
// (also WNS), Firefox, Safari/iOS. Endpoints come from the client, so only
// these are ever contacted; anything else would let a user make the
// server POST to an address of their choosing.
var pushHosts = []string{
	"fcm.googleapis.com",
	"android.googleapis.com",
	".push.apple.com",
	"updates.push.services.mozilla.com",
	".push.services.mozilla.com",
	".notify.windows.com",
}

// AllowedEndpoint reports whether endpoint is an https URL on a known push
// service.
func AllowedEndpoint(endpoint string) bool {
	u, err := url.Parse(endpoint)
	if err != nil || u.Scheme != "https" || u.User != nil || u.Port() != "" {
		return false
	}
	host := strings.ToLower(u.Hostname())
	for _, h := range pushHosts {
		if strings.HasPrefix(h, ".") {
			if strings.HasSuffix(host, h) {
				return true
			}
		} else if host == h {
			return true
		}
	}
	return false
}
