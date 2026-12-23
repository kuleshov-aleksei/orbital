// Package wrapped is Orbital Wrapped: a personal summary of the year. The
// numbers are computed once per server start and stored as JSON per user and
// year (wrapped_stats), so next year's edition can compare with them. Every
// user sees only their own summary.
package wrapped

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/repository"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatstore"
)

// Year is the edition: the year that is summed up.
const Year = 2026

// lastDay is the last day (in the viewer's zone) Wrapped can be opened.
const lastDay = "2027-01-07"

// computeUntil ends the recomputing at server starts; from then on the
// stored year never changes. Later than lastDay, so a server restarted late
// in January still stores the whole year.
var computeUntil = time.Date(Year+1, time.February, 1, 0, 0, 0, 0, time.UTC)

// Enough activity for Wrapped to open by itself.
const (
	eligibleSeconds  = 30 * 60
	eligibleMessages = 10
)

// MaxMessageRunes is the outro message limit.
const MaxMessageRunes = 1000

// ErrMessageTooLong: the outro message exceeds MaxMessageRunes.
var ErrMessageTooLong = fmt.Errorf("the message can be at most %d characters", MaxMessageRunes)

// messageKey is the outro message in app_settings, one per edition.
var messageKey = fmt.Sprintf("wrapped_message_%d", Year)

// Store is the persistence (repository.WrappedRepository).
type Store interface {
	Get(userID string, year int) (*repository.WrappedRow, error)
	Save(year int, stats map[string]string, now time.Time) error
	MarkSeen(userID string, year int, now time.Time) error
	CountFiles(from, to int64) (map[string]int, error)
}

// Sessions is the call history (repository.SessionRepository).
type Sessions interface {
	GetAll() ([]*models.UserSession, error)
}

// Users lists the accounts that aren't deleted (repository.UserRepository).
type Users interface {
	GetAll() ([]*models.User, error)
}

// Settings is the server-wide key/value store (service.AppSettingsStore).
type Settings interface {
	Get(key string) (string, error)
	Set(key, value string) error
}

// ChatScanner reads who wrote where and when (chatstore.Service).
type ChatScanner interface {
	ScanStats(ctx context.Context, from, to int64, fn func(chatstore.StatsMessage)) error
}

// Options are the service's dependencies.
type Options struct {
	Store    Store
	Sessions Sessions
	Users    Users
	Rooms    func() []models.Room
	Settings Settings
	// Disabled (WRAPPED_ENABLED=false): nothing is computed, never active.
	Disabled bool
	// Now is the clock and RetryDelay the first wait for Meilisearch; tests
	// replace them.
	Now        func() time.Time
	RetryDelay time.Duration
}

// Service computes and serves the summaries.
type Service struct {
	Options
	chat ChatScanner
	// chatDone is closed when message stats need no more waiting.
	chatDone chan struct{}
}

func NewService(opts Options) *Service {
	if opts.Now == nil {
		opts.Now = time.Now
	}
	if opts.RetryDelay <= 0 {
		opts.RetryDelay = 2 * time.Second
	}
	return &Service{Options: opts, chatDone: make(chan struct{})}
}

// SetChat adds message stats. Call it before Run.
func (s *Service) SetChat(c ChatScanner) { s.chat = c }

// Run computes and stores this start's numbers. It returns when message
// stats are in too, which waits for Meilisearch: run it in a goroutine.
func (s *Service) Run(ctx context.Context) {
	defer close(s.chatDone)
	if s.Disabled || !s.Now().Before(computeUntil) {
		return
	}
	stats, err := s.computeBase()
	if err != nil {
		log.Printf("[Wrapped] Failed to compute call stats: %v", err)
		return
	}
	if err := s.save(stats); err != nil {
		log.Printf("[Wrapped] Failed to store stats: %v", err)
		return
	}
	log.Printf("[Wrapped] Call stats of %d users stored", len(stats))
	if s.chat == nil {
		return
	}
	for delay := s.RetryDelay; ; delay = min(delay*2, time.Minute) {
		err := s.addChat(ctx, stats)
		if err == nil {
			log.Printf("[Wrapped] Message stats stored")
			return
		}
		if !errors.Is(err, chatstore.ErrUnavailable) {
			log.Printf("[Wrapped] Message stats failed (retrying in %s): %v", delay, err)
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(delay):
		}
	}
}

func period() (from, to time.Time) {
	return time.Date(Year, time.January, 1, 0, 0, 0, 0, time.UTC), time.Date(Year+1, time.January, 1, 0, 0, 0, 0, time.UTC)
}

