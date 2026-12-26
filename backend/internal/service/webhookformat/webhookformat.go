// Package webhookformat reads what outside services send to a webhook
// (docs/specs/WEBHOOKS.md): our own JSON and Discord's, in one body. Discord
// embeds become message components. It is forgiving where Discord is, so
// existing senders work: unknown fields are ignored and too much content is
// cut, never refused.
package webhookformat

import (
	"bytes"
	"encoding/json"
	"errors"
	"net/url"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/kuleshov-aleksei/orbital/internal/service/chatstore"
)

// ErrInvalid: the body is not a JSON object of the expected shape.
var ErrInvalid = errors.New("the body must be a JSON object with content, components or embeds")

const (
	maxNameRunes = 80
	// chunkRunes is the size of one text component, leaving room to close
	// and reopen a code block at a cut.
	chunkRunes = chatstore.MaxContentRunes - 16
	// maxTextRunes bounds the text of one embed before splitting.
	maxTextRunes = 8000
	fence        = "```"
	more         = "…"
)

// Message is a decoded body. Nil fields were not sent.
type Message struct {
	Content    *string
	Components *[]chatstore.Component
	Username   string
	AvatarURL  string
}

// text accepts what senders put into string fields: strings, numbers,
// booleans and null.
type text string

func (t *text) UnmarshalJSON(b []byte) error {
	var v any
	dec := json.NewDecoder(bytes.NewReader(b))
	dec.UseNumber()
	if err := dec.Decode(&v); err != nil {
		return err
	}
	switch v := v.(type) {
	case nil:
		*t = ""
	case string:
		*t = text(v)
	case json.Number:
		*t = text(v.String())
	case bool:
		*t = text(strconv.FormatBool(v))
	default:
		return ErrInvalid
	}
	return nil
}

func (t text) String() string {
	return strings.TrimSpace(strings.ToValidUTF8(string(t), "\uFFFD"))
}

type embed struct {
	Title       text `json:"title"`
	Description text `json:"description"`
	URL         text `json:"url"`
	Timestamp   text `json:"timestamp"`
	Color       text `json:"color"`
	Author      struct {
		Name text `json:"name"`
		URL  text `json:"url"`
	} `json:"author"`
	Footer struct {
		Text text `json:"text"`
	} `json:"footer"`
	Image struct {
		URL text `json:"url"`
	} `json:"image"`
	Fields []struct {
		Name  text `json:"name"`
		Value text `json:"value"`
	} `json:"fields"`
}

// Parse decodes a request body.
func Parse(body []byte) (Message, error) {
	var in struct {
		Content    *text           `json:"content"`
		Components json.RawMessage `json:"components"`
		Embeds     *[]embed        `json:"embeds"`
		Username   text            `json:"username"`
		AvatarURL  text            `json:"avatar_url"`
	}
	if err := json.Unmarshal(body, &in); err != nil {
		return Message{}, ErrInvalid
	}
	out := Message{Username: cut(strings.Join(strings.Fields(in.Username.String()), " "), maxNameRunes), AvatarURL: in.AvatarURL.String()}
	if in.Content != nil {
		s := string(*in.Content)
		out.Content = &s
	}
	comps, sent, err := ownComponents(in.Components)
	if err != nil {
		return Message{}, err
	}
	if in.Embeds != nil {
		sent = true
		comps = append(comps, embedComponents(*in.Embeds, chatstore.MaxComponents-count(comps))...)
	}
	if sent {
		if comps == nil {
			comps = []chatstore.Component{}
		}
		out.Components = &comps
	}
	return out, nil
}

// ownComponents reads our components. Discord's have the same field name but
// numeric types; they are ignored like every other unsupported field.
func ownComponents(raw json.RawMessage) (comps []chatstore.Component, sent bool, err error) {
	if len(raw) == 0 || string(raw) == "null" {
		return nil, false, nil
	}
	var probe []struct {
		Type any `json:"type"`
	}
	if json.Unmarshal(raw, &probe) != nil {
		return nil, false, ErrInvalid
	}
	for _, p := range probe {
		if _, numeric := p.Type.(float64); numeric {
			return nil, false, nil
		}
	}
	if json.Unmarshal(raw, &comps) != nil {
		return nil, false, ErrInvalid
	}
	return comps, true, nil
}

func count(in []chatstore.Component) int {
	n := len(in)
	for _, c := range in {
		n += count(c.Children)
	}
	return n
}

