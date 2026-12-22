DROP TRIGGER hive_group_write_guard ON messages;
DROP FUNCTION hive_group_write_guard();
ALTER TABLE chats DROP COLUMN banned_at;
