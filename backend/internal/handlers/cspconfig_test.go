package handlers

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"

	"github.com/kuleshov-aleksei/orbital/internal/websocket"
)

func getCSP(t *testing.T, h *RoomHandler) CSPConfig {
	t.Helper()
	rec := httptest.NewRecorder()
	h.GetConfig(rec, httptest.NewRequest(http.MethodGet, "/api/config", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", rec.Code)
	}
	var body struct {
		CSP CSPConfig `json:"csp"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("decode: %v", err)
	}
	return body.CSP
}

func assertNoBareSchemes(t *testing.T, sources []string) {
	t.Helper()
	for _, s := range sources {
		if !strings.Contains(s, "://") || strings.HasSuffix(s, "://") {
			t.Fatalf("source %q is not a host source", s)
		}
		if strings.HasPrefix(s, "http://*") || strings.HasPrefix(s, "https://*") && !strings.HasPrefix(s, "https://*.") {
			t.Fatalf("source %q is a wildcard host", s)
		}
	}
}

func TestConfigCSPWithoutObjectStorage(t *testing.T) {
	csp := getCSP(t, &RoomHandler{})
	// GIF hosts are always allowed, even with GIF search off, so stored GIFs keep rendering.
	for _, want := range []string{"https://klipy.com", "https://*.klipy.com", "https://giphy.com", "https://*.giphy.com"} {
		if !slices.Contains(csp.Img, want) || !slices.Contains(csp.Media, want) {
			t.Fatalf("missing %s: img=%v media=%v", want, csp.Img, csp.Media)
		}
	}
	if len(csp.Img) != 4 {
		t.Fatalf("unexpected sources without S3: %v", csp.Img)
	}
	assertNoBareSchemes(t, csp.Img)
	assertNoBareSchemes(t, csp.Media)
}

func TestConfigCSPAddsObjectStorageOrigin(t *testing.T) {
	h := &RoomHandler{}
	h.SetTextChat(&websocket.TextChat{GIFProvider: "klipy"})
	h.SetMediaOrigins("https://S3.Example.org:3900/bucket/path?x=1", "https://s3.example.org:3900", "")
	csp := getCSP(t, h)
	if !slices.Contains(csp.Img, "https://s3.example.org:3900") || !slices.Contains(csp.Media, "https://s3.example.org:3900") {
		t.Fatalf("S3 origin missing: img=%v media=%v", csp.Img, csp.Media)
	}
	count := 0
	for _, s := range csp.Img {
		if strings.Contains(s, "s3.example.org") {
			count++
		}
	}
	if count != 1 {
		t.Fatalf("S3 origin listed %d times: %v", count, csp.Img)
	}
	assertNoBareSchemes(t, csp.Img)
}

func TestCSPOriginRejectsNonHTTP(t *testing.T) {
	for _, raw := range []string{"", "s3.example.org", "ftp://s3.example.org", "javascript:alert(1)", "https://", "https://user:pw@s3.example.org"} {
		if origin, ok := cspOrigin(raw); ok {
			t.Fatalf("cspOrigin(%q) = %q, want rejected", raw, origin)
		}
	}
	if origin, ok := cspOrigin("http://localhost:3900"); !ok || origin != "http://localhost:3900" {
		t.Fatalf("dev endpoint rejected: %q %v", origin, ok)
	}
}
