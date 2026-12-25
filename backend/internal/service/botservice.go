package service

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"fmt"
	"log"
	"net/url"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/permissions"
	"github.com/kuleshov-aleksei/orbital/internal/repository"
)

// Bot errors. Handlers map them to HTTP statuses.
var (
	ErrBotNotFound  = errors.New("bot not found")
	ErrBotForbidden = errors.New("not your bot")
	ErrBotInvalid   = errors.New("invalid bot request")
	ErrBotConflict  = errors.New("bot state does not allow this")
	// ErrBotAuth: wrong, malformed or revoked bot token.
	ErrBotAuth = errors.New("invalid bot token")
)

func botInvalid(msg string) error  { return fmt.Errorf("%w: %s", ErrBotInvalid, msg) }
func botConflict(msg string) error { return fmt.Errorf("%w: %s", ErrBotConflict, msg) }

// Bot field limits.
const (
	BotNameMinRunes        = 2
	BotNameMaxRunes        = 32
	BotDescriptionMaxRunes = 400
	BotURLMaxLen           = 500
)

// BotView is a bot as its owner and the superadmin see it.
type BotView struct {
	ID                   string              `json:"id"`
	Name                 string              `json:"name"`
	AvatarURL            string              `json:"avatar_url,omitempty"`
	Description          string              `json:"description"`
	PrivacyURL           string              `json:"privacy_url"`
	TosURL               string              `json:"tos_url"`
	OwnerID              string              `json:"owner_id"`
	OwnerName            string              `json:"owner_name,omitempty"`
	Status               string              `json:"status"`
	StatusReason         string              `json:"status_reason,omitempty"`
	ReviewedAt           *time.Time          `json:"reviewed_at,omitempty"`
	Permissions          uint64              `json:"permissions"`
	RequestedPermissions uint64              `json:"requested_permissions"`
	Intents              []string            `json:"intents"`
	RequestedIntents     []string            `json:"requested_intents"`
	RoleID               string              `json:"role_id,omitempty"`
	TokenCreatedAt       time.Time           `json:"token_created_at"`
	LastOnlineAt         *time.Time          `json:"last_online_at,omitempty"`
	Online               bool                `json:"online"`
	Official             bool                `json:"official"`
	CreatedAt            time.Time           `json:"created_at"`
	Transfer             *models.BotTransfer `json:"transfer,omitempty"`
}

// BotInput is the owner's create/edit request. Permissions and Intents are
// the whole set the owner wants: anything removed applies at once, anything
// added waits for the superadmin.
type BotInput struct {
	Name        *string
	Description *string
	PrivacyURL  *string
	TosURL      *string
	Permissions *uint64
	Intents     *[]string
}

// BotReview is what the superadmin grants. nil fields mean "what was
// requested" (approve) or "unchanged" (direct edit).
type BotReview struct {
	Permissions *uint64
	Intents     *[]string
	Reason      string
}

// Close codes the gateway sends when the service ends a bot's connection.
// Kept here so the service decides them.
const (
	BotCloseNotApproved      = 4002
	BotCloseSuspended        = 4003
	BotCloseInvalidIntents   = 4004
	BotCloseTokenRegenerated = 4011
	BotCloseDeleted          = 4012
)

// BotService owns the bot lifecycle: creation, editing, tokens, the superadmin's review, ownership transfers and deletion.
type BotService struct {
	repo   *repository.BotRepository
	users  *repository.UserRepository
	perms  *PermissionService
	avatar *AvatarService
	now    func() time.Time

	// mu serializes read-modify-writes of bots (few, rare mutations).
	mu sync.Mutex

	erase       func(userID string) error
	isOnline    func(userID string) bool
	isConnected func(botID string) bool

	hooksMu sync.RWMutex
	// kick ends a bot's gateway connection with a close code.
	kick []func(botID string, code int, reason string)
	// accessChanged: approved permissions or intents changed.
	accessChanged []func(botID string)
	// notify sends a WebSocket event to a user's sessions.
	notify func(userID, eventType string, data interface{})
	// userChanged: the bot's public profile (name, avatar) changed.
	userChanged func(user *models.User)
	// commandsChanged: the set of bot commands users may see changed.
	commandsChanged []func()
}

// NewBotService creates the service. avatar may be nil (no avatar uploads).
func NewBotService(repo *repository.BotRepository, users *repository.UserRepository, perms *PermissionService, avatar *AvatarService) *BotService {
	return &BotService{repo: repo, users: users, perms: perms, avatar: avatar, now: time.Now}
}

// SetEraser sets the account erase path (AccountService.Erase), used to
// delete a bot account.
func (s *BotService) SetEraser(fn func(userID string) error) { s.erase = fn }

// SetPresence tells the service which users are online.
func (s *BotService) SetPresence(fn func(userID string) bool) { s.isOnline = fn }

// SetNotifier sends events to users' sessions (the owner's portal, the
// recipient of a transfer).
func (s *BotService) SetNotifier(fn func(userID, eventType string, data interface{})) { s.notify = fn }

