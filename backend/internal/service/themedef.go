package service

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/kuleshov-aleksei/orbital/internal/service/themecss"
)

// Theme definitions (docs/specs/THEMES.md "Format"). Mirrors
// frontend/src/services/theme/{types,parse,tokens}.ts; themedef_test.go
// checks the token list against tokens.ts.

const (
	ThemeSchema             = 1
	MaxThemeNameChars       = 48
	MaxThemeDescChars       = 200
	MaxThemeAuthorChars     = 48
	MaxThemeCSSBytes        = 64 * 1024
	MaxThemeDefinitionBytes = 128 * 1024
	maxThemeGradientChars   = 600
)

// ThemeTokenNames are the color tokens a theme may set.
var ThemeTokenNames = []string{
	"bg-app", "bg-primary", "bg-secondary", "bg-tertiary", "bg-hover", "bg-strong", "bg-elevated",
	"bg-input", "bg-selected", "border-subtle", "border", "border-strong", "backdrop",
	"text-primary", "text-secondary", "text-muted", "text-faint", "text-link", "text-on-accent",
	"text-on-fill", "accent", "accent-hover", "accent-tint", "focus", "selection", "mention-bg",
	"mention-border", "danger", "danger-fill", "danger-fill-hover", "danger-tint", "success",
	"success-fill", "success-fill-hover", "success-tint", "warning", "warning-fill",
	"warning-fill-hover", "warning-tint", "info", "info-fill", "info-fill-hover", "info-tint",
	"online", "idle", "dnd", "offline", "speaking", "soundboard", "scrollbar-thumb", "scrollbar-track",
}

// ThemeBuiltinBackgrounds are the images bundled with the app that
// background.asset may name as "builtin:<name>" instead of an uploaded asset.
// The list is duplicated in frontend/src/services/theme/backgrounds.ts.
var ThemeBuiltinBackgrounds = []string{"android-archive"}

const themeBuiltinBgPrefix = "builtin:"

// isBuiltinBackground reports whether asset names a bundled image.
func isBuiltinBackground(asset string) bool {
	name, ok := strings.CutPrefix(asset, themeBuiltinBgPrefix)
	return ok && themeBuiltinBgSet[name]
}

var (
	themeGradientSlots = []string{"app", "sidebar", "header", "accent"}
	themeFontIDs       = []string{"system", "classic", "verdana", "serif", "mono", "pixel", "rounded"}
	themeRadii         = []string{"default", "square", "round"}
	themeFits          = []string{"cover", "contain", "tile"}
	themePositions     = []string{"center", "top", "bottom", "left", "right"}
	themeTokenSet      = toSet(ThemeTokenNames)
	themeBuiltinBgSet  = toSet(ThemeBuiltinBackgrounds)

	themeAssetIDRe  = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)
	themeHexRe      = regexp.MustCompile(`(?i)^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$`)
	themeColorFnRe  = regexp.MustCompile(`(?i)^(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(\s*[-+0-9.%\s,/a-z]*\)$`)
	themeGradientRe = regexp.MustCompile(`(?i)^(?:repeating-)?(?:linear|radial|conic)-gradient\(`)
	themeGradCharRe = regexp.MustCompile(`(?i)^[-a-z0-9#.,%()\s/+]+$`)
	themeWordRe     = regexp.MustCompile(`[a-z][a-z0-9-]*`)
)

var themeColorFnWords = toSet([]string{"none", "deg", "rad", "grad", "turn", "from"})

var themeGradientWords = toSet([]string{
	"linear-gradient", "radial-gradient", "conic-gradient",
	"repeating-linear-gradient", "repeating-radial-gradient", "repeating-conic-gradient",
	"to", "top", "bottom", "left", "right", "center", "at", "from", "in",
	"circle", "ellipse", "closest-side", "closest-corner", "farthest-side", "farthest-corner",
	"deg", "rad", "grad", "turn", "px", "em", "rem", "vw", "vh",
	"srgb", "srgb-linear", "oklab", "oklch", "hsl", "hwb", "lab", "lch", "longer", "shorter", "hue",
	"rgb", "rgba", "hsla", "transparent", "none",
})

func toSet(xs []string) map[string]bool {
	m := make(map[string]bool, len(xs))
	for _, x := range xs {
		m[x] = true
	}
	return m
}

// ThemeBackground is the background image of a theme.
type ThemeBackground struct {
	Asset string `json:"asset"`
	// PortraitAsset is an optional uploaded image used instead of Asset when
	// the window is taller than wide (phones). Built-in images carry their
	// own portrait variant, so it is only an uploaded asset id.
	PortraitAsset  string  `json:"portrait_asset,omitempty"`
	Fit            string  `json:"fit"`
	Position       string  `json:"position"`
	Blur           float64 `json:"blur"`
	Dim            float64 `json:"dim"`
	SurfaceOpacity float64 `json:"surface_opacity"`
}

