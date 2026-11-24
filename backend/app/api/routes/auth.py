"""
SILENTRA — Authentication & Ticket Issuance Routes

Provides endpoints for issuing single-use, short-lived WebSocket and SSE
connection tickets, keeping long-lived credentials out of query strings.
"""
from typing import Optional
from fastapi import APIRouter, Depends, Query, status
from pydantic import BaseModel, Field

from app.api.deps_auth import (
    OperatorContext,
    get_current_operator,
    create_websocket_ticket,
)

router = APIRouter(prefix="/auth", tags=["Authentication"])


class WebSocketTicketResponse(BaseModel):
    ticket: str = Field(..., description="Single-use, short-lived authentication ticket")
    expires_in: int = Field(default=60, description="Ticket validity period in seconds")
    purpose: str = Field(default="any", description="Allowed streaming protocol purpose")


@router.post(
    "/ws-ticket",
    response_model=WebSocketTicketResponse,
    status_code=status.HTTP_200_OK,
    summary="Generate single-use WebSocket/SSE ticket",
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
