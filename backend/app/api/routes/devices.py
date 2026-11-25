"""
SILENTRA — IoT Device & Sensor Assignment REST Endpoints

Provides:
- Device inventory & mounted pin inspection (protected by Permission.DEVICE_VIEW).
- Administrative device provisioning, token rotation, and credential revocation
  (protected by Permission.DEVICE_PROVISION and Permission.DEVICE_REVOKE).
- Invariance: Bench prototype ESP32-DEV-PROTOTYPE-01 is permanently prohibited from provisioning.
"""
from datetime import datetime
import uuid
from typing import Optional, List
from fastapi import APIRouter, Depends, HTTPException, Query, Path, Request, status
from pydantic import BaseModel, Field

from app.core.config import settings
from app.core.rbac import require_permission, Permission
from app.core.rate_limit import rate_limit
from app.core.audit import log_security_event
from app.api.deps import get_device_service, get_provisioning_service
from app.api.deps_auth import OperatorContext
from app.schemas.common import PaginatedResponse, PaginationMeta
from app.schemas.device import DeviceRead, DeviceDetail, SensorAssignmentRead
from app.schemas.enums import SensorType
from app.services.device_service import DeviceService
from app.services.device_provisioning_service import DeviceProvisioningService, DeviceProvisioningResult

router = APIRouter(tags=["Devices & Sensors"])


class ProvisionDeviceRequest(BaseModel):
    assigned_seats: Optional[List[str]] = Field(default=None, description="Mapped seat codes")
    assigned_gates: Optional[List[str]] = Field(default=None, description="Mapped gate identifiers")
    assigned_zones: Optional[List[str]] = Field(default=None, description="Mapped acoustic zone codes")


class RevokeDeviceRequest(BaseModel):
    reason: str = Field(default="Administrative Revocation", description="Revocation justification")


class DeviceProvisioningResponse(BaseModel):
    device_code: str
    username: str
    plaintext_token: str
    lifecycle_status: str
    issued_at: datetime
    instructions: str


@router.get(
    "/devices",
    response_model=PaginatedResponse[DeviceRead],
    dependencies=[Depends(require_permission(Permission.DEVICE_VIEW))],
)
async def list_devices(
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    service: DeviceService = Depends(get_device_service),
):
    """
    Retrieve configured IoT controllers.
    
    Truthfulness Guarantee:
    - Seeded bench prototypes accurately report OFFLINE until live MQTT handshake.
    - Zero fabricated IP, RSSI, heap, or last-seen timestamps.
    """
    devices, total = await service.list_devices(limit=limit, offset=offset)
    return PaginatedResponse(
        items=[DeviceRead.model_validate(d) for d in devices],
        meta=PaginationMeta(
            total_count=total,
            limit=limit,
            offset=offset,
            has_more=(offset + len(devices) < total),
        ),
    )


@router.get(
    "/devices/{device_id}",
    response_model=DeviceDetail,
    dependencies=[Depends(require_permission(Permission.DEVICE_VIEW))],
)
async def get_device(
    device_id: uuid.UUID = Path(..., description="Target device UUID"),
    service: DeviceService = Depends(get_device_service),
):
    """Retrieve device identity and its mounted sensor pin assignments."""
    device = await service.get_device_by_id(device_id)
    return DeviceDetail.model_validate(device)


@router.get(
    "/devices/{device_id}/assignments",
    response_model=List[SensorAssignmentRead],
    dependencies=[Depends(require_permission(Permission.DEVICE_VIEW))],
)
async def list_device_assignments(
    device_id: uuid.UUID = Path(..., description="Target device UUID"),
    service: DeviceService = Depends(get_device_service),
):
    """Retrieve pin/channel mappings for a specific physical device."""
    assignments = await service.list_assignments_for_device(device_id)
    return [SensorAssignmentRead.model_validate(a) for a in assignments]


