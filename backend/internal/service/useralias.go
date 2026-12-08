package service

import (
	"errors"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/kuleshov-aleksei/orbital/internal/models"
)

// MaxUserAliasLength is the longest private name, in characters (same as a nickname).
const MaxUserAliasLength = 32

var (
	ErrAliasSelf        = errors.New("you can't give yourself a private name")
	ErrAliasTooLong     = errors.New("private name is too long")
	ErrAliasUnknownUser = errors.New("user not found")
)

// UserAliasStore is the persistence UserAliasService needs
// (repository.UserAliasRepository).
type UserAliasStore interface {
	ListForOwner(ownerID string) (map[string]string, error)
	Set(ownerID, targetID, name string, now time.Time) error
	Delete(ownerID, targetID string) error
}

// UserAliasService manages private names: what one user calls another.
// They change only what the owner sees; nobody else ever gets them.
type UserAliasService struct {
	store UserAliasStore
	users func(id string) (*models.User, error)
	now   func() time.Time
}

func NewUserAliasService(store UserAliasStore, users func(id string) (*models.User, error)) *UserAliasService {
	return &UserAliasService{store: store, users: users, now: time.Now}
}

// List returns target id → private name for the owner.
func (s *UserAliasService) List(ownerID string) (map[string]string, error) {
	return s.store.ListForOwner(ownerID)
}

// Set saves the owner's private name for target and returns the stored
// (normalised) name. An empty name removes it ("" is returned).
func (s *UserAliasService) Set(ownerID, targetID, name string) (string, error) {
	if ownerID == targetID {
		return "", ErrAliasSelf
	}
	name = NormalizeUserAlias(name)
	if utf8.RuneCountInString(name) > MaxUserAliasLength {
		return "", ErrAliasTooLong
	}
	if name == "" {
		return "", s.store.Delete(ownerID, targetID)
	}
	target, err := s.users(targetID)
	if err != nil {
		return "", err
	}
	if target == nil || target.DeletedAt != nil {
		return "", ErrAliasUnknownUser
	}
	if err := s.store.Set(ownerID, targetID, name, s.now()); err != nil {
		return "", err
	}
	return name, nil
}

// NormalizeUserAlias makes a private name one trimmed line: control
// characters are dropped and runs of whitespace become one space.
func NormalizeUserAlias(name string) string {
	name = strings.Map(func(r rune) rune {
		if unicode.IsControl(r) {
			return ' '
		}
		return r
	}, name)
	return strings.Join(strings.Fields(name), " ")
}
