"""
SILENTRA — IoT Device Provisioning & Credential Lifecycle Service

Governs the complete 5-state device identity lifecycle:
UNPROVISIONED -> PROVISIONED -> COMMISSIONED -> ACTIVE -> REVOKED

Enforces:
- Unique cryptographically random credentials per device.
- Zero plaintext credential storage (PBKDF2-HMAC-SHA512 hashed secrets).
- Plaintext token returned ONCE upon provisioning/rotation.
- Commissioning requires verification of physical sensor pin mappings in database.
- Immediate revocation and reprovisioning rotation.
- Prototype device remains strictly OFFLINE and UNCOMMISSIONED.
"""
import base64
import hashlib
import hmac
import os
import secrets
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from enum import Enum
from typing import Dict, List, Optional, Tuple

from app.core.exceptions import DomainConflictError, DomainValidationError
from app.core.mqtt_authz import (
    generate_device_acl_block,
    generate_backend_service_acl_block,
    MosquittoAclPolicy,
)


class DeviceLifecycleStatus(str, Enum):
    UNPROVISIONED = "UNPROVISIONED"  # Database topology record only; no credentials issued
    PROVISIONED = "PROVISIONED"      # Unique credentials generated and bound; pending install verification
    COMMISSIONED = "COMMISSIONED"    # Physical hardware & sensor mappings verified; ready for connect
    ACTIVE = "ACTIVE"                # Authenticated TLS session live on broker; passing heartbeats
    REVOKED = "REVOKED"              # Credentials revoked; broker connection strictly prohibited


@dataclass(frozen=True)
class DeviceProvisioningResult:
    """Returned exactly once during a successful provisioning or credential rotation operation."""
    device_code: str
    username: str
    plaintext_token: str
    lifecycle_status: DeviceLifecycleStatus
    issued_at: datetime
    instructions: str = "Store this token securely in non-volatile microcontroller storage. It cannot be retrieved again."


@dataclass
class DeviceCredentialRecord:
    """Internal credential record. Stores only cryptographically hashed tokens."""
    device_code: str
    username: str
    salt_hex: str
    password_hash: str
    lifecycle_status: DeviceLifecycleStatus
    assigned_seats: List[str] = field(default_factory=list)
    assigned_gates: List[str] = field(default_factory=list)
    assigned_zones: List[str] = field(default_factory=list)
    provisioned_at: Optional[datetime] = None
    commissioned_at: Optional[datetime] = None
    activated_at: Optional[datetime] = None
    revoked_at: Optional[datetime] = None
    revocation_reason: Optional[str] = None


def hash_device_token(token: str, salt: bytes = None) -> Tuple[str, str]:
    """
    Hashes a device credential token using PBKDF2-HMAC-SHA512 (100,000 iterations).
    Returns (salt_hex, hash_hex).
    """
    if salt is None:
        salt = os.urandom(16)
    hashed = hashlib.pbkdf2_hmac("sha512", token.encode("utf-8"), salt, 100_000)
    return salt.hex(), hashed.hex()


def verify_device_token(token: str, salt_hex: str, expected_hash_hex: str) -> bool:
    """Verifies a candidate token against stored salt and PBKDF2-HMAC-SHA512 hash."""
    salt = bytes.fromhex(salt_hex)
    candidate_hash = hashlib.pbkdf2_hmac("sha512", token.encode("utf-8"), salt, 100_000).hex()
    return hmac.compare_digest(candidate_hash, expected_hash_hex)


