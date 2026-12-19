UPDATE sessions SET auth_method='legacy',revoked_at=coalesce(revoked_at,now()),access_token_hash=NULL WHERE auth_method='password';
ALTER TABLE sessions DROP CONSTRAINT sessions_auth_method_check,
 ADD CONSTRAINT sessions_auth_method_check CHECK(auth_method IN ('legacy','email','yandex','passkey','phone'));
DROP TABLE password_attempts;
DROP TABLE user_passwords;

