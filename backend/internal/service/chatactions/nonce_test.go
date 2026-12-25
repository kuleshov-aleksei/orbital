package chatactions

import (
	"testing"
	"time"
)

func TestSentNoncesExpire(t *testing.T) {
	s := newSentNonces()
	now := time.Date(2026, 11, 15, 12, 0, 0, 0, time.UTC)
	s.now = func() time.Time { return now }
	if _, state := s.claim("qkUrdzLDoqslx8EEy2cM7Q==", "n"); state != nonceNew {
		t.Fatal("fresh nonce not new")
	}
	if _, state := s.claim("qkUrdzLDoqslx8EEy2cM7Q==", "n"); state != nonceInFlight {
		t.Fatal("unfinished claim not reported in flight")
	}
	s.complete("qkUrdzLDoqslx8EEy2cM7Q==", "n", "msg-1")
	if id, state := s.claim("qkUrdzLDoqslx8EEy2cM7Q==", "n"); state != nonceDone || id != "msg-1" {
		t.Fatalf("got %q/%d, want msg-1 done", id, state)
	}
	now = now.Add(sentNonceTTL + time.Minute)
	if _, state := s.claim("qkUrdzLDoqslx8EEy2cM7Q==", "n"); state != nonceNew {
		t.Fatal("expired nonce still remembered")
	}
}
