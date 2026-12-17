package ny2026

import (
	"errors"
	"fmt"
	"log"
	"math"
	"math/rand/v2"
	"os"
	"time"

	// Calendar days are counted in the user's zone; the alpine image has no
	// zoneinfo, so the IANA database must be embedded.
	_ "time/tzdata"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/repository"
)

var (
	ErrUnknownDay       = errors.New("not an advent calendar day")
	ErrDayLocked        = errors.New("this day can't be opened yet")
	ErrDayOpened        = errors.New("this day is already opened")
	ErrUserNotFound     = errors.New("user not found")
	ErrOwnTree          = errors.New("you can't decorate your own tree")
	ErrToyLocked        = errors.New("toy is not unlocked")
	ErrTooManyOrnaments = fmt.Errorf("at most %d toys per tree", MaxOrnamentsPerDecorator)
	ErrInvalidPlacement = errors.New("invalid toy position or rotation")
	ErrSeasonDisabled   = errors.New("the advent calendar is turned off on this server")
)

// Store is the persistence the service needs (repository.NY2026Repository).
type Store interface {
	Unlocks(userID string) ([]models.NY2026Unlock, error)
	OpenDay(userID string, day int, now time.Time, pick func(owned map[string]bool) (string, error)) (models.NY2026Unlock, error)
	TreeOrnaments(ownerID string) ([]models.NY2026Ornament, error)
	ReplaceOrnaments(ownerID, placedBy string, items []models.NY2026OrnamentInput, now time.Time) error
}

// UserLookup resolves tree owners. GetByID returns (nil, nil) when missing.
type UserLookup interface {
	GetByID(id string) (*models.User, error)
}

// Service runs the advent calendar and tree decoration rules.
type Service struct {
	store Store
	users UserLookup
	// Now is the clock; tests and NY2026_NOW replace it.
	Now func() time.Time
	// Pick chooses one toy from candidates; tests replace it.
	Pick func(candidates []string) string
	// Disabled turns the season off (NY2026_ENABLED=false): State reports it
	// inactive, so the client shows no calendar or trees, and opening days or
	// decorating is refused.
	Disabled bool
}

func NewService(store Store, users UserLookup) *Service {
	return &Service{
		store: store,
		users: users,
		Now:   clockFromEnv(),
		Pick:  func(c []string) string { return c[rand.IntN(len(c))] },
	}
}

// clockFromEnv lets developers test the season out of season:
// NY2026_NOW=2026-12-20T10:00:00Z pins the starting time and the clock runs
// on from there.
func clockFromEnv() func() time.Time {
	v := os.Getenv("NY2026_NOW")
	if v == "" {
		return time.Now
	}
	start, err := time.Parse(time.RFC3339, v)
	if err != nil {
		log.Printf("[NY2026] Ignoring NY2026_NOW=%q: %v", v, err)
		return time.Now
	}
	offset := time.Until(start)
	log.Printf("[NY2026] Clock pinned to %s", start.Format(time.RFC3339))
	return func() time.Time { return time.Now().Add(offset) }
}

// Cell is one advent calendar cell as the client sees it.
type Cell struct {
	Date     string `json:"date"`
	Day      int    `json:"day"`
	Openable bool   `json:"openable"`
	Opened   bool   `json:"opened"`
	ToyID    string `json:"toy_id,omitempty"`
}

// State is everything the client needs about the caller's calendar.
type State struct {
	// CalendarActive is true from the first calendar day on (in the user's
	// zone). Missed days stay openable after the last one.
	CalendarActive bool     `json:"calendar_active"`
	Today          string   `json:"today"`
	Toys           []Toy    `json:"toys"`
	Cells          []Cell   `json:"cells"`
	Unlocked       []string `json:"unlocked"`
	MaxPerTree     int      `json:"max_per_tree"`
}

func (s *Service) today(loc *time.Location) Date {
	if loc == nil {
		loc = time.UTC
	}
	return DateOf(s.Now().In(loc))
}

