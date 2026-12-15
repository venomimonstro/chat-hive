CREATE TABLE chat_transfers (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 chat_id uuid NOT NULL REFERENCES chats ON DELETE CASCADE,
 owner_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
 payload bytea NOT NULL CHECK(octet_length(payload) BETWEEN 1 AND 8388608),
 expires_at timestamptz NOT NULL DEFAULT now()+interval '72 hours'
);
CREATE INDEX transfer_expiry ON chat_transfers(expires_at);
CREATE INDEX transfer_owner ON chat_transfers(owner_id);
CREATE TABLE mail_policy(singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),code boolean NOT NULL DEFAULT false);
INSERT INTO mail_policy DEFAULT VALUES;
