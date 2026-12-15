package identity

import (
	"crypto/sha256"
	"fmt"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"os"
	"testing"
	"time"
)

func TestChallengeReservation(t *testing.T) {
	dsn := os.Getenv("CHAT_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("test DB only")
	}
	ctx := t.Context()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	store := NewPostgresStore(pool)
	email := uuid.NewString() + "@example.org"
	defer pool.Exec(ctx, "DELETE FROM login_challenges WHERE email_normalized=$1", email)
	results := make(chan error, 12)
	now := time.Now()
	for i := range 12 {
		go func() {
			hash := sha256.Sum256([]byte(uuid.NewString()))
			results <- store.reserveChallenge(ctx, email, hash[:], fmt.Sprintf("192.0.2.%d", i+1), now.Add(time.Hour), now.Add(-time.Minute), 5)
		}()
	}
	allowed := 0
	for range 12 {
		switch err := <-results; err {
		case nil:
			allowed++
		case ErrRateLimited:
		default:
			t.Error(err)
		}
	}
	if allowed != 5 {
		t.Fatalf("allowed %d", allowed)
	}
}

func TestAdminKeyRetention(t *testing.T) {
	dsn := os.Getenv("CHAT_CONTROL_DISPOSABLE_DB")
	if dsn == "" {
		t.Skip("disposable DB only")
	}
	ctx := t.Context()
	db, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	id := uuid.NewString()
	for _, q := range []string{"INSERT INTO users(id) VALUES($1)", "INSERT INTO admin_users(user_id,status) VALUES($1,'active')", "INSERT INTO admin_user_roles(user_id,role) VALUES($1,'moderator')", "INSERT INTO passkey_credentials(user_id,credential_id,credential) VALUES($1,decode('010203','hex'),'{}')"} {
		if _, err := db.Exec(ctx, q, id); err != nil {
			t.Fatal(err)
		}
	}
	store := NewPostgresStore(db)
	if ok, err := store.IsPrivilegedPasskeyAccount(ctx, id); err != nil || !ok {
		t.Fatalf("%v %v", ok, err)
	}
	if err := store.DeletePasskeyCredential(ctx, id, "AQID"); err != ErrLastAdminKey {
		t.Fatal(err)
	}
}
