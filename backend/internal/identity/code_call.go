package identity

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"net/netip"
	"net/url"
	"regexp"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

var errUnavailable = errors.New("code call unavailable")
var mobile = regexp.MustCompile("^79[0-9]{9}$")

func NormalizeMobile(raw string) string {
	n := strings.NewReplacer(" ", "", "-", "", "(", "", ")", "").Replace(strings.TrimSpace(raw))
	if strings.HasPrefix(n, "8") {
		n = "7" + n[1:]
	} else {
		n = strings.TrimPrefix(n, "+")
	}
	if !mobile.MatchString(n) {
		return ""
	}
	return n
}

type CodeCall struct {
	pool   *pgxpool.Pool
	vault  cipher.AEAD
	client *http.Client
}
type CallSettings struct {
	Enabled    bool `json:"enabled"`
	Configured bool `json:"configured"`
	VaultReady bool `json:"vault_ready"`
	Limit      int  `json:"daily_limit"`
	Today      int  `json:"today"`
	Failures   int  `json:"failures"`
}
type CallUpdate struct {
	Enabled bool   `json:"enabled"`
	Limit   int    `json:"daily_limit"`
	APIID   string `json:"api_id"`
	Remove  bool   `json:"remove"`
}

func NewCodeCall(pool *pgxpool.Pool, secret string) *CodeCall {
	c := &CodeCall{pool: pool, client: &http.Client{Timeout: 8 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}
	if key, err := hex.DecodeString(secret); err == nil && len(key) == 32 {
		block, _ := aes.NewCipher(key)
		c.vault, _ = cipher.NewGCMWithRandomNonce(block)
	}
	return c
}
func (c *CodeCall) key(data []byte) string {
	if c.vault == nil || len(data) < c.vault.Overhead() {
		return ""
	}
	plain, err := c.vault.Open(nil, nil, data, []byte("sms.ru/code/call"))
	if err != nil {
		return ""
	}
	return string(plain)
}
func (c *CodeCall) Settings(ctx context.Context) (CallSettings, error) {
	var s CallSettings
	var data []byte
	err := c.pool.QueryRow(ctx, `SELECT enabled,credential,daily_limit,
 (SELECT count(*) FROM code_call_requests WHERE created_at>=date_trunc('day',now(),'Europe/Moscow')),
 (SELECT count(*) FROM code_call_requests WHERE state='failed' AND created_at>=date_trunc('day',now(),'Europe/Moscow'))
 FROM code_call_settings`).Scan(&s.Enabled, &data, &s.Limit, &s.Today, &s.Failures)
	s.VaultReady = c.vault != nil
	s.Configured = c.key(data) != ""
	return s, err
}
func (c *CodeCall) Update(ctx context.Context, u CallUpdate) error {
	u.APIID = strings.TrimSpace(u.APIID)
	if u.Limit < 1 || u.Limit > 10000 || u.Remove && (u.Enabled || u.APIID != "") {
		return errUnavailable
	}
	tx, err := c.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	var data []byte
	if err = tx.QueryRow(ctx, "SELECT credential FROM code_call_settings FOR UPDATE").Scan(&data); err != nil {
		return err
	}
	if u.Remove {
		data = nil
	}
	if u.APIID != "" {
		if c.vault == nil || len(u.APIID) < 12 || len(u.APIID) > 256 {
			return errUnavailable
		}
		data = c.vault.Seal(nil, nil, []byte(u.APIID), []byte("sms.ru/code/call"))
	}
	if u.Enabled && c.key(data) == "" {
		return errUnavailable
	}
	_, err = tx.Exec(ctx, "UPDATE code_call_settings SET enabled=$1,credential=$2,daily_limit=$3,revision=revision+1", u.Enabled, data, u.Limit)
	if err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// No automatic retries or redirects for provider operations.
type callCheck struct {
	CheckID  string `json:"check_id"`
	Phone    string `json:"call_phone"`
	Backup   string `json:"call_phone2,omitempty"`
	NextPoll int64  `json:"next_poll,omitempty"`
}

var callNumber = regexp.MustCompile(`^\+[1-9][0-9]{6,14}$`)
var errCallPending = errors.New("waiting for call")

func (c *CodeCall) provider(ctx context.Context, path string, values url.Values, out any) error {
	values.Set("json", "1")
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, "https://sms.ru/callcheck/"+path, strings.NewReader(values.Encode()))
	if err != nil {
		return errUnavailable
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	res, err := c.client.Do(req)
	if err != nil {
		return errUnavailable
	}
	defer res.Body.Close()
	if res.StatusCode != 200 || json.NewDecoder(io.LimitReader(res.Body, 16384)).Decode(out) != nil {
		return errUnavailable
	}
	return nil
}
func (c *CodeCall) dial(ctx context.Context, phone, ip, key string) (string, error) {
	var reply struct {
		Status     string `json:"status"`
		StatusCode int    `json:"status_code"`
		callCheck
	}
	if c.provider(ctx, "add", url.Values{"phone": {phone}, "ip": {ip}, "api_id": {key}}, &reply) != nil ||
		reply.Status != "OK" || reply.StatusCode != 100 || reply.CheckID == "" || len(reply.CheckID) > 200 ||
		!callNumber.MatchString(reply.Phone) || (reply.Backup != "" && !callNumber.MatchString(reply.Backup)) {
		return "", errUnavailable
	}
	reply.NextPoll = 0
	raw, _ := json.Marshal(reply.callCheck)
	return string(raw), nil
}
func (c *CodeCall) callStatus(ctx context.Context, checkID, key string) (bool, error) {
	var reply struct {
		Status      string          `json:"status"`
		StatusCode  int             `json:"status_code"`
		CheckStatus json.RawMessage `json:"check_status"`
	}
	if c.provider(ctx, "status", url.Values{"check_id": {checkID}, "api_id": {key}}, &reply) != nil || reply.Status != "OK" || reply.StatusCode != 100 {
		return false, errUnavailable
	}
	switch strings.Trim(string(reply.CheckStatus), `"`) {
	case "401":
		return true, nil
	case "400":
		return false, nil
	case "402":
		return false, ErrInvalidChallenge
	default:
		return false, errUnavailable
	}
}

func fingerprint(s string) []byte { sum := sha256.Sum256([]byte(s)); return sum[:] }
func (c *CodeCall) start(ctx context.Context, raw, ip string, link ...string) (string, error) {
	phone := NormalizeMobile(raw)
	addr, err := netip.ParseAddr(ip)
	if phone == "" || err != nil || !addr.IsGlobalUnicast() || addr.Unmap().IsPrivate() {
		return "", errUnavailable
	}
	ip = addr.Unmap().String()
	tx, err := c.pool.Begin(ctx)
	if err != nil {
		return "", err
	}
	defer tx.Rollback(ctx)
	var data []byte
	var limit int
	var rev int64
	// Serialize the budget reservation across all API replicas, release before HTTP.
	if err = tx.QueryRow(ctx, "SELECT credential,daily_limit,revision FROM code_call_settings WHERE enabled FOR UPDATE").Scan(&data, &limit, &rev); err != nil {
		return "", errUnavailable
	}
	key := c.key(data)
	if key == "" {
		return "", errUnavailable
	}
	if _, err = tx.Exec(ctx, "DELETE FROM code_call_requests WHERE created_at<now()-interval '25 hours'"); err != nil {
		return "", err
	}
	var allowed bool
	err = tx.QueryRow(ctx, `SELECT count(*) FILTER(WHERE created_at>=date_trunc('day',now(),'Europe/Moscow')) < $3::int
 AND count(*) FILTER(WHERE phone=$1 AND created_at>=now()-interval '30 seconds')=0
 AND count(*) FILTER(WHERE phone=$1 AND created_at>=now()-interval '1 hour')<10
 AND count(*) FILTER(WHERE phone=$1 AND created_at>=now()-interval '24 hours')<30
 AND count(*) FILTER(WHERE source_ip=$2::inet AND created_at>=now()-interval '1 hour')<50
 FROM code_call_requests`, phone, ip, limit).Scan(&allowed)
	if err != nil {
		return "", err
	}
	if !allowed {
		return "", ErrRateLimited
	}
	var nonce [32]byte
	if _, err = rand.Read(nonce[:]); err != nil {
		return "", err
	}
	id := hex.EncodeToString(nonce[:])
	if _, err = tx.Exec(ctx, "UPDATE code_call_requests SET state='closed',proof=NULL WHERE phone=$1 AND state IN ('pending','sent')", phone); err != nil {
		return "", err
	}
	target := ""
	if len(link) > 0 {
		target = link[0]
	}
	if _, err = tx.Exec(ctx, "INSERT INTO code_call_requests(id,phone,source_ip,revision,link_user_id) VALUES($1,$2,$3::inet,$4,NULLIF($5,'')::uuid)", fingerprint(id), phone, ip, rev, target); err != nil {
		return "", err
	}
	if err = tx.Commit(ctx); err != nil {
		return "", err
	}
	code, err := c.dial(ctx, phone, ip, key)
	state := "sent"
	var digest []byte
	if err != nil {
		state = "failed"
	} else {
		digest = []byte(code)
	}
	finish, cancel := context.WithTimeout(context.WithoutCancel(ctx), 3*time.Second)
	defer cancel()
	tag, e := c.pool.Exec(finish, "UPDATE code_call_requests SET state=$2,proof=$3 WHERE id=$1 AND state='pending' AND revision=(SELECT revision FROM code_call_settings WHERE enabled)", fingerprint(id), state, digest)
	if err != nil || e != nil || tag.RowsAffected() != 1 {
		return "", errUnavailable
	}
	return id, nil
}

func (c *CodeCall) verify(ctx context.Context, id, code string, link ...string) (string, error) {
	if len(id) != 64 {
		return "", ErrInvalidChallenge
	}
	tx, err := c.pool.Begin(ctx)
	if err != nil {
		return "", err
	}
	defer tx.Rollback(ctx)
	target := ""
	if len(link) > 0 {
		target = link[0]
	}
	var bound string
	var phone string
	var digest, credential []byte
	err = tx.QueryRow(ctx, `SELECT r.phone,r.proof,s.credential,COALESCE(r.link_user_id::text,'') FROM code_call_settings s JOIN code_call_requests r ON r.revision=s.revision
 WHERE s.enabled AND r.id=$1 AND r.state='sent' AND r.created_at>now()-interval '5 minutes' FOR UPDATE OF r`, fingerprint(id)).Scan(&phone, &digest, &credential, &bound)
	if err != nil {
		return "", ErrInvalidChallenge
	}
	if bound != target {
		return "", ErrInvalidChallenge
	}
	var check callCheck
	if json.Unmarshal(digest, &check) != nil || check.CheckID == "" {
		return "", ErrInvalidChallenge
	}
	if check.NextPoll > time.Now().Unix() {
		return "", errCallPending
	}
	confirmed, err := c.callStatus(ctx, check.CheckID, c.key(credential))
	if err != nil {
		return "", err
	}
	if !confirmed {
		check.NextPoll = time.Now().Unix() + 4
		raw, _ := json.Marshal(check)
		if _, err = tx.Exec(ctx, "UPDATE code_call_requests SET proof=$2 WHERE id=$1", fingerprint(id), raw); err != nil {
			return "", err
		}
		if err = tx.Commit(ctx); err != nil {
			return "", err
		}
		return "", errCallPending
	}

	if _, err = tx.Exec(ctx, "UPDATE code_call_requests SET state='used',proof=NULL WHERE id=$1", fingerprint(id)); err != nil {
		return "", err
	}
	// Two valid challenges can complete concurrently on separate devices.
	if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock(hashtextextended($1, 42))", phone); err != nil {
		return "", err
	}
	var uid string
	var exists bool
	if err = tx.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM user_identities WHERE provider='phone' AND provider_subject=$1)", phone).Scan(&exists); err != nil {
		return "", err
	}
	if exists {
		err = tx.QueryRow(ctx, "SELECT u.id::text FROM users u JOIN user_identities i ON i.user_id=u.id WHERE i.provider='phone' AND i.provider_subject=$1 AND u.status='active' FOR UPDATE OF u", phone).Scan(&uid)
		if err != nil {
			_ = tx.Commit(ctx)
			return "", ErrInvalidChallenge
		}
	} else if target != "" {
		uid = target
		_, err = tx.Exec(ctx, "INSERT INTO user_identities(provider,provider_subject,user_id,verified_at) VALUES('phone',$1,$2::uuid,now())", phone, target)
	} else {
		err = tx.QueryRow(ctx, `WITH fresh AS (
 INSERT INTO users DEFAULT VALUES RETURNING id
 ),linked AS (
 INSERT INTO user_identities(provider,provider_subject,user_id,verified_at)
 SELECT 'phone',$1,id,now() FROM fresh RETURNING user_id
 ) SELECT user_id::text FROM linked`, phone).Scan(&uid)
	}
	if err != nil {
		return "", err
	}
	if target != "" && uid != target {
		return "", ErrIdentityInUse
	}
	return uid, tx.Commit(ctx)
}

