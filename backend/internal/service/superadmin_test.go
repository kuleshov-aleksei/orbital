package service

import (
	"bytes"
	"log"
	"os"
	"regexp"
	"strings"
	"testing"
)

func captureLog(t *testing.T, fn func()) string {
	t.Helper()
	var buf bytes.Buffer
	log.SetOutput(&buf)
	defer log.SetOutput(os.Stderr)
	fn()
	return buf.String()
}

func TestSuperadminKeyGeneratedAndLoggedOnce(t *testing.T) {
	settings := NewMemoryAppSettings()
	start := func(configured string) (*SuperadminService, string) {
		var svc *SuperadminService
		out := captureLog(t, func() {
			var err error
			if svc, err = NewSuperadminService(settings, configured); err != nil {
				t.Fatal(err)
			}
		})
		return svc, out
	}

	svc, out := start("")
	key := regexp.MustCompile(`orbsa_[A-Za-z0-9_-]{43}`).FindString(out)
	if key == "" || !svc.Verify(key) {
		t.Fatalf("no working key in the log: %q", out)
	}
	if stored, _ := settings.Get(superadminKeyHashSetting); stored == "" || strings.Contains(stored, key) {
		t.Fatalf("stored = %q, want only a hash", stored)
	}
	for _, wrong := range []string{"", key + "x", key[:len(key)-1], svc.hash} {
		if svc.Verify(wrong) {
			t.Errorf("accepted %q", wrong)
		}
	}

	// A restart keeps the key and stays silent about it.
	again, out := start("")
	if !again.Verify(key) || strings.Contains(out, "orbsa_") {
		t.Fatalf("restart: verify=%v log=%q", again.Verify(key), out)
	}

	// SUPERADMIN_KEY is then the only valid key, and is never logged.
	const configured = "an-operator-chosen-key-of-enough-length"
	env, out := start(configured)
	if !env.Verify(configured) || env.Verify(key) || strings.Contains(out, configured) {
		t.Fatalf("configured key: log=%q", out)
	}
	// Taking it away brings the generated one back.
	if back, _ := start(""); !back.Verify(key) || back.Verify(configured) {
		t.Fatal("generated key lost after an override")
	}
}

func TestSuperadminNilOrEmptyRefusesEverything(t *testing.T) {
	var none *SuperadminService
	if none.Verify("x") || (&SuperadminService{}).Verify("") {
		t.Fatal("accepted a key without having one")
	}
}
