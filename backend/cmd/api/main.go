package main

import (
	"context"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/venomimonstro/chat-hive/backend/internal/accountdata"
	"github.com/venomimonstro/chat-hive/backend/internal/admin"
	"github.com/venomimonstro/chat-hive/backend/internal/channels"
	"github.com/venomimonstro/chat-hive/backend/internal/communities"
	"github.com/venomimonstro/chat-hive/backend/internal/config"
	"github.com/venomimonstro/chat-hive/backend/internal/featureflags"
	"github.com/venomimonstro/chat-hive/backend/internal/feed"
	"github.com/venomimonstro/chat-hive/backend/internal/groups"
	"github.com/venomimonstro/chat-hive/backend/internal/growth"
	"github.com/venomimonstro/chat-hive/backend/internal/httpserver"
	"github.com/venomimonstro/chat-hive/backend/internal/identity"
	"github.com/venomimonstro/chat-hive/backend/internal/legal"
	"github.com/venomimonstro/chat-hive/backend/internal/media"
	"github.com/venomimonstro/chat-hive/backend/internal/messaging"
	"github.com/venomimonstro/chat-hive/backend/internal/moderation"
	"github.com/venomimonstro/chat-hive/backend/internal/notifications"
	"github.com/venomimonstro/chat-hive/backend/internal/onboarding"
	"github.com/venomimonstro/chat-hive/backend/internal/posts"
	"github.com/venomimonstro/chat-hive/backend/internal/preferences"
	"github.com/venomimonstro/chat-hive/backend/internal/realtime"
	"github.com/venomimonstro/chat-hive/backend/internal/requestmeta"
	"github.com/venomimonstro/chat-hive/backend/internal/requests"
	"github.com/venomimonstro/chat-hive/backend/internal/search"
	"github.com/venomimonstro/chat-hive/backend/internal/securityevents"
	"github.com/venomimonstro/chat-hive/backend/internal/social"
)

