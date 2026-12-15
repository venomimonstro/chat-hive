package httpserver

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

type boundaryLog chan string

func (b boundaryLog) RecordBoundary(_ context.Context, ip, scope, method string, status, retry int) error {
	b <- fmt.Sprintf("%s %s %d", scope, method, status)
	return nil
}
func TestBoundaryBudgets(t *testing.T) {
	events := make(boundaryLog, 10)
	h := rateLimitMiddleware(NewRateLimiter(), events, nil, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/v1/admin/me" {
			w.WriteHeader(403)
			return
		}
		w.WriteHeader(204)
	}))
	send := func(i int, path string, want int) {
		r := httptest.NewRequest("POST", "/api/v1/"+path, nil)
		r.RemoteAddr = fmt.Sprintf("[2001:db8::%x]:8888", i)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != want {
			t.Fatalf("%s got %d want %d", path, w.Code, want)
		}
	}
	for i := 1; i <= 8; i++ {
		send(i, []string{"auth/email/start", "auth/phone/start"}[i%2], 204)
	}
	send(9, "auth/email/start", 429)
	send(10, "auth/phone/start", 429)
	send(11, "auth/refresh", 204)
	send(12, "admin/me", 403)
	seen := map[string]bool{}
	for range 2 {
		select {
		case e := <-events:
			seen[e] = true
		case <-time.After(time.Second):
			t.Fatal("missing event")
		}
	}
	if !seen["auth-start POST 429"] || !seen["admin POST 403"] {
		t.Fatal(seen)
	}
}
