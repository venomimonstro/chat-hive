CREATE TABLE group_policy(singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),enabled boolean NOT NULL DEFAULT false);
INSERT INTO group_policy DEFAULT VALUES;
ALTER TABLE chat_members ADD COLUMN folder text NOT NULL DEFAULT '', ADD COLUMN pinned_message uuid REFERENCES messages ON DELETE SET NULL;
CREATE TABLE saved_messages(user_id uuid REFERENCES users ON DELETE CASCADE,message_id uuid REFERENCES messages ON DELETE CASCADE,PRIMARY KEY(user_id,message_id));
