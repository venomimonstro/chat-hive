DROP TABLE code_call_requests,code_call_settings;
UPDATE sessions SET revoked_at=now(),auth_method='legacy' WHERE auth_method='phone';
ALTER TABLE sessions DROP CONSTRAINT sessions_auth_method_check,
 ADD CONSTRAINT sessions_auth_method_check CHECK(auth_method IN ('legacy','email','yandex','passkey'));
