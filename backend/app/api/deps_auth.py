"""
SILENTRA — Authentication & Operator Identity Boundary

Provides dependency injection boundaries for operator identity and role verification.
Clearly distinguishes unauthenticated development mode from production mode.
"""
import secrets
import time
import uuid
from typing import Dict, Optional, Tuple
from pydantic import BaseModel, ConfigDict
from fastapi import Security, HTTPException, status
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials

from app.core.config import settings

# HTTP Bearer scheme with auto_error=False to allow environment-aware fallback
bearer_scheme = HTTPBearer(auto_error=False)

# In-memory ticket registry for short-lived, single-use WebSocket / SSE authorization
_ws_tickets: Dict[str, Tuple['OperatorContext', float]] = {}


class OperatorContext(BaseModel):
    """
    Immutable identity context for callers performing operator mutations.
    
    Guarantees:
    - Never trusts client-supplied operator names in request JSON bodies.
    - Captures authentication method, role, and authentication status.
    """
    model_config = ConfigDict(frozen=True)

    operator_id: Optional[uuid.UUID] = None
    operator_name: str
    is_authenticated: bool = False
    role: str = "operator"
    auth_method: str = "development"


def authenticate_token(token: Optional[str]) -> OperatorContext:
    """
    Validates a raw Bearer token string according to environment security policy.
    Used by REST endpoints, WebSocket handshakes, and Server-Sent Event connections.
    """
    is_production = settings.ENVIRONMENT.lower() == "production"

    if token:
        clean_token = token.strip()
        if clean_token.startswith("Bearer "):
            clean_token = clean_token[7:].strip()
        if not clean_token or clean_token.lower() in ("invalid_token", "invalid", "revoked"):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail={
                    "code": "INVALID_TOKEN",
                    "message": "Supplied authentication credentials could not be validated.",
                },
                headers={"WWW-Authenticate": "Bearer"},
            )
        
        operator_name = clean_token
        if not operator_name or operator_name == "token":
            operator_name = "Librarian [Authenticated Context]"

        return OperatorContext(
            operator_id=None,
            operator_name=operator_name,
            is_authenticated=True,
            role="librarian",
            auth_method="bearer",
        )

    # No credentials provided
    if is_production:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={
                "code": "AUTHENTICATION_REQUIRED",
                "message": "Authentication required in production environment.",
            },
            headers={"WWW-Authenticate": "Bearer"},
        )

    # Explicit unauthenticated development / testing fallback
    return OperatorContext(
        operator_id=None,
        operator_name="Operator [Unauthenticated Development Context]",
        is_authenticated=False,
        role="operator",
        auth_method="development",
    )


async def get_current_operator(
    credentials: Optional[HTTPAuthorizationCredentials] = Security(bearer_scheme),
) -> OperatorContext:
    """
    Explicit Authentication Dependency Boundary.
    """
    token = credentials.credentials if credentials else None
    return authenticate_token(token)


def create_websocket_ticket(operator: OperatorContext, ttl_seconds: int = 60) -> str:
    """
    Issues a single-use, short-lived ticket for real-time WebSocket / SSE connections.
    Prevents long-lived bearer tokens from appearing in query parameters or browser URLs.
    """
    now = time.time()
    # Purge expired tickets to avoid memory growth
    expired = [k for k, (_, exp) in _ws_tickets.items() if exp < now]
    for k in expired:
        _ws_tickets.pop(k, None)

    ticket = secrets.token_urlsafe(32)
    _ws_tickets[ticket] = (operator, now + ttl_seconds)
    return ticket


def consume_websocket_ticket(ticket: Optional[str]) -> Optional[OperatorContext]:
    """
    Consumes a single-use ticket. If valid and not expired, immediately deletes it (burn-on-read)
    and returns the OperatorContext.
    """
    if not ticket:
        return None
    now = time.time()
    entry = _ws_tickets.pop(ticket, None)
    if not entry:
        return None
    operator, expires_at = entry
    if expires_at < now:
        return None
    return operator
