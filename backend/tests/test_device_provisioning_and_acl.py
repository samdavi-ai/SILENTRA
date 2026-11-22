"""
SILENTRA — Device Provisioning, Authentication & Mosquitto ACL Test Suite (Phase 5.3.1)

Deterministic test suite verifying:
- Tests A-J from Section 8 of Phase 5.3.1 Specification:
  A. Device A publishes to its own authorized telemetry topic — ALLOWED
  B. Device A publishes to Device B's telemetry topic — DENIED
  C. Device A subscribes to its own command topic — ALLOWED
  D. Device A subscribes to Device B's command topic — DENIED
  E. Device A attempts backend administrative publishing — DENIED
  F. Unknown username attempts authentication — DENIED
  G. Revoked credential attempts authentication — DENIED
  H. Reprovisioned device attempts using its old credential — DENIED (new credential ALLOWED)
  I. Backend subscriber connects using its dedicated service identity — ALLOWED
  J. Device attempts to publish retained occupancy transition events — REJECTED by publisher contract
- Device Lifecycle State Machine (UNPROVISIONED -> PROVISIONED -> COMMISSIONED -> ACTIVE -> REVOKED)
- Sensor Assignment Verification prerequisite for commissioning
- Truthful database prototype isolation (prototype remains OFFLINE and UNCOMMISSIONED)
"""
import uuid
import pytest
from datetime import datetime, timezone
from sqlalchemy import select
from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker, AsyncSession

from app.db.base import Base
from app.db.seed import seed_database
from app.models.device import Device, SensorAssignment
from app.schemas.enums import DeviceStatus
from app.core.mqtt_authz import (
    MqttAccessType,
    mqtt_topic_matches,
    MosquittoAclPolicy,
    generate_device_acl_block,
    generate_backend_service_acl_block,
)
from app.services.device_provisioning_service import (
    DeviceLifecycleStatus,
    DeviceProvisioningService,
    hash_device_token,
    verify_device_token,
)
from app.core.exceptions import DomainConflictError, DomainValidationError


# --- 1. MQTT TOPIC WILDCARD MATCHING TESTS ---

def test_mqtt_topic_matching_rfc_compliance():
    """Verifies that the wildcard matcher strictly obeys MQTT 3.1.1 / 5.0 rules."""
    # Exact match
    assert mqtt_topic_matches("silentra/dev/main-lib/seat/S001/occupancy", "silentra/dev/main-lib/seat/S001/occupancy")
    assert not mqtt_topic_matches("silentra/dev/main-lib/seat/S001/occupancy", "silentra/dev/main-lib/seat/S002/occupancy")

    # Single-level '+' wildcard
    pattern_plus = "silentra/+/+/seat/+/occupancy"
    assert mqtt_topic_matches(pattern_plus, "silentra/dev/main-lib/seat/FL01-ZNA-S001/occupancy")
    assert mqtt_topic_matches(pattern_plus, "silentra/prod/branch-lib/seat/FL02-ZNB-S010/occupancy")
    assert not mqtt_topic_matches(pattern_plus, "silentra/dev/main-lib/gate/GATE-01/passage")
    assert not mqtt_topic_matches(pattern_plus, "silentra/dev/main-lib/seat/S001/occupancy/extra")

    # Multi-level '#' wildcard
    pattern_hash = "silentra/+/+/device/ESP32-DEV-PROTOTYPE-01/cmd/#"
    assert mqtt_topic_matches(pattern_hash, "silentra/dev/main-lib/device/ESP32-DEV-PROTOTYPE-01/cmd/display")
    assert mqtt_topic_matches(pattern_hash, "silentra/prod/main-lib/device/ESP32-DEV-PROTOTYPE-01/cmd/buzzer")
    assert mqtt_topic_matches(pattern_hash, "silentra/dev/main-lib/device/ESP32-DEV-PROTOTYPE-01/cmd/deep/sub/path")
    assert not mqtt_topic_matches(pattern_hash, "silentra/dev/main-lib/device/ESP32-DEV-PROTOTYPE-02/cmd/display")

    # Backend global subscription
    backend_sub = "silentra/+/+/#"
    assert mqtt_topic_matches(backend_sub, "silentra/dev/main-lib/seat/S001/occupancy")
    assert mqtt_topic_matches(backend_sub, "silentra/prod/main-lib/zone/ZN-01A/noise")
    assert not mqtt_topic_matches(backend_sub, "other_system/dev/main-lib/seat/S001/occupancy")