// ThemeFonts are font choices (FontId values).
type ThemeFonts struct {
	Sans    string `json:"sans,omitempty"`
	Mono    string `json:"mono,omitempty"`
	Heading string `json:"heading,omitempty"`
}

// ThemeDefinition is a validated theme.
type ThemeDefinition struct {
	Schema      int               `json:"schema"`
	Name        string            `json:"name"`
	Description string            `json:"description,omitempty"`
	Author      string            `json:"author,omitempty"`
	Base        string            `json:"base"`
	Tokens      map[string]string `json:"tokens"`
	Gradients   map[string]string `json:"gradients,omitempty"`
	Background  *ThemeBackground  `json:"background,omitempty"`
	Radius      string            `json:"radius,omitempty"`
	Fonts       *ThemeFonts       `json:"fonts,omitempty"`
	CSS         string            `json:"css,omitempty"`
}

// ErrInvalidTheme wraps every validation failure (400).
var ErrInvalidTheme = errors.New("invalid theme")

func themeErr(format string, a ...any) error {
	return fmt.Errorf("%w: %s", ErrInvalidTheme, fmt.Sprintf(format, a...))
}

// themeWords returns the identifiers in s (units after numbers and hex
// digits are not words; mirrors wordsOf in parse.ts).
func themeWords(s string) []string {
	s = strings.ToLower(s)
	var out []string
	for _, loc := range themeWordRe.FindAllStringIndex(s, -1) {
		if loc[0] > 0 {
			prev := s[loc[0]-1]
			if (prev >= '0' && prev <= '9') || (prev >= 'a' && prev <= 'z') || strings.IndexByte(".#_-", prev) >= 0 {
				continue
			}
		}
		out = append(out, s[loc[0]:loc[1]])
	}
	return out
}

// IsThemeColor accepts hex colors, color functions with plain numeric
// arguments, and transparent.
func IsThemeColor(v string) bool {
	v = strings.TrimSpace(v)
	if len(v) > 120 {
		return false
	}
	if strings.EqualFold(v, "transparent") || themeHexRe.MatchString(v) {
		return true
	}
	if !themeColorFnRe.MatchString(v) {
		return false
	}
	inner := v[strings.IndexByte(v, '(')+1 : len(v)-1]
	for _, w := range themeWords(inner) {
		if !themeColorFnWords[w] {
			return false
		}
	}
	return true
}

// IsThemeGradient accepts gradients built only from colors, stops, angles
// and positions.
func IsThemeGradient(v string) bool {
	v = strings.TrimSpace(v)
	if v == "" || len(v) > maxThemeGradientChars || !themeGradientRe.MatchString(v) || !themeGradCharRe.MatchString(v) {
		return false
	}
	depth := 0
	for _, c := range v {
		switch c {
		case '(':
			depth++
		case ')':
			depth--
			if depth < 0 {
				return false
			}
		}
	}
	if depth != 0 {
		return false
	}
	for _, w := range themeWords(v) {
		if !themeGradientWords[w] {
			return false
		}
	}
	return true
}

func themeText(v, field string, max int, required bool) (string, error) {
	v = strings.TrimSpace(v)
	if v == "" {
		if required {
			return "", themeErr("%s is required", field)
		}
		return "", nil
	}
	if !utf8.ValidString(v) || utf8.RuneCountInString(v) > max {
		return "", themeErr("%s is longer than %d characters", field, max)
	}
	for _, r := range v {
		if unicode.IsControl(r) {
			return "", themeErr("%s contains control characters", field)
		}
	}
	return v, nil
}

func oneOfTheme(v string, allowed []string, field string) (string, error) {
	if v == "" {
		return "", nil
	}
	for _, a := range allowed {
		if v == a {
			return v, nil
		}
	}
	return "", themeErr("%s must be one of %s", field, strings.Join(allowed, ", "))
}

func themeNumber(v float64, min, max float64, field string) (float64, error) {
	if math.IsNaN(v) || v < min || v > max {
		return 0, themeErr("%s must be a number from %g to %g", field, min, max)
	}
	return v, nil
}

