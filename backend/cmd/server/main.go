package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"log"
	"net/http"
	"time"

	// The runtime image is alpine, which ships no /usr/share/zoneinfo: without
	// this, time.LoadLocation fails for every IANA zone and /remindme (and chat
	// search) silently fall back to UTC.
	_ "time/tzdata"

	"github.com/gorilla/mux"
	"github.com/joho/godotenv"
	"github.com/kuleshov-aleksei/orbital/internal/botapi"
	"github.com/kuleshov-aleksei/orbital/internal/config"
	"github.com/kuleshov-aleksei/orbital/internal/handlers"
	"github.com/kuleshov-aleksei/orbital/internal/metrics"
	"github.com/kuleshov-aleksei/orbital/internal/models"
	"github.com/kuleshov-aleksei/orbital/internal/permissions"
	"github.com/kuleshov-aleksei/orbital/internal/ratelimit"
	"github.com/kuleshov-aleksei/orbital/internal/repository"
	"github.com/kuleshov-aleksei/orbital/internal/service"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatactions"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatmedia"
	"github.com/kuleshov-aleksei/orbital/internal/service/chatstore"
	"github.com/kuleshov-aleksei/orbital/internal/service/immichml"
	"github.com/kuleshov-aleksei/orbital/internal/service/linkpreview"
	"github.com/kuleshov-aleksei/orbital/internal/service/mail"
	"github.com/kuleshov-aleksei/orbital/internal/service/ny2026"
	"github.com/kuleshov-aleksei/orbital/internal/service/outbound"
	"github.com/kuleshov-aleksei/orbital/internal/service/push"
	"github.com/kuleshov-aleksei/orbital/internal/service/push/webpush"
	"github.com/kuleshov-aleksei/orbital/internal/service/wrapped"
	"github.com/kuleshov-aleksei/orbital/internal/storage"
	"github.com/kuleshov-aleksei/orbital/internal/version"
	"github.com/kuleshov-aleksei/orbital/internal/websocket"
)

