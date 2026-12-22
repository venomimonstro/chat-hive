package admin

import (
	"encoding/json"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"os"
	"testing"
)

func TestControlDisposable(t *testing.T) {
	url := os.Getenv("CHAT_CONTROL_DISPOSABLE_DB")
	if url == "" {
		t.Skip("requires disposable database")
	}
	ctx := t.Context()
	pool, e := pgxpool.New(ctx, url)
	if e != nil {
		t.Fatal(e)
	}
	defer pool.Close()
	owner := uuid.NewString()
	chat := uuid.NewString()
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, q, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec("INSERT INTO users(id) VALUES($1)", owner)
	b := controlInput{Email: "fixture@example.org", Name: "Тест", Username: "fixture", Reason: "Test only"}
	run := func(action string) []map[string]any {
		t.Helper()
		b.Action = action
		data := control(ctx, pool, owner, b)
		if data == nil {
			t.Fatal(action)
		}
		var rows []map[string]any
		if data[0] == '[' {
			if json.Unmarshal(data, &rows) != nil {
				t.Fatal(action)
			}
		}
		return rows
	}
	run("create")
	b.Query = "fixture"
	b.Target = run("users")[0]["id"].(string)
	id := b.Target
	run("edit")
	run("suspended")
	run("active")
	b.Query = "ПЕРЕВОД"
	run("addTerm")
	run("terms")
	exec("INSERT INTO chats(id,kind) VALUES($1,'direct')", chat)
	exec("INSERT INTO chat_members(user_id,chat_id) VALUES($1,$2)", id, chat)
	exec("INSERT INTO messages(chat_id,sender_id,sequence,body,client_message_id) VALUES($1,$2,1,'перевод',gen_random_uuid())", chat, id)
	run("dialogs")
	b.Target = chat
	run("thread")
	run("messages")
	b.Target = run("alerts")[0]["id"].(string)
	run("close")
	run("removeTerm")
	run("audit")
	group := uuid.NewString()
	exec("INSERT INTO chats(id,kind,title) VALUES($1,'group','Moderation test')", group)
	defer exec("DELETE FROM chats WHERE id=$1", group)
	b.Query = "Moderation test"
	if rows := run("groups"); len(rows) != 1 || rows[0]["id"] != group {
		t.Fatalf("group listing: %v", rows)
	}
	b.Target = group
	run("banGroup")
	if run("groups")[0]["status"] != "banned" {
		t.Fatal("group ban not persisted")
	}
	run("unbanGroup")
	if run("groups")[0]["status"] != "active" {
		t.Fatal("group unban not persisted")
	}
	b.Target = chat
	b.Action = "banGroup"
	if control(ctx, pool, owner, b) != nil {
		t.Fatal("direct chat banned through group action")
	}

	b.Target = id
	run("deleted")
	b.Action = "active"
	if control(ctx, pool, owner, b) != nil {
		t.Fatal("deleted account restored")
	}
}
