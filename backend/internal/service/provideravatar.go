package service

import (
	"context"
	"errors"
	"log"
	"os"
	"strings"
	"time"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/repository"
)

// providerAvatarSyncTimeout bounds the picture download inside an OAuth
// callback; on timeout the sign-in goes on without it.
const providerAvatarSyncTimeout = 5 * time.Second

// AvatarImporter caches remote profile pictures (AvatarService).
type AvatarImporter interface {
	ImportRemote(ctx context.Context, rawURL string) (*AvatarUploadResult, error)
	DeleteAvatar(avatarURL string) error
}

func isLocalAvatar(avatarURL string) bool {
	return strings.HasPrefix(avatarURL, "/api/avatars/")
}

// syncProviderAvatar points user.AvatarURL at a local copy of the provider's
// picture. A custom upload is never replaced, and a picture already cached
// from the same provider URL is not downloaded again. On a failed download
// the user is left as is (the next sign-in or the startup backfill retries).
// It returns the previously cached file to delete once the user is saved.
func (s *AuthService) syncProviderAvatar(user *models.User, providerURL string) (stale string) {
	if s.avatars == nil {
		// No avatar service: keep linking to the provider.
		if providerURL != "" && (user.AvatarURL == "" || !isLocalAvatar(user.AvatarURL)) {
			user.AvatarURL = providerURL
		}
		return ""
	}
	if providerURL == "" {
		return ""
	}
	local := isLocalAvatar(user.AvatarURL)
	if local && user.AvatarSourceURL == "" {
		return "" // custom upload
	}
	if local && user.AvatarSourceURL == providerURL {
		return "" // already cached
	}

	ctx, cancel := context.WithTimeout(context.Background(), providerAvatarSyncTimeout)
	defer cancel()
	result, err := s.avatars.ImportRemote(ctx, providerURL)
	if err != nil {
		log.Printf("[Auth] Failed to cache %s avatar of %s: %v", user.AuthProvider, user.ID, err)
		return ""
	}
	if local {
		stale = user.AvatarURL
	}
	user.AvatarURL = result.AvatarURL
	user.AvatarSourceURL = providerURL
	return stale
}

func (s *AuthService) dropStaleAvatar(avatarURL string) {
	if avatarURL == "" || s.avatars == nil {
		return
	}
	if err := s.avatars.DeleteAvatar(avatarURL); err != nil && !os.IsNotExist(err) {
		log.Printf("[Auth] Failed to delete old cached avatar %s: %v", avatarURL, err)
	}
}

// ProviderAvatarStore is the part of UserRepository the backfill needs.
type ProviderAvatarStore interface {
	ListExternalAvatars() ([]repository.ExternalAvatar, error)
	SetCachedAvatar(userID, avatarURL, sourceURL string) error
}

// BackfillResult counts what BackfillProviderAvatars did.
type BackfillResult struct {
	Cached, Cleared, Failed int
}

// BackfillProviderAvatars converts avatars that still link to Discord/Google
// (stored before pictures were cached) into local copies. A picture the
// provider no longer serves, or a URL we would not fetch, is cleared so no
// client loads it (the next sign-in brings a fresh one). Other failures are
// left for the next start. Safe to run on every start.
func BackfillProviderAvatars(ctx context.Context, users ProviderAvatarStore, avatars AvatarImporter) (BackfillResult, error) {
	var res BackfillResult
	list, err := users.ListExternalAvatars()
	if err != nil {
		return res, err
	}
	for _, a := range list {
		if ctx.Err() != nil {
			return res, ctx.Err()
		}
		fetchCtx, cancel := context.WithTimeout(ctx, remoteAvatarTimeout)
		result, err := avatars.ImportRemote(fetchCtx, a.AvatarURL)
		cancel()
		switch {
		case err == nil:
			if err := users.SetCachedAvatar(a.UserID, result.AvatarURL, a.AvatarURL); err != nil {
				_ = avatars.DeleteAvatar(result.AvatarURL)
				return res, err
			}
			res.Cached++
		case errors.Is(err, ErrAvatarSourceGone), errors.Is(err, ErrAvatarSourceNotAllowed):
			if err := users.SetCachedAvatar(a.UserID, "", ""); err != nil {
				return res, err
			}
			res.Cleared++
		default:
			log.Printf("[Avatars] Backfill: %s will be retried on the next start: %v", a.UserID, err)
			res.Failed++
		}
	}
	return res, nil
}