// SetUserChanged is called after a bot's name or avatar changed.
func (s *BotService) SetUserChanged(fn func(user *models.User)) { s.userChanged = fn }

// OnKick registers a listener that must close a bot's gateway connection.
func (s *BotService) OnKick(fn func(botID string, code int, reason string)) {
	s.hooksMu.Lock()
	defer s.hooksMu.Unlock()
	s.kick = append(s.kick, fn)
}

// OnAccessChanged registers a listener for changes of a bot's approved
// permissions or intents.
func (s *BotService) OnAccessChanged(fn func(botID string)) {
	s.hooksMu.Lock()
	defer s.hooksMu.Unlock()
	s.accessChanged = append(s.accessChanged, fn)
}

func (s *BotService) fireKick(botID string, code int, reason string) {
	s.hooksMu.RLock()
	fns := append([]func(string, int, string){}, s.kick...)
	s.hooksMu.RUnlock()
	for _, fn := range fns {
		fn(botID, code, reason)
	}
}

func (s *BotService) fireAccessChanged(botID string) {
	s.hooksMu.RLock()
	fns := append([]func(string){}, s.accessChanged...)
	s.hooksMu.RUnlock()
	for _, fn := range fns {
		fn(botID)
	}
}

func (s *BotService) send(userID, eventType string, data interface{}) {
	if s.notify != nil && userID != "" {
		s.notify(userID, eventType, data)
	}
}

// ---- tokens ------------------------------------------------------------------

// newBotToken returns "<bot user id>.<32 random bytes, base64url>". User ids
// are base64url (with '=' padding) and never contain '.'.
func newBotToken(botID string) (string, []byte, error) {
	secret := make([]byte, 32)
	if _, err := rand.Read(secret); err != nil {
		return "", nil, fmt.Errorf("failed to create token: %w", err)
	}
	token := botID + "." + base64.RawURLEncoding.EncodeToString(secret)
	return token, hashBotToken(token), nil
}

func hashBotToken(token string) []byte {
	sum := sha256.Sum256([]byte(token))
	return sum[:]
}

// Authenticate resolves a bot token to its bot and account. It checks the
// token only; the caller decides what the bot's status allows. A deleted
// bot or a wrong token gives ErrBotAuth.
func (s *BotService) Authenticate(token string) (*models.Bot, *models.User, error) {
	token = strings.TrimSpace(token)
	dot := strings.IndexByte(token, '.')
	if dot <= 0 || dot == len(token)-1 || len(token) > 200 {
		return nil, nil, ErrBotAuth
	}
	bot, err := s.repo.Get(token[:dot])
	if err != nil {
		return nil, nil, err
	}
	if bot == nil || subtle.ConstantTimeCompare(bot.TokenHash, hashBotToken(token)) != 1 {
		return nil, nil, ErrBotAuth
	}
	user, err := s.users.GetByID(bot.UserID)
	if err != nil {
		return nil, nil, err
	}
	if user == nil || user.DeletedAt != nil || !user.IsBot {
		return nil, nil, ErrBotAuth
	}
	return bot, user, nil
}

// ---- validation --------------------------------------------------------------

func validBotName(name string) (string, error) {
	name = strings.TrimSpace(name)
	n := utf8.RuneCountInString(name)
	if n < BotNameMinRunes || n > BotNameMaxRunes {
		return "", botInvalid(fmt.Sprintf("name must be %d-%d characters", BotNameMinRunes, BotNameMaxRunes))
	}
	for _, r := range name {
		if unicode.IsControl(r) {
			return "", botInvalid("name contains control characters")
		}
	}
	return name, nil
}

func validBotDescription(d string) (string, error) {
	d = strings.TrimSpace(d)
	if utf8.RuneCountInString(d) > BotDescriptionMaxRunes {
		return "", botInvalid(fmt.Sprintf("description is longer than %d characters", BotDescriptionMaxRunes))
	}
	return d, nil
}

// validBotURL accepts "" or an https URL without credentials.
func validBotURL(field, raw string) (string, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return "", nil
	}
	if len(raw) > BotURLMaxLen {
		return "", botInvalid(field + " is too long")
	}
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.Host == "" || u.User != nil {
		return "", botInvalid(field + " must be an https link")
	}
	return u.String(), nil
}

// validIntents keeps known intents, once each, in the canonical order.
func validIntents(in []string) ([]string, error) {
	want := make(map[string]bool, len(in))
	for _, i := range in {
		known := false
		for _, k := range models.BotIntents {
			if i == k {
				known = true
				break
			}
		}
		if !known {
			return nil, botInvalid("unknown intent " + i)
		}
		want[i] = true
	}
	out := make([]string, 0, len(want))
	for _, k := range models.BotIntents {
		if want[k] {
			out = append(out, k)
		}
	}
	return out, nil
}

func intentSet(list []string) map[string]bool {
	m := make(map[string]bool, len(list))
	for _, i := range list {
		m[i] = true
	}
	return m
}

