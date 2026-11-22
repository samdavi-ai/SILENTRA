"""
SILENTRA — IoT Device & Sensor Domain Service
"""
import uuid
from typing import Tuple, List, Optional
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import EntityNotFoundError
from app.models.device import Device, SensorAssignment
from app.schemas.enums import SensorType
from app.repositories.device_repository import DeviceRepository, SensorAssignmentRepository


class DeviceService:
    """
    Business service governing physical microcontrollers and sensor pin mappings.
    
    Guarantees:
    - Truthful connection status (preserves OFFLINE for uncommissioned prototypes).
    - No fabricated telemetry, RSSI, heap, or IP assignments.
    """

    def __init__(self, session: AsyncSession):
        self.session = session
        self.device_repo = DeviceRepository(session)
        self.sensor_repo = SensorAssignmentRepository(session)

    async def list_devices(self, limit: int = 50, offset: int = 0) -> Tuple[List[Device], int]:
        devices = list(await self.device_repo.list_all(limit=limit, offset=offset))
        total = await self.device_repo.count()
        return devices, total

    async def get_device_by_id(self, device_id: uuid.UUID) -> Device:
        device = await self.device_repo.get_with_sensors(device_id)
        if not device:
            raise EntityNotFoundError("Device", device_id)
        return device

    async def list_assignments_for_device(self, device_id: uuid.UUID) -> List[SensorAssignment]:
        device = await self.device_repo.get_by_id(device_id)
        if not device:
            raise EntityNotFoundError("Device", device_id)
        return list(await self.sensor_repo.list_by_device(device_id))

    async def list_sensor_assignments(
        self,
        device_id: Optional[uuid.UUID] = None,
        sensor_type: Optional[SensorType] = None,
        limit: int = 100,
        offset: int = 0,
    ) -> Tuple[List[SensorAssignment], int]:
        assignments = list(await self.sensor_repo.list_filtered(
            device_id=device_id,
            sensor_type=sensor_type,
            limit=limit,
            offset=offset,
        ))
        total = await self.sensor_repo.count_filtered(
            device_id=device_id,
            sensor_type=sensor_type,
        )
        return assignments, total
