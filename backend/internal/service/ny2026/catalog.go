// Package ny2026 is the Christmas 2026 seasonal update: every user has a
// tree, other users decorate it with toys, and toys are unlocked one a day
// from an advent calendar that ends on 31 December. The whole package (with
// its tables, handler and frontend components) is removed at sunset.
package ny2026

import (
	"fmt"
	"time"
)

// Toy is one decoration. Its image is frontend/public/assets/ny2026/<ID>.png.
type Toy struct {
	ID string `json:"id"`
}

// Toys is the catalog. The calendar has one cell per toy and ends on
// CalendarEnd, so appending a toy (and its image) makes the calendar start a
// day earlier; nothing else needs to change.
var Toys = []Toy{
	{ID: "01"}, {ID: "02"}, {ID: "03"}, {ID: "04"}, {ID: "05"},
	{ID: "06"}, {ID: "07"}, {ID: "08"}, {ID: "09"}, {ID: "10"},
	{ID: "11"}, {ID: "12"}, {ID: "13"}, {ID: "14"}, {ID: "15"},
	{ID: "16"},
}

// CalendarEnd is the last advent calendar day.
var CalendarEnd = Date{Year: 2026, Month: time.December, Day: 31}

// MaxOrnamentsPerDecorator is how many toys one user may place on one tree.
const MaxOrnamentsPerDecorator = 3

// MinScale / MaxScale bound a toy's size multiplier.
const (
	MinScale = 0.5
	MaxScale = 1.5
)

// Date is a calendar date with no time or zone.
type Date struct {
	Year  int
	Month time.Month
	Day   int
}

// DateOf returns the date of t in t's location.
func DateOf(t time.Time) Date {
	y, m, d := t.Date()
	return Date{Year: y, Month: m, Day: d}
}

// AddDays returns the date n days later (or earlier for negative n).
func (d Date) AddDays(n int) Date {
	return DateOf(time.Date(d.Year, d.Month, d.Day, 12, 0, 0, 0, time.UTC).AddDate(0, 0, n))
}

// Before reports whether d is earlier than o.
func (d Date) Before(o Date) bool { return d.Key() < o.Key() }

// Key is the YYYYMMDD integer stored in ny2026_unlocks.day.
func (d Date) Key() int { return d.Year*10000 + int(d.Month)*100 + d.Day }

// String is the ISO form (2026-12-17) used in the API.
func (d Date) String() string { return fmt.Sprintf("%04d-%02d-%02d", d.Year, int(d.Month), d.Day) }

// DateFromKey is the inverse of Key.
func DateFromKey(k int) Date {
	return Date{Year: k / 10000, Month: time.Month(k / 100 % 100), Day: k % 100}
}

// ParseDate reads an ISO date (2026-12-17).
func ParseDate(s string) (Date, bool) {
	t, err := time.Parse("2006-01-02", s)
	if err != nil {
		return Date{}, false
	}
	return DateOf(t), true
}

// CalendarStart is the first calendar day: one cell per toy, ending on
// CalendarEnd.
func CalendarStart() Date {
	return CalendarEnd.AddDays(-(len(Toys) - 1))
}

// CalendarDays lists every calendar date in order.
func CalendarDays() []Date {
	days := make([]Date, 0, len(Toys))
	for d := CalendarStart(); !CalendarEnd.Before(d); d = d.AddDays(1) {
		days = append(days, d)
	}
	return days
}

// InCalendar reports whether d is one of the calendar days.
func InCalendar(d Date) bool {
	return !d.Before(CalendarStart()) && !CalendarEnd.Before(d)
}

// IsToy reports whether id is in the catalog.
func IsToy(id string) bool {
	for _, t := range Toys {
		if t.ID == id {
			return true
		}
	}
	return false
}
