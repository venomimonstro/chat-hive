CREATE TABLE user_passwords (
 user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 secret bytea NOT NULL CHECK(octet_length(secret)=48),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE password_attempts (
 email text NOT NULL,
 source text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX password_attempts_email_time ON password_attempts(email,created_at);
CREATE INDEX password_attempts_source_time ON password_attempts(source,created_at);
CREATE INDEX password_attempts_time ON password_attempts(created_at);
ALTER TABLE sessions DROP CONSTRAINT sessions_auth_method_check,
 ADD CONSTRAINT sessions_auth_method_check CHECK(auth_method IN ('legacy','email','yandex','passkey','phone','password'));

