package models

import (
	"time"
)

// AuthProvider represents the authentication provider type
type AuthProvider string

const (
	AuthProviderGuest    AuthProvider = "guest"
	AuthProviderDiscord  AuthProvider = "discord"
	AuthProviderGoogle   AuthProvider = "google"
	AuthProviderPassword AuthProvider = "password"
	// AuthProviderDeleted marks the tombstone of a deleted account; no login
	// path matches it.
	AuthProviderDeleted AuthProvider = "deleted"
	// AuthProviderBot marks a bot account. It never
	// signs in: bots authenticate to the bot API with their own token.
	AuthProviderBot AuthProvider = "bot"
)

// Account kind constants stored in users.role. Authorization beyond "is the
// owner" uses RBAC roles (see internal/permissions and PermissionService).
// The legacy "admin" value was migrated to the "Admin" RBAC role in v34.
const (
	RoleGuest      = "guest"
	RoleUser       = "user"
	RoleSuperAdmin = "super_admin" // the single owner; bypasses all permissions
)

// User represents a user in the system
type User struct {
	ID                string       `json:"id"`
	Nickname          string       `json:"nickname"`
	OriginalNickname  string       `json:"original_nickname,omitempty"` // Immutable login key
	Status            string       `json:"status"`                      // online, away, dnd
	IsSpeaking        bool         `json:"is_speaking"`
	IsMuted           bool         `json:"is_muted"`
	IsDeafened        bool         `json:"is_deafened"`
	SoundPack         string       `json:"sound_pack"`               // Sound pack preference
	CustomStatus      string       `json:"custom_status"`            // User-set status text shown on profile popup
	CustomStatusEmoji string       `json:"custom_status_emoji"`      // Emoji reference shown next to the status (see handlers.validateStatusEmoji)
	TypingPhrases     []string     `json:"typing_phrases,omitempty"` // "{name} ..." templates for the typing indicator
	CreatedAt         time.Time    `json:"created_at"`
	LastSeen          time.Time    `json:"last_seen"`
	AuthProvider      AuthProvider `json:"auth_provider"`
	ProviderID        string       `json:"provider_id,omitempty"`
	Email             string       `json:"email,omitempty"`
	AvatarURL         string       `json:"avatar_url,omitempty"`
	// Provider (Discord/Google) URL the cached avatar was downloaded from;
	// empty when the avatar is a custom upload or there is none.
	AvatarSourceURL string `json:"-"`
	IsGuest         bool   `json:"is_guest"`
	Role            string `json:"role"` // guest, user, super_admin (owner)
	PasswordHash    string `json:"-"`    // Never exposed to frontend
	TokenVersion    int64  `json:"-"`    // Bumped to revoke all issued tokens
	// When the user accepted the Terms of Service and Privacy Policy; nil
	// until they do (accounts created before the documents existed, or after
	// an operator resets it to ask everyone to accept new versions).
	AcceptedTermsAt *time.Time `json:"accepted_terms_at"`
	// When the account was deleted. The row stays as an anonymous tombstone
	// so stored content (messages, call stats, uploads) keeps a valid id;
	// GetAll and every login lookup skip it (repository.UserRepository.Erase).
	DeletedAt *time.Time `json:"-"`
	// When the user proved they own Email (verification link or a password
	// reset). nil for unverified and OAuth/guest accounts.
	EmailVerifiedAt *time.Time `json:"-"`
	EmailVerified   bool       `json:"email_verified"`
	// IsBot marks a bot account: no JWT, no session,
	// no voice; it acts only through the bot API.
	IsBot bool `json:"is_bot,omitempty"`
	// IsOfficialBot is bots.official, read with the user (never written
	// through the users table): the checkmark in the BOT badge.
	IsOfficialBot bool `json:"is_official_bot,omitempty"`
}

// EmailLogEntry is one sent (or failed) email, as shown to super admins.
// Body never contains a live token (service/mail redacts it).
type EmailLogEntry struct {
	ID        int64     `json:"id"`
	UserID    string    `json:"user_id,omitempty"`
	To        string    `json:"to"`
	Purpose   string    `json:"purpose"`
	Subject   string    `json:"subject"`
	Body      string    `json:"body"`
	Status    string    `json:"status"`
	Error     string    `json:"error,omitempty"`
	CreatedAt time.Time `json:"created_at"`
}

