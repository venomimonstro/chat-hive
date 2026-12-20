ALTER TABLE login_challenges ADD COLUMN link_user_id uuid REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE code_call_requests ADD COLUMN link_user_id uuid REFERENCES users(id) ON DELETE CASCADE;
