package orbitalbot

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math/rand/v2"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

// maxFrameBytes is the gateway's frame limit (16 KiB).
const maxFrameBytes = 16 << 10

const writeTimeout = 10 * time.Second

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

// session runs one gateway connection until it closes.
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
	ws.SetReadLimit(maxFrameBytes)

	sctx, cancel := context.WithCancel(ctx)
	defer cancel()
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
		wmu.Lock()
		defer wmu.Unlock()
		_ = ws.SetWriteDeadline(time.Now().Add(writeTimeout))
		return ws.WriteMessage(websocket.TextMessage, b)
	}
	// Closing the socket ends the read loop below.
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

	res := sessionResult{}
	for {
		_, data, err := ws.ReadMessage()
		if err != nil {
			var ce *websocket.CloseError
			if errors.As(err, &ce) {
				res.code, res.reason = ce.Code, ce.Text
			} else {
				res.err = err
			}
			return res
		}
		var f Frame
		if err := json.Unmarshal(data, &f); err != nil {
			continue // not a frame we understand
		}
		switch f.Op {
		case OpHello:
			var h Hello
			_ = json.Unmarshal(f.D, &h)
			interval := time.Duration(h.HeartbeatIntervalMS) * time.Millisecond
			if interval <= 0 {
				interval = 30 * time.Second
			}
			go heartbeat(sctx, interval, write)
			if err := write(OpIdentify, identify{Intents: c.intents, Client: c.info}); err != nil {
				return sessionResult{err: err}
			}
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
			c.emitReady(ctx, &r)
		case OpDispatch:
			c.emit(ctx, f.T, f.D)
		case OpReconnect:
			c.log.Printf("server asked to reconnect")
			res.code = 4000
			return res
		default:
			// heartbeat_ack, and ops newer than this client: ignore.
		}
	}
}

func heartbeat(ctx context.Context, every time.Duration, write func(string, any) error) {
	t := time.NewTicker(every)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			if write(OpHeartbeat, nil) != nil {
				return
			}
		}
	}
}
