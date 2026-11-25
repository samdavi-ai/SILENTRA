"""
SILENTRA — Dependency Injection Providers
"""
from fastapi import Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db
from app.services.facility_service import FacilityService
from app.services.seat_service import SeatService
from app.services.device_service import DeviceService
from app.services.occupancy_service import OccupancyService
from app.services.acoustic_service import AcousticService
from app.services.alert_service import AlertService
from app.services.dashboard_service import DashboardService
from app.services.device_provisioning_service import DeviceProvisioningService

_global_provisioning_service = DeviceProvisioningService()


def get_provisioning_service() -> DeviceProvisioningService:
    return _global_provisioning_service


def get_facility_service(session: AsyncSession = Depends(get_db)) -> FacilityService:
    return FacilityService(session)


def get_seat_service(session: AsyncSession = Depends(get_db)) -> SeatService:
    return SeatService(session)


def get_device_service(session: AsyncSession = Depends(get_db)) -> DeviceService:
    return DeviceService(session)


def get_occupancy_service(session: AsyncSession = Depends(get_db)) -> OccupancyService:
    return OccupancyService(session)


def get_acoustic_service(session: AsyncSession = Depends(get_db)) -> AcousticService:
    return AcousticService(session)


def get_alert_service(session: AsyncSession = Depends(get_db)) -> AlertService:
    return AlertService(session)


def get_dashboard_service(session: AsyncSession = Depends(get_db)) -> DashboardService:
    return DashboardService(session)
