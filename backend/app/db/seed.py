"""
SILENTRA — Deterministic & Idempotent Database Seeder

Seeds the canonical library configuration:
- Floors: L1 Ground Floor, L2 Silent Research, L3 Periodicals
- Zones for L1: ZN-01A (Quiet), ZN-01B (General), ZN-01C (Collaborative)
- Prototype ESP32 hardware device (OFFLINE standby, uncommissioned, no fake IP or telemetry)
- 24 L1 Seats:
    - 2 Hardware-designated seats (FL01-ZNA-S001, FL01-ZNA-S002)
    - 22 DEMO seats (FL01-ZNA-S003 through FL01-ZNA-S024)
- Sensor pin assignments for prototype hardware (clearly marked as prototype/uncalibrated)
- Default librarian staff user (cryptographically hashed with scrypt, strictly guarded in production)
"""
import os
import uuid
from typing import Dict, Any
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.logging import get_logger
from app.core.security import get_password_hash
from app.models.user import User
from app.models.facility import Floor, Zone
from app.models.seat import Seat
from app.models.device import Device, SensorAssignment
from app.schemas.enums import (
    DataOrigin,
    DeviceStatus,
    SeatStatus,
    SeatType,
    SensorType,
    UserRole,
    ZoneType,
)

logger = get_logger("db.seed")


