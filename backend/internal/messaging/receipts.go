package messaging

import (
	"context"
	"net/http"
	"time"

	"github.com/google/uuid"
)

// Delivery acknowledges exact messages decoded by a recipient client. Never
// advance the read cursor, infer delivery across gaps, or report group receipts.
func (h *HTTPHandler) registerReceipts(m *http.ServeMux, s *PostgresStore) {
	m.HandleFunc("POST /api/v1/me/receipts", func(w http.ResponseWriter, r *http.Request) {
		a, ok := h.guard.Required(w, r)
		if !ok {
			return
		}
		var b struct {
			Chat string
			IDs  []string
		}
		if decodeJSON(w, r, &b) != nil || uuid.Validate(b.Chat) != nil || len(b.IDs) == 0 || len(b.IDs) > 80 {
			w.WriteHeader(400)
			return
		}
		for _, id := range b.IDs {
			if uuid.Validate(id) != nil {
				w.WriteHeader(400)
				return
			}
		}
		ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
		defer cancel()
		rows, err := s.pool.Query(ctx, `WITH pair AS (
 SELECT CASE WHEN d.user_low=$1 THEN d.user_high ELSE d.user_low END AS peer
 `+allowedTransfer+` AND $1 IN(d.user_low,d.user_high)
 ), ack AS (
 UPDATE messages m SET delivered_at=now() FROM pair p
 WHERE m.chat_id=$2 AND m.id=ANY($3::uuid[]) AND m.sender_id=p.peer AND m.deleted_at IS NULL AND m.delivered_at IS NULL
 )
 SELECT m.id::text FROM messages m,pair WHERE m.chat_id=$2 AND m.id=ANY($3::uuid[]) AND m.sender_id=$1 AND m.deleted_at IS NULL AND m.delivered_at IS NOT NULL`, a.UserID, b.Chat, b.IDs)
		if err != nil {
			w.WriteHeader(503)
			return
		}
		defer rows.Close()
		ids := []string{}
		for rows.Next() {
			var id string
			if rows.Scan(&id) != nil {
				w.WriteHeader(503)
				return
			}
			ids = append(ids, id)
		}
		if rows.Err() != nil {
			w.WriteHeader(503)
			return
		}
		writeJSON(w, 200, ids)
	})
}