// ParseThemeDefinition validates raw JSON from a client. Unknown fields and
// tokens are dropped. The CSS is checked with themecss.Scan; https URLs are
// allowed here (the caller re-hosts them), anything else is an error.
func ParseThemeDefinition(raw []byte) (*ThemeDefinition, themecss.Result, error) {
	var scan themecss.Result
	if len(raw) > MaxThemeDefinitionBytes {
		return nil, scan, themeErr("the theme is larger than %d KB", MaxThemeDefinitionBytes/1024)
	}
	var in ThemeDefinition
	if err := json.Unmarshal(raw, &in); err != nil {
		return nil, scan, themeErr("not a theme: %v", err)
	}
	if in.Schema != ThemeSchema {
		return nil, scan, themeErr("unsupported theme schema %d", in.Schema)
	}
	out := &ThemeDefinition{Schema: ThemeSchema, Tokens: map[string]string{}}
	var err error
	if out.Name, err = themeText(in.Name, "name", MaxThemeNameChars, true); err != nil {
		return nil, scan, err
	}
	if out.Description, err = themeText(in.Description, "description", MaxThemeDescChars, false); err != nil {
		return nil, scan, err
	}
	if out.Author, err = themeText(in.Author, "author", MaxThemeAuthorChars, false); err != nil {
		return nil, scan, err
	}
	if out.Base, err = oneOfTheme(in.Base, []string{"dark", "light"}, "base"); err != nil {
		return nil, scan, err
	}
	if out.Base == "" {
		out.Base = "dark"
	}
	for k, v := range in.Tokens {
		if !themeTokenSet[k] {
			continue
		}
		if !IsThemeColor(v) {
			return nil, scan, themeErr("tokens.%s is not a color", k)
		}
		out.Tokens[k] = strings.TrimSpace(v)
	}
	for k, v := range in.Gradients {
		if v == "" || !toSet(themeGradientSlots)[k] {
			continue
		}
		if !IsThemeGradient(v) {
			return nil, scan, themeErr("gradients.%s is not a valid gradient", k)
		}
		if out.Gradients == nil {
			out.Gradients = map[string]string{}
		}
		out.Gradients[k] = strings.TrimSpace(v)
	}
	if b := in.Background; b != nil {
		if !themeAssetIDRe.MatchString(b.Asset) && !isBuiltinBackground(b.Asset) {
			return nil, scan, themeErr("background.asset must be an uploaded theme image or a built-in image")
		}
		if b.PortraitAsset != "" && !themeAssetIDRe.MatchString(b.PortraitAsset) {
			return nil, scan, themeErr("background.portrait_asset must be an uploaded theme image")
		}
		bg := &ThemeBackground{Asset: b.Asset, PortraitAsset: b.PortraitAsset, Fit: "cover", Position: "center", SurfaceOpacity: 0.85}
		if b.Fit != "" {
			if bg.Fit, err = oneOfTheme(b.Fit, themeFits, "background.fit"); err != nil {
				return nil, scan, err
			}
		}
		if b.Position != "" {
			if bg.Position, err = oneOfTheme(b.Position, themePositions, "background.position"); err != nil {
				return nil, scan, err
			}
		}
		if bg.Blur, err = themeNumber(b.Blur, 0, 20, "background.blur"); err != nil {
			return nil, scan, err
		}
		if bg.Dim, err = themeNumber(b.Dim, 0, 0.9, "background.dim"); err != nil {
			return nil, scan, err
		}
		if b.SurfaceOpacity != 0 {
			if bg.SurfaceOpacity, err = themeNumber(b.SurfaceOpacity, 0.1, 1, "background.surface_opacity"); err != nil {
				return nil, scan, err
			}
		}
		out.Background = bg
	}
	if out.Radius, err = oneOfTheme(in.Radius, themeRadii, "radius"); err != nil {
		return nil, scan, err
	}
	if out.Radius == "default" {
		out.Radius = ""
	}
	if f := in.Fonts; f != nil {
		fonts := &ThemeFonts{}
		if fonts.Sans, err = oneOfTheme(f.Sans, themeFontIDs, "fonts.sans"); err != nil {
			return nil, scan, err
		}
		if fonts.Mono, err = oneOfTheme(f.Mono, themeFontIDs, "fonts.mono"); err != nil {
			return nil, scan, err
		}
		if fonts.Heading, err = oneOfTheme(f.Heading, themeFontIDs, "fonts.heading"); err != nil {
			return nil, scan, err
		}
		if *fonts != (ThemeFonts{}) {
			out.Fonts = fonts
		}
	}
	if in.CSS != "" {
		if len(in.CSS) > MaxThemeCSSBytes {
			return nil, scan, themeErr("custom CSS is larger than %d KB", MaxThemeCSSBytes/1024)
		}
		scan = themecss.Scan(in.CSS)
		if len(scan.Issues) > 0 {
			return nil, scan, themeErr("%s", scan.Issues[0])
		}
		out.CSS = in.CSS
	}
	return out, scan, nil
}

// AssetIDs lists the theme assets a definition references (background, its
// portrait variant, and CSS). A built-in background ships with the app and is not an asset.
func (d *ThemeDefinition) AssetIDs() []string {
	var ids []string
	seen := map[string]bool{}
	if d.Background != nil {
		for _, id := range []string{d.Background.Asset, d.Background.PortraitAsset} {
			if id != "" && !isBuiltinBackground(id) && !seen[id] {
				seen[id] = true
				ids = append(ids, id)
			}
		}
	}
	if d.CSS != "" {
		for _, id := range themecss.Scan(d.CSS).Assets {
			if !seen[id] {
				seen[id] = true
				ids = append(ids, id)
			}
		}
	}
	return ids
}
