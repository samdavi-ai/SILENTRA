"""
SILENTRA — Authentication, Login, Session & Ticket Issuance Routes

Provides:
- Secure operator authentication (POST /auth/login) with constant-time scrypt verification.
- In-place gradual hash upgrades (needs_rehash) when older work-factor hashes are verified.
- Account status enforcement (disabled account rejection with HTTP 403).
- Brute-force protection via sliding window rate limiting (5 attempts / 60s).
- Session termination (POST /auth/logout) clearing HttpOnly authentication cookies.
- Current operator profile (GET /auth/me).
- Single-use WebSocket and SSE connection tickets (POST /auth/ws-ticket).
"""
import uuid
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.security import (
    verify_password,
    get_password_hash,
    needs_rehash,
    create_session_token,
)
from app.core.audit import log_security_event
from app.core.rate_limit import rate_limit
from app.db.session import get_db
from app.api.deps_auth import (
    OperatorContext,
    get_current_operator,
    create_websocket_ticket,
)
from app.models.user import User

router = APIRouter(prefix="/auth", tags=["Authentication"])


class LoginRequest(BaseModel):
    email: str = Field(..., description="Operator email address")
    password: str = Field(..., min_length=1, description="Operator plaintext password")


class UserSummaryRead(BaseModel):
    id: uuid.UUID
    email: str
    full_name: str
    role: str


class LoginResponse(BaseModel):
    access_token: str = Field(..., description="Cryptographically signed session token")
    token_type: str = "bearer"
    expires_in: int = 86400
    user: UserSummaryRead


class WebSocketTicketResponse(BaseModel):
    ticket: str = Field(..., description="Single-use, short-lived authentication ticket")
    expires_in: int = Field(default=60, description="Ticket validity period in seconds")
    purpose: str = Field(default="any", description="Allowed streaming protocol purpose")


@router.post(
    "/login",
    response_model=LoginResponse,
    status_code=status.HTTP_200_OK,
    summary="Operator Login & Session Establishment",
    dependencies=[Depends(rate_limit(limit=5, window_seconds=60))],
)
async def login(
    login_data: LoginRequest,
    request: Request,
    response: Response,
    session: AsyncSession = Depends(get_db),
):
    """
    Authenticates an operator via email and password using scrypt verification.
    
    Security Controls:
    - Constant-time verification preventing timing side-channel attacks.
    - Rejection of disabled accounts with HTTP 403.
    - Automatic gradual hash upgrade if stored hash has older parameters.
    - Sets secure, HttpOnly, SameSite=Lax session cookie.
    - Returns signed session bearer token for API clients.
    - Emits structured security audit log record.
    """
    email_clean = login_data.email.strip().lower()

    # Query operator by email
    stmt = select(User).where(User.email == email_clean)
    result = await session.execute(stmt)
    user = result.scalar_one_or_none()

    if not user:
        # Dummy verification to mitigate timing attacks on account enumeration
        verify_password("dummy_password_timing_mitigation", "scrypt$16384$8$1$00000000000000000000000000000000$0000000000000000000000000000000000000000000000000000000000000000")
        log_security_event(
            event_type="AUTH_LOGIN_FAILED",
            action="login",
            outcome="FAILURE",
            actor=email_clean,
            resource="/api/v1/auth/login",
            details={"reason": "User not found"},
            request=request,
        )
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={
                "code": "INVALID_CREDENTIALS",
                "message": "Invalid email or password.",
            },
            headers={"WWW-Authenticate": "Bearer"},
        )

    # Disabled account rejection
    if not user.is_active:
        log_security_event(
            event_type="AUTH_ACCOUNT_DISABLED",
            action="login",
            outcome="DENIED",
            actor=email_clean,
            resource="/api/v1/auth/login",
            details={"user_id": str(user.id)},
            request=request,
        )
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "code": "ACCOUNT_DISABLED",
                "message": "User account has been deactivated. Contact an administrator.",
            },
        )

    # Verify password
    if not verify_password(login_data.password, user.hashed_password):
        log_security_event(
            event_type="AUTH_LOGIN_FAILED",
            action="login",
            outcome="FAILURE",
            actor=email_clean,
            resource="/api/v1/auth/login",
            details={"reason": "Password mismatch", "user_id": str(user.id)},
            request=request,
        )
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={
                "code": "INVALID_CREDENTIALS",
                "message": "Invalid email or password.",
            },
            headers={"WWW-Authenticate": "Bearer"},
        )

    # Safe in-place hash upgrade if stored hash has weaker work factor
    if needs_rehash(user.hashed_password):
        user.hashed_password = get_password_hash(login_data.password)
        await session.commit()

    # Generate cryptographically signed session token
    ttl_seconds = 86400  # 24 hours
    token = create_session_token(
        user_id=user.id,
        email=user.email,
        role=user.role.value,
        full_name=user.full_name,
        ttl_seconds=ttl_seconds,
    )

    # Set HttpOnly, Secure, SameSite=Lax session cookie
    is_production = settings.ENVIRONMENT.lower() == "production"
    response.set_cookie(
        key="silentra_session",
        value=token,
        httponly=True,
        secure=is_production,
        samesite="lax",
        max_age=ttl_seconds,
        path="/",
    )

    log_security_event(
        event_type="AUTH_LOGIN_SUCCESS",
        action="login",
        outcome="SUCCESS",
        actor=user.email,
        resource="/api/v1/auth/login",
        details={"user_id": str(user.id), "role": user.role.value},
        request=request,
    )

    return LoginResponse(
        access_token=token,
        token_type="bearer",
        expires_in=ttl_seconds,
        user=UserSummaryRead(
            id=user.id,
            email=user.email,
            full_name=user.full_name,
            role=user.role.value,
        ),
    )


