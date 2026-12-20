package service

import (
	"errors"
	"fmt"
	"log"
	"math"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/permissions"
	"github.com/kuleshov-aleksei/orbital/internal/repository"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatstore"
)

// Slash commands of bots. A bot replaces its whole set with PUT /commands;
// names are unique on the server and never shadow a built-in command. The
// commands of a bot that stays away for CommandTTL are dropped by the
// janitor, and at once when it is suspended or deleted.

// Command limits.
const (
	MaxBotCommands       = 50
	MaxCommandOptions    = 25
	MaxOptionChoices     = 25
	MaxCommandDescRunes  = 100
	MaxChoiceNameRunes   = 100
	MaxStringOptionRunes = chatstore.MaxContentRunes
	// CommandTTL: commands of a bot offline (and not re-registered) for
	// this long are removed.
	CommandTTL = 12 * time.Hour
	// maxSafeInteger is the largest integer a JSON number holds exactly.
	maxSafeInteger = 1<<53 - 1
)

// ErrCommandNameTaken: the name is a built-in command or belongs to another
// bot. Name says which.
type ErrCommandNameTaken struct{ Name string }

func (e *ErrCommandNameTaken) Error() string {
	return fmt.Sprintf("the command name %q is already taken", e.Name)
}

// ErrCommandInvalid lists what is wrong with a command set, by field path
// ("0.options.1.name").
type ErrCommandInvalid struct{ Fields map[string]string }

func (e *ErrCommandInvalid) Error() string {
	parts := make([]string, 0, len(e.Fields))
	for k, v := range e.Fields {
		parts = append(parts, k+": "+v)
	}
	slices.Sort(parts)
	return "invalid commands: " + strings.Join(parts, "; ")
}

// ReservedCommandNames are the built-in slash commands.
var ReservedCommandNames = []string{chatstore.CommandRandom, chatstore.CommandVRandom, chatstore.CommandD20,
	chatstore.CommandRemindMe, chatstore.CommandReminders}

var commandNamePattern = regexp.MustCompile(`^[a-z0-9_-]{1,32}$`)

// NormalizeBotCommands checks a command set and returns it cleaned up:
// trimmed text, options in a fixed shape. It does not check names against
// other bots (the repository does).
func NormalizeBotCommands(in []models.BotCommand) ([]models.BotCommand, error) {
	bad := map[string]string{}
	if len(in) > MaxBotCommands {
		bad["commands"] = fmt.Sprintf("at most %d commands", MaxBotCommands)
		return nil, &ErrCommandInvalid{Fields: bad}
	}
	out := make([]models.BotCommand, 0, len(in))
	seen := map[string]bool{}
	for i, c := range in {
		at := fmt.Sprintf("%d", i)
		c.Name = strings.TrimSpace(c.Name)
		c.Description = strings.TrimSpace(c.Description)
		switch {
		case !commandNamePattern.MatchString(c.Name):
			bad[at+".name"] = "1–32 characters: a-z, 0-9, _ and -"
		case seen[c.Name]:
			bad[at+".name"] = "duplicate name"
		}
		seen[c.Name] = true
		if n := utf8.RuneCountInString(c.Description); n < 1 || n > MaxCommandDescRunes {
			bad[at+".description"] = fmt.Sprintf("1–%d characters", MaxCommandDescRunes)
		}
		if permissions.Permission(c.DefaultPermission)&^permissions.All != 0 {
			bad[at+".default_permission"] = "unknown permission bits"
		}
		if len(c.Options) > MaxCommandOptions {
			bad[at+".options"] = fmt.Sprintf("at most %d options", MaxCommandOptions)
		}
		opts := make([]models.BotCommandOption, 0, len(c.Options))
		optSeen := map[string]bool{}
		optional := false
		for j, o := range c.Options {
			oat := fmt.Sprintf("%s.options.%d", at, j)
			normalizeOption(&o, oat, bad)
			switch {
			case optSeen[o.Name]:
				bad[oat+".name"] = "duplicate name"
			case o.Required && optional:
				bad[oat+".required"] = "required options come first"
			}
			optSeen[o.Name] = true
			optional = optional || !o.Required
			opts = append(opts, o)
		}
		c.Options = opts
		out = append(out, c)
	}
	if len(bad) > 0 {
		return nil, &ErrCommandInvalid{Fields: bad}
	}
	for _, c := range out {
		if slices.Contains(ReservedCommandNames, c.Name) {
			return nil, &ErrCommandNameTaken{Name: c.Name}
		}
	}
	return out, nil
}

