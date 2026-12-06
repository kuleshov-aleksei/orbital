package models

import "time"

// Christmas 2026 seasonal update (service/ny2026). Removed at sunset.

// NY2026Unlock is one opened advent calendar cell and the toy it granted.
type NY2026Unlock struct {
	Day      int       `json:"day"`
	ToyID    string    `json:"toy_id"`
	OpenedAt time.Time `json:"opened_at"`
}

// NY2026Ornament is a toy one user placed on another user's tree. X and Y
// are fractions (0..1) of the tree image box, Rotation is in degrees, Scale
// multiplies the default toy size.
type NY2026Ornament struct {
	ID        string    `json:"id"`
	PlacedBy  string    `json:"placed_by"`
	ToyID     string    `json:"toy_id"`
	X         float64   `json:"x"`
	Y         float64   `json:"y"`
	Rotation  float64   `json:"rotation"`
	Scale     float64   `json:"scale"`
	UpdatedAt time.Time `json:"updated_at"`
}

// NY2026OrnamentInput is one toy in a "save my toys on this tree" request.
type NY2026OrnamentInput struct {
	ToyID    string  `json:"toy_id"`
	X        float64 `json:"x"`
	Y        float64 `json:"y"`
	Rotation float64 `json:"rotation"`
	// Scale is optional; 0 (missing) means 1.
	Scale float64 `json:"scale"`
}

// NY2026SaveOrnamentsRequest replaces all of the caller's toys on one tree.
type NY2026SaveOrnamentsRequest struct {
	Ornaments []NY2026OrnamentInput `json:"ornaments"`
}