async def seed_database(session: AsyncSession) -> Dict[str, int]:
    """
    Executes idempotent database seeding.
    Safe to execute repeatedly: skips existing entities by natural unique keys.
    Returns counts of newly created records.
    """
    created_counts = {
        "users": 0,
        "floors": 0,
        "zones": 0,
        "devices": 0,
        "seats": 0,
        "sensor_assignments": 0,
    }

    # 1. Seed Staff / Administrator User
    is_production = settings.ENVIRONMENT.lower() == "production"

    if is_production:
        admin_password = os.environ.get("SILENTRA_ADMIN_PASSWORD")
        if not admin_password:
            logger.warning(
                "Production environment active: Default development librarian account seeding is "
                "prohibited without an explicit SILENTRA_ADMIN_PASSWORD environment variable. Skipping user seed."
            )
        else:
            admin_email = os.environ.get("SILENTRA_ADMIN_EMAIL", "admin@silentra.org")
            existing_admin = (await session.execute(
                select(User).where(User.email == admin_email)
            )).scalar_one_or_none()

            if not existing_admin:
                user = User(
                    email=admin_email,
                    hashed_password=get_password_hash(admin_password),
                    full_name=os.environ.get("SILENTRA_ADMIN_NAME", "System Administrator"),
                    role=UserRole.ADMIN,
                    is_active=True,
                )
                session.add(user)
                created_counts["users"] += 1
    else:
        # Development / Testing environment: seed deterministic accounts across all 4 RBAC roles
        dev_users = [
            ("admin@silentra.local", os.environ.get("DEV_ADMIN_PASSWORD", "silentra_admin_dev_password"), "System Administrator", UserRole.ADMIN),
            ("librarian@silentra.local", os.environ.get("DEV_LIBRARIAN_PASSWORD", "silentra_dev_password_insecure"), "Lead Librarian", UserRole.LIBRARIAN),
            ("operator@silentra.local", os.environ.get("DEV_OPERATOR_PASSWORD", "silentra_operator_dev_password"), "Shift Operator", UserRole.OPERATOR),
            ("viewer@silentra.local", os.environ.get("DEV_VIEWER_PASSWORD", "silentra_viewer_dev_password"), "Guest Viewer", UserRole.VIEWER),
        ]
        for email, pwd, name, role in dev_users:
            existing_user = (await session.execute(
                select(User).where(User.email == email)
            )).scalar_one_or_none()

            if not existing_user:
                user = User(
                    email=email,
                    hashed_password=get_password_hash(pwd),
                    full_name=name,
                    role=role,
                    is_active=True,
                )
                session.add(user)
                created_counts["users"] += 1

    # 2. Seed Floors
    floor_configs = [
        {"floor_number": 1, "name": "L1 Ground Floor - Main Stacks", "width_meters": 36.0, "length_meters": 24.0, "max_capacity": 150},
        {"floor_number": 2, "name": "L2 Silent Research", "width_meters": 36.0, "length_meters": 24.0, "max_capacity": 100},
        {"floor_number": 3, "name": "L3 Periodicals & Archives", "width_meters": 36.0, "length_meters": 24.0, "max_capacity": 80},
    ]

    floors_by_num: Dict[int, Floor] = {}
    for fc in floor_configs:
        existing_floor = (await session.execute(
            select(Floor).where(Floor.floor_number == fc["floor_number"])
        )).scalar_one_or_none()

        if not existing_floor:
            floor = Floor(**fc, is_active=True)
            session.add(floor)
            await session.flush()
            floors_by_num[fc["floor_number"]] = floor
            created_counts["floors"] += 1
        else:
            floors_by_num[fc["floor_number"]] = existing_floor

    floor_1 = floors_by_num[1]

    # 3. Seed Floor 1 Zones
    zone_configs = [
        {"zone_code": "ZN-01A", "name": "Quiet Study Carrels", "zone_type": ZoneType.QUIET, "noise_threshold_db": 55.0, "capacity": 12},
        {"zone_code": "ZN-01B", "name": "Central Reading Hall", "zone_type": ZoneType.GENERAL, "noise_threshold_db": 65.0, "capacity": 16},
        {"zone_code": "ZN-01C", "name": "Collaborative Commons", "zone_type": ZoneType.COLLABORATIVE, "noise_threshold_db": 70.0, "capacity": 20},
    ]

    zones_by_code: Dict[str, Zone] = {}
    for zc in zone_configs:
        existing_zone = (await session.execute(
            select(Zone).where(
                Zone.floor_id == floor_1.id,
                Zone.zone_code == zc["zone_code"],
            )
        )).scalar_one_or_none()

        if not existing_zone:
            zone = Zone(floor_id=floor_1.id, **zc)
            session.add(zone)
            await session.flush()
            zones_by_code[zc["zone_code"]] = zone
            created_counts["zones"] += 1
        else:
            zones_by_code[zc["zone_code"]] = existing_zone

    zone_a = zones_by_code["ZN-01A"]
    zone_b = zones_by_code["ZN-01B"]
    zone_c = zones_by_code["ZN-01C"]

    # 4. Seed Prototype Hardware Device (Honest Standby Record)
    device_code = "ESP32-DEV-PROTOTYPE-01"
    existing_device = (await session.execute(
        select(Device).where(Device.device_code == device_code)
    )).scalar_one_or_none()

    if not existing_device:
        device = Device(
            device_code=device_code,
            mac_address="AA:BB:CC:DD:EE:01",
            ip_address=None,  # No DHCP address claimed before physical network connection
            firmware_version="1.0.0-dev",
            floor_id=floor_1.id,
            status=DeviceStatus.OFFLINE,
            last_seen_at=None,
            wifi_rssi_dbm=None,
            free_heap_bytes=None,
            uptime_seconds=None,
        )
        session.add(device)
        await session.flush()
        prototype_device = device
        created_counts["devices"] += 1
    else:
        prototype_device = existing_device

    # 5. Seed 24 Floor 1 Seats (2 Hardware, 22 DEMO)
    # Zone A: Seats 1 to 8 (S001, S002 are HARDWARE)
    # Zone B: Seats 9 to 16 (DEMO)
    # Zone C: Seats 17 to 24 (DEMO)
    seats_by_code: Dict[str, Seat] = {}
    for idx in range(1, 25):
        seat_code = f"FL01-ZNA-S{idx:03d}" if idx <= 8 else (
            f"FL01-ZNB-S{idx:03d}" if idx <= 16 else f"FL01-ZNC-S{idx:03d}"
        )
        zone_target = zone_a if idx <= 8 else (zone_b if idx <= 16 else zone_c)
        is_hardware = idx in [1, 2]

        existing_seat = (await session.execute(
            select(Seat).where(
                Seat.floor_id == floor_1.id,
                Seat.seat_code == seat_code,
            )
        )).scalar_one_or_none()

        if not existing_seat:
            col = (idx - 1) % 6
            row = (idx - 1) // 6
            seat = Seat(
                floor_id=floor_1.id,
                zone_id=zone_target.id,
                seat_code=seat_code,
                coord_x=round(4.0 + col * 4.5, 2),
                coord_y=round(4.0 + row * 4.5, 2),
                rotation_deg=0.0,
                seat_type=SeatType.DESK_CHAIR,
                has_power_outlet=(idx % 2 == 1),
                status=SeatStatus.AVAILABLE,
                is_monitored_by_hardware=is_hardware,
                is_simulated=not is_hardware,
                data_origin=DataOrigin.HARDWARE if is_hardware else DataOrigin.DEMO,
            )
            session.add(seat)
            await session.flush()
            seats_by_code[seat_code] = seat
            created_counts["seats"] += 1
        else:
            seats_by_code[seat_code] = existing_seat

    # 6. Seed Sensor Assignments for Prototype Device (Explicit Prototype/Standby Semantics)
    assignments = [
        {"channel_or_pin": "GPIO_14", "sensor_type": SensorType.MICROSWITCH, "target_seat_id": seats_by_code["FL01-ZNA-S001"].id, "desc": "Seat 1 KW11-3Z Microswitch (Prototype Bench)"},
        {"channel_or_pin": "GPIO_27", "sensor_type": SensorType.MICROSWITCH, "target_seat_id": seats_by_code["FL01-ZNA-S002"].id, "desc": "Seat 2 KW11-3Z Microswitch (Prototype Bench)"},
        {"channel_or_pin": "GPIO_32", "sensor_type": SensorType.BREAKBEAM, "target_floor_id": floor_1.id, "desc": "Main Portal Entry Gate Beam A (Prototype Bench)"},
        {"channel_or_pin": "GPIO_33", "sensor_type": SensorType.BREAKBEAM, "target_floor_id": floor_1.id, "desc": "Main Portal Exit Gate Beam B (Prototype Bench)"},
        {"channel_or_pin": "I2S_PORT0", "sensor_type": SensorType.I2S_MIC, "target_zone_id": zone_a.id, "desc": "Zone A INMP441 Microphone (Uncalibrated Standby)"},
    ]

    for sa in assignments:
        existing_sa = (await session.execute(
            select(SensorAssignment).where(
                SensorAssignment.device_id == prototype_device.id,
                SensorAssignment.channel_or_pin == sa["channel_or_pin"],
            )
        )).scalar_one_or_none()

        if not existing_sa:
            assignment = SensorAssignment(
                device_id=prototype_device.id,
                channel_or_pin=sa["channel_or_pin"],
                sensor_type=sa["sensor_type"],
                target_seat_id=sa.get("target_seat_id"),
                target_zone_id=sa.get("target_zone_id"),
                target_floor_id=sa.get("target_floor_id"),
                physical_location_desc=sa["desc"],
                is_active=True,
            )
            session.add(assignment)
            created_counts["sensor_assignments"] += 1

    await session.commit()
    return created_counts
