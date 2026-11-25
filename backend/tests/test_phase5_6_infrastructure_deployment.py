"""
SILENTRA — Phase 5.6: Production Infrastructure, Deployment & Runtime Verification Test Suite

Validates:
1. Dockerfile security standards (non-root unprivileged users, multi-stage builds, healthchecks).
2. Docker Compose architecture (network isolation, resource limits, port security).
3. NGINX reverse-proxy, SPA routing, and HTTP security header compliance.
4. Distributed rate limiting (Redis sorted-set sliding window, graceful in-memory degradation, fail-closed auth).
5. Multi-instance Outbox claiming concurrency & stale claim recovery.
6. Production configuration guards & credential redaction.
"""
import asyncio
from datetime import datetime, timedelta, timezone
import os
from pathlib import Path
import re
import time
from typing import Any, Dict, List
import uuid
from unittest.mock import AsyncMock, MagicMock, patch
import pytest
import yaml
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core.config import Settings
from app.core.rate_limit import DistributedRateLimiter, SlidingWindowRateLimiter
from app.db.base import Base
from app.models.outbox import OutboxEvent
from app.realtime.outbox_dispatcher import OutboxDispatcher


REPO_ROOT = Path(__file__).resolve().parent.parent.parent


@pytest.fixture
async def db_session_factory():
    """Provides an isolated in-memory SQLite database session factory for outbox tests."""
    engine = create_async_engine("sqlite+aiosqlite:///:memory:", echo=False)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    session_factory = async_sessionmaker(bind=engine, expire_on_commit=False, class_=AsyncSession)
    yield session_factory
    await engine.dispose()


class TestDockerfileStandards:
    """Verifies Dockerfile syntax, multi-stage builds, and non-root execution policies."""

    def test_backend_dockerfile_security(self):
        dockerfile_path = REPO_ROOT / "backend" / "Dockerfile"
        assert dockerfile_path.exists(), "backend/Dockerfile must exist"
        content = dockerfile_path.read_text(encoding="utf-8")

        # Multi-stage build check
        assert "FROM python:3.12-slim AS builder" in content
        assert "FROM python:3.12-slim AS runner" in content

        # Non-root unprivileged user check (UID 10001)
        assert "groupadd -g 10001 silentra" in content
        assert "useradd -u 10001" in content
        assert "USER 10001" in content

        # Healthcheck check
        assert "HEALTHCHECK" in content
        assert "EXPOSE 8000" in content

    def test_frontend_dockerfile_security(self):
        dockerfile_path = REPO_ROOT / "frontend" / "Dockerfile"
        assert dockerfile_path.exists(), "frontend/Dockerfile must exist"
        content = dockerfile_path.read_text(encoding="utf-8")

        # Multi-stage check: node builder -> unprivileged nginx runner
        assert "FROM node:22-alpine AS builder" in content
        assert "FROM nginxinc/nginx-unprivileged:alpine AS runner" in content

        # Unprivileged port 8080 and healthcheck
        assert "EXPOSE 8080" in content
        assert "HEALTHCHECK" in content
        assert "/healthz" in content

    def test_dockerignore_coverage(self):
        for ignore_file in [REPO_ROOT / ".dockerignore", REPO_ROOT / "backend" / ".dockerignore", REPO_ROOT / "frontend" / ".dockerignore"]:
            assert ignore_file.exists(), f"{ignore_file} must exist"
            content = ignore_file.read_text(encoding="utf-8")
            assert ".git" in content or "node_modules" in content or ".venv" in content


class TestDockerComposeArchitecture:
    """Validates Docker Compose production configuration, network isolation, and resource quotas."""

    def test_production_compose_file_structure(self):
        compose_path = REPO_ROOT / "docker-compose.prod.yml"
        assert compose_path.exists(), "docker-compose.prod.yml must exist"

        with open(compose_path, "r", encoding="utf-8") as f:
            cfg = yaml.safe_load(f)

        assert "services" in cfg
        services = cfg["services"]

        # Core required production services
        for svc_name in ["db", "redis", "mqtt", "backend", "frontend"]:
            assert svc_name in services, f"Service {svc_name} must be defined in production compose"

        # Production database isolation: db MUST NOT expose host ports
        assert "ports" not in services["db"], "PostgreSQL db must NOT have host-mapped ports in production"

        # Production redis isolation: redis MUST NOT expose host ports
        assert "ports" not in services["redis"], "Redis must NOT have host-mapped ports in production"

        # Backend isolation: backend MUST NOT expose host ports (accessed via frontend reverse proxy)
        assert "ports" not in services["backend"], "Backend must NOT have host-mapped ports in production"

        # Frontend exposes port 80/443
        assert "ports" in services["frontend"]

        # Internal network isolation check
        networks = cfg.get("networks", {})
        assert "silentra_backend_net" in networks
        assert networks["silentra_backend_net"].get("internal") is True, "silentra_backend_net must be internal: true"

        # Healthcheck and resource limits validation
        for sname, sdef in services.items():
            assert "healthcheck" in sdef, f"Service {sname} must define a healthcheck"
            assert "deploy" in sdef and "resources" in sdef["deploy"], f"Service {sname} must define resource limits"

    def test_development_compose_file_validity(self):
        compose_path = REPO_ROOT / "docker-compose.yml"
        assert compose_path.exists(), "docker-compose.yml must exist"

        with open(compose_path, "r", encoding="utf-8") as f:
            cfg = yaml.safe_load(f)

        assert "services" in cfg
        assert "frontend" in cfg["services"]
        assert cfg["services"]["frontend"]["build"]["context"] == "./frontend"


