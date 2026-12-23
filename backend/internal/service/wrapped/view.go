package wrapped

import "time"

const dateLayout = "2006-01-02"

// View is one user's Wrapped as the client gets it. Days and hours are in
// the viewer's zone.
type View struct {
	Year int `json:"year"`
	// Active: Wrapped can be opened now.
	Active bool `json:"active"`
	Seen   bool `json:"seen"`
	// Eligible: there is enough activity to open it unasked.
	Eligible bool `json:"eligible"`
	// ChatPending: message stats are still being counted after a start.
	ChatPending  bool       `json:"chat_pending"`
	ComputedAt   *time.Time `json:"computed_at"`
	Since        string     `json:"since"` // date, "" = no call history
	OutroMessage string     `json:"outro_message"`
	Voice        *VoiceView `json:"voice"`
	Chat         *ChatView  `json:"chat"`
}

// VoiceView is the voice part of a View.
type VoiceView struct {
	Seconds        int64 `json:"seconds"`
	CompanySeconds int64 `json:"company_seconds"`
	Joins          int   `json:"joins"`
	ActiveDays     int   `json:"active_days"`
	LongestStreak  int   `json:"longest_streak"`
	// Days lists the days with calls, in order.
	Days           []DaySeconds `json:"days"`
	Hours          [24]int64    `json:"hours"`    // seconds by local hour
	Weekdays       [7]int64     `json:"weekdays"` // seconds, Monday first
	NightSeconds   int64        `json:"night_seconds"`
	LongestSeconds int64        `json:"longest_seconds"`
	LongestDate    string       `json:"longest_date"`
	// RoomName is empty when the viewer can't see the room (any more).
	RoomName    string `json:"room_name"`
	RoomSeconds int64  `json:"room_seconds"`
}

// DaySeconds is the call time of one day.
type DaySeconds struct {
	Date    string `json:"date"`
	Seconds int64  `json:"seconds"`
}

// ChatView is the text channel part of a View.
type ChatView struct {
	Messages          int          `json:"messages"`
	GIFs              int          `json:"gifs"`
	Files             int          `json:"files"`
	BusiestDate       string       `json:"busiest_date"`
	BusiestCount      int64        `json:"busiest_count"`
	ReactionsGiven    int          `json:"reactions_given"`
	ReactionsReceived int          `json:"reactions_received"`
	Emojis            []EmojiCount `json:"emojis"`
}

// maxViewEmojis leaves the client spares for custom emojis that were deleted.
const maxViewEmojis = 20

// nightEnd: hours before it count as night.
const nightEnd = 6

func voiceView(v *Voice, year int, loc *time.Location) *VoiceView {
	out := &VoiceView{
		Seconds: v.Seconds, CompanySeconds: v.CompanySeconds, Joins: v.Joins,
		Days: []DaySeconds{}, RoomName: v.RoomName, RoomSeconds: v.RoomSeconds,
	}
	for _, call := range v.Calls {
		if d := call[1] - call[0]; d > out.LongestSeconds {
			out.LongestSeconds = d
			out.LongestDate = time.Unix(call[0], 0).In(loc).Format(dateLayout)
		}
		// Walk real time from one local clock hour to the next, so a DST
		// change neither loses nor doubles an hour.
		for at := call[0]; at < call[1]; {
			t := time.Unix(at, 0).In(loc)
			next := min(at+int64(3600-t.Minute()*60-t.Second()), call[1])
			secs := next - at
			at = next
			if t.Year() != year {
				continue // the edge of the year in the viewer's zone
			}
			out.Hours[t.Hour()] += secs
			out.Weekdays[(int(t.Weekday())+6)%7] += secs
			if t.Hour() < nightEnd {
				out.NightSeconds += secs
			}
			date := t.Format(dateLayout)
			if n := len(out.Days); n > 0 && out.Days[n-1].Date == date {
				out.Days[n-1].Seconds += secs
			} else {
				out.Days = append(out.Days, DaySeconds{Date: date, Seconds: secs})
			}
		}
	}

	out.ActiveDays, out.LongestStreak = activeDays(v.Calls, year, loc)
	return out
}

// activeDays counts the days a call started on and the longest run of them.
// A call that goes on past midnight doesn't count for the next day.
func activeDays(calls []span, year int, loc *time.Location) (days, longest int) {
	streak := 0
	var last time.Time
	for _, call := range calls {
		t := time.Unix(call[0], 0).In(loc)
		if t.Year() != year || call[1]-call[0] < int64(minCall/time.Second) {
			continue
		}
		day := time.Date(t.Year(), t.Month(), t.Day(), 0, 0, 0, 0, time.UTC) // UTC days are 24 h
		switch {
		case days > 0 && day.Equal(last):
			continue
		case days > 0 && day.Sub(last) == 24*time.Hour:
			streak++
		default:
			streak = 1
		}
		last = day
		days++
		longest = max(longest, streak)
	}
	return days, longest
}

func chatView(c *Chat, files int, loc *time.Location) *ChatView {
	out := &ChatView{Files: files, Emojis: []EmojiCount{}}
	if c == nil {
		return out
	}
	out.Messages, out.GIFs = c.Messages, c.GIFs
	out.ReactionsGiven, out.ReactionsReceived = c.ReactionsGiven, c.ReactionsReceived
	out.Emojis = append(out.Emojis, c.Emojis[:min(len(c.Emojis), maxViewEmojis)]...)
	var date string
	var count int64
	for _, slot := range c.Slots { // sorted, so a day's slots are adjacent
		if d := time.Unix(slot[0]*slotSeconds, 0).In(loc).Format(dateLayout); d != date {
			date, count = d, 0
		}
		count += slot[1]
		if count > out.BusiestCount {
			out.BusiestDate, out.BusiestCount = date, count
		}
	}
	return out
}
