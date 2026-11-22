"""
SILENTRA — Phase 5.0 Backend Foundation & Infrastructure Tests

Verifies:
1. Application process health probe (/api/v1/health)
2. Database readiness probe (/api/v1/health/ready) - success (200) & failure (503)
3. MQTT broker connectivity probe (/api/v1/health/mqtt) - success (200) & failure (503)
4. Truthful decoupled reporting (running app != ready DB or MQTT)
5. Direct async database connection probing with real SQLite engine
6. Direct socket probing for MQTT connection checker
7. Configuration management, CORS parsing, SQLite fallback logic
8. Global exception handler & error response structure
9. Legacy backwards compatibility (/api/v1/system/health)
"""
import asyncio
import pytest
from unittest.mock import patch
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import create_async_engine

from app.main import app
from app.core.config import Settings, AppMode
from app.db.session import check_database_connection
from app.mqtt.client import check_mqtt_connection


@pytest.mark.asyncio
async def test_root_endpoint(client: AsyncClient):
    """Verify root endpoint returns API metadata."""
    response = await client.get("/")
    assert response.status_code == 200
    data = response.json()
    assert data["name"] == "SILENTRA"
    assert data["api_v1"] == "/api/v1"
    assert "version" in data


@pytest.mark.asyncio
async def test_application_health_endpoint(client: AsyncClient):
    """Verify application process health probe returns 200 and truthful process metadata."""
    response = await client.get("/api/v1/health")
    assert response.status_code == 200
    data = response.json()
    assert data["status"] == "healthy"
    assert data["app_name"] == "SILENTRA"
    assert data["environment"] in ["development", "production", "test"]
    assert "uptime_seconds" in data
    assert data["uptime_seconds"] >= 0


@pytest.mark.asyncio
async def test_legacy_system_health_endpoint(client: AsyncClient):
    """Verify backwards-compatibility alias /api/v1/system/health works."""
    response = await client.get("/api/v1/system/health")
    assert response.status_code == 200
    data = response.json()
    assert data["status"] == "healthy"
    assert data["app_name"] == "SILENTRA"
    assert "app_mode" in data
    assert "sqlite_fallback" in data


@pytest.mark.asyncio
async def test_db_readiness_probe_success(client: AsyncClient):
    """Verify DB readiness returns 200 and latency when database probe succeeds."""
    mock_db_result = (
        True,
        {
            "connected": True,
            "dialect": "postgresql",
            "database": "silentra_db",
            "latency_ms": 1.45,
        },
    )
    with patch("app.api.routes.health.check_database_connection", return_value=mock_db_result):
        response = await client.get("/api/v1/health/ready")
        assert response.status_code == 200
        data = response.json()
        assert data["status"] == "ready"
        assert data["database"]["connected"] is True
        assert data["database"]["dialect"] == "postgresql"
        assert data["database"]["latency_ms"] == 1.45


@pytest.mark.asyncio
async def test_db_readiness_probe_failure(client: AsyncClient):
    """Verify DB readiness returns 503 when database probe fails and masks credentials."""
    mock_db_result = (
        False,
        {
            "connected": False,
            "dialect": "postgresql",
            "error": "Database unreachable: connection to server at localhost:5432 failed",
        },
    )
    with patch("app.api.routes.health.check_database_connection", return_value=mock_db_result):
        response = await client.get("/api/v1/health/ready")
        assert response.status_code == 503
        data = response.json()
        assert data["status"] == "unhealthy"
        assert data["database"]["connected"] is False
        assert "unreachable" in data["database"]["error"]
        # Ensure password is not leaked in error payload
        assert "password" not in data["database"]["error"]


@pytest.mark.asyncio
async def test_mqtt_probe_success(client: AsyncClient):
    """Verify MQTT probe returns 200 when Mosquitto responds."""
    mock_mqtt_result = (
        True,
        {
            "connected": True,
            "broker": "localhost:1883",
            "latency_ms": 0.85,
        },
    )
    with patch("app.api.routes.health.check_mqtt_connection", return_value=mock_mqtt_result):
        response = await client.get("/api/v1/health/mqtt")
        assert response.status_code == 200
        data = response.json()
        assert data["status"] == "ready"
        assert data["mqtt"]["connected"] is True
        assert data["mqtt"]["broker"] == "localhost:1883"
        assert data["mqtt"]["latency_ms"] == 0.85


@pytest.mark.asyncio
async def test_mqtt_probe_failure(client: AsyncClient):
    """Verify MQTT probe returns 503 when broker is unreachable."""
    mock_mqtt_result = (
        False,
        {
            "connected": False,
            "broker": "localhost:1883",
            "error": "Broker unreachable: [WinError 10061] No connection could be made",
        },
    )
    with patch("app.api.routes.health.check_mqtt_connection", return_value=mock_mqtt_result):
        response = await client.get("/api/v1/health/mqtt")
        assert response.status_code == 503
        data = response.json()
        assert data["status"] == "unhealthy"
        assert data["mqtt"]["connected"] is False
        assert "unreachable" in data["mqtt"]["error"]