// computeBase builds everything SQLite knows, and carries over the message
// stats of the previous start until this one has counted them again.
func (s *Service) computeBase() (map[string]*Stats, error) {
	from, to := period()
	users, err := s.Users.GetAll()
	if err != nil {
		return nil, err
	}
	sessions, err := s.Sessions.GetAll()
	if err != nil {
		return nil, err
	}
	files, err := s.Store.CountFiles(from.UnixMilli(), to.UnixMilli())
	if err != nil {
		return nil, err
	}
	bots := map[string]bool{}
	for _, u := range users {
		bots[u.ID] = u.IsBot
	}
	names := map[string]string{}
	for _, room := range s.Rooms() {
		names[room.ID] = room.Name
	}
	voice, since := computeVoice(sessions, from, to,
		func(id string) bool { return bots[id] }, func(id string) string { return names[id] })

	out := map[string]*Stats{}
	for _, u := range users {
		if u.IsBot {
			continue
		}
		st := &Stats{V: statsVersion, Since: since, Voice: voice[u.ID], Files: files[u.ID]}
		row, err := s.Store.Get(u.ID, Year)
		if err != nil {
			return nil, err
		}
		if row != nil {
			if old := decode(row.Stats); old != nil {
				st.Chat = old.Chat
			}
		}
		out[u.ID] = st
	}
	return out, nil
}

// addChat counts messages and reactions in text channels. Rooms not known
// to be one (direct messages above all) are never counted.
func (s *Service) addChat(ctx context.Context, stats map[string]*Stats) error {
	text := map[string]bool{}
	for _, room := range s.Rooms() {
		text[room.ID] = room.IsText()
	}
	from, to := period()
	counter := newChatCounter(func(roomID string) bool { return text[roomID] })
	if err := s.chat.ScanStats(ctx, from.UnixMilli(), to.UnixMilli(), counter.add); err != nil {
		return err
	}
	byUser := counter.result()
	for id, st := range stats {
		st.Chat = byUser[id]
		if st.Chat == nil {
			st.Chat = &Chat{Slots: [][2]int64{}, Emojis: []EmojiCount{}}
		}
	}
	return s.save(stats)
}

func (s *Service) save(stats map[string]*Stats) error {
	docs := make(map[string]string, len(stats))
	for id, st := range stats {
		raw, err := json.Marshal(st)
		if err != nil {
			return err
		}
		docs[id] = string(raw)
	}
	return s.Store.Save(Year, docs, s.Now())
}

// decode returns nil for a document this version can't read.
func decode(raw string) *Stats {
	var st Stats
	if err := json.Unmarshal([]byte(raw), &st); err != nil || st.V != statsVersion {
		return nil
	}
	return &st
}

func (s *Service) chatPending() bool {
	select {
	case <-s.chatDone:
		return false
	default:
		return s.chat != nil && !s.Disabled
	}
}

// Active reports whether Wrapped can be opened now, in the viewer's zone.
func (s *Service) Active(loc *time.Location) bool {
	return !s.Disabled && s.Now().In(loc).Format(dateLayout) <= lastDay
}

// Me returns the user's summary with days and hours in loc. canSee decides
// whether the favourite room may be named.
func (s *Service) Me(userID string, loc *time.Location, canSee func(roomID string) bool) (*View, error) {
	view := &View{Year: Year, Active: s.Active(loc), ChatPending: s.chatPending()}
	if !view.Active {
		return view, nil
	}
	message, err := s.Message()
	if err != nil {
		return nil, err
	}
	view.OutroMessage = message
	row, err := s.Store.Get(userID, Year)
	if err != nil {
		return nil, err
	}
	if row == nil {
		return view, nil
	}
	view.Seen, view.ComputedAt = row.Seen, &row.ComputedAt
	st := decode(row.Stats)
	if st == nil {
		return view, nil
	}
	if st.Since > 0 {
		view.Since = time.Unix(st.Since, 0).In(loc).Format(dateLayout)
	}
	if st.Voice != nil {
		view.Voice = voiceView(st.Voice, Year, loc)
		if !canSee(st.Voice.RoomID) {
			view.Voice.RoomName, view.Voice.RoomSeconds = "", 0
		}
	}
	if st.Chat != nil || st.Files > 0 {
		view.Chat = chatView(st.Chat, st.Files, loc)
	}
	view.Eligible = (view.Voice != nil && view.Voice.Seconds >= eligibleSeconds) ||
		(view.Chat != nil && view.Chat.Messages >= eligibleMessages)
	return view, nil
}

// MarkSeen records that the user opened Wrapped.
func (s *Service) MarkSeen(userID string) error {
	return s.Store.MarkSeen(userID, Year, s.Now())
}

// Message is the server owner's text on the last slide ("" = none).
func (s *Service) Message() (string, error) { return s.Settings.Get(messageKey) }

// SetMessage stores the outro message; an empty one removes it.
func (s *Service) SetMessage(text string) error {
	text = strings.TrimSpace(strings.ReplaceAll(text, "\r\n", "\n"))
	if utf8.RuneCountInString(text) > MaxMessageRunes {
		return ErrMessageTooLong
	}
	return s.Settings.Set(messageKey, text)
}
