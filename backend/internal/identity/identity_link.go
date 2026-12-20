package identity

import (
	"encoding/json"
	"errors"
	"mime"
	"net/http"
	"strings"
)

var ErrIdentityInUse = errors.New("identity belongs to another account")

// Binding a recovery identity requires a recent authenticated session as well
// as independent proof of the new address/number. No implicit account merging.
func (h *HTTPHandler) registerIdentityLinks(mux *http.ServeMux, c *CodeCall) {
	mux.HandleFunc("GET /api/v1/me/identities", func(w http.ResponseWriter, r *http.Request) {
		session, ok := h.authenticateRequest(w, r)
		if !ok {
			return
		}
		rows, err := c.pool.Query(r.Context(), "SELECT provider,provider_subject FROM user_identities WHERE user_id=$1::uuid AND verified_at IS NOT NULL AND provider IN ('email','phone') ORDER BY created_at", session.UserID)
		if err != nil {
			writeAPIError(w, 503, "unavailable", "Не удалось загрузить способы входа")
			return
		}
		defer rows.Close()
		items := []map[string]string{}
		for rows.Next() {
			var provider, value string
			if err = rows.Scan(&provider, &value); err != nil {
				break
			}
			items = append(items, map[string]string{"provider": provider, "value": value})
		}
		if err != nil || rows.Err() != nil {
			writeAPIError(w, 503, "unavailable", "Не удалось загрузить способы входа")
			return
		}
		writeJSON(w, 200, map[string]any{"items": items})
	})
	for _, provider := range []string{"email", "phone"} {
		for _, action := range []string{"start", "complete"} {
			mux.HandleFunc("POST /api/v1/me/identities/"+provider+"/"+action, func(w http.ResponseWriter, r *http.Request) {
				session, ok := h.authenticateRequest(w, r)
				if !ok {
					return
				}
				media, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
				if err != nil || media != "application/json" || r.Header.Get("Sec-Fetch-Site") == "cross-site" {
					writeAPIError(w, 400, "invalid_request", "Некорректный запрос")
					return
				}
				var recent bool
				if err = c.pool.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM sessions x JOIN users u ON u.id=x.user_id WHERE x.id=$1::uuid AND x.user_id=$2::uuid AND x.revoked_at IS NULL AND x.expires_at>now() AND x.created_at>now()-interval '15 minutes' AND u.status='active')`, session.SessionID, session.UserID).Scan(&recent); err != nil {
					writeAPIError(w, 503, "unavailable", "Повторите позже")
					return
				}
				if !recent {
					writeAPIError(w, 403, "reauth_required", "Для привязки войдите заново и вернитесь в настройки")
					return
				}
				var body struct {
					Email     string `json:"email"`
					Phone     string `json:"phone"`
					Code      string `json:"code"`
					Challenge string `json:"challenge"`
				}
				if decodeJSON(w, r, &body) != nil {
					writeAPIError(w, 400, "invalid_request", "Некорректный запрос")
					return
				}
				if provider == "email" {
					email, e := normalizeEmail(body.Email)
					if e != nil {
						writeAPIError(w, 400, "invalid_email", "Проверьте адрес почты")
						return
					}
					if action == "start" {
						err = h.service.startEmail(r.Context(), email, h.clientIP(r), "code", session.UserID)
					} else {
						db := h.service.store.(*PostgresStore)
						var proof []byte
						proof, err = db.emailCodeProof(r.Context(), email, body.Code, h.clientIP(r))
						if err == nil {
							_, err = db.consumeEmailProof(r.Context(), proof, h.service.now(), email, nil, session.UserID)
						}
					}
				} else if action == "start" {
					if NormalizeMobile(body.Phone) == "" {
						writeAPIError(w, 400, "invalid_phone", "Укажите мобильный номер +7 9XX XXX XX XX")
						return
					}
					var id string
					id, err = c.start(r.Context(), body.Phone, h.clientIP(r), session.UserID)
					if err == nil {
						var raw []byte
						var check callCheck
						err = c.pool.QueryRow(r.Context(), "SELECT proof FROM code_call_requests WHERE id=$1 AND state='sent'", fingerprint(id)).Scan(&raw)
						if err == nil {
							err = json.Unmarshal(raw, &check)
						}
						if err == nil {
							writeJSON(w, 200, map[string]any{"challenge": id, "call_phone": check.Phone, "call_phone2": check.Backup, "expires_in": 300})
							return
						}
					}
				} else {
					_, err = c.verify(r.Context(), body.Challenge, "", session.UserID)
				}
				switch {
				case err == nil:
					writeJSON(w, 200, map[string]string{"status": "ok"})
				case errors.Is(err, errCallPending):
					writeJSON(w, 202, map[string]string{"status": "pending"})
				case errors.Is(err, ErrIdentityInUse):
					writeAPIError(w, 409, "identity_in_use", "Этот способ входа уже принадлежит другому аккаунту. Войдите в него отдельно.")
				case errors.Is(err, ErrRateLimited):
					writeAPIError(w, 429, "rate_limited", "Слишком много попыток. Повторите позже.")
				case errors.Is(err, ErrInvalidChallenge):
					writeAPIError(w, 400, "invalid_challenge", "Код или проверка истекли. Запросите подтверждение снова.")
				default:
					if strings.Contains(err.Error(), "invalid email") {
						writeAPIError(w, 400, "invalid_email", "Проверьте почту")
					} else {
						writeAPIError(w, 503, "unavailable", "Сервис подтверждения временно недоступен. Повторите позже.")
					}
				}
			})
		}
	}
}
