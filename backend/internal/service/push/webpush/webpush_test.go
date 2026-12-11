package webpush

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/ecdh"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/hkdf"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

func b64(t *testing.T, s string) []byte {
	t.Helper()
	b, err := decodeB64(s)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

// RFC 8291 §5 example.
const (
	rfcPlaintext = "When I grow up, I want to be a watermelon"
	rfcASPrivate = "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"
	rfcUAPublic  = "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4"
	rfcUAPrivate = "q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94"
	rfcSalt      = "DGv6ra1nlYgDCS1FRnbzlw"
	rfcAuth      = "BTBZMqHH6r4Tts7J_aSIgg"
	rfcBody      = "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN"
)

func TestEncryptRFC8291Vector(t *testing.T) {
	asPriv, err := ecdh.P256().NewPrivateKey(b64(t, rfcASPrivate))
	if err != nil {
		t.Fatal(err)
	}
	body, err := encrypt([]byte(rfcPlaintext), b64(t, rfcUAPublic), b64(t, rfcAuth), asPriv, b64(t, rfcSalt))
	if err != nil {
		t.Fatal(err)
	}
	if got := base64.RawURLEncoding.EncodeToString(body); got != rfcBody {
		t.Fatalf("body =\n%s\nwant\n%s", got, rfcBody)
	}
}

// decrypt plays the user agent (RFC 8291 §3.4, receiver side).
func decrypt(t *testing.T, body []byte, uaPriv *ecdh.PrivateKey, auth []byte) []byte {
	t.Helper()
	salt := body[:16]
	if rs := binary.BigEndian.Uint32(body[16:20]); rs != recordSize {
		t.Fatalf("rs = %d", rs)
	}
	idLen := int(body[20])
	asPubBytes := body[21 : 21+idLen]
	asPub, err := ecdh.P256().NewPublicKey(asPubBytes)
	if err != nil {
		t.Fatal(err)
	}
	shared, err := uaPriv.ECDH(asPub)
	if err != nil {
		t.Fatal(err)
	}
	info := "WebPush: info\x00" + string(uaPriv.PublicKey().Bytes()) + string(asPubBytes)
	ikm, _ := hkdf.Key(sha256.New, shared, auth, info, 32)
	prk, _ := hkdf.Extract(sha256.New, ikm, salt)
	cek, _ := hkdf.Expand(sha256.New, prk, "Content-Encoding: aes128gcm\x00", 16)
	nonce, _ := hkdf.Expand(sha256.New, prk, "Content-Encoding: nonce\x00", 12)
	block, _ := aes.NewCipher(cek)
	gcm, _ := cipher.NewGCM(block)
	plain, err := gcm.Open(nil, nonce, body[21+idLen:], nil)
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	if plain[len(plain)-1] != 0x02 {
		t.Fatalf("missing last-record delimiter")
	}
	return plain[:len(plain)-1]
}

func TestEncryptRoundTrip(t *testing.T) {
	uaPriv, err := ecdh.P256().NewPrivateKey(b64(t, rfcUAPrivate))
	if err != nil {
		t.Fatal(err)
	}
	sub := Subscription{Endpoint: "https://push.example/x", P256dh: rfcUAPublic + "=", Auth: rfcAuth + "=="}
	payload := []byte(`{"title":"general","body":"Alice: hi"}`)
	body, err := Encrypt(payload, sub)
	if err != nil {
		t.Fatal(err)
	}
	if got := decrypt(t, body, uaPriv, b64(t, rfcAuth)); string(got) != string(payload) {
		t.Fatalf("decrypted %q", got)
	}
	if _, err := Encrypt(make([]byte, MaxPayload+1), sub); !errors.Is(err, ErrPayloadTooLarge) {
		t.Fatalf("oversized payload err = %v", err)
	}
	if _, err := Encrypt(payload, Subscription{P256dh: "AAAA", Auth: rfcAuth}); err == nil {
		t.Fatal("bad p256dh accepted")
	}
	// The largest allowed payload still fits a 4096-byte body.
	body, err = Encrypt(make([]byte, MaxPayload), sub)
	if err != nil || len(body) != 4096 {
		t.Fatalf("max payload body = %d, %v", len(body), err)
	}
}

func TestValidSubject(t *testing.T) {
	for _, ok := range []string{"mailto:admin@orb.example", "https://orb.example", "https://orb.example/contact"} {
		if err := ValidSubject(ok); err != nil {
			t.Errorf("%q refused: %v", ok, err)
		}
	}
	for _, bad := range []string{"", "admin@orb.example", "http://orb.example", "mailto:mailto:admin@orb.example", "mailto:nobody", "https://"} {
		if err := ValidSubject(bad); err == nil {
			t.Errorf("%q accepted", bad)
		}
	}
}

func newTestVAPID(t *testing.T, subject string) *VAPID {
	t.Helper()
	keys, err := GenerateKeys()
	if err != nil {
		t.Fatal(err)
	}
	v, err := NewVAPID(keys, subject)
	if err != nil {
		t.Fatal(err)
	}
	if v.PublicKey() != keys.Public {
		t.Fatalf("public key %q, want %q", v.PublicKey(), keys.Public)
	}
	return v
}

// parseVAPID verifies an Authorization header and returns its claims.
func parseVAPID(t *testing.T, header string) jwt.MapClaims {
	t.Helper()
	rest, ok := strings.CutPrefix(header, "vapid t=")
	if !ok {
		t.Fatalf("header %q", header)
	}
	tok, k, ok := strings.Cut(rest, ", k=")
	if !ok {
		t.Fatalf("header %q", header)
	}
	pub, err := ecdsa.ParseUncompressedPublicKey(elliptic.P256(), b64(t, k))
	if err != nil {
		t.Fatal(err)
	}
	claims := jwt.MapClaims{}
	if _, err := jwt.ParseWithClaims(tok, claims, func(*jwt.Token) (any, error) { return pub, nil },
		jwt.WithValidMethods([]string{"ES256"})); err != nil {
		t.Fatalf("jwt: %v", err)
	}
	return claims
}

func TestVAPIDHeader(t *testing.T) {
	v := newTestVAPID(t, "mailto:admin@orb.example")
	h, err := v.Header("https://web.push.apple.com/QGuQyavXutnMH")
	if err != nil {
		t.Fatal(err)
	}
	claims := parseVAPID(t, h)
	if claims["aud"] != "https://web.push.apple.com" {
		t.Errorf("aud = %v", claims["aud"])
	}
	// Sent exactly as configured: one mailto:, never mailto:mailto:.
	if claims["sub"] != "mailto:admin@orb.example" {
		t.Errorf("sub = %v", claims["sub"])
	}
	exp, _ := claims.GetExpirationTime()
	if d := time.Until(exp.Time); d <= 0 || d > 24*time.Hour {
		t.Errorf("exp in %v", d)
	}
	// Reused for the same push service, a new one for another.
	if again, _ := v.Header("https://web.push.apple.com/other"); again != h {
		t.Error("token not reused for the same audience")
	}
	other, _ := v.Header("https://fcm.googleapis.com/fcm/send/abc")
	if parseVAPID(t, other)["aud"] != "https://fcm.googleapis.com" {
		t.Error("wrong audience for the second push service")
	}
	// Renewed before it expires.
	v.now = func() time.Time { return time.Now().Add(vapidTTL - vapidRenew/2) }
	if renewed, _ := v.Header("https://web.push.apple.com/QGuQyavXutnMH"); renewed == h {
		t.Error("token not renewed near expiry")
	}

	if _, err := NewVAPID(Keys{Private: "AAAA"}, "https://orb.example"); err == nil {
		t.Error("bad private key accepted")
	}
	keys, _ := GenerateKeys()
	otherKeys, _ := GenerateKeys()
	if _, err := NewVAPID(Keys{Public: otherKeys.Public, Private: keys.Private}, "https://orb.example"); err == nil {
		t.Error("mismatched key pair accepted")
	}
	if _, err := NewVAPID(keys, "admin@orb.example"); err == nil {
		t.Error("subject without scheme accepted")
	}
}

func TestClientSend(t *testing.T) {
	uaPriv, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	auth := make([]byte, 16)
	_, _ = rand.Read(auth)
	enc := base64.RawURLEncoding.EncodeToString

	status := http.StatusCreated
	reply := ""
	var got *http.Request
	var gotBody []byte
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got = r
		gotBody, _ = io.ReadAll(r.Body)
		w.WriteHeader(status)
		_, _ = io.WriteString(w, reply)
	}))
	defer srv.Close()

	v := newTestVAPID(t, "https://orb.example")
	c := NewClient(v)
	c.AllowEndpoint = nil // the test endpoint is a local server
	sub := Subscription{Endpoint: srv.URL + "/push/abc", P256dh: enc(uaPriv.PublicKey().Bytes()), Auth: enc(auth)}
	opts := Options{TTL: 24 * time.Hour, Urgency: UrgencyHigh, Topic: "m20261110145113MiTbtB"}
	if err := c.Send(context.Background(), sub, []byte("hello"), opts); err != nil {
		t.Fatal(err)
	}
	for k, want := range map[string]string{
		"Content-Encoding": "aes128gcm",
		"Content-Type":     "application/octet-stream",
		"TTL":              "86400",
		"Urgency":          "high",
		"Topic":            "m20261110145113MiTbtB",
	} {
		if g := got.Header.Get(k); g != want {
			t.Errorf("%s = %q, want %q", k, g, want)
		}
	}
	if parseVAPID(t, got.Header.Get("Authorization"))["aud"] != srv.URL {
		t.Error("aud is not the endpoint origin")
	}
	if string(decrypt(t, gotBody, uaPriv, auth)) != "hello" {
		t.Error("payload did not decrypt")
	}

	// An invalid topic is left out rather than failing the push.
	opts.Topic = "mention:20261110145113MiTbtB"
	_ = c.Send(context.Background(), sub, []byte("x"), opts)
	if got.Header.Get("Topic") != "" {
		t.Errorf("invalid topic sent: %q", got.Header.Get("Topic"))
	}

	status = http.StatusGone
	if err := c.Send(context.Background(), sub, []byte("x"), opts); !errors.Is(err, ErrGone) {
		t.Errorf("410 err = %v", err)
	}
	status = http.StatusNotFound
	if err := c.Send(context.Background(), sub, []byte("x"), opts); !errors.Is(err, ErrGone) {
		t.Errorf("404 err = %v", err)
	}
	status, reply = http.StatusForbidden, `{"reason":"BadJwtToken"}`
	err = c.Send(context.Background(), sub, []byte("x"), opts)
	if err == nil || errors.Is(err, ErrGone) || !strings.Contains(err.Error(), "BadJwtToken") {
		t.Errorf("403 err = %v", err)
	}
}

