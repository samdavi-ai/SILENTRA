"""
SILENTRA — Root API v1 Router
"""
from fastapi import APIRouter
from app.api.routes import (
    health,
    auth,
    facilities,
    seats,
    devices,
    occupancy,
    acoustics,
    alerts,
    dashboard,
    websocket,
    sse,
)

api_router = APIRouter()

# Mount all business domain route modules
api_router.include_router(health.router)
api_router.include_router(auth.router)
api_router.include_router(facilities.router)
api_router.include_router(seats.router)
api_router.include_router(devices.router)
api_router.include_router(occupancy.router)
api_router.include_router(acoustics.router)
api_router.include_router(alerts.router)
api_router.include_router(dashboard.router)
api_router.include_router(websocket.router)
api_router.include_router(sse.router)
