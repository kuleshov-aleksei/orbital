package service

import (
	"bytes"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/repository"
)

const (
	// MaxEmojiFileSize is the upload limit; stored images are re-encoded smaller.
	MaxEmojiFileSize = 256 * 1024
	// MaxEmojiDimension is the stored size (images are scaled down to fit).
	MaxEmojiDimension = 128
	// maxEmojiSourceDimension rejects absurd sources (decompression bombs).
	maxEmojiSourceDimension = 4096
	// maxAnimatedSourceDimension is lower than for static images: every frame
	// of an animation is decoded in memory, so this bounds decompression bombs.
	maxAnimatedSourceDimension = 512
	// maxEmojiFrames caps animation length.
	maxEmojiFrames = 300
	// DefaultMaxCustomEmojis caps the library unless configured otherwise
	// (EMOJI_MAX_CUSTOM). Clients load the library page by page.
	DefaultMaxCustomEmojis = 2000
)

var gifMagics = [][]byte{[]byte("GIF87a"), []byte("GIF89a")}

var (
	ErrEmojiTooLarge     = errors.New("emoji image exceeds 256KB limit")
	ErrEmojiInvalidType  = errors.New("invalid file type, only PNG, JPEG, GIF and WebP images are allowed")
	ErrEmojiInvalidImage = fmt.Errorf("invalid image, must be up to %dx%d (animated: up to %dx%d with at most %d frames)",
		maxEmojiSourceDimension, maxEmojiSourceDimension, maxAnimatedSourceDimension, maxAnimatedSourceDimension, maxEmojiFrames)
	ErrEmojiNotFound = errors.New("emoji not found")
	// ErrEmojiLibraryFull is wrapped with the configured maximum by Create.
	ErrEmojiLibraryFull = errors.New("emoji library is full")
	// ErrEmojiNameTaken: names are unique by :shortcode:, so "Party Parrot"
	// and "party-parrot" conflict.
	ErrEmojiNameTaken = errors.New("an emoji with this name already exists")
)

// EmojiService manages the shared custom emoji library. Name and alias rules
// are shared with the soundboard.
type EmojiService struct {
	repo      *repository.EmojiRepository
	dataDir   string
	maxCustom int

	// idx caches the library metadata for paging, search and batch lookups;
	// SQLite stays the source of truth. nil means "rebuild on next read".
	idxMu sync.Mutex
	idx   *emojiIndex

	// nameMu serializes the name uniqueness check with the write that
	// follows it (Create, Update, DedupeNames).
	nameMu sync.Mutex
}

// NewEmojiService creates the service. maxCustom <= 0 uses DefaultMaxCustomEmojis.
func NewEmojiService(repo *repository.EmojiRepository, dataDir string, maxCustom int) *EmojiService {
	if maxCustom <= 0 {
		maxCustom = DefaultMaxCustomEmojis
	}
	return &EmojiService{repo: repo, dataDir: dataDir, maxCustom: maxCustom}
}

// MaxCustom is the configured library size limit.
func (s *EmojiService) MaxCustom() int {
	return s.maxCustom
}

func (s *EmojiService) emojiDir() string {
	return filepath.Join(s.dataDir, "emojis")
}

// isAllowedImageType checks the magic bytes. libvips sniffs and loads many
// more formats (SVG, PDF, TIFF...), so only these reach it. Shared by custom
// emoji and badge uploads.
func isAllowedImageType(data []byte) bool {
	if bytes.HasPrefix(data, pngMagic) || isWebP(data) {
		return true
	}
	for _, magic := range gifMagics {
		if bytes.HasPrefix(data, magic) {
			return true
		}
	}
	return false
}

// isAllowedEmojiImageType is isAllowedImageType plus JPEG, which only custom
// emoji uploads accept.
func isAllowedEmojiImageType(data []byte) bool {
	return isAllowedImageType(data) || bytes.HasPrefix(data, jpegMagic)
}

