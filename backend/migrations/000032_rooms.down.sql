DROP TABLE saved_messages;
ALTER TABLE chat_members DROP COLUMN folder,DROP COLUMN pinned_message;
DROP TABLE group_policy;
