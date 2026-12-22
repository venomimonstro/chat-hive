package groups

import (
	"errors"
	"os"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestGroupAdmissionLimit(t *testing.T) {
	dsn := os.Getenv("CHAT_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("requires migrated disposable database")
	}
	ctx := t.Context()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	exec := func(q string, args ...any) {
		t.Helper()
		if _, e := pool.Exec(ctx, q, args...); e != nil {
			t.Fatal(e)
		}
	}
	ids := make([]string, 12)
	nicks := make([]string, len(ids))
	for i := range ids {
		ids[i] = uuid.NewString()
		nicks[i] = "g" + ids[i][:8]
		exec("INSERT INTO users(id) VALUES($1)", ids[i])
		exec("INSERT INTO profiles(user_id,username,display_name,onboarding_completed_at) VALUES($1,$2,$2,now())", ids[i], nicks[i])
	}
	defer func() {
		for _, id := range ids {
			exec("DELETE FROM users WHERE id=$1", id)
		}
	}()
	// accepted conversations allow direct admission; arbitrary strangers do not.
	for i := 1; i < 10; i++ {
		var direct string
		if e := pool.QueryRow(ctx, "INSERT INTO chats(kind) VALUES('direct') RETURNING id::text").Scan(&direct); e != nil {
			t.Fatal(e)
		}
		defer exec("DELETE FROM chats WHERE id=$1", direct)
		exec("INSERT INTO direct_chat_pairs(chat_id,user_low,user_high,request_state,requested_by,accepted_at) VALUES($1,LEAST($2::uuid,$3::uuid),GREATEST($2::uuid,$3::uuid),'accepted',$2,now())", direct, ids[0], ids[i])
	}
	store := NewPostgresStore(pool)
	service := NewService(store)
	if _, e := service.Create(ctx, ids[0], "Bad group", "", nicks[10]); !errors.Is(e, ErrMemberUnavailable) {
		t.Fatalf("unconsented add: %v", e)
	}
	group, e := service.Create(ctx, ids[0], "Group test", "", nicks[1:9]...)
	if e != nil {
		t.Fatal(e)
	}
	defer exec("DELETE FROM chats WHERE id=$1", group.ChatID)
	if group.MembersCount != 9 {
		t.Fatalf("count %d", group.MembersCount)
	}
	if e = store.AddMembers(ctx, ids[1], group.ChatID, []string{nicks[9]}); !errors.Is(e, ErrForbidden) {
		t.Fatalf("member addition %v", e)
	}
	token, e := service.CreateInvite(ctx, ids[0], group.ChatID, time.Hour, 0)
	if e != nil {
		t.Fatal(e)
	}
	var wg sync.WaitGroup
	results := make(chan error, 2)
	wg.Add(2)
	go func() { defer wg.Done(); results <- store.AddMembers(ctx, ids[0], group.ChatID, []string{nicks[9]}) }()
	go func() { defer wg.Done(); _, e := service.JoinByInvite(ctx, ids[10], token); results <- e }()
	wg.Wait()
	close(results)
	success := 0
	for e := range results {
		if e == nil {
			success++
		} else if !errors.Is(e, ErrGroupFull) {
			t.Fatal(e)
		}
	}
	if success != 1 {
		t.Fatalf("one capacity slot, %d successes", success)
	}
	current, e := store.Get(ctx, ids[0], group.ChatID)
	if e != nil || current.MembersCount != 10 {
		t.Fatalf("limit: %+v %v", current, e)
	}
	if _, e = service.JoinByInvite(ctx, ids[11], token); !errors.Is(e, ErrGroupFull) {
		t.Fatalf("overflow %v", e)
	}
	exec("UPDATE chats SET banned_at=now() WHERE id=$1", group.ChatID)
	if _, e = service.JoinByInvite(ctx, ids[11], token); !errors.Is(e, ErrInviteInvalid) {
		t.Fatalf("banned join %v", e)
	}
	if _, e = pool.Exec(ctx, "INSERT INTO messages(chat_id,sender_id,client_message_id,sequence,body) VALUES($1,$2,$3,1,'test')", group.ChatID, ids[0], uuid.NewString()); e == nil {
		t.Fatal("banned send allowed")
	}
	exec("UPDATE chats SET banned_at=NULL WHERE id=$1", group.ChatID)
	exec("INSERT INTO messages(chat_id,sender_id,client_message_id,sequence,body) VALUES($1,$2,$3,1,$4)", group.ChatID, ids[0], uuid.NewString(), "unbanned")
}
