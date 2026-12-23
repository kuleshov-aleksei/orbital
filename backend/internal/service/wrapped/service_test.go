package wrapped

import (
	"context"
	"fmt"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/repository"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatstore"
	"github.com/kuleshov-aleksei/orbital/internal/storage"
)

const (
	alice = "qkUrdzLDoqslx8EEy2cM7Q=="
	bob   = "Zm9vYmFyYmF6cXV4MTIzNA=="
	robot = "cm9ib3Ryb2JvdHJvYm90MQ=="

	lounge = "20261110145113MiTbtB"
	gaming = "20261110145214KqWzXc"
	text   = "20261110150000TeXtAa"
	dm     = "20261110150100DmDmDm"
)

func at(s string) time.Time {
	t, err := time.Parse("2006-01-02 15:04:05", s)
	if err != nil {
		panic(err)
	}
	return t
}

func call(user, room, from, to string) *models.UserSession {
	return &models.UserSession{UserID: user, RoomID: room, FirstSeen: at(from), LastSeen: at(to)}
}

func voiceOf(t *testing.T, user string, sessions ...*models.UserSession) (*Voice, int64) {
	t.Helper()
	from, to := period()
	byUser, since := computeVoice(sessions, from, to,
		func(id string) bool { return id == robot }, func(id string) string { return "room " + id })
	return byUser[user], since
}

func TestVoiceMergesOverlapsAndClipsTheYear(t *testing.T) {
	v, since := voiceOf(t, alice,
		call(alice, lounge, "2026-09-01 18:00:00", "2026-09-01 20:00:00"),
		call(alice, gaming, "2026-09-01 19:00:00", "2026-09-01 21:00:00"), // second device
		call(alice, lounge, "2026-09-02 18:00:00", "2026-09-02 18:00:06"), // reconnect noise
		call(alice, lounge, "2025-12-31 23:00:00", "2026-01-01 01:00:00"),
		call(alice, lounge, "2026-12-31 23:00:00", "2027-01-01 05:00:00"),
		call(alice, lounge, "2025-06-01 10:00:00", "2025-06-01 11:00:00"),
	)
	if want := int64(5*3600 + 6); v.Seconds != want {
		t.Errorf("seconds %d, want %d", v.Seconds, want)
	}
	if v.Joins != 4 {
		t.Errorf("joins %d, want 4 (noise and other years left out)", v.Joins)
	}
	if want := at("2026-01-01 00:00:00").Unix(); since != want {
		t.Errorf("since %d, want %d", since, want)
	}
	if v.RoomID != lounge || v.RoomName != "room "+lounge || v.RoomSeconds != 4*3600+6 {
		t.Errorf("favourite room %q %q %d", v.RoomID, v.RoomName, v.RoomSeconds)
	}
}

func TestCompanyNeedsAPersonInTheSameRoom(t *testing.T) {
	v, _ := voiceOf(t, alice,
		call(alice, lounge, "2026-09-01 18:00:00", "2026-09-01 22:00:00"),
		call(bob, lounge, "2026-09-01 19:00:00", "2026-09-01 20:00:00"),
		call(bob, gaming, "2026-09-01 20:00:00", "2026-09-01 21:00:00"),
		call(robot, lounge, "2026-09-01 18:00:00", "2026-09-01 22:00:00"),
	)
	if v.CompanySeconds != 3600 {
		t.Errorf("company %d s, want 3600", v.CompanySeconds)
	}
}

