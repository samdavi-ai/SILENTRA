"""
SILENTRA — FastAPI Application Entrypoint & Orchestration
"""
from contextlib import asynccontextmanager
from fastapi import FastAPI, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api.router import api_router
from app.core.config import settings
from app.core.logging import setup_logging, get_logger
from app.core.exceptions import (
    EntityNotFoundError,
    DomainConflictError,
    DomainValidationError,
)
from app.db.session import AsyncSessionLocal
from app.mqtt import TelemetryIngestionPipeline, MqttSubscriber
from app.realtime import OutboxDispatcher
from app.api.routes import websocket

logger = get_logger("app.main")


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Application lifespan context: initialize logging and services."""
    setup_logging()
    logger.info(
        "Starting %s v%s [Environment: %s, Mode: %s]",
        settings.APP_NAME,
        settings.APP_VERSION,
        settings.ENVIRONMENT,
        settings.APP_MODE.value,
    )

    subscriber = None
    if settings.ENABLE_MQTT_SUBSCRIBER and settings.ENVIRONMENT != "testing":
        try:
            pipeline = TelemetryIngestionPipeline(session_factory=AsyncSessionLocal)
            subscriber = MqttSubscriber(pipeline)
            app.state.mqtt_subscriber = subscriber
            await subscriber.start()
            logger.info("MQTT Telemetry Subscriber initialized on application startup.")
        except Exception as exc:
            logger.warning("Could not start MQTT Telemetry Subscriber: %s", exc)

    outbox_dispatcher = None
    if settings.ENVIRONMENT != "testing":
        try:
            outbox_dispatcher = OutboxDispatcher(session_factory=AsyncSessionLocal)
            app.state.outbox_dispatcher = outbox_dispatcher
            await outbox_dispatcher.start()
            logger.info("Outbox Dispatcher background worker started.")
        except Exception as exc:
            logger.warning("Could not start Outbox Dispatcher: %s", exc)

    yield

    if outbox_dispatcher:
        await outbox_dispatcher.stop()
    if subscriber:
        await subscriber.stop()
    logger.info("Shutting down %s...", settings.APP_NAME)


app = FastAPI(
    title=settings.APP_NAME,
    version=settings.APP_VERSION,
    description="Smart Library Intelligence & Monitoring System — Backend API Foundation",
    lifespan=lifespan,
    docs_url="/docs",
    redoc_url="/redoc",
)

# Centralized CORS Configuration
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.BACKEND_CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# Centralized Exception Handlers
@app.exception_handler(EntityNotFoundError)
async def entity_not_found_handler(request: Request, exc: EntityNotFoundError):
    return JSONResponse(
        status_code=status.HTTP_404_NOT_FOUND,
        content={
            "status": "error",
            "code": exc.code,
            "message": exc.message,
            "entity": exc.entity_name,
            "path": request.url.path,
        },
    )


@app.exception_handler(DomainConflictError)
async def domain_conflict_handler(request: Request, exc: DomainConflictError):
    return JSONResponse(
        status_code=status.HTTP_409_CONFLICT,
        content={
            "status": "error",
            "code": exc.code,
            "message": exc.message,
            "path": request.url.path,
        },
    )


@app.exception_handler(DomainValidationError)
async def domain_validation_handler(request: Request, exc: DomainValidationError):
    return JSONResponse(
        status_code=422,
        content={
            "status": "error",
            "code": exc.code,
            "message": exc.message,
            "path": request.url.path,
        },
    )


# Global Exception Handler
@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception):
    logger.error("Unhandled server exception on %s %s: %s", request.method, request.url.path, exc, exc_info=True)
    return JSONResponse(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        content={
            "status": "error",
            "code": "INTERNAL_SERVER_ERROR",
            "message": "Internal server error occurred.",
            "path": request.url.path,
        },
    )


# Root diagnostic route
@app.get("/", tags=["Root"])
async def root():
    return {
        "name": settings.APP_NAME,
        "version": settings.APP_VERSION,
        "description": "Smart Library Intelligence & Monitoring System API",
        "docs": "/docs",
        "api_v1": "/api/v1",
    }


# Mount API v1 router
app.include_router(api_router, prefix="/api/v1")

# Mount root WebSocket endpoint alias (/ws)
app.include_router(websocket.router)
