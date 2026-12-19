package service

import (
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/permissions"
)

func weatherCommand(name string) models.BotCommand {
	return models.BotCommand{Name: name, Description: "Show the weather", Options: []models.BotCommandOption{
		{Name: "city", Type: models.BotOptionString, Description: "City", Required: true, MaxLength: ptr(100)},
		{Name: "units", Type: models.BotOptionString, Description: "Units", Choices: []models.BotCommandChoice{
			{Name: "Metric", Value: "metric"}, {Name: "Imperial", Value: "imperial"}}},
		{Name: "days", Type: models.BotOptionInteger, Description: "Days", Choices: []models.BotCommandChoice{
			{Name: "One", Value: 1.0}, {Name: "Three", Value: 3.0}}},
	}}
}

func (f *botFixture) approvedBot(t *testing.T) string {
	t.Helper()
	v, _ := f.create(t, uint64(permissions.SendMessages), models.BotIntentInteractions)
	if _, err := f.svc.Approve(botAdminID, v.ID, BotReview{}); err != nil {
		t.Fatal(err)
	}
	return v.ID
}

func TestNormalizeBotCommands(t *testing.T) {
	cmds, err := NormalizeBotCommands([]models.BotCommand{weatherCommand("weather")})
	if err != nil {
		t.Fatal(err)
	}
	if v := cmds[0].Options[2].Choices[1].Value; v != int64(3) {
		t.Fatalf("integer choice = %#v, want int64 3", v)
	}

	bad := func(mutate func(c *models.BotCommand)) map[string]string {
		t.Helper()
		c := weatherCommand("weather")
		mutate(&c)
		_, err := NormalizeBotCommands([]models.BotCommand{c})
		var inv *ErrCommandInvalid
		if !errors.As(err, &inv) {
			t.Fatalf("want ErrCommandInvalid, got %v", err)
		}
		return inv.Fields
	}
	cases := map[string]func(c *models.BotCommand){
		"0.name":                      func(c *models.BotCommand) { c.Name = "Weather!" },
		"0.description":               func(c *models.BotCommand) { c.Description = "" },
		"0.default_permission":        func(c *models.BotCommand) { c.DefaultPermission = 1 << 60 },
		"0.options.1.type":            func(c *models.BotCommand) { c.Options[1].Type = "date" },
		"0.options.2.required":        func(c *models.BotCommand) { c.Options[2].Required = true },
		"0.options.1.name":            func(c *models.BotCommand) { c.Options[1].Name = "city" },
		"0.options.2.choices.0.value": func(c *models.BotCommand) { c.Options[2].Choices[0].Value = 1.5 },
		"0.options.1.choices.0.value": func(c *models.BotCommand) { c.Options[1].Choices[0].Value = 7.0 },
		"0.options.0.min_value":       func(c *models.BotCommand) { c.Options[0].MinValue = ptr(1.0) },
	}
	for field, mutate := range cases {
		if got := bad(mutate); got[field] == "" {
			t.Errorf("%s: errors %v", field, got)
		}
	}
	many := make([]models.BotCommand, MaxBotCommands+1)
	if _, err := NormalizeBotCommands(many); err == nil {
		t.Error("accepted too many commands")
	}
	var taken *ErrCommandNameTaken
	if _, err := NormalizeBotCommands([]models.BotCommand{weatherCommand("remindme")}); !errors.As(err, &taken) {
		t.Errorf("a built-in name: %v", err)
	}
}

func TestOptionValue(t *testing.T) {
	str := &models.BotCommandOption{Type: models.BotOptionString, MinLength: ptr(2), MaxLength: ptr(4)}
	num := &models.BotCommandOption{Type: models.BotOptionNumber, MinValue: ptr(-1.0), MaxValue: ptr(1.0)}
	for _, tc := range []struct {
		o   *models.BotCommandOption
		raw any
		ok  bool
	}{
		{str, "abc", true}, {str, "a", false}, {str, "abcde", false}, {str, 3.0, false},
		{num, 0.5, true}, {num, 2.0, false}, {num, "1", false},
		{&models.BotCommandOption{Type: models.BotOptionBoolean}, true, true},
		{&models.BotCommandOption{Type: models.BotOptionBoolean}, "true", false},
		{&models.BotCommandOption{Type: models.BotOptionUser}, botOwnerID, true},
		{&models.BotCommandOption{Type: models.BotOptionUser}, "", false},
		{&models.BotCommandOption{Type: models.BotOptionInteger}, 9007199254740993.0, false},
	} {
		if _, err := OptionValue(tc.o, tc.raw, true); (err == nil) != tc.ok {
			t.Errorf("%s %v: err %v", tc.o.Type, tc.raw, err)
		}
	}
}

