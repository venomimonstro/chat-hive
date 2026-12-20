package notifications

import (
	"crypto/ecdh"
	"crypto/rand"
	"encoding/base64"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"os"
	"testing"
)

func TestDelivery(t *testing.T) {
	key, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	dh := base64.RawURLEncoding.EncodeToString(key.PublicKey().Bytes())
	auth := base64.RawURLEncoding.EncodeToString(make([]byte, 16))
	if validKeys("bad", auth) || !validKeys(dh, auth) || supported("https://example.org/push") {
		t.Fatal("invalid validation")
	}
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
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, q, args...); err != nil {
			t.Fatal(err)
		}
	}
	owner, peer, chat, sid, mid := uuid.NewString(), uuid.NewString(), uuid.NewString(), uuid.NewString(), uuid.NewString()
	exec("INSERT INTO users(id) VALUES($1),($2)", owner, peer)
	exec("INSERT INTO sessions(id,user_id,refresh_token_hash,access_token_hash,access_expires_at,expires_at) VALUES($1,$2,'rr','aa',now()+interval '1 hour',now()+interval '1 day')", sid, peer)
	exec("INSERT INTO chats(id,kind) VALUES($1,'direct')", chat)
	exec("INSERT INTO direct_chat_pairs(chat_id,user_low,user_high) VALUES($1,least($2::uuid,$3::uuid),greatest($2::uuid,$3::uuid))", chat, owner, peer)
	exec("INSERT INTO chat_members(user_id,chat_id) VALUES($1,$2),($3,$2)", peer, chat, owner)
	input := PushSubscriptionInput{SessionID: sid, UserID: peer, Endpoint: "https://fcm.googleapis.com/test", P256DH: dh, Auth: auth}
	if err := NewPostgresStore(pool).UpsertPushSubscription(ctx, input); err != nil {
		t.Fatal(err)
	}
	exec("INSERT INTO messages(id,chat_id,sender_id,sequence,body,client_message_id) VALUES($1,$2,$3,1,'hello',gen_random_uuid())", mid, chat, owner)
	// Reopening the PWA renews its session binding without deleting queued jobs.
	if err := NewPostgresStore(pool).UpsertPushSubscription(ctx, input); err != nil {
		t.Fatal(err)
	}
	var subscription string
	if e := pool.QueryRow(ctx, "SELECT subscription_id::text FROM push_jobs WHERE message_id=$1", mid).Scan(&subscription); e != nil {
		t.Fatal(e)
	}
	check := func(want bool) {
		t.Helper()
		var a, b, c, chatID, userID string
		var seq int64
		err := pool.QueryRow(ctx, subscriptionSQL, subscription, mid).Scan(&a, &b, &c, &chatID, &userID, &seq)
		if (err == nil) != want {
			t.Fatal(err, want)
		}
	}
	check(true)
	exec("UPDATE chat_members SET last_read_sequence=1 WHERE chat_id=$1", chat)
	check(false)
	exec("UPDATE chat_members SET last_read_sequence=0 WHERE chat_id=$1", chat)
	exec("UPDATE users SET status='suspended' WHERE id=$1", peer)
	check(false)
}
