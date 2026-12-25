package chatactions_test

import (
	"bytes"
	"context"
	"errors"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/permissions"
	"github.com/kuleshov-aleksei/orbital/internal/service"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatactions"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatmedia"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatstore"
	"github.com/kuleshov-aleksei/orbital/internal/service/servicetest"
	"github.com/kuleshov-aleksei/orbital/internal/storage"
)

const (
	aliceID = "qkUrdzLDoqslx8EEy2cM7Q=="
	bobID   = "Zm9vYmFyYmF6cXV4cXV1eA=="
	adminID = "YWRtaW5pc3RyYXRvcjAwMQ=="
	botID   = "Rb0tdzLDoqslx8EEy2cM7Q=="
)

// recorder is the Delivery and bot gateway of the tests.
type recorder struct {
	created    []chatactions.NewMessage
	updated    []string
	deleted    []string
	saveFailed []string
	live       bool
	liveClosed []string

	botPings   []string
	botUpdated []string
	botDeleted []string
}

func (r *recorder) NewMessage(n chatactions.NewMessage)  { r.created = append(r.created, n) }
func (r *recorder) MessageUpdated(m *chatstore.Message)  { r.updated = append(r.updated, m.ID) }
func (r *recorder) MessageDeleted(_, id string, _ int64) { r.deleted = append(r.deleted, id) }
func (r *recorder) SaveFailed(userID, _ string)          { r.saveFailed = append(r.saveFailed, userID) }
func (r *recorder) LiveEditActive(string) bool           { return r.live }
func (r *recorder) CloseLiveEdit(_, reason string)       { r.liveClosed = append(r.liveClosed, reason) }
func (r *recorder) RecheckLiveEdit(string)               {}

type botRecorder struct{ *recorder }

func (r botRecorder) MessagePing(_, reason string, _ *chatstore.Message) {
	r.botPings = append(r.botPings, reason)
}
func (r botRecorder) MessageUpdated(m *chatstore.Message) {
	r.botUpdated = append(r.botUpdated, m.Content)
}
func (r botRecorder) MessageDeleted(m *chatstore.Message) {
	r.botDeleted = append(r.botDeleted, m.RoomID+"/"+m.ID+"/"+m.SenderID)
}

type fixture struct {
	*chatactions.Actions
	rec          *recorder
	eng          *chatstore.MemoryEngine
	store        *chatstore.Service
	media        *chatmedia.Service
	ps           *service.PermissionService
	dms          *service.DirectMessageService
	text, hidden *models.Room
	voice        *models.Room
}