// processEmojiImage validates a PNG, JPEG, GIF or WebP and re-encodes it as
// WebP fitting MaxEmojiDimension (aspect ratio, transparency and animation kept).
func processEmojiImage(data []byte) (encoded []byte, animated bool, err error) {
	if len(data) > MaxEmojiFileSize {
		return nil, false, ErrEmojiTooLarge
	}
	if !isAllowedEmojiImageType(data) {
		return nil, false, ErrEmojiInvalidType
	}
	return encodeEmojiWebP(data)
}

// withImageURL sets the image URL. The image endpoint is cached as immutable;
// the filename acts as a version in case images are ever replaced.
func withImageURL(e *models.CustomEmoji) *models.CustomEmoji {
	version := strings.TrimSuffix(e.Filename, filepath.Ext(e.Filename))
	e.ImageURL = fmt.Sprintf("/api/emojis/%s/image?v=%s", e.ID, version)
	return e
}

func (s *EmojiService) Create(userID string, data []byte, name string, aliases []string) (*models.CustomEmoji, error) {
	if len(data) > MaxEmojiFileSize {
		return nil, ErrEmojiTooLarge
	}
	name, err := NormalizeSoundName(name)
	if err != nil {
		return nil, err
	}
	aliases, err = NormalizeSoundAliases(aliases)
	if err != nil {
		return nil, err
	}
	s.nameMu.Lock()
	defer s.nameMu.Unlock()
	if err := s.checkNameLocked(name, ""); err != nil {
		return nil, err
	}
	count, err := s.repo.Count()
	if err != nil {
		return nil, fmt.Errorf("failed to count emojis: %w", err)
	}
	if count >= s.maxCustom {
		return nil, fmt.Errorf("%w (%d emojis max)", ErrEmojiLibraryFull, s.maxCustom)
	}
	encoded, animated, err := processEmojiImage(data)
	if err != nil {
		return nil, err
	}

	if err := os.MkdirAll(s.emojiDir(), 0755); err != nil {
		return nil, fmt.Errorf("failed to create emoji directory: %w", err)
	}
	id := uuid.New().String()
	filename := id + ".webp"
	filePath := filepath.Join(s.emojiDir(), filename)
	if err := os.WriteFile(filePath, encoded, 0644); err != nil {
		return nil, fmt.Errorf("failed to save emoji: %w", err)
	}

	emoji := &models.CustomEmoji{
		ID:         id,
		Name:       name,
		Aliases:    aliases,
		Filename:   filename,
		FileSize:   int64(len(encoded)),
		Animated:   animated,
		UploadedBy: userID,
		CreatedAt:  time.Now(),
	}
	if err := s.repo.Create(emoji); err != nil {
		_ = os.Remove(filePath)
		return nil, fmt.Errorf("failed to save emoji record: %w", err)
	}
	s.invalidateIndex()
	return withImageURL(emoji), nil
}

// List returns the whole library in upload order.
func (s *EmojiService) List() ([]*models.CustomEmoji, error) {
	idx, err := s.index()
	if err != nil {
		return nil, err
	}
	return cloneEmojis(idx.list), nil
}

// Update applies the non-nil fields of req.
func (s *EmojiService) Update(id string, req models.UpdateCustomEmojiRequest) (*models.CustomEmoji, error) {
	emoji, err := s.repo.GetByID(id)
	if err != nil {
		return nil, err
	}
	if emoji == nil {
		return nil, ErrEmojiNotFound
	}
	if req.Name != nil {
		name, err := NormalizeSoundName(*req.Name)
		if err != nil {
			return nil, err
		}
		s.nameMu.Lock()
		defer s.nameMu.Unlock()
		if err := s.checkNameLocked(name, id); err != nil {
			return nil, err
		}
		emoji.Name = name
	}
	if req.Aliases != nil {
		aliases, err := NormalizeSoundAliases(*req.Aliases)
		if err != nil {
			return nil, err
		}
		emoji.Aliases = aliases
	}
	if err := s.repo.Update(emoji); err != nil {
		return nil, err
	}
	s.invalidateIndex()
	return withImageURL(emoji), nil
}

