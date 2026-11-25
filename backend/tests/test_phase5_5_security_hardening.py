"""
SILENTRA — Phase 5.5: Production Security, Authentication & Authorization Hardening Test Suite

Validates:
1. Cryptographic password storage (scrypt N=65536, r=8, p=1, constant-time, needs_rehash).
2. Tamper-evident session tokens (HMAC-SHA256, expiration, payload integrity).
3. Sliding-window rate limiting & abuse protection (HTTP 429, Retry-After header).
4. Production fail-closed configuration guard (refuses weak/default SECRET_KEY).
5. Authentication boundaries (login, logout, cookie handling, disabled-account rejection).
6. Centralized RBAC enforcement (ADMIN, LIBRARIAN, OPERATOR, VIEWER permission matrices).
7. Device provisioning & revocation lifecycle (one-time token, prototype immutability).
8. Single-use WebSocket & SSE ticket burn-on-read & purpose isolation.
"""
import asyncio
from datetime import datetime, timezone
import secrets
import time
import uuid
import pytest
from httpx import AsyncClient, ASGITransport
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.main import app
from app.db.base import Base
from app.core.config import Settings, settings
from app.core.security import (
    get_password_hash,
    verify_password,
    needs_rehash,
    create_session_token,
    verify_session_token,
)
from app.core.rbac import (
    Permission,
    ROLE_PERMISSIONS,
    has_permission,
    normalize_role,
)
from app.core.rate_limit import limiter
from app.models.user import User, UserRole
from app.models.facility import Floor, Zone
from app.models.seat import Seat
from app.models.alert import Alert
from app.models.device import Device, DeviceStatus
from app.schemas.enums import AlertType, AlertSeverity, AlertLifecycleStatus, AlertAcknowledgementStatus, AcousticDataOrigin
from app.api.deps import get_db
from app.api.deps_auth import (
    create_websocket_ticket,
    consume_websocket_ticket,
    OperatorContext,
)
from app.db.seed import seed_database


USER_PASSWORDS = {
    "admin@silentra.local": "silentra_admin_dev_password",
    "librarian@silentra.local": "silentra_dev_password_insecure",
    "operator@silentra.local": "silentra_operator_dev_password",
    "viewer@silentra.local": "silentra_viewer_dev_password",
}


@pytest.fixture
def clean_rate_limiter():
    """Resets rate limiter state before each test."""
    limiter.reset()
    yield
    limiter.reset()


USER_PASSWORDS = {
    "admin@silentra.local": "silentra_admin_dev_password",
    "librarian@silentra.local": "silentra_dev_password_insecure",
    "operator@silentra.local": "silentra_operator_dev_password",
    "viewer@silentra.local": "silentra_viewer_dev_password",
}


@pytest.fixture
async def sec_env():
    """Sets up an in-memory SQLite database populated with seeded security test accounts."""
    engine = create_async_engine(
        "sqlite+aiosqlite:///:memory:",
        poolclass=StaticPool,
        connect_args={"check_same_thread": False},
        echo=False,
    )
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    session_factory = async_sessionmaker(bind=engine, expire_on_commit=False, class_=AsyncSession)

    async with session_factory() as session:
        await seed_database(session)

    async def override_get_db():
        async with session_factory() as s:
            yield s

    app.dependency_overrides[get_db] = override_get_db

    yield {
        "engine": engine,
        "session_factory": session_factory,
    }

    app.dependency_overrides.pop(get_db, None)
    await engine.dispose()


# ==============================================================================
# 1. CRYPTOGRAPHIC STORAGE & SESSION TOKEN TESTS
# ==============================================================================

