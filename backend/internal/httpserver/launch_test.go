package httpserver

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestCoreLaunchRouteAllowlist(t *testing.T) {
	allow := []struct{ method, path string }{
		{"GET", "/api/v1/legal"}, {"POST", "/api/v1/legal/prepare"}, {"GET", "/api/v1/admin/legal"}, {"GET", "/api/v1/admin/legal/profile"}, {"PUT", "/api/v1/admin/legal/profile"}, {"PUT", "/api/v1/admin/legal/terms"}, {"GET", "/api/v1/admin/legal/terms/history"},
		{"POST", "/api/v1/groups"}, {"GET", "/api/v1/groups/id/members"}, {"POST", "/api/v1/groups/join"}, {"PUT", "/api/v1/admin/group-policy"}, {"POST", "/api/v1/me/marks"},
		{"GET", "/api/v1/me/identities"}, {"POST", "/api/v1/me/identities/email/start"}, {"POST", "/api/v1/me/identities/email/complete"}, {"POST", "/api/v1/me/identities/phone/start"}, {"POST", "/api/v1/me/identities/phone/complete"},
		{"GET", "/health/ready"}, {"GET", "/api/v1/auth/session"},
		{"POST", "/api/v1/auth/email/start"}, {"POST", "/api/v1/auth/email/complete"}, {"POST", "/api/v1/auth/refresh"},
		{"POST", "/api/v1/contacts/search"}, {"GET", "/api/v1/contacts/profile/alice"}, {"POST", "/api/v1/groups/id/members"},
		{"POST", "/api/v1/auth/password/login"}, {"POST", "/api/v1/auth/password/complete"},
		{"GET", "/api/v1/admin/me"}, {"POST", "/api/v1/admin/control"}, {"PUT", "/api/v1/notifications/push-subscription"}, {"GET", "/api/v1/notifications/key"},
		{"GET", "/api/v1/admin/integrations/smsru"}, {"PUT", "/api/v1/admin/integrations/smsru"},
		{"GET", "/api/v1/auth/phone"}, {"POST", "/api/v1/auth/phone/start"}, {"POST", "/api/v1/auth/phone/complete"},
		{"GET", "/api/v1/admin/security/alerts"},
		{"POST", "/api/v1/admin/security/alerts/17/ack"},
		{"GET", "/api/v1/admin/product/metrics"},
		{"GET", "/api/v1/admin/beta/readiness"},
		{"POST", "/api/v1/growth/events"},
		{"POST", "/api/v1/auth/passkeys/login/begin"},
		{"POST", "/api/v1/auth/passkeys/register/finish/c"},
		{"GET", "/api/v1/auth/yandex/callback"},
		{"DELETE", "/api/v1/auth/sessions/id"},
		{"GET", "/api/v1/me/profile"}, {"PUT", "/api/v1/me/onboarding"},
		{"PUT", "/api/v1/me/preferences"},
		{"GET", "/api/v1/chats"}, {"POST", "/api/v1/chats/direct"},
		{"GET", "/api/v1/chats/id/messages"}, {"POST", "/api/v1/chats/id/messages"},
		{"POST", "/api/v1/chats/id/read"}, {"GET", "/api/v1/message-requests"},
		{"POST", "/api/v1/message-requests/id/accept"}, {"GET", "/api/v1/realtime"},
		{"POST", "/api/v1/realtime/ticket"}, {"POST", "/api/v1/profiles/alice/block"},
		{"DELETE", "/api/v1/me/account"},
	}
	for _, tc := range allow {
		if !coreAPIAllowed(tc.method, tc.path) {
			t.Errorf("blocked core route %s %s", tc.method, tc.path)
		}
	}
	blocked := []struct{ method, path string }{
		{"DELETE", "/api/v1/legal"}, {"PUT", "/api/v1/legal/prepare"}, {"POST", "/api/v1/admin/legal"}, {"DELETE", "/api/v1/admin/legal/terms"},
		{"GET", "/api/v1/feed"}, {"GET", "/api/v1/channels"},
		{"DELETE", "/api/v1/admin/me"}, {"GET", "/api/v1/admin/control"}, {"GET", "/api/v1/notifications/push-subscription"}, {"GET", "/api/v1/admin/forgotten"},
		{"POST", "/api/v1/admin/security/alerts/17/approve"},
		{"GET", "/api/v1/admin/moderation/hidden-data"},
		{"POST", "/api/v1/auth/unexpected/future"},
		{"GET", "/api/v1/auth/password/login"}, {"GET", "/api/v1/auth/password/complete"},
		{"POST", "/api/v1/auth/password/reset"}, {"POST", "/api/v1/auth/password/complete/extra"},
		{"GET", "/api/v1/auth/refresh"},
		{"POST", "/api/v1/auth/email/start/extra"},
		{"GET", "/api/v1/auth/session/secrets"},
		{"POST", "/api/v1/channels"}, {"POST", "/api/v1/groups/unknown/invalid"},
		{"GET", "/api/v1/media/images/id"}, {"POST", "/api/v1/media/images"},
		{"GET", "/api/v1/notifications"},
		{"GET", "/api/v1/discovery/people"}, {"POST", "/api/v1/posts"},
		{"POST", "/api/v1/messages/id/reactions/👍"},
		{"GET", "/api/v1/messages/id/reactions"},
		{"POST", "/api/v1/messages/reactions/batch"},
		{"GET", "/api/v1/profiles/alice"},
		{"POST", "/api/v1/profiles/alice/follow"},
		{"GET", "/api/v1/me/data-export/anything"},
		{"POST", "/api/v1/me/onboarding"},
	}
	for _, tc := range blocked {
		if coreAPIAllowed(tc.method, tc.path) {
			t.Errorf("exposed future route %s %s", tc.method, tc.path)
		}
	}
}
func TestCoreLaunchBlocksWithoutCallingHandlers(t *testing.T) {
	calls := 0
	handler := coreLaunchMiddleware(true, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { calls++; w.WriteHeader(http.StatusNoContent) }))
	forbidden := httptest.NewRecorder()
	handler.ServeHTTP(forbidden, httptest.NewRequest("POST", "/api/v1/media/images", nil))
	if forbidden.Code != http.StatusNotFound || calls != 0 {
		t.Fatalf("blocked endpoint passed through: %d %d", forbidden.Code, calls)
	}
	ok := httptest.NewRecorder()
	handler.ServeHTTP(ok, httptest.NewRequest("GET", "/api/v1/chats", nil))
	if ok.Code != http.StatusNoContent || calls != 1 {
		t.Fatal("allowed messenger route failed")
	}
}

func TestCoreLaunchPasswordRoutesReachHandlers(t *testing.T) {
	mux := http.NewServeMux()
	for _, path := range []string{"/api/v1/auth/password/login", "/api/v1/auth/password/complete"} {
		mux.HandleFunc("POST "+path, func(w http.ResponseWriter, _ *http.Request) {
			w.WriteHeader(http.StatusBadRequest)
		})
	}
	handler := coreLaunchMiddleware(true, mux)
	for _, path := range []string{"/api/v1/auth/password/login", "/api/v1/auth/password/complete"} {
		res := httptest.NewRecorder()
		handler.ServeHTTP(res, httptest.NewRequest(http.MethodPost, path, nil))
		if res.Code != http.StatusBadRequest {
			t.Errorf("%s: expected handler response, got %d: %s", path, res.Code, res.Body.String())
		}
	}
}
