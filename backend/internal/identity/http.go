package identity

import (
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"
)

type HTTPHandler struct {
	service      *Service
	yandex       *YandexOAuth
	passkeys     *PasskeyService
	logger       *slog.Logger
	secureCookie bool
	clientIP     func(*http.Request) string
}

func NewHTTPHandler(service *Service, logger *slog.Logger, secureCookie bool) *HTTPHandler {
	return &HTTPHandler{service: service, logger: logger, secureCookie: secureCookie, clientIP: directClientIP}
}

func (h *HTTPHandler) SetYandexOAuth(yandex *YandexOAuth)         { h.yandex = yandex }
func (h *HTTPHandler) SetPasskeyService(passkeys *PasskeyService) { h.passkeys = passkeys }
func (h *HTTPHandler) SetClientIPResolver(resolve func(*http.Request) string) {
	if resolve != nil {
		h.clientIP = resolve
	}
}

func (h *HTTPHandler) Register(mux *http.ServeMux) {
	mux.HandleFunc("POST /api/v1/auth/password/login", h.passwordLogin)
	mux.HandleFunc("POST /api/v1/auth/password/complete", h.passwordComplete)
	mux.HandleFunc("POST /api/v1/auth/email/start", h.startEmail)
	mux.HandleFunc("POST /api/v1/auth/email/complete", h.completeEmail)
	mux.HandleFunc("GET /api/v1/auth/yandex/start", h.startYandex)
	mux.HandleFunc("GET /api/v1/auth/yandex/callback", h.completeYandex)
	mux.HandleFunc("GET /api/v1/auth/passkeys", h.listPasskeys)
	mux.HandleFunc("DELETE /api/v1/auth/passkeys/{credential_id}", h.deletePasskey)
	mux.HandleFunc("POST /api/v1/auth/passkeys/register/begin", h.beginPasskeyRegistration)
	mux.HandleFunc("POST /api/v1/auth/passkeys/register/finish/{ceremony_id}", h.finishPasskeyRegistration)
	mux.HandleFunc("POST /api/v1/auth/passkeys/login/begin", h.beginPasskeyLogin)
	mux.HandleFunc("POST /api/v1/auth/passkeys/login/finish/{ceremony_id}", h.finishPasskeyLogin)
	mux.HandleFunc("POST /api/v1/auth/refresh", h.refreshSession)
	mux.HandleFunc("GET /api/v1/auth/session", h.currentSession)
	mux.HandleFunc("GET /api/v1/auth/sessions", h.listSessions)
	mux.HandleFunc("DELETE /api/v1/auth/sessions/{session_id}", h.revokeSession)
}

func (h *HTTPHandler) startEmail(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Email  string `json:"email"`
		Method string `json:"method"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeAPIError(w, http.StatusBadRequest, "invalid_request", "Invalid request")
		return
	}

	if body.Method != "" && body.Method != "link" && body.Method != "code" {
		w.WriteHeader(400)
		return
	}
	err := h.service.startEmail(r.Context(), body.Email, h.clientIP(r), body.Method)
	switch {
	case err == nil:
		w.WriteHeader(http.StatusAccepted)
	case errors.Is(err, ErrRateLimited):
		w.Header().Set("Retry-After", "900")
		writeAPIError(w, http.StatusTooManyRequests, "rate_limited", "Слишком много запросов. Повторите через 15 минут.")
	case strings.Contains(err.Error(), "invalid email"):
		writeAPIError(w, http.StatusBadRequest, "invalid_email", "Enter a valid email")
	default:
		h.logger.Error("start email login failed", "error", err)
		writeAPIError(w, http.StatusServiceUnavailable, "temporarily_unavailable", "Не удалось отправить код. Почтовый сервис временно недоступен.")
	}
}

func (h *HTTPHandler) completeEmail(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Token string `json:"token"`
		Email string `json:"email"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeAPIError(w, http.StatusBadRequest, "invalid_request", "Invalid request")
		return
	}

	var tokens SessionTokens
	var err error
	if isEmailCode(strings.TrimSpace(body.Token)) {
		tokens, err = h.service.CompleteEmailCodeLogin(r.Context(), body.Email, strings.TrimSpace(body.Token), r.UserAgent(), h.clientIP(r))
	} else {
		tokens, err = h.service.CompleteEmailLogin(r.Context(), body.Token, r.UserAgent(), h.clientIP(r))
	}
	if errors.Is(err, ErrRateLimited) {
		writeAPIError(w, 429, "rate_limited", "Слишком много попыток. Повторите позже.")
		return
	}
	if err != nil {
		if errors.Is(err, ErrInvalidChallenge) {
			writeAPIError(w, http.StatusUnauthorized, "invalid_login_link", "Код неверный или истёк. Запросите новый.")
			return
		}
		h.logger.Error("complete email login failed", "error", err)
		writeAPIError(w, http.StatusServiceUnavailable, "temporarily_unavailable", "Try again later")
		return
	}

	h.writeSessionTokens(w, tokens)
}