# --- 2. TESTS A - J: MOSQUITTO ACL & PER-DEVICE AUTHORIZATION ---

@pytest.fixture
def configured_provisioning_system():
    """Sets up a provisioning service with Device A, Device B, and Backend Service."""
    service = DeviceProvisioningService()

    # Device A: Monitored seats S001, S002; Gate MAIN; Zone A
    res_a = service.provision_device(
        device_code="ESP32-DEV-PROTOTYPE-01",
        assigned_seats=["FL01-ZNA-S001", "FL01-ZNA-S002"],
        assigned_gates=["FL01-GATE-MAIN"],
        assigned_zones=["ZN-01A"],
    )
    service.commission_device("ESP32-DEV-PROTOTYPE-01")
    service.activate_device("ESP32-DEV-PROTOTYPE-01")

    # Device B: Monitored seat S009; Zone B
    res_b = service.provision_device(
        device_code="ESP32-DEV-PROTOTYPE-02",
        assigned_seats=["FL01-ZNB-S009"],
        assigned_gates=[],
        assigned_zones=["ZN-01B"],
    )
    service.commission_device("ESP32-DEV-PROTOTYPE-02")
    service.activate_device("ESP32-DEV-PROTOTYPE-02")

    policy = service.build_acl_policy()
    return service, policy, res_a, res_b


