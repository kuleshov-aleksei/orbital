package service

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/h2non/bimg"
	"github.com/kuleshov-aleksei/orbital/internal/service/outbound"
)

const (
	MaxAvatarSize   = 5 * 1024 * 1024
	MaxAvatarWidth  = 512
	MaxAvatarHeight = 512
	JPEGQuality     = 85

	// remoteAvatarTimeout bounds one provider picture download.
	remoteAvatarTimeout = 10 * time.Second
)

var (
	ErrFileTooLarge     = errors.New("file size exceeds 5MB limit")
	ErrInvalidFileType  = errors.New("invalid file type, only PNG and JPG are allowed")
	ErrInvalidImageData = errors.New("invalid image data")

	// ErrAvatarSourceNotAllowed: the URL is not an https Discord/Google
	// picture URL, so it is never fetched.
	ErrAvatarSourceNotAllowed = errors.New("avatar source not allowed")
	// ErrAvatarSourceGone: the provider no longer serves the picture
	// (404/403/410), e.g. a Discord avatar hash that changed since.
	ErrAvatarSourceGone = errors.New("avatar source gone")
)

// defaultAvatarHostAllowed accepts the hosts Discord and Google serve
// profile pictures from.
func defaultAvatarHostAllowed(host string) bool {
	host = strings.ToLower(host)
	return host == "cdn.discordapp.com" || strings.HasSuffix(host, ".googleusercontent.com")
}

type AvatarService struct {
	dataDir string
	client  *http.Client
	// hostAllowed decides which hosts ImportRemote may fetch from (tests
	// point it at an httptest server).
	hostAllowed func(host string) bool
}

// NewAvatarService returns the avatar service. proxy may be nil (direct);
// provider picture downloads follow the admin-set outbound proxy.
func NewAvatarService(dataDir string, proxy *outbound.Proxy) *AvatarService {
	s := &AvatarService{
		dataDir:     dataDir,
		hostAllowed: defaultAvatarHostAllowed,
	}
	s.client = &http.Client{
		Timeout:   remoteAvatarTimeout,
		Transport: &http.Transport{Proxy: proxy.Func()},
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= 3 {
				return errors.New("too many redirects")
			}
			if !s.sourceAllowed(req.URL) {
				return ErrAvatarSourceNotAllowed
			}
			return nil
		},
	}
	return s
}

type AvatarUploadResult struct {
	GUID      string
	AvatarURL string
	FilePath  string
}

func (s *AvatarService) UploadAvatar(userID string, fileData []byte, currentAvatarURL string) (*AvatarUploadResult, error) {
	if len(fileData) > MaxAvatarSize {
		return nil, ErrFileTooLarge
	}

	if !s.isValidImageType(fileData) {
		return nil, ErrInvalidFileType
	}

	imgType := bimg.DetermineImageType(fileData)
	if imgType == bimg.UNKNOWN {
		return nil, ErrInvalidImageData
	}

	result, err := s.store(fileData)
	if err != nil {
		return nil, err
	}

	if currentAvatarURL != "" {
		s.deleteOldAvatar(currentAvatarURL)
	}

	return result, nil
}

// store resizes an image to the avatar size, saves it as JPEG and returns
// its /api/avatars/ URL.
func (s *AvatarService) store(fileData []byte) (*AvatarUploadResult, error) {
	avatarGUID := uuid.New().String()

	resized, err := bimg.NewImage(fileData).Process(bimg.Options{
		Width:         MaxAvatarWidth,
		Height:        MaxAvatarHeight,
		Embed:         true,
		Type:          bimg.JPEG,
		Quality:       JPEGQuality,
		StripMetadata: true,
	})
	if err != nil {
		return nil, fmt.Errorf("failed to process image: %w", err)
	}

	avatarsDir := filepath.Join(s.dataDir, "avatars")
	if err := os.MkdirAll(avatarsDir, 0755); err != nil {
		return nil, fmt.Errorf("failed to create avatars directory: %w", err)
	}

	filename := fmt.Sprintf("%s.jpg", avatarGUID)
	filePath := filepath.Join(avatarsDir, filename)

	if err := os.WriteFile(filePath, resized, 0644); err != nil {
		return nil, fmt.Errorf("failed to save avatar: %w", err)
	}

	return &AvatarUploadResult{
		GUID:      avatarGUID,
		AvatarURL: fmt.Sprintf("/api/avatars/%s", avatarGUID),
		FilePath:  filePath,
	}, nil
}

