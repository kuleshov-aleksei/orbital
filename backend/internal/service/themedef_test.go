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

// The bundled background list is duplicated in
// frontend/src/services/theme/backgrounds.ts.
func TestThemeBuiltinBackgroundsMatchFrontend(t *testing.T) {
	src, err := os.ReadFile("../../../frontend/src/services/theme/backgrounds.ts")
	if err != nil {
		t.Skipf("frontend sources not available: %v", err)
	}
	var front []string
	for _, m := range regexp.MustCompile(`(?m)^\s*"([a-z0-9-]+)": \{`).FindAllStringSubmatch(string(src), -1) {
		front = append(front, m[1])
	}
	back := slices.Clone(ThemeBuiltinBackgrounds)
	slices.Sort(front)
	slices.Sort(back)
	if len(front) == 0 || !slices.Equal(front, back) {
		t.Fatalf("built-in background lists differ:\nfrontend %v\nbackend  %v", front, back)
	}
}

func TestThemeBuiltinBackground(t *testing.T) {
	const uploaded = "3f2b8c1e-9a4d-4e6f-b1c2-7d8e9f0a1b2c"
	def, _, err := ParseThemeDefinition([]byte(`{"schema":1,"name":"x","tokens":{},
		"background":{"asset":"builtin:android-archive","dim":0.1},
		"css":".orb-chat{background:url(/api/themes/assets/` + uploaded + `)}"}`))
	if err != nil {
		t.Fatal(err)
	}
	if def.Background == nil || def.Background.Asset != "builtin:android-archive" || def.Background.Fit != "cover" {
		t.Fatalf("background: %+v", def.Background)
	}
	// A bundled image is never looked up in (or kept alive in) theme_assets.
	if ids := def.AssetIDs(); !slices.Equal(ids, []string{uploaded}) {
		t.Fatalf("AssetIDs = %v, want only the CSS asset", ids)
	}
}

func TestThemePortraitBackground(t *testing.T) {
	const landscape = "3f2b8c1e-9a4d-4e6f-b1c2-7d8e9f0a1b2c"
	const portrait = "8a1d2e3f-4b5c-4d6e-9f70-81a2b3c4d5e6"
	def, _, err := ParseThemeDefinition([]byte(`{"schema":1,"name":"x","tokens":{},
		"background":{"asset":"` + landscape + `","portrait_asset":"` + portrait + `"}}`))
	if err != nil {
		t.Fatal(err)
	}
	if def.Background.PortraitAsset != portrait {
		t.Fatalf("portrait_asset dropped: %+v", def.Background)
	}
	// The portrait image is checked and kept alive like the main one.
	if ids := def.AssetIDs(); !slices.Equal(ids, []string{landscape, portrait}) {
		t.Fatalf("AssetIDs = %v", ids)
	}
	// Optional: a theme without it stays valid and omits the field.
	def, _, err = ParseThemeDefinition([]byte(`{"schema":1,"name":"x","tokens":{},"background":{"asset":"` + landscape + `"}}`))
	if err != nil || def.Background.PortraitAsset != "" {
		t.Fatalf("no portrait: %+v %v", def.Background, err)
	}
	for _, bad := range []string{"builtin:android-archive", "../etc", "https://evil.test/a.png"} {
		_, _, err := ParseThemeDefinition([]byte(`{"schema":1,"name":"x","tokens":{},
			"background":{"asset":"` + landscape + `","portrait_asset":"` + bad + `"}}`))
		if err == nil || !strings.Contains(err.Error(), "portrait_asset") {
			t.Errorf("portrait_asset %q: err = %v", bad, err)
		}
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
		`{"schema":1,"name":"x","tokens":{},"background":{"asset":"builtin:nope"}}`,
		`{"schema":1,"name":"x","tokens":{},"background":{"asset":"builtin:"}}`,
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
