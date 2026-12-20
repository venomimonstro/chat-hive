package notifications

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type PostgresStore struct{ pool *pgxpool.Pool }

func NewPostgresStore(pool *pgxpool.Pool) *PostgresStore { return &PostgresStore{pool: pool} }

func (s *PostgresStore) List(ctx context.Context, userID string, limit int) ([]Notification, int64, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT n.id::text,n.kind,n.actor_id::text,COALESCE(p.username,''),n.entity_type,n.entity_id,n.title,n.body,n.read_at,n.created_at
		FROM notifications n
		LEFT JOIN profiles p ON p.user_id=n.actor_id
		WHERE n.user_id=$1::uuid
		ORDER BY n.created_at DESC,n.id DESC
		LIMIT $2`, userID, limit)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	items := make([]Notification, 0, limit)
	for rows.Next() {
		var item Notification
		if err := rows.Scan(&item.ID, &item.Kind, &item.ActorID, &item.ActorUsername, &item.EntityType, &item.EntityID, &item.Title, &item.Body, &item.ReadAt, &item.CreatedAt); err != nil {
			return nil, 0, err
		}
		items = append(items, item)
	}
	if err := rows.Err(); err != nil {
		return nil, 0, err
	}
	var unread int64
	if err := s.pool.QueryRow(ctx, `SELECT count(*)::bigint FROM notifications WHERE user_id=$1::uuid AND read_at IS NULL`, userID).Scan(&unread); err != nil {
		return nil, 0, err
	}
	return items, unread, nil
}

func (s *PostgresStore) MarkRead(ctx context.Context, userID, notificationID string) error {
	result, err := s.pool.Exec(ctx, `UPDATE notifications SET read_at=COALESCE(read_at,now()) WHERE id=$1::uuid AND user_id=$2::uuid`, notificationID, userID)
	if err != nil {
		return err
	}
	if result.RowsAffected() != 1 {
		return ErrNotFound
	}
	return nil
}

func (s *PostgresStore) MarkAllRead(ctx context.Context, userID string) error {
	_, err := s.pool.Exec(ctx, `UPDATE notifications SET read_at=COALESCE(read_at,now()) WHERE user_id=$1::uuid AND read_at IS NULL`, userID)
	return err
}

func (s *PostgresStore) Emit(ctx context.Context, input EmitInput) error {
	var dedupe any
	if input.DedupeKey != "" {
		dedupe = input.DedupeKey
	}
	_, err := s.pool.Exec(ctx, `
		INSERT INTO notifications(user_id,kind,actor_id,entity_type,entity_id,title,body,dedupe_key)
		VALUES($1::uuid,$2,NULLIF($3,'')::uuid,$4,$5,$6,$7,$8)
		ON CONFLICT (user_id,dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING`,
		input.UserID, input.Kind, input.ActorID, input.EntityType, input.EntityID, input.Title, input.Body, dedupe,
	)
	return err
}

func (s *PostgresStore) UpsertPushSubscription(ctx context.Context, input PushSubscriptionInput) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	if _, err = tx.Exec(ctx, "SELECT pg_advisory_xact_lock(hashtextextended($1,77))", input.Endpoint); err != nil {
		return err
	}
	if _, err = tx.Exec(ctx, "DELETE FROM push_subscriptions WHERE (endpoint=$1 AND user_id<>$2) OR (user_id=$2 AND session_id=$3 AND endpoint<>$1)", input.Endpoint, input.UserID, input.SessionID); err != nil {
		return err
	}
	if _, err = tx.Exec(ctx, "INSERT INTO push_subscriptions(user_id,endpoint,p256dh,auth_secret,user_agent,session_id) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(user_id,endpoint) DO UPDATE SET p256dh=EXCLUDED.p256dh,auth_secret=EXCLUDED.auth_secret,user_agent=EXCLUDED.user_agent,session_id=EXCLUDED.session_id,revoked_at=NULL", input.UserID, input.Endpoint, input.P256DH, input.Auth, input.UserAgent, input.SessionID); err != nil {
		return err
	}
	return tx.Commit(ctx)

}

func (s *PostgresStore) RevokePushSubscription(ctx context.Context, userID, endpoint string) error {
	result, err := s.pool.Exec(ctx, `UPDATE push_subscriptions SET revoked_at=now() WHERE user_id=$1::uuid AND endpoint=$2 AND revoked_at IS NULL`, userID, endpoint)
	if err != nil {
		return err
	}
	if result.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

func IsNoRows(err error) bool { return errors.Is(err, pgx.ErrNoRows) }