@router.post(
    "/logout",
    status_code=status.HTTP_200_OK,
    summary="Operator Logout & Session Termination",
)
async def logout(
    request: Request,
    response: Response,
    operator: OperatorContext = Depends(get_current_operator),
):
    """
    Terminates the active operator session, clears session cookies, and records the event in audit logs.
    """
    response.delete_cookie(key="silentra_session", path="/")
    log_security_event(
        event_type="AUTH_LOGOUT",
        action="logout",
        outcome="SUCCESS",
        actor=operator.email or operator.operator_name,
        resource="/api/v1/auth/logout",
        request=request,
    )
    return {"status": "logged_out", "message": "Session invalidated successfully."}


@router.get(
    "/me",
    response_model=OperatorContext,
    status_code=status.HTTP_200_OK,
    summary="Get Current Authenticated Operator Context",
)
async def get_me(
    operator: OperatorContext = Depends(get_current_operator),
):
    """
    Returns the immutable identity context for the active caller.
    """
    return operator


@router.post(
    "/ws-ticket",
    response_model=WebSocketTicketResponse,
    status_code=status.HTTP_200_OK,
    summary="Generate single-use WebSocket/SSE ticket",
    dependencies=[Depends(rate_limit(limit=30, window_seconds=60))],
)
async def generate_websocket_ticket(
    purpose: Optional[str] = Query(default="any", description="Target protocol purpose: 'ws', 'sse', or 'any'"),
    operator: OperatorContext = Depends(get_current_operator),
):
    """
    Issues a short-lived (60s), single-use ticket for WebSocket and SSE streaming handshakes.
    Prevents long-lived bearer tokens from appearing in URL query strings or browser history.
    """
    valid_purpose = purpose.lower() if purpose and purpose.lower() in ("ws", "sse", "any") else "any"
    ticket = create_websocket_ticket(operator, ttl_seconds=60, purpose=valid_purpose)
    return WebSocketTicketResponse(ticket=ticket, expires_in=60, purpose=valid_purpose)
