package main

import (
	"fmt"
	"math"
	"regexp"
	"strings"
	"time"

	orbitalbot "github.com/kuleshov-aleksei/orbital/official-bots/orbitalbot-go/v3"
)

const (
	hltbBaseURL = "https://howlongtobeat.com"
	// accentColor is HowLongToBeat's blue.
	accentColor = 0x287fc2
	// maxOtherMatches is how many other results the card links.
	maxOtherMatches = 3
	// maxContent is the server's limit for content and text components.
	maxContent = 2000
)

func gameURL(id int) string { return fmt.Sprintf("%s/game/%d", hltbBaseURL, id) }

// markupEscaper escapes the inline markers of Orbital's message markup, so a
// game name is shown as it is. Block markers (#, >, -, "1.") only count at
// the start of a line: see escapeLineStart.
var markupEscaper = func() *strings.Replacer {
	var pairs []string
	for _, r := range "\\*_~|`[]<" {
		pairs = append(pairs, string(r), "\\"+string(r))
	}
	return strings.NewReplacer(pairs...)
}()

func escapeMarkup(s string) string { return markupEscaper.Replace(s) }

var listNumber = regexp.MustCompile(`^(\d+)\.`)

// escapeLineStart escapes a block marker at the start of a line.
func escapeLineStart(s string) string {
	if s != "" && strings.ContainsRune("#>-", rune(s[0])) {
		return "\\" + s
	}
	return listNumber.ReplaceAllString(s, `$1\.`)
}

// formatHours writes a time the way HowLongToBeat does: minutes under an
// hour, otherwise hours rounded to the nearest half ("58½"). Unknown is "—".
// long picks "Hours"/"Mins" over "h"/"min".
func formatHours(d time.Duration, long bool) string {
	if d <= 0 {
		return "—"
	}
	if d < time.Hour {
		m := max(1, int(math.Round(d.Minutes())))
		if long {
			return fmt.Sprintf("%d %s", m, plural(m == 1, "Min", "Mins"))
		}
		return fmt.Sprintf("%d min", m)
	}
	halves := int(math.Round(d.Hours() * 2))
	n := fmt.Sprint(halves / 2)
	if halves%2 == 1 {
		n += "½"
	}
	if !long {
		return n + " h"
	}
	return n + " " + plural(halves == 2, "Hour", "Hours")
}

func plural(one bool, singular, many string) string {
	if one {
		return singular
	}
	return many
}

func title(g Game) string {
	if g.Year > 0 {
		return fmt.Sprintf("%s (%d)", escapeMarkup(g.Name), g.Year)
	}
	return escapeMarkup(g.Name)
}

// resultMessage builds the public answer: the best match as a card, and links
// to a few other matches. content is the plain-text fallback for pushes and
// older apps; its link is in <…> so the message gets no link preview (the
// card already shows everything).
func resultMessage(games []Game) orbitalbot.Followup {
	best := games[0]
	content := escapeLineStart(fmt.Sprintf("%s — Main Story %s · Main + Extra %s · Completionist %s — <%s>",
		title(best), formatHours(best.Main, false), formatHours(best.MainExtra, false),
		formatHours(best.Completionist, false), gameURL(best.ID)))

	heading := "### [" + escapeMarkup(best.Name) + "](" + gameURL(best.ID) + ")"
	if best.Year > 0 {
		heading += fmt.Sprintf(" (%d)", best.Year)
	}
	card := strings.Join([]string{
		heading,
		"**Main Story** " + formatHours(best.Main, true),
		"**Main + Extra** " + formatHours(best.MainExtra, true),
		"**Completionist** " + formatHours(best.Completionist, true),
	}, "\n")

	color := accentColor
	children := []orbitalbot.Component{
		{Type: "text", Content: truncate(card, maxContent)},
		{Type: "row", Children: []orbitalbot.Component{
			{Type: "button", Style: "link", Label: "Open on HowLongToBeat", URL: gameURL(best.ID)},
		}},
	}
	var others []string
	for _, g := range games[1:] {
		if len(others) == maxOtherMatches {
			break
		}
		link := "[" + escapeMarkup(g.Name) + "](" + gameURL(g.ID) + ")"
		if g.Year > 0 {
			link += fmt.Sprintf(" (%d)", g.Year)
		}
		others = append(others, link)
	}
	if len(others) > 0 {
		children = append(children,
			orbitalbot.Component{Type: "separator", Divider: true},
			orbitalbot.Component{Type: "text", Content: truncate("Other matches: "+strings.Join(others, " · "), maxContent)},
		)
	}
	return orbitalbot.Followup{
		Content:    truncate(content, maxContent),
		Components: []orbitalbot.Component{{Type: "container", AccentColor: &color, Children: children}},
	}
}

// ephemeral is a follow-up only the user who asked sees.
func ephemeral(text string) orbitalbot.Followup {
	yes := true
	return orbitalbot.Followup{Content: truncate(text, maxContent), Ephemeral: &yes}
}

func noResultsMessage(query string) orbitalbot.Followup {
	return ephemeral(fmt.Sprintf("No games found on HowLongToBeat for “%s”. Check the spelling, or try a shorter name.", escapeMarkup(query)))
}

func unavailableMessage() orbitalbot.Followup {
	return ephemeral("HowLongToBeat didn't answer. Try again in a minute.")
}

// truncate cuts s to at most n characters (not bytes).
func truncate(s string, n int) string {
	r := []rune(s)
	if len(r) <= n {
		return s
	}
	return string(r[:n-1]) + "…"
}
