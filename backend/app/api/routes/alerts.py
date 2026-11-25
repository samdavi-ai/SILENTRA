"""
SILENTRA — Alert & Alert Lifecycle Management REST Endpoints
"""
import uuid
from typing import Optional, List
from fastapi import APIRouter, Depends, Query, Path, status

from app.api.deps import get_alert_service
from app.api.deps_auth import get_current_operator, OperatorContext
from app.core.rbac import require_permission, Permission
from app.schemas.common import PaginatedResponse, PaginationMeta
from app.schemas.alert import (
    AlertRead,
    AlertDetail,
    AlertTransitionRead,
    AlertAcknowledgeRequest,
    AlertResolveRequest,
    AlertSummaryResponse,
)
from app.schemas.enums import (
    AcousticDataOrigin,
    AlertLifecycleStatus,
    AlertSeverity,
)
from app.services.alert_service import AlertService

router = APIRouter(tags=["Alerts"], dependencies=[Depends(require_permission(Permission.ALERT_VIEW))])


@router.get("/alerts", response_model=PaginatedResponse[AlertRead])
async def list_alerts(
    floor_id: Optional[uuid.UUID] = Query(default=None, description="Filter by floor UUID"),
    zone_id: Optional[uuid.UUID] = Query(default=None, description="Filter by zone UUID"),
    severity: Optional[AlertSeverity] = Query(default=None, description="Filter by WARNING or CRITICAL"),
    lifecycle_status: Optional[AlertLifecycleStatus] = Query(default=None, description="Filter by status"),
    data_origin: Optional[AcousticDataOrigin] = Query(default=None, description="Filter by data origin"),
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    service: AlertService = Depends(get_alert_service),
):
    """
    Query canonical alert incidents across the library facility.
    
    Guarantees:
    - Stable event_id identity preserved across escalation and recovery.
    - Transitions are logged to alert_transitions audit table.
    """
    alerts, total = await service.list_alerts(
        floor_id=floor_id,
        zone_id=zone_id,
        severity=severity,
        lifecycle_status=lifecycle_status,
        data_origin=data_origin,
        limit=limit,
        offset=offset,
    )
    return PaginatedResponse(
        items=[AlertRead.model_validate(a) for a in alerts],
        meta=PaginationMeta(
            total_count=total,
            limit=limit,
            offset=offset,
            has_more=(offset + len(alerts) < total),
        ),
    )


@router.get("/alerts/summary", response_model=AlertSummaryResponse)
async def get_alert_summary(
    floor_id: Optional[uuid.UUID] = Query(default=None, description="Filter summary by floor UUID"),
    zone_id: Optional[uuid.UUID] = Query(default=None, description="Filter summary by zone UUID"),
    service: AlertService = Depends(get_alert_service),
):
    """Retrieve aggregated counts of active, acknowledged, and resolved alerts."""
    return await service.get_alert_summary(floor_id=floor_id, zone_id=zone_id)


@router.get("/alerts/{alert_id}", response_model=AlertDetail)
async def get_alert(
    alert_id: uuid.UUID = Path(..., description="Target alert UUID"),
    service: AlertService = Depends(get_alert_service),
):
    """Retrieve single alert with its full auditable transition history."""
    alert = await service.get_alert_by_id(alert_id)
    return AlertDetail.model_validate(alert)


@router.get("/alerts/{alert_id}/transitions", response_model=List[AlertTransitionRead])
async def list_alert_transitions(
    alert_id: uuid.UUID = Path(..., description="Target alert UUID"),
    service: AlertService = Depends(get_alert_service),
):
    """Retrieve immutable transition audit log records for an alert incident."""
    transitions = await service.get_alert_transitions(alert_id)
    return [AlertTransitionRead.model_validate(t) for t in transitions]


@router.post("/alerts/{alert_id}/acknowledge", response_model=AlertRead)
async def acknowledge_alert(
    payload: AlertAcknowledgeRequest,
    alert_id: uuid.UUID = Path(..., description="Target alert UUID"),
    operator: OperatorContext = Depends(require_permission(Permission.ALERT_ACKNOWLEDGE)),
    service: AlertService = Depends(get_alert_service),
):
    """
    Operator acknowledges an active alert breach.
    
    Guarantees:
    - Advances acknowledgement_status to ACKNOWLEDGED.
    - Operator identity is enforced from authentication boundary (payload spoofing ignored).
    - Appends an immutable AlertTransition audit record atomically.
    - Active monitoring is NOT interrupted (hysteresis recovery still required to resolve).
    - Optimistic concurrency control via expected_version check (returns HTTP 409 on conflict).
    """
    updated = await service.acknowledge_alert(
        alert_id=alert_id,
        operator=operator,
        notes=payload.notes,
        expected_version=payload.expected_version,
    )
    return AlertRead.model_validate(updated)


@router.post("/alerts/{alert_id}/resolve", response_model=AlertRead)
async def resolve_alert(
    payload: AlertResolveRequest,
    alert_id: uuid.UUID = Path(..., description="Target alert UUID"),
    operator: OperatorContext = Depends(require_permission(Permission.ALERT_RESOLVE)),
    service: AlertService = Depends(get_alert_service),
):
    """
    Marks an alert as resolved and archives it to historical log.
    
    Guarantees:
    - Rejects already resolved alerts with HTTP 409 Conflict.
    - Operator identity is enforced from authentication boundary.
    - Appends an immutable AlertTransition audit record atomically.
    - Optimistic concurrency control via expected_version check.
    """
    updated = await service.resolve_alert(
        alert_id=alert_id,
        operator=operator,
        notes=payload.notes,
        expected_version=payload.expected_version,
    )
    return AlertRead.model_validate(updated)
