package groups

import (
	"context"
	"errors"
	"github.com/jackc/pgx/v5"
	"strings"
)

// Every admission locks the chat row, including invitation joins. Creation
// and its initial memberships commit together or not at all.
func (s *PostgresStore) AddMembers(ctx context.Context, actorID, chatID string, members []string) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	var role string
	err = tx.QueryRow(ctx, `SELECT cm.role FROM chats c JOIN chat_members cm ON cm.chat_id=c.id
 WHERE c.id=$1 AND c.kind='group' AND c.banned_at IS NULL AND cm.user_id=$2 AND cm.left_at IS NULL FOR UPDATE OF c,cm`, chatID, actorID).Scan(&role)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrForbidden
	}
	if err != nil {
		return err
	}
	if role != "owner" && role != "admin" {
		return ErrForbidden
	}
	if err = addMembers(ctx, tx, actorID, chatID, members); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func addMembers(ctx context.Context, tx pgx.Tx, actorID, chatID string, members []string) error {
	if len(members) > 9 {
		return ErrGroupFull
	}
	var count int
	if err := tx.QueryRow(ctx, "SELECT count(*) FROM chat_members WHERE chat_id=$1 AND left_at IS NULL", chatID).Scan(&count); err != nil {
		return err
	}
	seen := map[string]bool{}
	for _, raw := range members {
		nick := strings.ToLower(strings.TrimPrefix(strings.TrimSpace(raw), "@"))
		if seen[nick] {
			continue
		}
		seen[nick] = true
		if len(nick) < 3 || len(nick) > 32 {
			return ErrInvalidGroup
		}
		var target string
		err := tx.QueryRow(ctx, `SELECT p.user_id::text FROM profiles p JOIN users u ON u.id=p.user_id
   WHERE lower(p.username)=$2 AND p.user_id<>$1 AND u.status='active' AND p.onboarding_completed_at IS NOT NULL
   AND EXISTS(SELECT 1 FROM direct_chat_pairs d WHERE d.request_state='accepted' AND
     ((d.user_low=$1 AND d.user_high=p.user_id) OR (d.user_high=$1 AND d.user_low=p.user_id)))
   AND NOT EXISTS(SELECT 1 FROM user_blocks b WHERE (b.blocker_id=$1 AND b.blocked_id=p.user_id) OR (b.blocked_id=$1 AND b.blocker_id=p.user_id))`, actorID, nick).Scan(&target)
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrMemberUnavailable
		}
		if err != nil {
			return err
		}
		var joined bool
		if err = tx.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM chat_members WHERE chat_id=$1 AND user_id=$2 AND left_at IS NULL)", chatID, target).Scan(&joined); err != nil {
			return err
		}
		if joined {
			continue
		}
		if count >= 10 {
			return ErrGroupFull
		}
		if _, err = tx.Exec(ctx, `INSERT INTO chat_members(chat_id,user_id,role,left_at) VALUES($1,$2,'member',NULL)
   ON CONFLICT(chat_id,user_id) DO UPDATE SET left_at=NULL,joined_at=now(),role='member' WHERE chat_members.left_at IS NOT NULL`, chatID, target); err != nil {
			return err
		}
		count++
	}
	return nil
}
