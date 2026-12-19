package websocket

import (
	"sync"
	"testing"
)

// Concurrent broadcasts that all hit a client with a full send buffer used
// to delete from the hub maps under the read lock and close the client's
// send channel twice (a panic). Run with -race to catch a regression.
func TestConcurrentBroadcastsEvictSlowClientsSafely(t *testing.T) {
	const roomID = "20261110145113MiTbtB"
	hub := &Hub{
		clients:     make(map[*Client]bool),
		roomClients: map[string]map[*Client]bool{roomID: {}},
	}
	newClient := func(userID string, buffer int) *Client {
		c := &Client{hub: hub, send: make(chan []byte, buffer), done: make(chan struct{}), roomID: roomID, userID: userID}
		hub.clients[c] = true
		hub.roomClients[roomID][c] = true
		return c
	}
	// Unbuffered and never read: every broadcast finds it blocked.
	slow := []*Client{
		newClient("qkUrdzLDoqslx8EEy2cM7Q==", 0),
		newClient("dGVzdHVzZXJ2aWV3ZXIxMg==", 0),
	}
	healthy := newClient("aGVhbHRoeXVzZXJpZDEyMw==", 1024)

	var wg sync.WaitGroup
	for i := 0; i < 50; i++ {
		wg.Add(3)
		go func() { defer wg.Done(); hub.BroadcastToAll(map[string]string{"type": "ping"}) }()
		go func() { defer wg.Done(); hub.BroadcastToRoom(roomID, map[string]string{"type": "ping"}) }()
		go func() {
			defer wg.Done()
			hub.BroadcastToRoomExcluding(roomID, healthy, map[string]string{"type": "ping"})
		}()
	}
	wg.Wait()

	hub.mu.RLock()
	defer hub.mu.RUnlock()
	for _, c := range slow {
		if hub.clients[c] || hub.roomClients[roomID][c] {
			t.Errorf("slow client %s still registered", c.userID)
		}
		select {
		case <-c.done:
		default:
			t.Errorf("slow client %s not closed", c.userID)
		}
	}
	if !hub.clients[healthy] || !hub.roomClients[roomID][healthy] {
		t.Fatal("healthy client was evicted")
	}

	// A late send to an evicted client must not panic (send is never closed).
	hub.trySend(slow[0], []byte("late"))
}