func TestVoiceViewDaysFollowTheViewersZone(t *testing.T) {
	// 22:30-23:30 UTC on two days: in Belgrade (UTC+1 in winter) both go on
	// past midnight, which must not make a third active day.
	v, _ := voiceOf(t, alice,
		call(alice, lounge, "2026-11-10 22:30:00", "2026-11-10 23:30:00"),
		call(alice, lounge, "2026-11-11 22:30:00", "2026-11-11 23:30:00"),
	)
	utc := voiceView(v, Year, time.UTC)
	if utc.ActiveDays != 2 || utc.LongestStreak != 2 || utc.NightSeconds != 0 {
		t.Errorf("UTC: %+v", utc)
	}
	belgrade, _ := time.LoadLocation("Europe/Belgrade")
	local := voiceView(v, Year, belgrade)
	if local.ActiveDays != 2 || local.LongestStreak != 2 || len(local.Days) != 3 || local.NightSeconds != 3600 {
		t.Errorf("Belgrade: %+v", local)
	}
	if local.Hours[23] != 3600 || local.Hours[0] != 3600 {
		t.Errorf("hours %v", local.Hours)
	}
	// 10 November 2026 is a Tuesday.
	if local.Weekdays[1] != 1800 || local.Weekdays[2] != 3600 || local.Weekdays[3] != 1800 {
		t.Errorf("weekdays %v", local.Weekdays)
	}
	kolkata, _ := time.LoadLocation("Asia/Kolkata") // UTC+5:30
	if got := voiceView(v, Year, kolkata); got.Hours[4] != 7200 || got.Days[0].Date != "2026-11-11" {
		t.Errorf("Kolkata %v %v", got.Hours, got.Days)
	}
}

func TestVoiceViewSurvivesDSTAndTheYearEdge(t *testing.T) {
	belgrade, _ := time.LoadLocation("Europe/Belgrade")
	// 25 October 2026: 02:00-03:00 happens twice.
	v, _ := voiceOf(t, alice, call(alice, lounge, "2026-10-24 22:00:00", "2026-10-25 03:00:00"))
	got := voiceView(v, Year, belgrade)
	if got.NightSeconds != 5*3600 || got.Hours[2] != 7200 || len(got.Days) != 1 {
		t.Errorf("autumn: %+v", got)
	}
	// 23:30 UTC on New Year's Eve is already 2027 in Belgrade.
	v, _ = voiceOf(t, alice, call(alice, lounge, "2026-12-31 22:00:00", "2027-01-01 02:00:00"))
	got = voiceView(v, Year, belgrade)
	if len(got.Days) != 1 || got.Days[0].Date != "2026-12-31" || got.Days[0].Seconds != 3600 {
		t.Errorf("year edge: %+v", got.Days)
	}
}

func TestStreakBreaksOnAGapAndIgnoresNoise(t *testing.T) {
	var calls []*models.UserSession
	for _, d := range []int{1, 2, 3, 5, 6} {
		day := fmt.Sprintf("2026-09-%02d", d)
		calls = append(calls, call(alice, lounge, day+" 12:00:00", day+" 13:00:00"))
	}
	calls = append(calls, call(alice, lounge, "2026-09-04 12:00:00", "2026-09-04 12:00:10"))
	v, _ := voiceOf(t, alice, calls...)
	if got := voiceView(v, Year, time.UTC); got.ActiveDays != 5 || got.LongestStreak != 3 {
		t.Errorf("active %d, streak %d; want 5, 3", got.ActiveDays, got.LongestStreak)
	}
}

type memorySettings map[string]string

func (m memorySettings) Get(k string) (string, error) { return m[k], nil }
func (m memorySettings) Set(k, v string) error        { m[k] = v; return nil }

type env struct {
	db    *storage.DB
	users *repository.UserRepository
	opts  Options
	eng   *chatstore.MemoryEngine
	chat  *chatstore.Service
	now   time.Time
}