func main() {
	// Load .env file if it exists (doesn't error if not found)
	if err := godotenv.Load(".env"); err != nil {
		log.Printf("Note: .env file not loaded: %v", err)
	}

	// Parse command-line flags
	configPath := flag.String("config", "configs/config.yaml", "Path to configuration file")
	flag.Parse()

	// Load configuration
	cfg, err := config.Load(*configPath)
	if err != nil {
		log.Fatalf("Failed to load configuration: %v", err)
	}

	// Validate configuration
	if err := cfg.Validate(); err != nil {
		log.Fatalf("Invalid configuration: %v", err)
	}

	// Initialize legacy room config for backward compatibility
	config.InitializeRoomConfig(cfg)

	// Log configuration (without sensitive data)
	log.Printf("Configuration loaded: %s", cfg.String())
	log.Printf("Server starting in %s mode on port %s", cfg.Server.Mode, cfg.Server.Port)
	for _, origin := range cfg.GetCORSOrigins() {
		if origin == "*" {
			log.Printf("WARNING: CORS/WebSocket origins allow every origin; set SERVER_CORS_ORIGINS in production")
			break
		}
	}

	// Initialize database
	var categoryService *service.CategoryService
	var roomService *service.RoomService
	var userRepo *repository.UserRepository
	var debugLogService *service.DebugLogService
	var audioService *service.AudioService
	var soundboardService *service.SoundboardService
	var emojiService *service.EmojiService
	var badgeService *service.BadgeService
	var ny2026Service *ny2026.Service
	var sessionRepo *repository.SessionRepository
	var qrLoginRepo *repository.QRLoginRepository
	var analyticsService *service.AnalyticsService
	var rbacRepo *repository.RBACRepository
	var textReadState chatstore.ReadStateStore
	var textNotify chatstore.NotifyStore
	var textReminders chatstore.ReminderStore
	var textPolls chatstore.PollDeadlineStore
	var pushDevices *repository.PushDeviceRepository
	var userAliases *service.UserAliasService
	var dmRepo *repository.DirectMessageRepository
	var authSessions *repository.AuthSessionRepository
	var appDB *storage.DB
	var appSettings service.AppSettingsStore = service.NewMemoryAppSettings()

	if cfg.Database.Path != "" {
		db, err := storage.NewDB(cfg.Database.Path)
		if err != nil {
			log.Fatalf("Failed to initialize database: %v", err)
		}
		defer func() { _ = db.Close() }()
		appDB = db

		// Run migrations
		if err := db.RunMigrations(); err != nil {
			log.Fatalf("Failed to run database migrations: %v", err)
		}

		// Create repositories
		categoryRepo := repository.NewCategoryRepository(db)
		roomRepo := repository.NewRoomRepository(db)
		userRepo = repository.NewUserRepository(db)
		debugLogRepo := repository.NewDebugLogRepository(db)
		sessionRepo = repository.NewSessionRepository(db)
		qrLoginRepo = repository.NewQRLoginRepository(db)
		rbacRepo = repository.NewRBACRepository(db)
		textReadState = repository.NewTextReadStateRepository(db)
		textNotify = repository.NewTextNotifyRepository(db)
		textReminders = repository.NewTextReminderRepository(db)
		textPolls = repository.NewTextPollRepository(db)
		pushDevices = repository.NewPushDeviceRepository(db)
		userAliases = service.NewUserAliasService(repository.NewUserAliasRepository(db), userRepo.GetByID)
		dmRepo = repository.NewDirectMessageRepository(db)
		authSessions = repository.NewAuthSessionRepository(db)
		appSettings = repository.NewAppSettingsRepository(db)

		// Initialize services with repositories
		categoryService = service.NewCategoryService(categoryRepo)
		roomService = service.NewRoomService(roomRepo, userRepo)
		debugLogService = service.NewDebugLogService(debugLogRepo, cfg.Database.DataDir, cfg.RateLimit.DebugLogQuotaBytes())
		if err := debugLogService.BackfillFileSizes(); err != nil {
			log.Printf("Warning: Failed to backfill debug log sizes: %v", err)
		}
		audioService = service.NewAudioService(repository.NewAudioRepository(db), cfg.Database.DataDir, cfg.RateLimit.AudioQuotaBytes())
		soundboardService = service.NewSoundboardService(repository.NewSoundboardRepository(db), cfg.Database.DataDir)
		emojiService = service.NewEmojiService(repository.NewEmojiRepository(db), cfg.Database.DataDir, cfg.Emoji.MaxCustom)
		badgeService = service.NewBadgeService(repository.NewBadgeRepository(db), userRepo, cfg.Database.DataDir)
		ny2026Service = ny2026.NewService(repository.NewNY2026Repository(db), userRepo)
		if !cfg.Seasonal.NY2026 {
			ny2026Service.Disabled = true
			log.Printf("[NY2026] Advent calendar turned off (NY2026_ENABLED=false)")
		}
		analyticsService = service.NewAnalyticsService(sessionRepo)

		// Load data from database
		if err := categoryService.LoadFromDB(); err != nil {
			log.Fatalf("Failed to load categories from database: %v", err)
		}
		if err := roomService.LoadFromDB(); err != nil {
			log.Fatalf("Failed to load rooms from database: %v", err)
		}
	} else {
		// Initialize services without database (memory-only mode)
		log.Println("Warning: No database path configured, running in memory-only mode")
		categoryService = service.NewCategoryService(nil)
		roomService = service.NewRoomService(nil, nil)

		// Create default "general" category in memory
		if err := categoryService.LoadFromDB(); err != nil {
			log.Fatalf("Failed to initialize categories: %v", err)
		}
	}

	roomService.SetCategoryService(categoryService)

	// RBAC: roles, assignments and permission overwrites
	userLookup := func(userID string) *models.User {
		if userRepo != nil {
			user, err := userRepo.GetByID(userID)
			if err != nil {
				log.Printf("permission lookup for user %s failed: %v", userID, err)
				return nil
			}
			if user != nil && user.DeletedAt != nil {
				return nil // deleted account: no permissions, not mentionable
			}
			return user
		}
		user, _ := roomService.GetUserByID(userID)
		return user
	}
	permissionService := service.NewPermissionService(rbacRepo, roomService, categoryService, userLookup)
	if err := permissionService.LoadFromDB(); err != nil {
		log.Fatalf("Failed to load permissions: %v", err)
	}

	// Direct messages: "dm" rooms only their two members can see.
	dmService := service.NewDirectMessageService(dmRepo, roomService)
	if err := dmService.LoadFromDB(); err != nil {
		log.Fatalf("Failed to load direct messages: %v", err)
	}
	permissionService.SetDirectMessages(dmService)
	dmService.SetOnChange(permissionService.Notify)

	// Initialize auth service and role service
	authService := service.NewAuthService(cfg.GetAuthConfig(), userRepo)
	if authSessions != nil {
		authService.SetSessionRepository(authSessions)
	}
	superadminService, err := service.NewSuperadminService(appSettings, cfg.Auth.SuperadminKey)
	if err != nil {
		log.Fatalf("Failed to set up the superadmin key: %v", err)
	}

	// QR device linking needs the database; it stays disabled in memory-only mode
	var qrLoginService *service.QRLoginService
	var qrLoginHandler *handlers.QRLoginHandler
	if qrLoginRepo != nil {
		qrLoginService = service.NewQRLoginService(qrLoginRepo, authService)
		qrLoginHandler = handlers.NewQRLoginHandler(
			qrLoginService,
			cfg.RateLimit.QRChallengePerMinute,
			cfg.RateLimit.QRApprovePerMinute,
		)
	}

	// Initialize LiveKit service
	var livekitService *service.LiveKitService
	if cfg.LiveKit.IsConfigured() {
		livekitService, err = service.NewLiveKitService(cfg.GetLiveKitConfig())
		if err != nil {
			log.Printf("Warning: Failed to initialize LiveKit service: %v", err)
			log.Println("LiveKit features will be disabled")
		} else {
			log.Println("LiveKit service initialized successfully")
		}
	} else {
		log.Println("LiveKit is not configured, LiveKit features will be disabled")
	}

	wsHub := websocket.NewHub(roomService, authService, livekitService, service.NewChatService(), sessionRepo, cfg)
	wsHub.SetPermissionService(permissionService)
	// Apply permission changes live (kick, LiveKit grants, client refresh).
	permissionService.Subscribe(wsHub.OnPermissionsChanged)

	// Minimum Android app version (admin panel): older apps are refused.
	clientVersions, err := service.NewClientVersionService(appSettings)
	if err != nil {
		log.Fatalf("Failed to initialize client version service: %v", err)
	}
	wsHub.SetClientVersionService(clientVersions)
	clientVersions.OnChange(wsHub.OnClientVersionChanged)

	// Proxy for the server's calls to the internet, set in the admin panel
	// (Network tab).
	outboundProxy, err := outbound.New(appSettings)
	if err != nil {
		log.Fatalf("Failed to initialize outbound proxy: %v", err)
	}
	if soundboardService != nil {
		wsHub.SetSoundboard(soundboardService)
	}

	// Text channels: messages live in Meilisearch (docs/specs/CHAT_SYSTEM.md).
	var textChat *websocket.TextChat
	var linkPreviews *linkpreview.Service // nil: disabled
	if cfg.Chat.TextChannelsEnabled() {
		if textReadState == nil {
			textReadState = chatstore.NewMemoryReadState()
		}
		if textNotify == nil {
			textNotify = chatstore.NewMemoryNotify() // one store for the hub and the actions
		}
		store := chatstore.New(chatstore.NewMeili(cfg.Chat.MeiliURL, cfg.Chat.MeiliAPIKey, cfg.Chat.MeiliIndex), chatstore.Options{})
		store.Start(context.Background(), func() []string {
			var ids []string
			for _, room := range roomService.GetRooms() {
				if room.HasChat() {
					ids = append(ids, room.ID)
				}
			}
			return ids
		})
		textChat = &websocket.TextChat{
			Store: store, ReadState: textReadState, Notify: textNotify,
			UserExists: func(id string) bool { return userLookup(id) != nil },
			Media:      newChatMedia(cfg, appDB),
			Push:       newPush(cfg, pushDevices, appSettings),
			GIFProvider: func() string {
				if cfg.Chat.GIFSearchEnabled() {
					return cfg.Chat.GIFProvider
				}
				return ""
			}(),
			UserName: func(id string) string {
				if u := userLookup(id); u != nil {
					return u.Nickname
				}
				return ""
			},
			UserAvatar: func(id string) string {
				if u := userLookup(id); u != nil {
					return u.AvatarURL
				}
				return ""
			}}
		if userAliases != nil {
			textChat.Aliases = func(ownerID string) map[string]string {
				aliases, err := userAliases.List(ownerID)
				if err != nil {
					log.Printf("[TextChat] Failed to load private names of %s: %v", ownerID, err)
				}
				return aliases
			}
		}
		if textChat.Media != nil {
			textChat.ML, textChat.SemanticThreshold = newChatML(cfg), cfg.ChatML.SemanticThreshold
		}
		if cfg.Chat.LinkPreviews {
			var media chatmedia.MediaStore
			if textChat.Media != nil {
				media = textChat.Media.Store()
			}
			linkPreviews = linkpreview.New(linkpreview.Options{
				DB: appDB, Messages: store, Media: media, Fetcher: linkpreview.NewFetcher(false, outboundProxy),
			})
		}
		textChat.Actions = chatactions.New(chatactions.Deps{
			Store: store, Rooms: roomService, Perms: permissionService, Delivery: wsHub.ChatDelivery(),
			Media: textChat.Media, Previews: linkPreviews,
			Notify: textNotify, Reminders: textReminders, PollDeadlines: textPolls,
			UserExists: textChat.UserExists, DMOther: dmService.Other,
		})
		wsHub.SetTextChat(textChat)
		if textChat.Media != nil {
			textChat.Media.Start(context.Background()) // after the hooks are wired
		}
		wsHub.StartMuteExpiry(context.Background())
		go textChat.Actions.Run(context.Background())
		log.Printf("Text channels enabled (Meilisearch at %s, index %s)", cfg.Chat.MeiliURL, cfg.Chat.MeiliIndex)
	} else {
		log.Println("MEILI_URL is not set, text channels are disabled")
	}

	// Year-end personal stats, computed in the background at every start.
	var wrappedHandler *handlers.WrappedHandler
	if appDB != nil {
		wrappedService := wrapped.NewService(wrapped.Options{
			Store: repository.NewWrappedRepository(appDB), Sessions: sessionRepo, Users: userRepo,
			Rooms: roomService.GetRooms, Settings: appSettings, Disabled: !cfg.Seasonal.Wrapped,
		})
		if textChat != nil {
			wrappedService.SetChat(textChat.Store)
		}
		go wrappedService.Run(context.Background())
		wrappedHandler = handlers.NewWrappedHandler(wrappedService, permissionService)
	}

	// Initialize avatar service
	avatarService := service.NewAvatarService(cfg.Database.DataDir, outboundProxy)
	// Discord/Google pictures are stored on our server at sign-in, never
	// linked; convert accounts that still link to them.
	authService.SetAvatarImporter(avatarService)
	go func() {
		res, err := service.BackfillProviderAvatars(context.Background(), userRepo, avatarService)
		if err != nil {
			log.Printf("[Avatars] Backfill stopped: %v", err)
		}
		if res.Cached+res.Cleared+res.Failed > 0 {
			log.Printf("[Avatars] Backfill: %d cached, %d cleared (gone), %d to retry", res.Cached, res.Cleared, res.Failed)
		}
	}()

	// Initialize handlers with config
	roomHandler := handlers.NewRoomHandler(roomService, categoryService, livekitService, permissionService, wsHub)
	if cfg.ChatMedia.Enabled() {
		// Presigned URLs (path-style) point at the public endpoint: clients
		// must be allowed to load images and media from it (CSP).
		roomHandler.SetMediaOrigins(cfg.ChatMedia.PublicEndpoint())
	}
	if textChat != nil {
		roomHandler.SetTextChat(textChat)
	}
	categoryHandler := handlers.NewCategoryHandler(categoryService, roomService, roomHandler, permissionService, wsHub)
	authHandler := handlers.NewAuthHandler(authService, cfg.Server.ExternalURL, cfg.Server.ElectronRedirectURL)
	if pushDevices != nil {
		authHandler.SetSessionHooks(pushDevices, wsHub)
	} else {
		authHandler.SetSessionHooks(nil, wsHub)
	}
	adminHandler := handlers.NewAdminHandlerWithHub(roomService, userRepo, debugLogService, analyticsService, wsHub)
	adminHandler.SetPermissionService(permissionService)
	// Themes (docs/specs/THEMES.md "Sharing"): submissions reviewed by the
	// superadmin; images live in S3 (none without CHAT_MEDIA_S3_*).
	var themeService *service.ThemeService
	if appDB != nil {
		themeService = service.NewThemeService(repository.NewThemeRepository(appDB), newThemeMedia(cfg),
			linkpreview.NewFetcher(false, outboundProxy))
		themeService.OnReview(func(ownerID string, view *service.ThemeView) {
			wsHub.SendToUserEverywhere(ownerID, models.WebSocketMessage{Type: "theme_review_updated", Data: view})
		})
		roomHandler.SetThemeAssets(themeService.AssetsEnabled())
	}

	// Bots: accounts owned by users, approved by the
	// superadmin, connected through the bot gateway.
	var botService *service.BotService
	var botGateway *botapi.Gateway
	if appDB != nil && userRepo != nil {
		botService = service.NewBotService(repository.NewBotRepository(appDB), userRepo, permissionService, avatarService)
		botService.SetPresence(wsHub.IsUserOnline)
		botService.SetNotifier(func(userID, eventType string, data interface{}) {
			wsHub.SendToUserEverywhere(userID, models.WebSocketMessage{Type: eventType, Data: data})
		})
		botGateway = botapi.NewGateway(botService, permissionService, roomService, wsHub)
		botService.SetUserChanged(func(u *models.User) {
			if !botService.UnlistedIDs()[u.ID] {
				wsHub.BotProfileChanged(u)
			}
			// Approval lists a bot, deletion and rejection unlist it.
			botGateway.MemberChanged(u.ID)
		})
		botService.OnKick(botGateway.Kick)
		botService.OnAccessChanged(botGateway.AccessChanged)
		permissionService.Subscribe(func(service.PermissionChange) { botGateway.PermissionsChanged() })
		// Message pings and updates reach bots through the gateway.
		botGateway.SetUsers(userLookup)
		wsHub.SetBotInteractions(botGateway)
		if textChat != nil {
			textChat.Actions.SetBots(botGateway)
		}
		// Voice, room and member events: the sources report every change,
		// the gateway works out what each bot may see.
		roomService.SetObserver(botGateway)
		userRepo.SetOnChange(botGateway.MemberChanged)
		botGateway.SetMembers(userRepo.GetAll, botService.UnlistedIDs)
		// Slash commands: the hub runs invocations, clients refetch the
		// list when it changes, the janitor drops commands of absent bots.
		botService.SetConnected(botGateway.Connected)
		wsHub.SetBotCommands(botService)
		botService.OnCommandsChanged(wsHub.BroadcastBotCommandsChanged)
		go botService.RunCommandJanitor(make(chan struct{}))
	}

	// Account deletion: one erase path for "Delete my account" and the admin panel.
	if userRepo != nil {
		accountService := service.NewAccountService(userRepo, debugLogService, avatarService)
		if textChat != nil && textChat.Media != nil {
			accountService.SetMedia(textChat.Media)
		}
		if themeService != nil {
			accountService.SetThemes(themeService)
		}
		accountService.SetLive(wsHub)
		if botService != nil {
			accountService.SetBots(botService)
			botService.SetEraser(accountService.Erase)
		}
		accountService.SetPermissionForget(func(userID string) {
			permissionService.ForgetUser(userID)
			dmService.ForgetUser(userID)
		})
		authHandler.SetAccountService(accountService)
		adminHandler.SetAccountService(accountService)
	}
	// Email verification and password reset (SMTP; disabled without SMTP_HOST).
	if appDB != nil {
		var sender mail.Sender
		if cfg.SMTP.Enabled() {
			smtpSender, err := mail.NewSMTPSender(mail.SMTPConfig{
				Host: cfg.SMTP.Host, Port: cfg.SMTP.Port,
				Username: cfg.SMTP.Username, Password: cfg.SMTP.Password,
				From: cfg.SMTP.From, TLS: cfg.SMTP.TLS, Auth: cfg.SMTP.Auth, CAFile: cfg.SMTP.CAFile,
			})
			if err != nil {
				log.Fatalf("Invalid SMTP configuration: %v", err)
			}
			sender = smtpSender
			log.Printf("Email enabled (SMTP %s:%d)", cfg.SMTP.Host, cfg.SMTP.Port)
		} else {
			log.Println("SMTP_HOST is not set, email verification and password reset are disabled")
		}
		emailLogs := repository.NewEmailLogRepository(appDB)
		mailer := mail.NewMailer(sender, emailLogs, "Orbital")
		emailAuth := service.NewEmailAuthService(userRepo, repository.NewEmailTokenRepository(appDB), emailLogs, authService, mailer, cfg.Server.ExternalURL)
		authHandler.SetEmailAuth(emailAuth)
		roomHandler.SetEmailEnabled(emailAuth.Enabled())
		go emailAuth.StartCleanupLoop(time.Hour)
	}
	securityHandler := handlers.NewSecurityHandler(cfg)
	usersHandler := handlers.NewUsersHandler(userRepo, wsHub)
	usersHandler.SetPermissionService(permissionService)
	if botService != nil {
		usersHandler.SetUnlisted(botService.UnlistedIDs)
	}
	livekitHandler := handlers.NewLiveKitHandler(livekitService, roomService, permissionService)
	rbacHandler := handlers.NewRBACHandler(permissionService)
	rbacHandler.SetBroadcaster(wsHub.BroadcastToAll)
	avatarHandler := handlers.NewAvatarHandler(avatarService, userRepo, wsHub)
	releaseHandler := handlers.NewReleaseHandler(cfg.GetReleasesURL())
	releaseHandler.SetClientVersionService(clientVersions)
	clientVersionHandler := handlers.NewClientVersionHandler(clientVersions, releaseHandler.Latest)

	var audioHandler *handlers.AudioHandler
	if audioService != nil {
		audioHandler = handlers.NewAudioHandler(audioService)
	}

	var soundboardHandler *handlers.SoundboardHandler
	if soundboardService != nil {
		soundboardHandler = handlers.NewSoundboardHandler(soundboardService, permissionService, wsHub)
	}

	var emojiHandler *handlers.EmojiHandler
	if emojiService != nil {
		// Names are unique by :shortcode:; rename duplicates stored before
		// that rule, before anything is served.
		if n, err := emojiService.DedupeNames(); err != nil {
			log.Printf("Failed to dedupe custom emoji names: %v", err)
		} else if n > 0 {
			log.Printf("Renamed %d custom emojis with duplicate names", n)
		}
		emojiHandler = handlers.NewEmojiHandler(emojiService, permissionService, wsHub)
		// One-time conversion of emojis stored before WebP. Their image_url
		// changes, so tell connected clients to refetch the library.
		go func() {
			if emojiService.MigrateToWebP() > 0 {
				wsHub.BroadcastCustomEmojisUpdated()
			}
		}()
		// Allow "custom:<id>" refs in statuses and soundboard clips.
		usersHandler.SetEmojiLookup(emojiService)
		if soundboardHandler != nil {
			soundboardHandler.SetEmojiLookup(emojiService)
		}
	}

	var badgeHandler *handlers.BadgeHandler
	if badgeService != nil {
		badgeHandler = handlers.NewBadgeHandler(badgeService, wsHub)
	}

	var ny2026Handler *handlers.NY2026Handler
	if ny2026Service != nil {
		ny2026Handler = handlers.NewNY2026Handler(ny2026Service, wsHub)
	}

	// Setup router
	r := mux.NewRouter()
	// First, so every matched route is counted, 426s included.
	r.Use(metrics.HTTPMiddleware)

	limiter := ratelimit.New()
	clientIPKey := func(r *http.Request) string {
		return ratelimit.ClientIP(r)
	}
	userOrIPKey := func(r *http.Request) string {
		if userID := handlers.UserIDFromContext(r.Context()); userID != "" {
			return "user:" + userID
		}
		return "ip:" + ratelimit.ClientIP(r)
	}
	audioUploadLimit := func(r *http.Request) (int, time.Duration) {
		if handlers.IsGuestFromContext(r.Context()) {
			return cfg.RateLimit.GuestUploadPerHour, time.Hour
		}
		return cfg.RateLimit.UserUploadPerHour, time.Hour
	}
	withRateLimit := func(name string, max int, window time.Duration, key ratelimit.KeyFunc, next http.Handler) http.Handler {
		return limiter.Middleware(name, ratelimit.Every(max, window), key, next)
	}

	// Add request logging middleware if enabled
	if cfg.ShouldLogRequests() {
		r.Use(requestLoggingMiddleware)
	}

	// Apps below the minimum version get 426 (see ClientVersionGate).
	r.Use(handlers.ClientVersionGate(clientVersions))

	// Everything that runs the instance: only the superadmin key opens it, a
	// user's token never does (and the key opens nothing else).
	superadminRouter := r.PathPrefix("/api/superadmin").Subrouter()
	superadminRouter.Use(handlers.RequireSuperadmin(superadminService, limiter))
	superadminRouter.HandleFunc("/session", handlers.SuperadminSession).Methods("GET")
	superadminRouter.HandleFunc("/roles", rbacHandler.ListRoles).Methods("GET")
	superadminRouter.HandleFunc("/roles", rbacHandler.CreateRole).Methods("POST")
	superadminRouter.HandleFunc("/roles/order", rbacHandler.ReorderRoles).Methods("PUT")
	superadminRouter.HandleFunc("/roles/{id}", rbacHandler.UpdateRole).Methods("PUT")
	superadminRouter.HandleFunc("/roles/{id}", rbacHandler.DeleteRole).Methods("DELETE")
	superadminRouter.HandleFunc("/users/{id}/roles", rbacHandler.SetUserRoles).Methods("PUT")

	// API routes
	r.HandleFunc("/api/health", healthHandler(textChat)).Methods("GET")
	r.HandleFunc("/api/version", versionHandler).Methods("GET")

	// Auth routes
	r.Handle("/api/auth/discord/login", withRateLimit("oauth-url", cfg.RateLimit.OAuthPerMinute, time.Minute, clientIPKey, http.HandlerFunc(authHandler.DiscordLogin))).Methods("GET")
	r.HandleFunc("/api/auth/discord/callback", authHandler.DiscordCallback).Methods("GET")
	r.Handle("/api/auth/discord/url", withRateLimit("oauth-url", cfg.RateLimit.OAuthPerMinute, time.Minute, clientIPKey, http.HandlerFunc(authHandler.GetOAuthUrl))).Methods("GET")
	r.HandleFunc("/api/auth/discord/electron/callback", authHandler.DiscordElectronCallback).Methods("GET")
	r.Handle("/api/auth/google/login", withRateLimit("oauth-url", cfg.RateLimit.OAuthPerMinute, time.Minute, clientIPKey, http.HandlerFunc(authHandler.GoogleLogin))).Methods("GET")
	r.HandleFunc("/api/auth/google/callback", authHandler.GoogleCallback).Methods("GET")
	r.Handle("/api/auth/google/url", withRateLimit("oauth-url", cfg.RateLimit.OAuthPerMinute, time.Minute, clientIPKey, http.HandlerFunc(authHandler.GetOAuthUrl))).Methods("GET")
	r.HandleFunc("/api/auth/google/electron/callback", authHandler.GoogleElectronCallback).Methods("GET")
	r.Handle("/api/auth/exchange", withRateLimit("auth-exchange", cfg.RateLimit.AuthPerMinute, time.Minute, clientIPKey, http.HandlerFunc(authHandler.ExchangeAppCode))).Methods("POST")
	r.Handle("/api/auth/guest", withRateLimit("guest-login", cfg.RateLimit.GuestPerHour, time.Hour, clientIPKey, http.HandlerFunc(authHandler.GuestLogin))).Methods("POST")
	r.Handle("/api/auth/logout", authHandler.AuthMiddleware(http.HandlerFunc(authHandler.Logout))).Methods("POST")
	r.Handle("/api/auth/me", authHandler.AuthMiddleware(http.HandlerFunc(authHandler.GetCurrentUser))).Methods("GET")
	r.Handle("/api/auth/accept-terms", authHandler.AuthMiddleware(http.HandlerFunc(authHandler.AcceptTerms))).Methods("POST")
	r.Handle("/api/auth/account", authHandler.AuthMiddleware(withRateLimit("delete-account", cfg.RateLimit.AuthPerMinute, time.Minute, userOrIPKey, http.HandlerFunc(authHandler.DeleteAccount)))).Methods("DELETE")
	r.Handle("/api/auth/refresh", authHandler.AuthMiddleware(http.HandlerFunc(authHandler.RefreshToken))).Methods("POST")
	r.Handle("/api/auth/sessions", authHandler.AuthMiddleware(http.HandlerFunc(authHandler.ListSessions))).Methods("GET")
	r.Handle("/api/auth/sessions/revoke-others", authHandler.AuthMiddleware(http.HandlerFunc(authHandler.RevokeOtherSessions))).Methods("POST")
	r.Handle("/api/auth/sessions/{id}", authHandler.AuthMiddleware(http.HandlerFunc(authHandler.RevokeSession))).Methods("DELETE")
	r.HandleFunc("/api/auth/status", authHandler.GetAuthStatus).Methods("GET")
	r.Handle("/api/auth/register", withRateLimit("auth-register", cfg.RateLimit.AuthPerMinute, time.Minute, clientIPKey, http.HandlerFunc(authHandler.Register))).Methods("POST")
	r.Handle("/api/auth/login", withRateLimit("auth-login", cfg.RateLimit.AuthPerMinute, time.Minute, clientIPKey, http.HandlerFunc(authHandler.LoginPassword))).Methods("POST")
	r.Handle("/api/auth/verify-email", withRateLimit("auth-verify-email", cfg.RateLimit.AuthPerMinute, time.Minute, clientIPKey, http.HandlerFunc(authHandler.VerifyEmail))).Methods("POST")
	r.Handle("/api/auth/verify-email/resend", authHandler.AuthMiddleware(withRateLimit("auth-verify-resend", cfg.RateLimit.AuthPerMinute, time.Minute, userOrIPKey, http.HandlerFunc(authHandler.ResendVerification)))).Methods("POST")
	r.Handle("/api/auth/password/forgot", withRateLimit("auth-password-forgot", cfg.RateLimit.AuthPerMinute, time.Minute, clientIPKey, http.HandlerFunc(authHandler.ForgotPassword))).Methods("POST")
	r.Handle("/api/auth/password/reset", withRateLimit("auth-password-reset", cfg.RateLimit.AuthPerMinute, time.Minute, clientIPKey, http.HandlerFunc(authHandler.ResetPassword))).Methods("POST")
	r.Handle("/api/auth/password/change", authHandler.AuthMiddleware(withRateLimit("auth-password-change", cfg.RateLimit.AuthPerMinute, time.Minute, userOrIPKey, http.HandlerFunc(authHandler.ChangePassword)))).Methods("POST")
	r.Handle("/api/auth/email/change", authHandler.AuthMiddleware(withRateLimit("auth-email-change", cfg.RateLimit.AuthPerMinute, time.Minute, userOrIPKey, http.HandlerFunc(authHandler.RequestEmailChange)))).Methods("POST")
	r.Handle("/api/auth/email/confirm", withRateLimit("auth-email-confirm", cfg.RateLimit.AuthPerMinute, time.Minute, clientIPKey, http.HandlerFunc(authHandler.ConfirmEmailChange))).Methods("POST")
	r.Handle("/api/auth/email/restore", withRateLimit("auth-email-restore", cfg.RateLimit.AuthPerMinute, time.Minute, clientIPKey, http.HandlerFunc(authHandler.RestoreEmail))).Methods("POST")

	// QR device linking (single-use pairing; disabled without a database)
	if qrLoginHandler != nil {
		r.HandleFunc("/api/auth/qr/challenge", qrLoginHandler.CreateChallenge).Methods("POST")
		r.Handle("/api/auth/qr/challenge/{id}", authHandler.AuthMiddleware(http.HandlerFunc(qrLoginHandler.GetChallenge))).Methods("GET")
		r.Handle("/api/auth/qr/approve", authHandler.AuthMiddleware(http.HandlerFunc(qrLoginHandler.ApproveChallenge))).Methods("POST")
		r.HandleFunc("/api/auth/qr/claim", qrLoginHandler.ClaimChallenge).Methods("POST")
		go qrLoginService.StartCleanupLoop(time.Minute)
	}

	// Users route (public)
	r.HandleFunc("/api/users", usersHandler.GetAllUsers).Methods("GET")

	// Avatar routes (public for serving, protected for upload)
	r.HandleFunc("/api/avatars/{guid}", avatarHandler.GetAvatar).Methods("GET")
	r.Handle("/api/users/me/avatar", authHandler.AuthMiddleware(http.HandlerFunc(avatarHandler.UploadAvatar))).Methods("POST")

	// Audio file routes (public for serving and listing, protected for upload)
	if audioHandler != nil {
		r.HandleFunc("/api/audio", audioHandler.ListAudio).Methods("GET")
		r.HandleFunc("/api/audio/{id}", audioHandler.GetAudio).Methods("GET")
		audioUploadHandler := limiter.Middleware("audio-upload", audioUploadLimit, clientIPKey, http.HandlerFunc(audioHandler.UploadAudio))
		r.Handle("/api/audio/upload", authHandler.AuthMiddleware(audioUploadHandler)).Methods("POST")
	}

	// Sound pack routes (protected)
	r.Handle("/api/users/me/sound-pack", authHandler.AuthMiddleware(http.HandlerFunc(usersHandler.UpdateSoundPack))).Methods("PATCH")

	// Custom status route (protected)
	r.Handle("/api/users/me/custom-status", authHandler.AuthMiddleware(http.HandlerFunc(usersHandler.UpdateCustomStatus))).Methods("PATCH")
	r.Handle("/api/users/me/typing-phrases", authHandler.AuthMiddleware(http.HandlerFunc(usersHandler.UpdateTypingPhrases))).Methods("PATCH")

	// Private names for other users (only the caller sees them)
	if userAliases != nil {
		aliasHandler := handlers.NewUserAliasHandler(userAliases, wsHub)
		r.Handle("/api/users/aliases", authHandler.AuthMiddleware(http.HandlerFunc(aliasHandler.List))).Methods("GET")
		r.Handle("/api/users/{id}/alias", authHandler.AuthMiddleware(http.HandlerFunc(aliasHandler.Set))).Methods("PUT")
		r.Handle("/api/users/{id}/alias", authHandler.AuthMiddleware(http.HandlerFunc(aliasHandler.Delete))).Methods("DELETE")
	}

	// General configuration route (public)
	r.HandleFunc("/api/config", roomHandler.GetConfig).Methods("GET")

	// Latest desktop release (public, resolved from the update feed)
	r.HandleFunc("/api/releases/latest", releaseHandler.GetLatest).Methods("GET")

	// LiveKit routes (protected)
	r.Handle("/api/livekit/token", authHandler.AuthMiddleware(http.HandlerFunc(livekitHandler.GenerateToken))).Methods("POST")
	r.HandleFunc("/api/livekit/health", livekitHandler.HealthCheck).Methods("GET")

	// Room routes: every route is authenticated and authorized per room via
	// RBAC (view_room / connect / manage_rooms / kick_members) in the handlers.
	auth := authHandler.AuthMiddleware
	requirePerm := func(p permissions.Permission, h http.HandlerFunc) http.Handler {
		return auth(handlers.RequirePermission(permissionService, p)(h))
	}
	r.Handle("/api/rooms", auth(http.HandlerFunc(roomHandler.GetRooms))).Methods("GET")
	r.Handle("/api/rooms", auth(http.HandlerFunc(roomHandler.CreateRoom))).Methods("POST")
	r.Handle("/api/rooms/order", requirePerm(permissions.ManageRooms, roomHandler.UpdateRoomOrder)).Methods("PUT")
	r.Handle("/api/rooms/{id}", auth(http.HandlerFunc(roomHandler.GetRoom))).Methods("GET")
	r.Handle("/api/rooms/{id}", auth(http.HandlerFunc(roomHandler.UpdateRoom))).Methods("PUT")
	r.Handle("/api/rooms/{id}", auth(http.HandlerFunc(roomHandler.DeleteRoom))).Methods("DELETE")
	r.Handle("/api/rooms/{id}/users", auth(http.HandlerFunc(roomHandler.GetRoomUsers))).Methods("GET")
	r.Handle("/api/rooms/{id}/join", auth(http.HandlerFunc(roomHandler.JoinRoom))).Methods("POST")
	r.Handle("/api/rooms/{id}/leave", auth(http.HandlerFunc(roomHandler.LeaveRoom))).Methods("POST")
	r.Handle("/api/rooms/{room_id}/kick/{user_id}", auth(http.HandlerFunc(roomHandler.KickUser))).Methods("POST")

	// Text channels: reads over REST (VIEW_ROOM checked per request), writes over WebSocket.
	if textChat != nil {
		textChatHandler := handlers.NewTextChatHandler(handlers.TextChatDeps{
			Store: textChat.Store, ReadState: textChat.ReadState, Notify: textChat.Notify,
			RoomService: roomService, Permissions: permissionService, Events: wsHub,
			Media: textChat.Media, Actions: textChat.Actions, DMs: dmService,
			Users: func() []*models.User {
				if userRepo == nil {
					return nil
				}
				users, err := userRepo.GetAll()
				if err != nil {
					log.Printf("[TextChat] Failed to list users for search: %v", err)
				}
				return users
			},
		})
		r.Handle("/api/rooms/{id}/messages", auth(http.HandlerFunc(textChatHandler.GetMessages))).Methods("GET")
		r.Handle("/api/messages/{id}/context", auth(http.HandlerFunc(textChatHandler.GetMessageContext))).Methods("GET")
		r.Handle("/api/chat/unread", auth(http.HandlerFunc(textChatHandler.GetUnread))).Methods("GET")

		// Direct messages (docs/specs/CHAT_SYSTEM.md "Direct messages").
		dmHandler := handlers.NewDMHandler(dmService, permissionService, textChat.Store, wsHub, userLookup)
		r.Handle("/api/dms", auth(http.HandlerFunc(dmHandler.List))).Methods("GET")
		r.Handle("/api/dms", auth(http.HandlerFunc(dmHandler.Open))).Methods("POST")
		r.Handle("/api/users/{id}/block", auth(http.HandlerFunc(dmHandler.Block))).Methods("PUT")
		r.Handle("/api/users/{id}/block", auth(http.HandlerFunc(dmHandler.Unblock))).Methods("DELETE")
		r.Handle("/api/chat/search", auth(http.HandlerFunc(textChatHandler.Search))).Methods("GET")
		// Third-party GIF search config: the search itself runs in the client
		// (docs/specs/CHAT_SYSTEM.md §7.17).
		gifHandler := handlers.NewGIFSearchHandler(cfg.Chat)
		r.Handle("/api/chat/gif-config", auth(http.HandlerFunc(gifHandler.Get))).Methods("GET")
		r.Handle("/api/rooms/{id}/pins", auth(http.HandlerFunc(textChatHandler.GetPins))).Methods("GET")
		r.Handle("/api/rooms/{id}/notify", auth(http.HandlerFunc(textChatHandler.SetNotify))).Methods("PUT")
		if pushDevices != nil {
			pushHandler := handlers.NewPushHandler(pushDevices)
			r.Handle("/api/push/devices", auth(http.HandlerFunc(pushHandler.RegisterDevice))).Methods("POST")
			r.Handle("/api/push/devices", auth(http.HandlerFunc(pushHandler.UnregisterDevice))).Methods("DELETE")
			// Development aid (Settings → App & notifications in dev builds):
			// a test push to the caller's browsers, with each push service's reply.
			if cfg.IsDevelopment() && textChat.Push.WebPushEnabled() {
				r.Handle("/api/push/test", auth(handlers.TestWebPush(textChat.Push))).Methods("POST")
			}
		}

		// Attachments (docs/specs/CHAT_SYSTEM.md §7.12): RBAC per request in the handlers.
		if textChat.Media != nil {
			chatUploadLimit := ratelimit.Every(cfg.ChatMedia.UploadsPerHour, time.Hour)
			uploadHandler := limiter.Middleware("chat-upload", chatUploadLimit, userOrIPKey, http.HandlerFunc(textChatHandler.UploadAttachment))
			r.Handle("/api/rooms/{id}/attachments", auth(uploadHandler)).Methods("POST")
			r.Handle("/api/attachments/urls", auth(http.HandlerFunc(textChatHandler.AttachmentURLs))).Methods("POST")
			r.Handle("/api/attachments/{id}/file", auth(http.HandlerFunc(textChatHandler.AttachmentFile))).Methods("GET")
			r.Handle("/api/attachments/{id}", auth(http.HandlerFunc(textChatHandler.UpdateAttachment))).Methods("PATCH")
			r.Handle("/api/attachments/{id}", auth(http.HandlerFunc(textChatHandler.DeleteAttachment))).Methods("DELETE")
			r.Handle("/api/attachments/{id}/content", auth(http.HandlerFunc(textChatHandler.AttachmentContent))).Methods("GET")
			r.Handle("/api/attachments/{id}/content/retry", auth(http.HandlerFunc(textChatHandler.RetryAttachmentContent))).Methods("POST")
			superadminRouter.HandleFunc("/attachments/extraction", textChatHandler.ExtractionStatus).Methods("GET")
			superadminRouter.HandleFunc("/attachments/extraction/retry-failed", textChatHandler.RetryFailedExtractions).Methods("POST")
			r.Handle("/api/me/attachments", auth(http.HandlerFunc(textChatHandler.ListMyAttachments))).Methods("GET")
			r.Handle("/api/me/attachments/usage", auth(http.HandlerFunc(textChatHandler.MyAttachmentUsage))).Methods("GET")
			r.Handle("/api/me/attachments/bulk", auth(http.HandlerFunc(textChatHandler.BulkMyAttachments))).Methods("POST")
		}
	}

	// Webhooks: managed per channel, posted to with a secret URL (docs/specs/WEBHOOKS.md).
	if textChat != nil && appDB != nil {
		webhookService := service.NewWebhookService(repository.NewWebhookRepository(appDB), avatarService)
		roomHandler.SetWebhooks(webhookService)
		handlers.NewWebhookHandler(webhookService, textChat.Actions, roomService, permissionService).Routes(r, auth)
	}

	// Category routes
	r.Handle("/api/categories", auth(http.HandlerFunc(categoryHandler.GetCategories))).Methods("GET")
	r.Handle("/api/categories", requirePerm(permissions.ManageRooms, categoryHandler.CreateCategory)).Methods("POST")
	r.Handle("/api/categories/reorder", requirePerm(permissions.ManageRooms, categoryHandler.UpdateCategoryOrder)).Methods("PUT")
	r.Handle("/api/categories/{id}", auth(http.HandlerFunc(categoryHandler.RenameCategory))).Methods("PUT")
	r.Handle("/api/categories/{id}", auth(http.HandlerFunc(categoryHandler.DeleteCategory))).Methods("DELETE")

	// RBAC: permissions, roles, assignments, overwrites. Mutations are
	// authorized inside PermissionService (manage_roles + hierarchy).
	r.HandleFunc("/api/permissions/catalog", rbacHandler.GetCatalog).Methods("GET")
	r.Handle("/api/me/permissions", auth(http.HandlerFunc(rbacHandler.GetMyPermissions))).Methods("GET")
	r.Handle("/api/me/color-role", auth(http.HandlerFunc(rbacHandler.SetMyColorRole))).Methods("PUT")
	r.Handle("/api/roles", auth(http.HandlerFunc(rbacHandler.ListRoles))).Methods("GET")
	r.Handle("/api/roles", auth(http.HandlerFunc(rbacHandler.CreateRole))).Methods("POST")
	r.Handle("/api/roles/order", auth(http.HandlerFunc(rbacHandler.ReorderRoles))).Methods("PUT")
	r.Handle("/api/roles/{id}", auth(http.HandlerFunc(rbacHandler.UpdateRole))).Methods("PUT")
	r.Handle("/api/roles/{id}", auth(http.HandlerFunc(rbacHandler.DeleteRole))).Methods("DELETE")
	r.Handle("/api/users/{id}/roles", auth(http.HandlerFunc(rbacHandler.SetUserRoles))).Methods("PUT")
	for _, t := range []struct{ prefix, target string }{
		{"/api/rooms", models.OverwriteTargetRoom},
		{"/api/categories", models.OverwriteTargetCategory},
	} {
		r.Handle(t.prefix+"/{id}/overwrites", auth(rbacHandler.ListOverwrites(t.target))).Methods("GET")
		r.Handle(t.prefix+"/{id}/overwrites/{subject_type}/{subject_id}", auth(rbacHandler.PutOverwrite(t.target))).Methods("PUT")
		r.Handle(t.prefix+"/{id}/overwrites/{subject_type}/{subject_id}", auth(rbacHandler.DeleteOverwrite(t.target))).Methods("DELETE")
	}
	r.Handle("/api/rooms/{id}/permissions_synced", auth(http.HandlerFunc(rbacHandler.SetRoomSync))).Methods("PUT")
	r.Handle("/api/rooms/{id}/viewers", auth(http.HandlerFunc(usersHandler.GetRoomViewers))).Methods("GET")

	// Soundboard: listing needs auth, clip files are public (audio loaders
	// cannot send auth headers). Upload (upload_sounds) and moderation
	// (manage_soundboard) are authorized inside the handlers.
	if soundboardHandler != nil {
		r.Handle("/api/soundboard", auth(http.HandlerFunc(soundboardHandler.ListSounds))).Methods("GET")
		r.HandleFunc("/api/soundboard/{id}/audio", soundboardHandler.GetSoundAudio).Methods("GET")
		soundUploadHandler := limiter.Middleware("soundboard-upload", audioUploadLimit, userOrIPKey, http.HandlerFunc(soundboardHandler.UploadSound))
		r.Handle("/api/soundboard", auth(soundUploadHandler)).Methods("POST")
		r.Handle("/api/admin/soundboard/{id}", auth(http.HandlerFunc(soundboardHandler.UpdateSound))).Methods("PATCH")
		r.Handle("/api/admin/soundboard/{id}", auth(http.HandlerFunc(soundboardHandler.DeleteSound))).Methods("DELETE")
		soundReplaceHandler := limiter.Middleware("soundboard-upload", audioUploadLimit, userOrIPKey, http.HandlerFunc(soundboardHandler.ReplaceSoundAudio))
		r.Handle("/api/admin/soundboard/{id}/audio", auth(soundReplaceHandler)).Methods("PUT")
	}

	// Custom emojis: listing needs auth, images are public (<img> cannot send
	// auth headers). Upload (upload_emojis) and moderation (manage_emojis) are
	// authorized inside the handlers.
	if emojiHandler != nil {
		r.Handle("/api/emojis", auth(http.HandlerFunc(emojiHandler.ListEmojis))).Methods("GET")
		r.HandleFunc("/api/emojis/{id}/image", emojiHandler.GetEmojiImage).Methods("GET")
		// Link preview thumbnails: public like emoji images (<img> sends no
		// Authorization header; ids are random).
		r.HandleFunc("/api/embeds/{id}/image", handlers.EmbedImage(linkPreviews)).Methods("GET")
		emojiUploadHandler := limiter.Middleware("emoji-upload", audioUploadLimit, userOrIPKey, http.HandlerFunc(emojiHandler.UploadEmoji))
		r.Handle("/api/emojis", auth(emojiUploadHandler)).Methods("POST")
		r.Handle("/api/admin/emojis/{id}", auth(http.HandlerFunc(emojiHandler.UpdateEmoji))).Methods("PATCH")
		r.Handle("/api/admin/emojis/{id}", auth(http.HandlerFunc(emojiHandler.DeleteEmoji))).Methods("DELETE")
	}

	// Badges: definitions and who holds them are visible to every signed-in
	// user (profile cards, member list); images are public like emoji images.
	// Mutations are the superadmin's.
	if badgeHandler != nil {
		r.Handle("/api/badges", auth(http.HandlerFunc(badgeHandler.ListBadges))).Methods("GET")
		r.Handle("/api/badges/assignments", auth(http.HandlerFunc(badgeHandler.GetAssignments))).Methods("GET")
		r.HandleFunc("/api/badges/{id}/image", badgeHandler.GetBadgeImage).Methods("GET")
		r.Handle("/api/users/me/displayed-badge", auth(http.HandlerFunc(badgeHandler.SetMyDisplayedBadge))).Methods("PUT")
	}

	// Christmas 2026 seasonal update: advent calendar and trees. Every
	// signed-in user takes part (no permission bit).
	if ny2026Handler != nil {
		r.Handle("/api/ny2026/me", auth(http.HandlerFunc(ny2026Handler.GetState))).Methods("GET")
		r.Handle("/api/ny2026/calendar/{date}/open", auth(withRateLimit("ny2026-open", 30, time.Minute, userOrIPKey, http.HandlerFunc(ny2026Handler.OpenDay)))).Methods("POST")
		r.Handle("/api/ny2026/trees/{userId}", auth(http.HandlerFunc(ny2026Handler.GetTree))).Methods("GET")
		r.Handle("/api/ny2026/trees/{userId}/ornaments", auth(withRateLimit("ny2026-decorate", 30, time.Minute, userOrIPKey, http.HandlerFunc(ny2026Handler.SaveOrnaments)))).Methods("PUT")
	}

	// Orbital Wrapped: the caller's own year-end stats (no permission bit).
	if wrappedHandler != nil {
		r.Handle("/api/wrapped/me", auth(http.HandlerFunc(wrappedHandler.Me))).Methods("GET")
		r.Handle("/api/wrapped/seen", auth(withRateLimit("wrapped-seen", 30, time.Minute, userOrIPKey, http.HandlerFunc(wrappedHandler.Seen)))).Methods("POST")
	}

	// Shared audio management (manage_audio)
	if audioHandler != nil {
		r.Handle("/api/admin/audio/{id}", requirePerm(permissions.ManageAudio, audioHandler.DeleteAudio)).Methods("DELETE")
		r.Handle("/api/admin/audio/{id}", requirePerm(permissions.ManageAudio, audioHandler.RenameAudio)).Methods("PATCH")
	}

	// Themes: gallery and submissions need auth; asset images are public
	// like emoji images (CSS url() sends no Authorization header; ids are
	// random). submit_themes is checked in the handler.
	if themeService != nil {
		themeHandler := handlers.NewThemeHandler(themeService, permissionService)
		themeID := "{id:[0-9a-f-]{36}}"
		r.Handle("/api/themes", auth(http.HandlerFunc(themeHandler.Gallery))).Methods("GET")
		r.Handle("/api/themes", auth(withRateLimit("theme-submit", 10, 24*time.Hour, userOrIPKey, http.HandlerFunc(themeHandler.Submit)))).Methods("POST")
		r.Handle("/api/themes/mine", auth(http.HandlerFunc(themeHandler.Mine))).Methods("GET")
		r.Handle("/api/themes/assets", auth(withRateLimit("theme-asset", 30, time.Hour, userOrIPKey, http.HandlerFunc(themeHandler.UploadAsset)))).Methods("POST")
		r.Handle("/api/themes/assets/import", auth(withRateLimit("theme-asset", 30, time.Hour, userOrIPKey, http.HandlerFunc(themeHandler.ImportAsset)))).Methods("POST")
		r.HandleFunc("/api/themes/assets/"+themeID, themeHandler.AssetImage).Methods("GET")
		r.Handle("/api/themes/"+themeID, auth(http.HandlerFunc(themeHandler.Get))).Methods("GET")
		r.Handle("/api/themes/"+themeID, auth(withRateLimit("theme-submit", 10, 24*time.Hour, userOrIPKey, http.HandlerFunc(themeHandler.Submit)))).Methods("PUT")
		r.Handle("/api/themes/"+themeID, auth(http.HandlerFunc(themeHandler.Delete))).Methods("DELETE")
		// Review (manage_themes, checked in the handler)
		r.Handle("/api/admin/themes", auth(http.HandlerFunc(themeHandler.Pending))).Methods("GET")
		for _, action := range []string{"approve", "deny", "takedown"} {
			r.Handle("/api/admin/themes/"+themeID+"/"+action, auth(themeHandler.Review(action))).Methods("POST")
		}
		r.Handle("/api/themes/"+themeID+"/install", auth(withRateLimit("theme-install", 60, time.Hour, userOrIPKey, http.HandlerFunc(themeHandler.Install)))).Methods("POST")
	}

	// Developer portal: a user's own bots. Guests
	// are refused in the handler; ownership is checked in the service.
	if botService != nil {
		botHandler := handlers.NewBotHandler(botService)
		botPath := "/api/developers/bots/" + handlers.BotIDPattern
		r.Handle("/api/developers/bots", auth(http.HandlerFunc(botHandler.List))).Methods("GET")
		r.Handle("/api/developers/bots", auth(withRateLimit("bot-create", 10, 24*time.Hour, userOrIPKey, http.HandlerFunc(botHandler.Create)))).Methods("POST")
		r.Handle(botPath, auth(http.HandlerFunc(botHandler.Get))).Methods("GET")
		r.Handle("/api/bots/"+handlers.BotIDPattern+"/profile", auth(http.HandlerFunc(botHandler.Profile))).Methods("GET")
		r.Handle("/api/rooms/{id}/bot-commands", auth(http.HandlerFunc(botHandler.RoomCommands))).Methods("GET")
		r.Handle(botPath, auth(http.HandlerFunc(botHandler.Update))).Methods("PATCH")
		r.Handle(botPath, auth(http.HandlerFunc(botHandler.Delete))).Methods("DELETE")
		r.Handle(botPath+"/token", auth(withRateLimit("bot-token", 10, time.Hour, userOrIPKey, http.HandlerFunc(botHandler.RegenerateToken)))).Methods("POST")
		r.Handle(botPath+"/avatar", auth(withRateLimit("bot-avatar", 20, time.Hour, userOrIPKey, http.HandlerFunc(botHandler.UploadAvatar)))).Methods("POST")
		r.Handle(botPath+"/transfer", auth(http.HandlerFunc(botHandler.OfferTransfer))).Methods("POST")
		r.Handle(botPath+"/transfer", auth(http.HandlerFunc(botHandler.CancelTransfer))).Methods("DELETE")
		r.Handle("/api/developers/transfers/"+handlers.BotIDPattern+"/accept", auth(botHandler.AnswerTransfer(true))).Methods("POST")
		r.Handle("/api/developers/transfers/"+handlers.BotIDPattern+"/decline", auth(botHandler.AnswerTransfer(false))).Methods("POST")
	}

	superadminRouter.HandleFunc("/self-check", securityHandler.GetSelfCheck).Methods("GET")
	superadminRouter.HandleFunc("/users", adminHandler.ListUsers).Methods("GET")
	superadminRouter.HandleFunc("/users/guests", adminHandler.DeleteAllGuests).Methods("DELETE")
	superadminRouter.HandleFunc("/users/{id}", adminHandler.DeleteUser).Methods("DELETE")
	superadminRouter.HandleFunc("/logs", adminHandler.ListDebugLogs).Methods("GET")
	superadminRouter.HandleFunc("/logs/{id}", adminHandler.GetDebugLog).Methods("GET")
	superadminRouter.HandleFunc("/client-versions", clientVersionHandler.Get).Methods("GET")
	superadminRouter.HandleFunc("/client-versions", clientVersionHandler.Update).Methods("PUT")
	outboundProxyHandler := handlers.NewOutboundProxyHandler(outboundProxy)
	superadminRouter.HandleFunc("/outbound-proxy", outboundProxyHandler.Get).Methods("GET")
	superadminRouter.HandleFunc("/outbound-proxy", outboundProxyHandler.Update).Methods("PUT")
	superadminRouter.HandleFunc("/outbound-proxy/test", outboundProxyHandler.Test).Methods("POST")
	if wrappedHandler != nil {
		superadminRouter.HandleFunc("/wrapped-message", wrappedHandler.GetMessage).Methods("GET")
		superadminRouter.HandleFunc("/wrapped-message", wrappedHandler.UpdateMessage).Methods("PUT")
	}
	superadminRouter.HandleFunc("/emails", authHandler.ListEmailLog).Methods("GET")
	superadminRouter.HandleFunc("/emails/test", authHandler.SendTestEmail).Methods("POST")
	superadminRouter.HandleFunc("/logs/{id}", adminHandler.DeleteDebugLog).Methods("DELETE")
	if botService != nil {
		botAdmin := handlers.NewBotHandler(botService)
		superadminRouter.HandleFunc("/bots", botAdmin.AdminList).Methods("GET")
		superadminRouter.HandleFunc("/bots/"+handlers.BotIDPattern, botAdmin.AdminUpdate).Methods("PATCH")
		superadminRouter.HandleFunc("/bots/"+handlers.BotIDPattern, botAdmin.AdminDelete).Methods("DELETE")
		for _, action := range []string{"approve", "reject", "suspend", "unsuspend", "official", "unofficial"} {
			superadminRouter.HandleFunc("/bots/"+handlers.BotIDPattern+"/"+action, botAdmin.AdminAction(action)).Methods("POST")
		}
	}
	if badgeHandler != nil {
		superadminRouter.HandleFunc("/badges", badgeHandler.ListBadges).Methods("GET")
		superadminRouter.HandleFunc("/badges/assignments", badgeHandler.GetAssignments).Methods("GET")
		superadminRouter.HandleFunc("/badges", badgeHandler.UploadBadge).Methods("POST")
		superadminRouter.HandleFunc("/badges/{id}", badgeHandler.UpdateBadge).Methods("PATCH")
		superadminRouter.HandleFunc("/badges/{id}/image", badgeHandler.ReplaceBadgeImage).Methods("PUT")
		superadminRouter.HandleFunc("/badges/{id}", badgeHandler.DeleteBadge).Methods("DELETE")
		superadminRouter.HandleFunc("/users/{id}/badges", badgeHandler.SetUserBadges).Methods("PUT")
	}

	// Stats collection routes
	superadminRouter.HandleFunc("/stats/rooms", adminHandler.ListStatsRooms).Methods("GET")
	superadminRouter.HandleFunc("/stats/rooms/{id}", adminHandler.GetRoomStats).Methods("GET")
	superadminRouter.HandleFunc("/stats/rooms/{id}/enable", adminHandler.EnableStats).Methods("POST")
	superadminRouter.HandleFunc("/stats/rooms/{id}/disable", adminHandler.DisableStats).Methods("POST")
	superadminRouter.HandleFunc("/stats/status", adminHandler.GetStatsStatus).Methods("GET")
	superadminRouter.HandleFunc("/analytics/report", adminHandler.GetAnalyticsReport).Methods("GET")

	// Debug log upload route (authenticated users)
	debugLogUploadHandler := limiter.Middleware("debug-log-upload", ratelimit.Every(cfg.RateLimit.DebugLogPerMinute, time.Minute), userOrIPKey, http.HandlerFunc(adminHandler.UploadDebugLog))
	r.Handle("/api/logs", authHandler.AuthMiddleware(debugLogUploadHandler)).Methods("POST")

	// WebSocket routes
	r.HandleFunc("/ws/{roomId}", func(w http.ResponseWriter, r *http.Request) {
		vars := mux.Vars(r)
		roomID := vars["roomId"]
		wsHub.HandleWebSocket(roomID, w, r)
	})

	// Bot gateway: bots authenticate with their own
	// token, never a user JWT.
	if botGateway != nil {
		r.Handle("/api/bot/v1/gateway", botGateway)
		// REST API v1: the same checks as users, with the bot's subject.
		var messages *chatactions.Actions // nil: text channels are disabled
		if textChat != nil {
			messages = textChat.Actions
		}
		botapi.NewREST(botapi.RESTDeps{
			Bots: botService, Messages: messages, Chat: wsHub, Perms: permissionService, DMs: dmService, Users: userLookup,
			RoomActions: roomHandler, RoomState: roomService, Categories: categoryService, Members: botGateway,
			Profile: usersHandler, Voice: wsHub,
		}).Register(r)
	}

	// Global WebSocket endpoint for receiving broadcasts (like room creation)
	r.HandleFunc("/ws", func(w http.ResponseWriter, r *http.Request) {
		wsHub.HandleGlobalWebSocket(w, r)
	})

	// Setup CORS middleware with configured origins
	handler := corsMiddleware(r, cfg.GetCORSOrigins())

	startMetricsServer(cfg.Server.MetricsAddr, wsHub)

	// Start server
	addr := cfg.GetAddress()
	log.Printf("Server listening on %s", addr)

	server := &http.Server{
		Addr:         addr,
		Handler:      handler,
		ReadTimeout:  15 * time.Second,
		WriteTimeout: 15 * time.Second,
		IdleTimeout:  60 * time.Second,
	}

	log.Fatal(server.ListenAndServe())
}