class TestNginxReverseProxyCompliance:
    """Validates NGINX configuration for SPA routing, WebSocket proxying, and security headers."""

    def test_nginx_configuration_directives(self):
        nginx_conf_path = REPO_ROOT / "frontend" / "nginx.conf"
        assert nginx_conf_path.exists(), "frontend/nginx.conf must exist"
        content = nginx_conf_path.read_text(encoding="utf-8")

        # Unprivileged port
        assert "listen 8080;" in content

        # Security Headers
        assert 'add_header X-Frame-Options "DENY"' in content
        assert 'add_header X-Content-Type-Options "nosniff"' in content
        assert 'add_header Referrer-Policy "strict-origin-when-cross-origin"' in content
        assert "Content-Security-Policy" in content

        # SPA Routing
        assert "try_files $uri $uri/ /index.html;" in content

        # API Proxy & WebSocket Support
        assert "proxy_pass http://backend:8000;" in content
        assert "proxy_set_header Upgrade $http_upgrade;" in content
        assert "proxy_set_header Connection $connection_upgrade;" in content

        # Health check endpoint
        assert "location /healthz" in content


class TestDistributedRateLimiting:
    """Tests in-memory sliding window, Redis integration, and fail-closed degradation."""

    def test_in_memory_sliding_window_exhaustion(self):
        limiter = SlidingWindowRateLimiter(default_limit=3, default_window_seconds=10)
        key = "test-client-1"

        # First 3 requests allowed
        allowed1, rem1, retry1 = limiter.check_rate_limit(key)
        assert allowed1 is True
        assert rem1 == 2
        assert retry1 == 0

        allowed2, rem2, retry2 = limiter.check_rate_limit(key)
        assert allowed2 is True
        assert rem2 == 1

        allowed3, rem3, retry3 = limiter.check_rate_limit(key)
        assert allowed3 is True
        assert rem3 == 0

        # 4th request rejected
        allowed4, rem4, retry4 = limiter.check_rate_limit(key)
        assert allowed4 is False
        assert rem4 == 0
        assert retry4 > 0

        # Reset clears bucket
        limiter.reset(key)
        allowed5, rem5, _ = limiter.check_rate_limit(key)
        assert allowed5 is True
        assert rem5 == 2

    @pytest.mark.asyncio
    async def test_redis_rate_limiter_mocked_success(self):
        limiter = DistributedRateLimiter(
            default_limit=5,
            default_window_seconds=60,
            redis_url="redis://fake-redis:6379/0",
        )

        mock_redis = MagicMock()
        mock_pipeline = MagicMock()
        mock_pipeline.execute = AsyncMock(return_value=[0, 2, [(b"oldest", time.time() - 10)]])
        mock_redis.pipeline.return_value = mock_pipeline
        limiter._redis_client = mock_redis

        allowed, remaining, retry_after = await limiter.check_rate_limit_async(
            key="test-user-ip",
            limit=5,
            window_seconds=60,
        )

        assert allowed is True
        assert remaining == 2
        assert retry_after == 0

    @pytest.mark.asyncio
    async def test_redis_rate_limiter_graceful_fallback_to_in_memory(self):
        limiter = DistributedRateLimiter(
            default_limit=2,
            default_window_seconds=30,
            redis_url="redis://fake-redis:6379/0",
        )

        mock_redis = MagicMock()
        mock_pipeline = MagicMock()
        mock_pipeline.execute = AsyncMock(side_effect=ConnectionError("Redis server unreachable"))
        mock_redis.pipeline.return_value = mock_pipeline
        limiter._redis_client = mock_redis

        # Fallback to in-memory should succeed gracefully without exception
        allowed, remaining, retry_after = await limiter.check_rate_limit_async(
            key="fallback-client",
            limit=2,
            window_seconds=30,
            fail_closed=False,
        )

        assert allowed is True
        assert remaining == 1

    @pytest.mark.asyncio
    async def test_redis_rate_limiter_fail_closed_on_sensitive_auth(self):
        limiter = DistributedRateLimiter(
            default_limit=2,
            default_window_seconds=30,
            redis_url="redis://fake-redis:6379/0",
        )

        mock_redis = MagicMock()
        mock_pipeline = MagicMock()
        mock_pipeline.execute = AsyncMock(side_effect=ConnectionError("Redis server unreachable"))
        mock_redis.pipeline.return_value = mock_pipeline
        limiter._redis_client = mock_redis

        # Fail-closed=True halts requests when Redis is down
        allowed, remaining, retry_after = await limiter.check_rate_limit_async(
            key="sensitive-auth-call",
            limit=2,
            window_seconds=30,
            fail_closed=True,
        )

        assert allowed is False
        assert remaining == 0
        assert retry_after == 30