func normalizeOption(o *models.BotCommandOption, at string, bad map[string]string) {
	o.Name = strings.TrimSpace(o.Name)
	o.Description = strings.TrimSpace(o.Description)
	if !commandNamePattern.MatchString(o.Name) {
		bad[at+".name"] = "1–32 characters: a-z, 0-9, _ and -"
	}
	if n := utf8.RuneCountInString(o.Description); n < 1 || n > MaxCommandDescRunes {
		bad[at+".description"] = fmt.Sprintf("1–%d characters", MaxCommandDescRunes)
	}
	if !slices.Contains(models.BotOptionTypes, o.Type) {
		bad[at+".type"] = "one of " + strings.Join(models.BotOptionTypes, ", ")
		return
	}
	numeric := o.Type == models.BotOptionInteger || o.Type == models.BotOptionNumber
	if (o.MinValue != nil || o.MaxValue != nil) && !numeric {
		bad[at+".min_value"] = "only for integer and number options"
	}
	if (o.MinLength != nil || o.MaxLength != nil) && o.Type != models.BotOptionString {
		bad[at+".min_length"] = "only for string options"
	}
	for _, v := range []*float64{o.MinValue, o.MaxValue} {
		if v != nil && (math.IsNaN(*v) || math.IsInf(*v, 0) || math.Abs(*v) > maxSafeInteger) {
			bad[at+".min_value"] = "out of range"
		}
	}
	if o.MinValue != nil && o.MaxValue != nil && *o.MinValue > *o.MaxValue {
		bad[at+".min_value"] = "greater than max_value"
	}
	if o.MinLength != nil && (*o.MinLength < 0 || *o.MinLength > MaxStringOptionRunes) {
		bad[at+".min_length"] = fmt.Sprintf("0–%d", MaxStringOptionRunes)
	}
	if o.MaxLength != nil && (*o.MaxLength < 1 || *o.MaxLength > MaxStringOptionRunes) {
		bad[at+".max_length"] = fmt.Sprintf("1–%d", MaxStringOptionRunes)
	}
	if o.MinLength != nil && o.MaxLength != nil && *o.MinLength > *o.MaxLength {
		bad[at+".min_length"] = "greater than max_length"
	}
	if len(o.Choices) == 0 {
		o.Choices = nil
		return
	}
	if o.Type != models.BotOptionString && !numeric {
		bad[at+".choices"] = "only for string, integer and number options"
		return
	}
	if len(o.Choices) > MaxOptionChoices {
		bad[at+".choices"] = fmt.Sprintf("at most %d choices", MaxOptionChoices)
		return
	}
	for k := range o.Choices {
		ch := &o.Choices[k]
		cat := fmt.Sprintf("%s.choices.%d", at, k)
		ch.Name = strings.TrimSpace(ch.Name)
		if n := utf8.RuneCountInString(ch.Name); n < 1 || n > MaxChoiceNameRunes {
			bad[cat+".name"] = fmt.Sprintf("1–%d characters", MaxChoiceNameRunes)
		}
		v, err := OptionValue(o, ch.Value, false)
		if err != nil {
			bad[cat+".value"] = err.Error()
			continue
		}
		ch.Value = v
	}
}

