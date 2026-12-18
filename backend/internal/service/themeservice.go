package service

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/h2non/bimg"
	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/repository"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatmedia"
	"github.com/kuleshov-aleksei/orbital/internal/service/themecss"
)

// Theme gallery (docs/specs/THEMES.md "Sharing"): users submit themes, a
// super admin approves or denies them, approved ones are listed for
// everyone. Every image a theme uses lives in object storage as a theme
// asset; external URLs in submitted CSS are copied there at submit time, so
// a published theme never makes clients contact another host.

const (
	MaxThemesPerUser        = 10
	MaxPendingThemesPerUser = 3
	MaxThemeAssetsPerUser   = 50
	MaxThemeImageBytes      = 8 << 20
	MaxThemeImageDimension  = 3840
	MaxThemeReviewNoteChars = 500
	themeImageQuality       = 82
	themeAssetURLTTL        = time.Hour
	themeFetchTimeout       = 10 * time.Second
	// maxThemeExternalURLs bounds how many images one submission may copy.
	maxThemeExternalURLs = 10
)

var themeWebPOptions = webpEncodeOptions{
	dimension:           MaxThemeImageDimension,
	sourceLimit:         8192,
	animatedSourceLimit: 8192,
	maxFrames:           1,
	staticQuality:       themeImageQuality,
}

var (
	ErrThemeNotFound       = errors.New("theme not found")
	ErrThemeForbidden      = errors.New("not your theme")
	ErrThemeLimit          = errors.New("theme limit reached")
	ErrThemeAssetsDisabled = errors.New("theme images need object storage (S3)")
	ErrThemeAssetInvalid   = errors.New("use a still PNG, JPEG, GIF or WebP image up to 8 MB")
	ErrThemeAssetNotFound  = errors.New("theme image not found")
	ErrThemeNothingPending = errors.New("nothing to review")
)

// ThemeURLError lists external URLs a submission could not copy.
type ThemeURLError struct {
	Failed map[string]string // url → reason
}

func (e *ThemeURLError) Error() string {
	parts := make([]string, 0, len(e.Failed))
	for u, why := range e.Failed {
		parts = append(parts, fmt.Sprintf("%s: %s", u, why))
	}
	return "could not copy images: " + strings.Join(parts, "; ")
}

// ThemeImageFetcher downloads images from public https URLs
// (linkpreview.Fetcher).
type ThemeImageFetcher interface {
	FetchImage(ctx context.Context, rawURL string) ([]byte, error)
}

// ThemeView is a theme as clients see it. Definition is the published
// version; PendingDefinition is only shown to the owner and super admins.
type ThemeView struct {
	*models.Theme
	Definition        json.RawMessage `json:"definition,omitempty"`
	PendingDefinition json.RawMessage `json:"pending_definition,omitempty"`
	// Sources maps asset ids to the external URL they were copied from
	// (review only).
	Sources map[string]string `json:"sources,omitempty"`
}

// ThemeService manages themes and theme assets.
type ThemeService struct {
	repo  *repository.ThemeRepository
	media chatmedia.MediaStore // nil: no theme images
	fetch ThemeImageFetcher
	now   func() time.Time

	// mu serializes limit checks with the writes that follow them.
	mu sync.Mutex

	onReview func(ownerID string, view *ThemeView)
}

// NewThemeService returns the service. media and fetch may be nil (no
// images, no copying of external URLs).
func NewThemeService(repo *repository.ThemeRepository, media chatmedia.MediaStore, fetch ThemeImageFetcher) *ThemeService {
	return &ThemeService{repo: repo, media: media, fetch: fetch, now: time.Now}
}

// OnReview registers the callback run after a review decision (the owner is
// told live).
func (s *ThemeService) OnReview(fn func(ownerID string, view *ThemeView)) { s.onReview = fn }

// AssetsEnabled reports whether theme images can be stored.
func (s *ThemeService) AssetsEnabled() bool { return s.media != nil }

func (s *ThemeService) nowMS() int64 { return s.now().UnixMilli() }