// splitIntents splits the wanted set into the part already approved (kept)
// and the part that waits for review.
func splitIntents(want, approved []string) (kept, pending []string) {
	ok := intentSet(approved)
	kept, pending = []string{}, []string{}
	for _, i := range want {
		if ok[i] {
			kept = append(kept, i)
		} else {
			pending = append(pending, i)
		}
	}
	return kept, pending
}

func sameIntents(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	sa := intentSet(a)
	for _, i := range b {
		if !sa[i] {
			return false
		}
	}
	return true
}

// ---- views -------------------------------------------------------------------

// rolePermissions returns the approved permissions of a bot (its managed
// role; none before the first approval).
func (s *BotService) rolePermissions(bot *models.Bot) uint64 {
	if bot.RoleID == "" || s.perms == nil {
		return 0
	}
	p, err := s.perms.ManagedRolePermissions(bot.RoleID)
	if err != nil {
		return 0
	}
	return p
}

func (s *BotService) view(bot *models.Bot, user *models.User, withTransfer bool) *BotView {
	v := &BotView{
		ID:                   bot.UserID,
		Description:          bot.Description,
		PrivacyURL:           bot.PrivacyURL,
		TosURL:               bot.TosURL,
		OwnerID:              bot.OwnerID,
		Status:               bot.Status,
		StatusReason:         bot.StatusReason,
		ReviewedAt:           bot.ReviewedAt,
		Permissions:          s.rolePermissions(bot),
		RequestedPermissions: bot.RequestedPermissions,
		Intents:              append([]string{}, bot.ApprovedIntents...),
		RequestedIntents:     append([]string{}, bot.RequestedIntents...),
		RoleID:               bot.RoleID,
		TokenCreatedAt:       bot.TokenCreatedAt,
		LastOnlineAt:         bot.LastOnlineAt,
		Official:             bot.Official,
		CreatedAt:            bot.CreatedAt,
	}
	if user != nil {
		v.Name, v.AvatarURL = user.Nickname, user.AvatarURL
	}
	if owner, err := s.users.GetByID(bot.OwnerID); err == nil && owner != nil {
		v.OwnerName = owner.Nickname
	}
	if s.isOnline != nil {
		v.Online = s.isOnline(bot.UserID)
	}
	if withTransfer {
		if t, err := s.repo.GetTransfer(bot.UserID); err == nil {
			v.Transfer = t
		}
	}
	return v
}

// load returns a bot and its account; ErrBotNotFound if either is gone.
func (s *BotService) load(botID string) (*models.Bot, *models.User, error) {
	bot, err := s.repo.Get(botID)
	if err != nil {
		return nil, nil, err
	}
	if bot == nil {
		return nil, nil, ErrBotNotFound
	}
	user, err := s.users.GetByID(botID)
	if err != nil {
		return nil, nil, err
	}
	if user == nil || user.DeletedAt != nil {
		return nil, nil, ErrBotNotFound
	}
	return bot, user, nil
}

// loadOwned is load plus the owner check. Someone else's bot is reported as
// not found, so ids can't be probed.
func (s *BotService) loadOwned(ownerID, botID string) (*models.Bot, *models.User, error) {
	bot, user, err := s.load(botID)
	if err != nil {
		return nil, nil, err
	}
	if bot.OwnerID != ownerID {
		return nil, nil, ErrBotNotFound
	}
	return bot, user, nil
}

// requireCreator: signed-in, non-guest, not a bot.
func (s *BotService) requireCreator(userID string) (*models.User, error) {
	u, err := s.users.GetByID(userID)
	if err != nil {
		return nil, err
	}
	if u == nil || u.DeletedAt != nil {
		return nil, ErrBotForbidden
	}
	if u.IsGuest || u.Role == models.RoleGuest || u.IsBot {
		return nil, fmt.Errorf("%w: guests and bots cannot own bots", ErrBotForbidden)
	}
	return u, nil
}

// ---- owner -------------------------------------------------------------------

