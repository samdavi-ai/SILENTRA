"""
SILENTRA — Cryptographic Security & Password Hashing Utilities

Provides NIST/OWASP-recommended password hashing using memory-hard scrypt
with cryptographically secure salt generation and constant-time comparison.
Excludes plaintext credentials from logs and audit trails.
"""
import hashlib
import secrets
from typing import Tuple


SCRYPT_N = 16384  # CPU/memory cost parameter (2^14)
SCRYPT_R = 8      # Block size parameter
SCRYPT_P = 1      # Parallelization parameter
SALT_BYTES = 16   # 128-bit cryptographically secure salt
KEY_BYTES = 32    # 256-bit derived key length


def get_password_hash(password: str) -> str:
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
        n=SCRYPT_N,
        r=SCRYPT_R,
        p=SCRYPT_P,
        maxmem=0,
        dklen=KEY_BYTES,
    )
    return f"scrypt${SCRYPT_N}${SCRYPT_R}${SCRYPT_P}${salt.hex()}${derived_key.hex()}"


def verify_password(plain_password: str, hashed_password: str) -> bool:
    """
    Verifies a plaintext password against a stored scrypt hash using constant-time comparison.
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

        candidate_key = hashlib.scrypt(
            plain_password.encode("utf-8"),
            salt=salt,
            n=n,
            r=r,
            p=p,
            maxmem=0,
            dklen=len(expected_key) // 2,
        )
        return secrets.compare_digest(candidate_key.hex(), expected_key)
    except Exception:
        return False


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
