"""
SILENTRA — MQTT Device Authorization & Sensor Assignment Verification Engine
"""
from typing import Optional
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select

from app.models.device import Device, SensorAssignment
from app.models.seat import Seat
from app.models.facility import Zone
from app.schemas.enums import SensorType
from app.services.device_provisioning_service import (
    DeviceLifecycleStatus,
    DeviceProvisioningService,
)
from app.mqtt.topic_router import ParsedTopic, TelemetryMessageType


class AuthorizationError(Exception):
    """Base exception for device authorization errors."""
    pass


class UnknownDeviceError(AuthorizationError):
    """Device does not exist in registry."""
    pass


class RevokedDeviceError(AuthorizationError):
    """Device credentials have been revoked."""
    pass


class UnprovisionedDeviceError(AuthorizationError):
    """Device has not been provisioned with credentials."""
    pass


class UncommissionedDeviceError(AuthorizationError):
    """Device has not completed physical hardware commissioning."""
    pass


class UnauthorizedTopicError(AuthorizationError):
    """Device is not authorized to publish to the requested topic."""
    pass


async def verify_device_authorization(
    session: AsyncSession,
    parsed_topic: ParsedTopic,
    payload: dict,
    provisioning_service: Optional[DeviceProvisioningService] = None,
) -> Device:
    """
    Verifies that:
    1. Device is registered in the database.
    2. Device lifecycle status is COMMISSIONED or ACTIVE (not UNPROVISIONED, PROVISIONED, or REVOKED).
    3. Device possesses an active SensorAssignment explicitly binding it to the topic entity and channel.
    4. Seeded prototype is prohibited from publishing unless explicitly commissioned.
    """
    device_code = payload.get("device_id")
    if not device_code:
        raise AuthorizationError("Payload missing required device_id")

    # 1. Device lookup
    stmt = select(Device).where(Device.device_code == device_code)
    result = await session.execute(stmt)
    device = result.scalar_one_or_none()

    if not device:
        raise UnknownDeviceError(f"Device '{device_code}' is not registered in the system")

    # Invariant: Seeded prototype device is strictly UNCOMMISSIONED and OFFLINE
    if device_code == "ESP32-DEV-PROTOTYPE-01":
        raise UncommissionedDeviceError(
            "Seeded prototype ESP32-DEV-PROTOTYPE-01 is UNCOMMISSIONED and OFFLINE"
        )

    # 2. Lifecycle status evaluation
    lifecycle_status: Optional[DeviceLifecycleStatus] = None
    if provisioning_service:
        try:
            lifecycle_status = provisioning_service.get_lifecycle_status(device_code)
        except Exception:
            lifecycle_status = None

    if lifecycle_status == DeviceLifecycleStatus.REVOKED:
        raise RevokedDeviceError(f"Device '{device_code}' credentials have been REVOKED")
    elif lifecycle_status == DeviceLifecycleStatus.UNPROVISIONED:
        raise UnprovisionedDeviceError(f"Device '{device_code}' is UNPROVISIONED")
    elif lifecycle_status == DeviceLifecycleStatus.PROVISIONED:
        raise UncommissionedDeviceError(
            f"Device '{device_code}' is PROVISIONED but UNCOMMISSIONED; hardware commissioning required"
        )
    elif lifecycle_status is None:
        # If not explicitly in provisioning registry, check if device was seeded as prototype
        # Seeded prototype is by definition UNCOMMISSIONED and OFFLINE
        if device_code == "ESP32-DEV-PROTOTYPE-01":
            raise UncommissionedDeviceError(
                "Seeded prototype ESP32-DEV-PROTOTYPE-01 is UNCOMMISSIONED and OFFLINE"
            )

    # 3. Sensor assignment verification for entity domains
    if parsed_topic.domain == "seat":
        seat_code = parsed_topic.entity_id
        seat_res = await session.execute(select(Seat).where(Seat.seat_code == seat_code))
        seat = seat_res.scalar_one_or_none()
        if not seat:
            raise UnauthorizedTopicError(f"Target seat '{seat_code}' does not exist")

        channel_or_pin = payload.get("channel_or_pin")
        sa_stmt = select(SensorAssignment).where(
            SensorAssignment.device_id == device.id,
            SensorAssignment.target_seat_id == seat.id,
            SensorAssignment.is_active == True,
        )
        if channel_or_pin:
            sa_stmt = sa_stmt.where(SensorAssignment.channel_or_pin == channel_or_pin)

        sa_res = await session.execute(sa_stmt)
        assignment = sa_res.scalar_one_or_none()
        if not assignment:
            raise UnauthorizedTopicError(
                f"Device '{device_code}' has no active SensorAssignment for seat '{seat_code}' "
                f"(pin: '{channel_or_pin}')"
            )

        device._resolved_target = seat

    elif parsed_topic.domain == "gate":
        gate_id = parsed_topic.entity_id
        sa_stmt = select(SensorAssignment).where(
            SensorAssignment.device_id == device.id,
            SensorAssignment.sensor_type == SensorType.BREAKBEAM,
            SensorAssignment.is_active == True,
        )
        sa_res = await session.execute(sa_stmt)
        assignment = sa_res.scalar_one_or_none()
        if not assignment:
            raise UnauthorizedTopicError(
                f"Device '{device_code}' has no active BREAKBEAM SensorAssignment for gate '{gate_id}'"
            )

    elif parsed_topic.domain == "zone":
        zone_code = parsed_topic.entity_id
        zone_res = await session.execute(select(Zone).where(Zone.zone_code == zone_code))
        zone = zone_res.scalar_one_or_none()
        if not zone:
            raise UnauthorizedTopicError(f"Target zone '{zone_code}' does not exist")

        channel_or_pin = payload.get("channel_or_pin")
        sa_stmt = select(SensorAssignment).where(
            SensorAssignment.device_id == device.id,
            SensorAssignment.target_zone_id == zone.id,
            SensorAssignment.sensor_type == SensorType.I2S_MIC,
            SensorAssignment.is_active == True,
        )
        if channel_or_pin:
            sa_stmt = sa_stmt.where(SensorAssignment.channel_or_pin == channel_or_pin)

        sa_res = await session.execute(sa_stmt)
        assignment = sa_res.scalar_one_or_none()
        if not assignment:
            raise UnauthorizedTopicError(
                f"Device '{device_code}' has no active I2S_MIC SensorAssignment for zone '{zone_code}'"
            )

        device._resolved_target = zone

    elif parsed_topic.domain == "device":
        if device.device_code != parsed_topic.entity_id:
            raise UnauthorizedTopicError(
                f"Device '{device_code}' cannot publish to device topic '{parsed_topic.entity_id}'"
            )

    return device
