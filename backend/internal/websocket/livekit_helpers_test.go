package websocket

import (
	"testing"

	"github.com/livekit/protocol/auth"

	"github.com/kuleshov-aleksei/orbital/internal/config"
	"github.com/kuleshov-aleksei/orbital/internal/service"
)

// Hub tests that need LiveKit (tokens, joins, live grant updates) use a
// LiveKit service whose server doesn't exist: tokens are real and signed
// with testLiveKitSecret, while server calls (create room, remove or update
// a participant) fail at once and are only logged, as the hub does in
// production when LiveKit is briefly down.

const testLiveKitSecret = "this_is_a_test_secret_key_with_32_chars"

// testBotLiveKitURL is the URL bots get (LIVEKIT_BOT_URL).
const testBotLiveKitURL = "ws://livekit:7880"

// withUnreachableLiveKit gives the hub such a LiveKit service.
func withUnreachableLiveKit(t *testing.T, h *Hub) {
	t.Helper()
	lk, err := service.NewLiveKitService(&config.LiveKitConfig{
		URL: "ws://127.0.0.1:1", BotURL: testBotLiveKitURL, APIKey: "test_key", APISecret: testLiveKitSecret,
	})
	if err != nil {
		t.Fatal(err)
	}
	h.livekitService = lk
}

// videoGrant verifies a LiveKit token minted by that service and returns
// its grant.
func videoGrant(t *testing.T, token string) *auth.VideoGrant {
	t.Helper()
	v, err := auth.ParseAPIToken(token)
	if err != nil {
		t.Fatal(err)
	}
	_, claims, err := v.Verify(testLiveKitSecret)
	if err != nil {
		t.Fatal(err)
	}
	return claims.Video
}
