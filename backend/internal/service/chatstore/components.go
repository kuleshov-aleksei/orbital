package chatstore

import (
	"fmt"
	"net"
	"net/url"
	"strings"
	"unicode/utf8"
)

// Message components: the layout, buttons and media galleries a bot adds
// to a message. Only bots send them; the message
// keeps a plain-text content as the fallback for pushes and older clients.

// Component types.
const (
	ComponentContainer    = "container"
	ComponentRow          = "row"
	ComponentText         = "text"
	ComponentSeparator    = "separator"
	ComponentButton       = "button"
	ComponentMediaGallery = "media_gallery"
	// ComponentImage is an outside picture; only webhooks send it.
	ComponentImage = "image"
)

// Button styles.
const (
	ButtonPrimary   = "primary"
	ButtonSecondary = "secondary"
	ButtonSuccess   = "success"
	ButtonDanger    = "danger"
	ButtonLink      = "link"
)

// Component limits.
const (
	MaxComponents        = 40
	MaxComponentDepth    = 3
	MaxRowButtons        = 5
	MaxCustomIDLen       = 100
	MaxButtonLabelRunes  = 80
	MaxButtonURLLen      = 512
	MaxGalleryItems      = 10
	MaxGalleryDescRunes  = 200
	MaxAccentColor       = 0xFFFFFF
	separatorSmall       = "small"
	separatorLarge       = "large"
	componentPathTopName = "components"
)

// GalleryItem is one file of a media gallery: an attachment of the same
// message.
type GalleryItem struct {
	AttachmentID string `json:"attachment_id"`
	Description  string `json:"description,omitempty"`
	Spoiler      bool   `json:"spoiler,omitempty"`
}

// Component is one node of a message's component tree. Type picks the
// fields that apply; the others stay empty.
type Component struct {
	Type string `json:"type"`
	// container, row
	Children []Component `json:"children,omitempty"`
	// container: a 0xRRGGBB colour for the left edge.
	AccentColor *int `json:"accent_color,omitempty"`
	// text
	Content string `json:"content,omitempty"`
	// separator: small (default) or large; Divider draws a line.
	Spacing string `json:"spacing,omitempty"`
	Divider bool   `json:"divider,omitempty"`
	// button
	Style    string `json:"style,omitempty"`
	Label    string `json:"label,omitempty"`
	Emoji    string `json:"emoji,omitempty"`
	CustomID string `json:"custom_id,omitempty"`
	URL      string `json:"url,omitempty"`
	Disabled bool   `json:"disabled,omitempty"`
	// media_gallery
	Items []GalleryItem `json:"items,omitempty"`
	// image: URL is the original; ImageID names our copy of it
	// (GET /api/embeds/{id}/image), empty until it was fetched.
	ImageID string `json:"image_id,omitempty"`
	Width   int    `json:"width,omitempty"`
	Height  int    `json:"height,omitempty"`
}

func cloneComponents(in []Component) []Component {
	if in == nil {
		return nil
	}
	out := make([]Component, len(in))
	for i, c := range in {
		out[i] = c
		out[i].Children = cloneComponents(c.Children)
		out[i].Items = append([]GalleryItem(nil), c.Items...)
		if c.AccentColor != nil {
			v := *c.AccentColor
			out[i].AccentColor = &v
		}
	}
	return out
}

// ComponentError is an invalid component; Path names it
// ("components.0.children.1.label"). It matches ErrInvalid.
type ComponentError struct {
	Path   string
	Reason string
}

func (e *ComponentError) Error() string        { return e.Path + ": " + e.Reason }
func (e *ComponentError) Is(target error) bool { return target == ErrInvalid }

// componentCheck walks one tree.
type componentCheck struct {
	attachments map[string]bool
	usedFiles   map[string]bool
	customIDs   map[string]bool
	count       int
	// webhook: images are allowed, buttons only as links (nobody would
	// receive a click).
	webhook bool
}

// NormalizeComponents checks a component tree and returns a clean copy.
// attachmentIDs are the message's files, the only ones a media gallery may
// show (none for ephemeral replies). An empty tree returns nil.
func NormalizeComponents(in []Component, attachmentIDs []string) ([]Component, error) {
	return normalizeComponents(in, attachmentIDs, false)
}

func normalizeComponents(in []Component, attachmentIDs []string, webhook bool) ([]Component, error) {
	if len(in) == 0 {
		return nil, nil
	}
	c := &componentCheck{attachments: map[string]bool{}, usedFiles: map[string]bool{}, customIDs: map[string]bool{}, webhook: webhook}
	for _, id := range attachmentIDs {
		c.attachments[id] = true
	}
	return c.list(in, componentPathTopName, 1, "")
}

