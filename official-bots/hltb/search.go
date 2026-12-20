package main

import (
	"context"
	"strings"
	"sync"
	"time"

	"github.com/forbiddencoding/howlongtobeat"
)

// Game is one search result, with its completion times.
type Game struct {
	ID            int
	Name          string
	Year          int           // 0 when unknown
	Main          time.Duration // 0 when unknown
	MainExtra     time.Duration
	Completionist time.Duration
}

// Searcher finds games by name, best match first.
type Searcher interface {
	Search(ctx context.Context, query string) ([]Game, error)
}

// hltbSearcher searches howlongtobeat.com. The library's client caches an
// API token without locking, so searches run one at a time.
type hltbSearcher struct {
	client *howlongtobeat.Client
	sem    chan struct{}
}

func newHLTBSearcher() (*hltbSearcher, error) {
	c, err := howlongtobeat.New(howlongtobeat.WithRequestTimeout(10))
	if err != nil {
		return nil, err
	}
	return &hltbSearcher{client: c, sem: make(chan struct{}, 1)}, nil
}

func (s *hltbSearcher) Search(ctx context.Context, query string) ([]Game, error) {
	select {
	case s.sem <- struct{}{}:
	case <-ctx.Done():
		return nil, ctx.Err()
	}
	defer func() { <-s.sem }()

	res, err := s.client.Search(ctx, query, howlongtobeat.SearchModifierNone, nil)
	if err != nil {
		return nil, err
	}
	games := make([]Game, 0, len(res.Data))
	for _, d := range res.Data {
		games = append(games, Game{
			ID:            d.GameID,
			Name:          d.GameName,
			Year:          d.ReleaseWorld,
			Main:          time.Duration(d.CompMain) * time.Second,
			MainExtra:     time.Duration(d.CompPlus) * time.Second,
			Completionist: time.Duration(d.Comp100) * time.Second,
		})
	}
	return games, nil
}

// cachedSearcher keeps answers (no results included, errors not) for a
// while, so a popular query doesn't hit HowLongToBeat again and again.
type cachedSearcher struct {
	next Searcher
	ttl  time.Duration
	max  int
	now  func() time.Time

	mu      sync.Mutex
	entries map[string]cacheEntry
}

type cacheEntry struct {
	games []Game
	at    time.Time
}

func newCachedSearcher(next Searcher, ttl time.Duration, maxEntries int) *cachedSearcher {
	return &cachedSearcher{next: next, ttl: ttl, max: maxEntries, now: time.Now, entries: map[string]cacheEntry{}}
}

// normalizeQuery folds case and runs of spaces.
func normalizeQuery(q string) string {
	return strings.Join(strings.Fields(strings.ToLower(q)), " ")
}

func (c *cachedSearcher) Search(ctx context.Context, query string) ([]Game, error) {
	key := normalizeQuery(query)
	c.mu.Lock()
	if e, ok := c.entries[key]; ok && c.now().Sub(e.at) < c.ttl {
		c.mu.Unlock()
		return e.games, nil
	}
	c.mu.Unlock()

	games, err := c.next.Search(ctx, query)
	if err != nil {
		return nil, err
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	now := c.now()
	for k, e := range c.entries {
		if now.Sub(e.at) >= c.ttl {
			delete(c.entries, k)
		}
	}
	if len(c.entries) >= c.max {
		var oldest string
		for k, e := range c.entries {
			if oldest == "" || e.at.Before(c.entries[oldest].at) {
				oldest = k
			}
		}
		delete(c.entries, oldest)
	}
	c.entries[key] = cacheEntry{games: games, at: now}
	return games, nil
}
