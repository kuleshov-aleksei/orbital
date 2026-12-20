// Package orbitalbot is a small client of the Orbital Bot API v1: the
// gateway (events, heartbeats, reconnects) and REST (actions, rate-limit
// retries). It is a Go port of the reference client served with every
// server's docs (<server>/api/bot/v1/docs/examples/orbital-bot.mjs); the
// protocol is described in <server>/api/bot/v1/docs/llms.txt.
//
//	bot, err := orbitalbot.New(orbitalbot.Options{BaseURL: url, Token: token, Intents: []string{"interactions"}})
//	bot.OnReady(func(ctx context.Context, r *orbitalbot.Ready) { _ = bot.RegisterCommands(ctx, commands) })
//	bot.OnInteraction(func(ctx context.Context, it *orbitalbot.Interaction) { ... })
//	err = bot.Run(ctx) // returns a *FatalCloseError when reconnecting can't help
//
// The token is sent only in the Authorization header, of the gateway upgrade
// and of REST calls. The Client never logs it and String() redacts it.
package orbitalbot

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"net/url"
	"os"
	"runtime/debug"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

// Options configures a Client.
type Options struct {
	// BaseURL of the Orbital server, e.g. https://orbital.example.com, or
	// http://backend:8080 on a private Docker network.
	BaseURL string
	// Token is the bot token. Read it from the environment; never log it.
	Token string
	// Intents to request in identify; each must be approved for the bot.
	Intents []string
	// Client names the bot in server logs (optional).
	Client *ClientInfo
	// Logger for connection events (default: stderr). Handlers log on their own.
	Logger *log.Logger
	// HTTPClient for REST calls (default: a client with a 30 s timeout).
	HTTPClient *http.Client
}

// Client is a connection to one Orbital server as one bot. Register handlers
// before Run. Safe for concurrent use.
type Client struct {
	baseURL string
	api     string
	token   string
	intents []string
	info    *ClientInfo
	log     *log.Logger
	http    *http.Client
	dialer  *websocket.Dialer

	// backoffBase and backoffMax pace reconnects. The server allows one
	// identify per 5 s per bot, so the base stays above that.
	backoffBase  time.Duration
	backoffMax   time.Duration
	jitter       time.Duration
	helloTimeout time.Duration
	// retryBase and retryMax pace RegisterCommands retries.
	retryBase time.Duration
	retryMax  time.Duration

	mu       sync.RWMutex
	handlers map[string][]func(context.Context, json.RawMessage)
	onReady  []func(context.Context, *Ready)
	ready    *Ready
}

// New checks the options and builds a Client. It does not connect.
func New(o Options) (*Client, error) {
	u, err := url.Parse(strings.TrimRight(o.BaseURL, "/"))
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return nil, fmt.Errorf("orbitalbot: BaseURL must be an http(s) URL, got %q", o.BaseURL)
	}
	if strings.TrimSpace(o.Token) == "" {
		return nil, errors.New("orbitalbot: Token is empty")
	}
	c := &Client{
		baseURL:      u.String(),
		api:          u.String() + "/api/bot/v1",
		token:        strings.TrimSpace(o.Token),
		intents:      append([]string{}, o.Intents...),
		info:         o.Client,
		log:          o.Logger,
		http:         o.HTTPClient,
		dialer:       &websocket.Dialer{HandshakeTimeout: 15 * time.Second, Proxy: http.ProxyFromEnvironment},
		backoffBase:  5500 * time.Millisecond,
		backoffMax:   30 * time.Second,
		jitter:       time.Second,
		helloTimeout: defaultHelloTimeout,
		retryBase:    time.Second,
		retryMax:     time.Minute,
		handlers:     map[string][]func(context.Context, json.RawMessage){},
	}
	if c.log == nil {
		c.log = log.New(os.Stderr, "[orbitalbot] ", log.LstdFlags)
	}
	if c.http == nil {
		c.http = &http.Client{Timeout: 30 * time.Second}
	}
	return c, nil
}

// String describes the client without its token.
func (c *Client) String() string {
	return fmt.Sprintf("orbitalbot.Client{baseURL: %q, intents: %v, token: [redacted]}", c.baseURL, c.intents)
}

// GoString keeps %#v from printing the token.
func (c *Client) GoString() string { return c.String() }

// On registers a handler of a dispatch event (its raw payload). Handlers run
// in their own goroutine; a panic is logged, not fatal.
func (c *Client) On(event string, fn func(ctx context.Context, d json.RawMessage)) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.handlers[event] = append(c.handlers[event], fn)
}

// OnReady registers a handler run after every ready (every (re)connect).
// Its ctx ends when that connection closes, so work started for one
// connection never overlaps the next one's. Register slash commands here,
// with RegisterCommands: the server drops them after 12 h away.
func (c *Client) OnReady(fn func(ctx context.Context, r *Ready)) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.onReady = append(c.onReady, fn)
}

// OnInteraction registers a handler of interaction_create. Answer within 3 s
// (Callback), with a defer first for slow work.
func (c *Client) OnInteraction(fn func(ctx context.Context, it *Interaction)) {
	c.On(EventInteractionCreate, func(ctx context.Context, d json.RawMessage) {
		var it Interaction
		if err := json.Unmarshal(d, &it); err != nil {
			c.log.Printf("bad interaction_create payload: %v", err)
			return
		}
		fn(ctx, &it)
	})
}

// Ready returns the snapshot of the current connection, or nil.
func (c *Client) Ready() *Ready {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.ready
}

func (c *Client) emit(ctx context.Context, event string, d json.RawMessage) {
	c.mu.RLock()
	hs := append([]func(context.Context, json.RawMessage){}, c.handlers[event]...)
	c.mu.RUnlock()
	for _, fn := range hs {
		c.spawn(event, func() { fn(ctx, d) })
	}
}

func (c *Client) emitReady(ctx context.Context, r *Ready) {
	c.mu.Lock()
	c.ready = r
	hs := append([]func(context.Context, *Ready){}, c.onReady...)
	c.mu.Unlock()
	for _, fn := range hs {
		c.spawn(OpReady, func() { fn(ctx, r) })
	}
}

func (c *Client) spawn(name string, fn func()) {
	go func() {
		defer func() {
			if p := recover(); p != nil {
				c.log.Printf("handler of %s panicked: %v\n%s", name, p, debug.Stack())
			}
		}()
		fn()
	}()
}