func writeJSON(w http.ResponseWriter, v interface{}) {
	if err := json.NewEncoder(w).Encode(v); err != nil {
		log.Printf("Failed to encode JSON response: %v", err)
	}
}

// healthHandler reports backend health. Meilisearch being down degrades
// text channels only, so it is reported but does not fail the check.
func healthHandler(textChat *websocket.TextChat) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		textChannels := "disabled"
		if textChat != nil {
			textChannels = "ok"
			if !textChat.Store.Ready() || textChat.Store.Health(r.Context()) != nil {
				textChannels = "unavailable"
			}
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		writeJSON(w, map[string]string{
			"status":        "ok",
			"service":       "orbital-backend",
			"version":       version.GetVersion(),
			"text_channels": textChannels,
		})
	}
}

func versionHandler(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	writeJSON(w, map[string]string{
		"version": version.GetVersion(),
	})
}

// corsMiddleware handles CORS headers with configurable origins
func corsMiddleware(next http.Handler, allowedOrigins []string) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Determine which origin to allow
		origin := r.Header.Get("Origin")
		allowedOrigin := ""

		for _, o := range allowedOrigins {
			if o == "*" || o == origin {
				allowedOrigin = o
				break
			}
		}
		// Packaged clients (Electron, Android app) always get their own origin back.
		if allowedOrigin != "*" && config.IsAppOrigin(origin) {
			allowedOrigin = origin
		}

		if allowedOrigin == "" && len(allowedOrigins) > 0 {
			allowedOrigin = allowedOrigins[0]
		}

		w.Header().Set("Access-Control-Allow-Origin", allowedOrigin)
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Authorization, Cache-Control, "+handlers.ClientHeader)

		// Handle preflight requests
		if r.Method == "OPTIONS" {
			w.WriteHeader(http.StatusOK)
			return
		}

		next.ServeHTTP(w, r)
	})
}