// OptionValue checks one value against an option's type and bounds and
// returns it in its canonical Go type (string, int64, float64, bool; ids
// are strings). withChoices also requires one of the option's choices.
// Values come decoded from JSON (numbers as float64).
func OptionValue(o *models.BotCommandOption, raw any, withChoices bool) (any, error) {
	var v any
	switch o.Type {
	case models.BotOptionString, models.BotOptionUser, models.BotOptionChannel, models.BotOptionRole:
		s, ok := raw.(string)
		if !ok {
			return nil, errors.New("must be a string")
		}
		if o.Type != models.BotOptionString {
			s = strings.TrimSpace(s)
			if s == "" || len(s) > 64 {
				return nil, errors.New("must be an id")
			}
			return s, nil
		}
		s = strings.ToValidUTF8(s, "�")
		n := utf8.RuneCountInString(s)
		lo, hi := 1, MaxStringOptionRunes
		if o.MinLength != nil {
			lo = max(*o.MinLength, 1)
		}
		if o.MaxLength != nil {
			hi = *o.MaxLength
		}
		if n < lo || n > hi {
			return nil, fmt.Errorf("must be %d–%d characters", lo, hi)
		}
		v = s
	case models.BotOptionInteger, models.BotOptionNumber:
		f, ok := raw.(float64)
		if !ok {
			if i, isInt := raw.(int64); isInt {
				f, ok = float64(i), true
			}
		}
		if !ok || math.IsNaN(f) || math.IsInf(f, 0) {
			return nil, errors.New("must be a number")
		}
		if o.Type == models.BotOptionInteger && (f != math.Trunc(f) || math.Abs(f) > maxSafeInteger) {
			return nil, errors.New("must be a whole number")
		}
		if o.MinValue != nil && f < *o.MinValue {
			return nil, fmt.Errorf("must be at least %v", *o.MinValue)
		}
		if o.MaxValue != nil && f > *o.MaxValue {
			return nil, fmt.Errorf("must be at most %v", *o.MaxValue)
		}
		if o.Type == models.BotOptionInteger {
			v = int64(f)
		} else {
			v = f
		}
	case models.BotOptionBoolean:
		b, ok := raw.(bool)
		if !ok {
			return nil, errors.New("must be true or false")
		}
		return b, nil
	default:
		return nil, errors.New("unknown option type")
	}
	if withChoices && len(o.Choices) > 0 {
		for _, ch := range o.Choices {
			if sameChoice(ch.Value, v) {
				return v, nil
			}
		}
		return nil, errors.New("must be one of the choices")
	}
	return v, nil
}

func sameChoice(a, b any) bool {
	toF := func(x any) (float64, bool) {
		switch n := x.(type) {
		case float64:
			return n, true
		case int64:
			return float64(n), true
		}
		return 0, false
	}
	if fa, ok := toF(a); ok {
		fb, ok := toF(b)
		return ok && fa == fb
	}
	return a == b
}

// ---- registry ----------------------------------------------------------------

// OnCommandsChanged registers a listener for any change of the commands
// users may see (registered, replaced, removed).
func (s *BotService) OnCommandsChanged(fn func()) {
	s.hooksMu.Lock()
	defer s.hooksMu.Unlock()
	s.commandsChanged = append(s.commandsChanged, fn)
}

func (s *BotService) fireCommandsChanged() {
	s.hooksMu.RLock()
	fns := append([]func(){}, s.commandsChanged...)
	s.hooksMu.RUnlock()
	for _, fn := range fns {
		fn()
	}
}

// SetConnected tells the service which bots have a live gateway connection
// (their commands are never stale).
func (s *BotService) SetConnected(fn func(botID string) bool) { s.isConnected = fn }

// SetCommands replaces an approved bot's commands.
func (s *BotService) SetCommands(botID string, cmds []models.BotCommand) ([]models.BotCommand, error) {
	cmds, err := NormalizeBotCommands(cmds)
	if err != nil {
		return nil, err
	}
	bot, _, err := s.load(botID)
	if err != nil {
		return nil, err
	}
	if bot.Status != models.BotStatusApproved {
		return nil, botConflict("the bot is not approved")
	}
	if err := s.repo.ReplaceCommands(botID, cmds, s.now().UTC()); err != nil {
		var taken *repository.ErrCommandNameTaken
		if errors.As(err, &taken) {
			return nil, &ErrCommandNameTaken{Name: taken.Name}
		}
		return nil, fmt.Errorf("failed to store commands: %w", err)
	}
	s.fireCommandsChanged()
	return s.Commands(botID)
}

