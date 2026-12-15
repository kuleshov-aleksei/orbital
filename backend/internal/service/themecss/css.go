// Package themecss checks and rewrites the custom CSS of a theme
// (docs/specs/THEMES.md "Rules"). It works on the CSS tokens, not on text,
// so escapes (u\72l), comments (ur/**/l) and custom property values cannot
// hide a url() or an @import.
//
// Rules: no @import, @font-face or @namespace; no image(), image-set(),
// cross-fade(), element(), src(), paint() or expression(); no attr() (it
// reads attribute values such as an input's value into styles); no behavior
// or -moz-binding. A url() must point at a theme asset
// (/api/themes/assets/<uuid>) or be an https URL, which the caller re-hosts
// (Rewrite) before the theme is stored. Anything else is an Issue.
package themecss

import (
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/tdewolff/parse/v2"
	"github.com/tdewolff/parse/v2/css"
)

// AssetPathPrefix is the URL path of theme assets.
const AssetPathPrefix = "/api/themes/assets/"

var assetPathRe = regexp.MustCompile(`^/api/themes/assets/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)

// IsAssetURL reports whether u is the path of a theme asset.
func IsAssetURL(u string) bool { return assetPathRe.MatchString(u) }

// AssetID returns the asset id of an asset URL ("" otherwise).
func AssetID(u string) string {
	if !IsAssetURL(u) {
		return ""
	}
	return strings.TrimPrefix(u, AssetPathPrefix)
}

// Result is what Scan found.
type Result struct {
	// Issues make the stylesheet unusable as is.
	Issues []string
	// External are the https URLs to re-host, in order, without duplicates.
	External []string
	// Assets are the theme asset ids referenced, without duplicates.
	Assets []string
}

var forbiddenAtRules = map[string]string{
	"@import":    "@import is not allowed",
	"@font-face": "@font-face is not allowed; use the font options or a font installed on the device",
	"@namespace": "@namespace is not allowed",
}

var forbiddenFunctions = map[string]bool{
	"image": true, "image-set": true, "-webkit-image-set": true, "cross-fade": true,
	"-webkit-cross-fade": true, "element": true, "-moz-element": true, "src": true,
	"paint": true, "expression": true,
}

// forbiddenDataFunctions read the page's own content (attribute values) into
// styles, a building block for leaking it.
var forbiddenDataFunctions = map[string]bool{"attr": true}

var forbiddenIdents = map[string]bool{"behavior": true, "-moz-binding": true}

// maxDepth bounds custom property values nested in custom property values.
const maxDepth = 4

// Scan checks a stylesheet.
func Scan(source string) Result {
	var r Result
	seen := map[string]bool{}
	seenAsset := map[string]bool{}
	issue := func(format string, a ...any) {
		msg := fmt.Sprintf(format, a...)
		for _, have := range r.Issues {
			if have == msg {
				return
			}
		}
		r.Issues = append(r.Issues, msg)
	}
	if strings.Contains(strings.ToLower(source), "</style") {
		issue("</style> is not allowed")
	}
	walk(source, 0, func(u string) string {
		switch {
		case IsAssetURL(u):
			if id := AssetID(u); !seenAsset[id] {
				seenAsset[id] = true
				r.Assets = append(r.Assets, id)
			}
		case isExternal(u):
			if !seen[u] {
				seen[u] = true
				r.External = append(r.External, u)
			}
		default:
			issue("url(%s) must be an https URL or an uploaded theme image", short(u))
		}
		return ""
	}, issue)
	return r
}

// Rewrite replaces the url() targets that are keys of replace with their
// values (asset URLs). Run Scan first: Rewrite does not check anything.
func Rewrite(source string, replace map[string]string) string {
	return walk(source, 0, func(u string) string { return replace[u] }, func(string, ...any) {})
}

// isExternal accepts absolute https URLs with a host and no credentials.
func isExternal(u string) bool {
	if !strings.HasPrefix(strings.ToLower(u), "https://") {
		return false
	}
	rest := u[len("https://"):]
	host := rest
	if i := strings.IndexAny(rest, "/?#"); i >= 0 {
		host = rest[:i]
	}
	return host != "" && !strings.Contains(host, "@") && !strings.ContainsAny(u, " \t\r\n\"'()\\")
}

func short(s string) string {
	if utf8.RuneCountInString(s) > 80 {
		return string([]rune(s)[:80]) + "…"
	}
	return s
}

// walk lexes source and returns it with url() targets replaced where onURL
// returns a non-empty string. issue reports rule violations.
func walk(source string, depth int, onURL func(string) string, issue func(string, ...any)) string {
	var out strings.Builder
	out.Grow(len(source))
	lexer := css.NewLexer(parse.NewInputString(source))
	// pendingURL: a url( function whose argument is the next string token.
	pendingURL := false
	for {
		tt, data := lexer.Next()
		text := string(data)
		switch tt {
		case css.ErrorToken:
			return out.String()
		case css.AtKeywordToken:
			if msg, bad := forbiddenAtRules[strings.ToLower(Unescape(text))]; bad {
				issue("%s", msg)
			}
		case css.FunctionToken:
			name := strings.ToLower(strings.TrimSuffix(Unescape(text), "("))
			if name == "url" {
				pendingURL = true
				out.WriteString(text)
				continue
			}
			if forbiddenFunctions[name] {
				issue("%s() is not allowed; use url()", name)
			}
			if forbiddenDataFunctions[name] {
				issue("%s() is not allowed", name)
			}
		case css.IdentToken:
			if forbiddenIdents[strings.ToLower(Unescape(text))] {
				issue("%s is not allowed", strings.ToLower(Unescape(text)))
			}
		case css.StringToken:
			if pendingURL {
				pendingURL = false
				u := strings.TrimSpace(unquote(text))
				if repl := onURL(u); repl != "" {
					out.WriteString(strconv.Quote(repl))
					continue
				}
			}
		case css.URLToken:
			u := urlTokenValue(text)
			if repl := onURL(u); repl != "" {
				out.WriteString(`url(` + strconv.Quote(repl) + `)`)
				continue
			}
		case css.BadURLToken, css.BadStringToken:
			issue("a url() or string could not be read")
		case css.CustomPropertyValueToken:
			// --x: url(...) is a single token; check what is inside.
			if depth >= maxDepth {
				issue("custom properties are nested too deeply")
				out.WriteString(text)
				continue
			}
			out.WriteString(walk(text, depth+1, onURL, issue))
			continue
		}
		if pendingURL && tt != css.WhitespaceToken && tt != css.CommentToken {
			// url( followed by anything but a string: url(var(--x)) and the like.
			issue("url() must contain a plain URL")
			pendingURL = false
		}
		out.WriteString(text)
	}
}

// urlTokenValue returns the target of a url(...) token, unescaped.
func urlTokenValue(tok string) string {
	open := strings.IndexByte(tok, '(')
	end := strings.LastIndexByte(tok, ')')
	if open < 0 {
		return ""
	}
	if end < open {
		end = len(tok)
	}
	inner := strings.TrimSpace(tok[open+1 : end])
	if len(inner) >= 2 && (inner[0] == '"' || inner[0] == '\'') {
		return strings.TrimSpace(unquote(inner))
	}
	return Unescape(inner)
}

// unquote strips the quotes of a CSS string token and unescapes it.
func unquote(s string) string {
	if len(s) >= 2 && (s[0] == '"' || s[0] == '\'') {
		q := s[0]
		s = s[1:]
		if strings.HasSuffix(s, string(q)) {
			s = s[:len(s)-1]
		}
	}
	return Unescape(s)
}

// Unescape decodes CSS escapes: \HEX (1–6 digits, one optional space) and
// \char; an escaped newline is removed.
func Unescape(s string) string {
	if !strings.Contains(s, `\`) {
		return s
	}
	var b strings.Builder
	for i := 0; i < len(s); i++ {
		c := s[i]
		if c != '\\' || i+1 >= len(s) {
			b.WriteByte(c)
			continue
		}
		i++
		if s[i] == '\n' {
			continue
		}
		j := i
		for j < len(s) && j-i < 6 && isHex(s[j]) {
			j++
		}
		if j > i {
			cp, _ := strconv.ParseUint(s[i:j], 16, 32)
			if cp == 0 || cp > utf8.MaxRune || (cp >= 0xD800 && cp <= 0xDFFF) {
				cp = utf8.RuneError
			}
			b.WriteRune(rune(cp))
			if j < len(s) && (s[j] == ' ' || s[j] == '\t' || s[j] == '\n') {
				j++
			}
			i = j - 1
			continue
		}
		b.WriteByte(s[i])
	}
	return b.String()
}

func isHex(c byte) bool {
	return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F')
}
