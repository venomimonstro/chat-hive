package admin

import (
	"crypto/sha256"
	"encoding/json"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/venomimonstro/chat-hive/backend/internal/identity"
	"github.com/venomimonstro/chat-hive/backend/internal/legal"
	"os"

	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestLegalAdminRequiresAuthentication(t *testing.T) {
	h := NewHTTPHandler(nil, nil, slog.Default())
	m := http.NewServeMux()
	h.RegisterLegal(m, nil)
	for _, x := range []struct{ method, path string }{{"GET", "/api/v1/admin/legal"}, {"GET", "/api/v1/admin/legal/profile"}, {"PUT", "/api/v1/admin/legal/profile"}, {"PUT", "/api/v1/admin/legal/terms"}, {"GET", "/api/v1/admin/legal/terms/history"}} {
		w := httptest.NewRecorder()
		m.ServeHTTP(w, httptest.NewRequest(x.method, x.path, strings.NewReader(`{}`)))
		if w.Code != 401 {
			t.Fatalf("%s: %d", x.path, w.Code)
		}
	}
}

func TestLegalEditorPublication(t *testing.T) {
	dsn := os.Getenv("CHAT_CONTROL_DISPOSABLE_DB")
	if dsn == "" {
		t.Skip("disposable database required")
	}
	p, e := pgxpool.New(t.Context(), dsn)
	if e != nil {
		t.Fatal(e)
	}
	defer p.Close()
	var user string
	e = p.QueryRow(t.Context(), `INSERT INTO users DEFAULT VALUES RETURNING id`).Scan(&user)
	if e != nil {
		t.Fatal(e)
	}
	defer p.Exec(t.Context(), `DELETE FROM users WHERE id=$1`, user)
	token := "legal-test-" + user
	hash := sha256.Sum256([]byte(token))
	_, e = p.Exec(t.Context(), `INSERT INTO sessions(user_id,refresh_token_hash,access_token_hash,access_expires_at,expires_at,auth_method) VALUES($1,$2,$2,now()+interval '1 hour',now()+interval '1 day','passkey')`, user, hash[:])
	if e != nil {
		t.Fatal(e)
	}
	h := NewHTTPHandler(NewService(NewPostgresStore(p)), identity.NewService(identity.NewPostgresStore(p), nil), slog.Default())
	m := http.NewServeMux()
	h.RegisterLegal(m, p)
	call := func(method, path string, data any, want int) *httptest.ResponseRecorder {
		t.Helper()
		body, _ := json.Marshal(data)
		r := httptest.NewRequest(method, path, strings.NewReader(string(body)))
		r.Header.Set("Authorization", "Bearer "+token)
		w := httptest.NewRecorder()
		m.ServeHTTP(w, r)
		if w.Code != want {
			t.Fatalf("%s %d: %s", path, w.Code, w.Body.String())
		}
		return w
	}
	call("GET", "/api/v1/admin/legal", nil, 404)
	_, e = p.Exec(t.Context(), `INSERT INTO admin_users(user_id) VALUES($1)`, user)
	if e != nil {
		t.Fatal(e)
	}
	defer p.Exec(t.Context(), `DELETE FROM admin_users WHERE user_id=$1`, user)
	_, e = p.Exec(t.Context(), `INSERT INTO admin_user_roles(user_id,role) VALUES($1,'owner')`, user)
	if e != nil {
		t.Fatal(e)
	}
	w := call("GET", "/api/v1/admin/legal", nil, 200)
	var b legal.Bundle
	if json.Unmarshal(w.Body.Bytes(), &b) != nil || len(b.Items) != 4 {
		t.Fatal("documents missing")
	}
	d := b.Items[0]
	var profile []byte
	p.QueryRow(t.Context(), `SELECT profile FROM legal_operator`).Scan(&profile)
	defer p.Exec(t.Context(), `UPDATE legal_operator SET profile=$1`, profile)
	defer p.Exec(t.Context(), `DELETE FROM legal_documents WHERE author_id=$1`, user)
	call("PUT", "/api/v1/admin/legal/"+d.Slug, map[string]any{"title": d.Title, "body": d.Body, "revision": d.Revision, "publish": true}, 400)
	call("PUT", "/api/v1/admin/legal/profile", legal.Profile{Name: "Тестовый оператор НПД", INN: "123456789012", Address: "Адрес для обращений", Email: "legal@example.org", Infrastructure: "Тестовое размещение и исполнители", Retention: "Тестовые сроки"}, 200)
	w = call("PUT", "/api/v1/admin/legal/"+d.Slug, map[string]any{"title": d.Title, "body": d.Body, "revision": d.Revision, "publish": true}, 200)
	var published legal.Document
	json.Unmarshal(w.Body.Bytes(), &published)
	if strings.Contains(published.Body, "{{") || !published.Published {
		t.Fatal("unresolved publication")
	}
	call("PUT", "/api/v1/admin/legal/"+d.Slug, map[string]any{"title": d.Title, "body": d.Body, "revision": d.Revision, "publish": true}, 409)
	call("PUT", "/api/v1/admin/legal/"+d.Slug, map[string]any{"title": d.Title, "body": d.Body, "revision": published.Revision, "publish": false}, 200)
	current, e := legal.Current(t.Context(), p, false)
	if e != nil {
		t.Fatal(e)
	}
	for _, item := range current.Items {
		if item.Slug == d.Slug && item.Revision != published.Revision {
			t.Fatal("draft hid published version")
		}
	}
	call("GET", "/api/v1/admin/legal/"+d.Slug+"/history", nil, 200)
}
