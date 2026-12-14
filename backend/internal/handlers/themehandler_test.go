package handlers

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gorilla/mux"
	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/permissions"
	"github.com/kuleshov-aleksei/orbital/internal/repository"
	"github.com/kuleshov-aleksei/orbital/internal/service"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatmedia"
)

// fakeImageFetcher serves a PNG for known URLs.
type fakeImageFetcher struct {
	images map[string][]byte
	calls  []string
}

func (f *fakeImageFetcher) FetchImage(_ context.Context, u string) ([]byte, error) {
	f.calls = append(f.calls, u)
	if data, ok := f.images[u]; ok {
		return data, nil
	}
	return nil, errors.New("status 404")
}

type themeFixture struct {
	*rbacFixture
	h     *ThemeHandler
	svc   *service.ThemeService
	fetch *fakeImageFetcher
	store *chatmedia.MemoryStore
}

func newThemeFixture(t *testing.T, withStorage bool) *themeFixture {
	t.Helper()
	f := &themeFixture{rbacFixture: newRBACFixture(t), fetch: &fakeImageFetcher{images: map[string][]byte{}}}
	var media chatmedia.MediaStore
	if withStorage {
		f.store = chatmedia.NewMemoryStore()
		media = f.store
	}
	f.svc = service.NewThemeService(repository.NewThemeRepository(f.db), media, f.fetch)
	f.h = NewThemeHandler(f.svc, f.ps)
	return f
}

func themeBody(name, css string) map[string]any {
	def := map[string]any{"schema": 1, "name": name, "base": "dark", "tokens": map[string]string{"accent": "#ff0000"}}
	if css != "" {
		def["css"] = css
	}
	return map[string]any{"definition": def}
}

func decodeTheme(t *testing.T, rec *httptest.ResponseRecorder) map[string]any {
	t.Helper()
	var v map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &v); err != nil {
		t.Fatalf("decode %q: %v", rec.Body.String(), err)
	}
	return v
}

func (f *themeFixture) submit(t *testing.T, as, name string) string {
	t.Helper()
	rec := f.do(t, as, f.h.Submit, http.MethodPost, nil, themeBody(name, ""))
	if rec.Code != http.StatusOK {
		t.Fatalf("submit as %s: %d %s", as, rec.Code, rec.Body.String())
	}
	return decodeTheme(t, rec)["id"].(string)
}

