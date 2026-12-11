package webpush

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"encoding/base64"
	"fmt"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

// vapidTTL is the lifetime of a VAPID token; RFC 8292 allows up to 24 h.
const vapidTTL = 12 * time.Hour

// vapidRenew re-signs a cached token this long before it expires.
const vapidRenew = time.Hour

// Keys is a VAPID key pair as stored: base64url without padding, the
// public key as an uncompressed P-256 point (what the browser's
// applicationServerKey takes) and the private key as the 32-byte scalar.
type Keys struct {
	Public  string
	Private string
}

// GenerateKeys creates a new VAPID key pair.
func GenerateKeys() (Keys, error) {
	priv, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return Keys{}, err
	}
	privBytes, err := priv.Bytes()
	if err != nil {
		return Keys{}, err
	}
	pubBytes, err := priv.PublicKey.Bytes()
	if err != nil {
		return Keys{}, err
	}
	return Keys{
		Public:  base64.RawURLEncoding.EncodeToString(pubBytes),
		Private: base64.RawURLEncoding.EncodeToString(privBytes),
	}, nil
}

// ValidSubject reports whether sub is a usable VAPID contact: a mailto: or
// https: URI (RFC 8292 §2.1). It is sent as is; nothing adds a prefix
// (a doubled "mailto:mailto:" makes Apple reject every push).
func ValidSubject(sub string) error {
	switch {
	case strings.HasPrefix(sub, "mailto:"):
		if !strings.Contains(sub, "@") || strings.HasPrefix(sub, "mailto:mailto:") {
			return fmt.Errorf("webpush: bad mailto subject %q", sub)
		}
		return nil
	case strings.HasPrefix(sub, "https://"):
		u, err := url.Parse(sub)
		if err != nil || u.Host == "" {
			return fmt.Errorf("webpush: bad https subject %q", sub)
		}
		return nil
	default:
		return fmt.Errorf("webpush: subject must start with mailto: or https://, got %q", sub)
	}
}

// VAPID signs the Authorization header of push requests.
type VAPID struct {
	key     *ecdsa.PrivateKey
	public  string
	subject string
	now     func() time.Time

	mu    sync.Mutex
	cache map[string]cachedToken
}

type cachedToken struct {
	header string
	exp    time.Time
}

// NewVAPID loads a key pair; subject must pass ValidSubject.
func NewVAPID(keys Keys, subject string) (*VAPID, error) {
	if err := ValidSubject(subject); err != nil {
		return nil, err
	}
	raw, err := decodeB64(keys.Private)
	if err != nil {
		return nil, fmt.Errorf("webpush: bad VAPID private key: %w", err)
	}
	priv, err := ecdsa.ParseRawPrivateKey(elliptic.P256(), raw)
	if err != nil {
		return nil, fmt.Errorf("webpush: bad VAPID private key: %w", err)
	}
	pub, err := priv.PublicKey.Bytes()
	if err != nil {
		return nil, err
	}
	public := base64.RawURLEncoding.EncodeToString(pub)
	if keys.Public != "" && strings.TrimRight(keys.Public, "=") != public {
		return nil, fmt.Errorf("webpush: VAPID public key does not match the private key")
	}
	return &VAPID{key: priv, public: public, subject: subject, now: time.Now, cache: map[string]cachedToken{}}, nil
}

// PublicKey is the applicationServerKey for PushManager.subscribe().
func (v *VAPID) PublicKey() string { return v.public }

// audience is the origin of a push endpoint (the JWT "aud").
func audience(endpoint string) (string, error) {
	u, err := url.Parse(endpoint)
	if err != nil || u.Scheme == "" || u.Host == "" {
		return "", fmt.Errorf("webpush: bad endpoint %q", endpoint)
	}
	return u.Scheme + "://" + u.Host, nil
}

// Header returns the Authorization header for a request to endpoint
// (RFC 8292 §3: "vapid t=<jwt>, k=<public key>"). Tokens are reused per
// push service until shortly before they expire.
func (v *VAPID) Header(endpoint string) (string, error) {
	aud, err := audience(endpoint)
	if err != nil {
		return "", err
	}
	now := v.now()
	v.mu.Lock()
	defer v.mu.Unlock()
	if c, ok := v.cache[aud]; ok && now.Before(c.exp.Add(-vapidRenew)) {
		return c.header, nil
	}
	exp := now.Add(vapidTTL)
	token := jwt.NewWithClaims(jwt.SigningMethodES256, jwt.MapClaims{
		"aud": aud,
		"exp": exp.Unix(),
		"sub": v.subject,
	})
	signed, err := token.SignedString(v.key)
	if err != nil {
		return "", err
	}
	header := "vapid t=" + signed + ", k=" + v.public
	v.cache[aud] = cachedToken{header: header, exp: exp}
	return header, nil
}