// checkNameLocked returns ErrEmojiNameTaken when another emoji (not exceptID)
// already has a name with the same shortcode. Callers hold nameMu.
func (s *EmojiService) checkNameLocked(name, exceptID string) error {
	idx, err := s.index()
	if err != nil {
		return err
	}
	if e := idx.byNameShortcode[EmojiShortcode(name)]; e != nil && e.ID != exceptID {
		return ErrEmojiNameTaken
	}
	return nil
}

// dedupeSuffixedName is base + "_NN", with base cut so the result still fits
// the name length limit.
func dedupeSuffixedName(base string, n int) string {
	suffix := fmt.Sprintf("_%02d", n)
	runes := []rune(base)
	if keep := MaxSoundboardNameRunes - utf8.RuneCountInString(suffix); len(runes) > keep {
		runes = runes[:keep]
	}
	return strings.TrimSpace(string(runes)) + suffix
}

// DedupeNames resolves emojis whose names share a :shortcode: (stored before
// names had to be unique). The oldest keeps its name, which is the one
// :shortcode: already resolved to; the others get "_01", "_02", ... Message
// tokens carry the emoji id, so renames don't break existing messages.
// Idempotent; returns how many emojis were renamed.
func (s *EmojiService) DedupeNames() (int, error) {
	s.nameMu.Lock()
	defer s.nameMu.Unlock()
	emojis, err := s.repo.List()
	if err != nil {
		return 0, err
	}
	sort.SliceStable(emojis, func(i, j int) bool { return emojiBefore(emojis[i], emojis[j]) })

	// Reserve every kept name first, so a suffixed name can't take the
	// shortcode of a newer emoji that already owns it (e.g. "x_01").
	used := make(map[string]bool, len(emojis))
	var dups []*models.CustomEmoji
	for _, e := range emojis {
		code := EmojiShortcode(e.Name)
		if used[code] {
			dups = append(dups, e)
			continue
		}
		used[code] = true
	}

	renamed := 0
	for _, e := range dups {
		var name string
		for n := 1; ; n++ {
			name = dedupeSuffixedName(e.Name, n)
			if !used[EmojiShortcode(name)] {
				break
			}
		}
		used[EmojiShortcode(name)] = true
		log.Printf("emoji %s: renamed duplicate %q to %q", e.ID, e.Name, name)
		e.Name = name
		if err := s.repo.Update(e); err != nil {
			s.invalidateIndex()
			return renamed, fmt.Errorf("rename emoji %s: %w", e.ID, err)
		}
		renamed++
	}
	if renamed > 0 {
		s.invalidateIndex()
	}
	return renamed, nil
}

// Delete removes the emoji and its file. References to it (statuses,
// soundboard clips) are left as-is; clients hide unknown custom emojis.
func (s *EmojiService) Delete(id string) error {
	emoji, err := s.repo.GetByID(id)
	if err != nil {
		return err
	}
	if emoji == nil {
		return ErrEmojiNotFound
	}
	if err := s.repo.Delete(id); err != nil {
		return err
	}
	s.invalidateIndex()
	if filename, ok := safeEmojiFilename(emoji.Filename); ok {
		if err := os.Remove(filepath.Join(s.emojiDir(), filename)); err != nil && !os.IsNotExist(err) {
			return fmt.Errorf("failed to delete emoji file: %w", err)
		}
	}
	return nil
}

func safeEmojiFilename(filename string) (string, bool) {
	if filename == "" || filename == "." || filename == ".." || filename != filepath.Base(filename) {
		return "", false
	}
	// .png/.gif are emojis stored before WebP; MigrateToWebP converts them.
	if ext := filepath.Ext(filename); ext != ".webp" && ext != ".png" && ext != ".gif" {
		return "", false
	}
	return filename, true
}

