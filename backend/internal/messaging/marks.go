package messaging

import (
	"encoding/json"
	"github.com/google/uuid"
	"net/http"
	"strings"
)

func (h *HTTPHandler) registerMarks(m *http.ServeMux, s *PostgresStore) {
	m.HandleFunc("POST /api/v1/me/marks", func(w http.ResponseWriter, r *http.Request) {
		a, ok := h.guard.Required(w, r)
		if !ok {
			return
		}
		var b struct{ Chat, Action, Message, Value string }
		if decodeJSON(w, r, &b) != nil || uuid.Validate(b.Chat) != nil || len([]rune(b.Value)) > 24 {
			w.WriteHeader(400)
			return
		}
		ctx := r.Context()
		tx, e := s.pool.Begin(ctx)
		if e != nil {
			w.WriteHeader(503)
			return
		}
		defer tx.Rollback(ctx)
		var pin string
		if tx.QueryRow(ctx, `SELECT coalesce(cm.pinned_message::text,'') FROM chat_members cm JOIN chats c ON c.id=cm.chat_id WHERE cm.user_id=$1 AND cm.chat_id=$2 AND `+visibleMembership+` FOR UPDATE OF cm`, a.UserID, b.Chat).Scan(&pin) != nil {
			w.WriteHeader(404)
			return
		}
		if b.Action != "" && b.Action != "folder" && b.Action != "chat-pin" {
			var valid bool
			if uuid.Validate(b.Message) != nil || tx.QueryRow(ctx, "SELECT EXISTS(SELECT FROM messages WHERE chat_id=$1 AND id=$2 AND deleted_at IS NULL)", b.Chat, b.Message).Scan(&valid) != nil || !valid {
				w.WriteHeader(404)
				return
			}
		}
		switch b.Action {
		case "":
		case "chat-pin":
			if b.Value != "yes" && b.Value != "no" {
				w.WriteHeader(400)
				return
			}
			_, e = tx.Exec(ctx, "UPDATE chat_members SET chat_pinned=$3 WHERE user_id=$1 AND chat_id=$2", a.UserID, b.Chat, b.Value == "yes")
		case "folder":
			_, e = tx.Exec(ctx, "UPDATE chat_members SET folder=$3 WHERE user_id=$1 AND chat_id=$2", a.UserID, b.Chat, strings.TrimSpace(b.Value))
		case "pin":
			_, e = tx.Exec(ctx, "UPDATE chat_members SET pinned_message=CASE WHEN pinned_message=$3 THEN NULL ELSE $3::uuid END WHERE user_id=$1 AND chat_id=$2", a.UserID, b.Chat, b.Message)
		case "save":
			_, e = tx.Exec(ctx, `WITH removed AS (DELETE FROM saved_messages WHERE user_id=$1 AND message_id=$2 RETURNING 1) INSERT INTO saved_messages(user_id,message_id) SELECT $1,$2 WHERE NOT EXISTS(SELECT FROM removed)`, a.UserID, b.Message)
		case "react":
			if b.Value != "👍" && b.Value != "❤️" && b.Value != "😂" {
				w.WriteHeader(400)
				return
			}
			_, e = tx.Exec(ctx, `WITH removed AS (DELETE FROM message_reactions WHERE user_id=$1 AND message_id=$2 AND reaction=$3 RETURNING 1) INSERT INTO message_reactions(user_id,message_id,reaction) SELECT $1,$2,$3 WHERE NOT EXISTS(SELECT FROM removed)`, a.UserID, b.Message, b.Value)
		default:
			w.WriteHeader(400)
			return
		}
		if e != nil {
			w.WriteHeader(409)
			return
		}
		var result json.RawMessage
		e = tx.QueryRow(ctx, `SELECT json_build_object(
 'pinned',(SELECT json_agg(cm.chat_id) FROM chat_members cm WHERE cm.user_id=$1 AND cm.chat_pinned AND `+visibleMembership+`),
 'folders',(SELECT json_object_agg(cm.chat_id,cm.folder) FROM chat_members cm JOIN chats c ON c.id=cm.chat_id WHERE cm.user_id=$1 AND cm.folder<>'' AND `+visibleMembership+`),
 'pin',(SELECT json_build_object('id',m.id,'body',m.body) FROM chat_members cm JOIN messages m ON m.id=cm.pinned_message WHERE cm.user_id=$1 AND cm.chat_id=$2 AND m.chat_id=$2 AND m.deleted_at IS NULL),
 'saved',(SELECT json_agg(x) FROM (SELECT m.id,m.body FROM saved_messages s JOIN messages m ON m.id=s.message_id WHERE s.user_id=$1 AND m.chat_id=$2 AND m.deleted_at IS NULL ORDER BY m.sequence DESC LIMIT 100)x),
 'reactions',(SELECT json_agg(x) FROM (SELECT m.id,r.reaction,count(*) AS n,bool_or(r.user_id=$1) AS mine FROM messages m JOIN message_reactions r ON r.message_id=m.id WHERE m.chat_id=$2 AND m.deleted_at IS NULL GROUP BY m.id,r.reaction ORDER BY m.sequence DESC LIMIT 150)x))`, a.UserID, b.Chat).Scan(&result)
		if e != nil || tx.Commit(ctx) != nil {
			w.WriteHeader(503)
			return
		}
		writeJSON(w, 200, result)
	})
}
