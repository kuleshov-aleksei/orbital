package orbitalbot

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math/rand/v2"
	"net"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/gorilla/websocket"
)

// Frame limits differ by direction: the server reads frames of at most
// 16 KiB, but sends up to 8 MiB (ready carries every registered command).
const (
	maxIncomingFrameBytes = 8 << 20
	maxOutgoingFrameBytes = 16 << 10
)

const (
	writeTimeout = 10 * time.Second
	// defaultHelloTimeout bounds the wait for hello after the upgrade.
	defaultHelloTimeout = 15 * time.Second
)

// errHeartbeatNotAcked ends a session whose server stopped acknowledging
// heartbeats (a half-open connection).
var errHeartbeatNotAcked = errors.New("heartbeat not acknowledged")

// Close codes after which reconnecting can't help: fix the cause first.
var fatalCloseCodes = map[int]string{
	4001: "bad or missing token",
	4002: "the bot is not approved (pending or rejected review)",
	4003: "the bot is suspended by the server owner",
	4004: "an intent is unknown or not approved",
	4010: "unsupported API version",
	4011: "the token was regenerated, or the bot moved to a new owner",
	4012: "the bot was deleted",
}

// FatalCloseError is returned by Run when the gateway closed with a code
// after which reconnecting can't help (4001–4004, 4010–4012).
type FatalCloseError struct {
	Code   int
	Reason string
}

func (e *FatalCloseError) Error() string {
	return fmt.Sprintf("orbitalbot: gateway closed with %d (%s): %s", e.Code, fatalCloseCodes[e.Code], e.Reason)
}

// IsFatalClose reports whether a close code is fatal.
func IsFatalClose(code int) bool {
	_, ok := fatalCloseCodes[code]
	return ok
}

// Run connects to the gateway and keeps the connection up, reconnecting with
// backoff, until ctx ends (it then returns ctx.Err()) or the gateway closes
// with a fatal code (a *FatalCloseError).
func (c *Client) Run(ctx context.Context) error {
	attempt := 0
	for {
		res := c.session(ctx)
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if IsFatalClose(res.code) {
			return &FatalCloseError{Code: res.code, Reason: res.reason}
		}
		if res.ready {
			attempt = 0
		}
		delay := c.backoff(attempt)
		attempt = min(attempt+1, 4)
		what := fmt.Sprintf("close %d", res.code)
		if res.code == 0 {
			what = res.err.Error()
		}
		c.log.Printf("gateway disconnected (%s); reconnecting in %s", what, delay.Round(100*time.Millisecond))
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(delay):
		}
	}
}

// backoff never comes back sooner than one identify per 5 s allows.
func (c *Client) backoff(attempt int) time.Duration {
	d := c.backoffBase << attempt
	if d > c.backoffMax || d <= 0 {
		d = c.backoffMax
	}
	if c.jitter > 0 {
		d += rand.N(c.jitter)
	}
	return d
}

type sessionResult struct {
	code   int // the close code, 0 for network errors
	reason string
	err    error
	ready  bool // the session reached ready
}