// emojiFile returns an emoji and the on-disk path of its image.
func (s *EmojiService) emojiFile(id string) (*models.CustomEmoji, string, error) {
	emoji, err := s.repo.GetByID(id)
	if err != nil {
		return nil, "", err
	}
	if emoji == nil {
		return nil, "", ErrEmojiNotFound
	}
	filename, ok := safeEmojiFilename(emoji.Filename)
	if !ok {
		return nil, "", ErrEmojiNotFound
	}
	filePath := filepath.Join(s.emojiDir(), filename)
	if _, err := os.Stat(filePath); err != nil {
		return nil, "", ErrEmojiNotFound
	}
	return emoji, filePath, nil
}

// ImagePath returns the on-disk path of an emoji's image.
func (s *EmojiService) ImagePath(id string) (string, error) {
	_, filePath, err := s.emojiFile(id)
	return filePath, err
}

// StillImage returns the first frame of an animated emoji as a PNG. ok is
// false for static emojis, which are served as-is.
func (s *EmojiService) StillImage(id string) (data []byte, ok bool, err error) {
	emoji, filePath, err := s.emojiFile(id)
	if err != nil {
		return nil, false, err
	}
	if !emoji.Animated {
		return nil, false, nil
	}
	src, err := os.ReadFile(filePath)
	if err != nil {
		return nil, false, ErrEmojiNotFound
	}
	still, err := emojiStillPNG(src)
	if err != nil {
		return nil, false, fmt.Errorf("failed to read emoji: %w", err)
	}
	return still, true, nil
}

// MigrateToWebP re-encodes emojis stored before WebP (.png/.gif) as WebP.
// The new filename changes image_url, so cached copies are not reused.
// Failures are logged and skipped; the old file keeps being served. Returns
// how many emojis were converted.
func (s *EmojiService) MigrateToWebP() int {
	emojis, err := s.repo.List()
	if err != nil {
		log.Printf("emoji webp migration: failed to list emojis: %v", err)
		return 0
	}
	converted := 0
	for _, e := range emojis {
		if filepath.Ext(e.Filename) == ".webp" {
			continue
		}
		if err := s.migrateOneToWebP(e); err != nil {
			log.Printf("emoji webp migration: %s (%s): %v", e.ID, e.Filename, err)
			continue
		}
		converted++
	}
	if converted > 0 {
		s.invalidateIndex()
		log.Printf("emoji webp migration: converted %d emojis", converted)
	}
	return converted
}

func (s *EmojiService) migrateOneToWebP(e *models.CustomEmoji) error {
	oldName, ok := safeEmojiFilename(e.Filename)
	if !ok {
		return errors.New("unsafe filename")
	}
	oldPath := filepath.Join(s.emojiDir(), oldName)
	src, err := os.ReadFile(oldPath)
	if err != nil {
		return err
	}
	// Stored files were already validated and scaled on upload, so the size
	// limit does not apply here.
	if !isAllowedImageType(src) {
		return ErrEmojiInvalidType
	}
	encoded, animated, err := encodeEmojiWebP(src)
	if err != nil {
		return err
	}
	newName := e.ID + "-w.webp"
	newPath := filepath.Join(s.emojiDir(), newName)
	if err := os.WriteFile(newPath, encoded, 0644); err != nil {
		return err
	}
	if err := s.repo.UpdateFile(e.ID, newName, int64(len(encoded)), animated); err != nil {
		_ = os.Remove(newPath)
		return err
	}
	if err := os.Remove(oldPath); err != nil && !os.IsNotExist(err) {
		log.Printf("emoji webp migration: failed to remove %s: %v", oldName, err)
	}
	return nil
}

// EmojiExists reports whether a custom emoji id exists (used to validate
// "custom:<id>" references).
func (s *EmojiService) EmojiExists(id string) bool {
	idx, err := s.index()
	return err == nil && idx.byID[id] != nil
}
