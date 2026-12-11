package websocket

import (
	"strings"
	"testing"
)

// sendUploads sends a message with attachments from c.
func (f *textFixture) sendUploads(c *Client, content string, uploads, spoilers []string) {
	c.handleTextMessageSend(map[string]interface{}{
		"room_id": f.text.ID, "content": content, "nonce": "n-" + strings.Join(uploads, "-"),
		"upload_ids": uploads, "spoiler_ids": spoilers,
	})
}

func TestConversationPushCarriesImage(t *testing.T) {
	f := newTextFixture(t)
	media := withMedia(t, f)
	sender := withMessagingBob(f)
	setActive(f.bob, false)

	img := imageUploadFor(t, media, "alice", f.text.ID)
	f.sendUploads(f.alice, "", []string{img}, nil)
	got := sender.take()
	if len(got) != 1 {
		t.Fatalf("pushes = %+v", got)
	}
	d := got[0].note.Data
	want := "memory://rooms/" + f.text.ID + "/" + img + "/thumb.webp"
	if d["image"] != want || d["text"] != "sent an image" || d["caption"] != "" {
		t.Fatalf("data = %+v, want image %q", d, want)
	}

	// A caption travels next to the image.
	img2 := imageUploadFor(t, media, "alice", f.text.ID)
	img3 := imageUploadFor(t, media, "alice", f.text.ID)
	f.sendUploads(f.alice, "our cat", []string{img2, img3}, nil)
	got = sender.take()
	if len(got) != 1 {
		t.Fatalf("pushes = %+v", got)
	}
	d = got[0].note.Data
	if !strings.Contains(d["image"], img2) || d["text"] != "our cat" || d["caption"] != "our cat" {
		t.Fatalf("data = %+v", d)
	}
}

func TestPushNeverShowsSpoilerOrNonImage(t *testing.T) {
	f := newTextFixture(t)
	media := withMedia(t, f)
	sender := withMessagingBob(f)
	setActive(f.bob, false)

	spoiler := imageUploadFor(t, media, "alice", f.text.ID)
	f.sendUploads(f.alice, "", []string{spoiler}, []string{spoiler})
	audio := uploadFor(t, media, "alice", f.text.ID)
	f.sendUploads(f.alice, "", []string{audio}, nil)

	got := sender.take()
	if len(got) != 2 {
		t.Fatalf("pushes = %+v", got)
	}
	for i, want := range []string{"sent an image", "sent an attachment"} {
		d := got[i].note.Data
		if _, ok := d["image"]; ok || d["text"] != want {
			t.Fatalf("push %d data = %+v", i, d)
		}
		if got[i].note.Image != "" {
			t.Fatalf("push %d image = %q", i, got[i].note.Image)
		}
	}

	// A spoilered image next to a plain one: the plain one is shown.
	hidden := imageUploadFor(t, media, "alice", f.text.ID)
	shown := imageUploadFor(t, media, "alice", f.text.ID)
	f.sendUploads(f.alice, "", []string{hidden, shown}, []string{hidden})
	got = sender.take()
	if len(got) != 1 || !strings.Contains(got[0].note.Data["image"], shown) || got[0].note.Data["text"] != "sent 2 images" {
		t.Fatalf("pushes = %+v", got)
	}
}

func TestNotificationPushCarriesImage(t *testing.T) {
	f := newTextFixture(t)
	media := withMedia(t, f)
	sender, _ := withPush(f)
	setActive(f.bob, false)

	img := imageUploadFor(t, media, "alice", f.text.ID)
	f.sendUploads(f.alice, "", []string{img}, nil)
	got := sender.take()
	if len(got) != 1 {
		t.Fatalf("pushes = %+v", got)
	}
	n := got[0].note
	if n.Body != "Alice: sent an image" || !strings.HasSuffix(n.Image, "/"+img+"/thumb.webp") {
		t.Fatalf("note = %+v", n)
	}
}