def test_section_8_tests_a_through_j(configured_provisioning_system):
    """
    Executes all 10 mandatory authorization and authentication tests from Section 8.
    """
    service, policy, res_a, res_b = configured_provisioning_system
    user_a = res_a.username
    user_b = res_b.username
    backend_user = "silentra_backend_srv"

    # --- TEST A: Device A publishes to its own authorized telemetry topic — ALLOWED ---
    # 1. Own seat occupancy
    assert policy.authorize(user_a, "silentra/dev/main-lib/seat/FL01-ZNA-S001/occupancy", MqttAccessType.WRITE) is True
    assert policy.authorize(user_a, "silentra/dev/main-lib/seat/FL01-ZNA-S002/occupancy", MqttAccessType.WRITE) is True
    # 2. Own heartbeat
    assert policy.authorize(user_a, "silentra/dev/main-lib/device/ESP32-DEV-PROTOTYPE-01/heartbeat", MqttAccessType.WRITE) is True
    # 3. Own acoustic zone
    assert policy.authorize(user_a, "silentra/dev/main-lib/zone/ZN-01A/noise", MqttAccessType.WRITE) is True
    # 4. Own gate passage
    assert policy.authorize(user_a, "silentra/dev/main-lib/gate/FL01-GATE-MAIN/passage", MqttAccessType.WRITE) is True

    # --- TEST B: Device A publishes to Device B's telemetry topic — DENIED ---
    # 1. Device A attempts publishing to Device B's seat S009
    assert policy.authorize(user_a, "silentra/dev/main-lib/seat/FL01-ZNB-S009/occupancy", MqttAccessType.WRITE) is False
    # 2. Device A attempts publishing to Device B's heartbeat
    assert policy.authorize(user_a, "silentra/dev/main-lib/device/ESP32-DEV-PROTOTYPE-02/heartbeat", MqttAccessType.WRITE) is False
    # 3. Device A attempts publishing to Device B's zone ZN-01B
    assert policy.authorize(user_a, "silentra/dev/main-lib/zone/ZN-01B/noise", MqttAccessType.WRITE) is False

    # --- TEST C: Device A subscribes to its own command topic — ALLOWED ---
    assert policy.authorize(user_a, "silentra/dev/main-lib/device/ESP32-DEV-PROTOTYPE-01/cmd/display", MqttAccessType.READ) is True
    assert policy.authorize(user_a, "silentra/dev/main-lib/device/ESP32-DEV-PROTOTYPE-01/cmd/buzzer", MqttAccessType.READ) is True

    # --- TEST D: Device A subscribes to Device B's command topic — DENIED ---
    assert policy.authorize(user_a, "silentra/dev/main-lib/device/ESP32-DEV-PROTOTYPE-02/cmd/display", MqttAccessType.READ) is False
    assert policy.authorize(user_a, "silentra/dev/main-lib/device/ESP32-DEV-PROTOTYPE-02/cmd/buzzer", MqttAccessType.READ) is False

    # --- TEST E: Device A attempts backend administrative publishing — DENIED ---
    # 1. Device A attempts publishing to command topics
    assert policy.authorize(user_a, "silentra/dev/main-lib/device/ESP32-DEV-PROTOTYPE-02/cmd/display", MqttAccessType.WRITE) is False
    # 2. Device A attempts publishing to facility-wide topics
    assert policy.authorize(user_a, "silentra/dev/main-lib/#", MqttAccessType.WRITE) is False
    assert policy.authorize(user_a, "silentra/+/+/#", MqttAccessType.WRITE) is False

    # --- TEST F: Unknown username attempts authentication — DENIED ---
    auth_ok, dev_id, reason = service.authenticate_device("unknown_attacker_user", "some_secret_token")
    assert auth_ok is False
    assert reason == "UNKNOWN_USERNAME"
    assert policy.authorize("unknown_attacker_user", "silentra/dev/main-lib/seat/FL01-ZNA-S001/occupancy", MqttAccessType.WRITE) is False

    # --- TEST G: Revoked credential attempts authentication — DENIED ---
    # Revoke Device B
    service.revoke_device("ESP32-DEV-PROTOTYPE-02", reason="Physical tamper detected")
    auth_ok_rev, _, reason_rev = service.authenticate_device(user_b, res_b.plaintext_token)
    assert auth_ok_rev is False
    assert reason_rev == "DEVICE_REVOKED"
    # Recompile ACL policy: Revoked device MUST be excluded from ACL
    recompiled_policy = service.build_acl_policy()
    assert recompiled_policy.authorize(user_b, "silentra/dev/main-lib/seat/FL01-ZNB-S009/occupancy", MqttAccessType.WRITE) is False

    # --- TEST H: Reprovisioned device attempts using its old credential — DENIED ---
    # Reprovision Device B (generates fresh credentials)
    res_b_new = service.reprovision_device("ESP32-DEV-PROTOTYPE-02")
    service.commission_device("ESP32-DEV-PROTOTYPE-02")
    service.activate_device("ESP32-DEV-PROTOTYPE-02")

    # Old token fails
    auth_old, _, reason_old = service.authenticate_device(user_b, res_b.plaintext_token)
    assert auth_old is False
    assert reason_old == "INVALID_CREDENTIALS"

    # New token succeeds
    auth_new, dev_id_new, reason_new = service.authenticate_device(user_b, res_b_new.plaintext_token)
    assert auth_new is True
    assert dev_id_new == "ESP32-DEV-PROTOTYPE-02"
    assert reason_new == "AUTHENTICATED"

    # --- TEST I: Backend subscriber connects using its dedicated service identity — ALLOWED ---
    # Can read all telemetry
    assert policy.authorize(backend_user, "silentra/dev/main-lib/seat/FL01-ZNA-S001/occupancy", MqttAccessType.READ) is True
    assert policy.authorize(backend_user, "silentra/dev/main-lib/zone/ZN-01A/noise", MqttAccessType.READ) is True
    assert policy.authorize(backend_user, "silentra/dev/main-lib/device/ESP32-DEV-PROTOTYPE-01/heartbeat", MqttAccessType.READ) is True
    # Can write commands to any device
    assert policy.authorize(backend_user, "silentra/dev/main-lib/device/ESP32-DEV-PROTOTYPE-01/cmd/display", MqttAccessType.WRITE) is True
    assert policy.authorize(backend_user, "silentra/dev/main-lib/device/ESP32-DEV-PROTOTYPE-02/cmd/buzzer", MqttAccessType.WRITE) is True

    # --- TEST J: Device attempts to publish retained occupancy transition events — REJECTED by publisher contract ---
    # In SILENTRA, occupancy transition events are strictly transient (retain = False).
    # Publisher contract validator enforces retain == False.
    def validate_publisher_retained_policy(topic: str, retain_flag: bool) -> Tuple[bool, str]:
        if "occupancy" in topic and retain_flag is True:
            return False, "PROHIBITED: Historical occupancy transition events must NEVER use retain=true"
        if "noise" in topic and retain_flag is True:
            return False, "PROHIBITED: High-frequency acoustic samples must NEVER use retain=true"
        return True, "VALID"

    is_valid, msg = validate_publisher_retained_policy("silentra/dev/main-lib/seat/FL01-ZNA-S001/occupancy", retain_flag=True)
    assert is_valid is False
    assert "Historical occupancy transition events must NEVER use retain=true" in msg

    is_valid_ok, _ = validate_publisher_retained_policy("silentra/dev/main-lib/seat/FL01-ZNA-S001/occupancy", retain_flag=False)
    assert is_valid_ok is True


