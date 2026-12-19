package botapi

import (
	"bytes"
	"net/http"
	"sync"
	"time"
)

// Idempotency keys (spec §4): a POST with "Idempotency-Key" that is retried
// with the same key (same bot, method and path) within 24 h gets the first
// answer again instead of acting twice. Kept in memory: a restart forgets
// the keys, as it forgets the message nonces (websocket/textchat_nonce.go).
// Server errors (5xx) and 429 are not kept, so the retry runs anew.

const (
	idempotencyTTL        = 24 * time.Hour
	idempotencySweepEvery = 10 * time.Minute
	maxIdempotencyKeyLen  = 64
	// maxIdempotencyEntries bounds memory; past it new keys aren't kept.
	maxIdempotencyEntries = 100_000
	// maxIdempotencyBody: larger answers are not kept.
	maxIdempotencyBody = 256 << 10
)

type idemEntry struct {
	done   bool
	status int
	header http.Header
	body   []byte
	at     time.Time
}

type idempotency struct {
	mu        sync.Mutex
	entries   map[string]*idemEntry
	lastSweep time.Time
	now       func() time.Time
}

func newIdempotency() *idempotency {
	return &idempotency{entries: make(map[string]*idemEntry), now: time.Now}
}

// recorder captures an answer while writing it.
type recorder struct {
	http.ResponseWriter
	status int
	body   bytes.Buffer
}

func (r *recorder) WriteHeader(status int) {
	if r.status == 0 {
		r.status = status
	}
	r.ResponseWriter.WriteHeader(status)
}

func (r *recorder) Write(b []byte) (int, error) {
	if r.status == 0 {
		r.status = http.StatusOK
	}
	if r.body.Len()+len(b) <= maxIdempotencyBody {
		r.body.Write(b)
	}
	return r.ResponseWriter.Write(b)
}

// serve runs fn once per (bot, method, path, key) and replays its answer.
func (s *idempotency) serve(w http.ResponseWriter, r *http.Request, botID, key string, fn func(w http.ResponseWriter)) {
	if len(key) > maxIdempotencyKeyLen {
		writeError(w, http.StatusBadRequest, "invalid", "Idempotency-Key is longer than 64 characters")
		return
	}
	id := botID + "\x00" + r.Method + "\x00" + r.URL.Path + "\x00" + key
	s.mu.Lock()
	now := s.now()
	s.sweepLocked(now)
	if e, ok := s.entries[id]; ok {
		s.mu.Unlock()
		if !e.done {
			writeError(w, http.StatusConflict, "idempotency_key_in_use", "a request with this Idempotency-Key is still running")
			return
		}
		for k, v := range e.header {
			w.Header()[k] = v
		}
		w.Header().Set("Idempotent-Replayed", "true")
		w.WriteHeader(e.status)
		_, _ = w.Write(e.body)
		return
	}
	keep := len(s.entries) < maxIdempotencyEntries
	if keep {
		s.entries[id] = &idemEntry{at: now}
	}
	s.mu.Unlock()

	rec := &recorder{ResponseWriter: w}
	completed := false
	defer func() {
		if !keep {
			return
		}
		s.mu.Lock()
		defer s.mu.Unlock()
		status := rec.status
		if !completed || status == 0 || status >= 500 || status == http.StatusTooManyRequests || rec.body.Len() >= maxIdempotencyBody {
			delete(s.entries, id)
			return
		}
		header := http.Header{}
		for _, k := range []string{"Content-Type", "Cache-Control"} {
			if v := rec.Header().Values(k); len(v) > 0 {
				header[k] = append([]string(nil), v...)
			}
		}
		s.entries[id] = &idemEntry{done: true, status: status, header: header, body: rec.body.Bytes(), at: s.now()}
	}()
	fn(rec)
	completed = true
}

func (s *idempotency) sweepLocked(now time.Time) {
	if now.Sub(s.lastSweep) < idempotencySweepEvery {
		return
	}
	s.lastSweep = now
	for k, e := range s.entries {
		if now.Sub(e.at) >= idempotencyTTL {
			delete(s.entries, k)
		}
	}
}
