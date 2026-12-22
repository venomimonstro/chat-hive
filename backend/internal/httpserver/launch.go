package httpserver

import (
	"encoding/json"
	"net/http"
	"strings"
)

// Core launch is intentionally fail-closed. Future routes stay registered for
// development but are unreachable in the limited public launch, even when
// called by an old client or hand-written HTTP request.
func coreAPIAllowed(method, path string) bool {
	if method == http.MethodOptions {
		return true
	}
	if path == "/health/live" || path == "/health/ready" || path == "/api/v1" {
		return method == http.MethodGet
	}
	if !strings.HasPrefix(path, "/api/v1/") {
		return false
	}
	if path == "/api/v1/legal" {
		return method == "GET"
	}
	if path == "/api/v1/legal/prepare" {
		return method == "POST"
	}
	if path == "/api/v1/admin/legal" || path == "/api/v1/admin/legal/profile" {
		return method == "GET" || path == "/api/v1/admin/legal/profile" && method == "PUT"
	}
	parts := strings.Split(path, "/")
	if len(parts) == 6 && strings.HasPrefix(path, "/api/v1/admin/legal/") {
		return method == "PUT"
	}
	if len(parts) == 7 && strings.HasPrefix(path, "/api/v1/admin/legal/") && parts[6] == "history" {
		return method == "GET"
	}
	fragments := strings.Split(strings.TrimPrefix(path, "/api/v1/"), "/")
	match := func(verbs ...string) bool {
		for _, verb := range verbs {
			if method == verb {
				return true
			}
		}
		return false
	}
	if len(fragments) >= 3 && fragments[0] == "chats" && fragments[2] == "files" {
		return len(fragments) == 3 && match("POST") || len(fragments) == 4 && match("GET")
	}
	if path == "/api/v1/me/phone-privacy" || path == "/api/v1/me/reminders" {
		return match("GET", "PUT")
	}
	if len(fragments) == 3 && fragments[0] == "contacts" && fragments[1] == "profile" {
		return match("GET")
	}
	if path == "/api/v1/contacts/search" || path == "/api/v1/contacts/resolve" || (len(fragments) == 3 && fragments[0] == "chats" && fragments[2] == "search") {
		return match("POST")
	}
	if path == "/api/v1/me/identities" {
		return match("GET")
	}
	if path == "/api/v1/me/identities/email/start" || path == "/api/v1/me/identities/email/complete" || path == "/api/v1/me/identities/phone/start" || path == "/api/v1/me/identities/phone/complete" {
		return match("POST")
	}
	if path == "/api/v1/notifications/key" {
		return match("GET")
	}
	if path == "/api/v1/notifications/push-subscription" {
		return match("PUT", "DELETE")
	}
	if path == "/api/v1/admin/control" {
		return match("POST")
	}
	if path == "/api/v1/me/receipts" || path == "/api/v1/me/marks" || path == "/api/v1/me/library" {
		return match("POST")
	}
	if path == "/api/v1/me/group-policy" {
		return match("GET")
	}
	if path == "/api/v1/admin/group-policy" {
		return match("GET", "PUT")
	}
	if fragments[0] == "groups" {
		switch len(fragments) {
		case 1:
			return match("POST")
		case 2:
			return fragments[1] == "join" && match("POST") || match("GET")
		case 3:
			return fragments[2] == "members" && match("GET", "POST") || fragments[2] == "leave" && match("POST") || fragments[2] == "invites" && match("POST", "DELETE") || fragments[2] == "owner" && match("POST")
		case 4:
			return fragments[2] == "members" && match("DELETE") || fragments[1] == "invites" && fragments[3] == "preview" && match("GET")
		case 5:
			return fragments[2] == "members" && fragments[4] == "role" && match("PUT")
		}
		return false
	}
	switch fragments[0] {
	case "admin":
		if path == "/api/v1/admin/integrations/smsru" || path == "/api/v1/admin/integrations/email" {
			return match(http.MethodGet, http.MethodPut)
		}
		// Keep administrative routes explicitly enumerated. These handlers
		// separately require privileged passkey sessions and role checks.
		// Adding a new admin handler must not silently widen core access.
		switch {
		case len(fragments) == 2 && fragments[1] == "me":
			return match(http.MethodGet)
		case len(fragments) == 3 && fragments[1] == "moderation" && fragments[2] == "cases":
			return match(http.MethodGet)
		case len(fragments) == 5 && fragments[1] == "moderation" && fragments[2] == "cases" && fragments[4] == "decision":
			return match(http.MethodPost)
		case len(fragments) == 3 && fragments[1] == "security" &&
			(fragments[2] == "events" || fragments[2] == "alerts" || fragments[2] == "summary"):
			return match(http.MethodGet)
		case len(fragments) == 5 && fragments[1] == "security" && fragments[2] == "alerts" && fragments[4] == "ack":
			return match(http.MethodPost)
		case len(fragments) == 3 && fragments[1] == "ops" &&
			(fragments[2] == "flags" || fragments[2] == "runtime"):
			return match(http.MethodGet)
		case len(fragments) == 4 && fragments[1] == "ops" && fragments[2] == "flags":
			return match(http.MethodPut)
		case len(fragments) == 3 && fragments[1] == "product" && fragments[2] == "metrics":
			return match(http.MethodGet)
		case len(fragments) == 3 && fragments[1] == "beta" && fragments[2] == "readiness":
			return match(http.MethodGet)
		}
		return false
	case "growth":
		return len(fragments) == 2 && fragments[1] == "events" && match(http.MethodPost)
	case "auth":
		if path == "/api/v1/auth/phone" {
			return match(http.MethodGet)
		}
		if path == "/api/v1/auth/phone/start" || path == "/api/v1/auth/phone/complete" {
			return match(http.MethodPost)
		}
		// Explicit endpoints only; newly added authentication methods must
		// not become available in the limited launch accidentally.
		switch {
		case len(fragments) == 3 && fragments[1] == "email" &&
			(fragments[2] == "start" || fragments[2] == "complete"):
			return match(http.MethodPost)
		case len(fragments) == 3 && fragments[1] == "password" &&
			(fragments[2] == "login" || fragments[2] == "complete"):
			return match(http.MethodPost)
		case len(fragments) == 3 && fragments[1] == "yandex" &&
			(fragments[2] == "start" || fragments[2] == "callback"):
			return match(http.MethodGet)
		case len(fragments) == 2 && fragments[1] == "passkeys":
			return match(http.MethodGet)
		case len(fragments) == 3 && fragments[1] == "passkeys":
			return match(http.MethodDelete)
		case len(fragments) == 4 && fragments[1] == "passkeys" &&
			(fragments[2] == "register" || fragments[2] == "login") && fragments[3] == "begin":
			return match(http.MethodPost)
		case len(fragments) == 5 && fragments[1] == "passkeys" &&
			(fragments[2] == "register" || fragments[2] == "login") && fragments[3] == "finish":
			return match(http.MethodPost)
		case len(fragments) == 2 && (fragments[1] == "refresh" || fragments[1] == "session" || fragments[1] == "sessions"):
			if fragments[1] == "refresh" {
				return match(http.MethodPost)
			}
			return match(http.MethodGet)
		case len(fragments) == 3 && fragments[1] == "sessions":
			return match(http.MethodDelete)
		}
		return false
	case "onboarding":
		return len(fragments) == 2 && fragments[1] == "interests" && match(http.MethodGet)
	case "me":
		if len(fragments) == 2 {
			switch fragments[1] {
			case "profile":
				return match(http.MethodGet)
			case "onboarding":
				return match(http.MethodPut)
			case "data-export":
				return match(http.MethodGet)
			case "account":
				return match(http.MethodDelete)
			case "preferences":
				return match(http.MethodGet, http.MethodPut)
			}
		}
	case "chats":
		if len(fragments) == 1 {
			return match(http.MethodGet)
		}
		if len(fragments) == 2 && fragments[1] == "direct" {
			return match(http.MethodPost)
		}
		if len(fragments) == 3 {
			switch fragments[2] {
			case "messages":
				return match(http.MethodGet, http.MethodPost)
			case "read":
				return match(http.MethodPost)
			}
		}
	case "messages":
		if len(fragments) == 2 {
			return match(http.MethodPut, http.MethodDelete)
		}
	case "message-requests":
		if len(fragments) == 1 {
			return match(http.MethodGet)
		}
		if len(fragments) == 3 && (fragments[2] == "accept" || fragments[2] == "reject") {
			return match(http.MethodPost)
		}
	case "realtime":
		if len(fragments) == 1 {
			return match(http.MethodGet)
		}
		if len(fragments) == 2 && fragments[1] == "ticket" {
			return match(http.MethodPost)
		}
	case "profiles":
		// Social follower counts, interests and biographies are not required
		// for core private messaging. Avoid public profile enumeration in v1.
		// Retain explicit contact blocking as an authenticated safety control.
		if len(fragments) == 3 && (fragments[2] == "block" || fragments[2] == "unblock") {
			return match(http.MethodPost, http.MethodDelete)
		}
	}
	return false
}

func coreLaunchMiddleware(enabled bool, next http.Handler) http.Handler {
	if !enabled {
		return next
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if coreAPIAllowed(r.Method, r.URL.Path) {
			next.ServeHTTP(w, r)
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.WriteHeader(http.StatusNotFound)
		_ = json.NewEncoder(w).Encode(map[string]any{"error": map[string]string{
			"code": "feature_not_launched", "message": "Feature not available in this release",
		}})
	})
}