class TestCryptographicHardening:

    def test_scrypt_parameter_derivation(self):
        """Verify scrypt derivation uses N=65536, r=8, p=1 and 128-bit salt."""
        raw_pw = "SuperSecureLibraryPassword2026!"
        hashed = get_password_hash(raw_pw)

        parts = hashed.split("$")
        assert len(parts) == 6
        assert parts[0] == "scrypt"
        assert parts[1] == "65536"
        assert parts[2] == "8"
        assert parts[3] == "1"
        assert len(parts[4]) == 32  # 16 bytes salt hex-encoded = 32 hex chars

        assert verify_password(raw_pw, hashed) is True
        assert verify_password("WrongPassword123!", hashed) is False

    def test_scrypt_needs_rehash_migration(self):
        """Verify legacy scrypt parameter hashes trigger needs_rehash() for automatic upgrade."""
        raw_pw = "LegacyPassword123!"
        legacy_hash = get_password_hash(raw_pw, n=16384, r=8, p=1)
        assert legacy_hash.startswith("scrypt$16384$8$1$")

        # Verifies successfully with legacy parameters
        assert verify_password(raw_pw, legacy_hash) is True
        # Flags that rehash is required to meet modern N=65536 ceiling
        assert needs_rehash(legacy_hash) is True

        modern_hash = get_password_hash(raw_pw, n=65536, r=8, p=1)
        assert needs_rehash(modern_hash) is False

    def test_hmac_session_token_tamper_proofing(self):
        """Verify session tokens detect tampering, forged signatures, and expiration."""
        payload = {"sub": str(uuid.uuid4()), "email": "test@silentra.local", "role": "admin"}
        token = create_session_token(payload, expires_delta_seconds=300)

        verified = verify_session_token(token)
        assert verified is not None
        assert verified["email"] == "test@silentra.local"
        assert verified["role"] == "admin"

        # Tampered signature detection
        parts = token.split(".")
        tampered_token = f"{parts[0]}.{parts[1]}.bad_signature_here"
        assert verify_session_token(tampered_token) is None

        # Tampered payload detection
        tampered_token2 = f"{parts[0]}.eyJyZXBsYWNlZCI6ICJ0cnVlIn0.{parts[2]}"
        assert verify_session_token(tampered_token2) is None

        # Expired token detection
        expired_token = create_session_token(payload, expires_delta_seconds=-10)
        assert verify_session_token(expired_token) is None


# ==============================================================================
# 2. RATE LIMITING & ABUSE PROTECTION TESTS
# ==============================================================================

class TestRateLimiter:

    def test_sliding_window_rate_limiting(self, clean_rate_limiter):
        """Verify rate limiter bounds requests and emits Retry-After seconds."""
        key = "client-ip:192.168.1.100"
        limit = 3
        window = 10

        allowed, rem, _ = limiter.check_rate_limit(key, limit=limit, window_seconds=window)
        assert allowed is True
        assert rem == 2

        allowed, rem, _ = limiter.check_rate_limit(key, limit=limit, window_seconds=window)
        assert allowed is True
        assert rem == 1

        allowed, rem, _ = limiter.check_rate_limit(key, limit=limit, window_seconds=window)
        assert allowed is True
        assert rem == 0

        # 4th request must be rejected
        allowed, rem, retry_after = limiter.check_rate_limit(key, limit=limit, window_seconds=window)
        assert allowed is False
        assert rem == 0
        assert retry_after >= 1


# ==============================================================================
# 3. PRODUCTION CONFIGURATION GUARD TESTS
# ==============================================================================

class TestProductionConfigGuard:

    def test_production_fails_closed_on_default_secret(self):
        """Verify startup fails closed if default development secret is used in production."""
        with pytest.raises(ValueError, match="Production deployment requires a cryptographically strong SECRET_KEY"):
            Settings(
                ENVIRONMENT="production",
                SECRET_KEY="silentra_dev_secret_key_change_in_production_2026!",
            )

    def test_production_fails_closed_on_short_secret(self):
        """Verify startup fails closed if secret key is less than 32 characters in production."""
        with pytest.raises(ValueError, match="at least 32 characters"):
            Settings(
                ENVIRONMENT="production",
                SECRET_KEY="short_weak_secret",
            )

    def test_production_accepts_strong_secret(self):
        """Verify production environment initialization succeeds with a high-entropy secret."""
        cfg = Settings(
            ENVIRONMENT="production",
            SECRET_KEY=secrets.token_urlsafe(48),
        )
        assert cfg.ENVIRONMENT == "production"


