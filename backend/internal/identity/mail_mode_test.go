package identity

import (
	"github.com/jackc/pgx/v5/pgxpool"
	"os"
	"testing"
)

func TestMailModes(t *testing.T) {
	url := os.Getenv("CHAT_TEST_DATABASE_URL")
	if url == "" {
		t.Skip("requires migrated test database")
	}
	config, err := pgxpool.ParseConfig(url)
	if err != nil {
		t.Fatal(err)
	}
	config.MaxConns = 1
	ctx := t.Context()
	pool, err := pgxpool.NewWithConfig(ctx, config)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	_, err = pool.Exec(ctx, "CREATE TEMP TABLE mail_policy AS SELECT false AS code; CREATE TEMP TABLE login_challenges (LIKE public.login_challenges INCLUDING ALL)")
	if err != nil {
		t.Fatal(err)
	}
	sender := &fakeSender{}
	svc := NewService(NewPostgresStore(pool), sender)
	for _, code := range []bool{false, true} {
		if _, err := NewCodeCall(pool, "").MailMode(ctx, &code); err != nil {
			t.Fatal(err)
		}
		if err := svc.StartEmailLogin(ctx, "fixture@example.org", "127.0.0.1"); err != nil {
			t.Fatal(err)
		}
		if (len(sender.token) == 13) != code {
			t.Fatal("incorrect mail mode")
		}
		var matches bool
		if err := pool.QueryRow(ctx, "SELECT EXISTS(SELECT FROM login_challenges WHERE token_hash=$1)", hashToken(sender.token)).Scan(&matches); err != nil || !matches {
			t.Fatal("wrong stored digest")
		}
	}
	for _, method := range []string{"link", "code"} {
		if err := svc.startEmail(ctx, "fixture@example.org", "127.0.0.1", method); err != nil {
			t.Fatal(err)
		}
		if (len(sender.token) == 13) != (method == "code") {
			t.Fatal("explicit method ignored")
		}
	}
}