// Create makes a pending bot and returns it with its token (shown once).
func (s *BotService) Create(ownerID string, in BotInput) (*BotView, string, error) {
	if _, err := s.requireCreator(ownerID); err != nil {
		return nil, "", err
	}
	if in.Name == nil {
		return nil, "", botInvalid("name is required")
	}
	name, err := validBotName(*in.Name)
	if err != nil {
		return nil, "", err
	}
	now := s.now().UTC()
	bot := &models.Bot{
		UserID: generateUserID(), OwnerID: ownerID, Status: models.BotStatusPending,
		RequestedIntents: []string{}, ApprovedIntents: []string{}, TokenCreatedAt: now, CreatedAt: now,
	}
	if in.Description != nil {
		if bot.Description, err = validBotDescription(*in.Description); err != nil {
			return nil, "", err
		}
	}
	if in.PrivacyURL != nil {
		if bot.PrivacyURL, err = validBotURL("privacy policy link", *in.PrivacyURL); err != nil {
			return nil, "", err
		}
	}
	if in.TosURL != nil {
		if bot.TosURL, err = validBotURL("terms of service link", *in.TosURL); err != nil {
			return nil, "", err
		}
	}
	if in.Permissions != nil {
		bot.RequestedPermissions = *in.Permissions & uint64(permissions.All)
	}
	if in.Intents != nil {
		if bot.RequestedIntents, err = validIntents(*in.Intents); err != nil {
			return nil, "", err
		}
	}
	token, hash, err := newBotToken(bot.UserID)
	if err != nil {
		return nil, "", err
	}
	bot.TokenHash = hash
	user := &models.User{ID: bot.UserID, Nickname: name, CreatedAt: now, LastSeen: now, IsBot: true,
		AuthProvider: models.AuthProviderBot, Role: models.RoleUser, SoundPack: "default"}

	s.mu.Lock()
	err = s.repo.CreateWithUser(user, bot)
	s.mu.Unlock()
	if err != nil {
		return nil, "", fmt.Errorf("failed to create bot: %w", err)
	}
	log.Printf("[Bots] User %s created bot %s", ownerID, bot.UserID)
	return s.view(bot, user, true), token, nil
}

// ListOwned returns the owner's bots and the transfers offered to them.
func (s *BotService) ListOwned(ownerID string) ([]*BotView, []*BotView, error) {
	bots, err := s.repo.ListByOwner(ownerID)
	if err != nil {
		return nil, nil, err
	}
	out := make([]*BotView, 0, len(bots))
	for _, b := range bots {
		if u, err := s.users.GetByID(b.UserID); err == nil && u != nil && u.DeletedAt == nil {
			out = append(out, s.view(b, u, true))
		}
	}
	transfers, err := s.repo.TransfersTo(ownerID)
	if err != nil {
		return nil, nil, err
	}
	offered := make([]*BotView, 0, len(transfers))
	for _, t := range transfers {
		b, u, err := s.load(t.BotID)
		if err != nil {
			continue
		}
		v := s.view(b, u, false)
		v.Transfer = t
		offered = append(offered, v)
	}
	return out, offered, nil
}

// GetOwned returns one of the owner's bots.
func (s *BotService) GetOwned(ownerID, botID string) (*BotView, error) {
	bot, user, err := s.loadOwned(ownerID, botID)
	if err != nil {
		return nil, err
	}
	return s.view(bot, user, true), nil
}

// Update edits a bot. Removed permissions and intents apply at once;
// added ones wait for the superadmin.
func (s *BotService) Update(ownerID, botID string, in BotInput) (*BotView, error) {
	s.mu.Lock()
	bot, user, err := s.loadOwned(ownerID, botID)
	if err != nil {
		s.mu.Unlock()
		return nil, err
	}
	nameChanged := false
	if in.Name != nil {
		name, err := validBotName(*in.Name)
		if err != nil {
			s.mu.Unlock()
			return nil, err
		}
		nameChanged = name != user.Nickname
		user.Nickname = name
	}
	if in.Description != nil {
		if bot.Description, err = validBotDescription(*in.Description); err != nil {
			s.mu.Unlock()
			return nil, err
		}
	}
	if in.PrivacyURL != nil {
		if bot.PrivacyURL, err = validBotURL("privacy policy link", *in.PrivacyURL); err != nil {
			s.mu.Unlock()
			return nil, err
		}
	}
	if in.TosURL != nil {
		if bot.TosURL, err = validBotURL("terms of service link", *in.TosURL); err != nil {
			s.mu.Unlock()
			return nil, err
		}
	}
	accessChanged := false
	newRolePerms := s.rolePermissions(bot)
	if in.Permissions != nil {
		want := *in.Permissions & uint64(permissions.All)
		kept := newRolePerms & want
		accessChanged = kept != newRolePerms
		newRolePerms = kept
		bot.RequestedPermissions = want &^ kept
	}
	kickIntents := false
	if in.Intents != nil {
		want, err := validIntents(*in.Intents)
		if err != nil {
			s.mu.Unlock()
			return nil, err
		}
		kept, pending := splitIntents(want, bot.ApprovedIntents)
		if !sameIntents(kept, bot.ApprovedIntents) {
			accessChanged, kickIntents = true, true
		}
		bot.ApprovedIntents, bot.RequestedIntents = kept, pending
	}
	if in.Permissions != nil && bot.RoleID != "" {
		if err := s.perms.SetManagedRolePermissions(bot.RoleID, newRolePerms); err != nil {
			s.mu.Unlock()
			return nil, fmt.Errorf("failed to update bot permissions: %w", err)
		}
	}
	if err := s.repo.Update(bot); err != nil {
		s.mu.Unlock()
		return nil, fmt.Errorf("failed to update bot: %w", err)
	}
	if nameChanged {
		if err := s.users.UpdateNickname(user.ID, user.Nickname, user.LastSeen); err != nil {
			s.mu.Unlock()
			return nil, fmt.Errorf("failed to rename bot: %w", err)
		}
		if bot.RoleID != "" {
			if err := s.perms.RenameManagedRole(bot.RoleID, user.Nickname); err != nil {
				log.Printf("[Bots] Failed to rename the role of bot %s: %v", botID, err)
			}
		}
	}
	s.mu.Unlock()

	if nameChanged && s.userChanged != nil {
		s.userChanged(user)
	}
	s.afterAccessChange(botID, accessChanged, kickIntents)
	return s.view(bot, user, true), nil
}

