package identity

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

type fakeCallTransport func(*http.Request) (*http.Response, error)

func (f fakeCallTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }
func TestCodeCallNumbers(t *testing.T) {
	for s, want := range map[string]string{"+7 (999) 111-22-33": "79991112233", "89991112233": "79991112233", "79991112233": "79991112233", "4951234567": "", "79991112233x": "", "++79991112233": ""} {
		if NormalizeMobile(s) != want {
			t.Error(s)
		}
	}
}
func TestCodeCallRejectsInvalidProviderResponse(t *testing.T) {
	c := NewCodeCall(nil, "")
	for _, body := range []string{`{"status":"ERROR","code":"0123"}`, `{"status":"OK","code":"123"}`, `{"status":"OK","code":"12ab"}`, "bad"} {
		c.client.Transport = fakeCallTransport(func(r *http.Request) (*http.Response, error) {
			return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body))}, nil
		})
		if _, err := c.dial(context.Background(), "", "", ""); err == nil {
			t.Fatal("invalid provider reply accepted")
		}
	}
}

// Test only on a disposable migrated database. All writes use isolated tables.
func TestCodeCallPostgres(t *testing.T) {
	url := os.Getenv("CHAT_TEST_DATABASE_URL")
	if url == "" {
		t.Skip("requires migrated test database")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	base, err := pgxpool.New(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	defer base.Close()
	schema := fmt.Sprintf("test_call_%d", time.Now().UnixNano())
	if _, err = base.Exec(ctx, "CREATE SCHEMA "+schema); err != nil {
		t.Fatal(err)
	}
	defer base.Exec(context.Background(), "DROP SCHEMA "+schema+" CASCADE")
	cfg, err := pgxpool.ParseConfig(url)
	if err != nil {
		t.Fatal(err)
	}
	cfg.ConnConfig.RuntimeParams["search_path"] = schema
	db, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	for _, table := range []string{"users", "user_identities", "code_call_settings", "code_call_requests", "sessions", "security_events"} {
		if _, err = db.Exec(ctx, "CREATE TABLE "+table+" (LIKE public."+table+" INCLUDING ALL)"); err != nil {
			t.Fatal(err)
		}
	}
	if _, err = db.Exec(ctx, "INSERT INTO code_call_settings DEFAULT VALUES"); err != nil {
		t.Fatal(err)
	}
	c := NewCodeCall(db, strings.Repeat("12", 32))
	pending := false
	c.client.Transport = fakeCallTransport(func(r *http.Request) (*http.Response, error) {
		if r.Method != "POST" || r.URL.Host != "sms.ru" {
			t.Fatal("unexpected provider request")
		}
		_ = r.ParseForm()
		if r.PostForm.Get("api_id") != "fake-key-for-test" {
			t.Fatal("missing key")
		}
		body := `{"status":"OK","status_code":100,"check_status":"401"}`
		if r.URL.Path == "/callcheck/add" {
			if r.PostForm.Get("ip") != "8.8.8.8" || !mobile.MatchString(r.PostForm.Get("phone")) {
				t.Fatal("missing client identity")
			}
			body = `{"status":"OK","status_code":100,"check_id":"test-id","call_phone":"+78005008275","call_phone2":"+74955008275"}`
		} else if r.URL.Path != "/callcheck/status" {
			t.Fatal("unexpected path")
		}
		if pending && r.URL.Path == "/callcheck/status" {
			body = `{"status":"OK","status_code":100,"check_status":"400"}`
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body))}, nil
	})

	const phone = "79991112233"
	const ip = "8.8.8.8"
	if _, err = c.start(ctx, phone, ip); err == nil {
		t.Fatal("disabled by default")
	}
	if err = c.Update(ctx, CallUpdate{Enabled: true, Limit: 4, APIID: "fake-key-for-test"}); err != nil {
		t.Fatal(err)
	}
	settings, err := c.Settings(ctx)
	if err != nil || !settings.Configured {
		t.Fatal(settings, err)
	}
	mux := http.NewServeMux()
	h := NewHTTPHandler(NewService(NewPostgresStore(db), nil), nil, true)
	h.SetClientIPResolver(func(*http.Request) string { return ip })
	h.RegisterCalls(mux, c)
	post := func(path, body string) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		req := httptest.NewRequest("POST", "/api/v1/auth/phone/"+path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		mux.ServeHTTP(w, req)
		return w
	}
	var uid string
	for i := 0; i < 2; i++ {
		w := post("start", `{"phone":"79991112233"}`)
		var start struct{ Challenge string }
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &start) != nil || len(start.Challenge) != 64 {
			t.Fatal(w.Code, w.Body.String())
		}
		if _, err = c.start(ctx, phone, ip); err != ErrRateLimited {
			t.Fatal("missing cooldown", err)
		}
		w = post("complete", fmt.Sprintf(`{"challenge":"%s","code":"0123"}`, start.Challenge))
		var login struct {
			UID    string `json:"user_id"`
			Method string `json:"auth_method"`
		}
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &login) != nil || login.UID == "" || login.Method != "phone" || len(w.Result().Cookies()) != 1 {
			t.Fatal("login", w.Code, login.Method)
		}
		if i > 0 && login.UID != uid {
			t.Fatal("duplicate account")
		}
		uid = login.UID
		if _, err = c.verify(ctx, start.Challenge, "0123"); err == nil {
			t.Fatal("replay")
		}
		if _, err = db.Exec(ctx, "UPDATE code_call_requests SET created_at=now()-interval '61 seconds'"); err != nil {
			t.Fatal(err)
		}
	}
	id, err := c.start(ctx, "79991112234", ip)
	if err != nil {
		t.Fatal(err)
	}
	pending = true
	if _, err = c.verify(ctx, id, ""); err != errCallPending {
		t.Fatal("pending call accepted", err)
	}
	if _, err = c.verify(ctx, id, ""); err != errCallPending {
		t.Fatal("missing poll cooldown", err)
	}
	pending = false

	id, err = c.start(ctx, "79991112235", ip)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = c.start(ctx, "79991112236", ip); err != ErrRateLimited {
		t.Fatal("budget", err)
	}
	if err = c.Update(ctx, CallUpdate{Limit: 4}); err != nil {
		t.Fatal(err)
	}
	if _, err = c.verify(ctx, id, "0123"); err == nil {
		t.Fatal("disabled challenge")
	}
}