// Names are unique on the server; a PUT replaces the whole set.
func TestBotCommandsRegistry(t *testing.T) {
	f := newBotFixture(t)
	changed := 0
	f.svc.OnCommandsChanged(func() { changed++ })
	a := f.approvedBot(t)
	v, _ := f.create(t, 0)
	if _, err := f.svc.SetCommands(v.ID, []models.BotCommand{weatherCommand("weather")}); !errors.Is(err, ErrBotConflict) {
		t.Fatalf("a pending bot registered commands: %v", err)
	}
	if _, err := f.svc.Approve(botAdminID, v.ID, BotReview{}); err != nil {
		t.Fatal(err)
	}
	b := v.ID

	got, err := f.svc.SetCommands(a, []models.BotCommand{weatherCommand("weather"), weatherCommand("forecast")})
	if err != nil || len(got) != 2 || got[0].Name != "forecast" {
		t.Fatalf("set: %+v %v", got, err)
	}
	var taken *ErrCommandNameTaken
	if _, err := f.svc.SetCommands(b, []models.BotCommand{weatherCommand("weather")}); !errors.As(err, &taken) || taken.Name != "weather" {
		t.Fatalf("another bot's name: %v", err)
	}
	// The failed PUT left b's (empty) set alone; a replaces its own set.
	if got, _ := f.svc.Commands(b); len(got) != 0 {
		t.Fatalf("b commands = %+v", got)
	}
	if got, err := f.svc.SetCommands(a, []models.BotCommand{weatherCommand("weather")}); err != nil || len(got) != 1 {
		t.Fatalf("replace: %+v %v", got, err)
	}
	if _, err := f.svc.SetCommands(b, []models.BotCommand{weatherCommand("forecast")}); err != nil {
		t.Fatalf("a freed name: %v", err)
	}
	if c, _ := f.svc.Command(a, "weather"); c == nil || c.Options[0].Name != "city" {
		t.Fatalf("command lookup: %+v", c)
	}
	if changed != 3 {
		t.Fatalf("change notifications = %d, want 3", changed)
	}

	// Suspension removes them at once; a suspended bot's command is gone.
	if _, err := f.svc.SetSuspended(botAdminID, a, true, ""); err != nil {
		t.Fatal(err)
	}
	if c, _ := f.svc.Command(a, "weather"); c != nil {
		t.Fatal("suspended bot still has its command")
	}
	if got, _ := f.svc.Commands(a); len(got) != 0 {
		t.Fatalf("commands after suspension: %+v", got)
	}
	// Deleting the bot removes them too.
	if err := f.svc.Delete(botOwnerID, false, b); err != nil {
		t.Fatal(err)
	}
	if got, _ := f.svc.Commands(b); len(got) != 0 {
		t.Fatalf("commands after deletion: %+v", got)
	}
}

// The janitor drops commands of bots away for 12 h, never a connected
// bot's, and a recent PUT keeps them.
func TestBotCommandsJanitor(t *testing.T) {
	f := newBotFixture(t)
	a, b := f.approvedBot(t), ""
	v, _ := f.create(t, 0)
	if _, err := f.svc.Approve(botAdminID, v.ID, BotReview{}); err != nil {
		t.Fatal(err)
	}
	b = v.ID
	start := time.Now()
	f.svc.now = func() time.Time { return start }
	f.svc.TouchOnline(a)
	f.svc.TouchOnline(b)
	if _, err := f.svc.SetCommands(a, []models.BotCommand{weatherCommand("weather")}); err != nil {
		t.Fatal(err)
	}
	if _, err := f.svc.SetCommands(b, []models.BotCommand{weatherCommand("forecast")}); err != nil {
		t.Fatal(err)
	}
	connected := map[string]bool{b: true}
	f.svc.SetConnected(func(id string) bool { return connected[id] })

	f.svc.now = func() time.Time { return start.Add(CommandTTL - time.Minute) }
	f.svc.SweepCommands()
	if got, _ := f.svc.Commands(a); len(got) != 1 {
		t.Fatal("removed before 12 h")
	}
	f.svc.now = func() time.Time { return start.Add(CommandTTL + time.Minute) }
	f.svc.SweepCommands()
	if got, _ := f.svc.Commands(a); len(got) != 0 {
		t.Fatal("kept after 12 h offline")
	}
	if got, _ := f.svc.Commands(b); len(got) != 1 {
		t.Fatal("removed a connected bot's commands")
	}
}

// The composer list follows the user's and the bot's permissions.
func TestBotCommandsFor(t *testing.T) {
	f := newBotFixture(t)
	a := f.approvedBot(t)
	purge := weatherCommand("purge")
	purge.DefaultPermission = uint64(permissions.ManageMessages)
	if _, err := f.svc.SetCommands(a, []models.BotCommand{weatherCommand("weather"), purge}); err != nil {
		t.Fatal(err)
	}
	created, err := f.rooms.CreateRoom("general", "general", 10, models.RoomTypeText)
	if err != nil {
		t.Fatal(err)
	}
	room := created.ID
	names := func(userID string) string {
		got, err := f.svc.CommandsFor(userID, room)
		if err != nil {
			t.Fatal(err)
		}
		var out []string
		for _, c := range got {
			out = append(out, c.Name+"@"+c.BotName)
		}
		return strings.Join(out, ",")
	}
	if got := names(botOtherID); got != "weather@Helper Bot" {
		t.Fatalf("member sees %q", got)
	}
	if got := names(botAdminID); got != "purge@Helper Bot,weather@Helper Bot" {
		t.Fatalf("owner sees %q", got)
	}
	// A bot that can't view the channel offers nothing there.
	bot, _, _ := f.svc.Lookup(a)
	if _, err := f.ps.SetOverwrite(Subject{UserID: botAdminID, IsOwner: true}, models.PermissionOverwrite{
		TargetType: models.OverwriteTargetRoom, TargetID: room, SubjectType: models.OverwriteSubjectRole,
		SubjectID: bot.RoleID, Deny: uint64(permissions.ViewRoom)}); err != nil {
		t.Fatal(err)
	}
	if got := names(botAdminID); got != "" {
		t.Fatalf("hidden bot's commands: %q", got)
	}
}