// PublicUser represents a user with limited public information
// Used for global user list to avoid exposing sensitive data
type PublicUser struct {
	ID                string   `json:"id"`
	Nickname          string   `json:"nickname"`
	AvatarURL         string   `json:"avatar_url,omitempty"`
	Role              string   `json:"role"`
	IsOnline          bool     `json:"is_online"`
	SoundPack         string   `json:"sound_pack,omitempty"`
	CustomStatus      string   `json:"custom_status,omitempty"`
	CustomStatusEmoji string   `json:"custom_status_emoji,omitempty"`
	TypingPhrases     []string `json:"typing_phrases,omitempty"`
	// Status is "away" for an online user with no active session (hidden or
	// idle everywhere); omitted otherwise.
	Status string `json:"status,omitempty"`
	// Mobile is true for an online user whose every session is the mobile
	// app (see websocket/presence.go); omitted otherwise.
	Mobile    bool      `json:"mobile,omitempty"`
	CreatedAt time.Time `json:"created_at"`
	// IsBot shows the BOT badge.
	IsBot bool `json:"is_bot,omitempty"`
	// IsOfficialBot adds the checkmark to it.
	IsOfficialBot bool `json:"is_official_bot,omitempty"`
}

// NewPublicUser builds the public projection of a user.
// Keep every public broadcast going through here so all fields stay in sync.
func NewPublicUser(user *User, isOnline bool) PublicUser {
	soundPack := user.SoundPack
	if soundPack == "" {
		soundPack = "default"
	}
	return PublicUser{
		ID:                user.ID,
		Nickname:          user.Nickname,
		AvatarURL:         user.AvatarURL,
		Role:              user.Role,
		IsOnline:          isOnline,
		SoundPack:         soundPack,
		CustomStatus:      user.CustomStatus,
		CustomStatusEmoji: user.CustomStatusEmoji,
		TypingPhrases:     user.TypingPhrases,
		CreatedAt:         user.CreatedAt,
		IsBot:             user.IsBot,
		IsOfficialBot:     user.IsOfficialBot,
	}
}

// Room represents a voice room
// Room types. Text channels are persistent chat (no voice, no join).
const (
	RoomTypeVoice   = "voice"
	RoomTypeSpatial = "spatial_audio"
	RoomTypeText    = "text"
	// RoomTypeDM is a direct message between two users: a text chat room
	// that is never listed with channels and that only its two members can
	// see (service.DirectMessageService). Never valid for the room API.
	RoomTypeDM = "dm"
)

// ValidRoomType reports whether t is a known room type.
func ValidRoomType(t string) bool {
	return t == RoomTypeVoice || t == RoomTypeSpatial || t == RoomTypeText
}

type Room struct {
	ID        string    `json:"id"`
	Name      string    `json:"name"`
	OwnerID   string    `json:"owner_id"`
	MaxUsers  int       `json:"max_users"`
	Type      string    `json:"type"`
	UserCount int       `json:"user_count"`
	CreatedAt time.Time `json:"created_at"`
	Category  string    `json:"category"`
	SortOrder int       `json:"sort_order"`
	World     string    `json:"world"`
	// PermissionsSynced means the room inherits its category's permission
	// overwrites instead of using its own (Discord "sync permissions").
	PermissionsSynced bool `json:"permissions_synced"`
}

// IsText reports whether the room is a text channel.
func (r *Room) IsText() bool { return r != nil && r.Type == RoomTypeText }

// IsDM reports whether the room is a direct message.
func (r *Room) IsDM() bool { return r != nil && r.Type == RoomTypeDM }

// HasChat reports whether the room has persistent text chat (a text
// channel or a direct message).
func (r *Room) HasChat() bool { return r.IsText() || r.IsDM() }

