package messaging

import (
	"context"
	"github.com/google/uuid"
	"net/http"
	"strconv"
	"strings"
	"time"
)

func (h *HTTPHandler) registerLibrary(m *http.ServeMux, s *PostgresStore) {
	m.HandleFunc("POST /api/v1/me/library", func(w http.ResponseWriter, r *http.Request) {
		a, ok := h.guard.Required(w, r)
		if !ok {
			return
		}
		var b struct{ Action, ID, Body, Before, Query string }
		if decodeJSON(w, r, &b) != nil || len(b.Query) > 512 || len([]rune(b.Body)) > 4096 || (b.Action != "list" && b.Action != "organized" && uuid.Validate(b.ID) != nil) {
			w.WriteHeader(400)
			return
		}
		var before int64
		var err error
		if b.Before != "" {
			before, err = strconv.ParseInt(b.Before, 10, 64)
			if err != nil || before <= 0 {
				w.WriteHeader(400)
				return
			}
		}
		ctx, cancel := context.WithTimeout(r.Context(), 4*time.Second)
		defer cancel()
		if b.Action == "organized" {
			items, err := s.chatPage(ctx, a.UserID, 100, "", true)
			if err != nil {
				w.WriteHeader(503)
				return
			}
			writeJSON(w, 200, items)
			return
		}
		tx, err := s.pool.Begin(ctx)
		if err != nil {
			w.WriteHeader(503)
			return
		}
		defer tx.Rollback(ctx)
		switch b.Action {
		case "note":
			if strings.TrimSpace(b.Body) == "" {
				w.WriteHeader(400)
				return
			}
			_, err = tx.Exec(ctx, "INSERT INTO personal_notes(user_id,id,body) VALUES($1,$2,$3) ON CONFLICT DO NOTHING", a.UserID, b.ID, strings.TrimSpace(b.Body))
			b.Query = ""
		case "delete":
			_, err = tx.Exec(ctx, "DELETE FROM personal_notes WHERE user_id=$1 AND id=$2", a.UserID, b.ID)
		case "remove":
			_, err = tx.Exec(ctx, "DELETE FROM saved_messages WHERE user_id=$1 AND message_id=$2", a.UserID, b.ID)
		case "list":
		default:
			w.WriteHeader(400)
			return
		}
		if err != nil {
			w.WriteHeader(503)
			return
		}
		rows, err := tx.Query(ctx, `SELECT id::text,chat,body,position::text,created_at FROM (
 SELECT id,'' AS chat,body,position,created_at FROM personal_notes WHERE user_id=$1
 UNION ALL
 SELECT m.id,m.chat_id::text,m.body,s.position,m.created_at FROM saved_messages s JOIN messages m ON m.id=s.message_id
 JOIN chat_members cm ON cm.chat_id=m.chat_id AND cm.user_id=s.user_id WHERE s.user_id=$1 AND m.deleted_at IS NULL AND `+visibleMembership+`
 ) items WHERE ($2::bigint=0 OR items.position<$2) AND strpos(hive_fold(body),hive_fold($3::text))>0 ORDER BY items.position DESC LIMIT 31`, a.UserID, before, b.Query)
		if err != nil {
			w.WriteHeader(503)
			return
		}
		defer rows.Close()
		result := []map[string]any{}
		for rows.Next() {
			var id, chat, body, pos string
			var created time.Time
			if rows.Scan(&id, &chat, &body, &pos, &created) != nil {
				w.WriteHeader(503)
				return
			}
			result = append(result, map[string]any{"id": id, "chat": chat, "body": body, "position": pos, "created": created})
		}
		if rows.Err() != nil || tx.Commit(ctx) != nil {
			w.WriteHeader(503)
			return
		}
		writeJSON(w, 200, result)
	})
}