// afterAccessChange tells the gateway about changed permissions or intents.
func (s *BotService) afterAccessChange(botID string, accessChanged, intentsShrank bool) {
	if !accessChanged {
		return
	}
	s.fireAccessChanged(botID)
	if intentsShrank {
		// The live connection may hold an intent it no longer has; it
		// reconnects and asks again.
		s.fireKick(botID, BotCloseInvalidIntents, "intents changed")
	}
}

// SetAvatar stores a new avatar for one of the owner's bots.
func (s *BotService) SetAvatar(ownerID, botID string, data []byte) (*BotView, error) {
	if s.avatar == nil {
		return nil, botConflict("avatars are not available")
	}
	s.mu.Lock()
	bot, user, err := s.loadOwned(ownerID, botID)
	if err != nil {
		s.mu.Unlock()
		return nil, err
	}
	res, err := s.avatar.UploadAvatar(botID, data, user.AvatarURL)
	if err != nil {
		s.mu.Unlock()
		return nil, err
	}
	if err := s.users.UpdateAvatarURL(botID, res.AvatarURL); err != nil {
		s.mu.Unlock()
		return nil, fmt.Errorf("failed to save avatar: %w", err)
	}
	user.AvatarURL = res.AvatarURL
	s.mu.Unlock()
	if s.userChanged != nil {
		s.userChanged(user)
	}
	return s.view(bot, user, true), nil
}

// RegenerateToken makes a new token (shown once) and ends the live
// connection, which used the old one.
func (s *BotService) RegenerateToken(ownerID, botID string) (*BotView, string, error) {
	s.mu.Lock()
	bot, user, err := s.loadOwned(ownerID, botID)
	if err != nil {
		s.mu.Unlock()
		return nil, "", err
	}
	token, hash, err := newBotToken(bot.UserID)
	if err != nil {
		s.mu.Unlock()
		return nil, "", err
	}
	bot.TokenHash, bot.TokenCreatedAt = hash, s.now().UTC()
	if err := s.repo.Update(bot); err != nil {
		s.mu.Unlock()
		return nil, "", fmt.Errorf("failed to save token: %w", err)
	}
	s.mu.Unlock()
	s.fireKick(botID, BotCloseTokenRegenerated, "token regenerated")
	log.Printf("[Bots] Token of bot %s regenerated", botID)
	return s.view(bot, user, true), token, nil
}

// Delete removes one of the owner's bots.
func (s *BotService) Delete(ownerID, botID string) error {
	bot, _, err := s.load(botID)
	if err != nil {
		return err
	}
	if bot.OwnerID != ownerID {
		return ErrBotNotFound
	}
	return s.DeleteAny(botID)
}

// DeleteAny removes a bot whoever owns it (superadmin).
func (s *BotService) DeleteAny(botID string) error {
	if _, _, err := s.load(botID); err != nil {
		return err
	}
	if s.erase == nil {
		return botConflict("deleting bots is not available")
	}
	return s.erase(botID)
}

// ---- transfers ---------------------------------------------------------------

// OfferTransfer offers a bot to another signed-in, non-guest user. It
// replaces an earlier offer.
func (s *BotService) OfferTransfer(ownerID, botID, toID string) (*BotView, error) {
	if toID == ownerID {
		return nil, botInvalid("you already own this bot")
	}
	if _, err := s.requireCreator(toID); err != nil {
		if errors.Is(err, ErrBotForbidden) {
			return nil, botInvalid("bots can only be given to signed-in users who are not guests")
		}
		return nil, err
	}
	s.mu.Lock()
	bot, user, err := s.loadOwned(ownerID, botID)
	if err != nil {
		s.mu.Unlock()
		return nil, err
	}
	t := &models.BotTransfer{BotID: botID, FromID: ownerID, ToID: toID, CreatedAt: s.now().UTC()}
	if err := s.repo.SetTransfer(t); err != nil {
		s.mu.Unlock()
		return nil, fmt.Errorf("failed to offer transfer: %w", err)
	}
	s.mu.Unlock()
	v := s.view(bot, user, true)
	offer := s.view(bot, user, false)
	offer.Transfer = t
	s.send(toID, "bot_transfer_offered", offer)
	return v, nil
}

