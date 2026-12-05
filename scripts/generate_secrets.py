"""Print fresh random secrets for Hive Code. Paste them into your .env or host settings."""
import base64
import secrets

print("SECRET_KEY=" + secrets.token_urlsafe(48))
print("ENCRYPTION_KEY=" + base64.urlsafe_b64encode(secrets.token_bytes(32)).decode())
print("RUNNER_TOKEN=" + secrets.token_urlsafe(32))