func (h *HTTPHandler) startYandex(w http.ResponseWriter, r *http.Request) {
	if h.yandex == nil || !h.yandex.Enabled() {
		writeAPIError(w, http.StatusServiceUnavailable, "yandex_not_configured", "Yandex ID is not configured")
		return
	}
	authorizationURL, err := h.yandex.Start(r.Context(), h.clientIP(r))
	if err != nil {
		h.logger.Error("start yandex oauth failed", "error", err)
		writeAPIError(w, http.StatusServiceUnavailable, "temporarily_unavailable", "Try again later")
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"authorization_url": authorizationURL})
}

func (h *HTTPHandler) completeYandex(w http.ResponseWriter, r *http.Request) {
	if h.yandex == nil || !h.yandex.Enabled() {
		writeAPIError(w, http.StatusServiceUnavailable, "yandex_not_configured", "Yandex ID is not configured")
		return
	}
	base := h.yandex.WebCompleteURL()
	if providerError := strings.TrimSpace(r.URL.Query().Get("error")); providerError != "" {
		h.redirectOAuthResult(w, r, base, "yandex_denied")
		return
	}
	tokens, err := h.yandex.Complete(r.Context(), r.URL.Query().Get("code"), r.URL.Query().Get("state"), r.UserAgent(), h.clientIP(r))
	if err != nil {
		if !errors.Is(err, ErrOAuthState) {
			h.logger.Error("complete yandex oauth failed", "error", err)
		}
		h.redirectOAuthResult(w, r, base, "oauth_failed")
		return
	}
	h.setRefreshCookie(w, tokens.RefreshToken, tokens.RefreshExpiry)
	h.redirectOAuthResult(w, r, base, "")
}

func (h *HTTPHandler) redirectOAuthResult(w http.ResponseWriter, r *http.Request, base, errorCode string) {
	target, err := url.Parse(base)
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "oauth_redirect_invalid", "OAuth redirect is not configured")
		return
	}
	if errorCode != "" {
		query := target.Query()
		query.Set("error", errorCode)
		target.RawQuery = query.Encode()
	}
	http.Redirect(w, r, target.String(), http.StatusSeeOther)
}