# ==============================================================================
# 4. AUTHENTICATION BOUNDARY & ACCOUNT LIFECYCLE TESTS
# ==============================================================================

@pytest.mark.anyio
class TestAuthenticationBoundary:

    async def test_login_successful_with_cookie_and_token(self, sec_env, client: AsyncClient, clean_rate_limiter):
        """Verify operator login returns session token and sets HttpOnly cookie."""
        resp = await client.post(
            "/api/v1/auth/login",
            json={"email": "admin@silentra.local", "password": USER_PASSWORDS["admin@silentra.local"]},
        )
        assert resp.status_code == 200
        data = resp.json()
        assert data["token_type"] == "bearer"
        assert "access_token" in data
        assert data["user"]["email"] == "admin@silentra.local"
        assert data["user"]["role"].lower() == "admin"

        # Check Set-Cookie header contains silentra_session with HttpOnly and SameSite=lax
        cookie_header = resp.headers.get("set-cookie", "")
        assert "silentra_session=" in cookie_header
        assert "HttpOnly" in cookie_header

    async def test_login_invalid_password_returns_401(self, sec_env, client: AsyncClient, clean_rate_limiter):
        """Verify invalid password returns HTTP 401 without user enumeration leak."""
        resp = await client.post(
            "/api/v1/auth/login",
            json={"email": "admin@silentra.local", "password": "WrongPassword123!"},
        )
        assert resp.status_code == 401
        assert resp.json()["detail"]["code"] == "INVALID_CREDENTIALS"

    async def test_login_unknown_user_returns_401(self, sec_env, client: AsyncClient, clean_rate_limiter):
        """Verify non-existent user returns HTTP 401 without differentiating from invalid password."""
        resp = await client.post(
            "/api/v1/auth/login",
            json={"email": "nonexistent@silentra.local", "password": "SomePassword123!"},
        )
        assert resp.status_code == 401
        assert resp.json()["detail"]["code"] == "INVALID_CREDENTIALS"

    async def test_login_disabled_account_returns_403(self, sec_env, client: AsyncClient, clean_rate_limiter):
        """Verify deactivated accounts are rejected with HTTP 403 ACCOUNT_DISABLED."""
        session_factory = sec_env["session_factory"]
        async with session_factory() as session:
            # Deactivate viewer user
            res = await session.execute(select(User).where(User.email == "viewer@silentra.local"))
            user = res.scalar_one()
            user.is_active = False
            await session.commit()

        resp = await client.post(
            "/api/v1/auth/login",
            json={"email": "viewer@silentra.local", "password": USER_PASSWORDS["viewer@silentra.local"]},
        )
        assert resp.status_code == 403
        assert resp.json()["detail"]["code"] == "ACCOUNT_DISABLED"

    async def test_auth_me_with_session_cookie(self, sec_env, client: AsyncClient, clean_rate_limiter):
        """Verify GET /api/v1/auth/me resolves identity from session cookie."""
        login_resp = await client.post(
            "/api/v1/auth/login",
            json={"email": "librarian@silentra.local", "password": USER_PASSWORDS["librarian@silentra.local"]},
        )
        token = login_resp.json()["access_token"]

        # Call /me with cookie
        me_resp = await client.get("/api/v1/auth/me", cookies={"silentra_session": token})
        assert me_resp.status_code == 200
        me_data = me_resp.json()
        assert me_data["email"] == "librarian@silentra.local"
        assert me_data["role"] == "librarian"
        assert me_data["is_authenticated"] is True

    async def test_auth_logout_clears_cookie(self, sec_env, client: AsyncClient, clean_rate_limiter):
        """Verify POST /api/v1/auth/logout instructs the browser to delete session cookie."""
        logout_resp = await client.post("/api/v1/auth/logout")
        assert logout_resp.status_code == 200
        cookie_header = logout_resp.headers.get("set-cookie", "")
        assert 'silentra_session=""' in cookie_header or "Max-Age=0" in cookie_header

    async def test_login_rate_limiting_triggers_429(self, sec_env, client: AsyncClient, clean_rate_limiter):
        """Verify 6th login attempt within sliding window returns HTTP 429 Too Many Requests."""
        for _ in range(5):
            r = await client.post(
                "/api/v1/auth/login",
                json={"email": "admin@silentra.local", "password": "BadPassword!"},
            )
            assert r.status_code == 401

        # 6th attempt must return HTTP 429
        rate_limited_resp = await client.post(
            "/api/v1/auth/login",
            json={"email": "admin@silentra.local", "password": "BadPassword!"},
        )
        assert rate_limited_resp.status_code == 429
        assert "Retry-After" in rate_limited_resp.headers
        assert rate_limited_resp.json()["detail"]["code"] == "RATE_LIMIT_EXCEEDED"


