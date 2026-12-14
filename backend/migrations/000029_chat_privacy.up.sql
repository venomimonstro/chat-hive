ALTER TABLE user_identities ADD COLUMN discoverable boolean NOT NULL DEFAULT false;
CREATE FUNCTION revoke_on_account_pause() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.status <> 'active' AND OLD.status IS DISTINCT FROM NEW.status THEN
 UPDATE sessions SET revoked_at=now() WHERE user_id=NEW.id AND revoked_at IS NULL;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER pause_sessions AFTER UPDATE OF status ON users FOR EACH ROW EXECUTE FUNCTION revoke_on_account_pause();
UPDATE sessions s SET revoked_at=now() FROM users u WHERE u.id=s.user_id AND u.status<>'active' AND s.revoked_at IS NULL;