// State returns the caller's calendar, with "today" in loc.
func (s *Service) State(userID string, loc *time.Location) (State, error) {
	unlocks, err := s.store.Unlocks(userID)
	if err != nil {
		return State{}, err
	}
	byDay := make(map[int]string, len(unlocks))
	unlocked := make([]string, 0, len(unlocks))
	for _, u := range unlocks {
		byDay[u.Day] = u.ToyID
		unlocked = append(unlocked, u.ToyID)
	}

	today := s.today(loc)
	cells := make([]Cell, 0, len(Toys))
	for _, d := range CalendarDays() {
		toy, opened := byDay[d.Key()]
		cells = append(cells, Cell{
			Date:     d.String(),
			Day:      d.Day,
			Openable: !s.Disabled && !opened && !today.Before(d),
			Opened:   opened,
			ToyID:    toy,
		})
	}
	return State{
		CalendarActive: !s.Disabled && !today.Before(CalendarStart()),
		Today:          today.String(),
		Toys:           Toys,
		Cells:          cells,
		Unlocked:       unlocked,
		MaxPerTree:     MaxOrnamentsPerDecorator,
	}, nil
}

// Open opens one calendar cell and grants a random toy the user doesn't
// hold yet.
func (s *Service) Open(userID, date string, loc *time.Location) (models.NY2026Unlock, error) {
	if s.Disabled {
		return models.NY2026Unlock{}, ErrSeasonDisabled
	}
	d, ok := ParseDate(date)
	if !ok || !InCalendar(d) {
		return models.NY2026Unlock{}, ErrUnknownDay
	}
	if s.today(loc).Before(d) {
		return models.NY2026Unlock{}, ErrDayLocked
	}
	u, err := s.store.OpenDay(userID, d.Key(), s.Now(), func(owned map[string]bool) (string, error) {
		candidates := make([]string, 0, len(Toys))
		for _, t := range Toys {
			if !owned[t.ID] {
				candidates = append(candidates, t.ID)
			}
		}
		if len(candidates) == 0 {
			return "", errors.New("no toys left to grant")
		}
		return s.Pick(candidates), nil
	})
	if errors.Is(err, repository.ErrNY2026DayOpened) {
		return u, ErrDayOpened
	}
	return u, err
}

func (s *Service) requireOwner(ownerID string) error {
	u, err := s.users.GetByID(ownerID)
	if err != nil {
		return err
	}
	if u == nil || u.DeletedAt != nil {
		return ErrUserNotFound
	}
	return nil
}

// Tree returns every toy on ownerID's tree.
func (s *Service) Tree(ownerID string) ([]models.NY2026Ornament, error) {
	if err := s.requireOwner(ownerID); err != nil {
		return nil, err
	}
	return s.store.TreeOrnaments(ownerID)
}

// SaveOrnaments replaces all of placedBy's toys on ownerID's tree and returns
// the whole tree.
func (s *Service) SaveOrnaments(placedBy, ownerID string, items []models.NY2026OrnamentInput) ([]models.NY2026Ornament, error) {
	if s.Disabled {
		return nil, ErrSeasonDisabled
	}
	if placedBy == ownerID {
		return nil, ErrOwnTree
	}
	if len(items) > MaxOrnamentsPerDecorator {
		return nil, ErrTooManyOrnaments
	}
	items = append([]models.NY2026OrnamentInput(nil), items...)
	for i := range items {
		if items[i].Scale == 0 {
			items[i].Scale = 1
		}
		if !validPlacement(items[i]) {
			return nil, ErrInvalidPlacement
		}
	}
	if err := s.requireOwner(ownerID); err != nil {
		return nil, err
	}
	if len(items) > 0 {
		unlocks, err := s.store.Unlocks(placedBy)
		if err != nil {
			return nil, err
		}
		have := make(map[string]bool, len(unlocks))
		for _, u := range unlocks {
			have[u.ToyID] = true
		}
		for _, it := range items {
			if !IsToy(it.ToyID) || !have[it.ToyID] {
				return nil, ErrToyLocked
			}
		}
	}
	if err := s.store.ReplaceOrnaments(ownerID, placedBy, items, s.Now()); err != nil {
		return nil, err
	}
	return s.store.TreeOrnaments(ownerID)
}

func validPlacement(it models.NY2026OrnamentInput) bool {
	for _, v := range []float64{it.X, it.Y, it.Rotation, it.Scale} {
		if math.IsNaN(v) || math.IsInf(v, 0) {
			return false
		}
	}
	return it.X >= 0 && it.X <= 1 && it.Y >= 0 && it.Y <= 1 &&
		it.Rotation >= -180 && it.Rotation <= 180 &&
		it.Scale >= MinScale && it.Scale <= MaxScale
}
