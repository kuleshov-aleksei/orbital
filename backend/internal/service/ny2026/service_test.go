package ny2026

import (
	"errors"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/repository"
	"github.com/kuleshov-aleksei/orbital/internal/storage"
)

const (
	alice = "qkUrdzLDoqslx8EEy2cM7Q=="
	bob   = "Zm9vYmFyYmF6cXV4MTIzNA=="
	carol = "c29tZW90aGVydXNlcmlkMQ=="
	dave  = "ZGF2ZWRhdmVkYXZlZGF2ZQ=="
	ghost = "bm9ib2R5bm9ib2R5bm9ib2Q="
)

type fakeUsers map[string]*models.User

func (f fakeUsers) GetByID(id string) (*models.User, error) { return f[id], nil }

type fixture struct {
	svc  *Service
	repo *repository.NY2026Repository
	db   *storage.DB
	now  time.Time
}

func newFixture(t *testing.T) *fixture {
	t.Helper()
	db, err := storage.NewDB(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	if err := db.RunMigrations(); err != nil {
		t.Fatal(err)
	}
	deleted := time.Now()
	users := fakeUsers{
		alice: {ID: alice}, bob: {ID: bob}, carol: {ID: carol}, dave: {ID: dave},
		ghost: {ID: ghost, DeletedAt: &deleted},
	}
	f := &fixture{repo: repository.NewNY2026Repository(db), db: db}
	f.svc = NewService(f.repo, users)
	f.now = time.Date(2026, 12, 20, 12, 0, 0, 0, time.UTC)
	f.svc.Now = func() time.Time { return f.now }
	return f
}

func (f *fixture) unlockAll(t *testing.T, user string) {
	t.Helper()
	f.now = time.Date(2026, 12, 31, 12, 0, 0, 0, time.UTC)
	for _, d := range CalendarDays() {
		if _, err := f.svc.Open(user, d.String(), time.UTC); err != nil {
			t.Fatalf("open %s: %v", d, err)
		}
	}
}

func TestCalendarSpansToysEndingNewYearsEve(t *testing.T) {
	days := CalendarDays()
	if len(days) != len(Toys) {
		t.Fatalf("%d cells for %d toys", len(days), len(Toys))
	}
	if got := CalendarStart().String(); got != "2026-12-16" {
		t.Fatalf("start = %s", got)
	}
	if got := days[len(days)-1].String(); got != "2026-12-31" {
		t.Fatalf("end = %s", got)
	}
}

func TestStateBeforeSeason(t *testing.T) {
	f := newFixture(t)
	f.now = time.Date(2026, 12, 6, 12, 0, 0, 0, time.UTC)
	st, err := f.svc.State(alice, time.UTC)
	if err != nil {
		t.Fatal(err)
	}
	if st.CalendarActive {
		t.Fatal("calendar active before 16.12")
	}
	for _, c := range st.Cells {
		if c.Openable {
			t.Fatalf("cell %s openable before the season", c.Date)
		}
	}
	if _, err := f.svc.Open(alice, "2026-12-16", time.UTC); !errors.Is(err, ErrDayLocked) {
		t.Fatalf("early open: %v", err)
	}
}

func TestDisabledSeasonIsInactiveAndRefusesChanges(t *testing.T) {
	f := newFixture(t) // 20.12, mid-season
	f.unlockAll(t, bob)
	f.svc.Disabled = true

	st, err := f.svc.State(alice, time.UTC)
	if err != nil {
		t.Fatal(err)
	}
	if st.CalendarActive {
		t.Fatal("calendar active while disabled")
	}
	for _, c := range st.Cells {
		if c.Openable {
			t.Fatalf("cell %s openable while disabled", c.Date)
		}
	}
	if _, err := f.svc.Open(alice, "2026-12-16", time.UTC); !errors.Is(err, ErrSeasonDisabled) {
		t.Fatalf("open while disabled: %v", err)
	}
	items := []models.NY2026OrnamentInput{{ToyID: Toys[0].ID, X: 0.5, Y: 0.5, Scale: 1}}
	if _, err := f.svc.SaveOrnaments(bob, alice, items); !errors.Is(err, ErrSeasonDisabled) {
		t.Fatalf("decorate while disabled: %v", err)
	}
}

func TestOpenGatingAndCatchUp(t *testing.T) {
	f := newFixture(t) // 20.12
	st, _ := f.svc.State(alice, time.UTC)
	if !st.CalendarActive {
		t.Fatal("calendar inactive on 20.12")
	}
	openable := 0
	for _, c := range st.Cells {
		if c.Openable {
			openable++
		}
	}
	if openable != 5 { // 16, 17, 18, 19, 20
		t.Fatalf("openable = %d, want 5", openable)
	}

	if _, err := f.svc.Open(alice, "2026-12-21", time.UTC); !errors.Is(err, ErrDayLocked) {
		t.Fatalf("future day: %v", err)
	}
	for _, bad := range []string{"2026-12-15", "2027-01-01", "garbage", ""} {
		if _, err := f.svc.Open(alice, bad, time.UTC); !errors.Is(err, ErrUnknownDay) {
			t.Fatalf("%q: %v", bad, err)
		}
	}
	// Catch-up: a past day opens.
	u, err := f.svc.Open(alice, "2026-12-17", time.UTC)
	if err != nil {
		t.Fatal(err)
	}
	if !IsToy(u.ToyID) {
		t.Fatalf("granted %q", u.ToyID)
	}
	if _, err := f.svc.Open(alice, "2026-12-17", time.UTC); !errors.Is(err, ErrDayOpened) {
		t.Fatalf("reopen: %v", err)
	}

	// Missed days stay openable after the calendar ended.
	f.now = time.Date(2027, 1, 5, 12, 0, 0, 0, time.UTC)
	if _, err := f.svc.Open(alice, "2026-12-30", time.UTC); err != nil {
		t.Fatalf("after season: %v", err)
	}
}

func TestOpenUsesUserTimeZone(t *testing.T) {
	f := newFixture(t)
	// 23:30 UTC on 15.12 is already 16.12 in Moscow.
	f.now = time.Date(2026, 12, 15, 23, 30, 0, 0, time.UTC)
	moscow, err := time.LoadLocation("Europe/Moscow")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.svc.Open(alice, "2026-12-16", time.UTC); !errors.Is(err, ErrDayLocked) {
		t.Fatalf("UTC: %v", err)
	}
	if _, err := f.svc.Open(alice, "2026-12-16", moscow); err != nil {
		t.Fatalf("Moscow: %v", err)
	}
}

func TestEveryToyGrantedOnce(t *testing.T) {
	f := newFixture(t)
	f.unlockAll(t, alice)
	st, err := f.svc.State(alice, time.UTC)
	if err != nil {
		t.Fatal(err)
	}
	seen := map[string]bool{}
	for _, id := range st.Unlocked {
		if seen[id] {
			t.Fatalf("toy %s granted twice", id)
		}
		seen[id] = true
	}
	if len(seen) != len(Toys) {
		t.Fatalf("%d toys unlocked, want %d", len(seen), len(Toys))
	}
}

func TestConcurrentOpenOfSameDay(t *testing.T) {
	f := newFixture(t)
	var wg sync.WaitGroup
	errs := make([]error, 8)
	for i := range errs {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			_, errs[i] = f.svc.Open(alice, "2026-12-18", time.UTC)
		}(i)
	}
	wg.Wait()
	ok := 0
	for _, err := range errs {
		if err == nil {
			ok++
		}
	}
	if ok != 1 {
		t.Fatalf("%d opens succeeded, want 1 (%v)", ok, errs)
	}
	unlocks, _ := f.repo.Unlocks(alice)
	if len(unlocks) != 1 {
		t.Fatalf("%d unlocks stored", len(unlocks))
	}
}