// Commands returns a bot's commands by name.
func (s *BotService) Commands(botID string) ([]models.BotCommand, error) {
	return s.repo.ListCommands(botID)
}

// Command returns a command of an approved bot, or nil.
func (s *BotService) Command(botID, name string) (*models.BotCommand, error) {
	bot, _, err := s.load(botID)
	if errors.Is(err, ErrBotNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if bot.Status != models.BotStatusApproved {
		return nil, nil
	}
	return s.repo.GetCommand(botID, name)
}

// dropCommands removes every command of a bot (suspended or deleted).
func (s *BotService) dropCommands(botID string) {
	n, err := s.repo.DeleteCommands(botID)
	if err != nil {
		log.Printf("[Bots] Failed to remove the commands of %s: %v", botID, err)
		return
	}
	if n > 0 {
		s.fireCommandsChanged()
	}
}

// SweepCommands removes the commands of bots that have been away (and
// haven't re-registered) for CommandTTL. Connected bots are skipped.
func (s *BotService) SweepCommands() {
	stale, err := s.repo.StaleCommandBots(s.now().Add(-CommandTTL))
	if err != nil {
		log.Printf("[Bots] Failed to find stale commands: %v", err)
		return
	}
	changed := false
	for _, id := range stale {
		if s.isConnected != nil && s.isConnected(id) {
			continue
		}
		if n, err := s.repo.DeleteCommands(id); err != nil {
			log.Printf("[Bots] Failed to remove the commands of %s: %v", id, err)
		} else if n > 0 {
			changed = true
			log.Printf("[Bots] Removed the commands of %s (offline for over %s)", id, CommandTTL)
		}
	}
	if changed {
		s.fireCommandsChanged()
	}
}

// RunCommandJanitor sweeps stale commands every minute until stop closes.
func (s *BotService) RunCommandJanitor(stop <-chan struct{}) {
	t := time.NewTicker(time.Minute)
	defer t.Stop()
	for {
		select {
		case <-t.C:
			s.SweepCommands()
		case <-stop:
			return
		}
	}
}

// AvailableCommand is a bot command as a user sees it in the composer.
type AvailableCommand struct {
	models.BotCommand
	BotName      string `json:"bot_name"`
	BotAvatarURL string `json:"bot_avatar_url,omitempty"`
}

// CommandsFor lists the bot commands a user may run in a channel: the user
// can send messages there and holds the command's default_permission, and
// the bot can view the channel. Empty when the user can't send there.
func (s *BotService) CommandsFor(userID, roomID string) ([]AvailableCommand, error) {
	out := []AvailableCommand{}
	if s.perms == nil {
		return out, nil
	}
	user, err := s.users.GetByID(userID)
	if err != nil || user == nil {
		return out, err
	}
	sub := SubjectFromUser(user)
	userPerms := s.perms.RoomPerms(sub, roomID)
	if !userPerms.Has(permissions.ViewRoom | permissions.SendMessages) {
		return out, nil
	}
	all, err := s.repo.ListApprovedCommands()
	if err != nil {
		return nil, err
	}
	bots := map[string]*models.User{}
	for _, c := range all {
		if !userPerms.Has(permissions.Permission(c.DefaultPermission)) {
			continue
		}
		bu, ok := bots[c.BotID]
		if !ok {
			if u, err := s.users.GetByID(c.BotID); err == nil && u != nil &&
				s.perms.CanInRoom(SubjectFromUser(u), roomID, permissions.ViewRoom) {
				bu = u
			}
			bots[c.BotID] = bu
		}
		if bu == nil {
			continue
		}
		out = append(out, AvailableCommand{BotCommand: c, BotName: bu.Nickname, BotAvatarURL: bu.AvatarURL})
	}
	return out, nil
}