// RoomMember represents a user in a room
type RoomMember struct {
	RoomID             string    `json:"room_id"`
	UserID             string    `json:"user_id"`
	JoinedAt           time.Time `json:"joined_at"`
	Role               string    `json:"role"` // member, admin, owner
	IsSpeaking         bool      `json:"is_speaking"`
	IsMuted            bool      `json:"is_muted"`
	IsDeafened         bool      `json:"is_deafened"`
	IsScreenSharing    bool      `json:"is_screen_sharing"`
	IsCameraEnabled    bool      `json:"is_camera_enabled"`
	ScreenShareQuality string    `json:"screen_share_quality"`
	LastPingTime       time.Time `json:"-"` // Not exposed to frontend, used for timeout detection
}

// WebSocketMessage represents a WebSocket message
type WebSocketMessage struct {
	Type string      `json:"type"`
	Data interface{} `json:"data"`
}

// UserMediaState is the full presence snapshot (mute/deafen/screen share/camera)
// of a user in a room. The room member is the single source of truth for it.
type UserMediaState struct {
	UserID          string `json:"user_id"`
	RoomID          string `json:"room_id"`
	IsMuted         bool   `json:"is_muted"`
	IsDeafened      bool   `json:"is_deafened"`
	IsScreenSharing bool   `json:"is_screen_sharing"`
	IsCameraEnabled bool   `json:"is_camera_enabled"`
}

// UpdateMediaStateRequest is a full media state snapshot sent by a client
type UpdateMediaStateRequest struct {
	RoomID          string `json:"room_id"`
	IsMuted         bool   `json:"is_muted"`
	IsDeafened      bool   `json:"is_deafened"`
	IsScreenSharing bool   `json:"is_screen_sharing"`
	IsCameraEnabled bool   `json:"is_camera_enabled"`
}

// CreateRoomRequest represents a request to create a room
type CreateRoomRequest struct {
	Name     string `json:"name"`
	Category string `json:"category"`
	// CategoryID picks an existing category by id instead of Category's
	// name (which creates the category when missing).
	CategoryID string `json:"category_id,omitempty"`
	MaxUsers   int    `json:"max_users"`
	Type       string `json:"type"`
	World      string `json:"world,omitempty"`
}

// UpdateRoomRequest represents a request to update a room
type UpdateRoomRequest struct {
	Name     string `json:"name,omitempty"`
	Category string `json:"category,omitempty"`
	MaxUsers int    `json:"max_users,omitempty"`
	Type     string `json:"type,omitempty"`
	World    string `json:"world,omitempty"`
}

// JoinRoomRequest represents a request to join a room
type JoinRoomRequest struct {
	RoomID     string `json:"room_id"`
	UserID     string `json:"user_id"`
	Nickname   string `json:"nickname"`
	DeviceInfo string `json:"device_info,omitempty"`
	// MediaState is the client's current mute/deafen/screen/camera state at join
	// time, so the member never starts with stale defaults. Optional for older clients.
	MediaState *UpdateMediaStateRequest `json:"media_state,omitempty"`
}

// ICECandidate represents WebRTC ICE candidate
type ICECandidate struct {
	UserID    string                 `json:"user_id"`
	Candidate map[string]interface{} `json:"candidate"`
}

// RoomUser represents a user in a room with member-specific information
type RoomUser struct {
	ID                 string    `json:"id"`
	Nickname           string    `json:"nickname"`
	Status             string    `json:"status"` // online, away, dnd
	IsSpeaking         bool      `json:"is_speaking"`
	IsMuted            bool      `json:"is_muted"`
	IsDeafened         bool      `json:"is_deafened"`
	IsScreenSharing    bool      `json:"is_screen_sharing"`
	IsCameraEnabled    bool      `json:"is_camera_enabled"`
	ScreenShareQuality string    `json:"screen_share_quality,omitempty"`
	SoundPack          string    `json:"sound_pack,omitempty"`
	CreatedAt          time.Time `json:"created_at"`
	LastSeen           time.Time `json:"last_seen"`
	JoinedAt           time.Time `json:"joined_at"` // When user joined this room
	Role               string    `json:"role"`      // member, admin, owner
}

// SDPMessage represents WebRTC SDP offer/answer
type SDPMessage struct {
	UserID string                 `json:"user_id"`
	SDP    map[string]interface{} `json:"sdp"`
	Type   string                 `json:"type"` // offer, answer
}