func (h *HTTPHandler) RegisterCalls(mux *http.ServeMux, c *CodeCall) {
	h.registerIdentityLinks(mux, c)
	mux.HandleFunc("GET /api/v1/auth/phone", func(w http.ResponseWriter, r *http.Request) {
		var encrypted []byte
		err := c.pool.QueryRow(r.Context(), "SELECT credential FROM code_call_settings WHERE enabled").Scan(&encrypted)
		writeJSON(w, 200, map[string]bool{"enabled": err == nil && c.key(encrypted) != ""})
	})
	mux.HandleFunc("POST /api/v1/auth/phone/start", func(w http.ResponseWriter, r *http.Request) {
		if media, _, err := mime.ParseMediaType(r.Header.Get("Content-Type")); err != nil || media != "application/json" || r.Header.Get("Sec-Fetch-Site") == "cross-site" {
			writeAPIError(w, 400, "invalid_request", "Invalid request")
			return
		}
		var body struct {
			Phone string `json:"phone"`
		}
		if decodeJSON(w, r, &body) != nil || NormalizeMobile(body.Phone) == "" {
			writeAPIError(w, 400, "invalid_phone", "Укажите мобильный номер +7 9XX XXX XX XX")
			return
		}
		id, err := c.start(r.Context(), body.Phone, h.clientIP(r))
		if errors.Is(err, ErrRateLimited) {
			writeAPIError(w, 429, "limit", "Лимит звонков. Попробуйте позже или войдите по почте.")
			return
		}
		if err != nil {
			writeAPIError(w, 503, "unavailable", "Звонок недоступен. Войдите по почте.")
			return
		}
		var raw []byte
		var check callCheck
		if err := c.pool.QueryRow(r.Context(), "SELECT proof FROM code_call_requests WHERE id=$1 AND state='sent'", fingerprint(id)).Scan(&raw); err != nil || json.Unmarshal(raw, &check) != nil {
			writeAPIError(w, 503, "unavailable", "Не удалось получить номер для звонка")
			return
		}
		writeJSON(w, 200, map[string]any{"challenge": id, "call_phone": check.Phone, "call_phone2": check.Backup, "expires_in": 300})
	})
	mux.HandleFunc("POST /api/v1/auth/phone/complete", func(w http.ResponseWriter, r *http.Request) {
		if media, _, err := mime.ParseMediaType(r.Header.Get("Content-Type")); err != nil || media != "application/json" || r.Header.Get("Sec-Fetch-Site") == "cross-site" {
			writeAPIError(w, 400, "invalid_request", "Invalid request")
			return
		}
		var body struct {
			Challenge string `json:"challenge"`
			Code      string `json:"code"`
		}
		if decodeJSON(w, r, &body) != nil {
			writeAPIError(w, 400, "invalid_request", "Invalid request")
			return
		}
		uid, err := c.verify(r.Context(), body.Challenge, body.Code)
		if errors.Is(err, errCallPending) {
			writeJSON(w, 202, map[string]string{"status": "pending"})
			return
		}
		if errors.Is(err, errUnavailable) {
			writeAPIError(w, 503, "unavailable", "Не удалось проверить звонок. Попробуйте ещё раз.")
			return
		}
		if err != nil {
			writeAPIError(w, 401, "invalid_code", "Проверка истекла. Запросите новый номер для звонка.")
			return
		}
		tokens, err := h.service.sessionForMethod(r.Context(), uid, r.UserAgent(), h.clientIP(r), "phone")
		if err != nil {
			writeAPIError(w, 503, "unavailable", "Не удалось создать сессию")
			return
		}
		h.writeSessionTokens(w, tokens)
	})
}

func (c *CodeCall) MailMode(ctx context.Context, change *bool) (bool, error) {
	var code bool
	if change != nil {
		err := c.pool.QueryRow(ctx, "UPDATE mail_policy SET code=$1 RETURNING code", *change).Scan(&code)
		return code, err
	}
	err := c.pool.QueryRow(ctx, "SELECT code FROM mail_policy").Scan(&code)
	return code, err
}