@router.get(
    "/sensor-assignments",
    response_model=PaginatedResponse[SensorAssignmentRead],
    dependencies=[Depends(require_permission(Permission.DEVICE_VIEW))],
)
async def list_sensor_assignments(
    device_id: Optional[uuid.UUID] = Query(default=None, description="Filter by device UUID"),
    sensor_type: Optional[SensorType] = Query(default=None, description="Filter by sensor type"),
    limit: int = Query(default=100, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    service: DeviceService = Depends(get_device_service),
):
    """Retrieve decoupled hardware pin assignments to seats, zones, and entry gates."""
    assignments, total = await service.list_sensor_assignments(
        device_id=device_id,
        sensor_type=sensor_type,
        limit=limit,
        offset=offset,
    )
    return PaginatedResponse(
        items=[SensorAssignmentRead.model_validate(a) for a in assignments],
        meta=PaginationMeta(
            total_count=total,
            limit=limit,
            offset=offset,
            has_more=(offset + len(assignments) < total),
        ),
    )


# ==============================================================================
# ADMINISTRATIVE PROVISIONING & CREDENTIAL LIFECYCLE ENDPOINTS
# ==============================================================================

@router.post(
    "/devices/{device_code}/provision",
    response_model=DeviceProvisioningResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Provision device credentials (Admin only)",
    dependencies=[
        Depends(require_permission(Permission.DEVICE_PROVISION)),
        Depends(rate_limit(limit=10, window_seconds=60)),
    ],
)
async def provision_device(
    device_code: str = Path(..., description="Target device identity code"),
    req: Optional[ProvisionDeviceRequest] = None,
    operator: OperatorContext = Depends(require_permission(Permission.DEVICE_PROVISION)),
    prov_service: DeviceProvisioningService = Depends(get_provisioning_service),
    request: Request = None,
):
    """
    Binds a cryptographically secure token to a device identity.
    Plaintext token is returned exactly once and never stored in the database.
    """
    if device_code == settings.PROTOTYPE_DEVICE_ID:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={
                "code": "PROTOTYPE_IMMUTABLE",
                "message": f"Hardware prototype '{settings.PROTOTYPE_DEVICE_ID}' is pinned to OFFLINE / UNCOMMISSIONED and cannot be provisioned via API.",
            },
        )

    assigned_seats = req.assigned_seats if req else None
    assigned_gates = req.assigned_gates if req else None
    assigned_zones = req.assigned_zones if req else None

    try:
        result = prov_service.provision_device(
            device_code=device_code,
            assigned_seats=assigned_seats,
            assigned_gates=assigned_gates,
            assigned_zones=assigned_zones,
        )
    except Exception as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc))

    log_security_event(
        event_type="DEVICE_PROVISIONED",
        action="provision_device",
        outcome="SUCCESS",
        actor=operator.email or operator.operator_name,
        resource=f"device:{device_code}",
        details={"device_code": device_code, "username": result.username},
        request=request,
    )

    return DeviceProvisioningResponse(
        device_code=result.device_code,
        username=result.username,
        plaintext_token=result.plaintext_token,
        lifecycle_status=result.lifecycle_status.value,
        issued_at=result.issued_at,
        instructions=result.instructions,
    )


@router.post(
    "/devices/{device_code}/revoke",
    status_code=status.HTTP_200_OK,
    summary="Revoke device credentials immediately (Admin only)",
    dependencies=[Depends(require_permission(Permission.DEVICE_REVOKE))],
)
async def revoke_device(
    device_code: str = Path(..., description="Target device identity code"),
    req: Optional[RevokeDeviceRequest] = None,
    operator: OperatorContext = Depends(require_permission(Permission.DEVICE_REVOKE)),
    prov_service: DeviceProvisioningService = Depends(get_provisioning_service),
    request: Request = None,
):
    """
    Immediately revokes a device's credentials, prohibiting any subsequent MQTT broker connections.
    """
    reason = req.reason if req else "Administrative Revocation"
    try:
        prov_service.revoke_device(device_code=device_code, reason=reason)
    except Exception as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc))

    log_security_event(
        event_type="DEVICE_REVOKED",
        action="revoke_device",
        outcome="SUCCESS",
        actor=operator.email or operator.operator_name,
        resource=f"device:{device_code}",
        details={"device_code": device_code, "reason": reason},
        request=request,
    )

    return {"status": "REVOKED", "device_code": device_code, "message": "Device revoked successfully."}


@router.post(
    "/devices/{device_code}/reprovision",
    response_model=DeviceProvisioningResponse,
    status_code=status.HTTP_200_OK,
    summary="Rotate credentials for a revoked device (Admin only)",
    dependencies=[
        Depends(require_permission(Permission.DEVICE_PROVISION)),
        Depends(rate_limit(limit=10, window_seconds=60)),
    ],
)
async def reprovision_device(
    device_code: str = Path(..., description="Target device identity code"),
    operator: OperatorContext = Depends(require_permission(Permission.DEVICE_PROVISION)),
    prov_service: DeviceProvisioningService = Depends(get_provisioning_service),
    request: Request = None,
):
    """
    Rotates credentials for a device, invalidating previous tokens and issuing a new token.
    """
    if device_code == settings.PROTOTYPE_DEVICE_ID:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"code": "PROTOTYPE_IMMUTABLE", "message": "Prototype device cannot be reprovisioned."},
        )

    try:
        result = prov_service.reprovision_device(device_code=device_code)
    except Exception as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc))

    log_security_event(
        event_type="DEVICE_TOKEN_ROTATED",
        action="reprovision_device",
        outcome="SUCCESS",
        actor=operator.email or operator.operator_name,
        resource=f"device:{device_code}",
        details={"device_code": device_code, "username": result.username},
        request=request,
    )

    return DeviceProvisioningResponse(
        device_code=result.device_code,
        username=result.username,
        plaintext_token=result.plaintext_token,
        lifecycle_status=result.lifecycle_status.value,
        issued_at=result.issued_at,
        instructions=result.instructions,
    )