// CancelTransfer withdraws the owner's offer.
func (s *BotService) CancelTransfer(ownerID, botID string) (*BotView, error) {
	s.mu.Lock()
	bot, user, err := s.loadOwned(ownerID, botID)
	if err != nil {
		s.mu.Unlock()
		return nil, err
	}
	t, err := s.repo.GetTransfer(botID)
	if err == nil && t != nil {
		err = s.repo.DeleteTransfer(botID)
	}
	s.mu.Unlock()
	if err != nil {
		return nil, fmt.Errorf("failed to cancel transfer: %w", err)
	}
	if t != nil {
		s.send(t.ToID, "bot_transfer_withdrawn", map[string]string{"bot_id": botID})
	}
	return s.view(bot, user, true), nil
}

// AnswerTransfer accepts or declines a transfer offered to userID.
func (s *BotService) AnswerTransfer(userID, botID string, accept bool) (*BotView, error) {
	if accept {
		if _, err := s.requireCreator(userID); err != nil {
			return nil, err
		}
	}
	s.mu.Lock()
	t, err := s.repo.GetTransfer(botID)
	if err != nil {
		s.mu.Unlock()
		return nil, err
	}
	if t == nil || t.ToID != userID {
		s.mu.Unlock()
		return nil, ErrBotNotFound
	}
	if !accept {
		err = s.repo.DeleteTransfer(botID)
		s.mu.Unlock()
		if err != nil {
			return nil, err
		}
		s.send(t.FromID, "bot_updated", map[string]string{"bot_id": botID})
		return nil, nil
	}
	// The old owner's token must stop working: replace it with one nobody
	// holds. The new owner regenerates a token from the portal.
	_, hash, err := newBotToken(botID)
	if err != nil {
		s.mu.Unlock()
		return nil, err
	}
	ok, err := s.repo.AcceptTransfer(botID, userID, hash, s.now().UTC())
	s.mu.Unlock()
	if err != nil {
		return nil, fmt.Errorf("failed to transfer bot: %w", err)
	}
	if !ok {
		return nil, ErrBotNotFound
	}
	s.fireKick(botID, BotCloseTokenRegenerated, "bot transferred")
	bot, user, err := s.load(botID)
	if err != nil {
		return nil, err
	}
	log.Printf("[Bots] Bot %s moved from %s to %s", botID, t.FromID, userID)
	s.send(t.FromID, "bot_removed", map[string]string{"bot_id": botID})
	if s.userChanged != nil {
		s.userChanged(user) // the transfer cleared the official mark
	}
	return s.view(bot, user, true), nil
}

// ---- superadmin -------------------------------------------------------------

// ListAll returns every bot (superadmin).
func (s *BotService) ListAll() ([]*BotView, error) {
	bots, err := s.repo.ListAll()
	if err != nil {
		return nil, err
	}
	out := make([]*BotView, 0, len(bots))
	for _, b := range bots {
		if u, err := s.users.GetByID(b.UserID); err == nil && u != nil && u.DeletedAt == nil {
			out = append(out, s.view(b, u, true))
		}
	}
	return out, nil
}

// ensureRole creates the bot's managed role on its first approval.
func (s *BotService) ensureRole(bot *models.Bot, user *models.User) error {
	if bot.RoleID != "" {
		return nil
	}
	role, err := s.perms.CreateManagedRole(bot.UserID, user.Nickname)
	if err != nil {
		return fmt.Errorf("failed to create the bot's role: %w", err)
	}
	bot.RoleID = role.ID
	return s.repo.SetRoleID(bot.UserID, role.ID)
}

// Approve approves a pending (or rejected) bot, or the pending requests of
// an approved one. Without explicit grants it grants what was requested on
// top of what the bot already has.
func (s *BotService) Approve(botID string, r BotReview) (*BotView, error) {
	s.mu.Lock()
	bot, user, err := s.load(botID)
	if err != nil {
		s.mu.Unlock()
		return nil, err
	}
	if bot.Status == models.BotStatusSuspended {
		s.mu.Unlock()
		return nil, botConflict("unsuspend the bot first")
	}
	oldPerms := s.rolePermissions(bot)
	grantPerms := oldPerms | bot.RequestedPermissions
	if r.Permissions != nil {
		grantPerms = *r.Permissions & uint64(permissions.All)
	}
	grantIntents, _ := validIntents(append(append([]string{}, bot.ApprovedIntents...), bot.RequestedIntents...))
	if r.Intents != nil {
		if grantIntents, err = validIntents(*r.Intents); err != nil {
			s.mu.Unlock()
			return nil, err
		}
	}
	if err := s.ensureRole(bot, user); err != nil {
		s.mu.Unlock()
		return nil, err
	}
	if err := s.perms.SetManagedRolePermissions(bot.RoleID, grantPerms); err != nil {
		s.mu.Unlock()
		return nil, err
	}
	intentsShrank := len(splitOut(bot.ApprovedIntents, grantIntents)) > 0
	now := s.now().UTC()
	bot.Status, bot.StatusReason = models.BotStatusApproved, ""
	bot.ReviewedBy, bot.ReviewedAt = SuperadminActor, &now
	bot.RequestedPermissions, bot.RequestedIntents = 0, []string{}
	bot.ApprovedIntents = grantIntents
	if err := s.repo.Update(bot); err != nil {
		s.mu.Unlock()
		return nil, fmt.Errorf("failed to approve bot: %w", err)
	}
	s.mu.Unlock()
	log.Printf("[Bots] Superadmin approved bot %s", botID)
	v := s.view(bot, user, true)
	s.send(bot.OwnerID, "bot_updated", v)
	s.afterAccessChange(botID, true, intentsShrank)
	if s.userChanged != nil {
		s.userChanged(user) // now listed in the member list
	}
	return v, nil
}