// embedComponents turns each embed into a container, using at most budget
// components; what doesn't fit is replaced by an ellipsis.
func embedComponents(embeds []embed, budget int) []chatstore.Component {
	var out []chatstore.Component
	for i := range embeds {
		c, ok := container(&embeds[i])
		if !ok {
			continue
		}
		size := 1 + len(c.Children)
		if size > budget-1 { // one is kept for the ellipsis
			if budget > 0 {
				out = append(out, textComponent(more))
			}
			break
		}
		budget -= size
		out = append(out, c)
	}
	return out
}

func textComponent(s string) chatstore.Component {
	return chatstore.Component{Type: chatstore.ComponentText, Content: s}
}

func container(e *embed) (chatstore.Component, bool) {
	var parts []string
	if name := oneLine(e.Author.Name); name != "" {
		parts = append(parts, link(name, e.Author.URL.String()))
	}
	if title := oneLine(e.Title); title != "" {
		parts = append(parts, "### "+link(title, e.URL.String()))
	}
	if d := e.Description.String(); d != "" {
		parts = append(parts, d)
	}
	for _, f := range e.Fields {
		name, value := oneLine(f.Name), f.Value.String()
		// Discord senders use a zero-width space for "empty".
		name, value = strings.Trim(name, "\u200b "), strings.Trim(value, "\u200b ")
		if name != "" {
			name = "**" + strings.ReplaceAll(name, "**", "") + "**"
		}
		if s := strings.TrimSpace(name + "\n" + value); s != "" {
			parts = append(parts, s)
		}
	}
	var kids []chatstore.Component
	for _, s := range split(cut(strings.Join(parts, "\n"), maxTextRunes)) {
		kids = append(kids, textComponent(s))
	}
	if img := e.Image.URL.String(); webURL(img) {
		kids = append(kids, chatstore.Component{Type: chatstore.ComponentImage, URL: img})
	}
	var foot []string
	if f := oneLine(e.Footer.Text); f != "" {
		foot = append(foot, cut(f, 300))
	}
	if t, err := time.Parse(time.RFC3339, e.Timestamp.String()); err == nil {
		foot = append(foot, t.UTC().Format("2006-01-02 15:04 UTC"))
	}
	if len(foot) > 0 {
		kids = append(kids, textComponent(strings.Join(foot, " · ")))
	}
	if len(kids) == 0 {
		return chatstore.Component{}, false
	}
	out := chatstore.Component{Type: chatstore.ComponentContainer, Children: kids}
	if n, err := strconv.Atoi(e.Color.String()); err == nil && n >= 0 && n <= chatstore.MaxAccentColor {
		out.AccentColor = &n
	}
	return out, true
}

func oneLine(t text) string { return strings.Join(strings.Fields(t.String()), " ") }

func cut(s string, n int) string {
	if utf8.RuneCountInString(s) <= n {
		return s
	}
	return strings.TrimSpace(string([]rune(s)[:n-1])) + more
}

var labelBrackets = strings.NewReplacer("[", "(", "]", ")")

// link makes a masked link, or plain text when the client's markup could
// not show it as one (frontend/src/utils/messageMarkup.ts MASKED_LINK_RE).
func link(label, href string) string {
	if !webURL(href) || strings.ContainsAny(href, "()<> \n") || utf8.RuneCountInString(label) > 256 {
		return label
	}
	return "[" + labelBrackets.Replace(label) + "](" + href + ")"
}

func webURL(raw string) bool {
	u, err := url.Parse(raw)
	return err == nil && len(raw) <= 2048 && (u.Scheme == "https" || u.Scheme == "http") && u.Host != "" && u.User == nil
}

// split cuts text into components, at line ends where possible, and keeps a
// code block that spans a cut a code block on both sides.
func split(s string) []string {
	var out []string
	open := false
	for s != "" {
		r := []rune(s)
		n := min(len(r), chunkRunes)
		if n < len(r) {
			for i := n; i > chunkRunes/2; i-- {
				if r[i-1] == '\n' {
					n = i
					break
				}
			}
		}
		chunk := string(r[:n])
		s = string(r[n:])
		if open {
			chunk = fence + "\n" + chunk
		}
		open = strings.Count(chunk, fence)%2 == 1
		if open && s != "" {
			chunk = strings.TrimRight(chunk, "\n") + "\n" + fence
		}
		if strings.TrimSpace(chunk) != "" {
			out = append(out, chunk)
		}
	}
	return out
}
