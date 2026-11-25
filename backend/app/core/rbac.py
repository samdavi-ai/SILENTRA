"""
SILENTRA — Centralized Role-Based Access Control (RBAC) System

Defines discrete permissions, role-to-permission mappings, and FastAPI dependency
guards enforcing the default-deny security principle across all protected resources.
"""
from enum import Enum
from typing import Callable, Dict, List, Set, Optional, Union
from fastapi import HTTPException, status, Depends

from app.schemas.enums import UserRole
from app.api.deps_auth import OperatorContext, get_current_operator


class Permission(str, Enum):
    # System Configuration & User Management
    CONFIG_MANAGE = "config:manage"
    USER_MANAGE = "user:manage"
    
    # IoT Device Management
    DEVICE_PROVISION = "device:provision"
    DEVICE_REVOKE = "device:revoke"
    DEVICE_VIEW = "device:view"
    
    # Facility & Floor Layouts
    FACILITY_MANAGE = "facility:manage"
    FACILITY_VIEW = "facility:view"
    
    # Seats & Allocations
    SEAT_ALLOCATE = "seat:allocate"
    SEAT_VIEW = "seat:view"
    
    # Occupancy & Gates
    OCCUPANCY_VIEW = "occupancy:view"
    OCCUPANCY_MANAGE = "occupancy:manage"
    
    # Acoustic Monitoring & Alerts
    ALERT_ACKNOWLEDGE = "alert:acknowledge"
    ALERT_RESOLVE = "alert:resolve"
    ALERT_VIEW = "alert:view"
    
    # Analytics & Reports
    REPORT_VIEW = "report:view"
    REPORT_EXPORT = "report:export"
    AUDIT_VIEW = "audit:view"


# Role-to-Permissions Mapping Matrix
ROLE_PERMISSIONS: Dict[UserRole, Set[Permission]] = {
    # 1. System Administrator: full unconstrained permissions
    UserRole.ADMIN: set(Permission),
    
    # 2. Librarian / Facility Manager: operations, seat allocations, alert resolution, reporting
    UserRole.LIBRARIAN: {
        Permission.DEVICE_VIEW,
        Permission.FACILITY_MANAGE,
        Permission.FACILITY_VIEW,
        Permission.SEAT_ALLOCATE,
        Permission.SEAT_VIEW,
        Permission.OCCUPANCY_VIEW,
        Permission.ALERT_ACKNOWLEDGE,
        Permission.ALERT_RESOLVE,
        Permission.ALERT_VIEW,
        Permission.REPORT_VIEW,
        Permission.REPORT_EXPORT,
        Permission.AUDIT_VIEW,
    },
    
    # 3. Operator: monitor device & seat status, acknowledge alerts
    UserRole.OPERATOR: {
        Permission.DEVICE_VIEW,
        Permission.FACILITY_VIEW,
        Permission.SEAT_VIEW,
        Permission.OCCUPANCY_VIEW,
        Permission.ALERT_ACKNOWLEDGE,
        Permission.ALERT_VIEW,
        Permission.REPORT_VIEW,
    },
    
    # 4. Read-Only Viewer: authorized dashboards and reports; cannot mutate
    UserRole.VIEWER: {
        Permission.DEVICE_VIEW,
        Permission.FACILITY_VIEW,
        Permission.SEAT_VIEW,
        Permission.OCCUPANCY_VIEW,
        Permission.ALERT_VIEW,
        Permission.REPORT_VIEW,
    },
}


def normalize_role(role_str: str) -> Optional[UserRole]:
    """Normalizes a raw string or enum value to a canonical UserRole."""
    if not role_str:
        return None
    cleaned = role_str.upper().strip()
    # Map synonyms
    if cleaned in ("ADMINISTRATOR", "SYSADMIN", "SUPERADMIN"):
        cleaned = "ADMIN"
    elif cleaned in ("FACILITY_MANAGER", "STAFF"):
        cleaned = "LIBRARIAN"
    elif cleaned in ("READ_ONLY", "READONLY", "STUDENT"):
        cleaned = "VIEWER"
    try:
        return UserRole(cleaned)
    except ValueError:
        return None


def has_permission(role: Union[UserRole, str], permission: Permission) -> bool:
    """Evaluates whether the specified role possesses the required permission."""
    user_role = normalize_role(str(role))
    if not user_role:
        return False
    allowed = ROLE_PERMISSIONS.get(user_role, set())
    return permission in allowed


def require_permission(permission: Permission) -> Callable:
    """
    FastAPI dependency factory enforcing that the authenticated operator possesses
    the specified discrete permission. Rejects unauthorized access with HTTP 403 Forbidden.
    """
    async def _permission_dependency(
        operator: OperatorContext = Depends(get_current_operator),
    ) -> OperatorContext:
        if not has_permission(operator.role, permission):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail={
                    "code": "INSUFFICIENT_PERMISSIONS",
                    "message": f"Action requires permission '{permission.value}'. Role '{operator.role}' is not authorized.",
                    "required_permission": permission.value,
                    "operator_role": operator.role,
                },
            )
        return operator

    return _permission_dependency


def require_role(allowed_roles: List[UserRole]) -> Callable:
    """
    FastAPI dependency factory enforcing that the operator belongs to one of the specified roles.
    """
    async def _role_dependency(
        operator: OperatorContext = Depends(get_current_operator),
    ) -> OperatorContext:
        user_role = normalize_role(operator.role)
        if not user_role or user_role not in allowed_roles:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail={
                    "code": "INSUFFICIENT_ROLE",
                    "message": f"Action requires one of roles: {[r.value for r in allowed_roles]}. Got '{operator.role}'.",
                },
            )
        return operator

    return _role_dependency
