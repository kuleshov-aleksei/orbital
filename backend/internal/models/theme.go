package models

// Theme review states (docs/specs/THEMES.md "Sharing").
const (
	// ThemeReviewNone: nothing waiting; the live version (if any) is current.
	ThemeReviewNone = ""
	// ThemeReviewPending: a submitted version waits for a super admin.
	ThemeReviewPending = "pending"
	// ThemeReviewDenied: the last submission (or the live version, when taken
	// down) was refused; ReviewNote says why.
	ThemeReviewDenied = "denied"
)

// Theme is a user theme on the server. Definition is the published
// (approved) version, empty until the first approval or after a take-down;
// Pending is the submitted version waiting for review. Both are JSON
// ThemeDefinitions (service/themedef.go) with external URLs already
// re-hosted as theme assets.
type Theme struct {
	ID          string `json:"id"`
	OwnerID     string `json:"owner_id"`
	Name        string `json:"name"`
	Description string `json:"description"`
	Definition  string `json:"-"`
	Pending     string `json:"-"`
	// Version counts approvals; clients compare it to offer updates.
	Version    int    `json:"version"`
	HasCSS     bool   `json:"has_css"`
	Base       string `json:"base"`
	Review     string `json:"review"`
	ReviewNote string `json:"review_note"`
	ReviewedBy string `json:"-"`
	ReviewedAt *int64 `json:"reviewed_at,omitempty"`
	Installs   int    `json:"installs"`
	CreatedAt  int64  `json:"created_at"`
	UpdatedAt  int64  `json:"updated_at"`
	// SubmittedAt is when the current pending version was sent.
	SubmittedAt int64 `json:"submitted_at"`
}

// Published reports whether the theme is in the gallery.
func (t *Theme) Published() bool { return t.Definition != "" }

// ThemeAsset is an image in object storage used by themes (backgrounds,
// url() in custom CSS). SourceURL is the external URL it was copied from at
// submit time, shown to reviewers; empty for uploads.
type ThemeAsset struct {
	ID          string `json:"id"`
	OwnerID     string `json:"owner_id"`
	Key         string `json:"-"`
	ContentType string `json:"content_type"`
	Width       int    `json:"width"`
	Height      int    `json:"height"`
	Bytes       int64  `json:"bytes"`
	SourceURL   string `json:"source_url,omitempty"`
	CreatedAt   int64  `json:"created_at"`
}