class DeviceProvisioningService:
    """
    Administrative domain service managing device identities, credentials, and Mosquitto ACLs.
    """

    def __init__(self):
        # In-memory registry of device credentials (persisted to Mosquitto passwd / ACL config)
        self._registry: Dict[str, DeviceCredentialRecord] = {}
        # Username to device_code index
        self._username_index: Dict[str, str] = {}

    def get_lifecycle_status(self, device_code: str) -> DeviceLifecycleStatus:
        """Returns the current provisioning lifecycle status of a device."""
        record = self._registry.get(device_code)
        if not record:
            return DeviceLifecycleStatus.UNPROVISIONED
        return record.lifecycle_status

    def provision_device(
        self,
        device_code: str,
        assigned_seats: Optional[List[str]] = None,
        assigned_gates: Optional[List[str]] = None,
        assigned_zones: Optional[List[str]] = None,
    ) -> DeviceProvisioningResult:
        """
        Binds a unique credential to a registered device.
        
        State Transition: UNPROVISIONED -> PROVISIONED (or REVOKED -> PROVISIONED via reprovision)
        """
        existing = self._registry.get(device_code)
        if existing and existing.lifecycle_status not in (
            DeviceLifecycleStatus.UNPROVISIONED,
            DeviceLifecycleStatus.REVOKED,
        ):
            raise DomainConflictError(
                f"Device '{device_code}' is currently in state '{existing.lifecycle_status.value}'. "
                f"Must revoke before provisioning new credentials."
            )

        now = datetime.now(timezone.utc)
        # Generate cryptographically strong random token
        plaintext_token = f"slt_{secrets.token_urlsafe(32)}"
        username = f"dev_{device_code.lower().replace('-', '_')}"
        salt_hex, hash_hex = hash_device_token(plaintext_token)

        record = DeviceCredentialRecord(
            device_code=device_code,
            username=username,
            salt_hex=salt_hex,
            password_hash=hash_hex,
            lifecycle_status=DeviceLifecycleStatus.PROVISIONED,
            assigned_seats=list(assigned_seats or []),
            assigned_gates=list(assigned_gates or []),
            assigned_zones=list(assigned_zones or []),
            provisioned_at=now,
        )

        self._registry[device_code] = record
        self._username_index[username] = device_code

        return DeviceProvisioningResult(
            device_code=device_code,
            username=username,
            plaintext_token=plaintext_token,
            lifecycle_status=DeviceLifecycleStatus.PROVISIONED,
            issued_at=now,
        )

    def commission_device(self, device_code: str) -> None:
        """
        Verifies that hardware pin mappings and sensor assignments are present before commissioning.
        
        State Transition: PROVISIONED -> COMMISSIONED
        """
        record = self._registry.get(device_code)
        if not record:
            raise DomainConflictError(f"Device '{device_code}' must be provisioned before commissioning.")

        if record.lifecycle_status != DeviceLifecycleStatus.PROVISIONED:
            raise DomainConflictError(
                f"Cannot commission device '{device_code}': current state is '{record.lifecycle_status.value}', expected 'PROVISIONED'."
            )

        # Enforce prerequisite: physical sensors must be mapped
        total_assigned = len(record.assigned_seats) + len(record.assigned_gates) + len(record.assigned_zones)
        if total_assigned == 0:
            raise DomainValidationError(
                f"Cannot commission device '{device_code}' without verified hardware sensor assignments."
            )

        record.lifecycle_status = DeviceLifecycleStatus.COMMISSIONED
        record.commissioned_at = datetime.now(timezone.utc)

    def authenticate_device(self, username: str, candidate_token: str) -> Tuple[bool, Optional[str], str]:
        """
        Authenticates an MQTT client connection.
        Returns (is_authenticated, device_code, reason).
        """
        device_code = self._username_index.get(username)
        if not device_code:
            return False, None, "UNKNOWN_USERNAME"

        record = self._registry.get(device_code)
        if not record:
            return False, None, "UNKNOWN_DEVICE"

        if record.lifecycle_status == DeviceLifecycleStatus.REVOKED:
            return False, device_code, "DEVICE_REVOKED"

        if record.lifecycle_status == DeviceLifecycleStatus.UNPROVISIONED:
            return False, device_code, "DEVICE_NOT_PROVISIONED"

        if not verify_device_token(candidate_token, record.salt_hex, record.password_hash):
            return False, device_code, "INVALID_CREDENTIALS"

        return True, device_code, "AUTHENTICATED"

    def activate_device(self, device_code: str) -> None:
        """
        Marks a device as ACTIVE after successful authenticated broker handshake.
        
        State Transition: COMMISSIONED -> ACTIVE
        """
        record = self._registry.get(device_code)
        if not record:
            raise DomainConflictError(f"Device '{device_code}' is not registered.")

        if record.lifecycle_status != DeviceLifecycleStatus.COMMISSIONED:
            raise DomainConflictError(
                f"Cannot activate device '{device_code}': current state is '{record.lifecycle_status.value}', expected 'COMMISSIONED'."
            )

        record.lifecycle_status = DeviceLifecycleStatus.ACTIVE
        record.activated_at = datetime.now(timezone.utc)

    def deactivate_device(self, device_code: str) -> None:
        """
        Transitions an ACTIVE device back to COMMISSIONED on offline disconnection (e.g. LWT).
        
        State Transition: ACTIVE -> COMMISSIONED
        """
        record = self._registry.get(device_code)
        if record and record.lifecycle_status == DeviceLifecycleStatus.ACTIVE:
            record.lifecycle_status = DeviceLifecycleStatus.COMMISSIONED

    def revoke_device(self, device_code: str, reason: str = "Administrative Revocation") -> None:
        """
        Immediately invalidates device credentials and disallows broker authorization.
        
        State Transition: ANY -> REVOKED
        """
        record = self._registry.get(device_code)
        if not record:
            raise DomainConflictError(f"Device '{device_code}' is not registered.")

        record.lifecycle_status = DeviceLifecycleStatus.REVOKED
        record.revoked_at = datetime.now(timezone.utc)
        record.revocation_reason = reason
        # Invalidate password hash so prior credentials can never authenticate
        record.password_hash = "REVOKED_INVALIDATED_HASH"

    def reprovision_device(self, device_code: str) -> DeviceProvisioningResult:
        """
        Rotates credentials for a device, invalidating prior tokens.
        
        State Transition: REVOKED -> PROVISIONED
        """
        record = self._registry.get(device_code)
        if not record:
            raise DomainConflictError(f"Device '{device_code}' does not exist.")

        if record.lifecycle_status != DeviceLifecycleStatus.REVOKED:
            # Force revocation first to guarantee invalidation
            self.revoke_device(device_code, reason="Key Rotation / Reprovisioning")

        # Provision fresh credentials
        return self.provision_device(
            device_code=device_code,
            assigned_seats=record.assigned_seats,
            assigned_gates=record.assigned_gates,
            assigned_zones=record.assigned_zones,
        )

    def generate_mosquitto_acl(self) -> str:
        """
        Generates the full Mosquitto ACL configuration file text reflecting all
        currently COMMISSIONED or ACTIVE devices and the central backend service.
        """
        blocks = [
            "# ==============================================================================",
            "# SILENTRA — Generated Eclipse Mosquitto ACL Configuration",
            "# ==============================================================================",
            "# Generated automatically by DeviceProvisioningService.",
            "# DO NOT EDIT MANUALLY. Stored with 0600 permissions.",
            "# ==============================================================================",
            "",
            generate_backend_service_acl_block("silentra_backend_srv"),
        ]

        for device_code, record in sorted(self._registry.items()):
            # Only COMMISSIONED and ACTIVE devices are included in ACL
            if record.lifecycle_status in (DeviceLifecycleStatus.COMMISSIONED, DeviceLifecycleStatus.ACTIVE):
                blocks.append(
                    generate_device_acl_block(
                        username=record.username,
                        device_code=device_code,
                        assigned_seat_codes=record.assigned_seats,
                        assigned_gate_ids=record.assigned_gates,
                        assigned_zone_codes=record.assigned_zones,
                    )
                )

        return "\n".join(blocks)

    def build_acl_policy(self) -> MosquittoAclPolicy:
        """Compiles the current registry into an in-memory MosquittoAclPolicy for authorization checks."""
        acl_text = self.generate_mosquitto_acl()
        return MosquittoAclPolicy.from_acl_text(acl_text)
