package service

import (
	"os"
	"regexp"
	"slices"
	"strings"
	"testing"
)

// The token list is duplicated in frontend/src/services/theme/tokens.ts.
func TestThemeTokensMatchFrontend(t *testing.T) {
	src, err := os.ReadFile("../../../frontend/src/services/theme/tokens.ts")
	if err != nil {
		t.Skipf("frontend sources not available: %v", err)
	}
	var front []string
	for _, m := range regexp.MustCompile(`\{\s*name: "([a-z-]+)",\s*group:`).FindAllStringSubmatch(string(src), -1) {
		front = append(front, m[1])
	}
	back := slices.Clone(ThemeTokenNames)
	slices.Sort(front)
	slices.Sort(back)
	if !slices.Equal(front, back) {
		t.Fatalf("token lists differ:\nfrontend %v\nbackend  %v", front, back)
	}
}

func TestThemeColorsAndGradients(t *testing.T) {
	for _, c := range []string{"#fff", "#11223344", "rgb(1 2 3)", "rgba(1, 2, 3, 0.5)", "hsl(120deg 50% 50%)", "oklch(0.7 0.1 200)", "transparent"} {
		if !IsThemeColor(c) {
			t.Errorf("color %q rejected", c)
		}
	}
	for _, c := range []string{"red", "url(x)", "rgb(var(--x))", "#ggg", "rgb(1 2 3); color: red", "rgb(1,2,3) url(x)"} {
		if IsThemeColor(c) {
			t.Errorf("color %q accepted", c)
		}
	}
	for _, g := range []string{"linear-gradient(135deg, #1e3a8a 0%, #9d174d 100%)", "radial-gradient(circle at top left, rgba(0,0,0,0.5), transparent 70%)"} {
		if !IsThemeGradient(g) {
			t.Errorf("gradient %q rejected", g)
		}
	}
	for _, g := range []string{"linear-gradient(90deg, #000, url(https://x.test/a.png))", "linear-gradient(90deg, #000, var(--orb-accent))", "url(a.png)", "linear-gradient(90deg, #000 0%, #fff 100%"} {
		if IsThemeGradient(g) {
			t.Errorf("gradient %q accepted", g)
		}
	}
}

func TestParseThemeDefinition(t *testing.T) {
	def, scan, err := ParseThemeDefinition([]byte(`{"schema":1,"name":" Mine ","base":"light","tokens":{"accent":"#ff0000","bogus":"#000"},
		"radius":"default","fonts":{"sans":"classic"},"css":".orb-app{background:url(https://cdn.example.org/a.png)}","extra":1}`))
	if err != nil {
		t.Fatal(err)
	}
	if def.Name != "Mine" || def.Base != "light" || len(def.Tokens) != 1 || def.Radius != "" || def.Fonts.Sans != "classic" {
		t.Fatalf("unexpected definition: %+v", def)
	}
	if len(scan.External) != 1 {
		t.Fatalf("external URLs: %v", scan.External)
	}
	for _, raw := range []string{
		`{"schema":2,"name":"x","tokens":{}}`,
		`{"schema":1,"tokens":{}}`,
		`{"schema":1,"name":"x","tokens":{"accent":"url(x)"}}`,
		`{"schema":1,"name":"x","tokens":{},"background":{"asset":"../x"}}`,
		`{"schema":1,"name":"x","tokens":{},"fonts":{"sans":"Comic Sans"}}`,
		`{"schema":1,"name":"x","tokens":{},"css":"@import 'x';"}`,
		`{"schema":1,"name":"x\u0007","tokens":{}}`,
		`{"schema":1,"name":"` + strings.Repeat("x", 49) + `","tokens":{}}`,
	} {
		if _, _, err := ParseThemeDefinition([]byte(raw)); err == nil {
			t.Errorf("accepted %s", raw)
		}
	}
}