// RoomPreview represents a room with limited user information for preview
type RoomPreview struct {
	ID           string            `json:"id"`
	Name         string            `json:"name"`
	OwnerID      string            `json:"owner_id"`
	MaxUsers     int               `json:"max_users"`
	Type         string            `json:"type"`
	UserCount    int               `json:"user_count"`
	CreatedAt    time.Time         `json:"created_at"`
	Category     string            `json:"category"`
	CategoryName string            `json:"category_name"`
	SortOrder    int               `json:"sort_order"`
	World        string            `json:"world"`
	Users        []RoomPreviewUser `json:"users"`
	// PermissionsSynced mirrors Room.PermissionsSynced.
	PermissionsSynced bool `json:"permissions_synced"`
}

// RoomPreviewUser represents limited user information for room preview
type RoomPreviewUser struct {
	ID              string `json:"id"`
	Nickname        string `json:"nickname"`
	Role            string `json:"role"`
	IsMuted         bool   `json:"is_muted"`
	IsDeafened      bool   `json:"is_deafened"`
	IsSpeaking      bool   `json:"is_speaking"`
	IsScreenSharing bool   `json:"is_screen_sharing"`
	IsCameraEnabled bool   `json:"is_camera_enabled"`
	SoundPack       string `json:"sound_pack,omitempty"`
}

// NicknameChangeRequest represents a request to change a user's nickname
type NicknameChangeRequest struct {
	UserID   string `json:"user_id"`
	Nickname string `json:"nickname"`
}

// System role keys
const (
	SystemRoleEveryone = "everyone"
	SystemRoleGuest    = "guest"
	// SystemRoleOwner is held implicitly by the super admin. Only its name and
	// colour are meaningful; the owner bypasses every permission check.
	SystemRoleOwner = "owner"
)

// OwnerRolePosition keeps the Owner role above every custom role.
const OwnerRolePosition = 1 << 30

// Permission overwrite target/subject types
const (
	OverwriteTargetRoom     = "room"
	OverwriteTargetCategory = "category"
	OverwriteSubjectRole    = "role"
	OverwriteSubjectUser    = "user"
)

// Role is a Discord-style role with a permission bitfield.
type Role struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Color       string `json:"color"`
	Position    int    `json:"position"`
	Permissions uint64 `json:"permissions"`
	// DenyPermissions revokes bits granted by lower roles. Roles apply from
	// lowest to highest position (Guest right above @everyone), so a higher
	// role's allow/deny wins. Always 0 for @everyone.
	DenyPermissions uint64 `json:"deny_permissions"`
	SystemKey       string `json:"system_key,omitempty"`
	// ManagedBy is the bot user id whose permissions this role holds.
	// A managed role can't be deleted, renamed,
	// assigned or have its permissions edited through the roles API.
	ManagedBy string    `json:"managed_by,omitempty"`
	CreatedAt time.Time `json:"created_at"`
}

// PermissionOverwrite is an allow/deny pair for a role or user on a room or category.
type PermissionOverwrite struct {
	TargetType  string `json:"target_type"`
	TargetID    string `json:"target_id"`
	SubjectType string `json:"subject_type"`
	SubjectID   string `json:"subject_id"`
	Allow       uint64 `json:"allow"`
	Deny        uint64 `json:"deny"`
}

// Category represents a room category
type Category struct {
	ID        string    `json:"id"`
	Name      string    `json:"name"`
	CreatedAt time.Time `json:"created_at"`
	SortOrder int       `json:"sort_order"`
}

// CreateCategoryRequest represents a request to create a new category
type CreateCategoryRequest struct {
	Name string `json:"name"`
}

// RenameCategoryRequest represents a request to rename a category
type RenameCategoryRequest struct {
	Name string `json:"name"`
}

// DeleteCategoryRequest represents a request to delete a category
type DeleteCategoryRequest struct {
	DeleteRooms      bool   `json:"delete_rooms"`
	TargetCategoryID string `json:"target_category_id,omitempty"`
}

