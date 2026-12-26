package service

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"log"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/repository"
)

// MaxWebhooksPerRoom caps the webhooks of one text channel.
const MaxWebhooksPerRoom = 10

const maxWebhookNameRunes = 80

var (
	// ErrWebhookNotFound: no such webhook in this channel, or a wrong token.
	ErrWebhookNotFound = errors.New("webhook not found")
	// ErrWebhookInvalid wraps a refusal with its reason.
	ErrWebhookInvalid = errors.New("invalid webhook")
	// ErrWebhookLimit: the channel has MaxWebhooksPerRoom already.
	ErrWebhookLimit = fmt.Errorf("a channel can have at most %d webhooks", MaxWebhooksPerRoom)
)

// WebhookService owns the webhooks of text channels. Callers check
// ManageWebhooks in the channel first; every method takes the channel, so a
// webhook of another one is "not found".
//
// Old pictures are kept when one is replaced or its webhook deleted: posted
// messages still show them.
type WebhookService struct {
	repo   *repository.WebhookRepository
	avatar *AvatarService
	// mu serializes changes (the limit, and read-modify-write updates).
	mu  sync.Mutex
	now func() time.Time
}

// NewWebhookService creates the service.
func NewWebhookService(repo *repository.WebhookRepository, avatar *AvatarService) *WebhookService {
	return &WebhookService{repo: repo, avatar: avatar, now: time.Now}
}

func newWebhookToken() (string, []byte, error) {
	secret := make([]byte, 32)
	if _, err := rand.Read(secret); err != nil {
		return "", nil, fmt.Errorf("failed to create token: %w", err)
	}
	token := base64.RawURLEncoding.EncodeToString(secret)
	return token, hashWebhookToken(token), nil
}

func hashWebhookToken(token string) []byte {
	sum := sha256.Sum256([]byte(token))
	return sum[:]
}

func webhookName(raw string) (string, error) {
	name := strings.Join(strings.Fields(raw), " ")
	if name == "" || !utf8.ValidString(name) || utf8.RuneCountInString(name) > maxWebhookNameRunes {
		return "", fmt.Errorf("%w: the name must have 1 to %d characters", ErrWebhookInvalid, maxWebhookNameRunes)
	}
	return name, nil
}

// List returns a channel's webhooks.
func (s *WebhookService) List(roomID string) ([]*models.Webhook, error) {
	return s.repo.ListByRoom(roomID)
}

// Create makes a webhook and returns it with its token, shown only once.
func (s *WebhookService) Create(roomID, creatorID, name string, allowMentions bool) (*models.Webhook, string, error) {
	name, err := webhookName(name)
	if err != nil {
		return nil, "", err
	}
	token, hash, err := newWebhookToken()
	if err != nil {
		return nil, "", err
	}
	id := make([]byte, 16)
	if _, err := rand.Read(id); err != nil {
		return nil, "", err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	have, err := s.repo.ListByRoom(roomID)
	if err != nil {
		return nil, "", err
	}
	if len(have) >= MaxWebhooksPerRoom {
		return nil, "", ErrWebhookLimit
	}
	w := &models.Webhook{
		ID: hex.EncodeToString(id), RoomID: roomID, Name: name, TokenHash: hash,
		AllowMentions: allowMentions, CreatedBy: &creatorID, CreatedAtTS: s.now().UnixMilli(),
	}
	if err := s.repo.Create(w); err != nil {
		return nil, "", err
	}
	log.Printf("[Webhooks] %s created in %s by %s", w.ID, roomID, creatorID)
	return w, token, nil
}

// change loads a webhook of the channel, applies fn and stores it.
func (s *WebhookService) change(roomID, id string, fn func(w *models.Webhook) error) (*models.Webhook, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	w, err := s.inRoom(roomID, id)
	if err != nil {
		return nil, err
	}
	if err := fn(w); err != nil {
		return nil, err
	}
	return w, s.repo.Update(w)
}

func (s *WebhookService) inRoom(roomID, id string) (*models.Webhook, error) {
	w, err := s.repo.Get(id)
	if err != nil {
		return nil, err
	}
	if w == nil || w.RoomID != roomID {
		return nil, ErrWebhookNotFound
	}
	return w, nil
}

// Update changes the name and the mention setting; nil keeps a value.
func (s *WebhookService) Update(roomID, id string, name *string, allowMentions *bool) (*models.Webhook, error) {
	return s.change(roomID, id, func(w *models.Webhook) error {
		if name != nil {
			n, err := webhookName(*name)
			if err != nil {
				return err
			}
			w.Name = n
		}
		if allowMentions != nil {
			w.AllowMentions = *allowMentions
		}
		return nil
	})
}

// SetAvatar replaces the picture; no data removes it.
func (s *WebhookService) SetAvatar(roomID, id string, data []byte) (*models.Webhook, error) {
	return s.change(roomID, id, func(w *models.Webhook) error {
		if len(data) == 0 {
			w.AvatarURL = ""
			return nil
		}
		res, err := s.avatar.UploadAvatar(id, data, "")
		if err != nil {
			return err
		}
		w.AvatarURL = res.AvatarURL
		return nil
	})
}

// ResetToken makes a new token, shown only once; the old one stops working.
func (s *WebhookService) ResetToken(roomID, id string) (*models.Webhook, string, error) {
	token, hash, err := newWebhookToken()
	if err != nil {
		return nil, "", err
	}
	w, err := s.change(roomID, id, func(w *models.Webhook) error {
		w.TokenHash = hash
		return nil
	})
	if err != nil {
		return nil, "", err
	}
	log.Printf("[Webhooks] URL of %s reset", id)
	return w, token, nil
}

// Delete removes a webhook; its messages stay.
func (s *WebhookService) Delete(roomID, id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, err := s.inRoom(roomID, id); err != nil {
		return err
	}
	return s.repo.Delete(id)
}

// DeleteRoom removes the webhooks of a deleted channel.
func (s *WebhookService) DeleteRoom(roomID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.repo.DeleteRoom(roomID)
}

// Authenticate resolves the id and token of a webhook URL. An unknown id
// and a wrong token are the same ErrWebhookNotFound.
func (s *WebhookService) Authenticate(id, token string) (*models.Webhook, error) {
	w, err := s.repo.Get(id)
	if err != nil {
		return nil, err
	}
	if w == nil || subtle.ConstantTimeCompare(w.TokenHash, hashWebhookToken(token)) != 1 {
		return nil, ErrWebhookNotFound
	}
	return w, nil
}

// Used notes that the webhook posted just now.
func (s *WebhookService) Used(id string) {
	if err := s.repo.Touch(id, s.now().UnixMilli()); err != nil {
		log.Printf("[Webhooks] Failed to store the last use of %s: %v", id, err)
	}
}
