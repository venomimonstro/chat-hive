"""Initialize the API encryption key once, without printing it or altering existing values."""
from pathlib import Path
import fcntl
import os
import re
import secrets
import stat

path = Path(__file__).resolve().parents[2] / '.env.production'
if not path.exists():
    raise SystemExit('Create .env.production from .env.production.example first.')
with os.fdopen(os.open(path, os.O_RDWR | os.O_NOFOLLOW), 'r+', encoding='utf-8') as file:
    fcntl.flock(file, fcntl.LOCK_EX)
    if not stat.S_ISREG(os.fstat(file.fileno()).st_mode):
        raise SystemExit('Expected a regular file')
    os.fchmod(file.fileno(), 0o600)
    data = file.read()
    entries = re.findall(r'(?m)^[ \t]*(?:export[ \t]+)?CHAT_INTEGRATION_KEY[ \t]*=([^\n]*)', data)
    if entries:
        if len(entries) != 1 or not re.fullmatch('[a-fA-F0-9]{64}', entries[0].strip()):
            raise SystemExit('Check existing CHAT_INTEGRATION_KEY. No changes made to key.')
        print('Existing key preserved.')
    else:
        file.seek(0, 2)
        file.write('\nCHAT_INTEGRATION_KEY=' + secrets.token_hex(32) + '\n')
        file.flush()
        os.fsync(file.fileno())
        print('Key created. Save an encrypted backup and recreate the API container.')
