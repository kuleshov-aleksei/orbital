package handlers

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"strconv"

	"github.com/gorilla/mux"
	"github.com/kuleshov-aleksei/orbital/internal/permissions"
	"github.com/kuleshov-aleksei/orbital/internal/service"
)

// ThemeHandler serves the theme gallery, submissions, review and theme
// images (docs/specs/THEMES.md "Sharing"). Submitting and uploading need
// submit_themes; reviewing is for superadmin (routes on the superadmin
// router); asset images are public like emoji images (CSS url() cannot send
// an Authorization header; ids are random).
type ThemeHandler struct {
	themes      *service.ThemeService
	permissions *service.PermissionService
}

func NewThemeHandler(themes *service.ThemeService, ps *service.PermissionService) *ThemeHandler {
	return &ThemeHandler{themes: themes, permissions: ps}
}

func writeThemeError(w http.ResponseWriter, err error) {
	var urlErr *service.ThemeURLError
	switch {
	case errors.As(err, &urlErr):
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusUnprocessableEntity)
		_ = json.NewEncoder(w).Encode(map[string]any{"error": "Some images could not be copied", "failed_urls": urlErr.Failed})
	case errors.Is(err, service.ErrInvalidTheme), errors.Is(err, service.ErrThemeAssetInvalid):
		http.Error(w, err.Error(), http.StatusBadRequest)
	case errors.Is(err, service.ErrThemeNotFound), errors.Is(err, service.ErrThemeAssetNotFound):
		http.Error(w, "Theme not found", http.StatusNotFound)
	case errors.Is(err, service.ErrThemeForbidden):
		http.Error(w, "Not your theme", http.StatusForbidden)
	case errors.Is(err, service.ErrThemeLimit):
		http.Error(w, err.Error(), http.StatusConflict)
	case errors.Is(err, service.ErrThemeNothingPending):
		http.Error(w, err.Error(), http.StatusConflict)
	case errors.Is(err, service.ErrThemeAssetsDisabled):
		http.Error(w, err.Error(), http.StatusServiceUnavailable)
	default:
		log.Printf("[Themes] %v", err)
		http.Error(w, "Internal server error", http.StatusInternalServerError)
	}
}

type themeSubmitRequest struct {
	Definition json.RawMessage `json:"definition"`
}

func readThemeSubmit(w http.ResponseWriter, r *http.Request) ([]byte, bool) {
	r.Body = http.MaxBytesReader(w, r.Body, service.MaxThemeDefinitionBytes+4096)
	var req themeSubmitRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || len(req.Definition) == 0 {
		http.Error(w, "Expected {\"definition\": {...}}", http.StatusBadRequest)
		return nil, false
	}
	return req.Definition, true
}

// Gallery handles GET /api/themes?q=&sort=popular|new&offset=
func (h *ThemeHandler) Gallery(w http.ResponseWriter, r *http.Request) {
	offset, _ := strconv.Atoi(r.URL.Query().Get("offset"))
	list, err := h.themes.Gallery(r.URL.Query().Get("q"), r.URL.Query().Get("sort"), 30, offset)
	if err != nil {
		writeThemeError(w, err)
		return
	}
	writeJSON(w, map[string]any{"themes": list})
}

