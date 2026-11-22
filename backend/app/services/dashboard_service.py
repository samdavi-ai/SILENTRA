"""
SILENTRA — Facility Dashboard Domain Service
"""
import uuid
from typing import Optional
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import EntityNotFoundError
from app.schemas.enums import DeviceStatus, SeatStatus
from app.schemas.facility import FloorRead, ZoneRead
from app.schemas.acoustic import ZoneAcousticStatus, NoiseReadingRead
from app.schemas.dashboard import (
    DashboardOverviewResponse,
    FloorDashboardResponse,
    ZoneDashboardResponse,
)
from app.repositories.facility_repository import FloorRepository, ZoneRepository
from app.repositories.seat_repository import SeatRepository
from app.repositories.device_repository import DeviceRepository
from app.repositories.event_repository import EntryExitEventRepository
from app.repositories.noise_repository import NoiseReadingRepository
from app.repositories.alert_repository import AlertRepository


class DashboardService:
    """
    Business service aggregating library operational metrics for real-time dashboards.
    
    Invariants:
    - Queries persistent records directly without N+1 loops.
    - Zero/empty datasets produce honest mathematical results.
    - Does NOT fabricate sensor connectivity or readings.
    """

    def __init__(self, session: AsyncSession):
        self.session = session
        self.floor_repo = FloorRepository(session)
        self.zone_repo = ZoneRepository(session)
        self.seat_repo = SeatRepository(session)
        self.device_repo = DeviceRepository(session)
        self.entry_exit_repo = EntryExitEventRepository(session)
        self.noise_repo = NoiseReadingRepository(session)
        self.alert_repo = AlertRepository(session)

    async def get_overview(self) -> DashboardOverviewResponse:
        floors = await self.floor_repo.list_all(limit=100)
        floors_count = len(floors)
        zones_count = await self.zone_repo.count()

        seats = await self.seat_repo.list_all(limit=1000)
        total_seats = len(seats)
        hw_seats = sum(1 for s in seats if s.is_monitored_by_hardware)
        demo_seats = sum(1 for s in seats if not s.is_monitored_by_hardware)
        occupied_seats = sum(1 for s in seats if s.status == SeatStatus.OCCUPIED)
        available_seats = sum(1 for s in seats if s.status == SeatStatus.AVAILABLE)
        seat_util_pct = round((occupied_seats / total_seats * 100), 1) if total_seats > 0 else 0.0

        live_headcount = await self.entry_exit_repo.get_live_headcount(None)
        total_cap = sum(f.max_capacity for f in floors)
        headcount_util_pct = round((live_headcount / total_cap * 100), 1) if total_cap > 0 else 0.0

        alert_summary = await self.alert_repo.get_summary()
        active_alerts_total = alert_summary["total_active_alerts"]
        warning_alerts = alert_summary["warning_alerts_count"]
        critical_alerts = alert_summary["critical_alerts_count"]

        devices = await self.device_repo.list_all(limit=100)
        devices_configured = len(devices)
        devices_online = sum(1 for d in devices if d.status == DeviceStatus.ONLINE)

        readings_recorded = await self.noise_repo.count()

        return DashboardOverviewResponse(
            floors_count=floors_count,
            zones_count=zones_count,
            total_seats=total_seats,
            hardware_seats=hw_seats,
            demo_seats=demo_seats,
            occupied_seats=occupied_seats,
            available_seats=available_seats,
            seat_utilization_rate_pct=seat_util_pct,
            live_headcount=live_headcount,
            total_library_capacity=total_cap,
            headcount_utilization_pct=headcount_util_pct,
            active_alerts_total=active_alerts_total,
            warning_alerts=warning_alerts,
            critical_alerts=critical_alerts,
            devices_configured=devices_configured,
            devices_online=devices_online,
            acoustic_readings_recorded=readings_recorded,
        )

    async def get_floor_dashboard(self, floor_id: uuid.UUID) -> FloorDashboardResponse:
        floor = await self.floor_repo.get_with_zones(floor_id)
        if not floor:
            raise EntityNotFoundError("Floor", floor_id)

        zones = list(await self.zone_repo.list_by_floor(floor_id))
        seats = await self.seat_repo.list_by_floor(floor_id)
        total_seats = len(seats)
        occupied_seats = sum(1 for s in seats if s.status == SeatStatus.OCCUPIED)
        available_seats = sum(1 for s in seats if s.status == SeatStatus.AVAILABLE)
        seat_occ_pct = round((occupied_seats / total_seats * 100), 1) if total_seats > 0 else 0.0

        live_headcount = await self.entry_exit_repo.get_live_headcount(floor_id)
        headcount_pct = round((live_headcount / floor.max_capacity * 100), 1) if floor.max_capacity > 0 else 0.0

        alert_summary = await self.alert_repo.get_summary(floor_id=floor_id)
        active_alerts = alert_summary["total_active_alerts"]

        return FloorDashboardResponse(
            floor=FloorRead.model_validate(floor),
            zones_count=len(zones),
            total_seats=total_seats,
            occupied_seats=occupied_seats,
            available_seats=available_seats,
            seat_occupancy_pct=seat_occ_pct,
            live_headcount=live_headcount,
            floor_capacity=floor.max_capacity,
            headcount_pct=headcount_pct,
            active_alerts_count=active_alerts,
            zones=[ZoneRead.model_validate(z) for z in zones],
        )

    async def get_zone_dashboard(self, zone_id: uuid.UUID) -> ZoneDashboardResponse:
        zone = await self.zone_repo.get_by_id(zone_id)
        if not zone:
            raise EntityNotFoundError("Zone", zone_id)

        seats = await self.seat_repo.list_by_zone(zone_id)
        total_seats = len(seats)
        occupied_seats = sum(1 for s in seats if s.status == SeatStatus.OCCUPIED)
        available_seats = sum(1 for s in seats if s.status == SeatStatus.AVAILABLE)
        seat_occ_pct = round((occupied_seats / total_seats * 100), 1) if total_seats > 0 else 0.0

        latest = await self.noise_repo.get_latest_by_zone(zone_id)
        is_violating = latest.is_exceeded if latest else False

        alert_summary = await self.alert_repo.get_summary(zone_id=zone_id)
        active_alerts = alert_summary["total_active_alerts"]

        return ZoneDashboardResponse(
            zone=ZoneRead.model_validate(zone),
            total_seats=total_seats,
            occupied_seats=occupied_seats,
            available_seats=available_seats,
            seat_occupancy_pct=seat_occ_pct,
            acoustic_status=ZoneAcousticStatus(
                zone_id=zone.id,
                zone_code=zone.zone_code,
                zone_name=zone.name,
                threshold_db=zone.noise_threshold_db,
                current_reading=NoiseReadingRead.model_validate(latest) if latest else None,
                is_violating=is_violating,
                data_origin=latest.data_origin.value if latest else None,
                calibration_status=latest.calibration_status.value if latest else None,
            ),
            active_alerts_count=active_alerts,
        )
