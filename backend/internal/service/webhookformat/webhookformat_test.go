package webhookformat

import (
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"testing"

	"github.com/kuleshov-aleksei/orbital/internal/service/chatstore"
)

func parse(t *testing.T, body string) Message {
	t.Helper()
	m, err := Parse([]byte(body))
	if err != nil {
		t.Fatalf("Parse(%.80s): %v", body, err)
	}
	return m
}

func texts(m Message) string {
	if m.Components == nil {
		return ""
	}
	return chatstore.ComponentsText(*m.Components)
}

func TestSenders(t *testing.T) {
	cases := []struct {
		name, body, user string
		want             []string
		color, images    int
	}{
		{
			"grafana", `{"username":"Grafana","content":"**Firing**\n\nValue: B=22","avatar_url":"https://grafana.com/static/assets/img/fav32.png",
			"embeds":[{"title":"[FIRING:1] High CPU (node)","type":"rich","url":"http://grafana.example.com/alerting/list","color":14037554,
			"footer":{"text":"Grafana v11.0","icon_url":"https://grafana.com/x.png"},"image":{"url":"https://grafana.example.com/shot.png"}}]}`,
			"Grafana", []string{"### [(FIRING:1) High CPU (node)](http://grafana.example.com/alerting/list)", "Grafana v11.0"}, 14037554, 1,
		},
		{
			"uptime kuma", `{"username":"Uptime Kuma","embeds":[{"title":"❌ Your service API went down. ❌","color":16711680,"timestamp":"2026-12-25 10:00:00.123",
			"fields":[{"name":"Service Name","value":"API"},{"name":"Time (UTC)","value":"2026-12-25 10:00"},{"name":"Error","value":null}]}]}`,
			"Uptime Kuma", []string{"### ❌ Your service API went down. ❌", "**Service Name**\nAPI", "**Error**"}, 16711680, 0,
		},
		{
			"github actions", `{"username":null,"avatar_url":null,"content":null,"embeds":[{"color":3066993,"timestamp":"2026-12-25T10:00:00+01:00",
			"author":{"name":"octocat","url":"https://github.com/octocat"},"title":"Success: CI","description":"Build ok",
			"fields":[{"name":"Ref","value":"refs/heads/main","inline":true},{"name":"Run","value":42}]}],"allowed_mentions":{"parse":[]},"tts":false}`,
			"", []string{"[octocat](https://github.com/octocat)", "### Success: CI\nBuild ok\n**Ref**\nrefs/heads/main\n**Run**\n42", "2026-12-25 09:00 UTC"}, 3066993, 0,
		},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			m := parse(t, c.body)
			if m.Username != c.user {
				t.Errorf("username = %q", m.Username)
			}
			got := texts(m)
			for _, w := range c.want {
				if !strings.Contains(got, w) {
					t.Errorf("missing %q in %q", w, got)
				}
			}
			box := (*m.Components)[0]
			if box.AccentColor == nil || *box.AccentColor != c.color {
				t.Errorf("color = %v", box.AccentColor)
			}
			if n := len(chatstore.ImageURLs(*m.Components)); n != c.images {
				t.Errorf("%d images", n)
			}
		})
	}
}

func TestOwnFormatAndMissingFields(t *testing.T) {
	m := parse(t, `{"content":"hi","components":[{"type":"text","content":"x"}]}`)
	if *m.Content != "hi" || len(*m.Components) != 1 {
		t.Fatalf("%+v", m)
	}
	// Not sent and sent empty differ: an edit keeps the first.
	if m = parse(t, `{"content":"hi"}`); m.Components != nil {
		t.Fatal("components were not sent")
	}
	if m = parse(t, `{"embeds":[]}`); m.Content != nil || m.Components == nil || len(*m.Components) != 0 {
		t.Fatalf("%+v", m)
	}
	// Discord's own components have numeric types.
	if m = parse(t, `{"content":"hi","components":[{"type":1,"components":[]}]}`); m.Components != nil {
		t.Fatal("Discord components must be ignored")
	}
	for _, bad := range []string{``, `[]`, `"x"`, `{"content":{}}`, `{"components":"x"}`, `{"embeds":5}`} {
		if _, err := Parse([]byte(bad)); !errors.Is(err, ErrInvalid) {
			t.Errorf("Parse(%q) = %v", bad, err)
		}
	}
}

// Whatever is sent, the result fits a message.
func TestLimits(t *testing.T) {
	long := map[string]any{"title": "Log", "description": "```\n" + strings.Repeat("line of output\n", 260) + "```"}
	m := parse(t, marshal(map[string]any{"embeds": []any{long}}))
	kids := (*m.Components)[0].Children
	if len(kids) < 2 {
		t.Fatalf("%d parts", len(kids))
	}
	for i, k := range kids {
		if n := len([]rune(k.Content)); n > chatstore.MaxContentRunes {
			t.Errorf("part %d has %d characters", i, n)
		}
		if strings.Count(k.Content, "```")%2 != 0 {
			t.Errorf("part %d leaves a code block open", i)
		}
	}

	var many []any
	for i := range 60 {
		many = append(many, map[string]any{"title": fmt.Sprint("n", i)})
	}
	m = parse(t, marshal(map[string]any{"embeds": many}))
	if n := count(*m.Components); n > chatstore.MaxComponents {
		t.Fatalf("%d components", n)
	}
	if last := (*m.Components)[len(*m.Components)-1]; last.Content != more {
		t.Fatalf("last = %+v", last)
	}
}

func marshal(v any) string {
	b, _ := json.Marshal(v)
	return string(b)
}

func TestUnsafeLinksStayText(t *testing.T) {
	m := parse(t, `{"embeds":[{"title":"x","url":"javascript:alert(1)","image":{"url":"attachment://a.png"}}]}`)
	if got := texts(m); got != "### x" || len(chatstore.ImageURLs(*m.Components)) != 0 {
		t.Fatalf("%q", got)
	}
}
