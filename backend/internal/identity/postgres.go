package identity

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type PostgresStore struct {
	pool *pgxpool.Pool
}

func NewPostgresStore(pool *pgxpool.Pool) *PostgresStore {
	return &PostgresStore{pool: pool}
}

func (s *PostgresStore) CountRecentChallenges(ctx context.Context, email, requestIP string, since time.Time) (int, error) {
	const query = `
		SELECT count(*)
		FROM login_challenges
		WHERE created_at >= $3
		  AND (email_normalized = $1 OR (NULLIF($2, '') IS NOT NULL AND request_ip = NULLIF($2, '')::inet))`
	var count int
	if err := s.pool.QueryRow(ctx, query, email, requestIP, since).Scan(&count); err != nil {
		return 0, err
	}
	return count, nil
}

func (s *PostgresStore) CreateLoginChallenge(ctx context.Context, email string, tokenHash []byte, requestIP string, expiresAt time.Time) error {
	const query = `
		INSERT INTO login_challenges (email_normalized, token_hash, request_ip, expires_at)
		VALUES ($1, $2, NULLIF($3, '')::inet, $4)`
	_, err := s.pool.Exec(ctx, query, email, tokenHash, requestIP, expiresAt)
	return err
}

// Serialize by destination and source across all API replicas. Always acquire
// the email lock first, then the IP lock in a separate namespace.
func (s *PostgresStore) reserveChallenge(ctx context.Context, email string, hash []byte, ip string, expires, since time.Time, limit int, codes ...string) error {
	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.ReadCommitted})
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	if _, err = tx.Exec(ctx, `SELECT pg_advisory_xact_lock(7311,hashtext($1))`, email); err != nil {
		return err
	}
	if ip != "" {
		if _, err = tx.Exec(ctx, `SELECT pg_advisory_xact_lock(7312,hashtext(host($1::text::inet)))`, ip); err != nil {
			return err
		}
	}
	var count int
	if err = tx.QueryRow(ctx, `SELECT count(*) FROM (SELECT 1 FROM login_challenges
 WHERE created_at >= $3 AND (email_normalized=$1 OR request_ip=NULLIF($2::text,'')::inet) LIMIT $4) recent`, email, ip, since, limit).Scan(&count); err != nil {
		return err
	}
	if count >= limit {
		return ErrRateLimited
	}
	target := ""
	if len(codes) > 1 {
		target = codes[1]
	}
	if _, err = tx.Exec(ctx, `INSERT INTO login_challenges(email_normalized,token_hash,request_ip,expires_at,link_user_id) VALUES($1,$2,NULLIF($3::text,'')::inet,$4,NULLIF($5,'')::uuid)`, email, hash, ip, expires, target); err != nil {
		return err
	}
	if len(codes) > 0 && codes[0] != "" {
		if _, err = tx.Exec(ctx, `UPDATE login_challenges SET consumed_at=now() WHERE email_normalized=$1 AND token_hash<>$2 AND consumed_at IS NULL`, email, hash); err != nil {
			return err
		}
		if _, err = tx.Exec(ctx, `INSERT INTO email_codes(email,code_hash,proof,expires_at) VALUES($1,$2,$3,$4)
   ON CONFLICT(email) DO UPDATE SET code_hash=EXCLUDED.code_hash,proof=EXCLUDED.proof,expires_at=EXCLUDED.expires_at,attempts=0`,
			email, hashToken(email+":"+codes[0]), hash, expires); err != nil {
			return err
		}
	}
	return tx.Commit(ctx)
}

func (s *PostgresStore) ConsumeLoginChallenge(ctx context.Context, tokenHash []byte, now time.Time) (string, error) {
	return s.consumeEmailProof(ctx, tokenHash, now, "", nil)
}

