package main

import (
	"encoding/json"
	"strings"
	"testing"
	"time"
)

func TestFormatHours(t *testing.T) {
	for _, tc := range []struct {
		d          time.Duration
		long, want string
	}{
		{0, "—", "—"},
		{-time.Second, "—", "—"},
		{20 * time.Second, "1 Min", "1 min"},
		{45 * time.Minute, "45 Mins", "45 min"},
		{time.Hour, "1 Hour", "1 h"},
		{time.Hour + 10*time.Minute, "1 Hour", "1 h"},
		{time.Hour + 20*time.Minute, "1½ Hours", "1½ h"},
		{184978 * time.Second, "51½ Hours", "51½ h"}, // 51.38 h
		{100*time.Hour + 50*time.Minute, "101 Hours", "101 h"},
	} {
		if got := formatHours(tc.d, true); got != tc.long {
			t.Errorf("formatHours(%s, long) = %q, want %q", tc.d, got, tc.long)
		}
		if got := formatHours(tc.d, false); got != tc.want {
			t.Errorf("formatHours(%s) = %q, want %q", tc.d, got, tc.want)
		}
	}
}

func TestEscapeMarkup(t *testing.T) {
	if got := escapeMarkup("*NSYNC: [Get_to] `Heart` <@x> ~~ || Half-Life 2."); got != "\\*NSYNC: \\[Get\\_to\\] \\`Heart\\` \\<@x> \\~\\~ \\|\\| Half-Life 2." {
		t.Errorf("escapeMarkup = %s", got)
	}
}

var eldenRing = Game{ID: 68151, Name: "Elden Ring", Year: 2022, Main: 58*time.Hour + 20*time.Minute, MainExtra: 100 * time.Hour, Completionist: 133 * time.Hour}

func TestEscapeLineStart(t *testing.T) {
	for in, want := range map[string]string{
		"-Real Myst-": `\-Real Myst-`, "#Funtime": `\#Funtime`, "> Observer": `\> Observer`,
		"1. Bit": `1\. Bit`, "1914": "1914", "Doom": "Doom",
	} {
		if got := escapeLineStart(in); got != want {
			t.Errorf("escapeLineStart(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestResultMessage(t *testing.T) {
	games := []Game{
		eldenRing,
		{ID: 139385, Name: "Elden Ring: Shadow of the Erdtree", Year: 2024, Main: 25 * time.Hour},
		{ID: 1, Name: "A"}, {ID: 2, Name: "B"}, {ID: 3, Name: "C"},
	}
	m := resultMessage(games)
	if m.Ephemeral != nil {
		t.Error("result is not public")
	}
	wantContent := "Elden Ring (2022) — Main Story 58½ h · Main + Extra 100 h · Completionist 133 h — <https://howlongtobeat.com/game/68151>"
	if m.Content != wantContent {
		t.Errorf("content = %q", m.Content)
	}
	if len(m.Components) != 1 || m.Components[0].Type != "container" {
		t.Fatalf("components = %+v", m.Components)
	}
	c := m.Components[0]
	card := c.Children[0].Content
	for _, want := range []string{"### [Elden Ring](https://howlongtobeat.com/game/68151) (2022)", "**Main Story** 58½ Hours", "**Main + Extra** 100 Hours", "**Completionist** 133 Hours"} {
		if !strings.Contains(card, want) {
			t.Errorf("card lacks %q:\n%s", want, card)
		}
	}
	btn := c.Children[1].Children[0]
	if btn.Style != "link" || btn.URL != "https://howlongtobeat.com/game/68151" || btn.CustomID != "" {
		t.Errorf("button = %+v", btn)
	}
	others := c.Children[3].Content
	if !strings.Contains(others, `[Elden Ring: Shadow of the Erdtree](https://howlongtobeat.com/game/139385) (2024)`) ||
		strings.Count(others, "](") != maxOtherMatches {
		t.Errorf("other matches = %q", others)
	}

	// Within the server's component limits: 40 components, depth 3.
	b, _ := json.Marshal(m.Components)
	if n := strings.Count(string(b), `"type"`); n > 40 {
		t.Errorf("%d components", n)
	}
}

func TestResultMessageSingleUnknownTimes(t *testing.T) {
	m := resultMessage([]Game{{ID: 5, Name: "Obscure"}})
	if m.Content != "Obscure — Main Story — · Main + Extra — · Completionist — — <https://howlongtobeat.com/game/5>" {
		t.Errorf("content = %q", m.Content)
	}
	if n := len(m.Components[0].Children); n != 2 {
		t.Errorf("%d children, want card and button only", n)
	}
}

func TestNoResultsIsEphemeral(t *testing.T) {
	m := noResultsMessage("zzz*")
	if m.Ephemeral == nil || !*m.Ephemeral || !strings.Contains(m.Content, `zzz\*`) {
		t.Errorf("no results = %+v", m)
	}
	if u := unavailableMessage(); u.Ephemeral == nil || !*u.Ephemeral {
		t.Error("unavailable is public")
	}
}

func TestTruncate(t *testing.T) {
	if got := truncate(strings.Repeat("é", 2005), 2000); len([]rune(got)) != 2000 || !strings.HasSuffix(got, "…") {
		t.Errorf("truncate: %d runes", len([]rune(got)))
	}
	if truncate("short", 10) != "short" {
		t.Error("truncate changed a short string")
	}
}