func place(toy string) models.NY2026OrnamentInput {
	return models.NY2026OrnamentInput{ToyID: toy, X: 0.5, Y: 0.5, Rotation: 15}
}

func TestDecorateRules(t *testing.T) {
	f := newFixture(t)
	f.unlockAll(t, alice)
	st, _ := f.svc.State(alice, time.UTC)
	toy := st.Unlocked[0]

	if _, err := f.svc.SaveOrnaments(alice, alice, []models.NY2026OrnamentInput{place(toy)}); !errors.Is(err, ErrOwnTree) {
		t.Fatalf("own tree: %v", err)
	}
	for _, missing := range []string{ghost, "nGVyeW1pc3NpbmcxMjM0NQ=="} {
		if _, err := f.svc.SaveOrnaments(alice, missing, []models.NY2026OrnamentInput{place(toy)}); !errors.Is(err, ErrUserNotFound) {
			t.Fatalf("missing owner %s: %v", missing, err)
		}
		if _, err := f.svc.Tree(missing); !errors.Is(err, ErrUserNotFound) {
			t.Fatalf("tree of missing owner %s: %v", missing, err)
		}
	}
	four := []models.NY2026OrnamentInput{place(toy), place(toy), place(toy), place(toy)}
	if _, err := f.svc.SaveOrnaments(alice, bob, four); !errors.Is(err, ErrTooManyOrnaments) {
		t.Fatalf("4 toys: %v", err)
	}
	bad := []models.NY2026OrnamentInput{
		{ToyID: toy, X: -0.1, Y: 0.5},
		{ToyID: toy, X: 0.5, Y: 1.2},
		{ToyID: toy, X: 0.5, Y: 0.5, Rotation: 181},
		{ToyID: toy, X: 0.5, Y: 0.5, Scale: 0.4},
		{ToyID: toy, X: 0.5, Y: 0.5, Scale: 1.6},
		{ToyID: toy, X: 0.5, Y: 0.5, Scale: -1},
	}
	for _, b := range bad {
		if _, err := f.svc.SaveOrnaments(alice, bob, []models.NY2026OrnamentInput{b}); !errors.Is(err, ErrInvalidPlacement) {
			t.Fatalf("%+v: %v", b, err)
		}
	}
	// Bob has unlocked nothing.
	if _, err := f.svc.SaveOrnaments(bob, alice, []models.NY2026OrnamentInput{place(toy)}); !errors.Is(err, ErrToyLocked) {
		t.Fatalf("locked toy: %v", err)
	}
	if _, err := f.svc.SaveOrnaments(alice, bob, []models.NY2026OrnamentInput{place("99")}); !errors.Is(err, ErrToyLocked) {
		t.Fatalf("unknown toy: %v", err)
	}

	// The same toy may be placed several times.
	tree, err := f.svc.SaveOrnaments(alice, bob, []models.NY2026OrnamentInput{place(toy), place(toy), place(toy)})
	if err != nil {
		t.Fatal(err)
	}
	if len(tree) != 3 {
		t.Fatalf("tree has %d toys", len(tree))
	}

	// Scale: missing means 1, the bounds are inclusive and stored as sent.
	tree, err = f.svc.SaveOrnaments(alice, bob, []models.NY2026OrnamentInput{
		{ToyID: toy, X: 0.2, Y: 0.3},
		{ToyID: toy, X: 0.4, Y: 0.5, Scale: 0.5},
		{ToyID: toy, X: 0.6, Y: 0.7, Scale: 1.5},
	})
	if err != nil {
		t.Fatal(err)
	}
	for i, want := range []float64{1, 0.5, 1.5} {
		if tree[i].Scale != want {
			t.Fatalf("toy %d scale = %v, want %v", i, tree[i].Scale, want)
		}
	}
}