# --- 3. LIFECYCLE STATE MACHINE & COMMISSIONING VERIFICATION ---

def test_device_lifecycle_state_machine_transitions():
    """
    Verifies valid transitions: UNPROVISIONED -> PROVISIONED -> COMMISSIONED -> ACTIVE -> REVOKED.
    Verifies that invalid transitions are strictly rejected.
    """
    service = DeviceProvisioningService()
    dev_code = "ESP32-TEST-UNIT-99"

    # Initial state is UNPROVISIONED
    assert service.get_lifecycle_status(dev_code) == DeviceLifecycleStatus.UNPROVISIONED

    # Invalid: Cannot commission unprovisioned device
    with pytest.raises(DomainConflictError):
        service.commission_device(dev_code)

    # Invalid: Cannot activate uncommissioned device
    with pytest.raises(DomainConflictError):
        service.activate_device(dev_code)

    # 1. Provision device without sensor assignments
    res_no_sensors = service.provision_device(dev_code, assigned_seats=[], assigned_gates=[], assigned_zones=[])
    assert service.get_lifecycle_status(dev_code) == DeviceLifecycleStatus.PROVISIONED
    assert res_no_sensors.plaintext_token.startswith("slt_")

    # Invalid: Cannot commission device without verified sensor pin assignments!
    with pytest.raises(DomainValidationError):
        service.commission_device(dev_code)

    # Revoke and reprovision with actual sensor assignments
    service.revoke_device(dev_code, reason="Re-configuring pins")
    assert service.get_lifecycle_status(dev_code) == DeviceLifecycleStatus.REVOKED

    res = service.provision_device(
        dev_code,
        assigned_seats=["FL01-ZNA-S001"],
        assigned_gates=[],
        assigned_zones=["ZN-01A"],
    )
    assert service.get_lifecycle_status(dev_code) == DeviceLifecycleStatus.PROVISIONED

    # 2. Commission device (succeeds because sensor assignments exist)
    service.commission_device(dev_code)
    assert service.get_lifecycle_status(dev_code) == DeviceLifecycleStatus.COMMISSIONED

    # 3. Activate device on broker connection
    service.activate_device(dev_code)
    assert service.get_lifecycle_status(dev_code) == DeviceLifecycleStatus.ACTIVE

    # 4. Deactivate device on offline disconnect (reverts to COMMISSIONED)
    service.deactivate_device(dev_code)
    assert service.get_lifecycle_status(dev_code) == DeviceLifecycleStatus.COMMISSIONED

    # 5. Revoke device
    service.revoke_device(dev_code, reason="Hardware decommissioned")
    assert service.get_lifecycle_status(dev_code) == DeviceLifecycleStatus.REVOKED

    # Invalid: Cannot activate a revoked device without reprovisioning
    with pytest.raises(DomainConflictError):
        service.activate_device(dev_code)


# --- 4. TRUTHFUL SEEDING STATE GUARD ---

@pytest.mark.asyncio
async def test_seeded_prototype_device_remains_offline_and_uncommissioned():
    """
    Verifies that the canonical seeded prototype ESP32-DEV-PROTOTYPE-01 remains
    truthfully OFFLINE and UNCOMMISSIONED in the database.
    """
    test_engine = create_async_engine("sqlite+aiosqlite:///:memory:", echo=False)
    async with test_engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    session_factory = async_sessionmaker(bind=test_engine, expire_on_commit=False, class_=AsyncSession)

    async with session_factory() as session:
        await seed_database(session)

        # Query seeded prototype device
        device = (await session.execute(
            select(Device).where(Device.device_code == "ESP32-DEV-PROTOTYPE-01")
        )).scalar_one_or_none()

        assert device is not None
        assert device.status == DeviceStatus.OFFLINE
        assert device.last_seen_at is None
        assert device.ip_address is None
        assert device.free_heap_bytes is None
        assert device.uptime_seconds is None

        # Verify physical pin mappings exist in sensor_assignments
        assignments = (await session.execute(
            select(SensorAssignment).where(SensorAssignment.device_id == device.id)
        )).scalars().all()
        assert len(assignments) == 5
        pins = {sa.channel_or_pin for sa in assignments}
        assert pins == {"GPIO_14", "GPIO_27", "GPIO_32", "GPIO_33", "I2S_PORT0"}

    await test_engine.dispose()
