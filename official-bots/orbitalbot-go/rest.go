package orbitalbot

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	mathrand "math/rand/v2"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"time"
)

// maxRetries429 is how many times a rate-limited call is retried.
const maxRetries429 = 3

// APIError is a REST error answer: {code, message, errors?}.
type APIError struct {
	Status       int               `json:"-"`
	Code         string            `json:"code"`
	Message      string            `json:"message"`
	Errors       map[string]string `json:"errors,omitempty"`
	RetryAfterMS int64             `json:"retry_after_ms,omitempty"`
}

func (e *APIError) Error() string {
	s := fmt.Sprintf("orbitalbot: HTTP %d %s: %s", e.Status, e.Code, e.Message)
	if len(e.Errors) > 0 {
		s += fmt.Sprintf(" %v", e.Errors)
	}
	return s
}

// Do calls the REST API: path is relative to /api/bot/v1 and already
// escaped. body (if not nil) is sent as JSON; a JSON answer is decoded into
// out (if not nil). A 429 is retried after retry_after_ms (up to 3 times);
// every POST carries an Idempotency-Key, the same on each retry, so a retry
// never sends twice. Other errors are returned as *APIError.
func (c *Client) Do(ctx context.Context, method, path string, body, out any) error {
	var payload []byte
	if body != nil {
		var err error
		if payload, err = json.Marshal(body); err != nil {
			return err
		}
	}
	idemKey := ""
	if method == http.MethodPost {
		idemKey = newUUID()
	}
	for attempt := 0; ; attempt++ {
		req, err := http.NewRequestWithContext(ctx, method, c.api+path, bytes.NewReader(payload))
		if err != nil {
			return err
		}
		req.Header.Set("Authorization", "Bot "+c.token)
		req.Header.Set("Accept", "application/json")
		if body != nil {
			req.Header.Set("Content-Type", "application/json")
		}
		if idemKey != "" {
			req.Header.Set("Idempotency-Key", idemKey)
		}
		res, err := c.http.Do(req)
		if err != nil {
			return err
		}
		data, err := io.ReadAll(io.LimitReader(res.Body, 4<<20))
		_ = res.Body.Close()
		if err != nil {
			return err
		}
		if res.StatusCode >= 200 && res.StatusCode < 300 {
			if out != nil && len(bytes.TrimSpace(data)) > 0 {
				return json.Unmarshal(data, out)
			}
			return nil
		}
		apiErr := &APIError{Status: res.StatusCode}
		if json.Unmarshal(data, apiErr) != nil || apiErr.Code == "" {
			apiErr.Code, apiErr.Message = "error", http.StatusText(res.StatusCode)
		}
		if res.StatusCode != http.StatusTooManyRequests || attempt >= maxRetries429 {
			return apiErr
		}
		wait := time.Duration(apiErr.RetryAfterMS) * time.Millisecond
		if wait <= 0 {
			if s, err := strconv.Atoi(res.Header.Get("Retry-After")); err == nil {
				wait = time.Duration(s) * time.Second
			} else {
				wait = time.Second
			}
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(wait):
		}
	}
}

// IsTemporary reports whether a REST error may go away on its own: a
// network failure, a timeout, or a 408, 429, 500, 502, 503 or 504 answer.
// Validation and permission errors (400, 403, 409, …) are not temporary.
// A cancelled context is not either: the caller stopped.
func IsTemporary(err error) bool {
	if err == nil || errors.Is(err, context.Canceled) {
		return false
	}
	var ae *APIError
	if errors.As(err, &ae) {
		switch ae.Status {
		case http.StatusRequestTimeout, http.StatusTooManyRequests, http.StatusInternalServerError,
			http.StatusBadGateway, http.StatusServiceUnavailable, http.StatusGatewayTimeout:
			return true
		}
		return false
	}
	if errors.Is(err, context.DeadlineExceeded) || errors.Is(err, io.ErrUnexpectedEOF) || errors.Is(err, io.EOF) {
		return true
	}
	var ue *url.Error
	var ne net.Error
	return errors.As(err, &ue) || errors.As(err, &ne)
}

