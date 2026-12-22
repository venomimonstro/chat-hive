package messaging

import (
	"crypto/sha256"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/venomimonstro/chat-hive/backend/internal/identity"
)

func TestPrivacyAndSearchPostgres(t *testing.T) {
	dsn := os.Getenv("CHAT_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("requires migrated test database")
	}
	ctx := t.Context()
	db, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	exec := func(q string, args ...any) {
		if _, err := db.Exec(ctx, q, args...); err != nil {
			t.Fatal(err)
		}
	}
	me, other, chat := uuid.NewString(), uuid.NewString(), uuid.NewString()
	exec("INSERT INTO users(id) VALUES($1),($2)", me, other)
	defer exec("DELETE FROM users WHERE id IN ($1,$2)", me, other)
	exec("INSERT INTO profiles(user_id,username,display_name,onboarding_completed_at) VALUES($1,$2,'Test',now())", other, "test"+other[:8])
	exec("INSERT INTO user_identities(provider,user_id,provider_subject,verified_at) VALUES('phone',$1,'79000000011',now())", other)
	exec("INSERT INTO chats(id,kind) VALUES($1,'direct')", chat)
	defer exec("DELETE FROM chats WHERE id=$1", chat)
	exec("INSERT INTO messages(chat_id,sender_id,client_message_id,sequence,body) SELECT $1,$2,gen_random_uuid(),i,'Привет' FROM generate_series(1,26) i", chat, other)
	auth := identity.NewPostgresStore(db)
	mux := http.NewServeMux()
	NewHTTPHandler(nil, identity.NewService(auth, nil), slog.Default()).RegisterTools(mux, NewPostgresStore(db))
	login := func(id string) string {
		token := uuid.NewString()
		hash := sha256.Sum256([]byte(token))
		refresh := sha256.Sum256([]byte(uuid.NewString()))
		until := time.Now().Add(time.Hour)
		// Seed sessions directly to keep fixtures removable without changing the audit log.
		exec("INSERT INTO sessions(user_id,auth_method,access_token_hash,refresh_token_hash,access_expires_at,expires_at) VALUES($1,'email',$2,$3,$4,$4)", id, hash[:], refresh[:], until)
		return token
	}
	a, b := login(me), login(other)
	call := func(token, method, path, body string, status int) string {
		req := httptest.NewRequest(method, "/api/v1/"+path, strings.NewReader(body))
		req.Header.Set("Authorization", "Bearer "+token)
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, req)
		if w.Code != status {
			t.Fatalf("%s: %d %s", path, w.Code, w.Body.String())
		}
		return w.Body.String()
	}
	if _, err := db.Exec(ctx, "EXPLAIN "+claimReminder); err != nil {
		t.Fatal(err)
	}
	const phone = `{"query":"+79000000011"}`
	if !strings.Contains(call(a, "POST", "contacts/search", `{"query":"test"}`, 200), "test"+other[:8]) {
		t.Fatal("global user search missing public profile")
	}
	call(a, "POST", "contacts/resolve", phone, 404)
	if strings.Contains(call(a, "POST", "contacts/search", phone, 200), "test"+other[:8]) {
		t.Fatal("private number found")
	}
	req := httptest.NewRequest("GET", "/api/v1/contacts/profile/test"+other[:8], nil)
	res := httptest.NewRecorder()
	mux.ServeHTTP(res, req)
	if res.Code != 200 || strings.Contains(res.Body.String(), other) || strings.Contains(res.Body.String(), "79000000011") {
		t.Fatal("preview exposed private data", res.Body.String())
	}
	call(b, "PUT", "me/phone-privacy", `{"open":true}`, 200)
	if strings.Contains(call(a, "POST", "contacts/resolve", phone, 200), "79000000011") {
		t.Fatal("phone disclosed")
	}
	if !strings.Contains(call(a, "POST", "contacts/search", phone, 200), "test"+other[:8]) {
		t.Fatal("discoverable phone missing")
	}
	call(b, "PUT", "me/phone-privacy", `{"open":false}`, 200)
	call(a, "POST", "contacts/resolve", phone, 404)
	search := func(before string, n int) {
		body := call(a, "POST", "chats/"+chat+"/search", `{"query":"привет","before":`+before+`}`, 200)
		if strings.Count(body, "Привет") != n {
			t.Fatalf("expected %d matches", n)
		}
	}
	search("0", 0)
	exec("INSERT INTO chat_members(chat_id,user_id) VALUES($1,$2)", chat, me)
	search("0", 0)
	exec("INSERT INTO direct_chat_pairs(chat_id,user_low,user_high) VALUES($1,least($2::uuid,$3::uuid),greatest($2::uuid,$3::uuid))", chat, me, other)
	exec("UPDATE direct_chat_pairs SET request_state='pending', requested_by=$2 WHERE chat_id=$1", chat, other)
	search("0", 0)
	store := NewPostgresStore(db)
	if _, err := store.ListMessages(ctx, me, chat, 0, 20); err != ErrChatNotFound {
		t.Fatalf("pending recipient: %v", err)
	}
	exec("UPDATE direct_chat_pairs SET requested_by=$2 WHERE chat_id=$1", chat, me)
	search("0", 25)
	exec("UPDATE direct_chat_pairs SET request_state='rejected' WHERE chat_id=$1", chat)
	search("0", 0)
	exec("UPDATE direct_chat_pairs SET request_state='accepted' WHERE chat_id=$1", chat)
	search("0", 25)
	search("2", 1)
	var marked string
	if err := db.QueryRow(ctx, "SELECT id::text FROM messages WHERE chat_id=$1 LIMIT 1", chat).Scan(&marked); err != nil {
		t.Fatal(err)
	}
	if _, err := store.ListMessages(ctx, me, chat, 0, 20); err != nil {
		t.Fatal(err)
	}
	if err := store.SetReaction(ctx, me, marked, "👍", true); err != nil {
		t.Fatal(err)
	}
	if _, err := store.ListReactions(ctx, me, marked); err != nil {
		t.Fatal(err)
	}
	exec("UPDATE direct_chat_pairs SET request_state='rejected' WHERE chat_id=$1", chat)
	if _, err := store.ListReactions(ctx, me, marked); err != ErrMessageNotFound {
		t.Fatalf("rejected: %v", err)
	}
	if result, err := store.ListReactionBatch(ctx, me, []string{marked}); err != nil || len(result[marked]) != 0 {
		t.Fatalf("batch: %v %v", result, err)
	}
	exec("UPDATE direct_chat_pairs SET request_state='accepted' WHERE chat_id=$1", chat)
	if err := store.SetReaction(ctx, me, marked, "👍", false); err != nil {
		t.Fatal(err)
	}
	for _, action := range []string{"folder", "pin", "save", "react"} {
		body := `{"chat":"` + chat + `","message":"` + marked + `","action":"` + action + `","value":"👍"}`
		call(b, "POST", "me/marks", body, 404)
		res := call(a, "POST", "me/marks", body, 200)
		if !strings.Contains(res, "👍") {
			t.Fatal("marks missing")
		}
	}

	lib := func(token, body string) string { return call(token, "POST", "me/library", body, 200) }
	note := uuid.NewString()
	for range 2 {
		lib(a, `{"action":"note","id":"`+note+`","body":"Личная записка"}`)
	}
	if r := lib(a, `{"action":"list","query":"ЗАПИСКА"}`); strings.Count(r, "Личная записка") != 1 {
		t.Fatal(r)
	}
	if r := lib(b, `{"action":"list"}`); strings.Contains(r, "записка") {
		t.Fatal("note crossed accounts")
	}
	lib(b, `{"action":"delete","id":"`+note+`"}`)
	if !strings.Contains(lib(a, `{"action":"list"}`), "записка") {
		t.Fatal("note deleted by other account")
	}
	call(a, "POST", "me/marks", `{"chat":"`+chat+`","action":"chat-pin","value":"yes"}`, 200)
	if !strings.Contains(lib(a, `{"action":"organized"}`), chat) {
		t.Fatal("pin missing")
	}
	if !strings.Contains(lib(a, `{"action":"list"}`), marked) {
		t.Fatal("missing saved message")
	}
	lib(a, `{"action":"delete","id":"`+note+`"}`)
	receipt := func(token string) string {
		return call(token, "POST", "me/receipts", `{"chat":"`+chat+`","ids":["`+marked+`"]}`, 200)
	}
	if strings.Contains(receipt(b), marked) {
		t.Fatal("sender cannot acknowledge own message")
	}
	path := "chats/" + chat + "/files"
	call(b, "POST", path, "sample", 404)
	parts := path + "?upload=" + uuid.NewString() + "&total=6&offset="
	first := call(a, "POST", parts+"0", "abc", 200)
	if call(a, "POST", parts+"0", "abc", 200) != first {
		t.Fatal("duplicate")
	}
	call(a, "POST", parts+"0", "zzz", 409)
	call(a, "POST", parts+"4", "ef", 409)
	if call(a, "POST", parts+"3", "def", 200) != first {
		t.Fatal("wrong transfer")
	}
	var file struct{ ID string }
	if err := json.Unmarshal([]byte(call(a, "POST", path, "sample", 200)), &file); err != nil {
		t.Fatal(err)
	}
	download := path + "/" + file.ID
	call(a, "GET", download, "", 404)
	exec("INSERT INTO messages(chat_id,sender_id,client_message_id,sequence,body) VALUES($1,$2,gen_random_uuid(),27,$3)", chat, me, "file:"+file.ID+"\nФото · a.jpg")
	call(b, "GET", download, "", 404)
	exec("INSERT INTO chat_members(chat_id,user_id) VALUES($1,$2)", chat, other)
	if strings.Contains(receipt(b), marked) {
		t.Fatal("premature delivery")
	}
	receipt(a)
	if !strings.Contains(receipt(b), marked) {
		t.Fatal("missing delivery")
	}
	if call(b, "GET", download, "", 200) != "sample" {
		t.Fatal("payload changed")
	}
	t.Run("parallel downloads", func(t *testing.T) {
		start := time.Now()
		results := make(chan bool, 16)
		for range 16 {
			go func() {
				for range 25 {
					req := httptest.NewRequest("GET", "/api/v1/"+download, nil)
					req.Header.Set("Authorization", "Bearer "+b)
					w := httptest.NewRecorder()
					mux.ServeHTTP(w, req)
					if w.Code != 200 || w.Body.String() != "sample" {
						results <- false
						return
					}
				}
				results <- true
			}()
		}
		for range 16 {
			if !<-results {
				t.Error("unexpected download result")
			}
		}
		t.Logf("400 reads in %v", time.Since(start))
	})
	exec("UPDATE messages SET deleted_at=now() WHERE chat_id=$1 AND sequence=27", chat)
	call(b, "GET", download, "", 404)
	exec("UPDATE chat_members SET left_at=now() WHERE chat_id=$1", chat)
	search("0", 0)
	if strings.Contains(lib(a, `{"action":"list"}`), marked) {
		t.Fatal("saved message after leaving")
	}
	exec("UPDATE users SET status='suspended'  WHERE id=$1", me)
	call(a, "POST", "contacts/resolve", phone, 401)
	exec("UPDATE users SET status='active' WHERE id=$1", me)
	call(a, "POST", "contacts/resolve", phone, 401)
}