func (s *AvatarService) sourceAllowed(u *url.URL) bool {
	return u != nil && u.Scheme == "https" && u.User == nil && s.hostAllowed(u.Hostname())
}

// googleSizeSuffix matches the size option Google appends to picture URLs
// (".../photo=s96-c").
var googleSizeSuffix = regexp.MustCompile(`=s\d+(-c)?$`)

// providerAvatarFetchURL asks the provider for a picture at our avatar size
// instead of its small default.
func providerAvatarFetchURL(u *url.URL) *url.URL {
	c := *u
	host := strings.ToLower(c.Hostname())
	switch {
	case host == "cdn.discordapp.com":
		q := c.Query()
		q.Set("size", fmt.Sprint(MaxAvatarWidth))
		c.RawQuery = q.Encode()
	case strings.HasSuffix(host, ".googleusercontent.com"):
		if googleSizeSuffix.MatchString(c.Path) {
			c.Path = googleSizeSuffix.ReplaceAllString(c.Path, fmt.Sprintf("=s%d-c", MaxAvatarWidth))
			c.RawPath = ""
		}
	}
	return &c
}

// ImportRemote downloads a Discord/Google profile picture and stores it like
// an uploaded avatar, so clients never load it from the provider.
func (s *AvatarService) ImportRemote(ctx context.Context, rawURL string) (*AvatarUploadResult, error) {
	u, err := url.Parse(rawURL)
	if err != nil || !s.sourceAllowed(u) {
		return nil, ErrAvatarSourceNotAllowed
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, providerAvatarFetchURL(u).String(), nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "image/png,image/jpeg,image/webp")
	resp, err := s.client.Do(req)
	if err != nil {
		if errors.Is(err, ErrAvatarSourceNotAllowed) {
			return nil, ErrAvatarSourceNotAllowed
		}
		return nil, fmt.Errorf("fetch avatar: %w", err)
	}
	defer func() { _ = resp.Body.Close() }()

	switch resp.StatusCode {
	case http.StatusOK:
	case http.StatusNotFound, http.StatusForbidden, http.StatusGone:
		return nil, ErrAvatarSourceGone
	default:
		return nil, fmt.Errorf("fetch avatar: status %d", resp.StatusCode)
	}

	data, err := io.ReadAll(io.LimitReader(resp.Body, MaxAvatarSize+1))
	if err != nil {
		return nil, fmt.Errorf("read avatar: %w", err)
	}
	if len(data) > MaxAvatarSize {
		return nil, ErrFileTooLarge
	}
	switch bimg.DetermineImageType(data) {
	case bimg.JPEG, bimg.PNG, bimg.WEBP:
	default:
		return nil, ErrInvalidImageData
	}
	return s.store(data)
}

func (s *AvatarService) isValidImageType(data []byte) bool {
	if len(data) < 8 {
		return false
	}

	if bytes.HasPrefix(data, []byte{0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A}) {
		return true
	}

	if bytes.HasPrefix(data, []byte{0xFF, 0xD8, 0xFF}) {
		return true
	}

	return false
}

func normalizeAvatarGUID(raw string) (string, bool) {
	if raw == "" {
		return "", false
	}
	base := filepath.Base(raw)
	if base == "" || base == "." || base == ".." {
		return "", false
	}

	if ext := filepath.Ext(base); ext != "" {
		if ext != ".jpg" {
			return "", false
		}
		base = strings.TrimSuffix(base, ext)
	}

	parsed, err := uuid.Parse(base)
	if err != nil {
		return "", false
	}
	return parsed.String(), true
}

func (s *AvatarService) deleteOldAvatar(avatarURL string) {
	guid, ok := normalizeAvatarGUID(avatarURL)
	if !ok {
		return
	}

	oldPath := filepath.Join(s.dataDir, "avatars", guid+".jpg")
	_ = os.Remove(oldPath)
}

func (s *AvatarService) GetAvatarPath(guid string) (string, error) {
	normalized, ok := normalizeAvatarGUID(guid)
	if !ok {
		return "", errors.New("invalid avatar guid")
	}

	filePath := filepath.Join(s.dataDir, "avatars", normalized+".jpg")
	if _, err := os.Stat(filePath); os.IsNotExist(err) {
		return "", errors.New("avatar not found")
	}

	return filePath, nil
}

func (s *AvatarService) DeleteAvatar(avatarURL string) error {
	if avatarURL == "" {
		return nil
	}

	guid, ok := normalizeAvatarGUID(avatarURL)
	if !ok {
		return nil
	}

	filePath := filepath.Join(s.dataDir, "avatars", guid+".jpg")
	return os.Remove(filePath)
}
