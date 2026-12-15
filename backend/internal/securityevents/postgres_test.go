package securityevents

import (
	"github.com/jackc/pgx/v5/pgxpool"
	"os"
	"testing"
)

func TestBoundaryJournal(t *testing.T) {
	dsn := os.Getenv("CHAT_CONTROL_DISPOSABLE_DB")
	if dsn == "" {
		t.Skip("disposable database only")
	}
	ctx := t.Context()
	db, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if err := NewPostgresStore(db).RecordBoundary(ctx, "192.0.2.111", "admin", "GET", 403, 0); err != nil {
		t.Fatal(err)
	}
	var ok bool
	if err := db.QueryRow(ctx, `SELECT EXISTS(SELECT FROM security_events WHERE source_ip='192.0.2.111' AND severity='high' AND event_type='access_denied' AND metadata->>'status'='403' AND NOT metadata ? 'path')`).Scan(&ok); err != nil || !ok {
		t.Fatalf("journal: %v %v", ok, err)
	}
}