// requestLoggingMiddleware logs all HTTP requests
// startMetricsServer serves Prometheus metrics on their own listener, so the
// public reverse proxy (which forwards /api) never exposes them. An empty
// addr turns metrics off.
func startMetricsServer(addr string, hub *websocket.Hub) {
	if addr == "" {
		return
	}
	metrics.SetWebSocketStats(hub.ConnectionStats)
	mux := http.NewServeMux()
	mux.Handle("/metrics", metrics.Handler())
	srv := &http.Server{
		Addr:              addr,
		Handler:           mux,
		ReadHeaderTimeout: 5 * time.Second,
		WriteTimeout:      30 * time.Second,
	}
	log.Printf("Prometheus metrics listening on %s/metrics", addr)
	go func() {
		if err := srv.ListenAndServe(); err != nil {
			log.Printf("Metrics server stopped: %v", err)
		}
	}()
}

func requestLoggingMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		next.ServeHTTP(w, r)
		duration := time.Since(start)
		log.Printf("[%s] %s %s - %v", r.Method, handlers.LoggablePath(r), r.RemoteAddr, duration)
	})
}

// newChatMedia sets up text channel attachments, or returns nil (disabled)
// without S3 config or a database.
func newChatMedia(cfg *config.Config, db *storage.DB) *chatmedia.Service {
	mc := cfg.ChatMedia
	if !mc.Enabled() || db == nil {
		log.Println("CHAT_MEDIA_S3_* is not set (or no database), text channel attachments are disabled")
		return nil
	}
	store, err := chatmedia.NewS3Store(chatmedia.S3Config{
		Endpoint: mc.S3Endpoint, PublicEndpoint: mc.PublicEndpoint(), Bucket: mc.Bucket, Region: mc.Region,
		AccessKey: mc.AccessKey, SecretKey: mc.SecretKey,
	})
	if err != nil {
		log.Printf("Text channel attachments are disabled: %v", err)
		return nil
	}
	const mb = 1024 * 1024
	svc := chatmedia.New(db, store, chatmedia.Limits{
		MaxImageBytes: int64(mc.MaxImageMB) * mb, MaxAudioBytes: int64(mc.MaxAudioMB) * mb,
		MaxVideoBytes: int64(mc.MaxVideoMB) * mb, QuotaBytes: mc.QuotaBytes(),
	})
	log.Printf("Text channel attachments enabled (S3 %s, bucket %s, quota %d MB)", mc.S3Endpoint, mc.Bucket, mc.QuotaMB)
	return svc
}

