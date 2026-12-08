package chatstore

import (
	"context"
	"errors"
	"testing"
)

const remAlice, remBob = "qkUrdzLDoqslx8EEy2cM7Q==", "Z9n-x_2LDoqslx8EEy2cM7Q="

func TestMemoryRemindersRescheduleAndCancel(t *testing.T) {
	m := NewMemoryReminders()
	_ = m.Add(Reminder{UserID: remAlice, MessageID: "m1", DueAtMS: 1000})
	if ok, _ := m.Reschedule("m1", 3000, "Asia/Tokyo"); !ok {
		t.Fatal("reschedule missed the reminder")
	}
	if due, _ := m.TakeDue(2000); len(due) != 0 {
		t.Fatalf("fired at the old time: %+v", due)
	}
	got, _ := m.Cancel("m1")
	if got == nil || got.DueAtMS != 3000 || got.TZ != "Asia/Tokyo" {
		t.Fatalf("cancel = %+v", got)
	}
	if got, _ := m.Cancel("m1"); got != nil {
		t.Fatal("cancelled twice")
	}
	if ok, _ := m.Reschedule("m1", 4000, "UTC"); ok {
		t.Fatal("rescheduled a cancelled reminder")
	}
}

func TestUpdateReminder(t *testing.T) {
	s, _, _ := newTestService(t)
	ctx := context.Background()
	m, err := s.Create(ctx, CreateInput{RoomID: "r", SenderID: remAlice, Content: "/remindme 2h",
		Command: &Command{Name: CommandRemindMe, DueAtTS: 1000, TZ: "UTC"}})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.UpdateReminder(ctx, m.ID, remBob, ReminderChange{Cancel: true}); !errors.Is(err, ErrForbidden) {
		t.Fatalf("non-owner: %v", err)
	}
	got, err := s.UpdateReminder(ctx, m.ID, remAlice, ReminderChange{DueAtMS: 5000, TZ: "Asia/Tokyo"})
	if err != nil || got.Command.DueAtTS != 5000 || got.Command.TZ != "Asia/Tokyo" || got.Command.Cancelled {
		t.Fatalf("reschedule = %+v, %v", got.Command, err)
	}
	if got, err = s.UpdateReminder(ctx, m.ID, remAlice, ReminderChange{Cancel: true}); err != nil || !got.Command.Cancelled || got.Command.DueAtTS != 5000 {
		t.Fatalf("cancel = %+v, %v", got.Command, err)
	}
	if _, err := s.UpdateReminder(ctx, m.ID, remAlice, ReminderChange{DueAtMS: 9000}); !errors.Is(err, ErrInvalid) {
		t.Fatalf("change after cancel: %v", err)
	}

	plain := mustCreate(t, s, "r", remAlice, "hello")
	if _, err := s.UpdateReminder(ctx, plain.ID, remAlice, ReminderChange{Cancel: true}); !errors.Is(err, ErrInvalid) {
		t.Fatalf("plain message: %v", err)
	}
}
