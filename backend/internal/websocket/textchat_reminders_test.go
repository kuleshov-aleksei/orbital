package websocket

import (
	"testing"
	"time"
)

func updatedCommand(t *testing.T, c *Client) map[string]interface{} {
	t.Helper()
	got := messagesOfType(t, c, "text_message_updated")
	if len(got) != 1 {
		t.Fatalf("%s got %d updates", c.userID, len(got))
	}
	return commandOf(t, got[0].Data.(map[string]interface{})["message"].(map[string]interface{}))
}

func TestReminderReschedule(t *testing.T) {
	f := newTextFixture(t)
	id := f.postAs(t, f.alice, "/remindme 2h")
	due := time.Now().Add(5 * time.Hour).UnixMilli()
	f.alice.handleTextReminderUpdate(map[string]interface{}{"message_id": id, "due_at_ts": due, "tz": "Asia/Tokyo"})

	for _, c := range []*Client{f.alice, f.bob} {
		cmd := updatedCommand(t, c)
		if int64(cmd["due_at_ts"].(float64)) != due || cmd["tz"] != "Asia/Tokyo" {
			t.Fatalf("command = %+v", cmd)
		}
	}
	// The old time passes quietly; the new one fires.
	f.hub.FireReminders(time.Now().Add(3 * time.Hour))
	if got := messagesOfType(t, f.alice, "text_message_new"); len(got) != 0 {
		t.Fatal("rescheduled reminder fired at the old time")
	}
	f.hub.FireReminders(time.Now().Add(6 * time.Hour))
	if got := messagesOfType(t, f.alice, "text_message_new"); len(got) != 1 {
		t.Fatal("rescheduled reminder didn't fire")
	}

	// After it fired there is nothing left to change.
	f.alice.handleTextReminderUpdate(map[string]interface{}{"message_id": id, "due_at_ts": time.Now().Add(9 * time.Hour).UnixMilli()})
	if code := errorCode(t, f.alice); code != textErrInvalid {
		t.Fatalf("code after firing = %s", code)
	}
}

func TestReminderCancel(t *testing.T) {
	f := newTextFixture(t)
	id := f.postAs(t, f.alice, "/remindme 2h")
	f.alice.handleTextReminderUpdate(map[string]interface{}{"message_id": id, "cancel": true})
	if cmd := updatedCommand(t, f.bob); cmd["cancelled"] != true {
		t.Fatalf("command = %+v", cmd)
	}
	drain(f.alice)
	if n, _ := f.hub.textChatService().Reminders.CountPending("alice"); n != 0 {
		t.Fatalf("pending = %d", n)
	}
	f.hub.FireReminders(time.Now().Add(3 * time.Hour))
	if got := messagesOfType(t, f.alice, "text_message_new"); len(got) != 0 {
		t.Fatal("cancelled reminder fired")
	}
	// A cancelled reminder can't be rescheduled.
	f.alice.handleTextReminderUpdate(map[string]interface{}{"message_id": id, "due_at_ts": time.Now().Add(5 * time.Hour).UnixMilli()})
	if code := errorCode(t, f.alice); code != textErrInvalid {
		t.Fatalf("code = %s", code)
	}
}

func TestReminderUpdateDenied(t *testing.T) {
	f := newTextFixture(t)
	id := f.postAs(t, f.alice, "/remindme 2h")
	f.bob.handleTextReminderUpdate(map[string]interface{}{"message_id": id, "cancel": true})
	if code := errorCode(t, f.bob); code != textErrForbidden {
		t.Fatalf("code = %s", code)
	}
	if got := messagesOfType(t, f.alice, "text_message_updated"); len(got) != 0 {
		t.Fatal("denied change was broadcast")
	}
	if n, _ := f.hub.textChatService().Reminders.CountPending("alice"); n != 1 {
		t.Fatalf("pending = %d", n)
	}
	m, _ := f.store.Get(t.Context(), id)
	if m.Command.Cancelled {
		t.Fatal("denied cancel was stored")
	}

	// Only /remindme messages are reminders.
	plain := f.postAs(t, f.alice, "/d20")
	f.alice.handleTextReminderUpdate(map[string]interface{}{"message_id": plain, "cancel": true})
	if code := errorCode(t, f.alice); code != textErrInvalid {
		t.Fatalf("non-reminder code = %s", code)
	}
}

func TestReminderRescheduleBounds(t *testing.T) {
	f := newTextFixture(t)
	id := f.postAs(t, f.alice, "/remindme 2h")
	before, _ := f.store.Get(t.Context(), id)
	for _, due := range []time.Time{time.Now().Add(-time.Hour), time.Now().AddDate(1, 0, 2)} {
		f.alice.handleTextReminderUpdate(map[string]interface{}{"message_id": id, "due_at_ts": due.UnixMilli()})
		if code := errorCode(t, f.alice); code != textErrInvalid {
			t.Fatalf("due %v: code = %s", due, code)
		}
	}
	after, _ := f.store.Get(t.Context(), id)
	if after.Command.DueAtTS != before.Command.DueAtTS {
		t.Fatal("out-of-range due time was stored")
	}
	// The pending row kept its time too.
	due, _ := f.hub.textChatService().Reminders.TakeDue(time.Now().Add(3 * time.Hour).UnixMilli())
	if len(due) != 1 || due[0].DueAtMS != before.Command.DueAtTS {
		t.Fatalf("pending = %+v", due)
	}
}