func main() {
	logger := slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo}))
	cfg, err := config.Load()
	launchMode := strings.TrimSpace(os.Getenv("CHAT_LAUNCH_MODE"))
	if launchMode == "" {
		launchMode = "core"
	}
	if launchMode != "core" && launchMode != "full" {
		logger.Error("invalid CHAT_LAUNCH_MODE (must be core or full)")
		os.Exit(1)
	}
	if cfg.Environment == "production" && launchMode == "full" && os.Getenv("CHAT_ENABLE_FUTURE_FEATURES") != "I_ACCEPT_FULL_RELEASE_RISK" {
		logger.Error("full release blocked in production without explicit acknowledgement")
		os.Exit(1)
	}
	coreLaunch := launchMode == "core"
	if err != nil {
		logger.Error("configuration error", "error", err)
		os.Exit(1)
	}
	startupCtx, cancelStartup := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancelStartup()
	pool, err := pgxpool.New(startupCtx, cfg.DatabaseURL)
	if err != nil {
		logger.Error("database pool creation failed", "error", err)
		os.Exit(1)
	}
	defer pool.Close()
	if err := pool.Ping(startupCtx); err != nil {
		logger.Error("database unavailable", "error", err)
		os.Exit(1)
	}

	store := identity.NewPostgresStore(pool)
	var sender identity.MagicLinkSender
	if cfg.Environment == "production" {
		sender, err = identity.NewSMTPMagicLinkSender(identity.SMTPConfig{Addr: cfg.SMTPAddr, Username: cfg.SMTPUsername, Password: cfg.SMTPPassword, From: cfg.SMTPFrom, BaseURL: cfg.MagicLinkBaseURL})
	} else {
		sender, err = identity.NewLogMagicLinkSender(logger, cfg.MagicLinkBaseURL)
	}
	if err != nil {
		logger.Error("magic link sender configuration failed", "error", err)
		os.Exit(1)
	}

	clientIPResolver, err := requestmeta.NewClientIPResolver(cfg.TrustedProxyCIDRs)
	if err != nil {
		logger.Error("trusted proxy configuration failed", "error", err)
		os.Exit(1)
	}

	identityService := identity.NewService(store, sender)
	identityHTTP := identity.NewHTTPHandler(identityService, logger, cfg.CookieSecure)
	identityHTTP.SetClientIPResolver(clientIPResolver.Resolve)
	passkeyService, err := identity.NewPasskeyService(store, identityService, cfg.WebOrigin)
	if err != nil {
		logger.Error("passkey configuration failed", "error", err)
		os.Exit(1)
	}
	identityHTTP.SetPasskeyService(passkeyService)
	if cfg.YandexClientID != "" {
		identityHTTP.SetYandexOAuth(identity.NewYandexOAuth(store, identity.YandexConfig{ClientID: cfg.YandexClientID, RedirectURL: cfg.YandexRedirectURL, WebCompleteURL: cfg.WebOrigin + "/auth/yandex-complete"}))
	}

	notificationService := notifications.NewService(notifications.NewPostgresStore(pool))
	notificationHTTP := notifications.NewHTTPHandler(notificationService, identityService, logger)
	accountDataHTTP := accountdata.NewHTTPHandler(accountdata.NewStore(pool), identityService, logger)
	preferencesHTTP := preferences.NewHandler(pool, identityService, logger)

	onboardingService := onboarding.NewService(onboarding.NewPostgresStore(pool))
	onboardingService.SetCoreOnly(coreLaunch)
	onboardingHTTP := onboarding.NewHTTPHandler(onboardingService, identityService, logger)
	socialHTTP := social.NewHTTPHandler(social.NewService(social.NewPostgresStore(pool)), identityService, logger)
	messagingStore := messaging.NewPostgresStore(pool)
	messagingStore.SetCoreOnly(true)
	messagingService := messaging.NewService(messagingStore)
	messagingHTTP := messaging.NewHTTPHandler(messagingService, identityService, logger)
	reactionBatchHTTP := messaging.NewReactionBatchHTTPHandler(messaging.NewReactionBatchService(messagingStore), identityService, logger)
	growthHTTP := growth.NewHTTPHandler(growth.NewStore(pool), identityService, logger)
	groupStore := groups.NewPostgresStore(pool)
	groupsHTTP := groups.NewHTTPHandler(groups.NewService(groupStore), identityService, logger)
	groupModerationHTTP := groups.NewModerationHTTPHandler(groups.NewModerationService(groupStore), identityService, logger)
	invitePreviewHTTP := groups.NewInvitePreviewHTTPHandler(groups.NewInvitePreviewService(groupStore), logger)
	postsHTTP := posts.NewHTTPHandler(posts.NewService(posts.NewPostgresStore(pool)), identityService, logger)
	feedHTTP := feed.NewHTTPHandler(feed.NewService(feed.NewPostgresStore(pool)), identityService, logger)
	searchHTTP := search.NewHTTPHandler(search.NewService(search.NewPostgresStore(pool)), identityService, logger)
	requestHTTP := requests.NewHTTPHandler(requests.NewService(requests.NewPostgresStore(pool)), identityService, logger)
	moderationHTTP := moderation.NewHTTPHandler(moderation.NewService(moderation.NewPostgresStore(pool)), identityService, logger)
	adminHTTP := admin.NewHTTPHandler(admin.NewService(admin.NewPostgresStore(pool)), identityService, logger)
	adminHTTP.SetClientIPResolver(clientIPResolver.Resolve)
	communityHTTP := communities.NewHTTPHandler(communities.NewService(communities.NewPostgresStore(pool)), identityService, logger)
	channelHTTP := channels.NewHTTPHandler(channels.NewService(channels.NewPostgresStore(pool)), identityService, logger)

	realtimeHub := realtime.NewHub()
	realtimeHTTP := realtime.NewHTTPHandler(identityService, realtimeHub, logger, cfg.WebOrigin)
	realtimeHTTP.SetSessionCheck(func(ctx context.Context, user, sid string) bool {
		var ok bool
		err := pool.QueryRow(ctx, `SELECT EXISTS(SELECT FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.id=$1 AND s.user_id=$2 AND s.revoked_at IS NULL AND s.expires_at>now() AND u.status='active')`, sid, user).Scan(&ok)
		return err == nil && ok
	})
	adminHTTP.SetRuntimeSnapshot(func() admin.RuntimeSnapshot {
		realtimeMetrics := realtimeHub.Metrics()
		dbStats := pool.Stat()
		return admin.RuntimeSnapshot{
			RealtimeConnections: realtimeMetrics.Connections,
			RealtimePublished:   realtimeMetrics.Published,
			RealtimeDropped:     realtimeMetrics.Dropped,
			DBAcquired:          dbStats.AcquiredConns(),
			DBIdle:              dbStats.IdleConns(),
			DBMax:               dbStats.MaxConns(),
			DBAcquireCount:      dbStats.AcquireCount(),
			DBAcquireDurationMS: dbStats.AcquireDuration().Milliseconds(),
			GeneratedAt:         time.Now().UTC(),
		}
	})
	runtimeCtx, cancelRuntime := context.WithCancel(context.Background())
	defer cancelRuntime()
	realtimeListener := realtime.NewListener(pool, realtimeHub, logger)
	realtimeListener.SetCoreOnly(true)
	go realtimeListener.Run(runtimeCtx)

	app := httpserver.New(logger)
	app.SetCoreLaunch(coreLaunch)
	app.SetRouteMiddleware(func(next http.Handler) http.Handler { return legal.Middleware(pool, next) })
	// These routes are the whole first-release public product. Keep them
	// registered even if optional future integrations are misconfigured.
	calls := identity.NewCodeCall(pool, os.Getenv("CHAT_INTEGRATION_KEY"))
	app.Register(func(mux *http.ServeMux) { identityHTTP.RegisterCalls(mux, calls); adminHTTP.RegisterCalls(mux, calls) })
	app.Register(identityHTTP.Register)
	app.Register(func(m *http.ServeMux) { legal.Register(m, pool, cfg.CookieSecure); adminHTTP.RegisterLegal(m, pool) })
	app.Register(func(mux *http.ServeMux) { messagingHTTP.RegisterTools(mux, messagingStore) })
	app.Register(accountDataHTTP.Register)
	app.Register(preferencesHTTP.Register)
	app.Register(onboardingHTTP.Register)
	if coreLaunch {
		app.Register(socialHTTP.RegisterCore)
		app.Register(messagingHTTP.RegisterCore)
	} else {
		app.Register(socialHTTP.Register)
		app.Register(messagingHTTP.Register)
	}
	app.Register(growthHTTP.Register)
	app.Register(requestHTTP.Register)
	app.Register(adminHTTP.Register) // Privileged operational oversight.
	app.Register(func(m *http.ServeMux) {
		rooms := http.NewServeMux()
		groupsHTTP.Register(rooms)
		if !coreLaunch {
			groupModerationHTTP.Register(rooms)
			invitePreviewHTTP.Register(rooms)
		}
		gate := func(w http.ResponseWriter, r *http.Request) {
			var enabled bool
			if pool.QueryRow(r.Context(), "SELECT enabled FROM group_policy").Scan(&enabled) != nil || !enabled {
				http.NotFound(w, r)
				return
			}
			rooms.ServeHTTP(w, r)
		}
		m.HandleFunc("/api/v1/groups", gate)
		m.HandleFunc("/api/v1/groups/", gate)
		adminHTTP.RegisterGroupPolicy(m, pool)
		adminHTTP.RegisterControl(m, pool)
	})
	app.Register(realtimeHTTP.Register)
	app.Register(func(m *http.ServeMux) { notificationHTTP.RegisterDelivery(m, pool, runtimeCtx, coreLaunch) })
	if !coreLaunch {
		// Future capabilities are not merely hidden by CSS; their HTTP
		// handlers are not registered at all in core mode.
		app.Register(reactionBatchHTTP.Register)

		app.Register(postsHTTP.Register)
		app.Register(feedHTTP.Register)
		app.Register(searchHTTP.Register)
		app.Register(moderationHTTP.Register)
		app.Register(communityHTTP.Register)
		app.Register(channelHTTP.Register)
		app.Register(notificationHTTP.Register)
		mediaFiles, mediaErr := media.NewFileStorageFromEnv()
		if mediaErr != nil {
			logger.Error("media storage configuration failed", "error", mediaErr)
			os.Exit(1)
		}
		mediaHTTP := media.NewHTTPHandler(
			media.NewService(media.NewPostgresStore(pool), mediaFiles),
			identityService, logger)
		app.Register(mediaHTTP.Register)
	}
	app.SetReadiness(pool.Ping)
	app.SetAllowedOrigin(cfg.WebOrigin)
	app.SetSecurityEventSink(securityevents.NewPostgresStore(pool))
	app.SetClientIPResolver(clientIPResolver.Resolve)
	app.SetOperationalGate(featureflags.NewStore(pool))
	pressureGate := httpserver.NewPressureGate(85, 70)
	app.SetDegradedCheck(func() bool {
		stats := pool.Stat()
		return pressureGate.Update(stats.AcquiredConns(), stats.MaxConns())
	})

	server := &http.Server{Addr: cfg.HTTPAddr, Handler: app.Handler(), ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 15 * time.Second, WriteTimeout: 15 * time.Second, IdleTimeout: 60 * time.Second, MaxHeaderBytes: 1 << 20}
	serverErr := make(chan error, 1)
	go func() {
		logger.Info("CHAT API starting", "addr", cfg.HTTPAddr, "environment", cfg.Environment)
		serverErr <- server.ListenAndServe()
	}()

	signalCtx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	go messagingStore.ExpireFiles(signalCtx)
	if mailer, ok := sender.(messaging.Mailer); ok {
		go messagingStore.Remind(signalCtx, mailer)
	}
	defer stop()
	select {
	case err := <-serverErr:
		cancelRuntime()
		if err != nil && err != http.ErrServerClosed {
			logger.Error("HTTP server failed", "error", err)
			os.Exit(1)
		}
	case <-signalCtx.Done():
		cancelRuntime()
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if err := server.Shutdown(shutdownCtx); err != nil {
			logger.Error("graceful shutdown failed", "error", err)
			os.Exit(1)
		}
		logger.Info("CHAT API stopped")
	}
}
