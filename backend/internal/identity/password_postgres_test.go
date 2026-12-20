package identity

import (
	"bytes"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Only run against a disposable migrated database; never use production.
func TestPasswordEmailFlow(t *testing.T) {
	dsn := os.Getenv("CHAT_CONTROL_DISPOSABLE_DB")
	if dsn == "" {
		t.Skip("requires disposable migrated PostgreSQL")
	}
	pool, err := pgxpool.New(t.Context(), dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	sender := &fakeSender{}
	svc := NewService(NewPostgresStore(pool), sender)
	h := NewHTTPHandler(svc, slog.Default(), true)
	mux := http.NewServeMux()
	h.Register(mux)
	email := uuid.NewString() + "@example.org"
	pass := "First secure password!"
	next := "Second secure password!"
	post := func(path string, data map[string]string, want int) map[string]any {
		t.Helper()
		raw, _ := json.Marshal(data)
		req := httptest.NewRequest(http.MethodPost, path, bytes.NewReader(raw))
		req.RemoteAddr = "192.0.2.21:1234"
		res := httptest.NewRecorder()
		mux.ServeHTTP(res, req)
		if res.Code != want {
			t.Fatalf("%s got %d expected %d: %s", path, res.Code, want, res.Body.String())
		}
		out := map[string]any{}
		_ = json.Unmarshal(res.Body.Bytes(), &out)
		return out
	}
	start := "/api/v1/auth/email/start"
	complete := "/api/v1/auth/password/complete"
	login := "/api/v1/auth/password/login"
	post(start, map[string]string{"email": email, "method": "code"}, 202)
	code := sender.token
	if !isEmailCode(code) {
		t.Fatal("not a code")
	}
	post(complete, map[string]string{"email": "other@example.org", "token": code, "password": pass}, 401)
	first := post(complete, map[string]string{"email": email, "token": code, "password": pass}, 200)
	post(complete, map[string]string{"email": email, "token": code, "password": pass}, 401)
	post(login, map[string]string{"email": email, "password": "wrong"}, 401)
	second := post(login, map[string]string{"email": email, "password": pass}, 200)
	if second["user_id"] != first["user_id"] || second["auth_method"] != "password" {
		t.Fatal("incorrect session")
	}
	post(start, map[string]string{"email": email, "method": "code"}, 202)
	reset := post(complete, map[string]string{"email": email, "token": sender.token, "password": next}, 200)
	if reset["user_id"] != first["user_id"] {
		t.Fatal("account duplicated")
	}
	if _, err := svc.AuthenticateAccessToken(t.Context(), second["access_token"].(string)); err == nil {
		t.Fatal("old session still valid")
	}
	post(login, map[string]string{"email": email, "password": pass}, 401)
	post(login, map[string]string{"email": email, "password": next}, 200)
	post(start, map[string]string{"email": email, "method": "code"}, 202)
	third := post("/api/v1/auth/email/complete", map[string]string{"token": sender.token, "email": email}, 200)
	if third["user_id"] != first["user_id"] {
		t.Fatal("code login changed identity")
	}
}
