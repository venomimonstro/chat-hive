package messaging

import (
	"bytes"
	"context"
	"github.com/google/uuid"
	"io"
	"net/http"
	"os"
	"strconv"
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

func transferBudget(key string, defaultMiB int64) int64 {
	n, err := strconv.ParseInt(os.Getenv(key), 10, 64)
	if err != nil || n < 8 || n > 1048576 {
		n = defaultMiB
	}
	return n << 20
}
func (h *HTTPHandler) registerFiles(m *http.ServeMux, s *PostgresStore) {
	userBudget := transferBudget("CHAT_TRANSFER_USER_MIB", 64)
	totalBudget := transferBudget("CHAT_TRANSFER_TOTAL_MIB", 1024)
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
		upload := r.URL.Query().Get("upload")
		offset, total := 0, len(data)
		if upload != "" {
			var e error
			offset, e = strconv.Atoi(r.URL.Query().Get("offset"))
			total, err = strconv.Atoi(r.URL.Query().Get("total"))
			if e != nil || err != nil || uuid.Validate(upload) != nil || offset < 0 || total < 1 || total > 8388608 || offset > total-len(data) {
				w.WriteHeader(400)
				return
			}
			var size, expected int
			var same bool
			err = tx.QueryRow(ctx, `SELECT id::text,octet_length(payload),expected,substring(payload from $4::int+1 for $5::int)=$6 FROM chat_transfers WHERE owner_id=$1 AND chat_id=$2 AND upload_id=$3 AND expires_at>now() FOR UPDATE`, a.UserID, chat, upload, offset, len(data), data).Scan(&id, &size, &expected, &same)
			if err == nil {
				if expected != total || size != offset && !same {
					w.WriteHeader(409)
					return
				}
				if !same {
					tag, e := tx.Exec(ctx, `UPDATE chat_transfers SET payload=payload||$3::bytea WHERE id=$4 AND EXISTS(SELECT 1`+allowedTransfer+`)`, a.UserID, chat, data, id)
					if e != nil || tag.RowsAffected() != 1 {
						w.WriteHeader(409)
						return
					}
				}
			} else if offset != 0 {
				w.WriteHeader(409)
				return
			}
		}
		if id == "" {
			if bytes.HasPrefix(data, []byte("MZ")) || bytes.HasPrefix(data, []byte{127, 'E', 'L', 'F'}) {
				w.WriteHeader(415)
				return
			}
			err = tx.QueryRow(ctx, `INSERT INTO chat_transfers(owner_id,chat_id,payload,upload_id,expected)
 SELECT $1,$2,$3::bytea,NULLIF($4,'')::uuid,$5::int WHERE EXISTS(SELECT 1`+allowedTransfer+`)
 AND (SELECT count(*) FROM chat_transfers WHERE owner_id=$1)<150 AND (SELECT count(*) FROM chat_transfers)<10000
 AND (SELECT coalesce(sum(coalesce(expected,octet_length(payload))),0) FROM chat_transfers WHERE owner_id=$1)+$5::int<=$6::bigint
 AND (SELECT coalesce(sum(coalesce(expected,octet_length(payload))),0) FROM chat_transfers)+$5::int<=$7::bigint RETURNING id::text`, a.UserID, chat, data, upload, total, userBudget, totalBudget).Scan(&id)
		}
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
		err := s.pool.QueryRow(r.Context(), `SELECT f.payload FROM chat_transfers f WHERE f.id=$3 AND f.chat_id=$2 AND f.expires_at>now() AND (f.expected IS NULL OR octet_length(f.payload)=f.expected)
 AND EXISTS(SELECT 1`+allowedTransfer+`)
 AND EXISTS(SELECT FROM messages m WHERE m.chat_id=f.chat_id AND m.sender_id=f.owner_id AND m.deleted_at IS NULL AND m.body LIKE 'file:%' AND length(split_part(m.body,chr(10),1))=41 AND split_part(m.body,chr(10),1)='file:'||f.id::text)`, a.UserID, r.PathValue("chat_id"), r.PathValue("file")).Scan(&data)
		if err != nil {
			w.WriteHeader(404)
			return
		}
		if addr := os.Getenv("CHAT_CLAMD_ADDR"); addr != "" && !scanDownload(r.Context(), addr, data) {
			w.WriteHeader(503)
			return
		}
		w.Header().Set("Cache-Control", "private, no-store")
		w.Header().Set("Content-Type", "application/octet-stream")
		w.Header().Set("Content-Disposition", "attachment")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Write(data)
	})
}