func newFixture(t *testing.T) *fixture {
	t.Helper()
	f := &fixture{rec: &recorder{}, eng: chatstore.NewMemoryEngine()}
	rooms := service.NewRoomService(nil, nil)
	f.text, _ = rooms.CreateRoom("general", "general", 10, models.RoomTypeText)
	f.hidden, _ = rooms.CreateRoom("secret", "general", 10, models.RoomTypeText)
	f.voice, _ = rooms.CreateRoom("voice", "general", 10, models.RoomTypeVoice)
	users := map[string]*models.User{}
	for _, id := range []string{aliceID, bobID, adminID, botID} {
		users[id] = &models.User{ID: id, Nickname: id, Role: models.RoleUser, IsBot: id == botID}
	}
	f.ps = service.NewPermissionService(nil, rooms, nil, func(id string) *models.User { return users[id] })
	if err := f.ps.LoadFromDB(); err != nil {
		t.Fatal(err)
	}
	servicetest.GrantAdministrator(t, f.ps, adminID)
	f.dms = service.NewDirectMessageService(nil, rooms)
	f.ps.SetDirectMessages(f.dms)
	f.overwrite(t, f.hidden, models.OverwriteSubjectRole, models.SystemRoleEveryone, 0, permissions.ViewRoom)

	f.store = chatstore.New(f.eng, chatstore.Options{})
	if err := f.store.Bootstrap(context.Background(), nil); err != nil {
		t.Fatal(err)
	}
	db, err := storage.NewDB(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	if err := db.RunMigrations(); err != nil {
		t.Fatal(err)
	}
	f.media = chatmedia.New(db, chatmedia.NewMemoryStore(), chatmedia.Limits{
		MaxImageBytes: 1 << 20, MaxAudioBytes: 1 << 20, MaxVideoBytes: 1 << 20, QuotaBytes: 1 << 20,
	})
	f.Actions = chatactions.New(chatactions.Deps{
		Store: f.store, Rooms: rooms, Perms: f.ps, Delivery: f.rec, Media: f.media, DMOther: f.dms.Other,
		UserExists: func(id string) bool { return users[id] != nil },
	})
	f.SetBots(botRecorder{f.rec})
	return f
}

func (f *fixture) overwrite(t *testing.T, room *models.Room, subjectType, subjectID string, allow, deny permissions.Permission) {
	t.Helper()
	if _, err := f.ps.SetOverwrite(f.actor(adminID), models.PermissionOverwrite{
		TargetType: models.OverwriteTargetRoom, TargetID: room.ID, SubjectType: subjectType, SubjectID: subjectID,
		Allow: uint64(allow), Deny: uint64(deny),
	}); err != nil {
		t.Fatal(err)
	}
}

func (f *fixture) actor(id string) chatactions.Actor { return f.ps.SubjectByID(id) }

// stored puts a message in a room without running an action.
func (f *fixture) stored(t *testing.T, in chatstore.CreateInput) string {
	t.Helper()
	msg, err := f.store.Create(context.Background(), in)
	if err != nil {
		t.Fatal(err)
	}
	return msg.ID
}

func (f *fixture) upload(actorID, roomID string) (*chatmedia.UploadResult, error) {
	data := append([]byte("ID3"), make([]byte, 64)...)
	return f.Upload(context.Background(), f.actor(actorID), chatmedia.UploadInput{
		RoomID: roomID, Filename: "a.mp3", File: bytes.NewReader(data), Size: int64(len(data)),
	})
}

// action is one row of the permission table: what it needs in the channel,
// and how to run it on something of the actor's (own) or of someone else's.
type action struct {
	name string
	// needs is the permission without which it is refused.
	needs permissions.Permission
	// granted: @everyone doesn't have it by default.
	granted bool
	// others: it acts on another person's message.
	others bool
	poll   bool
	run    func(f *fixture, actor chatactions.Actor, roomID, messageID string) error
}

func strp(s string) *string { return &s }

var ctx = context.Background()

func actionTable() []action {
	return []action{
		{name: "send", needs: permissions.SendMessages, run: func(f *fixture, a chatactions.Actor, roomID, _ string) error {
			_, err := f.Send(ctx, a, chatactions.Message{RoomID: roomID, Content: "hi"})
			return err
		}},
		{name: "upload: send", needs: permissions.SendMessages, run: func(f *fixture, a chatactions.Actor, roomID, _ string) error {
			_, err := f.upload(a.UserID, roomID)
			return err
		}},
		{name: "upload: attach", needs: permissions.AttachFiles, run: func(f *fixture, a chatactions.Actor, roomID, _ string) error {
			_, err := f.upload(a.UserID, roomID)
			return err
		}},
		{name: "edit", needs: permissions.SendMessages, run: func(f *fixture, a chatactions.Actor, _, id string) error {
			_, err := f.Edit(ctx, a, id, chatactions.Edit{Content: strp("changed")})
			return err
		}},
		{name: "delete", needs: permissions.ManageMessages, granted: true, others: true, run: func(f *fixture, a chatactions.Actor, _, id string) error {
			return f.Delete(ctx, a, id)
		}},
		{name: "react", needs: permissions.AddReactions, others: true, run: func(f *fixture, a chatactions.Actor, _, id string) error {
			_, err := f.React(ctx, a, id, "👍", chatactions.AddReaction)
			return err
		}},
		{name: "vote", needs: permissions.AddReactions, others: true, poll: true, run: func(f *fixture, a chatactions.Actor, _, id string) error {
			_, err := f.Vote(ctx, a, id, []string{"o1"})
			return err
		}},
		{name: "close poll", needs: permissions.ManageMessages, granted: true, others: true, poll: true, run: func(f *fixture, a chatactions.Actor, _, id string) error {
			_, err := f.ClosePoll(ctx, a, id)
			return err
		}},
		{name: "pin", needs: permissions.ManageMessages, granted: true, others: true, run: func(f *fixture, a chatactions.Actor, _, id string) error {
			_, err := f.Pin(ctx, a, id, true)
			return err
		}},
		{name: "hide previews", needs: permissions.ManageMessages, granted: true, others: true, run: func(f *fixture, a chatactions.Actor, _, id string) error {
			_, err := f.HidePreviews(ctx, a, id)
			return err
		}},
		{name: "community", needs: permissions.SendMessages, run: func(f *fixture, a chatactions.Actor, _, id string) error {
			_, err := f.SetCommunity(ctx, a, id, true)
			return err
		}},
	}
}

func (f *fixture) target(t *testing.T, act action, actorID, roomID string) string {
	in := chatstore.CreateInput{RoomID: roomID, SenderID: actorID, Content: "original"}
	if act.others {
		in.SenderID = aliceID
	}
	if act.poll {
		poll, err := chatstore.NormalizePoll(&chatstore.PollInput{Question: "Lunch?", Options: []string{"Pizza", "Soup"}}, f.store.Now())
		if err != nil {
			t.Fatal(err)
		}
		in.Poll, in.Content = poll, ""
	}
	return f.stored(t, in)
}

// shownCount is how much people have seen of the actions so far.
func (r *recorder) shownCount() int { return len(r.created) + len(r.updated) + len(r.deleted) }

// Every action has the same rules for people and bots.
func TestActionsCheckPermissions(t *testing.T) {
	t.Parallel()
	for _, act := range actionTable() {
		for who, actorID := range map[string]string{"person": bobID, "bot": botID} {
			t.Run(act.name+"/"+who, func(t *testing.T) {
				t.Parallel()
				f := newFixture(t)
				actor := f.actor(actorID)

				// A hidden channel is not found, whatever else is granted there.
				f.overwrite(t, f.hidden, models.OverwriteSubjectUser, actorID, permissions.ManageMessages, 0)
				id := f.target(t, act, actorID, f.hidden.ID)
				if err := act.run(f, actor, f.hidden.ID, id); !errors.Is(err, chatstore.ErrNotFound) {
					t.Errorf("hidden channel: %v, want not found", err)
				}

				f.overwrite(t, f.text, models.OverwriteSubjectUser, actorID, 0, act.needs)
				id = f.target(t, act, actorID, f.text.ID)
				if err := act.run(f, actor, f.text.ID, id); !errors.Is(err, chatstore.ErrForbidden) {
					t.Errorf("without the permission: %v, want forbidden", err)
				}
				if n := f.rec.shownCount(); n != 0 {
					t.Errorf("refused actions were shown %d times", n)
				}

				allow := permissions.Permission(0)
				if act.granted {
					allow = act.needs
				}
				f.overwrite(t, f.text, models.OverwriteSubjectUser, actorID, allow, 0)
				if err := act.run(f, actor, f.text.ID, id); err != nil {
					t.Errorf("allowed: %v", err)
				}
			})
		}
	}
}

// Nobody but its two members touches a DM, Administrators included.
func TestDirectMessagesAreForTheirMembers(t *testing.T) {
	t.Parallel()
	for _, act := range actionTable() {
		t.Run(act.name, func(t *testing.T) {
			t.Parallel()
			f := newFixture(t)
			room, _, err := f.dms.GetOrCreate(aliceID, bobID)
			if err != nil {
				t.Fatal(err)
			}
			id := f.target(t, act, adminID, room.ID)
			if err := act.run(f, f.actor(adminID), room.ID, id); !errors.Is(err, chatstore.ErrNotFound) {
				t.Fatalf("an Administrator in someone's DM: %v, want not found", err)
			}
		})
	}
	f := newFixture(t)
	room, _, _ := f.dms.GetOrCreate(aliceID, bobID)
	id := f.stored(t, chatstore.CreateInput{RoomID: room.ID, SenderID: aliceID, Content: "hey"})
	if _, err := f.Pin(ctx, f.actor(bobID), id, true); err != nil {
		t.Fatalf("a member pins in their DM: %v", err)
	}
}

func TestOthersMessagesCannotBeEdited(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	id := f.stored(t, chatstore.CreateInput{RoomID: f.text.ID, SenderID: aliceID, Content: "mine"})
	for _, who := range []string{bobID, botID, adminID} {
		if _, err := f.Edit(ctx, f.actor(who), id, chatactions.Edit{Content: strp("hacked")}); !errors.Is(err, chatstore.ErrForbidden) {
			t.Errorf("%s edits alice's message: %v, want forbidden", who, err)
		}
	}
}

func TestVoiceRoomsTakeNoMessages(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	if _, err := f.Send(ctx, f.actor(bobID), chatactions.Message{RoomID: f.voice.ID, Content: "x"}); !errors.Is(err, chatstore.ErrNotFound) {
		t.Fatalf("err = %v, want not found", err)
	}
}

func TestSendLimit(t *testing.T) {
	t.Parallel()
	for _, who := range []string{bobID, botID} {
		f := newFixture(t)
		for range chatactions.SendLimit {
			if _, err := f.Send(ctx, f.actor(who), chatactions.Message{RoomID: f.text.ID, Content: "spam"}); err != nil {
				t.Fatal(err)
			}
		}
		_, err := f.Send(ctx, f.actor(who), chatactions.Message{RoomID: f.text.ID, Content: "spam"})
		var limited *chatactions.RateLimitedError
		if !errors.As(err, &limited) || limited.RetryAfter <= 0 {
			t.Fatalf("past the limit: %v, want rate limited", err)
		}
	}
}

// A refused attachment doesn't use up the send limit.
func TestRefusedAttachmentCostsNoSend(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	up, err := f.upload(bobID, f.text.ID)
	if err != nil {
		t.Fatal(err)
	}
	f.overwrite(t, f.text, models.OverwriteSubjectUser, bobID, 0, permissions.AttachFiles)
	for range chatactions.SendLimit {
		_, err := f.Send(ctx, f.actor(bobID), chatactions.Message{RoomID: f.text.ID, UploadIDs: []string{up.Record.ID}})
		var perm *chatactions.PermissionError
		if !errors.As(err, &perm) || perm.Permission != chatactions.NeedAttachFiles {
			t.Fatalf("err = %v, want missing attach_files", err)
		}
	}
	if _, err := f.Send(ctx, f.actor(bobID), chatactions.Message{RoomID: f.text.ID, Content: "text only"}); err != nil {
		t.Fatalf("plain message after refusals: %v", err)
	}
}

func TestResendNeverPostsTwice(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	in := chatactions.Message{RoomID: f.text.ID, Content: "queued offline", Nonce: "6f1c2d3e-4b5a"}
	first, err := f.Send(ctx, f.actor(aliceID), in)
	if err != nil {
		t.Fatal(err)
	}
	again, err := f.Send(ctx, f.actor(aliceID), in)
	if err != nil || again.Outcome != chatactions.Resent || again.Message.ID != first.Message.ID {
		t.Fatalf("resend = %+v, %v, want the first message", again, err)
	}
	if len(f.rec.created) != 1 {
		t.Fatalf("shown %d times, want once", len(f.rec.created))
	}
	// Deleted meanwhile: gone, and still not posted again.
	if err := f.Delete(ctx, f.actor(aliceID), first.Message.ID); err != nil {
		t.Fatal(err)
	}
	gone, err := f.Send(ctx, f.actor(aliceID), in)
	if !errors.Is(err, chatstore.ErrNotFound) || gone.OriginalID != first.Message.ID || len(f.rec.created) != 1 {
		t.Fatalf("resend of a deleted message = %+v, %v", gone, err)
	}
}

// Built-in commands run for people; a bot's text is posted as it is.
func TestCommandsRunForPeopleOnly(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	person, err := f.Send(ctx, f.actor(aliceID), chatactions.Message{RoomID: f.text.ID, Content: "/d20"})
	if err != nil || person.Message.Command == nil {
		t.Fatalf("person: %+v, %v, want a command result", person.Message, err)
	}
	bot, err := f.Send(ctx, f.actor(botID), chatactions.Message{RoomID: f.text.ID, Content: "/d20"})
	if err != nil || bot.Message.Command != nil || bot.Message.Content != "/d20" {
		t.Fatalf("bot: %+v, %v, want the plain text", bot.Message, err)
	}
	list, err := f.Send(ctx, f.actor(aliceID), chatactions.Message{RoomID: f.text.ID, Content: "/reminders"})
	if err != nil || list.Outcome != chatactions.Reminders || len(f.rec.created) != 2 {
		t.Fatalf("/reminders = %+v, %v, want a private answer", list, err)
	}
}

// Whatever changes the text of a message reaches the bots following it.
func TestEveryTextChangeReachesBots(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	alice := f.actor(aliceID)
	id := f.stored(t, chatstore.CreateInput{RoomID: f.text.ID, SenderID: aliceID, Content: "one", Community: true})

	if _, err := f.Edit(ctx, alice, id, chatactions.Edit{Content: strp("two")}); err != nil {
		t.Fatal(err)
	}
	stored := false
	err := f.CommitLiveEdit(ctx, id, "three", []string{aliceID}, func(*chatstore.Message) {
		stored = true
		if len(f.rec.updated) != 1 {
			t.Error("the commit was shown before the session heard of it")
		}
	})
	if err != nil || !stored || len(f.rec.updated) != 2 {
		t.Fatalf("commit: %v, stored %v, shown %d", err, stored, len(f.rec.updated))
	}
	if want := []string{"two"}; !slices.Equal(f.rec.botUpdated, want) {
		t.Fatalf("bots during the session: %v, want %v", f.rec.botUpdated, want)
	}
	f.LiveEditEnded(ctx, id)
	if want := []string{"two", "three"}; !slices.Equal(f.rec.botUpdated, want) {
		t.Fatalf("bots after the session: %v, want %v", f.rec.botUpdated, want)
	}
}

func TestPlainEditRefusedDuringLiveEdit(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	id := f.stored(t, chatstore.CreateInput{RoomID: f.text.ID, SenderID: aliceID, Content: "one", Community: true})
	f.rec.live = true
	if _, err := f.Edit(ctx, f.actor(aliceID), id, chatactions.Edit{Content: strp("two")}); !errors.Is(err, chatstore.ErrInvalid) {
		t.Fatalf("err = %v, want invalid", err)
	}
}

// A change Meilisearch rejects is taken back for people and bots.
func TestFailedSaveIsTakenBackForBotsToo(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	f.eng.FailNext()
	lost, err := f.Send(ctx, f.actor(aliceID), chatactions.Message{RoomID: f.text.ID, Content: "lost"})
	if err != nil {
		t.Fatal(err)
	}
	f.store.Flush(ctx)
	if !slices.Equal(f.rec.deleted, []string{lost.Message.ID}) {
		t.Fatalf("people: deleted %v", f.rec.deleted)
	}
	if want := f.text.ID + "/" + lost.Message.ID + "/" + aliceID; !slices.Equal(f.rec.botDeleted, []string{want}) {
		t.Fatalf("bots: deleted %v, want %s", f.rec.botDeleted, want)
	}
	if !slices.Equal(f.rec.saveFailed, []string{aliceID}) {
		t.Fatalf("the author was not told: %v", f.rec.saveFailed)
	}

	id := f.stored(t, chatstore.CreateInput{RoomID: f.text.ID, SenderID: aliceID, Content: "original"})
	f.store.Flush(ctx)
	f.eng.FailNext()
	if _, err := f.Edit(ctx, f.actor(aliceID), id, chatactions.Edit{Content: strp("changed")}); err != nil {
		t.Fatal(err)
	}
	f.store.Flush(ctx)
	if want := []string{"changed", "original"}; !slices.Equal(f.rec.botUpdated, want) {
		t.Fatalf("bots: updates %v, want %v", f.rec.botUpdated, want)
	}
}

// Closing a poll announces the result once, by hand or when it is due.
func TestPollIsAnnouncedOnce(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	due := f.store.Now().Add(time.Hour).UnixMilli()
	poll, err := f.Send(ctx, f.actor(botID), chatactions.Message{RoomID: f.text.ID,
		Poll: &chatstore.PollInput{Question: "Lunch?", Options: []string{"Pizza", "Soup"}, ClosesAtTS: &due}})
	if err != nil {
		t.Fatal(err)
	}
	for range 2 {
		closed, err := f.ClosePoll(ctx, f.actor(botID), poll.Message.ID)
		if err != nil || !closed.Poll.Closed {
			t.Fatalf("close own poll: %v", err)
		}
	}
	f.RunDue(ctx, f.store.Now().Add(2*time.Hour))
	if len(f.rec.created) != 2 {
		t.Fatalf("%d new messages, want the poll and its result", len(f.rec.created))
	}
}

func TestDisabledTextChannels(t *testing.T) {
	t.Parallel()
	var off *chatactions.Actions
	if _, err := off.Send(ctx, chatactions.Actor{UserID: aliceID}, chatactions.Message{}); !errors.Is(err, chatactions.ErrUnavailable) {
		t.Fatalf("send: %v", err)
	}
	if err := off.Delete(ctx, chatactions.Actor{UserID: aliceID}, "m"); !errors.Is(err, chatactions.ErrUnavailable) {
		t.Fatalf("delete: %v", err)
	}
	if off.CanView(chatactions.Actor{UserID: aliceID}, "r") || off.MaxUploadBytes() != 0 {
		t.Fatal("a disabled module allows something")
	}
}

func TestPermissionServiceIsRequired(t *testing.T) {
	t.Parallel()
	defer func() {
		if recover() == nil {
			t.Fatal("New accepted a missing permission service")
		}
	}()
	chatactions.New(chatactions.Deps{Store: chatstore.New(chatstore.NewMemoryEngine(), chatstore.Options{}),
		Rooms: service.NewRoomService(nil, nil), Delivery: &recorder{}})
}
