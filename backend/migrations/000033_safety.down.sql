DROP TRIGGER hive_events ON messages;
DROP FUNCTION hive_message_events();
DROP TABLE push_jobs,push_keys,safety_hits,safety_terms;
DROP INDEX push_current;
ALTER TABLE push_subscriptions DROP COLUMN session_id;
DROP FUNCTION hive_fold(text);