// JWTClaims represents the claims stored in a JWT token
type JWTClaims struct {
	UserID       string       `json:"user_id"`
	Nickname     string       `json:"nickname"`
	AuthProvider AuthProvider `json:"auth_provider"`
	Email        string       `json:"email,omitempty"`
	AvatarURL    string       `json:"avatar_url,omitempty"`
	IsGuest      bool         `json:"is_guest"`
	Role         string       `json:"role"`
	TokenVersion int64        `json:"token_version"`
	// SessionID is the auth_sessions row the token belongs to ("sid" claim).
	// Empty for legacy tokens issued before per-device sessions existed.
	SessionID string `json:"sid,omitempty"`
}

// AuthSession is one signed-in device (auth_sessions row).
type AuthSession struct {
	ID           string    `json:"id"`
	UserID       string    `json:"-"`
	CreatedAt    time.Time `json:"created_at"`
	LastActiveAt time.Time `json:"last_active_at"`
	ExpiresAt    time.Time `json:"expires_at"`
	UserAgent    string    `json:"-"`
	Client       string    `json:"-"`
	IP           string    `json:"ip"`
}

// AuthSessionInfo is an AuthSession as listed in Settings → Security.
type AuthSessionInfo struct {
	AuthSession
	Platform   string `json:"platform"` // "web" | "desktop" | "android"
	DeviceName string `json:"device_name"`
	Current    bool   `json:"current"`
}

// AuthResponse represents the response after successful authentication
type AuthResponse struct {
	Token     string    `json:"token"`
	User      User      `json:"user"`
	ExpiresAt time.Time `json:"expires_at"`
}

// OAuthUserInfo represents user information from OAuth providers
type OAuthUserInfo struct {
	ID        string       `json:"id"`
	Nickname  string       `json:"nickname"`
	Email     string       `json:"email,omitempty"`
	AvatarURL string       `json:"avatar_url,omitempty"`
	Provider  AuthProvider `json:"provider"`
}

// RegisterRequest represents a request to register a new user with password
type RegisterRequest struct {
	Email    string `json:"email"`
	Nickname string `json:"nickname"`
	Password string `json:"password"`
	// AcceptedTerms records the registration form's Terms/Privacy checkbox.
	AcceptedTerms bool `json:"accepted_terms"`
}

// GuestLoginRequest is the optional body of POST /api/auth/guest.
type GuestLoginRequest struct {
	AcceptedTerms bool `json:"accepted_terms"`
}

// LoginRequest represents a request to login with email or nickname and password
type LoginRequest struct {
	Login    string `json:"login"` // Can be email or nickname
	Password string `json:"password"`
}

// LoginResponse represents the response after successful password login
type LoginResponse struct {
	Token     string    `json:"token"`
	User      User      `json:"user"`
	ExpiresAt time.Time `json:"expires_at"`
}

// QR login challenge statuses
const (
	QRLoginChallengePending  = "pending"
	QRLoginChallengeApproved = "approved"
	QRLoginChallengeConsumed = "consumed"
	QRLoginChallengeExpired  = "expired"
)

// QRLoginChallenge is a single-use device-linking handshake. The new device
// holds an ephemeral keypair whose public half is stored here; the approving
// device seals the fresh session token to that key so the server only ever
// relays ciphertext.
type QRLoginChallenge struct {
	ID               string     `json:"id"`
	PublicKey        string     `json:"public_key"`
	DeviceName       string     `json:"device_name"`
	DeviceInfo       string     `json:"device_info,omitempty"`
	Status           string     `json:"status"`
	ApprovedByUserID string     `json:"approved_by_user_id,omitempty"`
	SealedPayload    string     `json:"sealed_payload,omitempty"`
	CreatedAt        time.Time  `json:"created_at"`
	ExpiresAt        time.Time  `json:"expires_at"`
	ConsumedAt       *time.Time `json:"consumed_at,omitempty"`
}

// CreateQRChallengeRequest is sent by the new (unauthenticated) device
type CreateQRChallengeRequest struct {
	PublicKey  string `json:"public_key"`
	DeviceName string `json:"device_name"`
	DeviceInfo string `json:"device_info"`
}

// CreateQRChallengeResponse returns the public challenge id for the QR code
type CreateQRChallengeResponse struct {
	ChallengeID string    `json:"challenge_id"`
	ExpiresAt   time.Time `json:"expires_at"`
}

