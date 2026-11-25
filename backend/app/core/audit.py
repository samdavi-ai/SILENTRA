"""
SILENTRA — Structured Security Audit Logging & Observability

Provides audit event recording for sensitive identity, access, and operational lifecycle events:
- Authentication outcomes (login success, login failure, logout)
- Session invalidation
- Role and permission denials
- Device provisioning, rotation, and revocation
- Administrative configuration changes
- Real-time ticket lifecycle

Security Guarantee:
- Strict sanitization: Passwords, password hashes, plaintext device tokens, raw tickets,
  and authorization headers are stripped and masked prior to logging.
"""
from datetime import datetime, timezone
import json
from typing import Any, Dict, Optional
from fastapi import Request

from app.core.logging import get_logger

security_logger = get_logger("security.audit")

SENSITIVE_FIELD_NAMES = {
    "password",
    "plain_password",
    "password_hash",
    "hashed_password",
    "token",
    "plaintext_token",
    "device_token",
    "ticket",
    "secret",
    "secret_key",
    "authorization",
    "cookie",
}


def sanitize_audit_details(details: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    """Recursively redacts sensitive credential keys from audit payload dictionaries."""
    if not details:
        return {}
    sanitized = {}
    for key, val in details.items():
        lower_key = key.lower()
        if any(s in lower_key for s in SENSITIVE_FIELD_NAMES):
            sanitized[key] = "[REDACTED]"
        elif isinstance(val, dict):
            sanitized[key] = sanitize_audit_details(val)
        else:
            sanitized[key] = val
    return sanitized


def log_security_event(
    event_type: str,
    action: str,
    outcome: str,
    actor: Optional[str] = None,
    resource: Optional[str] = None,
    details: Optional[Dict[str, Any]] = None,
    request: Optional[Request] = None,
):
    """
    Emits a structured JSON security audit record.
    
    Fields:
    - timestamp: ISO 8601 UTC timestamp
    - event_type: Canonical category (e.g., AUTH_LOGIN_SUCCESS, PERMISSION_DENIED)
    - actor: Operator email/code or '[ANONYMOUS]'
    - action: Operation performed
    - resource: Target entity or endpoint
    - outcome: SUCCESS, FAILURE, or DENIED
    - client_ip: Extracted from request or 'unknown'
    - details: Sanitized diagnostic dictionary
    """
    client_ip = "unknown"
    user_agent = "unknown"
    if request:
        client_ip = request.client.host if request.client else "unknown"
        user_agent = request.headers.get("user-agent", "unknown")

    record = {
        "audit_version": "1.0.0",
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "event_type": event_type,
        "actor": actor or "[ANONYMOUS]",
        "action": action,
        "resource": resource or "general",
        "outcome": outcome,
        "client_ip": client_ip,
        "user_agent": user_agent[:255] if user_agent else "unknown",
        "details": sanitize_audit_details(details),
    }

    log_line = json.dumps(record, separators=(",", ":"))
    if outcome in ("FAILURE", "DENIED"):
        security_logger.warning("AUDIT: %s", log_line)
    else:
        security_logger.info("AUDIT: %s", log_line)