// newThemeMedia returns the object store for theme images, or nil (theme
// images disabled) without S3 config.
func newThemeMedia(cfg *config.Config) chatmedia.MediaStore {
	mc := cfg.ChatMedia
	if !mc.Enabled() {
		return nil
	}
	store, err := chatmedia.NewS3Store(chatmedia.S3Config{
		Endpoint: mc.S3Endpoint, PublicEndpoint: mc.PublicEndpoint(), Bucket: mc.Bucket, Region: mc.Region,
		AccessKey: mc.AccessKey, SecretKey: mc.SecretKey,
	})
	if err != nil {
		log.Printf("Theme images are disabled: %v", err)
		return nil
	}
	return store
}

// newChatML returns the Immich ML client for image content search, or nil
// (disabled) without CHAT_ML_URL.
func newChatML(cfg *config.Config) *immichml.Client {
	mc := cfg.ChatML
	if !mc.Enabled() {
		log.Println("CHAT_ML_URL is not set, search by image contents is disabled")
		return nil
	}
	opts := immichml.Options{URL: mc.URL, Timeout: time.Duration(mc.TimeoutSeconds) * time.Second}
	if mc.OCREnabled {
		opts.OCRModel = mc.OCRModel
	}
	if mc.CLIPEnabled {
		opts.CLIPModel = mc.CLIPModel
	}
	log.Printf("Search by image contents enabled (Immich ML at %s, OCR %q, CLIP %q)", mc.URL, opts.OCRModel, opts.CLIPModel)
	return immichml.New(opts)
}

