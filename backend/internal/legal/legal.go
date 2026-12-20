// Package legal manages immutable document editions and explicit login acceptance.
package legal

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

type Document struct {
	Slug      string    `json:"slug"`
	Revision  int64     `json:"revision"`
	Title     string    `json:"title"`
	Body      string    `json:"body"`
	Published bool      `json:"published"`
	CreatedAt time.Time `json:"created_at"`
}
type Bundle struct {
	Items  []Document `json:"items"`
	Active bool       `json:"active"`
}
type Profile struct {
	Name           string `json:"name"`
	INN            string `json:"inn"`
	Address        string `json:"address"`
	Email          string `json:"email"`
	Infrastructure string `json:"infrastructure"`
	Retention      string `json:"retention"`
}

func (p Profile) Render(s string) string {
	return strings.NewReplacer("{{ОПЕРАТОР}}", p.Name, "{{ИНН}}", p.INN, "{{АДРЕС}}", p.Address, "{{EMAIL}}", p.Email, "{{ИНФРАСТРУКТУРА_И_ПОЛУЧАТЕЛИ}}", p.Infrastructure, "{{СРОКИ_ХРАНЕНИЯ}}", p.Retention).Replace(s)
}
func Current(ctx context.Context, db *pgxpool.Pool, drafts bool) (Bundle, error) {
	// Draft edits never replace a published edition until explicitly published.
	q := `SELECT DISTINCT ON(slug) slug,revision,title,body,published,created_at FROM legal_documents ORDER BY slug,published DESC,revision DESC`
	if drafts {
		q = `SELECT DISTINCT ON(slug) slug,revision,title,body,published,created_at FROM legal_documents ORDER BY slug,revision DESC`
	}
	rows, e := db.Query(ctx, q)
	if e != nil {
		return Bundle{}, e
	}
	defer rows.Close()
	b := Bundle{Items: []Document{}, Active: true}
	for rows.Next() {
		var d Document
		if e = rows.Scan(&d.Slug, &d.Revision, &d.Title, &d.Body, &d.Published, &d.CreatedAt); e != nil {
			return b, e
		}
		b.Items = append(b.Items, d)
		b.Active = b.Active && d.Published
	}
	b.Active = b.Active && len(b.Items) == 4
	return b, rows.Err()
}
func JSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}
func Fail(w http.ResponseWriter, status int, message string) {
	JSON(w, status, map[string]any{"error": map[string]string{"code": "legal_acceptance_required", "message": message}})
}
func Decode(w http.ResponseWriter, r *http.Request, v any) bool {
	d := json.NewDecoder(http.MaxBytesReader(w, r.Body, 300000))
	d.DisallowUnknownFields()
	if d.Decode(v) != nil {
		return false
	}
	return d.Decode(new(any)) == io.EOF
}
func versions(b Bundle) map[string]int64 {
	m := map[string]int64{}
	for _, d := range b.Items {
		m[d.Slug] = d.Revision
	}
	return m
}
func same(a, b map[string]int64) bool {
	if len(a) != 4 || len(b) != 4 {
		return false
	}
	for k, v := range a {
		if b[k] != v {
			return false
		}
	}
	return true
}
func Register(m *http.ServeMux, db *pgxpool.Pool, secure bool) {
	m.HandleFunc("GET /api/v1/legal", func(w http.ResponseWriter, r *http.Request) {
		b, e := Current(r.Context(), db, false)
		if e != nil {
			Fail(w, 503, "Не удалось загрузить документы")
			return
		}
		JSON(w, 200, b)
	})
	m.HandleFunc("POST /api/v1/legal/prepare", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			Terms    bool             `json:"terms"`
			Consent  bool             `json:"consent"`
			Versions map[string]int64 `json:"versions"`
		}
		if !Decode(w, r, &in) || !in.Terms || !in.Consent {
			Fail(w, 400, "Подтвердите условия и отдельно согласие на обработку данных")
			return
		}
		b, e := Current(r.Context(), db, false)
		if e != nil {
			Fail(w, 503, "Документы недоступны")
			return
		}
		if !b.Active || !same(in.Versions, versions(b)) {
			Fail(w, 409, "Документы обновились. Прочитайте новую редакцию")
			return
		}
		token := make([]byte, 32)
		if _, e = rand.Read(token); e != nil {
			Fail(w, 503, "Повторите позже")
			return
		}
		raw := hex.EncodeToString(token)
		v, _ := json.Marshal(in.Versions)
		tx, e := db.Begin(r.Context())
		if e != nil {
			Fail(w, 503, "Повторите позже")
			return
		}
		defer tx.Rollback(r.Context())
		_, e = tx.Exec(r.Context(), `DELETE FROM legal_receipts WHERE expires_at<now()`)
		if e == nil {
			_, e = tx.Exec(r.Context(), `INSERT INTO legal_receipts(token,versions) VALUES($1,$2)`, raw, v)
		}
		if e == nil {
			e = tx.Commit(r.Context())
		}
		if e != nil {
			Fail(w, 503, "Повторите позже")
			return
		}
		http.SetCookie(w, &http.Cookie{Name: "aiosay_legal", Value: raw, Path: "/api/v1/auth", HttpOnly: true, Secure: secure, SameSite: http.SameSiteLaxMode, MaxAge: 1800})
		JSON(w, 200, map[string]bool{"ok": true})
	})
}
func loginPath(method, path string) bool {
	if method == "GET" {
		return path == "/api/v1/auth/yandex/start" || path == "/api/v1/auth/yandex/callback"
	}
	if method != "POST" {
		return false
	}
	return path == "/api/v1/auth/email/start" || path == "/api/v1/auth/email/complete" || path == "/api/v1/auth/password/login" || path == "/api/v1/auth/password/complete" || path == "/api/v1/auth/phone/start" || path == "/api/v1/auth/phone/complete" || path == "/api/v1/auth/passkeys/login/begin" || strings.HasPrefix(path, "/api/v1/auth/passkeys/login/finish/")
}
func Middleware(db *pgxpool.Pool, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !loginPath(r.Method, r.URL.Path) {
			next.ServeHTTP(w, r)
			return
		}
		b, e := Current(r.Context(), db, false)
		if e != nil {
			Fail(w, 503, "Документы временно недоступны")
			return
		}
		if !b.Active {
			next.ServeHTTP(w, r)
			return
		}
		var accepted map[string]int64
		c, e := r.Cookie("aiosay_legal")
		if e == nil && len(c.Value) == 64 {
			var data []byte
			e = db.QueryRow(r.Context(), `SELECT versions FROM legal_receipts WHERE token=$1 AND expires_at>now()`, c.Value).Scan(&data)
			if e == nil {
				e = json.Unmarshal(data, &accepted)
			}
		}
		if e != nil || !same(accepted, versions(b)) {
			Fail(w, 428, "Примите актуальные условия и дайте отдельное согласие на обработку данных на странице входа")
			return
		}
		// Buffer only bounded authentication responses. Never buffer messages or streaming routes.
		rec := httptest.NewRecorder()
		next.ServeHTTP(rec, r)
		var session struct {
			User string `json:"user_id"`
			ID   string `json:"session_id"`
		}
		_ = json.Unmarshal(rec.Body.Bytes(), &session)
		// OAuth completes with a redirect and an HttpOnly refresh cookie.
		if rec.Code >= 300 && rec.Code < 400 {
			for _, cookie := range rec.Result().Cookies() {
				if cookie.Name == "chat_refresh" && cookie.Value != "" {
					digest := sha256.Sum256([]byte(cookie.Value))
					if err := db.QueryRow(r.Context(), `SELECT user_id,id FROM sessions WHERE refresh_token_hash=$1 AND revoked_at IS NULL AND expires_at>now()`, digest[:]).Scan(&session.User, &session.ID); err != nil {
						Fail(w, 503, "Не удалось подтвердить сеанс")
						return
					}
				}
			}
		}
		if rec.Code >= 200 && rec.Code < 400 && session.User != "" && session.ID != "" {
			ids := []int64{}
			for _, id := range accepted {
				ids = append(ids, id)
			}
			_, e = db.Exec(r.Context(), `INSERT INTO legal_acceptances(user_id,revision,session_id) SELECT $1,unnest($2::bigint[]),$3 ON CONFLICT(user_id,revision) DO NOTHING`, session.User, ids, session.ID)
			if e != nil {
				_, _ = db.Exec(r.Context(), `UPDATE sessions SET revoked_at=now() WHERE id=$1`, session.ID)
				Fail(w, 503, "Не удалось сохранить принятие условий. Повторите вход")
				return
			}
		}
		for key, values := range rec.Header() {
			w.Header()[key] = values
		}
		w.WriteHeader(rec.Code)
		_, _ = w.Write(rec.Body.Bytes())
	})
}