func TestAllowedEndpoint(t *testing.T) {
	for _, ok := range []string{
		"https://fcm.googleapis.com/fcm/send/dQw4w9WgXcQ:APA91bE",
		"https://web.push.apple.com/QGuQyavXutnMH",
		"https://updates.push.services.mozilla.com/wpush/v2/gAAAAA",
		"https://wns2-par02p.notify.windows.com/w/?token=BQYAAAD",
	} {
		if !AllowedEndpoint(ok) {
			t.Errorf("%s refused", ok)
		}
	}
	for _, bad := range []string{
		"http://fcm.googleapis.com/fcm/send/x",
		"https://localhost:7700/indexes",
		"https://127.0.0.1/x",
		"https://evil.example/fcm.googleapis.com",
		"https://fcm.googleapis.com.evil.example/x",
		"https://notpush.apple.com.evil.example/x",
		"https://fcm.googleapis.com:8443/x",
		"https://user@fcm.googleapis.com/x",
		"not a url",
	} {
		if AllowedEndpoint(bad) {
			t.Errorf("%s allowed", bad)
		}
	}
	// The client refuses before any request.
	c := NewClient(newTestVAPID(t, "https://orb.example"))
	err := c.Send(context.Background(), Subscription{Endpoint: "https://127.0.0.1/x"}, []byte("x"), Options{})
	if !errors.Is(err, ErrGone) {
		t.Errorf("unknown endpoint err = %v", err)
	}
}
