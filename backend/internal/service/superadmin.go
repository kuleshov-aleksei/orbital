package service

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"fmt"
	"log"
)

// SuperadminActor is recorded where a review or change was made by the
// superadmin. The superadmin is not a user: this is never a user id.
const SuperadminActor = "superadmin"

const (
	superadminKeyHashSetting = "superadmin_key_hash"
	superadminKeyPrefix      = "orbsa_"
)

// SuperadminService checks the superadmin key: the one credential that runs
// the instance (docs/adr/0002-superadmin-is-a-key-not-a-user.md).
type SuperadminService struct {
	hash string // hex SHA-256 of the valid key
}

// NewSuperadminService loads the key. configured (SUPERADMIN_KEY) wins and is
// then the only valid key. Otherwise the stored hash is used, and when there
// is none a key is generated, its hash stored and the key logged this once.
func NewSuperadminService(settings AppSettingsStore, configured string) (*SuperadminService, error) {
	if configured != "" {
		log.Println("[Superadmin] Using the key from SUPERADMIN_KEY")
		return &SuperadminService{hash: hashSuperadminKey(configured)}, nil
	}
	hash, err := settings.Get(superadminKeyHashSetting)
	if err != nil {
		return nil, fmt.Errorf("failed to load the superadmin key: %w", err)
	}
	if hash != "" {
		return &SuperadminService{hash: hash}, nil
	}

	raw := make([]byte, 32)
	if _, err := rand.Read(raw); err != nil {
		return nil, fmt.Errorf("failed to generate the superadmin key: %w", err)
	}
	key := superadminKeyPrefix + base64.RawURLEncoding.EncodeToString(raw)
	hash = hashSuperadminKey(key)
	// Store first: a logged key that doesn't work would be worse than none.
	if err := settings.Set(superadminKeyHashSetting, hash); err != nil {
		return nil, fmt.Errorf("failed to store the superadmin key: %w", err)
	}
	log.Printf("[Superadmin] Generated the superadmin key. Save it now, it is not shown again: %s", key)
	log.Println("[Superadmin] Open /superadmin to use it. If it gets lost, set SUPERADMIN_KEY.")
	return &SuperadminService{hash: hash}, nil
}

// Verify reports whether key is the superadmin key.
func (s *SuperadminService) Verify(key string) bool {
	if s == nil || s.hash == "" || key == "" {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(hashSuperadminKey(key)), []byte(s.hash)) == 1
}

// The key is 256 random bits (or a long configured secret), so a plain hash
// is enough: there is nothing to brute-force.
func hashSuperadminKey(key string) string {
	sum := sha256.Sum256([]byte(key))
	return hex.EncodeToString(sum[:])
}