func (h *HTTPHandler) listPasskeys(w http.ResponseWriter, r *http.Request) {
	if h.passkeys == nil {
		writeAPIError(w, http.StatusServiceUnavailable, "passkeys_unavailable", "Passkeys are unavailable")
		return
	}
	session, ok := h.authenticateRequest(w, r)
	if !ok {
		return
	}
	items, err := h.passkeys.ListCredentials(r.Context(), session.UserID)
	if err != nil {
		h.logger.Error("list passkeys failed", "error", err, "user_id", session.UserID)
		writeAPIError(w, http.StatusServiceUnavailable, "temporarily_unavailable", "Try again later")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (h *HTTPHandler) deletePasskey(w http.ResponseWriter, r *http.Request) {
	if h.passkeys == nil {
		writeAPIError(w, http.StatusServiceUnavailable, "passkeys_unavailable", "Passkeys are unavailable")
		return
	}
	session, ok := h.authenticateRequest(w, r)
	if !ok {
		return
	}
	if err := h.passkeys.AuthorizeCredentialManagement(r.Context(), session.UserID, session.AuthMethod); err != nil {
		if errors.Is(err, ErrPasskeyStepUp) {
			writeAPIError(w, http.StatusForbidden, "passkey_required", "Passkey sign-in is required to manage passkeys")
			return
		}
		h.logger.Error("passkey management authorization failed", "error", err, "user_id", session.UserID)
		writeAPIError(w, http.StatusServiceUnavailable, "temporarily_unavailable", "Try again later")
		return
	}
	err := h.passkeys.DeleteCredential(r.Context(), session.UserID, r.PathValue("credential_id"))
	if err != nil {
		if errors.Is(err, ErrLastAdminKey) {
			writeAPIError(w, 409, "last_admin_key", "Сначала добавьте резервный ключ доступа")
			return
		}
		if errors.Is(err, ErrPasskeyUnavailable) {
			writeAPIError(w, http.StatusNotFound, "passkey_not_found", "Passkey not found")
			return
		}
		h.logger.Error("delete passkey failed", "error", err, "user_id", session.UserID)
		writeAPIError(w, http.StatusServiceUnavailable, "temporarily_unavailable", "Try again later")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *HTTPHandler) beginPasskeyRegistration(w http.ResponseWriter, r *http.Request) {
	if h.passkeys == nil {
		writeAPIError(w, http.StatusServiceUnavailable, "passkeys_unavailable", "Passkeys are unavailable")
		return
	}
	session, ok := h.authenticateRequest(w, r)
	if !ok {
		return
	}
	if err := h.passkeys.AuthorizeCredentialManagement(r.Context(), session.UserID, session.AuthMethod); err != nil {
		if errors.Is(err, ErrPasskeyStepUp) {
			writeAPIError(w, http.StatusForbidden, "passkey_required", "Passkey sign-in is required to manage passkeys")
			return
		}
		h.logger.Error("passkey management authorization failed", "error", err, "user_id", session.UserID)
		writeAPIError(w, http.StatusServiceUnavailable, "temporarily_unavailable", "Try again later")
		return
	}

	options, ceremonyID, err := h.passkeys.BeginRegistration(r.Context(), session.UserID)
	if err != nil {
		h.logger.Error("begin passkey registration failed", "error", err, "user_id", session.UserID)
		writeAPIError(w, http.StatusServiceUnavailable, "passkeys_unavailable", "Passkeys are unavailable")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ceremony_id": ceremonyID, "options": options})
}

func (h *HTTPHandler) finishPasskeyRegistration(w http.ResponseWriter, r *http.Request) {
	if h.passkeys == nil {
		writeAPIError(w, http.StatusServiceUnavailable, "passkeys_unavailable", "Passkeys are unavailable")
		return
	}
	session, ok := h.authenticateRequest(w, r)
	if !ok {
		return
	}
	if err := h.passkeys.AuthorizeCredentialManagement(r.Context(), session.UserID, session.AuthMethod); err != nil {
		if errors.Is(err, ErrPasskeyStepUp) {
			writeAPIError(w, http.StatusForbidden, "passkey_required", "Passkey sign-in is required to manage passkeys")
			return
		}
		h.logger.Error("passkey management authorization failed", "error", err, "user_id", session.UserID)
		writeAPIError(w, http.StatusServiceUnavailable, "temporarily_unavailable", "Try again later")
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, 1<<20)
	err := h.passkeys.FinishRegistration(r.Context(), session.UserID, r.PathValue("ceremony_id"), r)
	if err != nil {
		if errors.Is(err, ErrPasskeyInvalidCeremony) {
			writeAPIError(w, http.StatusBadRequest, "invalid_passkey_ceremony", "Passkey request expired. Try again")
			return
		}
		h.logger.Warn("finish passkey registration failed", "error", err, "user_id", session.UserID)
		writeAPIError(w, http.StatusBadRequest, "invalid_passkey", "Passkey could not be verified")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *HTTPHandler) beginPasskeyLogin(w http.ResponseWriter, r *http.Request) {
	if h.passkeys == nil {
		writeAPIError(w, http.StatusServiceUnavailable, "passkeys_unavailable", "Passkeys are unavailable")
		return
	}
	options, ceremonyID, err := h.passkeys.BeginLogin(r.Context())
	if err != nil {
		h.logger.Error("begin passkey login failed", "error", err)
		writeAPIError(w, http.StatusServiceUnavailable, "passkeys_unavailable", "Passkeys are unavailable")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ceremony_id": ceremonyID, "options": options})
}

func (h *HTTPHandler) finishPasskeyLogin(w http.ResponseWriter, r *http.Request) {
	if h.passkeys == nil {
		writeAPIError(w, http.StatusServiceUnavailable, "passkeys_unavailable", "Passkeys are unavailable")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 1<<20)
	tokens, err := h.passkeys.FinishLogin(
		r.Context(),
		r.PathValue("ceremony_id"),
		r,
		r.UserAgent(),
		h.clientIP(r),
	)
	if err != nil {
		if errors.Is(err, ErrPasskeyInvalidCeremony) {
			writeAPIError(w, http.StatusBadRequest, "invalid_passkey_ceremony", "Passkey request expired. Try again")
			return
		}
		h.logger.Warn("finish passkey login failed", "error", err)
		writeAPIError(w, http.StatusUnauthorized, "invalid_passkey", "Passkey could not be verified")
		return
	}
	h.writeSessionTokens(w, tokens)
}

func (h *HTTPHandler) refreshSession(w http.ResponseWriter, r *http.Request) {
	cookie, err := r.Cookie("chat_refresh")
	if err != nil || strings.TrimSpace(cookie.Value) == "" {
		h.clearRefreshCookie(w)
		writeAPIError(w, http.StatusUnauthorized, "session_expired", "Session expired")
		return
	}

	tokens, err := h.service.RefreshSession(r.Context(), cookie.Value)
	if err != nil {
		switch {
		case errors.Is(err, ErrRefreshReuse):
			h.clearRefreshCookie(w)
			h.logger.Warn("refresh token reuse detected", "ip", h.clientIP(r))
			writeAPIError(w, http.StatusUnauthorized, "session_revoked", "Session revoked")
		case errors.Is(err, ErrInvalidSession):
			h.clearRefreshCookie(w)
			writeAPIError(w, http.StatusUnauthorized, "session_expired", "Session expired")
		default:
			// A temporary DB/network failure is not evidence of an expired
			// session. Retain the browser's refresh cookie so it can retry.
			h.logger.Error("refresh session failed", "error", err)
			w.Header().Set("Retry-After", "5")
			writeAPIError(w, http.StatusServiceUnavailable, "temporarily_unavailable", "Try again later")
		}
		return
	}

	h.writeSessionTokens(w, tokens)
}

func (h *HTTPHandler) currentSession(w http.ResponseWriter, r *http.Request) {
	session, ok := h.authenticateRequest(w, r)
	if !ok {
		return
	}
	// Navigation is not authorization: admin routes still enforce roles and passkey step-up.
	adminEntry := false
	passwordAdmin := false
	if store, ok := h.service.store.(*PostgresStore); ok {
		_ = store.pool.QueryRow(r.Context(), `SELECT
   EXISTS(SELECT 1 FROM admin_users WHERE user_id=$1::uuid AND status='active')
   OR EXISTS(SELECT 1 FROM user_identities WHERE user_id=$1::uuid AND provider='email'
    AND verified_at IS NOT NULL AND email_normalized=$2)`, session.UserID, PasswordAdminEmail).Scan(&adminEntry)
		_ = store.pool.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM user_identities WHERE user_id=$1::uuid AND provider='email' AND verified_at IS NOT NULL AND email_normalized=$2)`, session.UserID, PasswordAdminEmail).Scan(&passwordAdmin)
	}
	writeJSON(w, http.StatusOK, struct {
		AuthenticatedSession
		AdminEntry    bool `json:"admin_entry"`
		PasswordAdmin bool `json:"admin_password_login"`
	}{session, adminEntry, passwordAdmin})
}

func (h *HTTPHandler) listSessions(w http.ResponseWriter, r *http.Request) {
	current, ok := h.authenticateRequest(w, r)
	if !ok {
		return
	}
	items, err := h.service.ListSessions(r.Context(), current.UserID)
	if err != nil {
		h.logger.Error("list sessions failed", "error", err, "user_id", current.UserID)
		writeAPIError(w, http.StatusServiceUnavailable, "temporarily_unavailable", "Try again later")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items, "current_session_id": current.SessionID})
}

func (h *HTTPHandler) revokeSession(w http.ResponseWriter, r *http.Request) {
	current, ok := h.authenticateRequest(w, r)
	if !ok {
		return
	}
	targetSessionID := strings.TrimSpace(r.PathValue("session_id"))
	if targetSessionID == "" || len(targetSessionID) > 64 {
		writeAPIError(w, http.StatusBadRequest, "invalid_session", "Invalid session")
		return
	}
	if err := h.service.RevokeSession(r.Context(), current.UserID, targetSessionID); err != nil {
		if errors.Is(err, ErrInvalidSession) {
			writeAPIError(w, http.StatusNotFound, "session_not_found", "Session not found")
			return
		}
		h.logger.Error("revoke session failed", "error", err, "user_id", current.UserID)
		writeAPIError(w, http.StatusServiceUnavailable, "temporarily_unavailable", "Try again later")
		return
	}
	if targetSessionID == current.SessionID {
		h.clearRefreshCookie(w)
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *HTTPHandler) authenticateRequest(w http.ResponseWriter, r *http.Request) (AuthenticatedSession, bool) {
	rawToken, ok := bearerToken(r.Header.Get("Authorization"))
	if !ok {
		writeAPIError(w, http.StatusUnauthorized, "unauthorized", "Authentication required")
		return AuthenticatedSession{}, false
	}
	session, err := h.service.AuthenticateAccessToken(r.Context(), rawToken)
	if err != nil {
		if errors.Is(err, ErrInvalidSession) {
			writeAPIError(w, http.StatusUnauthorized, "unauthorized", "Authentication required")
		} else {
			h.logger.Error("access session validation failed", "error", err)
			w.Header().Set("Retry-After", "5")
			writeAPIError(w, http.StatusServiceUnavailable, "temporarily_unavailable", "Try again later")
		}
		return AuthenticatedSession{}, false
	}
	return session, true
}

func bearerToken(header string) (string, bool) {
	parts := strings.Fields(header)
	if len(parts) != 2 || !strings.EqualFold(parts[0], "Bearer") || len(parts[1]) > 512 {
		return "", false
	}
	return parts[1], true
}

func (h *HTTPHandler) writeSessionTokens(w http.ResponseWriter, tokens SessionTokens) {
	h.setRefreshCookie(w, tokens.RefreshToken, tokens.RefreshExpiry)
	writeJSON(w, http.StatusOK, map[string]any{
		"user_id":           tokens.UserID,
		"session_id":        tokens.SessionID,
		"auth_method":       tokens.AuthMethod,
		"access_token":      tokens.AccessToken,
		"access_expires_at": tokens.AccessExpiry,
	})
}

func (h *HTTPHandler) setRefreshCookie(w http.ResponseWriter, token string, expiry time.Time) {
	http.SetCookie(w, &http.Cookie{
		Name:     "chat_refresh",
		Value:    token,
		Path:     "/api/v1/auth",
		HttpOnly: true,
		Secure:   h.secureCookie,
		SameSite: http.SameSiteStrictMode,
		Expires:  expiry,
		MaxAge:   maxAgeUntil(expiry),
	})
}

func (h *HTTPHandler) clearRefreshCookie(w http.ResponseWriter) {
	http.SetCookie(w, &http.Cookie{
		Name:     "chat_refresh",
		Value:    "",
		Path:     "/api/v1/auth",
		HttpOnly: true,
		Secure:   h.secureCookie,
		SameSite: http.SameSiteStrictMode,
		Expires:  time.Unix(1, 0),
		MaxAge:   -1,
	})
}

func maxAgeUntil(expiry time.Time) int {
	seconds := int(time.Until(expiry).Seconds())
	if seconds < 0 {
		return 0
	}
	return seconds
}

func decodeJSON(w http.ResponseWriter, r *http.Request, destination any) error {
	r.Body = http.MaxBytesReader(w, r.Body, 8<<10)
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(destination); err != nil {
		return err
	}
	var trailing any
	if err := decoder.Decode(&trailing); err != io.EOF {
		return errors.New("request must contain exactly one JSON value")
	}
	return nil
}

func writeAPIError(w http.ResponseWriter, status int, code, message string) {
	writeJSON(w, status, map[string]any{"error": map[string]string{"code": code, "message": message}})
}

func writeJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}

func directClientIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err == nil {
		return host
	}
	return strings.TrimSpace(r.RemoteAddr)
}