func (c *componentCheck) list(in []Component, path string, depth int, parent string) ([]Component, error) {
	out := make([]Component, 0, len(in))
	for i := range in {
		n, err := c.node(&in[i], fmt.Sprintf("%s.%d", path, i), depth, parent)
		if err != nil {
			return nil, err
		}
		out = append(out, n)
	}
	return out, nil
}

func cerr(path, format string, args ...any) error {
	return &ComponentError{Path: path, Reason: fmt.Sprintf(format, args...)}
}

// allowedIn says which types may sit under which parent ("" = top level).
func allowedIn(parent, typ string) bool {
	switch parent {
	case "":
		return typ != ComponentButton
	case ComponentContainer:
		return typ == ComponentRow || typ == ComponentText || typ == ComponentSeparator || typ == ComponentMediaGallery || typ == ComponentImage
	case ComponentRow:
		return typ == ComponentButton
	}
	return false
}

func (c *componentCheck) node(n *Component, path string, depth int, parent string) (Component, error) {
	c.count++
	if c.count > MaxComponents {
		return Component{}, cerr(path, "a message has at most %d components", MaxComponents)
	}
	if depth > MaxComponentDepth {
		return Component{}, cerr(path, "components nest at most %d deep", MaxComponentDepth)
	}
	typ := strings.TrimSpace(n.Type)
	switch typ {
	case ComponentContainer, ComponentRow, ComponentText, ComponentSeparator, ComponentButton, ComponentMediaGallery:
	case ComponentImage:
		if !c.webhook {
			return Component{}, cerr(path+".type", "unknown component type %q", n.Type)
		}
	case "text_input":
		return Component{}, cerr(path+".type", "text inputs belong in a modal")
	default:
		return Component{}, cerr(path+".type", "unknown component type %q", n.Type)
	}
	if !allowedIn(parent, typ) {
		where := "at the top level"
		if parent != "" {
			where = "inside a " + parent
		}
		return Component{}, cerr(path+".type", "a %s can't be %s", typ, where)
	}
	out := Component{Type: typ}
	switch typ {
	case ComponentContainer:
		if n.AccentColor != nil {
			if *n.AccentColor < 0 || *n.AccentColor > MaxAccentColor {
				return Component{}, cerr(path+".accent_color", "must be a 0xRRGGBB colour")
			}
			v := *n.AccentColor
			out.AccentColor = &v
		}
		if len(n.Children) == 0 {
			return Component{}, cerr(path+".children", "a container needs children")
		}
		kids, err := c.list(n.Children, path+".children", depth+1, typ)
		if err != nil {
			return Component{}, err
		}
		out.Children = kids
	case ComponentRow:
		if len(n.Children) == 0 || len(n.Children) > MaxRowButtons {
			return Component{}, cerr(path+".children", "a row holds 1 to %d buttons", MaxRowButtons)
		}
		kids, err := c.list(n.Children, path+".children", depth+1, typ)
		if err != nil {
			return Component{}, err
		}
		out.Children = kids
	case ComponentText:
		text, err := normalizeContent(n.Content, false, false)
		if err != nil {
			return Component{}, cerr(path+".content", "%s", err.Error())
		}
		out.Content = text
	case ComponentSeparator:
		switch n.Spacing {
		case "", separatorSmall:
			out.Spacing = separatorSmall
		case separatorLarge:
			out.Spacing = separatorLarge
		default:
			return Component{}, cerr(path+".spacing", "must be small or large")
		}
		out.Divider = n.Divider
	case ComponentButton:
		b, err := c.button(n, path)
		if err != nil {
			return Component{}, err
		}
		out = b
	case ComponentMediaGallery:
		items, err := c.gallery(n.Items, path)
		if err != nil {
			return Component{}, err
		}
		out.Items = items
	case ComponentImage:
		if !validImageURL(n.URL) {
			return Component{}, cerr(path+".url", "must be an http(s) URL")
		}
		// Whatever the sender says about our copy is dropped.
		out.URL = n.URL
	}
	return out, nil
}