func newEnv(t *testing.T) *env {
	t.Helper()
	db, err := storage.NewDB(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	if err := db.RunMigrations(); err != nil {
		t.Fatal(err)
	}
	e := &env{db: db, users: repository.NewUserRepository(db), now: at("2026-12-23 12:00:00")}
	for id, name := range map[string]string{alice: "Alice", bob: "Bob"} {
		if err := e.users.Create(&models.User{ID: id, Nickname: name, CreatedAt: e.now, LastSeen: e.now}); err != nil {
			t.Fatal(err)
		}
	}
	sessions := repository.NewSessionRepository(db)
	for _, s := range []*models.UserSession{
		call(alice, lounge, "2026-09-01 18:00:00", "2026-09-01 20:00:00"),
		call(bob, lounge, "2026-09-01 19:00:00", "2026-09-01 19:10:00"),
	} {
		if err := sessions.Create(s); err != nil {
			t.Fatal(err)
		}
	}
	e.eng = chatstore.NewMemoryEngine()
	e.chat = chatstore.New(e.eng, chatstore.Options{})
	if err := e.chat.Bootstrap(context.Background(), nil); err != nil {
		t.Fatal(err)
	}
	e.opts = Options{
		Store: repository.NewWrappedRepository(db), Sessions: sessions, Users: e.users, Settings: memorySettings{},
		Rooms: func() []models.Room {
			return []models.Room{
				{ID: lounge, Name: "Lounge", Type: "voice"}, {ID: gaming, Name: "Gaming", Type: "voice"},
				{ID: text, Name: "general", Type: models.RoomTypeText}, {ID: dm, Name: "", Type: models.RoomTypeDM},
			}
		},
		Now: func() time.Time { return e.now }, RetryDelay: time.Millisecond,
	}
	return e
}

func (e *env) message(t *testing.T, id, room, sender string, reactions ...chatstore.Reaction) {
	t.Helper()
	if _, err := e.eng.Add(context.Background(), &chatstore.Message{
		ID: id, RoomID: room, SenderID: sender, Content: "secret", CreatedAtTS: at("2026-12-01 12:00:00").UnixMilli(), Reactions: reactions,
	}); err != nil {
		t.Fatal(err)
	}
}

func (e *env) start(t *testing.T) *Service {
	t.Helper()
	s := NewService(e.opts)
	s.SetChat(e.chat)
	s.Run(context.Background())
	return s
}

func anyRoom(string) bool { return true }

func me(t *testing.T, s *Service, user string) *View {
	t.Helper()
	v, err := s.Me(user, time.UTC, anyRoom)
	if err != nil {
		t.Fatal(err)
	}
	return v
}

func TestChatCountsTextChannelsOnly(t *testing.T) {
	e := newEnv(t)
	e.message(t, "m1", text, alice,
		chatstore.Reaction{Emoji: "👍", UserIDs: []string{alice, bob}}, chatstore.Reaction{Emoji: "🎉", UserIDs: []string{bob}})
	e.message(t, "m2", text, alice, chatstore.Reaction{Emoji: "🎉", UserIDs: []string{bob}})
	e.message(t, "d1", dm, alice, chatstore.Reaction{Emoji: "❤️", UserIDs: []string{bob}})
	e.message(t, "x1", "20260101000000GoneXx", alice)

	s := e.start(t)
	a, b := me(t, s, alice), me(t, s, bob)
	if a.Chat.Messages != 2 || a.Chat.ReactionsReceived != 3 || a.Chat.ReactionsGiven != 1 {
		t.Errorf("alice: %+v", a.Chat)
	}
	if a.Chat.BusiestDate != "2026-12-01" || a.Chat.BusiestCount != 2 {
		t.Errorf("busiest day %q %d", a.Chat.BusiestDate, a.Chat.BusiestCount)
	}
	if want := []EmojiCount{{"🎉", 2}, {"👍", 1}}; b.Chat.ReactionsGiven != 3 || !slices.Equal(b.Chat.Emojis, want) {
		t.Errorf("bob: %+v", b.Chat)
	}
	row, _ := e.opts.Store.Get(alice, Year)
	if strings.Contains(row.Stats, "secret") {
		t.Error("message text was stored")
	}
}

func TestEveryoneGetsOnlyTheirOwn(t *testing.T) {
	s := newEnv(t).start(t)
	a, b := me(t, s, alice), me(t, s, bob)
	if a.Voice.Seconds != 7200 || !a.Eligible {
		t.Errorf("alice: %+v", a)
	}
	if b.Voice.Seconds != 600 || b.Eligible {
		t.Errorf("bob: %+v", b)
	}
	if v := me(t, s, "c3RyYW5nZXJzdHJhbmdlcg=="); v.Voice != nil || v.Chat != nil || v.Eligible || !v.Active {
		t.Errorf("unknown user: %+v", v)
	}
	hidden, _ := s.Me(alice, time.UTC, func(string) bool { return false })
	if hidden.Voice.RoomName != "" || a.Voice.RoomName != "Lounge" {
		t.Errorf("room name %q hidden, %q visible", hidden.Voice.RoomName, a.Voice.RoomName)
	}
}

func TestChatOutageKeepsSavedNumbers(t *testing.T) {
	e := newEnv(t)
	e.message(t, "m1", text, alice)
	if err := e.start(t).MarkSeen(alice); err != nil {
		t.Fatal(err)
	}

	e.eng.SetDown(true)
	e.addCall(t)
	s := NewService(e.opts)
	s.SetChat(e.chat)
	done := make(chan struct{})
	go func() { s.Run(context.Background()); close(done) }()
	time.Sleep(20 * time.Millisecond) // a few failed tries
	v := me(t, s, alice)
	if !v.ChatPending || v.Chat == nil || v.Chat.Messages != 1 || !v.Seen {
		t.Errorf("while down: %+v %+v", v, v.Chat)
	}
	e.eng.SetDown(false)
	<-done
	if v = me(t, s, alice); v.ChatPending || v.Chat.Messages != 1 || !v.Seen {
		t.Errorf("after recovery: %+v %+v", v, v.Chat)
	}
}

// addCall adds a call, so a restart has something new to store.
func (e *env) addCall(t *testing.T) {
	t.Helper()
	if err := e.opts.Sessions.(*repository.SessionRepository).Create(
		call(alice, lounge, "2026-09-02 18:00:00", "2026-09-02 19:00:00")); err != nil {
		t.Fatal(err)
	}
}

func TestSeasonEnds(t *testing.T) {
	e := newEnv(t)
	s := e.start(t)
	kiritimati := time.FixedZone("+14", 14*3600)

	e.now = at("2027-01-07 12:00:00")
	if !s.Active(time.UTC) || s.Active(kiritimati) {
		t.Error("the last day is counted in the viewer's zone")
	}
	e.now = at("2027-01-08 00:00:00")
	if v := me(t, s, alice); v.Active || v.Voice != nil {
		t.Errorf("after the last day: %+v", v)
	}

	seconds := func() int64 {
		row, err := e.opts.Store.Get(alice, Year)
		if err != nil {
			t.Fatal(err)
		}
		return decode(row.Stats).Voice.Seconds
	}
	e.addCall(t)
	e.now = at("2027-02-01 00:00:00")
	e.start(t)
	if seconds() != 7200 {
		t.Error("the year was recomputed after it was frozen")
	}
	e.now = at("2027-01-31 23:59:59")
	e.start(t)
	if seconds() != 3*3600 {
		t.Error("a late January start must still store the full year")
	}
}

func TestDisabledComputesNothing(t *testing.T) {
	e := newEnv(t)
	e.opts.Disabled = true
	s := e.start(t)
	if v := me(t, s, alice); v.Active || v.ChatPending {
		t.Errorf("disabled: %+v", v)
	}
	if row, _ := e.opts.Store.Get(alice, Year); row != nil {
		t.Error("stats stored while disabled")
	}
}

func TestDeletedAccountLosesItsSummary(t *testing.T) {
	e := newEnv(t)
	e.start(t)
	if err := e.users.Erase(alice, e.now); err != nil {
		t.Fatal(err)
	}
	if row, _ := e.opts.Store.Get(alice, Year); row != nil {
		t.Error("summary survived the account")
	}
	// A save that was already under way must not bring it back.
	if err := e.opts.Store.Save(Year, map[string]string{alice: `{"v":1}`}, e.now); err != nil {
		t.Fatal(err)
	}
	if row, _ := e.opts.Store.Get(alice, Year); row != nil {
		t.Error("summary stored for a deleted account")
	}
}

func TestOutroMessage(t *testing.T) {
	s := newEnv(t).start(t)
	if err := s.SetMessage("  Спасибо!\r\nС Новым годом 🎄 \n"); err != nil {
		t.Fatal(err)
	}
	if got := me(t, s, bob).OutroMessage; got != "Спасибо!\nС Новым годом 🎄" {
		t.Errorf("message %q", got)
	}
	if err := s.SetMessage(strings.Repeat("ж", MaxMessageRunes)); err != nil {
		t.Errorf("the limit counts characters, not bytes: %v", err)
	}
	if err := s.SetMessage(strings.Repeat("ж", MaxMessageRunes+1)); err == nil {
		t.Error("too long a message was accepted")
	}
	if err := s.SetMessage(" "); err != nil {
		t.Fatal(err)
	}
	if got, _ := s.Message(); got != "" {
		t.Errorf("cleared message is %q", got)
	}
}