// splitOut returns the items of a missing from b.
func splitOut(a, b []string) []string {
	in := intentSet(b)
	var out []string
	for _, i := range a {
		if !in[i] {
			out = append(out, i)
		}
	}
	return out
}

// Reject rejects a pending bot (its request stays, so it can still be
// approved), or declines the pending requests of an approved one (the bot
// keeps what it has).
func (s *BotService) Reject(botID, reason string) (*BotView, error) {
	reason = strings.TrimSpace(reason)
	if utf8.RuneCountInString(reason) > 500 {
		return nil, botInvalid("reason is too long")
	}
	s.mu.Lock()
	bot, user, err := s.load(botID)
	if err != nil {
		s.mu.Unlock()
		return nil, err
	}
	now := s.now().UTC()
	switch bot.Status {
	case models.BotStatusPending:
		// The request stays: the superadmin may still approve it later.
		bot.Status = models.BotStatusRejected
	case models.BotStatusApproved, models.BotStatusSuspended:
		if bot.RequestedPermissions == 0 && len(bot.RequestedIntents) == 0 {
			s.mu.Unlock()
			return nil, botConflict("nothing is waiting for review")
		}
		bot.RequestedPermissions, bot.RequestedIntents = 0, []string{}
	default:
		s.mu.Unlock()
		return nil, botConflict("the bot is already rejected")
	}
	bot.StatusReason, bot.ReviewedBy, bot.ReviewedAt = reason, SuperadminActor, &now
	if err := s.repo.Update(bot); err != nil {
		s.mu.Unlock()
		return nil, fmt.Errorf("failed to reject bot: %w", err)
	}
	s.mu.Unlock()
	log.Printf("[Bots] Superadmin rejected bot %s (or its requests)", botID)
	v := s.view(bot, user, true)
	s.send(bot.OwnerID, "bot_updated", v)
	return v, nil
}

// SetSuspended suspends a bot (its connection ends, it can't reconnect) or
// lifts the suspension.
func (s *BotService) SetSuspended(botID string, suspended bool, reason string) (*BotView, error) {
	reason = strings.TrimSpace(reason)
	if utf8.RuneCountInString(reason) > 500 {
		return nil, botInvalid("reason is too long")
	}
	s.mu.Lock()
	bot, user, err := s.load(botID)
	if err != nil {
		s.mu.Unlock()
		return nil, err
	}
	switch {
	case suspended && bot.Status != models.BotStatusApproved:
		s.mu.Unlock()
		return nil, botConflict("only approved bots can be suspended")
	case !suspended && bot.Status != models.BotStatusSuspended:
		s.mu.Unlock()
		return nil, botConflict("the bot is not suspended")
	}
	now := s.now().UTC()
	if suspended {
		bot.Status, bot.StatusReason = models.BotStatusSuspended, reason
	} else {
		bot.Status, bot.StatusReason = models.BotStatusApproved, ""
	}
	bot.ReviewedBy, bot.ReviewedAt = SuperadminActor, &now
	if err := s.repo.Update(bot); err != nil {
		s.mu.Unlock()
		return nil, fmt.Errorf("failed to update bot: %w", err)
	}
	s.mu.Unlock()
	if suspended {
		s.fireKick(botID, BotCloseSuspended, "suspended")
		s.dropCommands(botID)
	}
	log.Printf("[Bots] Superadmin set suspended=%v on bot %s", suspended, botID)
	v := s.view(bot, user, true)
	s.send(bot.OwnerID, "bot_updated", v)
	return v, nil
}

// SetOfficial marks a bot as one we ship (official-bots/) or takes the mark
// away (superadmin). Every member sees it as a checkmark in the BOT badge.
// Only listed bots (approved, suspended) can carry it.
func (s *BotService) SetOfficial(botID string, official bool) (*BotView, error) {
	s.mu.Lock()
	bot, user, err := s.load(botID)
	if err != nil {
		s.mu.Unlock()
		return nil, err
	}
	if bot.Status != models.BotStatusApproved && bot.Status != models.BotStatusSuspended {
		s.mu.Unlock()
		return nil, botConflict("only approved bots can be official")
	}
	bot.Official = official
	if err := s.repo.Update(bot); err != nil {
		s.mu.Unlock()
		return nil, fmt.Errorf("failed to update bot: %w", err)
	}
	s.mu.Unlock()
	user.IsOfficialBot = official
	log.Printf("[Bots] Superadmin set official=%v on bot %s", official, botID)
	v := s.view(bot, user, true)
	s.send(bot.OwnerID, "bot_updated", v)
	if s.userChanged != nil {
		s.userChanged(user)
	}
	return v, nil
}