// Password creation and replacement consume the same verified email proof atomically.
func (s *PostgresStore) consumeEmailProof(ctx context.Context, tokenHash []byte, now time.Time, expectedEmail string, passwordHash []byte, link ...string) (string, error) {
	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		return "", err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var email string
	if err := tx.QueryRow(ctx, "SELECT email_normalized FROM login_challenges WHERE token_hash=$1", tokenHash).Scan(&email); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return "", ErrInvalidChallenge
		}
		return "", err
	}
	if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock(hashtextextended($1, 42))", email); err != nil {
		return "", err
	}
	target := ""
	if len(link) > 0 {
		target = link[0]
	}
	var bound string
	var expiresAt time.Time
	var consumedAt *time.Time
	const selectChallenge = `
		SELECT email_normalized, expires_at, consumed_at, COALESCE(link_user_id::text,'')
		FROM login_challenges
		WHERE token_hash = $1
		FOR UPDATE`
	if err := tx.QueryRow(ctx, selectChallenge, tokenHash).Scan(&email, &expiresAt, &consumedAt, &bound); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return "", ErrInvalidChallenge
		}
		return "", err
	}
	if bound != target || consumedAt != nil || !now.Before(expiresAt) || (expectedEmail != "" && expectedEmail != email) {
		return "", ErrInvalidChallenge
	}

	if _, err := tx.Exec(ctx, `UPDATE login_challenges SET consumed_at = $2 WHERE token_hash = $1`, tokenHash, now); err != nil {
		return "", err
	}

	var userID string
	if _, err := tx.Exec(ctx, "UPDATE user_identities SET verified_at=$2 WHERE provider='email' AND email_normalized=$1 AND verified_at IS NULL", email, now); err != nil {
		return "", err
	}
	const findUser = `SELECT user_id::text FROM user_identities WHERE provider = 'email' AND email_normalized = $1`
	err = tx.QueryRow(ctx, findUser, email).Scan(&userID)
	if errors.Is(err, pgx.ErrNoRows) {
		if target != "" {
			userID = target
		} else {
			if err := tx.QueryRow(ctx, `INSERT INTO users DEFAULT VALUES RETURNING id::text`).Scan(&userID); err != nil {
				return "", fmt.Errorf("create user: %w", err)
			}
		}
		const createIdentity = `INSERT INTO user_identities (user_id, provider, provider_subject, email_normalized, verified_at) VALUES ($1::uuid, 'email', $2, $2, $3)`
		if _, err := tx.Exec(ctx, createIdentity, userID, email, now); err != nil {
			return "", fmt.Errorf("create email identity: %w", err)
		}
	} else if err != nil {
		return "", err
	}

	if target != "" && userID != target {
		return "", ErrIdentityInUse
	}
	if passwordHash != nil {
		var active bool
		if err := tx.QueryRow(ctx, "SELECT status='active' FROM users WHERE id=$1::uuid", userID).Scan(&active); err != nil {
			return "", err
		}
		if !active {
			return "", ErrInvalidChallenge
		}
		if _, err := tx.Exec(ctx, `INSERT INTO user_passwords(user_id,secret) VALUES($1::uuid,$2)
			ON CONFLICT(user_id) DO UPDATE SET secret=EXCLUDED.secret,updated_at=now()`, userID, passwordHash); err != nil {
			return "", err
		}
		if err := provisionPasswordOwner(ctx, tx, userID, email); err != nil {
			return "", err
		}
		if _, err := tx.Exec(ctx, `UPDATE sessions SET revoked_at=$2,access_token_hash=NULL WHERE user_id=$1::uuid AND revoked_at IS NULL`, userID, now); err != nil {
			return "", err
		}
		if _, err := tx.Exec(ctx, "UPDATE login_challenges SET consumed_at=$2 WHERE email_normalized=$1 AND consumed_at IS NULL", email, now); err != nil {
			return "", err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return "", err
	}
	return userID, nil
}

func (s *PostgresStore) CreateSession(ctx context.Context, input CreateSessionInput) (string, error) {
	return createSession(ctx, s.pool, input)
}

type sessionQueryer interface {
	QueryRow(context.Context, string, ...any) pgx.Row
}

func createSession(ctx context.Context, q sessionQueryer, input CreateSessionInput) (string, error) {
	// Commit the session and its audit event as a single statement.
	const query = `
 WITH created AS (
   INSERT INTO sessions (user_id, auth_method, refresh_token_hash, access_token_hash, user_agent, last_ip, access_expires_at, expires_at)
   SELECT id, $2, $3, $4, $5, NULLIF($6, '')::inet, $7, $8 FROM users WHERE id=$1::uuid AND status='active' FOR SHARE
   RETURNING id, user_id, last_ip, auth_method
 )
 INSERT INTO security_events(event_type,severity,user_id,session_id,source_ip,subject_type,subject_id,metadata)
 SELECT 'session_created','info',user_id,id,last_ip,'session',id::text,jsonb_build_object('auth_method',auth_method)
 FROM created RETURNING session_id::text`
	var sessionID string
	if err := q.QueryRow(ctx, query, input.UserID, input.AuthMethod, input.RefreshTokenHash, input.AccessTokenHash, input.UserAgent, input.IP, input.AccessExpiresAt, input.RefreshExpiresAt).Scan(&sessionID); err != nil {
		return "", err
	}
	return sessionID, nil
}

