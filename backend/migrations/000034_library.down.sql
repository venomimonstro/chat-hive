DROP TABLE personal_notes;
ALTER TABLE saved_messages DROP COLUMN position;
DROP SEQUENCE library_position;
ALTER TABLE chat_members DROP COLUMN chat_pinned;