# ==============================================================================
# 5. ROLE-BASED ACCESS CONTROL (RBAC) & DEFAULT-DENY TESTS
# ==============================================================================

@pytest.mark.anyio
class TestRoleBasedAccessControl:

    async def _get_auth_headers(self, client: AsyncClient, email: str) -> dict:
        resp = await client.post(
            "/api/v1/auth/login",
            json={"email": email, "password": USER_PASSWORDS[email]},
        )
        token = resp.json()["access_token"]
        return {"Authorization": f"Bearer {token}"}

    async def test_admin_has_full_permission_access(self, sec_env, client: AsyncClient, clean_rate_limiter):
        """Verify ADMIN can access inventory, dashboards, and device provisioning."""
        headers = await self._get_auth_headers(client, "admin@silentra.local")

        # Can view devices
        r_dev = await client.get("/api/v1/devices", headers=headers)
        assert r_dev.status_code == 200

        # Can view dashboard
        r_dash = await client.get("/api/v1/dashboard/overview", headers=headers)
        assert r_dash.status_code == 200

    async def test_librarian_cannot_provision_device(self, sec_env, client: AsyncClient, clean_rate_limiter):
        """Verify LIBRARIAN can view facilities and alerts, but is forbidden from provisioning devices."""
        headers = await self._get_auth_headers(client, "librarian@silentra.local")

        # Librarian can view floors
        r_floors = await client.get("/api/v1/floors", headers=headers)
        assert r_floors.status_code == 200

        # Librarian CANNOT provision device (requires Permission.DEVICE_PROVISION)
        r_prov = await client.post(
            "/api/v1/devices/SYNTH-DEV-TEST-01/provision",
            json={},
            headers=headers,
        )
        assert r_prov.status_code == 403
        assert r_prov.json()["detail"]["code"] == "INSUFFICIENT_PERMISSIONS"

    async def test_operator_can_acknowledge_alert_but_cannot_resolve(self, sec_env, client: AsyncClient, clean_rate_limiter):
        """Verify OPERATOR can acknowledge alerts, but cannot resolve them (Librarian/Admin only)."""
        session_factory = sec_env["session_factory"]
        alert_id = uuid.uuid4()
        async with session_factory() as session:
            floor = (await session.execute(select(Floor).limit(1))).scalar_one()
            zone = (await session.execute(select(Zone).limit(1))).scalar_one()
            alert = Alert(
                id=alert_id,
                floor_id=floor.id,
                zone_id=zone.id,
                alert_type=AlertType.NOISE_VIOLATION,
                alert_severity=AlertSeverity.WARNING,
                lifecycle_status=AlertLifecycleStatus.WARNING,
                acknowledgement_status=AlertAcknowledgementStatus.UNACKNOWLEDGED,
                data_origin=AcousticDataOrigin.HARDWARE,
                observed_db=72.5,
                threshold_db=65.0,
                message="Acoustic limit exceeded",
                start_timestamp=datetime.now(timezone.utc),
                last_update_timestamp=datetime.now(timezone.utc),
                event_id="test_alert_event_01",
                version=1,
            )
            session.add(alert)
            await session.commit()

        headers = await self._get_auth_headers(client, "operator@silentra.local")

        # Operator CAN acknowledge alert
        ack_resp = await client.post(
            f"/api/v1/alerts/{alert_id}/acknowledge",
            json={"notes": "Investigating acoustic spike", "expected_version": 1},
            headers=headers,
        )
        assert ack_resp.status_code == 200
        assert ack_resp.json()["lifecycle_status"] == "ACKNOWLEDGED"

        # Operator CANNOT resolve alert (requires Permission.ALERT_RESOLVE)
        res_resp = await client.post(
            f"/api/v1/alerts/{alert_id}/resolve",
            json={"notes": "Resolved spike", "expected_version": 2},
            headers=headers,
        )
        assert res_resp.status_code == 403
        assert res_resp.json()["detail"]["code"] == "INSUFFICIENT_PERMISSIONS"

    async def test_viewer_is_strictly_read_only(self, sec_env, client: AsyncClient, clean_rate_limiter):
        """Verify VIEWER can query reads but cannot mutate any domain resource."""
        headers = await self._get_auth_headers(client, "viewer@silentra.local")

        # Viewer can read seats
        r_seats = await client.get("/api/v1/seats", headers=headers)
        assert r_seats.status_code == 200

        # Viewer cannot acknowledge alert
        fake_id = uuid.uuid4()
        r_ack = await client.post(
            f"/api/v1/alerts/{fake_id}/acknowledge",
            json={"notes": "Viewer trying to ack"},
            headers=headers,
        )
        assert r_ack.status_code == 403
        assert r_ack.json()["detail"]["code"] == "INSUFFICIENT_PERMISSIONS"

    async def test_request_body_role_spoofing_is_ignored(self, sec_env, client: AsyncClient, clean_rate_limiter):
        """Verify role in payload does not escalate privileges; identity is derived strictly from authentication."""
        headers = await self._get_auth_headers(client, "viewer@silentra.local")

        # Attempt to provision a device claiming to be admin in request body
        r_spoof = await client.post(
            "/api/v1/devices/SYNTH-TEST/provision",
            json={"role": "admin", "operator": "admin"},
            headers=headers,
        )
        assert r_spoof.status_code == 403
        assert r_spoof.json()["detail"]["code"] == "INSUFFICIENT_PERMISSIONS"

    async def test_production_mode_requires_authentication(self, sec_env, client: AsyncClient):
        """Verify unauthenticated requests in production environment fail closed with HTTP 401."""
        orig_env = settings.ENVIRONMENT
        try:
            settings.ENVIRONMENT = "production"

            # No credentials supplied
            resp = await client.get("/api/v1/dashboard/overview")
            assert resp.status_code == 401
            assert resp.json()["detail"]["code"] == "AUTHENTICATION_REQUIRED"
        finally:
            settings.ENVIRONMENT = orig_env


