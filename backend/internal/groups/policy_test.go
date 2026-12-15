package groups_test

import (
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/venomimonstro/chat-hive/backend/internal/groups"
	"github.com/venomimonstro/chat-hive/backend/internal/messaging"
	"os"
	"testing"
	"time"
)

func TestRoomPolicy(t *testing.T) {
	dsn := os.Getenv("CHAT_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("requires disposable PostgreSQL")
	}
	ctx := t.Context()
	cfg, e := pgxpool.ParseConfig(dsn)
	if e != nil {
		t.Fatal(e)
	}
	cfg.MaxConns = 1
	pool, e := pgxpool.NewWithConfig(ctx, cfg)
	if e != nil {
		t.Fatal(e)
	}
	defer pool.Close()
	exec := func(q string, args ...any) {
		t.Helper()
		if _, e := pool.Exec(ctx, q, args...); e != nil {
			t.Fatal(e)
		}
	}
	exec("CREATE TEMP TABLE group_policy AS SELECT false AS enabled")
	owner, peer := uuid.NewString(), uuid.NewString()
	exec("INSERT INTO users(id) VALUES($1),($2)", owner, peer)
	defer exec("DELETE FROM users WHERE id IN ($1,$2)", owner, peer)
	g := groups.NewService(groups.NewPostgresStore(pool))
	store := messaging.NewPostgresStore(pool)
	store.SetCoreOnly(true)
	room, e := g.Create(ctx, owner, "Test group", "")
	if e != nil {
		t.Fatal(e)
	}
	defer exec("DELETE FROM chats WHERE id=$1", room.ChatID)
	token, e := g.CreateInvite(ctx, owner, room.ChatID, time.Hour, 1)
	if e != nil {
		t.Fatal(e)
	}
	if back, e := g.JoinByInvite(ctx, owner, token); e != nil || back.Role != "owner" {
		t.Fatal("owner changed", e)
	}
	if _, e := g.JoinByInvite(ctx, peer, token); e != nil {
		t.Fatal(e)
	}
	check := func(enabled bool) {
		t.Helper()
		list, e := store.ListChats(ctx, peer, 50, "")
		if e != nil || (len(list) > 0) != enabled {
			t.Fatalf("list %v %v", list, e)
		}
		_, e = store.ListMessages(ctx, peer, room.ChatID, 0, 40)
		if (e == nil) != enabled {
			t.Fatalf("history %v", e)
		}
		_, _, e = store.SendText(ctx, messaging.SendInput{UserID: peer, ChatID: room.ChatID, ClientMessageID: uuid.NewString(), Body: "hello"})
		if (e == nil) != enabled {
			t.Fatalf("send %v", e)
		}
	}
	check(false)
	exec("UPDATE group_policy SET enabled=true")
	check(true)
	exec("UPDATE group_policy SET enabled=false")
	check(false)
}