// CommandsRejectedError is returned by RegisterCommands when the server
// refused the command set itself (invalid fields, a taken name, a bot that
// isn't approved): retrying the same set can't help. Errors maps field
// paths such as "0.options.1.name" to what is wrong.
type CommandsRejectedError struct{ *APIError }

func (e *CommandsRejectedError) Error() string {
	return "orbitalbot: commands rejected: " + e.APIError.Error()
}

func (e *CommandsRejectedError) Unwrap() error { return e.APIError }

// PutCommands replaces the bot's slash commands, once. Most bots want
// RegisterCommands, which retries.
func (c *Client) PutCommands(ctx context.Context, cmds []Command) error {
	if cmds == nil {
		cmds = []Command{}
	}
	return c.Do(ctx, http.MethodPut, "/commands", cmds, nil)
}

// RegisterCommands replaces the bot's slash commands, retrying temporary
// failures (IsTemporary) with exponential backoff (1 s doubling to 1 min)
// until it succeeds or ctx ends. Call it from OnReady with the handler's
// ctx: it then stops when that connection closes, and the next ready
// starts again. A refused command set comes back as *CommandsRejectedError;
// a cancelled ctx as ctx.Err().
func (c *Client) RegisterCommands(ctx context.Context, cmds []Command) error {
	delay := c.retryBase
	for attempt := 1; ; attempt++ {
		err := c.PutCommands(ctx, cmds)
		if err == nil {
			return nil
		}
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if !IsTemporary(err) {
			var ae *APIError
			if errors.As(err, &ae) {
				return &CommandsRejectedError{APIError: ae}
			}
			return err
		}
		wait := delay
		if delay >= 4 {
			wait += mathrand.N(delay / 4)
		}
		c.log.Printf("registering commands failed (attempt %d): %v; retrying in %s", attempt, err, wait.Round(100*time.Millisecond))
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(wait):
		}
		delay = min(delay*2, c.retryMax)
	}
}

// SendMessage posts a message into a room.
func (c *Client) SendMessage(ctx context.Context, roomID string, m CreateMessage) (*Message, error) {
	var out Message
	if err := c.Do(ctx, http.MethodPost, "/rooms/"+url.PathEscape(roomID)+"/messages", m, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// Callback answers an interaction. Call it within 3 s, once.
func (c *Client) Callback(ctx context.Context, it *Interaction, cb InteractionCallback) error {
	return c.Do(ctx, http.MethodPost, "/interactions/"+url.PathEscape(it.ID)+"/"+url.PathEscape(it.Token)+"/callback", cb, nil)
}

// Followup sends a follow-up after a callback (for 15 minutes). The answer
// is the stored message, or an ephemeral one (Message.Ephemeral).
func (c *Client) Followup(ctx context.Context, it *Interaction, f Followup) (*Message, error) {
	var out Message
	if err := c.Do(ctx, http.MethodPost, "/interactions/"+url.PathEscape(it.Token)+"/followups", f, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// EditMessage is the body of PATCH /messages/{id} and of follow-up edits: a
// nil field stays as it is; an empty Components slice removes them.
type EditMessage struct {
	Content    *string      `json:"content,omitempty"`
	Components *[]Component `json:"components,omitempty"`
}

// EditFollowup changes the reply or a follow-up of an interaction.
func (c *Client) EditFollowup(ctx context.Context, it *Interaction, messageID string, e EditMessage) (*Message, error) {
	var out Message
	path := "/interactions/" + url.PathEscape(it.Token) + "/followups/" + url.PathEscape(messageID)
	if err := c.Do(ctx, http.MethodPatch, path, e, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// newUUID returns a random (version 4) UUID.
func newUUID() string {
	var b [16]byte
	_, _ = rand.Read(b[:])
	b[6] = b[6]&0x0f | 0x40
	b[8] = b[8]&0x3f | 0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16])
}