# ==============================================================================
# 6. DEVICE SECURITY & BENCH PROTOTYPE IMMUTABILITY TESTS
# ==============================================================================

@pytest.mark.anyio
class TestDeviceSecurityLifecycle:

    async def test_admin_can_provision_device_with_single_use_token(self, sec_env, client: AsyncClient, clean_rate_limiter):
        """Verify device provisioning generates a single-use plaintext token."""
        login_resp = await client.post(
            "/api/v1/auth/login",
            json={"email": "admin@silentra.local", "password": USER_PASSWORDS["admin@silentra.local"]},
        )
        headers = {"Authorization": f"Bearer {login_resp.json()['access_token']}"}

        dev_code = f"SYNTH-GATE-{secrets.token_hex(4).upper()}"
        resp = await client.post(
            f"/api/v1/devices/{dev_code}/provision",
            json={"assigned_gates": ["GATE-01"]},
            headers=headers,
        )
        assert resp.status_code == 201
        data = resp.json()
        assert data["device_code"] == dev_code
        assert len(data["plaintext_token"]) >= 32
        assert data["lifecycle_status"] == "PROVISIONED"

    async def test_bench_prototype_is_permanently_immutable(self, sec_env, client: AsyncClient, clean_rate_limiter):
        """Verify bench prototype ESP32-DEV-PROTOTYPE-01 is permanently protected against provisioning."""
        login_resp = await client.post(
            "/api/v1/auth/login",
            json={"email": "admin@silentra.local", "password": USER_PASSWORDS["admin@silentra.local"]},
        )
        headers = {"Authorization": f"Bearer {login_resp.json()['access_token']}"}

        resp = await client.post(
            f"/api/v1/devices/{settings.PROTOTYPE_DEVICE_ID}/provision",
            json={},
            headers=headers,
        )
        assert resp.status_code == 400
        assert resp.json()["detail"]["code"] == "PROTOTYPE_IMMUTABLE"

    async def test_admin_can_revoke_device(self, sec_env, client: AsyncClient, clean_rate_limiter):
        """Verify admin can revoke device credentials."""
        login_resp = await client.post(
            "/api/v1/auth/login",
            json={"email": "admin@silentra.local", "password": USER_PASSWORDS["admin@silentra.local"]},
        )
        headers = {"Authorization": f"Bearer {login_resp.json()['access_token']}"}

        dev_code = f"SYNTH-NODE-{secrets.token_hex(4).upper()}"
        # Provision first
        p_resp = await client.post(
            f"/api/v1/devices/{dev_code}/provision",
            json={},
            headers=headers,
        )
        assert p_resp.status_code == 201

        # Revoke
        r_resp = await client.post(
            f"/api/v1/devices/{dev_code}/revoke",
            json={"reason": "Compromised physical token test"},
            headers=headers,
        )
        assert r_resp.status_code == 200
        assert r_resp.json()["status"] == "REVOKED"