// session runs one gateway connection until it closes. It ends early, and
// Run reconnects, when a heartbeat goes unacknowledged, a heartbeat can't be
// written, or the server stays silent for two and a half intervals.
func (c *Client) session(ctx context.Context) sessionResult {
	wsURL := "ws" + strings.TrimPrefix(c.baseURL, "http") + "/api/bot/v1/gateway?v=1"
	header := http.Header{"Authorization": {"Bot " + c.token}}
	ws, resp, err := c.dialer.DialContext(ctx, wsURL, header)
	if resp != nil && resp.Body != nil {
		_ = resp.Body.Close()
	}
	if err != nil {
		if resp != nil {
			err = fmt.Errorf("gateway upgrade failed: HTTP %d", resp.StatusCode)
		}
		return sessionResult{err: err}
	}
	ws.SetReadLimit(maxIncomingFrameBytes)

	// sctx is this connection's lifetime: cancelling it closes the socket,
	// which ends the read loop below.
	sctx, cancel := context.WithCancel(ctx)
	defer cancel()
	var (
		failOnce  sync.Once
		failMu    sync.Mutex
		failCause error
	)
	fail := func(err error) {
		failOnce.Do(func() {
			failMu.Lock()
			failCause = err
			failMu.Unlock()
			cancel()
		})
	}
	cause := func() error {
		failMu.Lock()
		defer failMu.Unlock()
		return failCause
	}

	var wmu sync.Mutex
	write := func(op string, d any) error {
		f := map[string]any{"op": op}
		if d != nil {
			f["d"] = d
		}
		b, err := json.Marshal(f)
		if err != nil {
			return err
		}
		if len(b) > maxOutgoingFrameBytes {
			return fmt.Errorf("orbitalbot: %s frame is %d bytes, over the gateway's %d", op, len(b), maxOutgoingFrameBytes)
		}
		wmu.Lock()
		defer wmu.Unlock()
		_ = ws.SetWriteDeadline(time.Now().Add(writeTimeout))
		return ws.WriteMessage(websocket.TextMessage, b)
	}
	go func() {
		<-sctx.Done()
		if ctx.Err() != nil {
			wmu.Lock()
			_ = ws.SetWriteDeadline(time.Now().Add(time.Second))
			_ = ws.WriteMessage(websocket.CloseMessage, websocket.FormatCloseMessage(websocket.CloseNormalClosure, ""))
			wmu.Unlock()
		}
		_ = ws.Close()
	}()

	// Until hello, wait at most helloTimeout; after it, the server sends at
	// least a heartbeat_ack per interval, so silence means a dead link.
	_ = ws.SetReadDeadline(time.Now().Add(c.helloTimeout))
	var silence time.Duration
	var acked atomic.Bool
	acked.Store(true) // nothing sent yet

	res := sessionResult{}
	for {
		_, data, err := ws.ReadMessage()
		if err != nil {
			var ce *websocket.CloseError
			var ne net.Error
			switch {
			case cause() != nil:
				res.err = cause()
			case errors.As(err, &ce):
				res.code, res.reason = ce.Code, ce.Text
			case errors.As(err, &ne) && ne.Timeout():
				if silence == 0 {
					res.err = fmt.Errorf("no hello within %s", c.helloTimeout)
				} else {
					res.err = fmt.Errorf("gateway silent for %s", silence)
				}
			default:
				res.err = err
			}
			return res
		}
		if silence > 0 {
			_ = ws.SetReadDeadline(time.Now().Add(silence))
			// Any frame shows the link is alive: a heartbeat_ack can queue
			// behind a large ready on a slow link.
			acked.Store(true)
		}
		var f Frame
		if err := json.Unmarshal(data, &f); err != nil {
			continue // not a frame we understand
		}
		switch f.Op {
		case OpHello:
			if silence > 0 {
				continue // one heartbeat loop per connection
			}
			var h Hello
			_ = json.Unmarshal(f.D, &h)
			interval := time.Duration(h.HeartbeatIntervalMS) * time.Millisecond
			if interval <= 0 {
				interval = 30 * time.Second
			}
			silence = 2*interval + interval/2
			_ = ws.SetReadDeadline(time.Now().Add(silence))
			go heartbeat(sctx, interval, &acked, write, fail)
			if err := write(OpIdentify, identify{Intents: c.intents, Client: c.info}); err != nil {
				return sessionResult{err: err}
			}
		case OpHeartbeatAck:
			// Counted above, with every frame.
		case OpReady:
			var r Ready
			if err := json.Unmarshal(f.D, &r); err != nil {
				c.log.Printf("bad ready payload: %v", err)
				continue
			}
			res.ready = true
			c.log.Printf("ready as %s, intents %v", r.BotUser.Name, r.GrantedIntents)
			for _, w := range r.Warnings {
				c.log.Printf("server warning: %s", w)
			}
			c.emitReady(sctx, &r)
		case OpDispatch:
			c.emit(ctx, f.T, f.D)
		case OpReconnect:
			c.log.Printf("server asked to reconnect")
			res.code = 4000
			return res
		default:
			// Ops newer than this client: ignore.
		}
	}
}

// heartbeat sends a heartbeat every interval. A heartbeat still
// unacknowledged (no frame at all came since) when the next is due, or one that can't be written, ends
// the session through fail.
func heartbeat(ctx context.Context, every time.Duration, acked *atomic.Bool, write func(string, any) error, fail func(error)) {
	t := time.NewTicker(every)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			if !acked.Swap(false) {
				fail(errHeartbeatNotAcked)
				return
			}
			if err := write(OpHeartbeat, nil); err != nil {
				fail(fmt.Errorf("heartbeat failed: %w", err))
				return
			}
		}
	}
}
