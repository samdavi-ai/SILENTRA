"""
SILENTRA — Common API Schemas & Pagination Primitives
"""
from typing import Generic, List, TypeVar, Optional, Any
from pydantic import BaseModel, Field

T = TypeVar("T")


class PaginationMeta(BaseModel):
    """Metadata describing a paginated collection."""
    total_count: int = Field(..., description="Total items matching filter criteria")
    limit: int = Field(..., description="Maximum items per page")
    offset: int = Field(..., description="Offset index from start of collection")
    has_more: bool = Field(..., description="True if subsequent pages exist")


class PaginatedResponse(BaseModel, Generic[T]):
    """Standard generic wrapper for paginated collections."""
    items: List[T] = Field(..., description="List of items for current page")
    meta: PaginationMeta = Field(..., description="Pagination metadata")


class ErrorResponse(BaseModel):
    """Standardized error response body."""
    status: str = Field(default="error", description="Error status indicator")
    code: str = Field(..., description="Machine-readable error code")
    message: str = Field(..., description="Human-readable error explanation")
    details: Optional[Any] = Field(default=None, description="Optional diagnostic details")
