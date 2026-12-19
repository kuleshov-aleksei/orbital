package ratelimit

import (
	"sync"
	"time"
)

const defaultMaxKeys = 10000

type bucket struct {
	hits     []time.Time
	lastSeen time.Time
}

type Limiter struct {
	mu      sync.Mutex
	buckets map[string]*bucket
	now     func() time.Time
	maxKeys int
}

func New() *Limiter {
	return &Limiter{
		buckets: make(map[string]*bucket),
		now:     time.Now,
		maxKeys: defaultMaxKeys,
	}
}

func (l *Limiter) Allow(key string, limit int, window time.Duration) (bool, time.Duration) {
	ok, _, retryAfter := l.Take(key, limit, window)
	if ok {
		return true, 0
	}
	return false, retryAfter
}

// Take is Allow that also reports the hits left in the window after this
// one, and when the oldest hit leaves it (the retry delay when refused).
// Used for X-RateLimit-* headers.
func (l *Limiter) Take(key string, limit int, window time.Duration) (ok bool, remaining int, reset time.Duration) {
	if limit <= 0 || window <= 0 {
		return true, 0, 0
	}

	now := l.now()
	cutoff := now.Add(-window)

	l.mu.Lock()
	defer l.mu.Unlock()

	b := l.buckets[key]
	if b == nil {
		b = &bucket{}
		l.buckets[key] = b
	}

	recent := b.hits[:0]
	for _, ts := range b.hits {
		if ts.After(cutoff) {
			recent = append(recent, ts)
		}
	}
	b.hits = recent
	b.lastSeen = now

	if len(recent) >= limit {
		reset = max(recent[0].Add(window).Sub(now), 0)
		l.pruneLocked(now)
		return false, 0, reset
	}

	b.hits = append(b.hits, now)
	l.pruneLocked(now)
	return true, limit - len(b.hits), b.hits[0].Add(window).Sub(now)
}

func (l *Limiter) pruneLocked(now time.Time) {
	if len(l.buckets) <= l.maxKeys {
		return
	}

	cutoff := now.Add(-24 * time.Hour)
	for key, b := range l.buckets {
		if b.lastSeen.Before(cutoff) {
			delete(l.buckets, key)
		}
	}

	for len(l.buckets) > l.maxKeys {
		var oldestKey string
		var oldestSeen time.Time
		for key, b := range l.buckets {
			if oldestKey == "" || b.lastSeen.Before(oldestSeen) {
				oldestKey = key
				oldestSeen = b.lastSeen
			}
		}
		delete(l.buckets, oldestKey)
	}
}
