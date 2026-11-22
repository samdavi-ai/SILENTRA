"""
SILENTRA — IoT Device & Sensor Assignment Repositories
"""
import uuid
from datetime import datetime, timezone
from typing import Optional, Sequence
from sqlalchemy import select, update, func
from sqlalchemy.orm import selectinload
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.device import Device, SensorAssignment
from app.schemas.enums import DeviceStatus, SensorType
from app.repositories.base import BaseRepository


class DeviceRepository(BaseRepository[Device]):
    """Repository managing physical microcontrollers, health telemetry, and heartbeats."""

    def __init__(self, session: AsyncSession):
        super().__init__(Device, session)

    async def get_by_code(self, device_code: str) -> Optional[Device]:
        result = await self.session.execute(
            select(Device).where(Device.device_code == device_code)
        )
        return result.scalar_one_or_none()

    async def get_by_mac(self, mac_address: str) -> Optional[Device]:
        result = await self.session.execute(
            select(Device).where(Device.mac_address == mac_address)
        )
        return result.scalar_one_or_none()

    async def get_with_sensors(self, device_id: uuid.UUID) -> Optional[Device]:
        result = await self.session.execute(
            select(Device)
            .options(selectinload(Device.sensors))
            .where(Device.id == device_id)
        )
        return result.scalar_one_or_none()

    async def record_heartbeat(
        self,
        device_code: str,
        ip_address: Optional[str] = None,
        wifi_rssi_dbm: Optional[int] = None,
        free_heap_bytes: Optional[int] = None,
        uptime_seconds: Optional[int] = None,
    ) -> bool:
        """Update live device heartbeat telemetry."""
        now = datetime.now(timezone.utc)
        values = {
            "last_seen_at": now,
            "status": DeviceStatus.ONLINE,
        }
        if ip_address:
            values["ip_address"] = ip_address
        if wifi_rssi_dbm is not None:
            values["wifi_rssi_dbm"] = wifi_rssi_dbm
        if free_heap_bytes is not None:
            values["free_heap_bytes"] = free_heap_bytes
        if uptime_seconds is not None:
            values["uptime_seconds"] = uptime_seconds

        result = await self.session.execute(
            update(Device)
            .where(Device.device_code == device_code)
            .values(**values)
        )
        await self.session.flush()
        return result.rowcount > 0


class SensorAssignmentRepository(BaseRepository[SensorAssignment]):
    """Repository mapping hardware channels and GPIO pins to monitored seats/zones."""

    def __init__(self, session: AsyncSession):
        super().__init__(SensorAssignment, session)

    async def list_by_device(self, device_id: uuid.UUID) -> Sequence[SensorAssignment]:
        result = await self.session.execute(
            select(SensorAssignment)
            .where(SensorAssignment.device_id == device_id)
            .order_by(SensorAssignment.channel_or_pin)
        )
        return result.scalars().all()

    async def get_assignment_for_seat(self, seat_id: uuid.UUID) -> Optional[SensorAssignment]:
        result = await self.session.execute(
            select(SensorAssignment).where(
                SensorAssignment.target_seat_id == seat_id,
                SensorAssignment.is_active == True,
            )
        )
        return result.scalar_one_or_none()

    async def list_filtered(
        self,
        device_id: Optional[uuid.UUID] = None,
        sensor_type: Optional[SensorType] = None,
        limit: int = 100,
        offset: int = 0,
    ) -> Sequence[SensorAssignment]:
        query = select(SensorAssignment)
        if device_id:
            query = query.where(SensorAssignment.device_id == device_id)
        if sensor_type:
            query = query.where(SensorAssignment.sensor_type == sensor_type)
        result = await self.session.execute(query.order_by(SensorAssignment.channel_or_pin).limit(limit).offset(offset))
        return result.scalars().all()

    async def count_filtered(
        self,
        device_id: Optional[uuid.UUID] = None,
        sensor_type: Optional[SensorType] = None,
    ) -> int:
        query = select(func.count(SensorAssignment.id))
        if device_id:
            query = query.where(SensorAssignment.device_id == device_id)
        if sensor_type:
            query = query.where(SensorAssignment.sensor_type == sensor_type)
        result = await self.session.execute(query)
        return result.scalar() or 0
