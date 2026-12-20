package legal

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
)

func TestLegalLoginAcceptance(t *testing.T) {
	dsn := os.Getenv("CHAT_CONTROL_DISPOSABLE_DB")
	if dsn == "" {
		t.Skip("disposable migrated database required")
	}
	p, e := pgxpool.New(t.Context(), dsn)
	if e != nil {
		t.Fatal(e)
	}
	defer p.Close()
	b, e := Current(t.Context(), p, false)
	if e != nil {
		t.Fatal(e)
	}
	if b.Active || len(b.Items) != 4 {
		t.Fatal("migration must leave four drafts and existing login available")
	}
	_, e = p.Exec(t.Context(), `UPDATE legal_documents SET published=true`)
	if e != nil {
		t.Fatal(e)
	}
	defer p.Exec(t.Context(), `UPDATE legal_documents SET published=false`)
	b, _ = Current(t.Context(), p, false)
	var user, session string
	e = p.QueryRow(t.Context(), `INSERT INTO users DEFAULT VALUES RETURNING id`).Scan(&user)
	if e != nil {
		t.Fatal(e)
	}
	defer p.Exec(t.Context(), `DELETE FROM users WHERE id=$1`, user)
	e = p.QueryRow(t.Context(), `INSERT INTO sessions(user_id,refresh_token_hash,expires_at) VALUES($1,'abc',now()+interval '1 day') RETURNING id`, user).Scan(&session)
	if e != nil {
		t.Fatal(e)
	}
	called := 0
	handler := Middleware(p, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		called++
		http.SetCookie(w, &http.Cookie{Name: "chat_refresh", Value: "test-secret"})
		JSON(w, 200, map[string]string{"user_id": user, "session_id": session})
	}))
	post := func(cookie *http.Cookie, want int) {
		t.Helper()
		r := httptest.NewRequest("POST", "/api/v1/auth/password/login", strings.NewReader(`{}`))
		if cookie != nil {
			r.AddCookie(cookie)
		}
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, r)
		if w.Code != want {
			t.Fatalf("login %d: %s", w.Code, w.Body.String())
		}
	}
	post(nil, 428)
	if called != 0 {
		t.Fatal("unaccepted login reached authentication")
	}
	mux := http.NewServeMux()
	Register(mux, p, true)
	prep := func(v map[string]int64, consent bool, want int) *http.Cookie {
		t.Helper()
		body, _ := json.Marshal(map[string]any{"terms": true, "consent": consent, "versions": v})
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, httptest.NewRequest("POST", "/api/v1/legal/prepare", strings.NewReader(string(body))))
		if w.Code != want {
			t.Fatalf("prepare %d: %s", w.Code, w.Body.String())
		}
		if want == 200 {
			c := w.Result().Cookies()[0]
			if !c.HttpOnly || !c.Secure || c.Path != "/api/v1/auth" {
				t.Fatal("receipt cookie not protected")
			}
			return c
		}
		return nil
	}
	prep(versions(b), false, 400)
	stale := versions(b)
	stale["terms"]++
	prep(stale, true, 409)
	receipt := prep(versions(b), true, 200)
	post(receipt, 200)
	post(receipt, 200)
	var n int
	p.QueryRow(t.Context(), `SELECT count(*) FROM legal_acceptances WHERE user_id=$1`, user).Scan(&n)
	if n != 4 {
		t.Fatalf("accepted versions %d, want 4", n)
	}
	_, e = p.Exec(t.Context(), `INSERT INTO legal_documents(slug,title,body,published) SELECT slug,title,body,true FROM legal_documents WHERE slug='terms' ORDER BY revision DESC LIMIT 1`)
	if e != nil {
		t.Fatal(e)
	}
	defer p.Exec(t.Context(), `DELETE FROM legal_documents WHERE revision=(SELECT max(revision) FROM legal_documents WHERE slug='terms')`)
	post(receipt, 428)
	// Refresh and ordinary requests must not require another checkbox or DB lookup.
	w := httptest.NewRecorder()
	handler.ServeHTTP(w, httptest.NewRequest("POST", "/api/v1/auth/refresh", nil))
	if w.Code != 200 {
		t.Fatal("refresh disrupted")
	}
	_, _ = p.Exec(t.Context(), `INSERT INTO legal_documents(slug,title,body,published) SELECT slug,title,'Draft edit that must not replace published terms or silently alter an accepted edition.',false FROM legal_documents WHERE slug='privacy' ORDER BY revision DESC LIMIT 1`)
	defer p.Exec(t.Context(), `DELETE FROM legal_documents WHERE slug='privacy' AND body LIKE 'Draft edit%'`)
	current, _ := Current(t.Context(), p, false)
	for _, d := range current.Items {
		if d.Slug == "privacy" && strings.HasPrefix(d.Body, "Draft edit") {
			t.Fatal("draft replaced live document")
		}
	}
}
func TestLoginCoverage(t *testing.T) {
	for _, p := range []string{"email/start", "email/complete", "password/login", "password/complete", "phone/start", "phone/complete", "passkeys/login/begin", "passkeys/login/finish/id"} {
		if !loginPath("POST", "/api/v1/auth/"+p) {
			t.Fatal(p)
		}
	}
	if loginPath("POST", "/api/v1/auth/refresh") || loginPath("GET", "/api/v1/auth/session") {
		t.Fatal("persistent sessions must not be gated")
	}
}
