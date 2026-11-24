"""
SILENTRA — Health and Readiness Diagnostic Endpoints
"""
import time
from fastapi import APIRouter, Request, status
from fastapi.responses import JSONResponse
from app.core.config import settings
from app.db.session import check_database_connection
from app.mqtt.client import check_mqtt_connection

router = APIRouter(tags=["Health & Diagnostics"])

# Record initialization time
_START_TIME = time.time()


@router.get("/health", summary="Application Process Health")
async def get_health():
    """
    Returns application process status and uptime.
    Note: A healthy application process indicates FastAPI is running,
    but does NOT imply external service (DB, MQTT) readiness.
    """
    uptime_seconds = round(time.time() - _START_TIME, 2)
    return {
        "status": "healthy",
        "app_name": settings.APP_NAME,
        "version": settings.APP_VERSION,
        "environment": settings.ENVIRONMENT,
        "app_mode": settings.APP_MODE.value,
        "debug": settings.DEBUG,
        "uptime_seconds": uptime_seconds,
    }


@router.get("/health/ready", summary="Database Readiness Probe")
async def get_db_readiness():
    """
    Truthful PostgreSQL/Database readiness check.
    Returns HTTP 200 if database query succeeds; HTTP 503 if unreachable.
    """
    is_connected, details = await check_database_connection()
    if is_connected:
        return {
            "status": "ready",
            "database": details,
        }
    return JSONResponse(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        content={
            "status": "unhealthy",
            "database": details,
        },
    )


@router.get("/health/mqtt", summary="MQTT Broker Connectivity Probe")
async def get_mqtt_health(request: Request):
    """
    Truthful Mosquitto MQTT broker reachability and subscriber health check.
    Returns HTTP 200 if socket responds; HTTP 503 if unreachable.
    Includes active subscriber daemon and telemetry ingestion metrics if initialized.
    """
    is_connected, details = await check_mqtt_connection()
    response_data = {
        "status": "ready" if is_connected else "unhealthy",
        "mqtt": details,
    }
    if hasattr(request.app.state, "mqtt_subscriber") and request.app.state.mqtt_subscriber:
        response_data["subscriber"] = request.app.state.mqtt_subscriber.get_health_status()

    if is_connected:
        return response_data
    return JSONResponse(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        content=response_data,
    )


@router.get("/health/realtime", summary="Real-Time Streaming Health & Metrics Probe")
async def get_realtime_health(request: Request):
    """
    Returns comprehensive metrics for WebSocket/SSE connections, outbox dispatcher,
    shared broadcast transport, and outbox queue depth/retries.
    """
    from app.realtime.broadcaster import broadcaster

    metrics = broadcaster.get_metrics()
    dispatcher_status = None
    outbox_metrics = {
        "pending": 0,
        "claimed": 0,
        "failed": 0,
        "abandoned": 0,
        "published": 0,
        "oldest_pending_age_seconds": None,
    }
    instance_id = None

    if hasattr(request.app.state, "outbox_dispatcher") and request.app.state.outbox_dispatcher:
        dispatcher = request.app.state.outbox_dispatcher
        instance_id = dispatcher.instance_id
        dispatcher_status = dispatcher.get_health_status()
        outbox_metrics = await dispatcher.get_outbox_metrics()

    return {
        "status": "healthy",
        "instance_id": instance_id,
        "broadcaster": metrics,
        "dispatcher": dispatcher_status,
        "outbox": outbox_metrics,
        "outbox_pending": outbox_metrics.get("pending", 0),  # Backwards compatibility
    }


@router.get("/system/health", summary="Legacy System Health Alias")
async def get_system_health():
    """
    Backwards-compatible endpoint for existing tests and client monitors.
    """
    return {
        "status": "healthy",
        "app_name": settings.APP_NAME,
        "version": settings.APP_VERSION,
        "environment": settings.ENVIRONMENT,
        "app_mode": settings.APP_MODE.value,
        "sqlite_fallback": settings.USE_SQLITE_FALLBACK,
    }