// ApproveQRChallengeRequest is sent by the logged-in device that scanned the QR
type ApproveQRChallengeRequest struct {
	ChallengeID string `json:"challenge_id"`
	PublicKey   string `json:"public_key"`
}

// ClaimQRChallengeRequest is sent by the new device while polling for approval
type ClaimQRChallengeRequest struct {
	ChallengeID string `json:"challenge_id"`
}

// ClaimQRChallengeResponse carries the poll outcome; the sealed payload is
// only present once the challenge was approved
type ClaimQRChallengeResponse struct {
	Status        string    `json:"status"`
	SealedPayload string    `json:"sealed_payload,omitempty"`
	ExpiresAt     time.Time `json:"expires_at"`
}

// DebugLog represents a debug log entry
type DebugLog struct {
	ID          int64     `json:"id"`
	UserID      string    `json:"user_id"`
	Username    string    `json:"username"`
	Version     string    `json:"version"`
	SystemInfo  string    `json:"system_info"`
	CreatedAt   time.Time `json:"created_at"`
	LogFilename string    `json:"log_filename"`
	FileSize    int64     `json:"file_size"`
}

// DebugLogUploadRequest represents a request to upload debug logs
type DebugLogUploadRequest struct {
	UserID     string `json:"user_id"`
	Username   string `json:"username"`
	Version    string `json:"version"`
	SystemInfo string `json:"system_info"`
	Logs       string `json:"logs"`
}

// RequestLogsMessage is sent by a super admin to request logs from a target user
type RequestLogsMessage struct {
	TargetUserID string `json:"target_user_id"`
}

// RequestLogsCommand is sent by the server to a user whose logs were requested
type RequestLogsCommand struct {
	RequestID string `json:"request_id"`
}

// UpdateSoundPackRequest represents a request to update user's sound pack preference
type UpdateSoundPackRequest struct {
	SoundPack string `json:"sound_pack"`
}

// MaxCustomStatusLength is the maximum number of characters (runes) in a custom status
const MaxCustomStatusLength = 128

// UpdateCustomStatusRequest represents a request to update user's custom status text
type UpdateCustomStatusRequest struct {
	CustomStatus      string `json:"custom_status"`
	CustomStatusEmoji string `json:"custom_status_emoji"`
}

// CustomStatusResponse is returned by the custom status endpoint and broadcast over WebSocket
type CustomStatusResponse struct {
	UserID            string `json:"user_id,omitempty"`
	CustomStatus      string `json:"custom_status"`
	CustomStatusEmoji string `json:"custom_status_emoji"`
}

// Typing indicator phrases: templates such as "{name} is smashing the keyboard".
const (
	TypingPhraseNameToken = "{name}"
	MaxTypingPhrases      = 5
	MaxTypingPhraseLength = 80 // runes, {name} included
)

// UpdateTypingPhrasesRequest replaces the current user's typing phrases.
type UpdateTypingPhrasesRequest struct {
	TypingPhrases []string `json:"typing_phrases"`
}

// TypingPhrasesResponse is returned by the typing phrases endpoint and broadcast over WebSocket.
type TypingPhrasesResponse struct {
	UserID        string   `json:"user_id,omitempty"`
	TypingPhrases []string `json:"typing_phrases"`
}

// ChatMessage represents a chat message in a room
type ChatMessage struct {
	ID       string    `json:"id"`
	SenderID string    `json:"sender_id"`
	Content  string    `json:"content"`
	SentAt   time.Time `json:"sent_at"`
}

// SendChatMessageRequest represents a request to send a chat message
type SendChatMessageRequest struct {
	Content string `json:"content"`
}

// Stats models for remote stats collection (admin feature)

// PerPairObservation is a single stats sample for one track from one observed user
type PerPairObservation struct {
	TrackType  string  `json:"track_type"` // "mic", "webcam", "screen_share", "screen_share_audio"
	Jitter     float64 `json:"jitter"`
	PacketLoss float64 `json:"packet_loss"`
	Bitrate    float64 `json:"bitrate"`
	Codec      string  `json:"codec,omitempty"`
	Resolution string  `json:"resolution,omitempty"`
	FPS        float64 `json:"fps,omitempty"`
	Timestamp  int64   `json:"timestamp"`
}