class TestMultiInstanceOutboxClaiming:
    """Validates multi-instance concurrency semantics, mutual exclusion, and claim recovery."""

    @pytest.mark.asyncio
    async def test_concurrent_dispatchers_claim_without_duplication(self, db_session_factory):
        # Insert 4 pending test outbox events
        now_utc = datetime.now(timezone.utc)
        async with db_session_factory() as session:
            for i in range(4):
                event = OutboxEvent(
                    event_id=f"evt-multi-{i}-{uuid.uuid4().hex[:8]}",
                    event_type="test.occupancy.updated",
                    schema_version="1.0.0",
                    entity_type="seat",
                    entity_id=f"seat-multi-{i}",
                    payload={"seat_id": f"seat-multi-{i}", "status": "OCCUPIED"},
                    publication_status="PENDING",
                    occurred_at=now_utc,
                )
                session.add(event)
            await session.commit()

        dispatcher_a = OutboxDispatcher(session_factory=db_session_factory, instance_id="dispatcher-alpha", batch_size=2)
        dispatcher_b = OutboxDispatcher(session_factory=db_session_factory, instance_id="dispatcher-beta", batch_size=2)

        # Dispatch batch from Alpha
        dispatched_a = await dispatcher_a.dispatch_pending(limit=2)
        assert dispatched_a == 2

        # Dispatch batch from Beta
        dispatched_b = await dispatcher_b.dispatch_pending(limit=2)
        assert dispatched_b == 2

        # Verify all 4 dispatched, no remaining pending
        dispatched_c = await dispatcher_a.dispatch_pending(limit=2)
        assert dispatched_c == 0

    @pytest.mark.asyncio
    async def test_stale_claim_recovery_reclaims_dead_worker_events(self, db_session_factory):
        now_utc = datetime.now(timezone.utc)
        # Event claimed 120 seconds ago by a dead worker
        stale_time = now_utc - timedelta(seconds=120)

        async with db_session_factory() as session:
            stale_event = OutboxEvent(
                event_id=f"evt-stale-{uuid.uuid4().hex[:8]}",
                event_type="test.noise.alert",
                schema_version="1.0.0",
                entity_type="device",
                entity_id="ESP32-STALE-01",
                payload={"decibels": 75.0},
                publication_status="CLAIMED",
                claimed_by="dead-worker-999",
                claimed_at=stale_time,
                occurred_at=stale_time,
                retry_count=1,
                max_retries=5,
            )
            session.add(stale_event)
            await session.commit()

        dispatcher = OutboxDispatcher(session_factory=db_session_factory, instance_id="recovering-dispatcher", claim_timeout_seconds=60.0)

        recovered = await dispatcher.recover_stale_claims()
        assert recovered == 1

        # Verify event transitioned to FAILED with incremented retry count
        async with db_session_factory() as session:
            res = await session.get(OutboxEvent, stale_event.id)
            assert res.publication_status == "FAILED"
            assert res.retry_count == 2
            assert res.claimed_by is None
            assert res.claimed_at is None
            assert "Claim timeout" in res.last_error


class TestProductionConfigurationGuards:
    """Verifies fail-closed constraints on production security keys and credentials."""

    def test_production_fails_on_default_or_short_secret(self):
        # Default key must fail in production
        with pytest.raises(ValueError, match="Production security failure"):
            Settings(
                ENVIRONMENT="production",
                SECRET_KEY="silentra_dev_secret_key_change_in_production_min32chars",
            )

        # Short key (< 32 chars) must fail in production
        with pytest.raises(ValueError, match="Production security failure"):
            Settings(
                ENVIRONMENT="production",
                SECRET_KEY="short_production_secret_key",
            )

    def test_production_accepts_strong_secret_key(self):
        strong_key = "a" * 32
        settings = Settings(
            ENVIRONMENT="production",
            SECRET_KEY=strong_key,
        )
        assert settings.ENVIRONMENT == "production"
        assert settings.SECRET_KEY == strong_key

    def test_database_url_redaction_masks_credentials(self):
        settings = Settings(
            DATABASE_URL="postgresql+asyncpg://admin:super_secret_pw123@prod-db.internal:5432/silentra_prod",
            USE_SQLITE_FALLBACK=False,
        )
        safe_url = settings.safe_database_url
        assert "super_secret_pw123" not in safe_url
        assert ":***@" in safe_url
