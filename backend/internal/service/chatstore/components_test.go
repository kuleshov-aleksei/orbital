package chatstore

import (
	"context"
	"errors"
	"strings"
	"testing"
)

func btn(id string) Component {
	return Component{Type: ComponentButton, Label: "Go", CustomID: id}
}

func row(children ...Component) Component {
	return Component{Type: ComponentRow, Children: children}
}

func TestNormalizeComponentsAccepts(t *testing.T) {
	color := 0x5865F2
	in := []Component{
		{Type: ComponentContainer, AccentColor: &color, Children: []Component{
			{Type: ComponentText, Content: "  **Pick one**  "},
			{Type: ComponentSeparator, Divider: true},
			row(btn("a"), Component{Type: ComponentButton, Style: ButtonDanger, Emoji: "🔥", CustomID: "b"}),
			{Type: ComponentMediaGallery, Items: []GalleryItem{{AttachmentID: "f1", Description: "a\ncat", Spoiler: true}}},
		}},
		row(Component{Type: ComponentButton, Style: ButtonLink, Label: "Docs", URL: "https://example.com/docs"}),
	}
	out, err := NormalizeComponents(in, []string{"f1"})
	if err != nil {
		t.Fatal(err)
	}
	box := out[0]
	if box.Children[0].Content != "**Pick one**" || box.Children[1].Spacing != separatorSmall {
		t.Fatalf("text/separator not normalized: %+v", box.Children[:2])
	}
	if b := box.Children[2].Children[0]; b.Style != ButtonSecondary {
		t.Fatalf("default style = %q", b.Style)
	}
	if it := box.Children[3].Items[0]; it.Description != "a cat" || !it.Spoiler {
		t.Fatalf("gallery item %+v", it)
	}
	if got := GalleryAttachmentIDs(out); len(got) != 1 || got[0] != "f1" {
		t.Fatalf("gallery ids %v", got)
	}
	if FindButton(out, "b") == nil || FindButton(out, "zzz") != nil {
		t.Fatal("FindButton")
	}
	// The input is not changed.
	if in[0].Children[0].Content != "  **Pick one**  " {
		t.Fatal("input mutated")
	}
}

func TestNormalizeComponentsRefuses(t *testing.T) {
	many := make([]Component, 0, MaxComponents+1)
	for i := 0; i <= MaxComponents; i++ {
		many = append(many, Component{Type: ComponentSeparator})
	}
	six := row(btn("1"), btn("2"), btn("3"), btn("4"), btn("5"), btn("6"))
	for name, tc := range map[string]struct {
		in   []Component
		path string
	}{
		"unknown type":         {[]Component{{Type: "carousel"}}, "components.0.type"},
		"text input":           {[]Component{{Type: "text_input"}}, "components.0.type"},
		"button at top":        {[]Component{btn("a")}, "components.0.type"},
		"container in row":     {[]Component{row(Component{Type: ComponentContainer})}, "components.0.children.0.type"},
		"nested container":     {[]Component{{Type: ComponentContainer, Children: []Component{{Type: ComponentContainer}}}}, "components.0.children.0.type"},
		"empty row":            {[]Component{row()}, "components.0.children"},
		"six buttons":          {[]Component{six}, "components.0.children"},
		"too many":             {many, "components.40"},
		"duplicate custom_id":  {[]Component{row(btn("a"), btn("a"))}, "components.0.children.1.custom_id"},
		"no custom_id":         {[]Component{row(btn(""))}, "components.0.children.0.custom_id"},
		"long custom_id":       {[]Component{row(btn(strings.Repeat("x", MaxCustomIDLen+1)))}, "components.0.children.0.custom_id"},
		"no label":             {[]Component{row(Component{Type: ComponentButton, CustomID: "a"})}, "components.0.children.0.label"},
		"bad style":            {[]Component{row(Component{Type: ComponentButton, Style: "blurple", Label: "x", CustomID: "a"})}, "components.0.children.0.style"},
		"bad emoji":            {[]Component{row(Component{Type: ComponentButton, Emoji: "abc", CustomID: "a"})}, "components.0.children.0.emoji"},
		"http link":            {[]Component{row(Component{Type: ComponentButton, Style: ButtonLink, Label: "x", URL: "http://example.com"})}, "components.0.children.0.url"},
		"ip link":              {[]Component{row(Component{Type: ComponentButton, Style: ButtonLink, Label: "x", URL: "https://127.0.0.1/"})}, "components.0.children.0.url"},
		"link with custom_id":  {[]Component{row(Component{Type: ComponentButton, Style: ButtonLink, Label: "x", URL: "https://a.com", CustomID: "a"})}, "components.0.children.0.custom_id"},
		"url on a non-link":    {[]Component{row(Component{Type: ComponentButton, Label: "x", URL: "https://a.com", CustomID: "a"})}, "components.0.children.0.url"},
		"empty text":           {[]Component{{Type: ComponentText, Content: "  "}}, "components.0.content"},
		"bad spacing":          {[]Component{{Type: ComponentSeparator, Spacing: "huge"}}, "components.0.spacing"},
		"empty gallery":        {[]Component{{Type: ComponentMediaGallery}}, "components.0.items"},
		"outside file":         {[]Component{{Type: ComponentMediaGallery, Items: []GalleryItem{{AttachmentID: "other"}}}}, "components.0.items.0.attachment_id"},
		"file twice":           {[]Component{{Type: ComponentMediaGallery, Items: []GalleryItem{{AttachmentID: "f1"}, {AttachmentID: "f1"}}}}, "components.0.items.1.attachment_id"},
		"empty container":      {[]Component{{Type: ComponentContainer}}, "components.0.children"},
		"description too long": {[]Component{{Type: ComponentMediaGallery, Items: []GalleryItem{{AttachmentID: "f1", Description: strings.Repeat("d", MaxGalleryDescRunes+1)}}}}, "components.0.items.0.description"},
	} {
		_, err := NormalizeComponents(tc.in, []string{"f1"})
		var ce *ComponentError
		if !errors.As(err, &ce) || !errors.Is(err, ErrInvalid) || ce.Path != tc.path {
			t.Errorf("%s: %v (want path %s)", name, err, tc.path)
		}
	}
	bad := -1
	if _, err := NormalizeComponents([]Component{{Type: ComponentContainer, AccentColor: &bad, Children: []Component{{Type: ComponentSeparator}}}}, nil); err == nil {
		t.Error("negative colour accepted")
	}
}