// SetAccess sets an approved bot's permissions and intents directly (superadmin), e.g. to take rights away from a rogue bot.
func (s *BotService) SetAccess(botID string, r BotReview) (*BotView, error) {
	s.mu.Lock()
	bot, user, err := s.load(botID)
	if err != nil {
		s.mu.Unlock()
		return nil, err
	}
	if bot.Status != models.BotStatusApproved && bot.Status != models.BotStatusSuspended {
		s.mu.Unlock()
		return nil, botConflict("review the bot first")
	}
	if err := s.ensureRole(bot, user); err != nil {
		s.mu.Unlock()
		return nil, err
	}
	accessChanged, intentsShrank := false, false
	if r.Permissions != nil {
		p := *r.Permissions & uint64(permissions.All)
		accessChanged = p != s.rolePermissions(bot)
		if err := s.perms.SetManagedRolePermissions(bot.RoleID, p); err != nil {
			s.mu.Unlock()
			return nil, err
		}
		bot.RequestedPermissions &^= p
	}
	if r.Intents != nil {
		want, err := validIntents(*r.Intents)
		if err != nil {
			s.mu.Unlock()
			return nil, err
		}
		if !sameIntents(want, bot.ApprovedIntents) {
			accessChanged = true
			intentsShrank = len(splitOut(bot.ApprovedIntents, want)) > 0
		}
		bot.ApprovedIntents = want
		_, bot.RequestedIntents = splitIntents(bot.RequestedIntents, want)
	}
	if err := s.repo.Update(bot); err != nil {
		s.mu.Unlock()
		return nil, fmt.Errorf("failed to update bot: %w", err)
	}
	s.mu.Unlock()
	log.Printf("[Bots] Superadmin changed the access of bot %s", botID)
	v := s.view(bot, user, true)
	s.send(bot.OwnerID, "bot_updated", v)
	s.afterAccessChange(botID, accessChanged, intentsShrank)
	return v, nil
}

// ---- accounts and presence ---------------------------------------------------

// DeleteOwnedBy erases every bot a user owns (their account is being
// deleted). Called by AccountService.Erase.
func (s *BotService) DeleteOwnedBy(ownerID string) error {
	bots, err := s.repo.ListByOwner(ownerID)
	if err != nil {
		return err
	}
	if len(bots) > 0 && s.erase == nil {
		return botConflict("deleting bots is not available")
	}
	for _, b := range bots {
		if err := s.erase(b.UserID); err != nil {
			return fmt.Errorf("failed to delete bot %s: %w", b.UserID, err)
		}
	}
	return nil
}

// ForgetBot ends a bot's connection before its account is erased (the rows
// go with eraseStatements).
func (s *BotService) ForgetBot(botID string) {
	s.fireKick(botID, BotCloseDeleted, "deleted")
	s.dropCommands(botID)
}

// UnlistedIDs are bots that never got approved (pending, rejected): they
// stay out of the member list.
func (s *BotService) UnlistedIDs() map[string]bool {
	bots, err := s.repo.ListAll()
	if err != nil {
		log.Printf("[Bots] Failed to list bots: %v", err)
		return nil
	}
	out := make(map[string]bool)
	for _, b := range bots {
		if b.Status == models.BotStatusPending || b.Status == models.BotStatusRejected {
			out[b.UserID] = true
		}
	}
	return out
}

// TouchOnline records that a bot is (or just was) connected.
func (s *BotService) TouchOnline(botID string) {
	if err := s.repo.TouchOnline(botID, s.now().UTC()); err != nil {
		log.Printf("[Bots] Failed to record presence of %s: %v", botID, err)
	}
}

// Lookup returns a bot and its account (ErrBotNotFound once deleted).
func (s *BotService) Lookup(botID string) (*models.Bot, *models.User, error) {
	return s.load(botID)
}

// BotProfile is what every member sees about a listed bot on its profile.
// The owner, token and access stay private.
type BotProfile struct {
	ID          string `json:"id"`
	Description string `json:"description"`
	PrivacyURL  string `json:"privacy_url"`
	TosURL      string `json:"tos_url"`
}

// Profile returns a bot's public profile. Bots that were never approved
// (pending, rejected) are not listed, so they are not found here either.
func (s *BotService) Profile(botID string) (*BotProfile, error) {
	bot, _, err := s.load(botID)
	if err != nil {
		return nil, err
	}
	if bot.Status != models.BotStatusApproved && bot.Status != models.BotStatusSuspended {
		return nil, ErrBotNotFound
	}
	return &BotProfile{ID: bot.UserID, Description: bot.Description, PrivacyURL: bot.PrivacyURL, TosURL: bot.TosURL}, nil
}

// Permissions returns a bot's approved permissions.
func (s *BotService) Permissions(bot *models.Bot) uint64 { return s.rolePermissions(bot) }
