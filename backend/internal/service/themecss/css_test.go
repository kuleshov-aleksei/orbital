package themecss

import (
	"strings"
	"testing"
)

const asset = "0f8fad5b-d9cb-469f-a165-70867728950e"

func TestScanRejectsForbiddenConstructs(t *testing.T) {
	cases := map[string]string{
		"import":            `@import "x.css";`,
		"escaped import":    `@\69mport "x.css";`,
		"upper import":      `@IMPORT url(x.css);`,
		"font-face":         `@font-face { font-family: x; src: url(` + AssetPathPrefix + asset + `) }`,
		"namespace":         `@namespace svg url(http://www.w3.org/2000/svg);`,
		"relative url":      `body { background: url(/api/avatars/x.png) }`,
		"http url":          `body { background: url(http://evil.test/p.png) }`,
		"protocol relative": `body { background: url(//evil.test/p.png) }`,
		"data url":          `body { background: url(data:image/png;base64,AAAA) }`,
		"javascript":        `body { background: url(javascript:alert(1)) }`,
		"image-set":         `body { background: image-set("https://evil.test/a.png" 1x) }`,
		"webkit image-set":  `body { background: -webkit-image-set(url(https://e.test/a.png) 1x) }`,
		"escaped image-set": `body { background: im\61ge-set("a.png" 1x) }`,
		"cross-fade":        `body { background: cross-fade(url(a.png), url(b.png), 50%) }`,
		"element":           `body { background: -moz-element(#x) }`,
		"expression":        `body { width: expression(alert(1)) }`,
		"behavior":          `body { behavior: url(x.htc) }`,
		"moz-binding":       `body { -moz-binding: url(x.xml#y) }`,
		"style close":       `</style><script>alert(1)</script>`,
		"url of var":        `body { background: url(var(--x)) }`,
		"custom prop url":   `:root { --bg: url(/api/avatars/x.png) }`,
		"custom prop http":  `:root { --bg: url("http://evil.test/p.png") }`,
		"bad url":           "body { background: url(a b) }",
		// Browsers read this as url(); the lexer does not, so it is refused.
		"escaped unquoted": `body { background: u\72l(https://cdn.example.org/a.png) }`,
		"attr":             `input[name=password]::after { content: attr(value) }`,
		"escaped attr":     `input::after { content: \61ttr(value) }`,
		"upper attr":       `input::after { content: ATTR(value) }`,
		"typed attr":       `input { width: attr(value type(<length>), 0px) }`,
		"custom prop attr": `:root input { --v: attr(value) }`,
		"nested attr":      `input { width: calc(attr(data-x type(<number>)) * 1px) }`,
	}
	for name, src := range cases {
		if r := Scan(src); len(r.Issues) == 0 {
			t.Errorf("%s: no issue for %q (external %v)", name, src, r.External)
		}
	}
}

func TestScanCollectsExternalAndAssets(t *testing.T) {
	src := `.orb-app { background: url("` + AssetPathPrefix + asset + `") center / cover; }
.orb-header { background-image: url(https://cdn.example.org/a.png); }
.orb-chat { background-image: u\72l("https://cdn.example.org/a.png"); }
:root { --tile: url('https://cdn.example.org/b.webp?x=1'); }
/* url(https://in-a-comment.example.org/c.png) */
.orb-message[data-mention] { box-shadow: inset 3px 0 var(--orb-accent); }`
	r := Scan(src)
	if len(r.Issues) != 0 {
		t.Fatalf("issues: %v", r.Issues)
	}
	want := []string{"https://cdn.example.org/a.png", "https://cdn.example.org/b.webp?x=1"}
	if strings.Join(r.External, " ") != strings.Join(want, " ") {
		t.Fatalf("external = %v, want %v", r.External, want)
	}
	if len(r.Assets) != 1 || r.Assets[0] != asset {
		t.Fatalf("assets = %v", r.Assets)
	}
}

func TestRewriteReplacesEveryForm(t *testing.T) {
	src := `.a { background: url(https://cdn.example.org/a.png) }
.b { background: url("https://cdn.example.org/a.png") }
.c { background: u\72l("https://cdn.example.org/a.png") }
:root { --x: url('https://cdn.example.org/a.png'); }
.d { color: red }`
	to := AssetPathPrefix + asset
	out := Rewrite(src, map[string]string{"https://cdn.example.org/a.png": to})
	if strings.Contains(out, "cdn.example.org") {
		t.Fatalf("external URL left in:\n%s", out)
	}
	if got := strings.Count(out, to); got != 4 {
		t.Fatalf("%d replacements, want 4:\n%s", got, out)
	}
	r := Scan(out)
	if len(r.Issues) != 0 || len(r.External) != 0 || len(r.Assets) != 1 {
		t.Fatalf("rewritten CSS does not scan clean: %+v\n%s", r, out)
	}
	if !strings.Contains(out, ".d { color: red }") {
		t.Fatalf("other rules changed:\n%s", out)
	}
}

func TestPlainCSSRoundTrips(t *testing.T) {
	src := `@media (max-width: 600px) { .orb-room-list { display: none } }
.orb-voice-tile[data-speaking] { outline: 2px solid #9cc43e; }
@keyframes pulse { from { opacity: 1 } to { opacity: .5 } }`
	if r := Scan(src); len(r.Issues) != 0 {
		t.Fatalf("issues: %v", r.Issues)
	}
	if out := Rewrite(src, nil); out != src {
		t.Fatalf("round trip changed the CSS:\n%s", out)
	}
}

func TestUnescape(t *testing.T) {
	for in, want := range map[string]string{
		`u\72l`:      "url",
		`\40 import`: "@import",
		`a\"b`:       `a"b`,
		`\0`:         "�",
		`plain`:      "plain",
	} {
		if got := Unescape(in); got != want {
			t.Errorf("Unescape(%q) = %q, want %q", in, got, want)
		}
	}
}
