// Package webpush sends Web Push messages (RFC 8030) to browsers and
// installed PWAs: payload encryption (RFC 8291, aes128gcm) and VAPID
// authentication (RFC 8292). Written against the RFCs with the standard
// library instead of a third-party client.
package webpush

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/ecdh"
	"crypto/hkdf"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"fmt"
	"strings"
)

// MaxPayload is the largest plaintext we send. Push services must accept
// 4096-byte bodies; the aes128gcm header (86 bytes), the padding delimiter
// and the GCM tag (16 bytes) take the rest.
const MaxPayload = 3993

// recordSize is the rs field of the aes128gcm header. The whole message is
// one record, so it only has to exceed the ciphertext length.
const recordSize = 4096

// ErrPayloadTooLarge is returned for payloads above MaxPayload.
var ErrPayloadTooLarge = errors.New("webpush: payload too large")

// Subscription is what the browser's PushManager.subscribe() returns.
type Subscription struct {
	Endpoint string
	// P256dh is the user agent's public key: base64url, uncompressed point.
	P256dh string
	// Auth is the 16-byte authentication secret, base64url.
	Auth string
}

// decodeB64 accepts base64url with or without padding (browsers send it
// without, some libraries with).
func decodeB64(s string) ([]byte, error) {
	return base64.RawURLEncoding.DecodeString(strings.TrimRight(s, "="))
}

// Encrypt encrypts payload for a subscription (RFC 8291) and returns the
// request body.
func Encrypt(payload []byte, sub Subscription) ([]byte, error) {
	if len(payload) > MaxPayload {
		return nil, ErrPayloadTooLarge
	}
	uaPub, err := decodeB64(sub.P256dh)
	if err != nil {
		return nil, fmt.Errorf("webpush: bad p256dh: %w", err)
	}
	auth, err := decodeB64(sub.Auth)
	if err != nil {
		return nil, fmt.Errorf("webpush: bad auth: %w", err)
	}
	asPriv, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		return nil, err
	}
	salt := make([]byte, 16)
	if _, err := rand.Read(salt); err != nil {
		return nil, err
	}
	return encrypt(payload, uaPub, auth, asPriv, salt)
}

// encrypt is Encrypt with the server key and salt given (test vectors).
func encrypt(payload, uaPubBytes, auth []byte, asPriv *ecdh.PrivateKey, salt []byte) ([]byte, error) {
	if len(auth) != 16 {
		return nil, fmt.Errorf("webpush: auth secret is %d bytes, want 16", len(auth))
	}
	uaPub, err := ecdh.P256().NewPublicKey(uaPubBytes)
	if err != nil {
		return nil, fmt.Errorf("webpush: bad p256dh: %w", err)
	}
	shared, err := asPriv.ECDH(uaPub)
	if err != nil {
		return nil, err
	}
	asPub := asPriv.PublicKey().Bytes()

	// RFC 8291 §3.4: IKM from the ECDH secret, keyed by the auth secret.
	keyInfo := "WebPush: info\x00" + string(uaPubBytes) + string(asPub)
	ikm, err := hkdf.Key(sha256.New, shared, auth, keyInfo, 32)
	if err != nil {
		return nil, err
	}
	// RFC 8188 §2.2: content encryption key and nonce from the salt.
	prk, err := hkdf.Extract(sha256.New, ikm, salt)
	if err != nil {
		return nil, err
	}
	cek, err := hkdf.Expand(sha256.New, prk, "Content-Encoding: aes128gcm\x00", 16)
	if err != nil {
		return nil, err
	}
	nonce, err := hkdf.Expand(sha256.New, prk, "Content-Encoding: nonce\x00", 12)
	if err != nil {
		return nil, err
	}

	block, err := aes.NewCipher(cek)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	// Single (last) record: the payload, then the 0x02 padding delimiter.
	plain := make([]byte, 0, len(payload)+1)
	plain = append(plain, payload...)
	plain = append(plain, 0x02)

	// Header: salt(16) | rs(4) | idlen(1) | keyid = server public key (65).
	body := make([]byte, 0, 16+4+1+len(asPub)+len(plain)+gcm.Overhead())
	body = append(body, salt...)
	body = binary.BigEndian.AppendUint32(body, recordSize)
	body = append(body, byte(len(asPub)))
	body = append(body, asPub...)
	return gcm.Seal(body, nonce, plain, nil), nil
}

// ValidKeys reports whether a subscription's keys are well formed: p256dh
// a P-256 point, auth 16 bytes.
func ValidKeys(p256dh, auth string) bool {
	pub, err := decodeB64(p256dh)
	if err != nil {
		return false
	}
	if _, err := ecdh.P256().NewPublicKey(pub); err != nil {
		return false
	}
	a, err := decodeB64(auth)
	return err == nil && len(a) == 16
}
