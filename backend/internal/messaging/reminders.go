package messaging

import (
	"context"
	"net/http"
	"time"
)

type Mailer interface {
	SendNotification(context.Context, string, string, string) error
}

func (h *HTTPHandler) registerMail(m *http.ServeMux, s *PostgresStore) {
	handler := func(w http.ResponseWriter, r *http.Request) {
		a, ok := h.guard.Required(w, r)
		if !ok {
			return
		}
		var result struct {
			Enabled   bool `json:"enabled"`
			Available bool `json:"available"`
		}
		ctx := r.Context()
		if r.Method == "PUT" {
			if decodeJSON(w, r, &result) != nil {
				w.WriteHeader(400)
				return
			}
			q := "DELETE FROM unread_mail WHERE user_id=$1"
			if result.Enabled {
				q = "INSERT INTO unread_mail(user_id) SELECT user_id FROM user_identities WHERE user_id=$1 AND provider='email' AND verified_at IS NOT NULL ON CONFLICT DO NOTHING"
			}
			if _, err := s.pool.Exec(ctx, q, a.UserID); err != nil {
				w.WriteHeader(503)
				return
			}
		}
		if err := s.pool.QueryRow(ctx, "SELECT EXISTS(SELECT FROM unread_mail WHERE user_id=$1),EXISTS(SELECT FROM user_identities WHERE user_id=$1 AND provider='email' AND verified_at IS NOT NULL)", a.UserID).Scan(&result.Enabled, &result.Available); err != nil {
			w.WriteHeader(503)
			return
		}
		writeJSON(w, 200, result)
	}
	m.HandleFunc("GET /api/v1/me/reminders", handler)
	m.HandleFunc("PUT /api/v1/me/reminders", handler)
}

const claimReminder = `WITH candidate AS (
 SELECT r.user_id,i.email_normalized FROM unread_mail r JOIN users u ON u.id=r.user_id JOIN user_identities i ON i.user_id=u.id
 WHERE u.status='active' AND i.provider='email' AND i.verified_at IS NOT NULL AND i.email_normalized IS NOT NULL
 AND r.last_sent<now()-interval '6 hours' AND EXISTS(
 SELECT FROM chat_members cm JOIN direct_chat_pairs d USING(chat_id) JOIN messages m USING(chat_id)
 WHERE cm.user_id=u.id AND cm.left_at IS NULL AND d.request_state='accepted' AND m.sender_id<>u.id AND m.deleted_at IS NULL
 AND m.sequence>cm.last_read_sequence AND m.created_at>r.last_sent AND m.created_at<now()-interval '15 minutes'
 AND NOT EXISTS(SELECT FROM user_blocks b WHERE (b.blocker_id=d.user_low AND b.blocked_id=d.user_high) OR (b.blocker_id=d.user_high AND b.blocked_id=d.user_low)))
 LIMIT 1 FOR UPDATE OF r SKIP LOCKED)
 UPDATE unread_mail r SET last_sent=now() FROM candidate c WHERE r.user_id=c.user_id RETURNING c.email_normalized`

func (s *PostgresStore) Remind(ctx context.Context, mailer Mailer) {
	ticker := time.NewTicker(time.Minute)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			for n := 0; n < 10; n++ {
				var email string
				if s.pool.QueryRow(ctx, claimReminder).Scan(&email) != nil {
					break
				}
				if mailer.SendNotification(ctx, email, "CHAT Hive", "Есть непрочитанные сообщения. Откройте CHAT Hive, чтобы их посмотреть. Отключить письма можно в настройках безопасности.") != nil {
					break
				}
			}
		}
	}
}
