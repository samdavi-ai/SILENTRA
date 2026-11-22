"""
SILENTRA — Domain & Application Exceptions

Defines standardized domain exceptions that map cleanly to HTTP status codes:
- EntityNotFoundError -> 404 NOT FOUND
- DomainConflictError / ConcurrencyConflictError -> 409 CONFLICT
- DomainValidationError -> 422 UNPROCESSABLE ENTITY
- UnauthorizedDomainActionError -> 403 FORBIDDEN
"""
import uuid
from typing import Optional, Any


class SilentraDomainError(Exception):
    """Base exception for all domain and service layer errors."""
    def __init__(self, message: str, code: str = "DOMAIN_ERROR"):
        super().__init__(message)
        self.message = message
        self.code = code


class EntityNotFoundError(SilentraDomainError):
    """Raised when a requested resource does not exist in persistent storage."""
    def __init__(self, entity_name: str, entity_id: Any):
        super().__init__(
            f"{entity_name} with identity '{entity_id}' was not found.",
            code="NOT_FOUND",
        )
        self.entity_name = entity_name
        self.entity_id = entity_id


class DomainConflictError(SilentraDomainError):
    """Raised when an action violates business domain rules or entity state lifecycle."""
    def __init__(self, message: str, code: str = "CONFLICT"):
        super().__init__(message, code=code)


class ConcurrencyConflictError(DomainConflictError):
    """Raised on optimistic locking version mismatch."""
    def __init__(self, entity_name: str, entity_id: Any, expected_version: int, actual_version: int):
        super().__init__(
            f"Concurrency conflict on {entity_name} '{entity_id}': expected version {expected_version}, but actual current version is {actual_version}.",
            code="CONCURRENCY_CONFLICT",
        )
        self.entity_name = entity_name
        self.entity_id = entity_id
        self.expected_version = expected_version
        self.actual_version = actual_version


class DomainValidationError(SilentraDomainError):
    """Raised when domain constraints or query parameters are invalid."""
    def __init__(self, message: str):
        super().__init__(message, code="VALIDATION_ERROR")