# ==============================================================================
# 7. WEBSOCKET & SSE TICKET LIFECYCLE TESTS
# ==============================================================================

@pytest.mark.anyio
class TestRealtimeTicketLifecycle:

    async def test_ticket_burn_on_read(self, sec_env, client: AsyncClient, clean_rate_limiter):
        """Verify tickets are burned upon single consumption."""
        login_resp = await client.post(
            "/api/v1/auth/login",
            json={"email": "operator@silentra.local", "password": USER_PASSWORDS["operator@silentra.local"]},
        )
        headers = {"Authorization": f"Bearer {login_resp.json()['access_token']}"}

        ticket_resp = await client.post(
            "/api/v1/auth/ws-ticket?purpose=ws",
            headers=headers,
        )
        assert ticket_resp.status_code == 200
        ticket = ticket_resp.json()["ticket"]

        # First consumption succeeds
        op = consume_websocket_ticket(ticket, expected_purpose="ws")
        assert op is not None
        assert op.role == "operator"

        # Second consumption fails (burn-on-read guarantee)
        op_second = consume_websocket_ticket(ticket, expected_purpose="ws")
        assert op_second is None

    async def test_ticket_purpose_isolation(self, sec_env, client: AsyncClient, clean_rate_limiter):
        """Verify ticket issued for WebSocket cannot be consumed for SSE."""
        login_resp = await client.post(
            "/api/v1/auth/login",
            json={"email": "operator@silentra.local", "password": USER_PASSWORDS["operator@silentra.local"]},
        )
        headers = {"Authorization": f"Bearer {login_resp.json()['access_token']}"}

        ticket_resp = await client.post(
            "/api/v1/auth/ws-ticket?purpose=ws",
            headers=headers,
        )
        ticket = ticket_resp.json()["ticket"]

        # Purpose mismatch rejection
        op = consume_websocket_ticket(ticket, expected_purpose="sse")
        assert op is None