// ClientStatsBatch is a batch of per-pair observations sent from a client
type ClientStatsBatch struct {
	RoomID       string                          `json:"room_id"`
	ReporterID   string                          `json:"reporter_id"`
	Timestamp    int64                           `json:"timestamp"`
	RTT          float64                         `json:"rtt"`
	Observations map[string][]PerPairObservation `json:"observations"` // observedUserId -> samples
}

// EnableStatsCommand is sent from server to client to enable reporting
type EnableStatsCommand struct {
	RoomID     string `json:"room_id"`
	Action     string `json:"action"`
	IntervalMs int    `json:"interval_ms,omitempty"`
}

// RoomStatsMessage is sent from server to admin with aggregated stats
type RoomStatsMessage struct {
	RoomID  string                      `json:"room_id"`
	Reports map[string]ClientStatsBatch `json:"reports"` // reporter_id -> latest batch
}

// StatsStatus represents the current state of stats collection for a room
type StatsStatus struct {
	RoomID  string `json:"room_id"`
	Enabled bool   `json:"enabled"`
}

// UserSession represents one call session (1 row per user per call)
type UserSession struct {
	ID         int64     `json:"id"`
	UserID     string    `json:"user_id"`
	RoomID     string    `json:"room_id"`
	FirstSeen  time.Time `json:"first_seen"`
	LastSeen   time.Time `json:"last_seen"`
	Platform   string    `json:"platform"`    // "web" | "electron" | "unknown"
	SystemName string    `json:"system_name"` // browser name (web) or OS name (electron)
	AppVersion string    `json:"app_version"` // app version reported by the client
	DeviceInfo string    `json:"device_info"` // raw system info JSON for future processing
}

// AnalyticsNode is a single node in a sankey distribution
type AnalyticsNode struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

// AnalyticsLink is a weighted edge between two sankey nodes
type AnalyticsLink struct {
	Source string  `json:"source"`
	Target string  `json:"target"`
	Value  float64 `json:"value"`
}

// SankeyDistribution is a pre-calculated two-level sankey structure
type SankeyDistribution struct {
	Nodes []AnalyticsNode `json:"nodes"`
	Links []AnalyticsLink `json:"links"`
}

// DailyTimeEntry holds the total call time for a single calendar day (UTC)
type DailyTimeEntry struct {
	Date    string  `json:"date"`    // "2024-01-15"
	Seconds float64 `json:"seconds"` // total call time in seconds for this day
}

// DailyTimeDistribution is a list of daily time entries
type DailyTimeDistribution struct {
	Entries []DailyTimeEntry `json:"entries"`
}

// PlatformStat aggregates usage statistics for one platform/system combination
type PlatformStat struct {
	Platform        string    `json:"platform"`
	SystemName      string    `json:"system_name"`
	Users           int64     `json:"users"`
	Sessions        int64     `json:"sessions"`
	DurationSeconds int64     `json:"duration_seconds"`
	FirstSeen       time.Time `json:"first_seen"`
	LastSeen        time.Time `json:"last_seen"`
}

// VersionStat aggregates how many users run a given Electron app version,
// based on each user's most recent Electron session. Users holds the
// nicknames (capped) of the users counted towards this version.
type VersionStat struct {
	Version   string    `json:"version"`
	UserCount int64     `json:"user_count"`
	LastUsed  time.Time `json:"last_used"`
	Users     []string  `json:"users"`
}

// AnalyticsReport contains pre-calculated usage data for the admin frontend
type AnalyticsReport struct {
	GeneratedAt          time.Time             `json:"generated_at"`
	TotalUsers           int64                 `json:"total_users"`
	TotalSessions        int64                 `json:"total_sessions"`
	TotalDurationSeconds int64                 `json:"total_duration_seconds"`
	BothPlatformsUsers   int64                 `json:"both_platforms_users"`
	UsersSankey          SankeyDistribution    `json:"users_sankey"`
	TimeSankey           SankeyDistribution    `json:"time_sankey"`
	DailyTimeSankey      DailyTimeDistribution `json:"daily_time_sankey"`
	Platforms            []PlatformStat        `json:"platforms"`
	ElectronVersions     []VersionStat         `json:"electron_versions"`
}
