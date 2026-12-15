package websocket

import (
	"encoding/json"
	"testing"
)

func TestBroadcastAvatarChange(t *testing.T) {
	hub := &Hub{
		clients:     make(map[*Client]bool),
		roomClients: make(map[string]map[*Client]bool),
	}
	viewer := &Client{hub: hub, send: make(chan []byte, 1), userID: "dGVzdHVzZXJ2aWV3ZXIxMg=="}
	hub.clients[viewer] = true

	const uploader = "qkUrdzLDoqslx8EEy2cM7Q=="
	const url = "/api/avatars/8b0c2f7e-3c1a-4c55-9a8e-2f4b6d1e9a10"
	hub.BroadcastAvatarChange(uploader, url)

	select {
	case raw := <-viewer.send:
		var msg struct {
			Type string            `json:"type"`
			Data map[string]string `json:"data"`
		}
		if err := json.Unmarshal(raw, &msg); err != nil {
			t.Fatalf("unmarshal: %v", err)
		}
		if msg.Type != "avatar_change" {
			t.Fatalf("type = %q, want avatar_change", msg.Type)
		}
		if msg.Data["user_id"] != uploader || msg.Data["avatar_url"] != url {
			t.Fatalf("data = %v", msg.Data)
		}
	default:
		t.Fatal("no avatar_change broadcast")
	}
}