// newPush returns the push service: FCM for the Android app and Web Push for
// browsers, each enabled on its own. nil when neither works or there is no
// database.
func newPush(cfg *config.Config, devices *repository.PushDeviceRepository, settings service.AppSettingsStore) *push.Service {
	if devices == nil {
		return nil
	}
	var fcm push.Sender
	if !cfg.Push.Enabled() {
		log.Println("FCM_CREDENTIALS_FILE is not set, mobile push notifications are disabled")
	} else if sender, err := push.NewFCMSender(context.Background(), cfg.Push.FCMCredentialsFile, cfg.Push.FCMCredentialsJSON); err != nil {
		log.Printf("Warning: mobile push notifications are disabled: %v", err)
	} else {
		log.Println("Mobile push notifications enabled (FCM)")
		fcm = sender
	}
	vapid := newVAPID(cfg, settings)
	if fcm == nil && vapid == nil {
		return nil
	}
	svc := push.NewService(fcm, devices)
	if vapid != nil {
		svc.WithWebPush(push.NewWebPushSender(webpush.NewClient(vapid)), vapid.PublicKey())
		log.Println("Web push notifications enabled")
	}
	return svc
}

// VAPID key pair in app_settings: generated once, kept across restarts
// (a new key would invalidate every browser subscription).
const (
	vapidPublicSetting  = "webpush_vapid_public"
	vapidPrivateSetting = "webpush_vapid_private"
)

