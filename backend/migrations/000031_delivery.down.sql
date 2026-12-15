DROP INDEX transfer_message;
DROP TABLE unread_mail;
DROP INDEX transfer_upload;
ALTER TABLE chat_transfers DROP COLUMN upload_id, DROP COLUMN expected;
