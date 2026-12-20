package admin

import (
	"testing"

	"github.com/venomimonstro/chat-hive/backend/internal/identity"
)

func TestRequiresPasskeyStepUp(t *testing.T) {
	tests := []struct {
		name     string
		roles    []string
		method   string
		requires bool
	}{
		{name: "owner email", roles: []string{"owner"}, method: "email", requires: true},
		{name: "security yandex", roles: []string{"security"}, method: "yandex", requires: true},
		{name: "owner passkey", roles: []string{"owner"}, method: "passkey", requires: false},
		{name: "moderator email", roles: []string{"moderator"}, method: "email", requires: true},
		{name: "system admin email", roles: []string{"system_admin"}, method: "email", requires: true},
		{name: "mixed owner role", roles: []string{"moderator", "owner"}, method: "legacy", requires: true},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got := requiresPasskeyStepUp(
				Principal{UserID: "00000000-0000-0000-0000-000000000001", Roles: tc.roles},
				identity.AuthenticatedSession{AuthMethod: tc.method},
			)
			if got != tc.requires {
				t.Fatalf("requiresPasskeyStepUp()=%v want %v", got, tc.requires)
			}
		})
	}
}

func TestDesignatedOwnerPasswordAccess(t *testing.T) {
	for _, tc := range []struct {
		name     string
		verified bool
		roles    []string
		method   string
		want     bool
	}{
		{"designated owner password", true, []string{"owner"}, "password", false},
		{"other owner password", false, []string{"owner"}, "password", true},
		{"unverified owner", false, []string{"owner"}, "password", true},
		{"designated moderator", true, []string{"moderator"}, "password", true},
		{"designated owner email code", true, []string{"owner"}, "email", true},
		{"designated owner phone", true, []string{"owner"}, "phone", true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got := requiresPasskeyStepUp(Principal{PasswordOwner: tc.verified, Roles: tc.roles}, identity.AuthenticatedSession{AuthMethod: tc.method})
			if got != tc.want {
				t.Fatalf("requires step-up %v want %v", got, tc.want)
			}
		})
	}
}
