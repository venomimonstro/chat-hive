package notifications

import (
	"context"
	"crypto/ecdh"
	"encoding/base64"
	"encoding/json"
	"errors"
	push "github.com/SherClockHolmes/webpush-go"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"
)

func validKeys(dh, auth string) bool {
	point, err := base64.RawURLEncoding.DecodeString(dh)
	if err != nil {
		return false
	}
	if _, err = ecdh.P256().NewPublicKey(point); err != nil {
		return false
	}
	secret, err := base64.RawURLEncoding.DecodeString(auth)
	return err == nil && len(secret) == 16
}
func supported(endpoint string) bool {
	u, e := url.Parse(endpoint)
	if e != nil || u.Scheme != "https" || u.User != nil || u.Fragment != "" || u.Path == "" {
		return false
	}
	switch u.Host {
	case "fcm.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com":
		return true
	}
	return u.Port() == "" && strings.HasSuffix(u.Hostname(), ".push.apple.com")
}
func (h *HTTPHandler) RegisterDelivery(m *http.ServeMux, p *pgxpool.Pool, ctx context.Context, core bool) {
	if core {
		m.HandleFunc("PUT /api/v1/notifications/push-subscription", h.subscribePush)
		m.HandleFunc("DELETE /api/v1/notifications/push-subscription", h.unsubscribePush)
	}
	priv, pub, e := push.GenerateVAPIDKeys()
	if e != nil {
		panic(e)
	}
	if _, e = p.Exec(ctx, "INSERT INTO push_keys(private_key,public_key) VALUES($1,$2) ON CONFLICT DO NOTHING", priv, pub); e != nil {
		panic(e)
	}
	if e = p.QueryRow(ctx, "SELECT private_key,public_key FROM push_keys").Scan(&priv, &pub); e != nil {
		panic(e)
	}
	m.HandleFunc("GET /api/v1/notifications/key", func(w http.ResponseWriter, r *http.Request) {
		session, ok := h.guard.Required(w, r)
		if !ok {
			return
		}
		writeJSON(w, 200, map[string]string{"key": pub, "user_id": session.UserID})
	})
	client := &http.Client{Timeout: 7 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	contact := os.Getenv("CHAT_TLS_EMAIL")
	if contact == "" {
		contact = "admin@example.org"
	}
	opts := push.Options{HTTPClient: client, Subscriber: contact, VAPIDPublicKey: pub, VAPIDPrivateKey: priv, TTL: 120}
	go func() {
		ticker := time.NewTicker(2 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				for range 40 {
					var sid, mid string
					e := p.QueryRow(ctx, `WITH j AS (SELECT subscription_id,message_id FROM push_jobs WHERE due<=now() ORDER BY due LIMIT 1 FOR UPDATE SKIP LOCKED)
 UPDATE push_jobs q SET tries=tries+1,due=now()+make_interval(secs=>least(300,15*(1<<least(tries,5)))) FROM j WHERE q.subscription_id=j.subscription_id AND q.message_id=j.message_id RETURNING q.subscription_id::text,q.message_id::text`).Scan(&sid, &mid)
					if e != nil {
						break
					}
					var sub push.Subscription
					var chat, user string
					var sequence int64
					e = p.QueryRow(ctx, subscriptionSQL, sid, mid).Scan(&sub.Endpoint, &sub.Keys.P256dh, &sub.Keys.Auth, &chat, &user, &sequence)
					if e != nil && !errors.Is(e, pgx.ErrNoRows) {
						continue
					}
					if e == nil && supported(sub.Endpoint) && validKeys(sub.Keys.P256dh, sub.Keys.Auth) {
						payload, _ := json.Marshal(map[string]any{"type": "message", "chat_id": chat, "user_id": user, "sequence": sequence})
						resp, err := push.SendNotificationWithContext(ctx, payload, &sub, &opts)
						if err != nil {
							continue
						}
						resp.Body.Close()
						if resp.StatusCode >= 500 || resp.StatusCode == 429 {
							continue
						}
						if resp.StatusCode == 410 || resp.StatusCode == 404 {
							p.Exec(ctx, "UPDATE push_subscriptions SET revoked_at=now() WHERE id=$1", sid)
						}
					}
					p.Exec(ctx, "DELETE FROM push_jobs WHERE subscription_id=$1 AND message_id=$2", sid, mid)
				}
			}
		}
	}()
}

const subscriptionSQL = `SELECT s.endpoint,s.p256dh,s.auth_secret,m.chat_id::text,s.user_id::text,m.sequence FROM push_jobs q JOIN push_subscriptions s ON s.id=q.subscription_id
 JOIN sessions x ON x.id=s.session_id AND x.user_id=s.user_id JOIN users u ON u.id=s.user_id
 JOIN messages m ON m.id=q.message_id JOIN chat_members cm ON cm.user_id=s.user_id AND cm.chat_id=m.chat_id
 JOIN chats c ON c.id=m.chat_id LEFT JOIN direct_chat_pairs d ON d.chat_id=c.id
 WHERE q.subscription_id=$1 AND q.message_id=$2 AND q.tries<=7 AND m.created_at>now()-interval '20 minutes'
 AND m.deleted_at IS NULL AND s.revoked_at IS NULL AND u.status='active' AND x.revoked_at IS NULL AND x.expires_at>now()
 AND cm.left_at IS NULL AND cm.last_read_sequence<m.sequence AND (d.request_state IN ('accepted','pending') OR (c.kind='group' AND (SELECT enabled FROM group_policy)))
 AND NOT EXISTS(SELECT FROM user_blocks WHERE (blocker_id=m.sender_id AND blocked_id=s.user_id) OR (blocked_id=m.sender_id AND blocker_id=s.user_id))`
