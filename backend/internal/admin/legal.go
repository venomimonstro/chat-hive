package admin

import (
	"encoding/json"
	"net/http"
	"net/mail"
	"regexp"
	"strings"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/venomimonstro/chat-hive/backend/internal/legal"
)

func (h *HTTPHandler) RegisterLegal(m *http.ServeMux, db *pgxpool.Pool) {
	m.HandleFunc("GET /api/v1/admin/legal", func(w http.ResponseWriter, r *http.Request) {
		_, ok := h.privilegedPrincipal(w, r, "owner", "legal")
		if !ok {
			return
		}
		b, e := legal.Current(r.Context(), db, true)
		if e != nil {
			legal.Fail(w, 503, "Документы недоступны")
			return
		}
		legal.JSON(w, 200, b)
	})
	m.HandleFunc("GET /api/v1/admin/legal/profile", func(w http.ResponseWriter, r *http.Request) {
		_, ok := h.privilegedPrincipal(w, r, "owner", "legal")
		if !ok {
			return
		}
		var p json.RawMessage
		e := db.QueryRow(r.Context(), `SELECT profile FROM legal_operator WHERE singleton`).Scan(&p)
		if e != nil {
			legal.Fail(w, 503, "Реквизиты недоступны")
			return
		}
		legal.JSON(w, 200, p)
	})
	m.HandleFunc("PUT /api/v1/admin/legal/profile", func(w http.ResponseWriter, r *http.Request) {
		actor, ok := h.privilegedPrincipal(w, r, "owner", "legal")
		if !ok {
			return
		}
		var p legal.Profile
		if !legal.Decode(w, r, &p) || len(p.Name) > 500 || len(p.Address) > 1000 || len(p.Infrastructure) > 10000 || len(p.Retention) > 10000 || len(p.Email) > 254 || len(p.INN) > 12 {
			legal.Fail(w, 400, "Проверьте реквизиты")
			return
		}
		raw, _ := json.Marshal(p)
		_, e := db.Exec(r.Context(), `UPDATE legal_operator SET profile=$1 WHERE singleton`, raw)
		if e != nil {
			legal.Fail(w, 503, "Не удалось сохранить")
			return
		}
		h.audit(r, actor, "legal_operator_update", "legal", "operator", "")
		legal.JSON(w, 200, p)
	})
	m.HandleFunc("PUT /api/v1/admin/legal/{slug}", func(w http.ResponseWriter, r *http.Request) {
		actor, ok := h.privilegedPrincipal(w, r, "owner", "legal")
		if !ok {
			return
		}
		var in struct {
			Title    string `json:"title"`
			Body     string `json:"body"`
			Revision int64  `json:"revision"`
			Publish  bool   `json:"publish"`
		}
		slug := r.PathValue("slug")
		if !legal.Decode(w, r, &in) || len([]rune(in.Title)) < 3 || len([]rune(in.Title)) > 200 || len([]rune(in.Body)) < 50 || len(in.Body) > 60000 {
			legal.Fail(w, 400, "Заголовок: 3–200 символов; текст: от 50 символов, до 60 КБ")
			return
		}
		tx, e := db.Begin(r.Context())
		if e != nil {
			legal.Fail(w, 503, "Повторите позже")
			return
		}
		defer tx.Rollback(r.Context())
		_, e = tx.Exec(r.Context(), `SELECT pg_advisory_xact_lock(hashtext('legal_documents'))`)
		if e != nil {
			legal.Fail(w, 503, "Повторите позже")
			return
		}
		var revision int64
		e = tx.QueryRow(r.Context(), `SELECT revision FROM legal_documents WHERE slug=$1 ORDER BY revision DESC LIMIT 1`, slug).Scan(&revision)
		if e != nil || revision != in.Revision {
			legal.Fail(w, 409, "Документ уже изменён. Обновите страницу")
			return
		}
		if in.Publish {
			var raw []byte
			var p legal.Profile
			e = tx.QueryRow(r.Context(), `SELECT profile FROM legal_operator WHERE singleton FOR SHARE`).Scan(&raw)
			if e == nil {
				e = json.Unmarshal(raw, &p)
			}
			_, mailErr := mail.ParseAddress(p.Email)
			if e != nil || len(strings.TrimSpace(p.Name)) < 3 || !regexp.MustCompile(`^[0-9]{12}$`).MatchString(p.INN) || strings.TrimSpace(p.Address) == "" || mailErr != nil || strings.TrimSpace(p.Infrastructure) == "" || strings.TrimSpace(p.Retention) == "" {
				legal.Fail(w, 400, "Перед публикацией заполните реквизиты НПД, исполнителей, размещение баз и сроки хранения")
				return
			}
			in.Body = p.Render(in.Body)
			if strings.Contains(in.Body, "{{") {
				legal.Fail(w, 400, "Заполните все шаблонные поля документа")
				return
			}
		}
		var d legal.Document
		e = tx.QueryRow(r.Context(), `INSERT INTO legal_documents(slug,title,body,published,author_id) VALUES($1,$2,$3,$4,$5) RETURNING slug,revision,title,body,published,created_at`, slug, in.Title, in.Body, in.Publish, actor.UserID).Scan(&d.Slug, &d.Revision, &d.Title, &d.Body, &d.Published, &d.CreatedAt)
		if e == nil {
			e = tx.Commit(r.Context())
		}
		if e != nil {
			legal.Fail(w, 503, "Не удалось сохранить документ")
			return
		}
		h.audit(r, actor, "legal_document_update", "legal", slug, "")
		legal.JSON(w, 200, d)
	})
	m.HandleFunc("GET /api/v1/admin/legal/{slug}/history", func(w http.ResponseWriter, r *http.Request) {
		_, ok := h.privilegedPrincipal(w, r, "owner", "legal")
		if !ok {
			return
		}
		rows, e := db.Query(r.Context(), `SELECT slug,revision,title,body,published,created_at FROM legal_documents WHERE slug=$1 ORDER BY revision DESC LIMIT 50`, r.PathValue("slug"))
		if e != nil {
			legal.Fail(w, 503, "История недоступна")
			return
		}
		defer rows.Close()
		items := []legal.Document{}
		for rows.Next() {
			var d legal.Document
			if rows.Scan(&d.Slug, &d.Revision, &d.Title, &d.Body, &d.Published, &d.CreatedAt) != nil {
				legal.Fail(w, 503, "Ошибка чтения истории")
				return
			}
			items = append(items, d)
		}
		if rows.Err() != nil {
			legal.Fail(w, 503, "Ошибка чтения истории")
			return
		}
		legal.JSON(w, 200, map[string]any{"items": items})
	})
}