// newVAPID loads (or creates) the Web Push signing key; nil when Web Push
// can't be used.
func newVAPID(cfg *config.Config, settings service.AppSettingsStore) *webpush.VAPID {
	subject := cfg.VAPIDSubject()
	if subject == "" {
		log.Println("WEBPUSH_SUBJECT is not set and EXTERNAL_URL is not https, web push notifications are disabled")
		return nil
	}
	pub, err1 := settings.Get(vapidPublicSetting)
	priv, err2 := settings.Get(vapidPrivateSetting)
	if err := errors.Join(err1, err2); err != nil {
		log.Printf("Warning: web push notifications are disabled: %v", err)
		return nil
	}
	keys := webpush.Keys{Public: pub, Private: priv}
	if priv == "" {
		if keys, err1 = webpush.GenerateKeys(); err1 != nil {
			log.Printf("Warning: web push notifications are disabled: %v", err1)
			return nil
		}
		if err := errors.Join(settings.Set(vapidPrivateSetting, keys.Private), settings.Set(vapidPublicSetting, keys.Public)); err != nil {
			log.Printf("Warning: web push notifications are disabled: %v", err)
			return nil
		}
		log.Println("Generated a new Web Push (VAPID) key pair")
	}
	v, err := webpush.NewVAPID(keys, subject)
	if err != nil {
		log.Printf("Warning: web push notifications are disabled: %v", err)
		return nil
	}
	return v
}
