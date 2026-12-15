package messaging

import (
	"context"
	"github.com/google/uuid"
	"io"
	"net/http"
	"time"
)

func (s *PostgresStore) ExpireFiles(ctx context.Context) {
	ticker := time.NewTicker(10 * time.Minute)
	defer ticker.Stop()
	for {
		_, _ = s.pool.Exec(ctx, "DELETE FROM chat_transfers WHERE expires_at<=now()")
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

const allowedTransfer = ` FROM direct_chat_pairs d JOIN chat_members cm ON cm.chat_id=d.chat_id
 WHERE cm.user_id=$1 AND cm.left_at IS NULL AND d.chat_id=$2 AND d.request_state='accepted'
 AND NOT EXISTS(SELECT FROM user_blocks b WHERE (b.blocker_id=d.user_low AND b.blocked_id=d.user_high) OR (b.blocker_id=d.user_high AND b.blocked_id=d.user_low))`

func (h *HTTPHandler) registerFiles(m *http.ServeMux, s *PostgresStore) {
	m.HandleFunc("POST /api/v1/chats/{chat_id}/files", func(w http.ResponseWriter, r *http.Request) {
		a, ok := h.guard.Required(w, r)
		if !ok {
			return
		}
		ctx := r.Context()
		chat := r.PathValue("chat_id")
		var allowed bool
		if uuid.Validate(chat) != nil || s.pool.QueryRow(ctx, "SELECT EXISTS(SELECT 1"+allowedTransfer+")", a.UserID, chat).Scan(&allowed) != nil || !allowed {
			w.WriteHeader(404)
			return
		}
		data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 8<<20))
		if err != nil || len(data) == 0 {
			w.WriteHeader(413)
			return
		}
		tx, err := s.pool.Begin(ctx)
		if err != nil {
			w.WriteHeader(503)
			return
		}
		defer tx.Rollback(ctx)
		if _, err = tx.Exec(ctx, "SELECT pg_advisory_xact_lock(930031)"); err != nil {
			w.WriteHeader(503)
			return
		}
		var id string
		err = tx.QueryRow(ctx, `INSERT INTO chat_transfers(owner_id,chat_id,payload)
 SELECT $1,$2,$3::bytea WHERE EXISTS(SELECT 1`+allowedTransfer+`)
 AND (SELECT count(*) FROM chat_transfers WHERE owner_id=$1)<150 AND (SELECT count(*) FROM chat_transfers)<10000
 AND (SELECT coalesce(sum(octet_length(payload)),0) FROM chat_transfers WHERE owner_id=$1)+octet_length($3::bytea)<=67108864
 AND (SELECT coalesce(sum(octet_length(payload)),0) FROM chat_transfers)+octet_length($3::bytea)<=1073741824 RETURNING id::text`, a.UserID, chat, data).Scan(&id)
		if err != nil || tx.Commit(ctx) != nil {
			w.WriteHeader(409)
			return
		}
		writeJSON(w, 200, map[string]string{"id": id})
	})
	m.HandleFunc("GET /api/v1/chats/{chat_id}/files/{file}", func(w http.ResponseWriter, r *http.Request) {
		a, ok := h.guard.Required(w, r)
		if !ok {
			return
		}
		var data []byte
		err := s.pool.QueryRow(r.Context(), `SELECT f.payload FROM chat_transfers f WHERE f.id=$3 AND f.chat_id=$2 AND f.expires_at>now()
 AND EXISTS(SELECT 1`+allowedTransfer+`)
 AND EXISTS(SELECT FROM messages m WHERE m.chat_id=f.chat_id AND m.sender_id=f.owner_id AND m.deleted_at IS NULL AND split_part(m.body,chr(10),1)='file:'||f.id::text)`, a.UserID, r.PathValue("chat_id"), r.PathValue("file")).Scan(&data)
		if err != nil {
			w.WriteHeader(404)
			return
		}
		w.Header().Set("Cache-Control", "private, no-store")
		w.Header().Set("Content-Type", "application/octet-stream")
		w.Header().Set("Content-Disposition", "attachment")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Write(data)
	})
}
