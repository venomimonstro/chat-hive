package messaging

import (
	"context"
	"errors"
	"github.com/jackc/pgx/v5"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/venomimonstro/chat-hive/backend/internal/identity"
)

// Resolve only exact user input. Neither queries nor phone numbers belong in URLs.
func (h *HTTPHandler) RegisterTools(m *http.ServeMux, s *PostgresStore) {
	h.registerFiles(m, s)
	h.registerMarks(m, s)
	h.registerLibrary(m, s)
	h.registerReceipts(m, s)
	h.registerMail(m, s)
	privacy := func(w http.ResponseWriter, r *http.Request) {
		a, ok := h.guard.Required(w, r)
		if !ok {
			return
		}
		var body struct {
			Open bool `json:"open"`
		}
		if r.Method == "PUT" {
			if decodeJSON(w, r, &body) != nil {
				writeError(w, 400, "invalid", "Invalid request")
				return
			}
			tag, err := s.pool.Exec(r.Context(), "UPDATE user_identities SET discoverable=$2 WHERE user_id=$1 AND provider='phone' AND verified_at IS NOT NULL", a.UserID, body.Open)
			if err != nil || tag.RowsAffected() != 1 {
				writeError(w, 409, "unavailable", "Телефон не подтверждён")
				return
			}
		}
		var linked, open bool
		err := s.pool.QueryRow(r.Context(), "SELECT count(*)>0,COALESCE(bool_or(discoverable),false) FROM user_identities WHERE user_id=$1 AND provider='phone' AND verified_at IS NOT NULL", a.UserID).Scan(&linked, &open)
		if err != nil {
			writeError(w, 503, "unavailable", "Попробуйте позже")
			return
		}
		writeJSON(w, 200, map[string]bool{"linked": linked, "open": open})
	}
	m.HandleFunc("GET /api/v1/me/phone-privacy", privacy)
	m.HandleFunc("PUT /api/v1/me/phone-privacy", privacy)
	m.HandleFunc("GET /api/v1/contacts/profile/{username}", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "private, no-store")
		nick := strings.ToLower(r.PathValue("username"))
		if !regexp.MustCompile("^[a-z0-9_]{3,32}$").MatchString(nick) {
			writeError(w, 404, "missing", "Пользователь не найден")
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
		defer cancel()
		var name string
		err := s.pool.QueryRow(ctx, `SELECT p.display_name FROM profiles p JOIN users u ON u.id=p.user_id
         WHERE lower(p.username)=$1 AND u.status='active' AND p.onboarding_completed_at IS NOT NULL`, nick).Scan(&name)
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, 404, "missing", "Пользователь не найден")
			return
		}
		if err != nil {
			writeError(w, 503, "unavailable", "Профиль временно недоступен")
			return
		}
		writeJSON(w, 200, map[string]string{"username": nick, "name": name})
	})
	m.HandleFunc("POST /api/v1/contacts/search", func(w http.ResponseWriter, r *http.Request) {
		actor, ok := h.guard.Required(w, r)
		if !ok {
			return
		}
		var body struct {
			Query string `json:"query"`
		}
		if decodeJSON(w, r, &body) != nil || len(body.Query) > 80 {
			writeError(w, 400, "invalid", "Укажите имя или ник")
			return
		}
		raw := strings.TrimSpace(body.Query)
		query := strings.ToLower(strings.TrimPrefix(raw, "@"))
		phone := identity.NormalizeMobile(raw)
		if len([]rune(query)) < 3 {
			writeJSON(w, 200, map[string]any{"items": []any{}})
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
		defer cancel()
		rows, err := s.pool.Query(ctx, `SELECT p.username,p.display_name FROM profiles p JOIN users u ON u.id=p.user_id
   WHERE p.user_id<>$1::uuid AND u.status='active' AND p.onboarding_completed_at IS NOT NULL
   AND (($3::text='' AND (starts_with(hive_fold(p.username),hive_fold($2)) OR strpos(hive_fold(p.display_name),hive_fold($2))>0)) OR ($3<>'' AND EXISTS (SELECT 1 FROM user_identities i WHERE i.user_id=p.user_id AND i.provider='phone' AND i.provider_subject=$3 AND i.verified_at IS NOT NULL AND i.discoverable)))
   AND NOT EXISTS(SELECT 1 FROM user_blocks b WHERE (b.blocker_id=$1 AND b.blocked_id=p.user_id) OR (b.blocked_id=$1 AND b.blocker_id=p.user_id))
   ORDER BY (lower(p.username)=$2) DESC,p.username LIMIT 10`, actor.UserID, query, phone)
		if err != nil {
			writeError(w, 503, "unavailable", "Поиск временно недоступен")
			return
		}
		defer rows.Close()
		items := []map[string]string{}
		for rows.Next() {
			var nick, name string
			if rows.Scan(&nick, &name) != nil {
				writeError(w, 503, "unavailable", "Ошибка поиска")
				return
			}
			items = append(items, map[string]string{"username": nick, "name": name})
		}
		if rows.Err() != nil {
			writeError(w, 503, "unavailable", "Ошибка поиска")
			return
		}
		writeJSON(w, 200, map[string]any{"items": items})
	})
	m.HandleFunc("POST /api/v1/contacts/resolve", func(w http.ResponseWriter, r *http.Request) {
		a, ok := h.guard.Required(w, r)
		if !ok {
			return
		}
		var body struct {
			Query string `json:"query"`
		}
		if decodeJSON(w, r, &body) != nil || len(body.Query) > 80 {
			writeError(w, 400, "invalid", "Invalid request")
			return
		}
		raw := strings.TrimSpace(body.Query)
		phone := identity.NormalizeMobile(raw)
		nick := strings.TrimPrefix(strings.ToLower(raw), "@")
		if phone != "" {
			nick = ""
		}
		var username, name string
		err := s.pool.QueryRow(r.Context(), `SELECT p.username,p.display_name FROM profiles p JOIN users u ON u.id=p.user_id
 WHERE p.user_id<>$1 AND u.status='active' AND p.onboarding_completed_at IS NOT NULL AND
 (( $2::text<>'' AND lower(p.username)=$2) OR ($3::text<>'' AND p.user_id IN
 (SELECT user_id FROM user_identities WHERE provider='phone' AND provider_subject=$3 AND verified_at IS NOT NULL AND discoverable)))
 AND NOT EXISTS(SELECT 1 FROM user_blocks b WHERE (b.blocker_id=$1 AND b.blocked_id=p.user_id) OR (b.blocked_id=$1 AND b.blocker_id=p.user_id)) LIMIT 1`, a.UserID, nick, phone).Scan(&username, &name)
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, 404, "missing", "Пользователь не найден")
			return
		}
		if err != nil {
			writeError(w, 503, "unavailable", "Поиск временно недоступен")
			return
		}
		writeJSON(w, 200, map[string]string{"username": username, "name": name})
	})
	m.HandleFunc("POST /api/v1/chats/{chat_id}/search", func(w http.ResponseWriter, r *http.Request) {
		a, ok := h.guard.Required(w, r)
		if !ok {
			return
		}
		var body struct {
			Query  string `json:"query"`
			Before int64  `json:"before"`
		}
		id := r.PathValue("chat_id")
		if decodeJSON(w, r, &body) != nil || uuid.Validate(id) != nil || len([]rune(strings.TrimSpace(body.Query))) < 2 || len(body.Query) > 512 || body.Before < 0 {
			writeError(w, 400, "invalid", "Invalid request")
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
		defer cancel()
		rows, err := s.pool.Query(ctx, `SELECT m.id::text,m.chat_id::text,COALESCE(m.sender_id::text,''),m.client_message_id::text,m.sequence,m.type,m.body,m.reply_to_id::text,m.created_at,m.edited_at,m.deleted_at
 FROM messages m JOIN chat_members cm ON cm.chat_id=m.chat_id JOIN chats c ON c.id=m.chat_id
 WHERE cm.user_id=$1 AND m.chat_id=$2 AND `+visibleMembership+`
 AND m.deleted_at IS NULL AND ($3::bigint=0 OR m.sequence<$3)
 AND strpos(translate(lower(m.body),'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ','абвгдеёжзийклмнопрстуфхцчшщъыьэюя'),$4)>0 ORDER BY m.sequence DESC LIMIT 25`, a.UserID, id, body.Before, strings.ToLower(strings.TrimSpace(body.Query)))
		if err != nil {
			writeError(w, 503, "busy", "Попробуйте позже")
			return
		}
		defer rows.Close()
		items := []Message{}
		for rows.Next() {
			msg, err := scanMessage(rows)
			if err != nil {
				writeError(w, 503, "busy", "Попробуйте позже")
				return
			}
			items = append(items, msg)
		}
		if rows.Err() != nil {
			writeError(w, 503, "busy", "Попробуйте позже")
			return
		}
		writeJSON(w, 200, map[string]any{"items": items})
	})
}
