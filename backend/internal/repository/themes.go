package repository

import (
	"database/sql"
	"errors"
	"strings"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/storage"
)

// ThemeRepository stores user themes and their images (docs/specs/THEMES.md).
type ThemeRepository struct {
	db *storage.DB
}

// themeLikeEscaper escapes LIKE wildcards in gallery searches.
var themeLikeEscaper = strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`)

func NewThemeRepository(db *storage.DB) *ThemeRepository {
	return &ThemeRepository{db: db}
}

const themeColumns = `id, owner_id, name, description, definition, pending, version, has_css, base,
	review, review_note, reviewed_by, reviewed_at, installs, created_at, updated_at, submitted_at`

func scanTheme(row rowScanner) (*models.Theme, error) {
	t := &models.Theme{}
	var reviewedAt sql.NullInt64
	if err := row.Scan(&t.ID, &t.OwnerID, &t.Name, &t.Description, &t.Definition, &t.Pending, &t.Version,
		&t.HasCSS, &t.Base, &t.Review, &t.ReviewNote, &t.ReviewedBy, &reviewedAt, &t.Installs,
		&t.CreatedAt, &t.UpdatedAt, &t.SubmittedAt); err != nil {
		return nil, err
	}
	if reviewedAt.Valid {
		v := reviewedAt.Int64
		t.ReviewedAt = &v
	}
	return t, nil
}

func (r *ThemeRepository) queryThemes(query string, args ...any) ([]*models.Theme, error) {
	rows, err := r.db.Query(`SELECT `+themeColumns+` FROM themes `+query, args...)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	var out []*models.Theme
	for rows.Next() {
		t, err := scanTheme(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

// Get returns a theme or nil.
func (r *ThemeRepository) Get(id string) (*models.Theme, error) {
	t, err := scanTheme(r.db.QueryRow(`SELECT `+themeColumns+` FROM themes WHERE id = ?`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return t, err
}

// Save inserts or replaces a theme.
func (r *ThemeRepository) Save(t *models.Theme) error {
	var reviewedAt any
	if t.ReviewedAt != nil {
		reviewedAt = *t.ReviewedAt
	}
	_, err := r.db.Exec(`INSERT INTO themes (`+themeColumns+`)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(id) DO UPDATE SET
			name = excluded.name, description = excluded.description, definition = excluded.definition,
			pending = excluded.pending, version = excluded.version, has_css = excluded.has_css,
			base = excluded.base, review = excluded.review, review_note = excluded.review_note,
			reviewed_by = excluded.reviewed_by, reviewed_at = excluded.reviewed_at,
			updated_at = excluded.updated_at, submitted_at = excluded.submitted_at`,
		t.ID, t.OwnerID, t.Name, t.Description, t.Definition, t.Pending, t.Version, t.HasCSS, t.Base,
		t.Review, t.ReviewNote, t.ReviewedBy, reviewedAt, t.Installs, t.CreatedAt, t.UpdatedAt, t.SubmittedAt)
	return err
}

// Delete removes a theme.
func (r *ThemeRepository) Delete(id string) error {
	_, err := r.db.Exec(`DELETE FROM themes WHERE id = ?`, id)
	return err
}

// ListPublished pages through the gallery, most installed first ("popular")
// or newest first. q matches name and description.
func (r *ThemeRepository) ListPublished(q, sort string, limit, offset int) ([]*models.Theme, error) {
	where := `WHERE definition != ''`
	var args []any
	if q = strings.TrimSpace(q); q != "" {
		where += ` AND (name LIKE ? ESCAPE '\' OR description LIKE ? ESCAPE '\')`
		like := "%" + themeLikeEscaper.Replace(q) + "%"
		args = append(args, like, like)
	}
	order := ` ORDER BY installs DESC, updated_at DESC, id`
	if sort == "new" {
		order = ` ORDER BY updated_at DESC, id`
	}
	args = append(args, limit, offset)
	return r.queryThemes(where+order+` LIMIT ? OFFSET ?`, args...)
}

// ListByOwner returns a user's themes, newest first.
func (r *ThemeRepository) ListByOwner(ownerID string) ([]*models.Theme, error) {
	return r.queryThemes(`WHERE owner_id = ? ORDER BY updated_at DESC, id`, ownerID)
}

// ListPending returns submissions waiting for review, oldest first.
func (r *ThemeRepository) ListPending() ([]*models.Theme, error) {
	return r.queryThemes(`WHERE review = ? ORDER BY submitted_at, id`, models.ThemeReviewPending)
}

// ListAll returns every theme (asset references).
func (r *ThemeRepository) ListAll() ([]*models.Theme, error) {
	return r.queryThemes(`ORDER BY id`)
}

// CountByOwner counts a user's themes and those waiting for review.
func (r *ThemeRepository) CountByOwner(ownerID string) (total, pending int, err error) {
	err = r.db.QueryRow(`SELECT COUNT(*), COALESCE(SUM(CASE WHEN review = ? THEN 1 ELSE 0 END), 0)
		FROM themes WHERE owner_id = ?`, models.ThemeReviewPending, ownerID).Scan(&total, &pending)
	return total, pending, err
}

// AddInstall counts one more install of a published theme.
func (r *ThemeRepository) AddInstall(id string) error {
	_, err := r.db.Exec(`UPDATE themes SET installs = installs + 1 WHERE id = ? AND definition != ''`, id)
	return err
}

// Assets

const themeAssetColumns = `id, owner_id, s3_key, content_type, width, height, bytes, source_url, created_at`

func scanThemeAsset(row rowScanner) (*models.ThemeAsset, error) {
	a := &models.ThemeAsset{}
	err := row.Scan(&a.ID, &a.OwnerID, &a.Key, &a.ContentType, &a.Width, &a.Height, &a.Bytes, &a.SourceURL, &a.CreatedAt)
	return a, err
}

// SaveAsset inserts an asset.
func (r *ThemeRepository) SaveAsset(a *models.ThemeAsset) error {
	_, err := r.db.Exec(`INSERT INTO theme_assets (`+themeAssetColumns+`) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		a.ID, a.OwnerID, a.Key, a.ContentType, a.Width, a.Height, a.Bytes, a.SourceURL, a.CreatedAt)
	return err
}

// GetAsset returns an asset or nil.
func (r *ThemeRepository) GetAsset(id string) (*models.ThemeAsset, error) {
	a, err := scanThemeAsset(r.db.QueryRow(`SELECT `+themeAssetColumns+` FROM theme_assets WHERE id = ?`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return a, err
}

// AssetsByOwner returns a user's assets, oldest first.
func (r *ThemeRepository) AssetsByOwner(ownerID string) ([]*models.ThemeAsset, error) {
	rows, err := r.db.Query(`SELECT `+themeAssetColumns+` FROM theme_assets WHERE owner_id = ? ORDER BY created_at, id`, ownerID)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	var out []*models.ThemeAsset
	for rows.Next() {
		a, err := scanThemeAsset(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

// DeleteAsset removes an asset row.
func (r *ThemeRepository) DeleteAsset(id string) error {
	_, err := r.db.Exec(`DELETE FROM theme_assets WHERE id = ?`, id)
	return err
}
