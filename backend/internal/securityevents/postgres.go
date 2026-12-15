package securityevents

import (
	"context"

	"github.com/jackc/pgx/v5/pgxpool"
)

type PostgresStore struct{ pool *pgxpool.Pool }

func NewPostgresStore(pool *pgxpool.Pool) *PostgresStore { return &PostgresStore{pool: pool} }

func (s *PostgresStore) RecordBoundary(ctx context.Context, ip, scope, method string, status, retry int) error {
	event, severity := "access_denied", "low"
	if status == 429 {
		event = "rate_limit_exceeded"
	}
	switch scope {
	case "admin":
		severity = "high"
	case "auth-start", "auth-login", "upload", "realtime-ticket", "chat", "history-search", "contacts":
		severity = "medium"
	}
	_, err := s.pool.Exec(ctx, `INSERT INTO security_events(event_type,severity,source_ip,subject_type,subject_id,metadata)
 VALUES($1,$2,NULLIF($3::text,'')::inet,'http',$4,
 jsonb_build_object('method',$5::text,'status',$6::int,'retry_after_seconds',$7::int))`, event, severity, ip, scope, method, status, retry)
	return err
}
