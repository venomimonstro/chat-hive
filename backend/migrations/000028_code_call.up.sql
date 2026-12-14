ALTER TABLE sessions DROP CONSTRAINT sessions_auth_method_check,
 ADD CONSTRAINT sessions_auth_method_check CHECK(auth_method IN ('legacy','email','yandex','passkey','phone'));
CREATE TABLE code_call_settings (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 enabled boolean NOT NULL DEFAULT false,
 credential bytea,
 daily_limit integer NOT NULL DEFAULT 50 CHECK(daily_limit BETWEEN 1 AND 10000),
 revision bigint NOT NULL DEFAULT 0
);
INSERT INTO code_call_settings DEFAULT VALUES;
CREATE TABLE code_call_requests (
 id bytea PRIMARY KEY, phone text NOT NULL, source_ip inet NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 revision bigint NOT NULL, proof bytea, attempts smallint NOT NULL DEFAULT 0,
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','failed','sent','used','closed'))
);
CREATE INDEX code_call_age ON code_call_requests(created_at);
CREATE INDEX code_call_phone ON code_call_requests(phone,created_at);
CREATE INDEX code_call_source ON code_call_requests(source_ip,created_at);
