package admin

import (
	"context"
	"encoding/json"
	"github.com/jackc/pgx/v5/pgxpool"
	"net/http"
	"net/mail"
	"regexp"
	"strings"
	"time"
)

type controlInput struct {
	Action, Target, Query, Reason, Username, Name, Email, Phone string
	Offset                                                      int
	ConfirmContacts                                             bool
}

func (h *HTTPHandler) RegisterControl(m *http.ServeMux, pool *pgxpool.Pool) {
	m.HandleFunc("POST /api/v1/admin/control", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "private, no-store")
		p, ok := h.privilegedPrincipal(w, r, "owner")
		if !ok {
			return
		}
		var b controlInput
		d := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
		d.DisallowUnknownFields()
		if d.Decode(&b) != nil {
			w.WriteHeader(400)
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
		defer cancel()
		data := control(ctx, pool, p.UserID, b)
		if data == nil {
			writeError(w, 409, "unavailable", "Проверьте права, причину и данные. Возможно, запись уже изменена.")
			return
		}
		writeJSON(w, 200, data)
	})
}

func control(ctx context.Context, pool *pgxpool.Pool, actor string, b controlInput) json.RawMessage {
	b.Query = strings.TrimSpace(b.Query)
	b.Reason = strings.TrimSpace(b.Reason)
	b.Name = strings.TrimSpace(b.Name)
	b.Username = strings.ToLower(strings.TrimSpace(b.Username))
	b.Email = strings.ToLower(strings.TrimSpace(b.Email))
	if b.Offset < 0 || b.Offset > 100000 || len(b.Query) > 400 || len(b.Target) > 80 || len(b.Reason) > 500 {
		return nil
	}
	if b.Action != "users" && b.Action != "terms" && b.Action != "audit" && len([]rune(b.Reason)) < 5 {
		return nil
	}
	tx, e := pool.Begin(ctx)
	if e != nil {
		return nil
	}
	defer tx.Rollback(ctx)
	var sql string
	args := []any{}
	var out = json.RawMessage(`{"ok":true}`)
	switch b.Action {
	case "users":
		sql = `SELECT u.id,u.status,coalesce(p.username,'') username,coalesce(p.display_name,'') name,coalesce((SELECT string_agg(i.provider_subject,', ' ORDER BY i.provider_subject) FROM user_identities i WHERE i.user_id=u.id AND i.provider='email'),'') email,coalesce((SELECT string_agg(i.provider_subject,', ' ORDER BY i.provider_subject) FROM user_identities i WHERE i.user_id=u.id AND i.provider='phone'),'') phone,exists(select from admin_users a where a.user_id=u.id) protected FROM users u LEFT JOIN profiles p ON p.user_id=u.id WHERE $1='' OR strpos(hive_fold(concat_ws(' ',p.username,p.display_name)),hive_fold($1))>0 OR u.id::text=$1 OR EXISTS(SELECT FROM user_identities i WHERE i.user_id=u.id AND (i.email_normalized=lower($1) OR i.provider='phone' AND i.provider_subject=ltrim($1,'+'))) ORDER BY u.created_at DESC,u.id LIMIT 30 OFFSET $2`
		args = []any{b.Query, b.Offset}
	case "messages", "alerts", "thread":
		where := "m.deleted_at IS NULL"
		if b.Action == "messages" {
			if len([]rune(b.Query)) < 3 {
				return nil
			}
			where += " AND strpos(hive_fold(m.body),hive_fold($1))>0"
			args = []any{b.Query}
		} else if b.Action == "thread" {
			where += " AND m.chat_id=$1"
			args = []any{b.Target}
		} else {
			where += " AND hit.message_id IS NOT NULL AND hit.closed_at IS NULL"
		}
		sql = `SELECT m.id,m.chat_id,m.sender_id,m.created_at,m.body,p.username,p.display_name AS name,hit.term FROM messages m LEFT JOIN profiles p ON p.user_id=m.sender_id LEFT JOIN safety_hits hit ON hit.message_id=m.id WHERE ` + where + " ORDER BY m.created_at DESC,m.id LIMIT 30 OFFSET "
		if len(args) == 0 {
			sql += "$1"
		} else {
			sql += "$2"
		}
		args = append(args, b.Offset)
	case "groups":
		sql = `SELECT c.id,c.title,c.updated_at,CASE WHEN c.banned_at IS NULL THEN 'active' ELSE 'banned' END status,
         (SELECT count(*) FROM chat_members x WHERE x.chat_id=c.id AND x.left_at IS NULL) members_count,
         (SELECT string_agg(p.username,', ' ORDER BY p.username) FROM chat_members x JOIN profiles p ON p.user_id=x.user_id WHERE x.chat_id=c.id AND x.left_at IS NULL) members
         FROM chats c WHERE c.kind='group' AND ($1='' OR strpos(hive_fold(c.title),hive_fold($1))>0 OR c.id::text=$1) ORDER BY c.updated_at DESC,c.id LIMIT 30 OFFSET $2`
		args = []any{b.Query, b.Offset}
	case "banGroup", "unbanGroup":
		tag, err := tx.Exec(ctx, `UPDATE chats SET banned_at=CASE WHEN $2='banGroup' THEN now() ELSE NULL END WHERE id=$1 AND kind='group'`, b.Target, b.Action)
		if err != nil || tag.RowsAffected() != 1 {
			return nil
		}
	case "dialogs":
		sql = `SELECT c.id,c.kind,c.title,c.updated_at,(SELECT string_agg(p.username,', ') FROM chat_members x JOIN profiles p ON p.user_id=x.user_id WHERE x.chat_id=c.id AND x.left_at IS NULL) members FROM chats c JOIN chat_members cm ON c.id=cm.chat_id WHERE cm.user_id=$1 ORDER BY c.updated_at DESC,c.id LIMIT 30 OFFSET $2`
		args = []any{b.Target, b.Offset}
	case "terms":
		sql = "SELECT term FROM safety_terms ORDER BY term LIMIT 30 OFFSET $1"
		args = []any{b.Offset}
	case "audit":
		sql = "SELECT actor_user_id,action,target_id,reason,created_at FROM admin_audit_events WHERE target_type='control' ORDER BY id DESC LIMIT 30 OFFSET $1"
		args = []any{b.Offset}
	case "addTerm", "removeTerm":
		q := "DELETE FROM safety_terms WHERE term=hive_fold($1)"
		if b.Action == "addTerm" {
			if _, e = tx.Exec(ctx, "LOCK TABLE safety_terms IN SHARE ROW EXCLUSIVE MODE"); e != nil {
				return nil
			}
			q = "INSERT INTO safety_terms SELECT hive_fold($1) WHERE (SELECT count(*) FROM safety_terms)<100"
		}
		tag, e := tx.Exec(ctx, q, b.Query)
		if e != nil || tag.RowsAffected() != 1 {
			return nil
		}
		b.Target = b.Query
	case "close":
		tag, e := tx.Exec(ctx, "UPDATE safety_hits SET closed_at=now() WHERE message_id=$1 AND closed_at IS NULL", b.Target)
		if e != nil || tag.RowsAffected() != 1 {
			return nil
		}
	case "create", "edit", "contacts", "resetPassword", "revokeSessions", "suspended", "active", "deleted":
		if b.Action == "create" {
			addr, err := mail.ParseAddress(b.Email)
			if err != nil || addr.Address != b.Email || len(b.Email) > 254 {
				return nil
			}
			if tx.QueryRow(ctx, "INSERT INTO users DEFAULT VALUES RETURNING id::text").Scan(&b.Target) != nil {
				return nil
			}
			if _, e = tx.Exec(ctx, "INSERT INTO user_identities(user_id,provider,provider_subject,email_normalized) VALUES($1,'email',$2,$2)", b.Target, b.Email); e != nil {
				return nil
			}
		} else {
			var id string
			if b.Target == actor || tx.QueryRow(ctx, "SELECT id::text FROM users WHERE id=$1 AND id<>$2 AND status<>'deleted' AND NOT EXISTS(SELECT FROM admin_users WHERE user_id=users.id) FOR UPDATE", b.Target, actor).Scan(&id) != nil {
				return nil
			}
		}
		if b.Action == "edit" || b.Action == "create" {
			if b.Name == "" || len([]rune(b.Name)) > 80 {
				return nil
			}
			_, e = tx.Exec(ctx, `INSERT INTO profiles(user_id,username,display_name,onboarding_completed_at) VALUES($1,$2,$3,NULL) ON CONFLICT(user_id) DO UPDATE SET username=excluded.username,display_name=excluded.display_name,updated_at=now()`, b.Target, b.Username, b.Name)
		} else if b.Action == "contacts" {
			if !b.ConfirmContacts || (b.Email == "" && b.Phone == "") {
				return nil
			}
			phone := strings.NewReplacer(" ", "", "-", "", "(", "", ")", "").Replace(strings.TrimSpace(b.Phone))
			phone = strings.TrimPrefix(phone, "+")
			if strings.HasPrefix(phone, "8") {
				phone = "7" + phone[1:]
			}
			if phone != "" && !regexp.MustCompile("^79[0-9]{9}$").MatchString(phone) {
				return nil
			}
			if b.Email != "" {
				addr, err := mail.ParseAddress(b.Email)
				if err != nil || addr.Address != b.Email || len(b.Email) > 254 {
					return nil
				}
			}
			for _, item := range []struct{ provider, value string }{{"email", b.Email}, {"phone", phone}} {
				if item.value == "" {
					continue
				}
				var count int
				if tx.QueryRow(ctx, "SELECT count(*) FROM user_identities WHERE user_id=$1 AND provider=$2", b.Target, item.provider).Scan(&count) != nil || count > 1 {
					return nil
				}
				if _, e = tx.Exec(ctx, "DELETE FROM user_identities WHERE user_id=$1 AND provider=$2 AND provider_subject<>$3", b.Target, item.provider, item.value); e != nil {
					return nil
				}
				if _, e = tx.Exec(ctx, `INSERT INTO user_identities(user_id,provider,provider_subject,email_normalized,verified_at)
                    SELECT $1,$2,$3,CASE WHEN $2='email' THEN $3 ELSE NULL END,now()
                    WHERE NOT EXISTS(SELECT 1 FROM user_identities WHERE user_id=$1 AND provider=$2 AND provider_subject=$3)`, b.Target, item.provider, item.value); e != nil {
					return nil
				}
				if _, e = tx.Exec(ctx, "UPDATE user_identities SET verified_at=now() WHERE user_id=$1 AND provider=$2 AND provider_subject=$3", b.Target, item.provider, item.value); e != nil {
					return nil
				}
			}
			if _, e = tx.Exec(ctx, "UPDATE login_challenges SET consumed_at=now() WHERE link_user_id=$1 AND consumed_at IS NULL", b.Target); e != nil {
				return nil
			}
			if _, e = tx.Exec(ctx, "UPDATE code_call_requests SET state='closed',proof=NULL WHERE link_user_id=$1 AND state IN ('pending','sent')", b.Target); e != nil {
				return nil
			}
			if _, e = tx.Exec(ctx, "DELETE FROM user_passwords WHERE user_id=$1", b.Target); e != nil {
				return nil
			}
			_, e = tx.Exec(ctx, "UPDATE sessions SET revoked_at=now(),access_token_hash=NULL WHERE user_id=$1 AND revoked_at IS NULL", b.Target)
		} else if b.Action == "resetPassword" || b.Action == "revokeSessions" {
			if b.Action == "resetPassword" {
				if _, e = tx.Exec(ctx, "DELETE FROM user_passwords WHERE user_id=$1", b.Target); e != nil {
					return nil
				}
			}
			_, e = tx.Exec(ctx, "UPDATE sessions SET revoked_at=now(),access_token_hash=NULL WHERE user_id=$1 AND revoked_at IS NULL", b.Target)
		} else {
			_, e = tx.Exec(ctx, "UPDATE users SET status=$2,updated_at=now() WHERE id=$1", b.Target, b.Action)
		}
		if e != nil {
			return nil
		}
	default:
		return nil
	}
	if sql != "" {
		if tx.QueryRow(ctx, "SELECT coalesce(json_agg(rows),'[]'::json) FROM ("+sql+") rows", args...).Scan(&out) != nil {
			return nil
		}
	}
	if b.Action == "alerts" || b.Action == "messages" || b.Action == "thread" {
		var records []struct {
			ID string `json:"id"`
		}
		if json.Unmarshal(out, &records) != nil {
			return nil
		}
		ids := make([]string, 0, len(records))
		for _, record := range records {
			ids = append(ids, record.ID)
		}
		b.Target = "messages=" + strings.Join(ids, ",")
	}
	if _, e = tx.Exec(ctx, "INSERT INTO admin_audit_events(actor_user_id,actor_role,action,target_type,target_id,reason) VALUES($1,'owner',$2,'control',$3,$4)", actor, b.Action, b.Target, b.Reason); e != nil {
		return nil
	}
	if tx.Commit(ctx) != nil {
		return nil
	}
	return out
}