func TestCallCheckProvider(t *testing.T) {
	c := NewCodeCall(nil, "")
	c.client.Transport = fakeCallTransport(func(r *http.Request) (*http.Response, error) {
		_ = r.ParseForm()
		if r.Method != "POST" || r.URL.RawQuery != "" || r.PostForm.Get("api_id") != "secret" || r.PostForm.Get("json") != "1" {
			t.Fatal("credentials must be in POST body")
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"status":"OK","status_code":100,"check_id":"request-id","call_phone":"+78005008275","call_phone2":"+74955008275"}`))}, nil
	})
	raw, err := c.dial(context.Background(), "79991112233", "8.8.8.8", "secret")
	var check callCheck
	if err != nil || json.Unmarshal([]byte(raw), &check) != nil || check.CheckID != "request-id" || check.Backup != "+74955008275" {
		t.Fatal("lost call details", err)
	}
	for _, tc := range []struct {
		body      string
		confirmed bool
		invalid   bool
	}{
		{`{"status":"OK","status_code":100,"check_status":"400"}`, false, false},
		{`{"status":"OK","status_code":100,"check_status":401}`, true, false},
		{`{"status":"OK","status_code":100,"check_status":"402"}`, false, true},
		{`{"status":"OK","status_code":100,"check_status":"unknown"}`, false, true},
		{`{"status":"ERROR","status_code":200,"check_status":"401"}`, false, true},
	} {
		c.client.Transport = fakeCallTransport(func(r *http.Request) (*http.Response, error) {
			return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(tc.body))}, nil
		})
		ok, err := c.callStatus(context.Background(), "request-id", "secret")
		if ok != tc.confirmed || (err != nil) != tc.invalid {
			t.Fatalf("unexpected status %s: %v %v", tc.body, ok, err)
		}
	}
}
