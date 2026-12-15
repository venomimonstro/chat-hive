CREATE TABLE safety_terms(term text PRIMARY KEY CHECK(char_length(term) BETWEEN 3 AND 80));
CREATE TABLE safety_hits(message_id uuid PRIMARY KEY REFERENCES messages ON DELETE CASCADE,term text NOT NULL,detected_at timestamptz NOT NULL DEFAULT now(),closed_at timestamptz);
CREATE INDEX safety_pending ON safety_hits(detected_at DESC) WHERE closed_at IS NULL;
CREATE FUNCTION hive_fold(text) RETURNS text LANGUAGE sql IMMUTABLE STRICT AS $$
 SELECT translate(lower($1),'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯё','абвгдеежзийклмнопрстуфхцчшщъыьэюяе')
$$;
CREATE TABLE push_keys(singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),public_key text NOT NULL,private_key text NOT NULL);
ALTER TABLE push_subscriptions ADD COLUMN session_id uuid REFERENCES sessions ON DELETE CASCADE;
UPDATE push_subscriptions SET revoked_at=now();
CREATE UNIQUE INDEX push_current ON push_subscriptions(endpoint) WHERE revoked_at IS NULL;
CREATE TABLE push_jobs(subscription_id uuid REFERENCES push_subscriptions ON DELETE CASCADE,message_id uuid REFERENCES messages ON DELETE CASCADE,due timestamptz NOT NULL DEFAULT now(),tries int DEFAULT 0,PRIMARY KEY(subscription_id,message_id));
CREATE INDEX push_due ON push_jobs(due);
CREATE FUNCTION hive_message_events() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.deleted_at IS NOT NULL THEN
 DELETE FROM push_jobs WHERE message_id=NEW.id;
 RETURN NEW;
 END IF;
 INSERT INTO safety_hits(message_id,term)
 SELECT NEW.id,term FROM safety_terms WHERE strpos(hive_fold(NEW.body),term)>0 ORDER BY length(term) DESC LIMIT 1
 ON CONFLICT(message_id) DO UPDATE SET term=excluded.term,detected_at=now(),closed_at=NULL;
 IF TG_OP='INSERT' THEN
 INSERT INTO push_jobs(subscription_id,message_id)
 SELECT s.id,NEW.id FROM chat_members cm JOIN push_subscriptions s ON s.user_id=cm.user_id
 WHERE cm.chat_id=NEW.chat_id AND cm.left_at IS NULL AND cm.user_id<>NEW.sender_id AND s.revoked_at IS NULL AND s.session_id IS NOT NULL;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER hive_events AFTER INSERT OR UPDATE OF body,deleted_at ON messages FOR EACH ROW EXECUTE FUNCTION hive_message_events();
INSERT INTO safety_terms(term) VALUES ('безопасный счет'),('сообщите код из смс'),('переведите деньги на резервный счет');