func (s *PostgresStore) FindSessionByAccessTokenHash(ctx context.Context, tokenHash []byte, now time.Time) (AuthenticatedSession, error) {
	const query = `
		SELECT user_id::text, id::text, auth_method, access_expires_at
		FROM sessions
		WHERE EXISTS(SELECT 1 FROM users u WHERE u.id=sessions.user_id AND u.status='active') AND access_token_hash = $1 AND revoked_at IS NULL AND access_expires_at > $2 AND expires_at > $2`
	var session AuthenticatedSession
	if err := s.pool.QueryRow(ctx, query, tokenHash, now).Scan(&session.UserID, &session.SessionID, &session.AuthMethod, &session.ExpiresAt); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return AuthenticatedSession{}, ErrInvalidSession
		}
		return AuthenticatedSession{}, err
	}
	return session, nil
}

func (s *PostgresStore) RotateRefreshToken(ctx context.Context, input RotateSessionInput) (AuthenticatedSession, error) {
	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		return AuthenticatedSession{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var session AuthenticatedSession
	const selectCurrent = `
		SELECT user_id::text, id::text, auth_method, access_expires_at
		FROM sessions
		WHERE EXISTS(SELECT 1 FROM users u WHERE u.id=sessions.user_id AND u.status='active') AND refresh_token_hash = $1 AND revoked_at IS NULL AND expires_at > $2
		FOR UPDATE`
	err = tx.QueryRow(ctx, selectCurrent, input.OldRefreshTokenHash, input.Now).Scan(&session.UserID, &session.SessionID, &session.AuthMethod, &session.ExpiresAt)
	if errors.Is(err, pgx.ErrNoRows) {
		var replaySessionID, replayUserID string
		const findReplay = `
			SELECT s.id::text,s.user_id::text
			FROM session_refresh_history h
			JOIN sessions s ON s.id = h.session_id
			WHERE h.token_hash = $1 AND s.revoked_at IS NULL
			FOR UPDATE OF s`
		replayErr := tx.QueryRow(ctx, findReplay, input.OldRefreshTokenHash).Scan(&replaySessionID, &replayUserID)
		if errors.Is(replayErr, pgx.ErrNoRows) {
			return AuthenticatedSession{}, ErrInvalidSession
		}
		if replayErr != nil {
			return AuthenticatedSession{}, replayErr
		}
		if _, err := tx.Exec(ctx, `UPDATE sessions SET revoked_at=$2,access_token_hash=NULL WHERE id=$1::uuid`, replaySessionID, input.Now); err != nil {
			return AuthenticatedSession{}, err
		}
		if _, err := tx.Exec(ctx, `INSERT INTO security_events(event_type,severity,user_id,session_id,subject_type,subject_id,metadata) VALUES('refresh_token_reuse','high',$1::uuid,$2::uuid,'session',$2,jsonb_build_object('action','session_revoked'))`, replayUserID, replaySessionID); err != nil {
			return AuthenticatedSession{}, err
		}
		if err := tx.Commit(ctx); err != nil {
			return AuthenticatedSession{}, err
		}
		return AuthenticatedSession{}, ErrRefreshReuse
	}
	if err != nil {
		return AuthenticatedSession{}, err
	}

	if _, err := tx.Exec(ctx, `INSERT INTO session_refresh_history (token_hash, session_id, consumed_at) VALUES ($1, $2::uuid, $3)`, input.OldRefreshTokenHash, session.SessionID, input.Now); err != nil {
		return AuthenticatedSession{}, err
	}

	const rotate = `UPDATE sessions SET refresh_token_hash=$2,access_token_hash=$3,access_expires_at=$4,expires_at=$5,last_seen_at=$6 WHERE id=$1::uuid`
	if _, err := tx.Exec(ctx, rotate, session.SessionID, input.NewRefreshTokenHash, input.NewAccessTokenHash, input.AccessExpiresAt, input.RefreshExpiresAt, input.Now); err != nil {
		return AuthenticatedSession{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return AuthenticatedSession{}, err
	}
	session.ExpiresAt = input.AccessExpiresAt
	return session, nil
}

func (s *PostgresStore) RevokeSession(ctx context.Context, userID, sessionID string, now time.Time) (bool, error) {
	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		return false, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	result, err := tx.Exec(ctx, `UPDATE sessions SET revoked_at=$3,access_token_hash=NULL WHERE id=$1::uuid AND user_id=$2::uuid AND revoked_at IS NULL`, sessionID, userID, now)
	if err != nil {
		return false, err
	}
	if result.RowsAffected() != 1 {
		return false, nil
	}
	if _, err := tx.Exec(ctx, `INSERT INTO security_events(event_type,severity,user_id,session_id,subject_type,subject_id) VALUES('session_revoked','info',$1::uuid,$2::uuid,'session',$2)`, userID, sessionID); err != nil {
		return false, err
	}
	if err := tx.Commit(ctx); err != nil {
		return false, err
	}
	return true, nil
}