func TestDecoratorsReplaceOnlyTheirOwnToys(t *testing.T) {
	f := newFixture(t)
	for _, u := range []string{alice, carol, dave} {
		f.unlockAll(t, u)
	}
	for _, u := range []string{alice, carol, dave} {
		st, _ := f.svc.State(u, time.UTC)
		items := []models.NY2026OrnamentInput{place(st.Unlocked[0]), place(st.Unlocked[1]), place(st.Unlocked[2])}
		if _, err := f.svc.SaveOrnaments(u, bob, items); err != nil {
			t.Fatalf("%s: %v", u, err)
		}
	}
	tree, _ := f.svc.Tree(bob)
	if len(tree) != 9 {
		t.Fatalf("tree has %d toys, want 9", len(tree))
	}

	// Alice moves to one toy, then clears hers; the others stay.
	st, _ := f.svc.State(alice, time.UTC)
	if tree, _ = f.svc.SaveOrnaments(alice, bob, []models.NY2026OrnamentInput{place(st.Unlocked[4])}); len(tree) != 7 {
		t.Fatalf("after alice's edit: %d toys", len(tree))
	}
	if tree, _ = f.svc.SaveOrnaments(alice, bob, nil); len(tree) != 6 {
		t.Fatalf("after alice cleared: %d toys", len(tree))
	}
	for _, o := range tree {
		if o.PlacedBy == alice {
			t.Fatal("alice's toy survived clearing")
		}
	}
}

func TestEraseRemovesSeasonRows(t *testing.T) {
	f := newFixture(t)
	f.unlockAll(t, alice)
	f.unlockAll(t, bob)
	sa, _ := f.svc.State(alice, time.UTC)
	sb, _ := f.svc.State(bob, time.UTC)
	if _, err := f.svc.SaveOrnaments(alice, bob, []models.NY2026OrnamentInput{place(sa.Unlocked[0])}); err != nil {
		t.Fatal(err)
	}
	if _, err := f.svc.SaveOrnaments(bob, alice, []models.NY2026OrnamentInput{place(sb.Unlocked[0])}); err != nil {
		t.Fatal(err)
	}

	if err := repository.NewUserRepository(f.db).Erase(alice, time.Now()); err != nil {
		t.Fatal(err)
	}
	if u, _ := f.repo.Unlocks(alice); len(u) != 0 {
		t.Fatalf("%d unlocks left", len(u))
	}
	if tree, _ := f.repo.TreeOrnaments(bob); len(tree) != 0 {
		t.Fatalf("alice's toy left on bob's tree")
	}
	if tree, _ := f.repo.TreeOrnaments(alice); len(tree) != 0 {
		t.Fatalf("alice's tree kept %d toys", len(tree))
	}
	if u, _ := f.repo.Unlocks(bob); len(u) != len(Toys) {
		t.Fatalf("bob lost unlocks: %d", len(u))
	}
}