// Mine handles GET /api/themes/mine.
func (h *ThemeHandler) Mine(w http.ResponseWriter, r *http.Request) {
	sub, ok := subjectFromRequest(r)
	if !ok {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	list, err := h.themes.Mine(sub.UserID)
	if err != nil {
		writeThemeError(w, err)
		return
	}
	writeJSON(w, map[string]any{"themes": list})
}

// Get handles GET /api/themes/{id}.
func (h *ThemeHandler) Get(w http.ResponseWriter, r *http.Request) {
	sub, ok := subjectFromRequest(r)
	if !ok {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	v, err := h.themes.Get(sub.UserID, h.permissions.CanServer(sub, permissions.ManageThemes), mux.Vars(r)["id"])
	if err != nil {
		writeThemeError(w, err)
		return
	}
	writeJSON(w, v)
}

// Submit handles POST /api/themes (new theme) and PUT /api/themes/{id}
// (new version): versions with custom CSS wait for review, others are
// published at once.
func (h *ThemeHandler) Submit(w http.ResponseWriter, r *http.Request) {
	sub, ok := requireServerPerm(w, r, h.permissions, permissions.SubmitThemes)
	if !ok {
		return
	}
	raw, ok := readThemeSubmit(w, r)
	if !ok {
		return
	}
	v, err := h.themes.Submit(r.Context(), sub.UserID, mux.Vars(r)["id"], raw)
	if err != nil {
		writeThemeError(w, err)
		return
	}
	writeJSON(w, v)
}

// Delete handles DELETE /api/themes/{id} (the owner's own theme).
func (h *ThemeHandler) Delete(w http.ResponseWriter, r *http.Request) {
	sub, ok := subjectFromRequest(r)
	if !ok {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	if err := h.themes.Delete(sub.UserID, mux.Vars(r)["id"]); err != nil {
		writeThemeError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// Install handles POST /api/themes/{id}/install (a counter).
func (h *ThemeHandler) Install(w http.ResponseWriter, r *http.Request) {
	if err := h.themes.Install(mux.Vars(r)["id"]); err != nil {
		writeThemeError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// UploadAsset handles POST /api/themes/assets (multipart "image").
func (h *ThemeHandler) UploadAsset(w http.ResponseWriter, r *http.Request) {
	sub, ok := requireServerPerm(w, r, h.permissions, permissions.SubmitThemes)
	if !ok {
		return
	}
	if !h.themes.AssetsEnabled() {
		writeThemeError(w, service.ErrThemeAssetsDisabled)
		return
	}
	const maxBody = service.MaxThemeImageBytes + 64*1024
	if r.ContentLength > maxBody {
		http.Error(w, service.ErrThemeAssetInvalid.Error(), http.StatusRequestEntityTooLarge)
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxBody)
	if err := r.ParseMultipartForm(maxBody); err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			http.Error(w, service.ErrThemeAssetInvalid.Error(), http.StatusRequestEntityTooLarge)
			return
		}
		http.Error(w, "Failed to parse multipart form", http.StatusBadRequest)
		return
	}
	file, _, err := r.FormFile("image")
	if err != nil {
		http.Error(w, "No image file provided", http.StatusBadRequest)
		return
	}
	defer func() { _ = file.Close() }()
	data, err := io.ReadAll(io.LimitReader(file, service.MaxThemeImageBytes+1))
	if err != nil {
		http.Error(w, "Failed to read file", http.StatusInternalServerError)
		return
	}
	asset, err := h.themes.UploadAsset(r.Context(), sub.UserID, data, "")
	if err != nil {
		writeThemeError(w, err)
		return
	}
	writeJSON(w, asset)
}

// AssetImage handles GET /api/themes/assets/{id}: a redirect to a
// short-lived object storage URL. Public (see ThemeHandler).
func (h *ThemeHandler) AssetImage(w http.ResponseWriter, r *http.Request) {
	u, err := h.themes.AssetURL(r.Context(), mux.Vars(r)["id"])
	if err != nil {
		writeThemeError(w, err)
		return
	}
	// Cached a little shorter than the presigned URL lives.
	w.Header().Set("Cache-Control", fmt.Sprintf("private, max-age=%d", int(h.themes.AssetURLTTL().Seconds())-300))
	w.Header().Set("X-Content-Type-Options", "nosniff")
	http.Redirect(w, r, u, http.StatusFound)
}

// Pending handles GET /api/admin/themes (manage_themes): the review queue.
func (h *ThemeHandler) Pending(w http.ResponseWriter, r *http.Request) {
	if _, ok := requireServerPerm(w, r, h.permissions, permissions.ManageThemes); !ok {
		return
	}
	list, err := h.themes.PendingReview()
	if err != nil {
		writeThemeError(w, err)
		return
	}
	writeJSON(w, map[string]any{"themes": list})
}

type themeReviewRequest struct {
	Note string `json:"note"`
}

// Review returns the handler of POST /api/admin/themes/{id}/{approve|deny|takedown}.
func (h *ThemeHandler) Review(action string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sub, ok := requireServerPerm(w, r, h.permissions, permissions.ManageThemes)
		if !ok {
			return
		}
		id := mux.Vars(r)["id"]
		var req themeReviewRequest
		if r.Body != nil && r.ContentLength != 0 {
			r.Body = http.MaxBytesReader(w, r.Body, 8192)
			if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
				http.Error(w, "Invalid body", http.StatusBadRequest)
				return
			}
		}
		var (
			v   *service.ThemeView
			err error
		)
		switch action {
		case "approve":
			v, err = h.themes.Approve(sub.UserID, id)
		case "deny":
			v, err = h.themes.Deny(sub.UserID, id, req.Note, false)
		case "takedown":
			v, err = h.themes.Deny(sub.UserID, id, req.Note, true)
		default:
			http.NotFound(w, r)
			return
		}
		if err != nil {
			writeThemeError(w, err)
			return
		}
		writeJSON(w, v)
	}
}

// ImportAsset handles POST /api/themes/assets/import {"url": "https://..."}.
func (h *ThemeHandler) ImportAsset(w http.ResponseWriter, r *http.Request) {
	sub, ok := requireServerPerm(w, r, h.permissions, permissions.SubmitThemes)
	if !ok {
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 4096)
	var req struct {
		URL string `json:"url"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.URL == "" {
		http.Error(w, "Expected {\"url\": \"https://...\"}", http.StatusBadRequest)
		return
	}
	asset, err := h.themes.ImportAsset(r.Context(), sub.UserID, req.URL)
	if err != nil {
		writeThemeError(w, err)
		return
	}
	writeJSON(w, asset)
}
