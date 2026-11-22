"""
SILENTRA — IoT Device & Sensor Assignment REST Endpoints
"""
import uuid
from typing import Optional, List
from fastapi import APIRouter, Depends, Query, Path

from app.api.deps import get_device_service
from app.schemas.common import PaginatedResponse, PaginationMeta
from app.schemas.device import DeviceRead, DeviceDetail, SensorAssignmentRead
from app.schemas.enums import SensorType
from app.services.device_service import DeviceService

router = APIRouter(tags=["Devices & Sensors"])


@router.get("/devices", response_model=PaginatedResponse[DeviceRead])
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


@router.get("/devices/{device_id}", response_model=DeviceDetail)
async def get_device(
    device_id: uuid.UUID = Path(..., description="Target device UUID"),
    service: DeviceService = Depends(get_device_service),
):
    """Retrieve device identity and its mounted sensor pin assignments."""
    device = await service.get_device_by_id(device_id)
    return DeviceDetail.model_validate(device)


@router.get("/devices/{device_id}/assignments", response_model=List[SensorAssignmentRead])
async def list_device_assignments(
    device_id: uuid.UUID = Path(..., description="Target device UUID"),
    service: DeviceService = Depends(get_device_service),
):
    """Retrieve pin/channel mappings for a specific physical device."""
    assignments = await service.list_assignments_for_device(device_id)
    return [SensorAssignmentRead.model_validate(a) for a in assignments]


@router.get("/sensor-assignments", response_model=PaginatedResponse[SensorAssignmentRead])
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
