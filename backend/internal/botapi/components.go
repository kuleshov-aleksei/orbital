package botapi

import (
	"github.com/kuleshov-aleksei/orbital/internal/service/chatstore"
	"github.com/kuleshov-aleksei/orbital/internal/websocket"
)

// Conversions between the API's components and the stored ones.

func componentsIn(in []Component) []chatstore.Component {
	if in == nil {
		return nil
	}
	out := make([]chatstore.Component, 0, len(in))
	for _, c := range in {
		n := chatstore.Component{
			Type: c.Type, Children: componentsIn(c.Children), AccentColor: c.AccentColor,
			Content: c.Content, Spacing: c.Spacing, Divider: c.Divider,
			Style: c.Style, Label: c.Label, Emoji: c.Emoji, CustomID: c.CustomID, URL: c.URL, Disabled: c.Disabled,
		}
		for _, it := range c.Items {
			n.Items = append(n.Items, chatstore.GalleryItem{AttachmentID: it.AttachmentID, Description: it.Description, Spoiler: it.Spoiler})
		}
		out = append(out, n)
	}
	return out
}

func componentsOut(in []chatstore.Component) []Component {
	if len(in) == 0 {
		return nil
	}
	out := make([]Component, 0, len(in))
	for _, c := range in {
		n := Component{
			Type: c.Type, Children: componentsOut(c.Children), AccentColor: c.AccentColor,
			Content: c.Content, Spacing: c.Spacing, Divider: c.Divider,
			Style: c.Style, Label: c.Label, Emoji: c.Emoji, CustomID: c.CustomID, URL: c.URL, Disabled: c.Disabled,
		}
		for _, it := range c.Items {
			n.Items = append(n.Items, GalleryItem{AttachmentID: it.AttachmentID, Description: it.Description, Spoiler: it.Spoiler})
		}
		out = append(out, n)
	}
	return out
}

// componentsEdit maps an optional components field: nil keeps them, an
// empty list removes them.
func componentsEdit(in *[]Component) *[]chatstore.Component {
	if in == nil {
		return nil
	}
	out := componentsIn(*in)
	if out == nil {
		out = []chatstore.Component{}
	}
	return &out
}

// modalIn reads a modal callback: its components are text inputs.
func modalIn(customID, title string, in []Component) websocket.Modal {
	m := websocket.Modal{CustomID: customID, Title: title}
	for _, c := range in {
		m.Inputs = append(m.Inputs, websocket.TextInput{
			CustomID: c.CustomID, Label: c.Label, Style: c.Style, Required: c.Required,
			MinLength: c.MinLength, MaxLength: c.MaxLength, Placeholder: c.Placeholder, Value: c.Value,
		})
	}
	return m
}