func TestCreateWithComponents(t *testing.T) {
	s, _, _ := newTestService(t)
	ctx := context.Background()
	comps := []Component{
		{Type: ComponentText, Content: "Choose a colour"},
		row(btn("red")),
	}
	if _, err := s.Create(ctx, CreateInput{RoomID: "r", SenderID: "bot", Components: comps}); !errors.Is(err, ErrInvalid) {
		t.Fatalf("components without fallback content: %v", err)
	}
	if _, err := s.Create(ctx, CreateInput{RoomID: "r", SenderID: "bot", Content: "x", Components: []Component{{Type: ComponentMediaGallery, Items: []GalleryItem{{AttachmentID: "f9"}}}}}); !errors.Is(err, ErrInvalid) {
		t.Fatalf("gallery of a file not on the message: %v", err)
	}
	if _, err := s.Create(ctx, CreateInput{RoomID: "r", SenderID: "bot", Content: "x", Components: comps,
		Poll: &Poll{Question: "q"}}); !errors.Is(err, ErrInvalid) {
		t.Fatalf("poll with components: %v", err)
	}
	m, err := s.Create(ctx, CreateInput{RoomID: "r", SenderID: "bot", Content: "Pick", Components: comps,
		Attachments: []Attachment{{ID: "f1", Kind: "image", Filename: "a.png"}}})
	if err != nil {
		t.Fatal(err)
	}
	if len(m.Components) != 2 || !strings.Contains(m.ContentSearch, "Choose a colour") {
		t.Fatalf("stored %+v / search %q", m.Components, m.ContentSearch)
	}
	got, _ := s.Get(ctx, m.ID)
	if pub := got.Public(); len(pub.Components) != 2 || pub.Components[1].Children[0].CustomID != "red" {
		t.Fatalf("public %+v", pub.Components)
	}

	// Only the author edits; components alone don't mark it edited.
	if _, err := s.EditComponentsAs(ctx, m.ID, "alice", nil, &[]Component{}); !errors.Is(err, ErrForbidden) {
		t.Fatalf("someone else's edit: %v", err)
	}
	next := []Component{row(Component{Type: ComponentButton, Label: "Done", CustomID: "red", Disabled: true}),
		{Type: ComponentMediaGallery, Items: []GalleryItem{{AttachmentID: "f1"}}}}
	edited, err := s.EditComponentsAs(ctx, m.ID, "bot", nil, &next)
	if err != nil {
		t.Fatal(err)
	}
	if edited.EditedAtTS != nil || edited.Content != "Pick" || !edited.Components[0].Children[0].Disabled {
		t.Fatalf("after components edit %+v", edited)
	}
	text := "Picked red"
	edited, err = s.EditComponentsAs(ctx, m.ID, "bot", &text, &[]Component{})
	if err != nil || edited.EditedAtTS == nil || edited.Components != nil || edited.Content != text {
		t.Fatalf("text edit removing components: %+v %v", edited, err)
	}
	empty := ""
	if _, err := s.EditComponentsAs(ctx, m.ID, "bot", &empty, &next); !errors.Is(err, ErrInvalid) {
		t.Fatalf("components with empty content: %v", err)
	}
}
