ALTER TABLE chats ADD COLUMN banned_at timestamptz;
-- Banned groups remain readable but may not receive new or edited messages.
CREATE FUNCTION hive_group_write_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE blocked timestamptz;
BEGIN
 SELECT banned_at INTO blocked FROM chats WHERE id=NEW.chat_id AND kind='group' FOR UPDATE;
 IF blocked IS NOT NULL AND NEW.deleted_at IS NULL THEN
  RAISE EXCEPTION 'group is blocked' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER hive_group_write_guard BEFORE INSERT OR UPDATE OF body ON messages
 FOR EACH ROW EXECUTE FUNCTION hive_group_write_guard();