// referencedAssets returns the asset ids any stored theme uses.
func (s *ThemeService) referencedAssets() (map[string]bool, error) {
	themes, err := s.repo.ListAll()
	if err != nil {
		return nil, err
	}
	refs := map[string]bool{}
	for _, t := range themes {
		for _, raw := range []string{t.Definition, t.Pending} {
			if raw == "" {
				continue
			}
			var def ThemeDefinition
			if json.Unmarshal([]byte(raw), &def) == nil {
				for _, id := range def.AssetIDs() {
					refs[id] = true
				}
			}
		}
	}
	return refs, nil
}

// UploadAsset stores an image for a user's themes. At the per-user cap the
// oldest image no stored theme uses is replaced (it may still be used by a
// draft on a device, which then loses it); when every image is in use the
// upload is refused.
func (s *ThemeService) UploadAsset(ctx context.Context, ownerID string, data []byte, sourceURL string) (*models.ThemeAsset, error) {
	if s.media == nil {
		return nil, ErrThemeAssetsDisabled
	}
	if len(data) == 0 || len(data) > MaxThemeImageBytes || !isAllowedEmojiImageType(data) {
		return nil, ErrThemeAssetInvalid
	}
	encoded, _, err := encodeWebPImage(data, themeWebPOptions)
	if err != nil {
		return nil, ErrThemeAssetInvalid
	}
	size, err := bimg.NewImage(encoded).Size()
	if err != nil {
		return nil, ErrThemeAssetInvalid
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.makeRoomLocked(ctx, ownerID); err != nil {
		return nil, err
	}
	asset := &models.ThemeAsset{
		ID: uuid.New().String(), OwnerID: ownerID, ContentType: "image/webp",
		Width: size.Width, Height: size.Height, Bytes: int64(len(encoded)), SourceURL: sourceURL,
		CreatedAt: s.nowMS(),
	}
	asset.Key = "themes/" + asset.ID + ".webp"
	if err := s.media.Put(ctx, asset.Key, bytes.NewReader(encoded), int64(len(encoded)), asset.ContentType); err != nil {
		return nil, fmt.Errorf("store theme image: %w", err)
	}
	if err := s.repo.SaveAsset(asset); err != nil {
		_ = s.media.Delete(ctx, []string{asset.Key})
		return nil, err
	}
	return asset, nil
}

// makeRoomLocked frees a slot when the user is at the asset cap.
func (s *ThemeService) makeRoomLocked(ctx context.Context, ownerID string) error {
	assets, err := s.repo.AssetsByOwner(ownerID)
	if err != nil {
		return err
	}
	if len(assets) < MaxThemeAssetsPerUser {
		return nil
	}
	refs, err := s.referencedAssets()
	if err != nil {
		return err
	}
	for _, a := range assets { // oldest first
		if refs[a.ID] {
			continue
		}
		if err := s.media.Delete(ctx, []string{a.Key}); err != nil {
			return err
		}
		return s.repo.DeleteAsset(a.ID)
	}
	return fmt.Errorf("%w: every one of your %d theme images is used by a theme", ErrThemeLimit, MaxThemeAssetsPerUser)
}

// AssetURL returns a short-lived URL of an asset's image.
func (s *ThemeService) AssetURL(ctx context.Context, id string) (string, error) {
	if s.media == nil {
		return "", ErrThemeAssetsDisabled
	}
	a, err := s.repo.GetAsset(id)
	if err != nil {
		return "", err
	}
	if a == nil {
		return "", ErrThemeAssetNotFound
	}
	return s.media.PresignGet(ctx, a.Key, themeAssetURLTTL, "")
}

// AssetURLTTL is how long AssetURL links stay valid.
func (s *ThemeService) AssetURLTTL() time.Duration { return themeAssetURLTTL }

// prepare validates a submitted definition, copies its external images into
// object storage and returns the stored JSON.
func (s *ThemeService) prepare(ctx context.Context, ownerID string, raw []byte) (*ThemeDefinition, []byte, error) {
	def, scan, err := ParseThemeDefinition(raw)
	if err != nil {
		return nil, nil, err
	}
	for _, id := range def.AssetIDs() {
		a, err := s.repo.GetAsset(id)
		if err != nil {
			return nil, nil, err
		}
		if a == nil {
			return nil, nil, themeErr("theme image %s does not exist; upload it again", id)
		}
	}
	if len(scan.External) > 0 {
		if s.media == nil || s.fetch == nil {
			return nil, nil, fmt.Errorf("%w: external images need object storage", ErrInvalidTheme)
		}
		if len(scan.External) > maxThemeExternalURLs {
			return nil, nil, themeErr("at most %d external images per theme", maxThemeExternalURLs)
		}
		replace := map[string]string{}
		failed := map[string]string{}
		for _, u := range scan.External {
			fctx, cancel := context.WithTimeout(ctx, themeFetchTimeout)
			data, err := s.fetch.FetchImage(fctx, u)
			cancel()
			if err != nil {
				failed[u] = err.Error()
				continue
			}
			asset, err := s.UploadAsset(ctx, ownerID, data, u)
			if err != nil {
				failed[u] = err.Error()
				continue
			}
			replace[u] = themecss.AssetPathPrefix + asset.ID
		}
		if len(failed) > 0 {
			return nil, nil, &ThemeURLError{Failed: failed}
		}
		def.CSS = themecss.Rewrite(def.CSS, replace)
		if again := themecss.Scan(def.CSS); len(again.Issues) > 0 || len(again.External) > 0 {
			return nil, nil, themeErr("custom CSS could not be rewritten")
		}
	}
	out, err := json.Marshal(def)
	if err != nil {
		return nil, nil, err
	}
	return def, out, nil
}

// Submit sends a new theme (themeID "") or a new version of the user's
// theme. A version with custom CSS waits for review, and the published
// version, if any, stays live until it is approved; a version without custom
// CSS is published at once (super admins can still take it down).
func (s *ThemeService) Submit(ctx context.Context, ownerID, themeID string, raw []byte) (*ThemeView, error) {
	def, stored, err := s.prepare(ctx, ownerID, raw)
	if err != nil {
		return nil, err
	}
	// Custom CSS is the only part that needs a human check.
	autoPublish := def.CSS == ""
	s.mu.Lock()
	defer s.mu.Unlock()
	total, pending, err := s.repo.CountByOwner(ownerID)
	if err != nil {
		return nil, err
	}
	now := s.nowMS()
	var t *models.Theme
	if themeID == "" {
		if total >= MaxThemesPerUser {
			return nil, fmt.Errorf("%w: at most %d themes per user", ErrThemeLimit, MaxThemesPerUser)
		}
		if !autoPublish && pending >= MaxPendingThemesPerUser {
			return nil, fmt.Errorf("%w: at most %d themes waiting for review", ErrThemeLimit, MaxPendingThemesPerUser)
		}
		t = &models.Theme{ID: uuid.New().String(), OwnerID: ownerID, Base: def.Base, CreatedAt: now}
	} else {
		if t, err = s.repo.Get(themeID); err != nil {
			return nil, err
		}
		if t == nil {
			return nil, ErrThemeNotFound
		}
		if t.OwnerID != ownerID {
			return nil, ErrThemeForbidden
		}
		if !autoPublish && t.Review != models.ThemeReviewPending && pending >= MaxPendingThemesPerUser {
			return nil, fmt.Errorf("%w: at most %d themes waiting for review", ErrThemeLimit, MaxPendingThemesPerUser)
		}
	}
	t.SubmittedAt = now
	if autoPublish {
		// Replaces any version still waiting for review.
		publish(t, def, string(stored), "", nil, now)
		if err := s.repo.Save(t); err != nil {
			return nil, err
		}
		return s.view(t, true, false), nil
	}
	if !t.Published() {
		// The gallery name changes only on approval.
		t.Name, t.Description, t.Base, t.HasCSS = def.Name, def.Description, def.Base, def.CSS != ""
	}
	t.Pending = string(stored)
	t.Review = models.ThemeReviewPending
	t.ReviewNote = ""
	t.UpdatedAt = now
	if err := s.repo.Save(t); err != nil {
		return nil, err
	}
	return s.view(t, true, false), nil
}

// Delete removes a user's own theme (published or not).
func (s *ThemeService) Delete(ownerID, id string) error {
	t, err := s.repo.Get(id)
	if err != nil {
		return err
	}
	if t == nil {
		return ErrThemeNotFound
	}
	if t.OwnerID != ownerID {
		return ErrThemeForbidden
	}
	return s.repo.Delete(id)
}

// Approve publishes the pending version.
func (s *ThemeService) Approve(adminID, id string) (*ThemeView, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	t, err := s.repo.Get(id)
	if err != nil {
		return nil, err
	}
	if t == nil {
		return nil, ErrThemeNotFound
	}
	if t.Pending == "" || t.Review != models.ThemeReviewPending {
		return nil, ErrThemeNothingPending
	}
	var def ThemeDefinition
	if err := json.Unmarshal([]byte(t.Pending), &def); err != nil {
		return nil, err
	}
	now := s.nowMS()
	publish(t, &def, t.Pending, adminID, &now, now)
	if err := s.repo.Save(t); err != nil {
		return nil, err
	}
	v := s.view(t, true, false)
	s.notify(t.OwnerID, v)
	return v, nil
}

// publish makes raw (def as stored JSON) the live version and clears any
// pending one. reviewerID and reviewedAt are empty for versions published
// without review.
func publish(t *models.Theme, def *ThemeDefinition, raw, reviewerID string, reviewedAt *int64, now int64) {
	t.Definition, t.Pending = raw, ""
	t.Version++
	t.Name, t.Description, t.Base, t.HasCSS = def.Name, def.Description, def.Base, def.CSS != ""
	t.Review, t.ReviewNote, t.ReviewedBy, t.ReviewedAt, t.UpdatedAt = models.ThemeReviewNone, "", reviewerID, reviewedAt, now
}

// Deny refuses the pending version, or with takeDown also unpublishes the
// live one. note is shown to the owner.
func (s *ThemeService) Deny(adminID, id, note string, takeDown bool) (*ThemeView, error) {
	note = strings.TrimSpace(note)
	if len([]rune(note)) > MaxThemeReviewNoteChars {
		return nil, themeErr("the note is longer than %d characters", MaxThemeReviewNoteChars)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	t, err := s.repo.Get(id)
	if err != nil {
		return nil, err
	}
	if t == nil {
		return nil, ErrThemeNotFound
	}
	if !takeDown && t.Review != models.ThemeReviewPending {
		return nil, ErrThemeNothingPending
	}
	if takeDown && !t.Published() {
		return nil, ErrThemeNothingPending
	}
	now := s.nowMS()
	if takeDown {
		t.Definition = ""
	} else {
		t.Pending = ""
	}
	t.Review, t.ReviewNote, t.ReviewedBy, t.ReviewedAt, t.UpdatedAt = models.ThemeReviewDenied, note, adminID, &now, now
	if err := s.repo.Save(t); err != nil {
		return nil, err
	}
	v := s.view(t, true, false)
	s.notify(t.OwnerID, v)
	return v, nil
}

func (s *ThemeService) notify(ownerID string, v *ThemeView) {
	if s.onReview != nil {
		s.onReview(ownerID, v)
	}
}

// view builds the client form. withPending adds the pending version;
// withSources the original URLs of copied images.
func (s *ThemeService) view(t *models.Theme, withPending, withSources bool) *ThemeView {
	v := &ThemeView{Theme: t}
	if t.Definition != "" {
		v.Definition = json.RawMessage(t.Definition)
	}
	if withPending && t.Pending != "" {
		v.PendingDefinition = json.RawMessage(t.Pending)
	}
	if withSources {
		v.Sources = map[string]string{}
		for _, raw := range []string{t.Definition, t.Pending} {
			var def ThemeDefinition
			if raw == "" || json.Unmarshal([]byte(raw), &def) != nil {
				continue
			}
			for _, id := range def.AssetIDs() {
				if a, err := s.repo.GetAsset(id); err == nil && a != nil && a.SourceURL != "" {
					v.Sources[id] = a.SourceURL
				}
			}
		}
	}
	return v
}

// withoutCSS drops the custom CSS from a definition (gallery cards only
// need colors; the full theme comes from Get).
func withoutCSS(raw string) json.RawMessage {
	var def ThemeDefinition
	if json.Unmarshal([]byte(raw), &def) != nil {
		return nil
	}
	def.CSS = ""
	out, _ := json.Marshal(def)
	return out
}

// Gallery lists published themes (CSS left out; see Get).
func (s *ThemeService) Gallery(q, sort string, limit, offset int) ([]*ThemeView, error) {
	if limit <= 0 || limit > 60 {
		limit = 30
	}
	themes, err := s.repo.ListPublished(q, sort, limit, max(offset, 0))
	if err != nil {
		return nil, err
	}
	out := make([]*ThemeView, 0, len(themes))
	for _, t := range themes {
		out = append(out, &ThemeView{Theme: t, Definition: withoutCSS(t.Definition)})
	}
	return out, nil
}

// Get returns a theme for a viewer: published themes for everyone; the
// owner and super admins also see unpublished ones and the pending version.
func (s *ThemeService) Get(viewerID string, superAdmin bool, id string) (*ThemeView, error) {
	t, err := s.repo.Get(id)
	if err != nil {
		return nil, err
	}
	privileged := t != nil && (t.OwnerID == viewerID || superAdmin)
	if t == nil || (!t.Published() && !privileged) {
		return nil, ErrThemeNotFound
	}
	return s.view(t, privileged, superAdmin), nil
}

// Mine lists a user's themes with their review state.
func (s *ThemeService) Mine(ownerID string) ([]*ThemeView, error) {
	themes, err := s.repo.ListByOwner(ownerID)
	if err != nil {
		return nil, err
	}
	out := make([]*ThemeView, 0, len(themes))
	for _, t := range themes {
		out = append(out, s.view(t, true, false))
	}
	return out, nil
}

// PendingReview lists submissions for super admins, with image sources.
func (s *ThemeService) PendingReview() ([]*ThemeView, error) {
	themes, err := s.repo.ListPending()
	if err != nil {
		return nil, err
	}
	out := make([]*ThemeView, 0, len(themes))
	for _, t := range themes {
		out = append(out, s.view(t, true, true))
	}
	return out, nil
}

// Install counts an install of a published theme.
func (s *ThemeService) Install(id string) error { return s.repo.AddInstall(id) }

// RemoveForUser deletes the object storage images of a user (account
// deletion); the rows go with UserRepository.Erase.
func (s *ThemeService) RemoveForUser(userID string) error {
	assets, err := s.repo.AssetsByOwner(userID)
	if err != nil || len(assets) == 0 || s.media == nil {
		return err
	}
	keys := make([]string, 0, len(assets))
	for _, a := range assets {
		keys = append(keys, a.Key)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	if err := s.media.Delete(ctx, keys); err != nil {
		log.Printf("[Themes] Failed to delete images of %s: %v", userID, err)
		return err
	}
	return nil
}

// ImportAsset copies an image from a public https URL into the user's theme
// images (the editor uses it so a draft can show the image before submit).
func (s *ThemeService) ImportAsset(ctx context.Context, ownerID, rawURL string) (*models.ThemeAsset, error) {
	if s.media == nil || s.fetch == nil {
		return nil, ErrThemeAssetsDisabled
	}
	fctx, cancel := context.WithTimeout(ctx, themeFetchTimeout)
	defer cancel()
	data, err := s.fetch.FetchImage(fctx, rawURL)
	if err != nil {
		return nil, &ThemeURLError{Failed: map[string]string{rawURL: err.Error()}}
	}
	return s.UploadAsset(ctx, ownerID, data, rawURL)
}