@pytest.mark.asyncio
async def test_truthful_decoupled_reporting(client: AsyncClient):
    """
    Critical requirement: Process health (/api/v1/health) must NEVER imply DB or MQTT readiness.
    When DB and MQTT are completely down, /api/v1/health remains 200 OK while ready probes return 503.
    """
    with patch("app.api.routes.health.check_database_connection", return_value=(False, {"connected": False, "error": "Down"})):
        with patch("app.api.routes.health.check_mqtt_connection", return_value=(False, {"connected": False, "error": "Down"})):
            # 1. Process health is still 200 (app server is running)
            health_res = await client.get("/api/v1/health")
            assert health_res.status_code == 200
            assert health_res.json()["status"] == "healthy"

            # 2. Database readiness truthfully reports 503
            db_res = await client.get("/api/v1/health/ready")
            assert db_res.status_code == 503
            assert db_res.json()["status"] == "unhealthy"

            # 3. MQTT reachability truthfully reports 503
            mqtt_res = await client.get("/api/v1/health/mqtt")
            assert mqtt_res.status_code == 503
            assert mqtt_res.json()["status"] == "unhealthy"


@pytest.mark.asyncio
async def test_direct_database_probe_with_sqlite():
    """Verify check_database_connection directly against an active async SQLite engine."""
    sqlite_engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    is_connected, details = await check_database_connection(target_engine=sqlite_engine)
    await sqlite_engine.dispose()

    assert is_connected is True
    assert details["connected"] is True
    assert details["dialect"] == "sqlite"
    assert "latency_ms" in details
    assert details["latency_ms"] >= 0


@pytest.mark.asyncio
async def test_direct_mqtt_probe_with_local_socket():
    """Verify check_mqtt_connection with a live ephemeral TCP socket listener."""
    async def dummy_handler(reader, writer):
        writer.close()
        await writer.wait_closed()

    server = await asyncio.start_server(dummy_handler, "127.0.0.1", 0)
    port = server.sockets[0].getsockname()[1]

    async with server:
        is_connected, details = await check_mqtt_connection(host="127.0.0.1", port=port)
        assert is_connected is True
        assert details["connected"] is True
        assert details["broker"] == f"127.0.0.1:{port}"
        assert "latency_ms" in details


@pytest.mark.asyncio
async def test_direct_mqtt_probe_unreachable():
    """Verify check_mqtt_connection against an unused port returns False with clean error."""
    is_connected, details = await check_mqtt_connection(host="127.0.0.1", port=65431, timeout_seconds=0.5)
    assert is_connected is False
    assert details["connected"] is False
    assert "unreachable" in details["error"].lower() or "refused" in details["error"].lower() or "timed out" in details["error"].lower()


def test_settings_cors_and_fallback_configuration():
    """Verify Settings parses CORS strings and properly selects effective_db_url."""
    # Test JSON string parsing for CORS
    s1 = Settings(
        BACKEND_CORS_ORIGINS='["http://alpha:5173", "http://beta:3000"]',
        USE_SQLITE_FALLBACK=True,
        DATABASE_URL="postgresql+asyncpg://user:pass@localhost:5432/db",
    )
    assert s1.BACKEND_CORS_ORIGINS == ["http://alpha:5173", "http://beta:3000"]
    # Fallback enabled with postgres url returns sqlite url
    assert s1.effective_db_url == s1.SQLITE_DB_URL

    # Test comma-separated string parsing for CORS
    s2 = Settings(
        BACKEND_CORS_ORIGINS="http://alpha:5173, http://gamma:8080",
        USE_SQLITE_FALLBACK=False,
        DATABASE_URL="postgresql+asyncpg://user:pass@localhost:5432/db",
    )
    assert s2.BACKEND_CORS_ORIGINS == ["http://alpha:5173", "http://gamma:8080"]
    # Fallback disabled returns postgres url
    assert s2.effective_db_url == "postgresql+asyncpg://user:pass@localhost:5432/db"


@pytest.mark.asyncio
async def test_cors_headers_handling(client: AsyncClient):
    """Verify CORS middleware headers on preflight OPTIONS and GET."""
    headers = {
        "Origin": "http://localhost:5173",
        "Access-Control-Request-Method": "GET",
    }
    response = await client.options("/api/v1/health", headers=headers)
    assert response.status_code == 200
    assert response.headers.get("access-control-allow-origin") == "http://localhost:5173"


@pytest.mark.asyncio
async def test_global_exception_handler(client: AsyncClient):
    """Verify unhandled exceptions trigger 500 error handler with sanitized JSON."""
    with patch("app.api.routes.health.check_database_connection", side_effect=RuntimeError("Unexpected unhandled DB crash")):
        response = await client.get("/api/v1/health/ready")
        assert response.status_code == 500
        data = response.json()
        assert data["status"] == "error"
        assert "Internal server error occurred." in data["message"]
        assert data["path"] == "/api/v1/health/ready"


def test_settings_secret_masking():
    """Verify that sensitive secrets are masked in repr(Settings) and safe_database_url."""
    s = Settings(
        SECRET_KEY="ultra_secret_key_1234567890_min32chars",
        POSTGRES_PASSWORD="super_secret_pg_password",
        MQTT_PASSWORD="super_secret_mqtt_password",
        DATABASE_URL="postgresql+asyncpg://admin:super_secret_pg_password@dbserver:5432/production_db",
        USE_SQLITE_FALLBACK=False,
    )
    settings_repr = repr(s)
    # Ensure raw secrets do not appear in string representation
    assert "ultra_secret_key_1234567890" not in settings_repr
    assert "super_secret_pg_password" not in settings_repr
    assert "super_secret_mqtt_password" not in settings_repr

    # Verify safe_database_url masks password
    safe_url = s.safe_database_url
    assert "super_secret_pg_password" not in safe_url
    assert "admin:***@dbserver:5432" in safe_url
