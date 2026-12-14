DROP TRIGGER pause_sessions ON users;
DROP FUNCTION revoke_on_account_pause();
ALTER TABLE user_identities DROP COLUMN discoverable;
