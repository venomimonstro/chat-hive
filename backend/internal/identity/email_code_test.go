package identity

import (
	"bytes"
	"context"
	"fmt"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
)

func TestEmailCodeFormat(t *testing.T) {
	for i := 0; i < 100; i++ {
		code, err := newEmailCode()
		if err != nil || !isEmailCode(code) {
			t.Fatal("invalid code", err)
		}
	}
	for _, s := range []string{"", "123", "12345", "abcd", "１２３４"} {
		if isEmailCode(s) {
			t.Fatal("accepted non-code", s)
		}
	}
	if !isEmailCode("0000") {
		t.Fatal("leading zero lost")
	}
}
func TestEmailCodeBoundAndLimited(t *testing.T) {
	dsn := os.Getenv("CHAT_CONTROL_DISPOSABLE_DB")
	if dsn == "" {
		t.Skip("disposable database required")
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	db := NewPostgresStore(pool)
	sender := &fakeSender{}
	svc := NewService(db, sender)
	email := uuid.NewString() + "@example.org"
	if err := svc.startEmail(ctx, email, "192.0.2.84", "code"); err != nil {
		t.Fatal(err)
	}
	code := sender.token
	if _, err = db.emailCodeProof(ctx, "another@example.org", code, "192.0.2.84"); err != ErrInvalidChallenge {
		t.Fatal("proof crossed email", err)
	}
	wrong := "0000"
	if code == wrong {
		wrong = "0001"
	}
	for i := 0; i < 5; i++ {
		if _, err = db.emailCodeProof(ctx, email, wrong, "192.0.2.84"); err != ErrInvalidChallenge {
			t.Fatal("wrong code accepted", err)
		}
	}
	if _, err = db.emailCodeProof(ctx, email, code, "192.0.2.84"); err != ErrInvalidChallenge {
		t.Fatal("attempt cap missing", err)
	}
}
func TestDesignatedOwnerPasswordBootstrap(t *testing.T) {
	dsn := os.Getenv("CHAT_CONTROL_DISPOSABLE_DB")
	if dsn == "" {
		t.Skip("disposable database required")
	}
	pool, err := pgxpool.New(t.Context(), dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	sender := &fakeSender{}
	svc := NewService(NewPostgresStore(pool), sender)
	mux := http.NewServeMux()
	NewHTTPHandler(svc, slog.Default(), true).Register(mux)
	password := "Owner secure password!"
	post := func(path, body string, want int) {
		t.Helper()
		r := httptest.NewRequest("POST", path, bytes.NewBufferString(body))
		r.RemoteAddr = "198.51.100.91:4444"
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		if w.Code != want {
			t.Fatalf("%s %d %s", path, w.Code, w.Body.String())
		}
	}
	post("/api/v1/auth/email/start", fmt.Sprintf(`{"email":%q,"method":"code"}`, PasswordAdminEmail), 202)
	post("/api/v1/auth/password/complete", fmt.Sprintf(`{"email":%q,"token":%q,"password":%q}`, PasswordAdminEmail, sender.token, password), 200)
	var id string
	var owner bool
	if err := pool.QueryRow(t.Context(), "SELECT user_id::text FROM user_identities WHERE email_normalized=$1", PasswordAdminEmail).Scan(&id); err != nil {
		t.Fatal(err)
	}
	defer pool.Exec(context.Background(), "DELETE FROM users WHERE id=$1::uuid", id)
	if err := pool.QueryRow(t.Context(), "SELECT EXISTS(SELECT 1 FROM admin_user_roles WHERE user_id=$1::uuid AND role='owner')", id).Scan(&owner); err != nil || !owner {
		t.Fatal("owner was not provisioned", err)
	}
	_, _ = pool.Exec(t.Context(), "UPDATE admin_users SET status='suspended' WHERE user_id=$1::uuid", id)
	post("/api/v1/auth/password/login", fmt.Sprintf(`{"email":%q,"password":%q}`, PasswordAdminEmail, password), 200)
	var status string
	if err := pool.QueryRow(t.Context(), "SELECT status FROM admin_users WHERE user_id=$1::uuid", id).Scan(&status); err != nil || !strings.EqualFold(status, "suspended") {
		t.Fatal("suspended admin reactivated", status, err)
	}
}
