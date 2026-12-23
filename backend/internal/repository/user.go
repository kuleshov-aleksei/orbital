package repository

import (
	"database/sql"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/storage"
)

// UserRepository handles database operations for users
type UserRepository struct {
	db *storage.DB
	// onChange hears about every write that may change what other members
	// see of a user (name, avatar, creation, deletion). Set once at startup.
	onChange func(userID string)
}

// SetOnChange registers the listener of member changes (the bot gateway).
// It runs on the writer's goroutine, possibly under the caller's locks, so
// it must only queue work.
func (r *UserRepository) SetOnChange(fn func(userID string)) { r.onChange = fn }

// changed reports a successful write.
func (r *UserRepository) changed(userID string, err error) error {
	if err == nil && r.onChange != nil {
		r.onChange(userID)
	}
	return err
}

// NewUserRepository creates a new user repository
func NewUserRepository(db *storage.DB) *UserRepository {
	return &UserRepository{db: db}
}

// Create inserts a new user into the database
func (r *UserRepository) Create(user *models.User) error {
	_, err := r.db.Exec(
		`INSERT INTO users (id, nickname, original_nickname, created_at, last_seen, auth_provider, provider_id, email, avatar_url, avatar_source_url, is_guest, role, password_hash, sound_pack, token_version, custom_status, custom_status_emoji, accepted_terms_at, is_bot) 
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		user.ID, user.Nickname, user.OriginalNickname, user.CreatedAt, user.LastSeen,
		user.AuthProvider, user.ProviderID, user.Email, user.AvatarURL, user.AvatarSourceURL, user.IsGuest, user.Role, user.PasswordHash, user.SoundPack, user.TokenVersion, user.CustomStatus, user.CustomStatusEmoji, user.AcceptedTermsAt, user.IsBot,
	)
	return r.changed(user.ID, err)
}

// scanUser scans a user row, handling NULL values properly
func scanUser(scanner interface {
	Scan(dest ...interface{}) error
}) (*models.User, error) {
	user := &models.User{}
	var providerID, email, avatarURL, avatarSourceURL, originalNickname, role, passwordHash, soundPack, customStatus, customStatusEmoji, typingPhrases sql.NullString
	var authProvider sql.NullString
	var isGuest sql.NullBool
	var tokenVersion sql.NullInt64
	var acceptedTermsAt, deletedAt, emailVerifiedAt sql.NullTime

	err := scanner.Scan(
		&user.ID,
		&user.Nickname,
		&originalNickname,
		&user.CreatedAt,
		&user.LastSeen,
		&authProvider,
		&providerID,
		&email,
		&avatarURL,
		&isGuest,
		&role,
		&passwordHash,
		&soundPack,
		&tokenVersion,
		&customStatus,
		&customStatusEmoji,
		&typingPhrases,
		&acceptedTermsAt,
		&deletedAt,
		&emailVerifiedAt,
		&avatarSourceURL,
		&user.IsBot,
		&user.IsOfficialBot,
	)
	if err != nil {
		return nil, err
	}

	// Convert NULL values to empty strings/booleans
	if authProvider.Valid {
		user.AuthProvider = models.AuthProvider(authProvider.String)
	} else {
		user.AuthProvider = models.AuthProviderGuest
	}
	if providerID.Valid {
		user.ProviderID = providerID.String
	}
	if email.Valid {
		user.Email = email.String
	}
	if avatarURL.Valid {
		user.AvatarURL = avatarURL.String
	}
	if avatarSourceURL.Valid {
		user.AvatarSourceURL = avatarSourceURL.String
	}
	if originalNickname.Valid {
		user.OriginalNickname = originalNickname.String
	}
	if isGuest.Valid {
		user.IsGuest = isGuest.Bool
	} else {
		user.IsGuest = true // Default to guest for old users
	}
	if role.Valid {
		user.Role = role.String
	} else {
		user.Role = models.RoleGuest // Default to guest for old users
	}
	if passwordHash.Valid {
		user.PasswordHash = passwordHash.String
	}
	if soundPack.Valid {
		user.SoundPack = soundPack.String
	} else {
		user.SoundPack = "default"
	}
	if tokenVersion.Valid {
		user.TokenVersion = tokenVersion.Int64
	}
	if customStatus.Valid {
		user.CustomStatus = customStatus.String
	}
	if customStatusEmoji.Valid {
		user.CustomStatusEmoji = customStatusEmoji.String
	}
	if typingPhrases.Valid {
		user.TypingPhrases = decodeTypingPhrases(typingPhrases.String)
	}
	if acceptedTermsAt.Valid {
		t := acceptedTermsAt.Time
		user.AcceptedTermsAt = &t
	}
	if deletedAt.Valid {
		t := deletedAt.Time
		user.DeletedAt = &t
	}
	if emailVerifiedAt.Valid {
		t := emailVerifiedAt.Time
		user.EmailVerifiedAt = &t
		user.EmailVerified = true
	}

	return user, nil
}

// GetByID retrieves a user by ID
func (r *UserRepository) GetByID(id string) (*models.User, error) {
	user, err := scanUser(r.db.QueryRow(
		`SELECT id, nickname, original_nickname, created_at, last_seen, auth_provider, provider_id, email, avatar_url, is_guest, role, password_hash, sound_pack, token_version, custom_status, custom_status_emoji, typing_phrases, accepted_terms_at, deleted_at, email_verified_at, avatar_source_url, is_bot, EXISTS(SELECT 1 FROM bots b WHERE b.user_id = users.id AND b.official = 1) 
		 FROM users WHERE id = ?`,
		id,
	))

	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}

	return user, nil
}

// GetByProviderID retrieves a user by OAuth provider and provider ID
func (r *UserRepository) GetByProviderID(provider string, providerID string) (*models.User, error) {
	if providerID == "" {
		return nil, nil
	}

	user, err := scanUser(r.db.QueryRow(
		`SELECT id, nickname, original_nickname, created_at, last_seen, auth_provider, provider_id, email, avatar_url, is_guest, role, password_hash, sound_pack, token_version, custom_status, custom_status_emoji, typing_phrases, accepted_terms_at, deleted_at, email_verified_at, avatar_source_url, is_bot, EXISTS(SELECT 1 FROM bots b WHERE b.user_id = users.id AND b.official = 1) 
		 FROM users WHERE auth_provider = ? AND provider_id = ?`,
		provider, providerID,
	))

	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}

	return user, nil
}

// Update updates a user's information
func (r *UserRepository) Update(user *models.User) error {
	_, err := r.db.Exec(
		// A changed email is no longer verified.
		`UPDATE users SET nickname = ?, original_nickname = ?, last_seen = ?,
		        email_verified_at = CASE WHEN LOWER(COALESCE(email, '')) = LOWER(?) THEN email_verified_at ELSE NULL END,
		        email = ?, avatar_url = ?, avatar_source_url = ? WHERE id = ?`,
		user.Nickname, user.OriginalNickname, user.LastSeen, user.Email, user.Email, user.AvatarURL, user.AvatarSourceURL, user.ID,
	)
	return r.changed(user.ID, err)
}

// UpdateAvatarURL sets a custom (uploaded) avatar. It clears
// avatar_source_url, so later OAuth sign-ins leave the avatar alone.
func (r *UserRepository) UpdateAvatarURL(userID string, avatarURL string) error {
	_, err := r.db.Exec(
		`UPDATE users SET avatar_url = ?, avatar_source_url = '' WHERE id = ?`,
		avatarURL, userID,
	)
	return r.changed(userID, err)
}

// SetCachedAvatar stores a provider picture cached on our server: avatarURL
// is the local /api/avatars/ URL, sourceURL the Discord/Google URL it was
// downloaded from. Both empty clears the avatar.
func (r *UserRepository) SetCachedAvatar(userID, avatarURL, sourceURL string) error {
	_, err := r.db.Exec(
		`UPDATE users SET avatar_url = ?, avatar_source_url = ? WHERE id = ?`,
		avatarURL, sourceURL, userID,
	)
	return r.changed(userID, err)
}

// ExternalAvatar is a user whose avatar_url still points at another site.
type ExternalAvatar struct {
	UserID    string
	AvatarURL string
}

// ListExternalAvatars returns live users whose avatar_url is a remote
// http(s) URL (provider pictures stored before they were cached locally).
func (r *UserRepository) ListExternalAvatars() ([]ExternalAvatar, error) {
	rows, err := r.db.Query(
		`SELECT id, avatar_url FROM users
		  WHERE deleted_at IS NULL AND (avatar_url LIKE 'http://%' OR avatar_url LIKE 'https://%')`,
	)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	var out []ExternalAvatar
	for rows.Next() {
		var a ExternalAvatar
		if err := rows.Scan(&a.UserID, &a.AvatarURL); err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

// UpdateLastSeen updates only the last_seen timestamp
func (r *UserRepository) UpdateLastSeen(id string, lastSeen time.Time) error {
	_, err := r.db.Exec(
		`UPDATE users SET last_seen = ? WHERE id = ?`,
		lastSeen, id,
	)
	return err
}

// UpdateNickname updates only the nickname and last_seen timestamp
func (r *UserRepository) UpdateNickname(id string, nickname string, lastSeen time.Time) error {
	_, err := r.db.Exec(
		`UPDATE users SET nickname = ?, last_seen = ? WHERE id = ?`,
		nickname, lastSeen, id,
	)
	return r.changed(id, err)
}

// DeletedNickname is the name a deleted account's tombstone row carries.
const DeletedNickname = "Deleted user"

// DeletedBotNickname is the name a deleted bot's tombstone row carries.
const DeletedBotNickname = "Deleted bot"

// eraseStatements remove a user's personal rows. Every table keyed by a
// user id belongs here unless its rows must outlive the account (call stats
// in user_sessions, uploads, badge definitions), which keep the tombstone id.
var eraseStatements = []string{
	`DELETE FROM auth_sessions WHERE user_id = ?`,
	`DELETE FROM push_devices WHERE user_id = ?`,
	`DELETE FROM user_roles WHERE user_id = ?`,
	`DELETE FROM user_color_roles WHERE user_id = ?`,
	`DELETE FROM user_badges WHERE user_id = ?`,
	`DELETE FROM permission_overwrites WHERE subject_type = 'user' AND subject_id = ?`,
	`DELETE FROM text_read_state WHERE user_id = ?`,
	`DELETE FROM text_notify_settings WHERE user_id = ?`,
	`DELETE FROM chat_reminders WHERE user_id = ?`,
	`DELETE FROM qr_login_challenges WHERE approved_by_user_id = ?`,
	`DELETE FROM debug_logs WHERE user_id = ?`,
	`DELETE FROM email_tokens WHERE user_id = ?`,
	`DELETE FROM email_log WHERE user_id = ?`,
	`DELETE FROM ny2026_unlocks WHERE user_id = ?`,
	`DELETE FROM ny2026_ornaments WHERE tree_owner_id = ?`,
	`DELETE FROM ny2026_ornaments WHERE placed_by = ?`,
	`DELETE FROM wrapped_stats WHERE user_id = ?`,
	`DELETE FROM user_aliases WHERE owner_id = ?`,
	`DELETE FROM user_aliases WHERE target_id = ?`,
	`DELETE FROM user_blocks WHERE blocker_id = ?`,
	`DELETE FROM user_blocks WHERE blocked_id = ?`,
	// Themes and their images; the S3 objects are removed by the caller
	// (service.AccountService.Erase) before this runs.
	`DELETE FROM themes WHERE owner_id = ?`,
	`DELETE FROM theme_assets WHERE owner_id = ?`,
	// dm_rooms is kept on purpose: the other member keeps the conversation
	// (Privacy Policy, direct messages).

	// Bots: for a bot account, its bots row, its slash commands, its
	// managed role (with the role's overwrites) and a pending transfer. For
	// any account: transfers offered to it. Bots the user owns are erased
	// one by one before this (service.AccountService.Erase).
	`DELETE FROM permission_overwrites WHERE subject_type = 'role' AND subject_id IN (SELECT id FROM roles WHERE managed_by = ?)`,
	`DELETE FROM user_color_roles WHERE role_id IN (SELECT id FROM roles WHERE managed_by = ?)`,
	`DELETE FROM roles WHERE managed_by = ?`,
	`DELETE FROM bots WHERE user_id = ?`,
	`DELETE FROM bot_commands WHERE bot_id = ?`,
	`DELETE FROM bot_ownership_transfers WHERE bot_id = ?`,
	`DELETE FROM bot_ownership_transfers WHERE to_id = ?`,
}

// Erase turns the user into an anonymous tombstone: the row and its id stay
// (messages, call history and uploads still point at it), everything
// personal is cleared and the user's personal rows in other tables are
// deleted. Debug log files and attachments are removed by the caller
// (service.AccountService.Erase) before this runs.
func (r *UserRepository) Erase(id string, now time.Time) error {
	return r.changed(id, r.db.Transaction(func(tx *sql.Tx) error {
		for _, stmt := range eraseStatements {
			if _, err := tx.Exec(stmt, id); err != nil {
				return err
			}
		}
		// original_nickname = NULL frees the (original_nickname, auth_provider)
		// unique index, so the name can be registered again.
		_, err := tx.Exec(
			`UPDATE users SET deleted_at = ?, nickname = CASE WHEN is_bot = 1 THEN ? ELSE ? END, original_nickname = NULL, email = NULL,
			        provider_id = NULL, auth_provider = ?, password_hash = NULL, avatar_url = NULL, avatar_source_url = '',
			        custom_status = '', custom_status_emoji = '', typing_phrases = '', accepted_terms_at = NULL, email_verified_at = NULL,
			        role = ?, is_guest = 0, sound_pack = 'default', token_version = token_version + 1
			  WHERE id = ?`,
			now, DeletedBotNickname, DeletedNickname, models.AuthProviderDeleted, models.RoleUser, id,
		)
		return err
	}))
}

// GetAll retrieves all users from the database (deleted accounts excluded)
func (r *UserRepository) GetAll() ([]*models.User, error) {
	rows, err := r.db.Query(`SELECT id, nickname, original_nickname, created_at, last_seen, auth_provider, provider_id, email, avatar_url, is_guest, role, password_hash, sound_pack, token_version, custom_status, custom_status_emoji, typing_phrases, accepted_terms_at, deleted_at, email_verified_at, avatar_source_url, is_bot, EXISTS(SELECT 1 FROM bots b WHERE b.user_id = users.id AND b.official = 1) FROM users WHERE deleted_at IS NULL`)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()

	var users []*models.User
	for rows.Next() {
		user, err := scanUser(rows)
		if err != nil {
			return nil, err
		}
		users = append(users, user)
	}

	return users, rows.Err()
}

// UpdateRole updates a user's role
func (r *UserRepository) UpdateRole(userID string, role string) error {
	_, err := r.db.Exec(
		`UPDATE users SET role = ? WHERE id = ?`,
		role, userID,
	)
	return err
}

// IncrementTokenVersion invalidates every JWT issued for the user.
func (r *UserRepository) IncrementTokenVersion(userID string) error {
	_, err := r.db.Exec(
		`UPDATE users SET token_version = token_version + 1 WHERE id = ?`,
		userID,
	)
	return err
}

// SetEmailVerifiedAt records that the user proved they own their email.
func (r *UserRepository) SetEmailVerifiedAt(userID string, at time.Time) error {
	_, err := r.db.Exec(`UPDATE users SET email_verified_at = ? WHERE id = ?`, at, userID)
	return err
}

// ErrEmailTaken means another live password account already uses the email
// (idx_users_password_email).
var ErrEmailTaken = errors.New("email already in use")

// SetEmail changes the account email. verifiedAt nil leaves it unverified.
func (r *UserRepository) SetEmail(userID, email string, verifiedAt *time.Time) error {
	_, err := r.db.Exec(`UPDATE users SET email = ?, email_verified_at = ? WHERE id = ?`, email, verifiedAt, userID)
	if err != nil && strings.Contains(err.Error(), "UNIQUE constraint failed") {
		return ErrEmailTaken
	}
	return err
}

// SetAcceptedTermsAt records when the user accepted the Terms of Service and
// Privacy Policy. NULL means they have not accepted the current documents.
func (r *UserRepository) SetAcceptedTermsAt(userID string, at time.Time) error {
	_, err := r.db.Exec(
		`UPDATE users SET accepted_terms_at = ? WHERE id = ?`,
		at, userID,
	)
	return err
}

// HasSuperAdmin checks if any super_admin exists in the system
func (r *UserRepository) HasSuperAdmin() (bool, error) {
	var count int
	err := r.db.QueryRow(
		`SELECT COUNT(*) FROM users WHERE role = ?`,
		models.RoleSuperAdmin,
	).Scan(&count)
	if err != nil {
		return false, err
	}
	return count > 0, nil
}

// GetGuestIDs returns the IDs of all guest users (used before bulk deletion
// so related data can be purged).
func (r *UserRepository) GetGuestIDs() ([]string, error) {
	rows, err := r.db.Query(`SELECT id FROM users WHERE is_guest = 1`)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()

	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

// GetByEmail retrieves a user by email
func (r *UserRepository) GetByEmail(email string, authProvider *models.AuthProvider) (*models.User, error) {
	if email == "" {
		return nil, nil
	}

	var query string
	var args []interface{}

	if authProvider != nil {
		query = `SELECT id, nickname, original_nickname, created_at, last_seen, auth_provider, provider_id, email, avatar_url, is_guest, role, password_hash, sound_pack, token_version, custom_status, custom_status_emoji, typing_phrases, accepted_terms_at, deleted_at, email_verified_at, avatar_source_url, is_bot, EXISTS(SELECT 1 FROM bots b WHERE b.user_id = users.id AND b.official = 1) 
		 FROM users WHERE LOWER(email) = LOWER(?) AND auth_provider = ?`
		args = []interface{}{email, *authProvider}
	} else {
		query = `SELECT id, nickname, original_nickname, created_at, last_seen, auth_provider, provider_id, email, avatar_url, is_guest, role, password_hash, sound_pack, token_version, custom_status, custom_status_emoji, typing_phrases, accepted_terms_at, deleted_at, email_verified_at, avatar_source_url, is_bot, EXISTS(SELECT 1 FROM bots b WHERE b.user_id = users.id AND b.official = 1) 
		 FROM users WHERE LOWER(email) = LOWER(?)`
		args = []interface{}{email}
	}

	user, err := scanUser(r.db.QueryRow(query, args...))

	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}

	return user, nil
}

// GetByOriginalNickname retrieves a user by original_nickname (immutable login key)
func (r *UserRepository) GetByOriginalNickname(originalNickname string, authProvider *models.AuthProvider) (*models.User, error) {
	if originalNickname == "" {
		return nil, nil
	}

	var query string
	var args []interface{}

	if authProvider != nil {
		query = `SELECT id, nickname, original_nickname, created_at, last_seen, auth_provider, provider_id, email, avatar_url, is_guest, role, password_hash, sound_pack, token_version, custom_status, custom_status_emoji, typing_phrases, accepted_terms_at, deleted_at, email_verified_at, avatar_source_url, is_bot, EXISTS(SELECT 1 FROM bots b WHERE b.user_id = users.id AND b.official = 1) 
		 FROM users WHERE LOWER(original_nickname) = LOWER(?) AND auth_provider = ?`
		args = []interface{}{originalNickname, *authProvider}
	} else {
		query = `SELECT id, nickname, original_nickname, created_at, last_seen, auth_provider, provider_id, email, avatar_url, is_guest, role, password_hash, sound_pack, token_version, custom_status, custom_status_emoji, typing_phrases, accepted_terms_at, deleted_at, email_verified_at, avatar_source_url, is_bot, EXISTS(SELECT 1 FROM bots b WHERE b.user_id = users.id AND b.official = 1) 
		 FROM users WHERE LOWER(original_nickname) = LOWER(?)`
		args = []interface{}{originalNickname}
	}

	user, err := scanUser(r.db.QueryRow(query, args...))

	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}

	return user, nil
}

// EmailExists checks if an email is already registered (for password auth users)
func (r *UserRepository) EmailExists(email string) (bool, error) {
	if email == "" {
		return false, nil
	}

	var count int
	err := r.db.QueryRow(
		`SELECT COUNT(*) FROM users WHERE LOWER(email) = LOWER(?) AND auth_provider = ?`,
		email, models.AuthProviderPassword,
	).Scan(&count)
	if err != nil {
		return false, err
	}
	return count > 0, nil
}

// OriginalNicknameExists checks if an original_nickname is already taken by password/guest users
func (r *UserRepository) OriginalNicknameExists(nickname string) (bool, error) {
	if nickname == "" {
		return false, nil
	}

	var count int
	err := r.db.QueryRow(
		`SELECT COUNT(*) FROM users WHERE LOWER(original_nickname) = LOWER(?) AND auth_provider IN (?, ?)`,
		nickname, models.AuthProviderPassword, models.AuthProviderGuest,
	).Scan(&count)
	if err != nil {
		return false, err
	}
	return count > 0, nil
}

// UpdatePasswordHash updates the password hash for a user
func (r *UserRepository) UpdatePasswordHash(userID string, passwordHash string) error {
	_, err := r.db.Exec(
		`UPDATE users SET password_hash = ? WHERE id = ?`,
		passwordHash, userID,
	)
	return err
}

// UpdateSoundPack updates the sound pack preference for a user
func (r *UserRepository) UpdateSoundPack(userID string, soundPack string) error {
	if soundPack == "" {
		soundPack = "default"
	}
	_, err := r.db.Exec(
		`UPDATE users SET sound_pack = ? WHERE id = ?`,
		soundPack, userID,
	)
	return err
}

// UpdateCustomStatus updates the custom status text and emoji for a user
func (r *UserRepository) UpdateCustomStatus(userID string, customStatus string, emoji string) error {
	_, err := r.db.Exec(
		`UPDATE users SET custom_status = ?, custom_status_emoji = ? WHERE id = ?`,
		customStatus, emoji, userID,
	)
	return err
}

// UpdateTypingPhrases replaces the typing indicator phrases for a user
// (stored as a JSON array; empty clears them).
func (r *UserRepository) UpdateTypingPhrases(userID string, phrases []string) error {
	encoded := ""
	if len(phrases) > 0 {
		b, err := json.Marshal(phrases)
		if err != nil {
			return err
		}
		encoded = string(b)
	}
	_, err := r.db.Exec(`UPDATE users SET typing_phrases = ? WHERE id = ?`, encoded, userID)
	return err
}

// decodeTypingPhrases reads the stored JSON array; anything unreadable means none.
func decodeTypingPhrases(s string) []string {
	if s == "" {
		return nil
	}
	var phrases []string
	if err := json.Unmarshal([]byte(s), &phrases); err != nil || len(phrases) == 0 {
		return nil
	}
	return phrases
}
