package identity

import (
	"context"
	"encoding/json"
	"fmt"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"
)

func TestIdentityLinkRecovery(t *testing.T) {
	dsn := os.Getenv("CHAT_CONTROL_DISPOSABLE_DB")
	if dsn == "" {
		t.Skip("disposable migrated database required")
	}
	ctx := t.Context()
	p, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer p.Close()
	db := NewPostgresStore(p)
	sender := &fakeSender{}
	svc := NewService(db, sender)
	c := NewCodeCall(p, strings.Repeat("12", 32))
	if err = c.Update(ctx, CallUpdate{Enabled: true, Limit: 100, APIID: "test-api-id-for-link"}); err != nil {
		t.Fatal(err)
	}
	defer c.Update(context.Background(), CallUpdate{Limit: 100})
	pending := false
	c.client.Transport = fakeCallTransport(func(r *http.Request) (*http.Response, error) {
		body := `{"status":"OK","status_code":100,"check_status":"401"}`
		if r.URL.Path == "/callcheck/add" {
			body = `{"status":"OK","status_code":100,"check_id":"test-link","call_phone":"+78005008275"}`
		} else if pending {
			body = `{"status":"OK","status_code":100,"check_status":"400"}`
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body))}, nil
	})
	email := uuid.NewString() + "@example.org"
	if err = svc.startEmail(ctx, email, "192.0.2.171", "code"); err != nil {
		t.Fatal(err)
	}
	original, err := svc.CompleteEmailCodeLogin(ctx, email, sender.token, "test", "192.0.2.171")
	if err != nil {
		t.Fatal(err)
	}
	defer p.Exec(context.Background(), "DELETE FROM users WHERE id=$1::uuid", original.UserID)
	otherEmail := uuid.NewString() + "@example.org"
	if err = svc.startEmail(ctx, otherEmail, "192.0.2.172", "code"); err != nil {
		t.Fatal(err)
	}
	other, err := svc.CompleteEmailCodeLogin(ctx, otherEmail, sender.token, "test", "192.0.2.172")
	if err != nil {
		t.Fatal(err)
	}
	defer p.Exec(context.Background(), "DELETE FROM users WHERE id=$1::uuid", other.UserID)
	mux := http.NewServeMux()
	h := NewHTTPHandler(svc, slog.Default(), true)
	h.SetClientIPResolver(func(*http.Request) string { return "8.8.4.4" })
	h.Register(mux)
	h.RegisterCalls(mux, c)
	post := func(path, body, token string, want int) *httptest.ResponseRecorder {
		t.Helper()
		w := httptest.NewRecorder()
		r := httptest.NewRequest("POST", path, strings.NewReader(body))
		r.Header.Set("Content-Type", "application/json")
		if token != "" {
			r.Header.Set("Authorization", "Bearer "+token)
		}
		mux.ServeHTTP(w, r)
		if w.Code != want {
			t.Fatalf("%s: got %d want %d: %s", path, w.Code, want, w.Body.String())
		}
		return w
	}
	phone := "7999" + fmt.Sprintf("%07d", time.Now().UnixNano()%10000000)
	post("/api/v1/me/identities/phone/start", fmt.Sprintf(`{"phone":%q}`, phone), "", 401)
	w := post("/api/v1/me/identities/phone/start", fmt.Sprintf(`{"phone":%q}`, phone), original.AccessToken, 200)
	var call struct{ Challenge string }
	if err = json.Unmarshal(w.Body.Bytes(), &call); err != nil {
		t.Fatal(err)
	}
	complete := fmt.Sprintf(`{"challenge":%q}`, call.Challenge)
	post("/api/v1/auth/phone/complete", complete, "", 401) // link proof is never a sign-in proof
	post("/api/v1/me/identities/phone/complete", complete, other.AccessToken, 400)
	pending = true
	post("/api/v1/me/identities/phone/complete", complete, original.AccessToken, 202)
	_, err = p.Exec(ctx, "UPDATE code_call_requests SET proof=jsonb_set(convert_from(proof,'UTF8')::jsonb,'{next_poll}','0')::text::bytea WHERE id=$1", fingerprint(call.Challenge))
	if err != nil {
		t.Fatal(err)
	}
	pending = false
	post("/api/v1/me/identities/phone/complete", complete, original.AccessToken, 200)
	post("/api/v1/me/identities/phone/complete", complete, original.AccessToken, 400)
	// Linked phone signs into the email account, preserving its user ID.
	_, err = p.Exec(ctx, "UPDATE code_call_requests SET created_at=now()-interval '61 seconds' WHERE phone=$1", phone)
	if err != nil {
		t.Fatal(err)
	}
	id, err := c.start(ctx, phone, "8.8.4.4")
	if err != nil {
		t.Fatal(err)
	}
	uid, err := c.verify(ctx, id, "")
	if err != nil || uid != original.UserID {
		t.Fatal("phone recovery changed account", uid, err)
	}
	// A phone-authenticated user can add email and recover using that email/password.
	token, err := svc.sessionForMethod(ctx, uid, "test", "8.8.4.4", "phone")
	if err != nil {
		t.Fatal(err)
	}
	backup := uuid.NewString() + "@example.org"
	post("/api/v1/me/identities/email/start", fmt.Sprintf(`{"email":%q}`, backup), token.AccessToken, 200)
	code := sender.token
	body := fmt.Sprintf(`{"email":%q,"code":%q}`, backup, code)
	post("/api/v1/me/identities/email/complete", body, other.AccessToken, 400)
	if _, err = svc.CompleteEmailCodeLogin(ctx, backup, code, "test", "192.0.2.173"); err == nil {
		t.Fatal("link code accepted as login")
	}
	post("/api/v1/me/identities/email/complete", body, token.AccessToken, 200)
	post("/api/v1/me/identities/email/complete", body, token.AccessToken, 400)
	if err = svc.startEmail(ctx, backup, "192.0.2.174", "code"); err != nil {
		t.Fatal(err)
	}
	restored, err := svc.CompleteEmailCodeLogin(ctx, backup, sender.token, "test", "192.0.2.174")
	if err != nil || restored.UserID != uid {
		t.Fatal("email recovery changed account", err)
	}
	post("/api/v1/auth/email/start", fmt.Sprintf(`{"email":%q,"method":"code"}`, backup), "", 202)
	post("/api/v1/auth/password/complete", fmt.Sprintf(`{"email":%q,"token":%q,"password":"Strong recovery password!"}`, backup, sender.token), "", 200)
	post("/api/v1/auth/password/login", fmt.Sprintf(`{"email":%q,"password":"Strong recovery password!"}`, backup), "", 200)
	post("/api/v1/me/identities/email/start", fmt.Sprintf(`{"email":%q}`, email), other.AccessToken, 200)
	post("/api/v1/me/identities/email/complete", fmt.Sprintf(`{"email":%q,"code":%q}`, email, sender.token), other.AccessToken, 409)
	_, err = p.Exec(ctx, "UPDATE sessions SET created_at=now()-interval '16 minutes' WHERE id=$1::uuid", other.SessionID)
	if err != nil {
		t.Fatal(err)
	}
	post("/api/v1/me/identities/email/start", fmt.Sprintf(`{"email":%q}`, backup), other.AccessToken, 403)
}
