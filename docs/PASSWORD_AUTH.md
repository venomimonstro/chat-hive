# AIOSAY: email code and password
Migration 000036 adds Argon2id salted password hashes and persistent email/IP attempt limits. Existing accounts still support email codes, and the owner retains passkey sign-in. Registration and password recovery require a code sent to the address; the code and new password are submitted together. A successful password replacement invalidates previous sessions and outstanding email challenges. Existing code-only sign-in can still create an account (compatibility).
SMTP must be operational for initial registration and recovery. No code is returned to the browser or logged. A Beget SMTP 550 rejection requires valid public MX records; changing the login page cannot resolve it.
Test the full flow against a disposable migrated PostgreSQL with CHAT_CONTROL_DISPOSABLE_DB set: go test ./internal/identity -run TestPasswordEmailFlow -count=1 (from backend). Never point this test at production.

Migration 000037 adds four-digit numeric email codes, generated uniformly by crypto/rand.
Codes are scoped to the normalized email address and mapped to an independent random
login proof. Code expiry is five minutes. A code permits at most five checks; persistent
email/IP attempt limits survive resend. A new code invalidates previous outstanding proofs.
Email-code completion submits both email and token; codes never authenticate by an unscoped hash.

The designated verified owner lisencko.art@yandex.ru is provisioned on successful password
creation/login. Active role assignment is audited; suspended administrators stay suspended.
Other accounts are not granted administrator roles. Password owner sessions can open the admin
integrations page without passkeys. No password or code is logged.

Disposable DB tests: TestEmailCodeBoundAndLimited, TestPasswordEmailFlow,
TestDesignatedOwnerPasswordBootstrap (CHAT_CONTROL_DISPOSABLE_DB).
Browser fixture test: ops/release/auth_search_saved_browser.py.
