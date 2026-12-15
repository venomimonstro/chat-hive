package accountdata

import (
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"os"
	"testing"
)

func TestProtectOwner(t *testing.T) {
	url := os.Getenv("CHAT_CONTROL_DISPOSABLE_DB")
	if url == "" {
		t.Skip("disposable only")
	}
	ctx := t.Context()
	pool, err := pgxpool.New(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	id := uuid.NewString()
	for _, sql := range []string{"INSERT INTO users(id) VALUES($1)", "INSERT INTO admin_users(user_id) VALUES($1)", "INSERT INTO admin_user_roles(user_id,role) VALUES($1,'owner')"} {
		if _, err := pool.Exec(ctx, sql, id); err != nil {
			t.Fatal(err)
		}
	}
	if err := (&Store{pool: pool}).DeleteAccount(ctx, id); err != ErrAdminAccount {
		t.Fatal(err)
	}
}
