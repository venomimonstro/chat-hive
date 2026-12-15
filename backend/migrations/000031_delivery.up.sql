ALTER TABLE chat_transfers ADD COLUMN upload_id uuid, ADD COLUMN expected integer CHECK(expected BETWEEN 1 AND 8388608);
CREATE UNIQUE INDEX transfer_upload ON chat_transfers(owner_id,chat_id,upload_id);
CREATE TABLE unread_mail(user_id uuid PRIMARY KEY REFERENCES users ON DELETE CASCADE, last_sent timestamptz NOT NULL DEFAULT '-infinity');
CREATE INDEX transfer_message ON messages(chat_id,sender_id,(split_part(body,chr(10),1))) WHERE deleted_at IS NULL AND body LIKE 'file:%' AND length(split_part(body,chr(10),1))=41;
