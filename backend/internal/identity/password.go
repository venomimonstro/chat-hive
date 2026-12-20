package identity

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"errors"
	"net/http"
	"net/netip"
	"strings"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"golang.org/x/crypto/argon2"
)

var passwordWorkers = make(chan struct{}, 2)
var errInvalidPassword = errors.New("invalid password credentials")

func validNewPassword(p string) bool {
	return utf8.ValidString(p) && utf8.RuneCountInString(p) >= 12 && len(p) <= 512
}

func derivePassword(password string, salt []byte) []byte {
	return argon2.IDKey([]byte(password), salt, 3, 64*1024, 1, 32)
}
func encodePassword(password string) ([]byte, error) {
	salt := make([]byte, 16)
	if _, err := rand.Read(salt); err != nil {
		return nil, err
	}
	return append(salt, derivePassword(password, salt)...), nil
}
func verifyPassword(password string, secret []byte) bool {
	valid := len(secret) == 48
	if !valid {
		secret = make([]byte, 48)
	}
	match := subtle.ConstantTimeCompare(derivePassword(password, secret[:16]), secret[16:]) == 1
	return valid && match
}

func (s *PostgresStore) reservePasswordAttempt(ctx context.Context, email, source string) error {
	if addr, err := netip.ParseAddr(source); err == nil {
		addr = addr.Unmap()
		source = addr.String()
		if addr.Is6() {
			source = netip.PrefixFrom(addr, 64).Masked().String()
		}
	} else {
		source = "unknown"
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	if _, err = tx.Exec(ctx, "SELECT pg_advisory_xact_lock(7361,hashtext($1))", email); err != nil {
		return err
	}
	if _, err = tx.Exec(ctx, "SELECT pg_advisory_xact_lock(7362,hashtext($1))", source); err != nil {
		return err
	}
	var limited bool
	if err = tx.QueryRow(ctx, `SELECT (SELECT count(*) FROM password_attempts WHERE email=$1 AND created_at>now()-interval '15 minutes')>=8 OR (SELECT count(*) FROM password_attempts WHERE source=$2 AND created_at>now()-interval '15 minutes')>=20`, email, source).Scan(&limited); err != nil {
		return err
	}
	if limited {
		return ErrRateLimited
	}
	if _, err = tx.Exec(ctx, "INSERT INTO password_attempts(email,source) VALUES($1,$2)", email, source); err != nil {
		return err
	}
	if _, err = tx.Exec(ctx, "DELETE FROM password_attempts WHERE ctid IN (SELECT ctid FROM password_attempts WHERE created_at<now()-interval '1 day' LIMIT 100)"); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (h *HTTPHandler) passwordComplete(w http.ResponseWriter, r *http.Request) {
	var b struct {
		Email    string `json:"email"`
		Token    string `json:"token"`
		Password string `json:"password"`
	}
	if decodeJSON(w, r, &b) != nil {
		writeAPIError(w, 400, "invalid_request", "Некорректный запрос")
		return
	}
	email, err := normalizeEmail(b.Email)
	code := strings.ToUpper(strings.TrimSpace(b.Token))
	if err != nil || (!isEmailCode(code) && len(code) != 13) {
		writeAPIError(w, 400, "invalid_login_link", "Проверьте почту и код подтверждения")
		return
	}
	if !validNewPassword(b.Password) {
		writeAPIError(w, 400, "invalid_password", "Пароль должен содержать не менее 12 символов и не более 512 байт")
		return
	}
	db, ok := h.service.store.(*PostgresStore)
	if !ok {
		writeAPIError(w, 503, "temporarily_unavailable", "Вход временно недоступен")
		return
	}
	var tokenHash []byte
	if isEmailCode(code) {
		tokenHash, err = db.emailCodeProof(r.Context(), email, code, h.clientIP(r))
	} else {
		tokenHash = hashToken(code)
	}
	if err != nil {
		h.passwordError(w, err)
		return
	}
	var exists bool
	err = db.pool.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM login_challenges WHERE email_normalized=$1 AND token_hash=$2 AND consumed_at IS NULL AND expires_at>now())`, email, tokenHash).Scan(&exists)
	if err != nil {
		h.passwordError(w, err)
		return
	}
	if !exists {
		h.passwordError(w, ErrInvalidChallenge)
		return
	}

	select {
	case passwordWorkers <- struct{}{}:
		defer func() { <-passwordWorkers }()
	default:
		h.passwordError(w, ErrRateLimited)
		return
	}
	secret, err := encodePassword(b.Password)
	if err != nil {
		h.passwordError(w, err)
		return
	}
	id, err := db.consumeEmailProof(r.Context(), tokenHash, h.service.now(), email, secret)
	if err != nil {
		h.passwordError(w, err)
		return
	}
	tokens, err := h.service.sessionForMethod(r.Context(), id, r.UserAgent(), h.clientIP(r), "password")
	if err != nil {
		h.passwordError(w, err)
		return
	}
	h.writeSessionTokens(w, tokens)
}

func (h *HTTPHandler) passwordLogin(w http.ResponseWriter, r *http.Request) {
	var b struct {
		Email    string `json:"email"`
		Password string `json:"password"`
	}
	if decodeJSON(w, r, &b) != nil {
		writeAPIError(w, 400, "invalid_request", "Некорректный запрос")
		return
	}
	email, err := normalizeEmail(b.Email)
	if err != nil || len(b.Password) == 0 || len(b.Password) > 512 {
		h.passwordError(w, errInvalidPassword)
		return
	}
	db, ok := h.service.store.(*PostgresStore)
	if !ok {
		writeAPIError(w, 503, "temporarily_unavailable", "Вход временно недоступен")
		return
	}
	select {
	case passwordWorkers <- struct{}{}:
		defer func() { <-passwordWorkers }()
	default:
		h.passwordError(w, ErrRateLimited)
		return
	}
	ctx := r.Context()
	if err = db.reservePasswordAttempt(ctx, email, h.clientIP(r)); err != nil {
		h.passwordError(w, err)
		return
	}
	tx, err := db.pool.Begin(ctx)
	if err != nil {
		h.passwordError(w, err)
		return
	}
	defer tx.Rollback(ctx)
	var id string
	var secret []byte
	err = tx.QueryRow(ctx, `SELECT p.user_id::text,p.secret FROM user_passwords p JOIN user_identities i ON i.user_id=p.user_id JOIN users u ON u.id=p.user_id WHERE i.provider='email' AND i.email_normalized=$1 AND i.verified_at IS NOT NULL AND u.status='active' FOR SHARE OF p`, email).Scan(&id, &secret)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		h.passwordError(w, err)
		return
	}
	if !verifyPassword(b.Password, secret) || id == "" {
		h.passwordError(w, errInvalidPassword)
		return
	}
	if err = provisionPasswordOwner(ctx, tx, id, email); err != nil {
		h.passwordError(w, err)
		return
	}
	tokens, access, refresh, err := h.service.newSessionTokens(h.service.now())
	if err != nil {
		h.passwordError(w, err)
		return
	}
	tokens.UserID = id
	tokens.AuthMethod = "password"
	tokens.SessionID, err = createSession(ctx, tx, CreateSessionInput{UserID: id, AuthMethod: "password", AccessTokenHash: access, RefreshTokenHash: refresh, UserAgent: truncate(r.UserAgent(), 512), IP: h.clientIP(r), AccessExpiresAt: tokens.AccessExpiry, RefreshExpiresAt: tokens.RefreshExpiry})
	if err != nil {
		h.passwordError(w, err)
		return
	}
	if err = tx.Commit(ctx); err != nil {
		h.passwordError(w, err)
		return
	}
	h.writeSessionTokens(w, tokens)
}

func (h *HTTPHandler) passwordError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, ErrRateLimited):
		w.Header().Set("Retry-After", "900")
		writeAPIError(w, 429, "rate_limited", "Слишком много попыток. Попробуйте позже.")
	case errors.Is(err, ErrInvalidChallenge):
		writeAPIError(w, 401, "invalid_login_link", "Код неверный или истёк. Запросите новый.")
	case errors.Is(err, errInvalidPassword):
		writeAPIError(w, 401, "invalid_credentials", "Неверная почта или пароль. Можно войти по коду.")
	default:
		h.logger.Error("password operation failed", "error", err)
		writeAPIError(w, 503, "temporarily_unavailable", "Вход временно недоступен")
	}
}