func (f *themeFixture) galleryNames(t *testing.T) []string {
	t.Helper()
	rec := f.do(t, "user", f.h.Gallery, http.MethodGet, nil, nil)
	var out struct {
		Themes []struct {
			Definition struct {
				Name string `json:"name"`
				CSS  string `json:"css"`
			} `json:"definition"`
		} `json:"themes"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	names := []string{}
	for _, th := range out.Themes {
		if th.Definition.CSS != "" {
			t.Fatalf("gallery list leaks CSS")
		}
		names = append(names, th.Definition.Name)
	}
	return names
}

func TestThemeSubmitDeniedForGuest(t *testing.T) {
	f := newThemeFixture(t, true)
	if rec := f.do(t, "guest", f.h.Submit, http.MethodPost, nil, themeBody("Mine", "")); rec.Code != http.StatusForbidden {
		t.Fatalf("guest submit: %d, want 403", rec.Code)
	}
}

func TestThemeSubmitDeniedWithoutPermission(t *testing.T) {
	f := newThemeFixture(t, true)
	everyone := uint64(permissions.DefaultEveryone &^ permissions.SubmitThemes)
	if _, err := f.ps.UpdateRole(f.ownerSub, models.SystemRoleEveryone, service.RoleInput{Permissions: &everyone}); err != nil {
		t.Fatal(err)
	}
	if rec := f.do(t, "user", f.h.Submit, http.MethodPost, nil, themeBody("Mine", "")); rec.Code != http.StatusForbidden {
		t.Fatalf("submit without submit_themes: %d, want 403", rec.Code)
	}
	if rec := f.do(t, "user", f.h.ImportAsset, http.MethodPost, nil, map[string]string{"url": "https://cdn.example.org/a.png"}); rec.Code != http.StatusForbidden {
		t.Fatalf("import without submit_themes: %d, want 403", rec.Code)
	}
}

func TestThemeReviewFlow(t *testing.T) {
	f := newThemeFixture(t, true)
	id := f.submit(t, "user", "Sunset")

	// Pending: invisible to others and not in the gallery.
	if rec := f.do(t, "mod", f.h.Get, http.MethodGet, map[string]string{"id": id}, nil); rec.Code != http.StatusNotFound {
		t.Fatalf("other user sees a pending theme: %d", rec.Code)
	}
	if names := f.galleryNames(t); len(names) != 0 {
		t.Fatalf("gallery before approval: %v", names)
	}
	// Only the super admin reviews.
	for _, as := range []string{"user", "mod"} {
		if rec := f.do(t, as, f.h.Review("approve"), http.MethodPost, map[string]string{"id": id}, nil); rec.Code != http.StatusForbidden {
			t.Fatalf("approve as %s: %d, want 403", as, rec.Code)
		}
	}
	if rec := f.do(t, "owner", f.h.Review("approve"), http.MethodPost, map[string]string{"id": id}, nil); rec.Code != http.StatusOK {
		t.Fatalf("approve: %d %s", rec.Code, rec.Body.String())
	}
	if names := f.galleryNames(t); len(names) != 1 || names[0] != "Sunset" {
		t.Fatalf("gallery after approval: %v", names)
	}

	// A new version waits for review; the approved one stays live.
	rec := f.do(t, "user", f.h.Submit, http.MethodPut, map[string]string{"id": id}, themeBody("Sunset v2", ""))
	if rec.Code != http.StatusOK {
		t.Fatalf("resubmit: %d %s", rec.Code, rec.Body.String())
	}
	if names := f.galleryNames(t); len(names) != 1 || names[0] != "Sunset" {
		t.Fatalf("gallery during review of v2: %v", names)
	}
	// Someone else's theme: no new versions, no deleting.
	if rec := f.do(t, "mod", f.h.Submit, http.MethodPut, map[string]string{"id": id}, themeBody("Hijack", "")); rec.Code != http.StatusForbidden {
		t.Fatalf("resubmit by another user: %d, want 403", rec.Code)
	}
	if rec := f.do(t, "mod", f.h.Delete, http.MethodDelete, map[string]string{"id": id}, nil); rec.Code != http.StatusForbidden {
		t.Fatalf("delete by another user: %d, want 403", rec.Code)
	}

	// Denied with a note: the owner sees it, the live version is untouched.
	rec = f.do(t, "owner", f.h.Review("deny"), http.MethodPost, map[string]string{"id": id}, map[string]string{"note": "Text is unreadable"})
	if rec.Code != http.StatusOK {
		t.Fatalf("deny: %d %s", rec.Code, rec.Body.String())
	}
	mine := f.do(t, "user", f.h.Mine, http.MethodGet, nil, nil)
	if !strings.Contains(mine.Body.String(), `"review":"denied"`) || !strings.Contains(mine.Body.String(), "Text is unreadable") {
		t.Fatalf("owner does not see the denial: %s", mine.Body.String())
	}
	if names := f.galleryNames(t); len(names) != 1 {
		t.Fatalf("denying v2 removed v1: %v", names)
	}

	// Take-down unpublishes.
	if rec := f.do(t, "owner", f.h.Review("takedown"), http.MethodPost, map[string]string{"id": id}, map[string]string{"note": "Removed"}); rec.Code != http.StatusOK {
		t.Fatalf("takedown: %d", rec.Code)
	}
	if names := f.galleryNames(t); len(names) != 0 {
		t.Fatalf("gallery after take-down: %v", names)
	}
	if rec := f.do(t, "user", f.h.Delete, http.MethodDelete, map[string]string{"id": id}, nil); rec.Code != http.StatusNoContent {
		t.Fatalf("owner delete: %d", rec.Code)
	}
}

func TestThemeSubmitRejectsBadCSS(t *testing.T) {
	f := newThemeFixture(t, true)
	for _, css := range []string{
		`@import "https://evil.test/x.css";`,
		`body { background: url(http://evil.test/p.png) }`,
		`body { background: image-set("https://evil.test/a.png" 1x) }`,
		`:root { --x: url(/api/avatars/a.png) }`,
	} {
		rec := f.do(t, "user", f.h.Submit, http.MethodPost, nil, themeBody("Bad", css))
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("css %q: %d, want 400", css, rec.Code)
		}
	}
}

func TestThemeSubmitRehostsExternalImages(t *testing.T) {
	f := newThemeFixture(t, true)
	ext := "https://cdn.example.org/bg.png"
	f.fetch.images[ext] = testPNG(t, 8, 8)
	rec := f.do(t, "user", f.h.Submit, http.MethodPost, nil, themeBody("Pic", `.orb-app { background: url("`+ext+`") }`))
	if rec.Code != http.StatusOK {
		t.Fatalf("submit: %d %s", rec.Code, rec.Body.String())
	}
	pending := decodeTheme(t, rec)["pending_definition"].(map[string]any)["css"].(string)
	if strings.Contains(pending, "cdn.example.org") || !strings.Contains(pending, "/api/themes/assets/") {
		t.Fatalf("external URL kept: %s", pending)
	}
	// The review queue shows where the image came from.
	queue := f.do(t, "owner", f.h.Pending, http.MethodGet, nil, nil)
	if !strings.Contains(queue.Body.String(), ext) {
		t.Fatalf("review queue lacks the source URL: %s", queue.Body.String())
	}

	// An image that cannot be fetched fails the submission with the URL.
	rec = f.do(t, "user", f.h.Submit, http.MethodPost, nil, themeBody("Missing", `.orb-app { background: url(https://cdn.example.org/gone.png) }`))
	if rec.Code != http.StatusUnprocessableEntity || !strings.Contains(rec.Body.String(), "gone.png") {
		t.Fatalf("missing image: %d %s", rec.Code, rec.Body.String())
	}
}

func uploadRequest(t *testing.T, claims *models.JWTClaims, data []byte) *http.Request {
	t.Helper()
	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	part, _ := mw.CreateFormFile("image", "bg.png")
	_, _ = part.Write(data)
	_ = mw.Close()
	req := httptest.NewRequest(http.MethodPost, "/api/themes/assets", &buf)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	return req.WithContext(context.WithValue(req.Context(), userContextKey, claims))
}

func TestThemeAssetUploadAndRedirect(t *testing.T) {
	f := newThemeFixture(t, true)
	rec := httptest.NewRecorder()
	f.h.UploadAsset(rec, uploadRequest(t, f.claims["user"], testPNG(t, 8, 8)))
	if rec.Code != http.StatusOK {
		t.Fatalf("upload: %d %s", rec.Code, rec.Body.String())
	}
	id := decodeTheme(t, rec)["id"].(string)

	// Public: no claims needed (CSS url() sends no Authorization).
	req := mux.SetURLVars(httptest.NewRequest(http.MethodGet, "/api/themes/assets/"+id, nil), map[string]string{"id": id})
	rec = httptest.NewRecorder()
	f.h.AssetImage(rec, req)
	if rec.Code != http.StatusFound || !strings.HasPrefix(rec.Header().Get("Location"), "memory://themes/") {
		t.Fatalf("asset redirect: %d %q", rec.Code, rec.Header().Get("Location"))
	}

	// Not an image.
	rec = httptest.NewRecorder()
	f.h.UploadAsset(rec, uploadRequest(t, f.claims["user"], []byte("<svg onload=alert(1)>")))
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("non-image upload: %d, want 400", rec.Code)
	}
	// Guests cannot upload.
	rec = httptest.NewRecorder()
	f.h.UploadAsset(rec, uploadRequest(t, f.claims["guest"], testPNG(t, 8, 8)))
	if rec.Code != http.StatusForbidden {
		t.Fatalf("guest upload: %d, want 403", rec.Code)
	}
}

func TestThemeAssetsNeedObjectStorage(t *testing.T) {
	f := newThemeFixture(t, false)
	rec := httptest.NewRecorder()
	f.h.UploadAsset(rec, uploadRequest(t, f.claims["user"], testPNG(t, 8, 8)))
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("upload without S3: %d, want 503", rec.Code)
	}
}

func TestThemeLimits(t *testing.T) {
	f := newThemeFixture(t, true)
	for i := 0; i < service.MaxPendingThemesPerUser; i++ {
		f.submit(t, "user", "T")
	}
	if rec := f.do(t, "user", f.h.Submit, http.MethodPost, nil, themeBody("One too many", "")); rec.Code != http.StatusConflict {
		t.Fatalf("pending limit: %d, want 409", rec.Code)
	}
}
