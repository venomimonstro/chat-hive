CREATE TABLE email_codes (
 email text PRIMARY KEY,
 code_hash bytea NOT NULL,
 proof bytea NOT NULL REFERENCES login_challenges(token_hash) ON DELETE CASCADE,
 expires_at timestamptz NOT NULL,
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 5)
);
