ALTER TABLE chat_members ADD COLUMN chat_pinned boolean NOT NULL DEFAULT false;
CREATE SEQUENCE library_position;
ALTER TABLE saved_messages ADD COLUMN position bigint NOT NULL DEFAULT nextval('library_position');
CREATE INDEX saved_position ON saved_messages(user_id,position DESC);
CREATE TABLE personal_notes(
 user_id uuid REFERENCES users ON DELETE CASCADE,
 id uuid NOT NULL,
 body text NOT NULL CHECK(char_length(body) BETWEEN 1 AND 4096),
 created_at timestamptz NOT NULL DEFAULT now(),
 position bigint NOT NULL DEFAULT nextval('library_position'),
 PRIMARY KEY(user_id,id)
);
CREATE INDEX note_position ON personal_notes(user_id,position DESC);
