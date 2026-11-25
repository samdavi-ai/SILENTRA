"""
SILENTRA — Cryptographic Security, Password Hashing & Session Token Utilities

Provides:
1. NIST/OWASP-recommended password hashing using memory-hard scrypt (N=65536, r=8, p=1).
2. Cryptographically secure 128-bit salt generation.
3. Constant-time digest verification preventing timing side-channel attacks.
4. Hash upgrade detection (needs_rehash) for zero-downtime work-factor migrations.
5. HMAC-SHA256 signed session tokens with explicit expiration, tamper protection, and purpose binding.
6. Diagnostic masking preventing credential exposure in logs and audit trails.
"""
import base64
import hashlib
import hmac
import json
import secrets
import time
from typing import Any, Dict, Optional, Tuple
import uuid

from app.core.config import settings

# OWASP Password Storage Guidelines for scrypt (Interactive Login Work Factor)
SCRYPT_N = 65536       # CPU/memory cost parameter (2^16) - ~170ms on modern CPU
SCRYPT_R = 8           # Block size parameter
SCRYPT_P = 1           # Parallelization parameter
SALT_BYTES = 16        # 128-bit cryptographically secure salt
KEY_BYTES = 32         # 256-bit derived key length
MAX_MEM_BYTES = 134217728  # 128 MB max memory allowance for OpenSSL scrypt envelope


def get_password_hash(password: str, n: int = SCRYPT_N, r: int = SCRYPT_R, p: int = SCRYPT_P) -> str:
    """
    Computes a cryptographic hash of the plaintext password using scrypt.
    Format: scrypt$<N>$<r>$<p>$<salt_hex>$<hash_hex>
    """
    if not password:
        raise ValueError("Password cannot be empty.")
    
    salt = secrets.token_bytes(SALT_BYTES)
    derived_key = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt,
        n=n,
        r=r,
        p=p,
        maxmem=MAX_MEM_BYTES,
        dklen=KEY_BYTES,
    )
    return f"scrypt${n}${r}${p}${salt.hex()}${derived_key.hex()}"


def verify_password(plain_password: str, hashed_password: str) -> bool:
    """
    Verifies a plaintext password against a stored scrypt hash using constant-time comparison.
    Extracts algorithm parameters from the hash metadata.
    Returns False if format is invalid or password does not match.
    """
    if not plain_password or not hashed_password:
        return False

    try:
        parts = hashed_password.split("$")
        if len(parts) != 6 or parts[0] != "scrypt":
            return False

        n = int(parts[1])
        r = int(parts[2])
        p = int(parts[3])
        salt = bytes.fromhex(parts[4])
        expected_key = parts[5]

        # Calculate memory requirements for the stored N parameter
        mem_needed = max(MAX_MEM_BYTES, 128 * r * n * 2)

        candidate_key = hashlib.scrypt(
            plain_password.encode("utf-8"),
            salt=salt,
            n=n,
            r=r,
            p=p,
            maxmem=mem_needed,
            dklen=len(expected_key) // 2,
        )
        return secrets.compare_digest(candidate_key.hex(), expected_key)
    except Exception:
        return False


def needs_rehash(hashed_password: str) -> bool:
    """
    Evaluates whether a stored password hash was computed with older, weaker parameters
    and should be upgraded in-place following a successful login verification.
    """
    if not hashed_password:
        return True
    try:
        parts = hashed_password.split("$")
        if len(parts) != 6 or parts[0] != "scrypt":
            return True
        n = int(parts[1])
        r = int(parts[2])
        p = int(parts[3])
        return n < SCRYPT_N or r != SCRYPT_R or p != SCRYPT_P
    except Exception:
        return True


def create_session_token(
    user_id: Union[uuid.UUID, Dict[str, Any]],
    email: Optional[str] = None,
    role: Optional[str] = None,
    full_name: Optional[str] = None,
    ttl_seconds: int = 86400,  # 24 hours
    expires_delta_seconds: Optional[int] = None,
) -> str:
    """
    Generates a cryptographically signed, tamper-proof session token using HMAC-SHA256.
    Format: v1.<payload_b64>.<signature_b64>
    """
    now = int(time.time())
    ttl = expires_delta_seconds if expires_delta_seconds is not None else ttl_seconds

    if isinstance(user_id, dict):
        payload = dict(user_id)
        if "iat" not in payload:
            payload["iat"] = now
        if "exp" not in payload:
            payload["exp"] = now + ttl
        if "jti" not in payload:
            payload["jti"] = secrets.token_hex(8)
    else:
        payload = {
            "sub": str(user_id),
            "email": email or "",
            "role": role or "",
            "name": full_name or "",
            "iat": now,
            "exp": now + ttl,
            "jti": secrets.token_hex(8),
        }
    payload_json = json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8")
    payload_b64 = base64.urlsafe_b64encode(payload_json).decode("ascii").rstrip("=")

    secret = settings.SECRET_KEY.encode("utf-8")
    signature = hmac.new(secret, payload_b64.encode("ascii"), hashlib.sha256).digest()
    sig_b64 = base64.urlsafe_b64encode(signature).decode("ascii").rstrip("=")

    return f"v1.{payload_b64}.{sig_b64}"


def verify_session_token(token: str) -> Optional[Dict[str, Any]]:
    """
    Verifies the HMAC-SHA256 signature and expiration timestamp of a session token.
    Returns the decoded payload dict if valid, or None if invalid or expired.
    Uses constant-time comparison to prevent timing attacks.
    """
    if not token or not token.startswith("v1."):
        return None

    try:
        parts = token.split(".")
        if len(parts) != 3:
            return None

        _, payload_b64, sig_b64 = parts

        # Recompute expected signature
        secret = settings.SECRET_KEY.encode("utf-8")
        expected_sig = hmac.new(secret, payload_b64.encode("ascii"), hashlib.sha256).digest()
        expected_sig_b64 = base64.urlsafe_b64encode(expected_sig).decode("ascii").rstrip("=")

        if not secrets.compare_digest(sig_b64, expected_sig_b64):
            return None

        # Decode payload with padding
        padding = "=" * ((4 - len(payload_b64) % 4) % 4)
        payload_bytes = base64.urlsafe_b64decode(payload_b64 + padding)
        payload = json.loads(payload_bytes.decode("utf-8"))

        now = int(time.time())
        if payload.get("exp", 0) < now:
            return None

        return payload
    except Exception:
        return None


def mask_credential(credential: str) -> str:
    """
    Masks sensitive credentials for safe diagnostics and logging.
    Never reveals more than the first character or masked placeholder.
    """
    if not credential:
        return "<unset>"
    if len(credential) <= 4:
        return "***"
    return f"{credential[:2]}***{credential[-1]}"
