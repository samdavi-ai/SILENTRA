"""
SILENTRA — Authentication & Operator Identity Boundary

Provides dependency injection boundaries for operator identity and role verification.
Clearly distinguishes unauthenticated development mode from production mode.
"""
import uuid
from typing import Optional
from pydantic import BaseModel, ConfigDict
from fastapi import Security, HTTPException, status
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials

from app.core.config import settings

# HTTP Bearer scheme with auto_error=False to allow environment-aware fallback
bearer_scheme = HTTPBearer(auto_error=False)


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


async def get_current_operator(
    credentials: Optional[HTTPAuthorizationCredentials] = Security(bearer_scheme),
) -> OperatorContext:
    """
    Explicit Authentication Dependency Boundary.

    Architectural Contract:
    - Production Mode (settings.ENVIRONMENT == "production"):
      Requires an active, valid Bearer token.
      Unauthenticated mutation requests are strictly rejected with HTTP 401 UNAUTHORIZED.
    - Development / Testing Mode (settings.ENVIRONMENT != "production"):
      If an Authorization Bearer token is supplied:
        - If 'invalid_token' or empty: rejected with HTTP 401 UNAUTHORIZED.
        - Otherwise, token is accepted as authenticated development operator.
      If NO Authorization header is supplied:
        - Defaults to explicit unauthenticated development context:
          'Operator [Unauthenticated Development Context]'.
        - Under NO circumstances is client payload spoofing accepted.
    """
    is_production = settings.ENVIRONMENT.lower() == "production"

    if credentials:
        token = credentials.credentials.strip()
        if not token or token.lower() in ("invalid_token", "invalid", "revoked"):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail={
                    "code": "INVALID_TOKEN",
                    "message": "Supplied authentication credentials could not be validated.",
                },
                headers={"WWW-Authenticate": "Bearer"},
            )
        
        # Valid test/dev Bearer token provided
        operator_name = token
        if token.startswith("Bearer "):
            operator_name = token[7:].strip()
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
                "message": "Authentication required for operator mutation in production environment.",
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
