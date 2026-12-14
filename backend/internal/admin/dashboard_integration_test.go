package admin

import (
	"context"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

// Use a dedicated migrated test database, including a fresh installation
// with no events. Dashboard collections must always serialize as arrays.
func TestDashboardPostgres(t *testing.T) {
	url := os.Getenv("CHAT_TEST_DATABASE_URL")
	if url == "" {
		t.Skip("requires a migrated test database")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	pool, err := pgxpool.New(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	s := NewPostgresStore(pool)
	ready, err := s.BetaReadiness(ctx)
	if err != nil || ready.DisabledFeatures == nil {
		t.Errorf("readiness: expected a feature array, err=%v", err)
	}
	summary, err := s.SecuritySummary(ctx)
	if err != nil || summary.TopTypes1h == nil || summary.TopIPs1h == nil {
		t.Errorf("summary: expected counter arrays, err=%v", err)
	}
	for _, days := range []int{7, 30, 90} {
		if _, err := s.ProductMetrics(ctx, days); err != nil {
			t.Errorf("product %d: %v", days, err)
		}
	}
	if _, err := s.ListCases(ctx, []string{"open"}, 10); err != nil {
		t.Error(err)
	}
	if _, err := s.ListSecurityEvents(ctx, "", 10); err != nil {
		t.Error(err)
	}
	if _, err := s.ListSecurityAlerts(ctx, "open", 10); err != nil {
		t.Error(err)
	}
	if _, err := s.ListPlatformFlags(ctx); err != nil {
		t.Error(err)
	}
}