func (c *componentCheck) button(n *Component, path string) (Component, error) {
	out := Component{Type: ComponentButton, Disabled: n.Disabled}
	switch n.Style {
	case "":
		out.Style = ButtonSecondary
	case ButtonPrimary, ButtonSecondary, ButtonSuccess, ButtonDanger, ButtonLink:
		out.Style = n.Style
	default:
		return Component{}, cerr(path+".style", "must be primary, secondary, success, danger or link")
	}
	out.Label = oneLine(n.Label)
	if utf8.RuneCountInString(out.Label) > MaxButtonLabelRunes {
		return Component{}, cerr(path+".label", "at most %d characters", MaxButtonLabelRunes)
	}
	if n.Emoji != "" {
		if !ValidReactionEmoji(n.Emoji) {
			return Component{}, cerr(path+".emoji", "must be one emoji or custom:<id>")
		}
		out.Emoji = n.Emoji
	}
	if out.Label == "" && out.Emoji == "" {
		return Component{}, cerr(path+".label", "a button needs a label or an emoji")
	}
	if out.Style == ButtonLink {
		if n.CustomID != "" {
			return Component{}, cerr(path+".custom_id", "a link button has a url, not a custom_id")
		}
		u, ok := httpsURL(n.URL)
		if !ok {
			return Component{}, cerr(path+".url", "must be an https URL")
		}
		out.URL = u
		return out, nil
	}
	if n.URL != "" {
		return Component{}, cerr(path+".url", "only link buttons have a url")
	}
	if c.webhook {
		return Component{}, cerr(path+".style", "a webhook can only send link buttons")
	}
	id := n.CustomID
	if id == "" || len(id) > MaxCustomIDLen || !utf8.ValidString(id) {
		return Component{}, cerr(path+".custom_id", "1 to %d characters", MaxCustomIDLen)
	}
	if c.customIDs[id] {
		return Component{}, cerr(path+".custom_id", "custom_id %q is used twice", id)
	}
	c.customIDs[id] = true
	out.CustomID = id
	return out, nil
}

func (c *componentCheck) gallery(items []GalleryItem, path string) ([]GalleryItem, error) {
	if len(items) == 0 || len(items) > MaxGalleryItems {
		return nil, cerr(path+".items", "a media gallery holds 1 to %d files", MaxGalleryItems)
	}
	out := make([]GalleryItem, 0, len(items))
	for i, it := range items {
		p := fmt.Sprintf("%s.items.%d", path, i)
		if !c.attachments[it.AttachmentID] {
			return nil, cerr(p+".attachment_id", "not a file of this message")
		}
		if c.usedFiles[it.AttachmentID] {
			return nil, cerr(p+".attachment_id", "the file is shown twice")
		}
		c.usedFiles[it.AttachmentID] = true
		desc := oneLine(it.Description)
		if utf8.RuneCountInString(desc) > MaxGalleryDescRunes {
			return nil, cerr(p+".description", "at most %d characters", MaxGalleryDescRunes)
		}
		out = append(out, GalleryItem{AttachmentID: it.AttachmentID, Description: desc, Spoiler: it.Spoiler})
	}
	return out, nil
}

// httpsURL keeps a public https URL (no credentials, no bare IP).
func httpsURL(raw string) (string, bool) {
	raw = strings.TrimSpace(raw)
	if raw == "" || len(raw) > MaxButtonURLLen {
		return "", false
	}
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.Host == "" || u.User != nil {
		return "", false
	}
	host := u.Hostname()
	if host == "" || net.ParseIP(host) != nil {
		return "", false
	}
	return u.String(), true
}

// GalleryAttachmentIDs lists the files media galleries show, in order.
func GalleryAttachmentIDs(in []Component) []string {
	var out []string
	var walk func([]Component)
	walk = func(cs []Component) {
		for _, c := range cs {
			for _, it := range c.Items {
				out = append(out, it.AttachmentID)
			}
			walk(c.Children)
		}
	}
	walk(in)
	return out
}

// FindButton returns the button with a custom_id, if the tree has one.
func FindButton(in []Component, customID string) *Component {
	for i := range in {
		c := &in[i]
		if c.Type == ComponentButton && c.CustomID == customID {
			return c
		}
		if b := FindButton(c.Children, customID); b != nil {
			return b
		}
	}
	return nil
}

// componentsSearchText is the text of the text components, for search.
func componentsSearchText(in []Component) string {
	var b strings.Builder
	var walk func([]Component)
	walk = func(cs []Component) {
		for _, c := range cs {
			if c.Type == ComponentText {
				b.WriteString("\n")
				b.WriteString(c.Content)
			}
			walk(c.Children)
		}
	}
	walk(in)
	return b.String()
}
