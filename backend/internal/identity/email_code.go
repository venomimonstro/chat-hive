package identity

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"fmt"
	"math/big"
	"time"

	"github.com/jackc/pgx/v5"
)

func newEmailCode() (string, error) {
	n, err := rand.Int(rand.Reader, big.NewInt(10000))
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("%04d", n.Int64()), nil
}
func isEmailCode(s string) bool {
	if len(s) != 4 {
		return false
	}
	for _, c := range s {
		if c < '0' || c > '9' {
			return false
		}
	}
	return true
}

// Attempts persist independently of issuance; resending cannot reset this budget.
func (s *PostgresStore) emailCodeProof(ctx context.Context, email, code, ip string) ([]byte, error) {
	if !isEmailCode(code) {
		return nil, ErrInvalidChallenge
	}
	if err := s.reservePasswordAttempt(ctx, "code:"+email, ip); err != nil {
		return nil, err
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	var digest, proof []byte
	var expires time.Time
	var attempts int
	err = tx.QueryRow(ctx, "SELECT code_hash,proof,expires_at,attempts FROM email_codes WHERE email=$1 FOR UPDATE", email).Scan(&digest, &proof, &expires, &attempts)
	if err == pgx.ErrNoRows {
		return nil, ErrInvalidChallenge
	}
	if err != nil {
		return nil, err
	}
	if attempts >= 5 || !time.Now().Before(expires) {
		return nil, ErrInvalidChallenge
	}
	if _, err = tx.Exec(ctx, "UPDATE email_codes SET attempts=attempts+1 WHERE email=$1", email); err != nil {
		return nil, err
	}
	matched := subtle.ConstantTimeCompare(digest, hashToken(email+":"+code)) == 1
	if err = tx.Commit(ctx); err != nil {
		return nil, err
	}
	if !matched {
		return nil, ErrInvalidChallenge
	}
	return proof, nil
}
func (s *Service) CompleteEmailCodeLogin(ctx context.Context, email, code, agent, ip string) (SessionTokens, error) {
	normalized, err := normalizeEmail(email)
	if err != nil {
		return SessionTokens{}, ErrInvalidChallenge
	}
	db, ok := s.store.(*PostgresStore)
	if !ok {
		return SessionTokens{}, ErrInvalidChallenge
	}
	proof, err := db.emailCodeProof(ctx, normalized, code, ip)
	if err != nil {
		return SessionTokens{}, err
	}
	id, err := db.consumeEmailProof(ctx, proof, s.now(), normalized, nil)
	if err != nil {
		return SessionTokens{}, err
	}
	return s.sessionForMethod(ctx, id, agent, ip, "email")
}

// Called only after verified identity + password authentication/creation.
// Existing suspended/revoked administrators are never reactivated.
func provisionPasswordOwner(ctx context.Context, tx pgx.Tx, id, email string) error {
	if email != PasswordAdminEmail {
		return nil
	}
	if _, err := tx.Exec(ctx, "INSERT INTO admin_users(user_id,status) VALUES($1::uuid,'active') ON CONFLICT(user_id) DO NOTHING", id); err != nil {
		return err
	}
	tag, err := tx.Exec(ctx, `INSERT INTO admin_user_roles(user_id,role)
 SELECT user_id,'owner' FROM admin_users WHERE user_id=$1::uuid AND status='active'
 ON CONFLICT(user_id,role) DO NOTHING`, id)
	if err != nil {
		return err
	}
	if tag.RowsAffected() > 0 {
		_, err = tx.Exec(ctx, `INSERT INTO admin_audit_events(actor_user_id,actor_role,action,target_type,target_id,reason)
  VALUES(NULL,'system_bootstrap','admin_role_granted','user',$1,'Designated verified owner password sign-in')`, id)
	}
	return err
}
