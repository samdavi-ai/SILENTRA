"""
SILENTRA — Mosquitto ACL Parser, Topic Matcher & Authorization Rule Engine

Implements strict least-privilege MQTT topic authorization matching Mosquitto's ACL semantics:
- Evaluates per-user topic permissions (read, write, readwrite)
- Complies with MQTT 3.1.1 / 5.0 wildcard matching standards ('+' single-level, '#' multi-level)
- Enforces anti-spoofing guarantees preventing a device from publishing to another device's namespace
"""
from dataclasses import dataclass, field
from enum import Enum
from typing import List, Dict, Optional, Tuple


class MqttAccessType(str, Enum):
    READ = "read"
    WRITE = "write"
    READWRITE = "readwrite"


def mqtt_topic_matches(pattern: str, topic: str) -> bool:
    """
    Evaluates whether a concrete MQTT topic matches a topic pattern with '+' and '#' wildcards
    strictly according to the MQTT specification (OASIS MQTT Standard).

    Rules:
    - '+' matches exactly one topic level.
    - '#' matches zero or more topic levels, and must be the last character in the pattern.
    - Topics are split by '/'.
    """
    pattern_parts = pattern.split("/")
    topic_parts = topic.split("/")

    # Disallow '#' anywhere other than the final segment
    for i, part in enumerate(pattern_parts[:-1]):
        if part == "#":
            raise ValueError(f"Invalid MQTT topic pattern: '#' must be final segment, got '{pattern}'")

    p_idx = 0
    t_idx = 0

    while p_idx < len(pattern_parts) and t_idx < len(topic_parts):
        p_part = pattern_parts[p_idx]
        t_part = topic_parts[t_idx]

        if p_part == "#":
            # Multi-level wildcard matches everything remaining
            return True
        elif p_part == "+":
            # Single-level wildcard matches exactly one segment
            p_idx += 1
            t_idx += 1
        elif p_part == t_part:
            p_idx += 1
            t_idx += 1
        else:
            return False

    # Check terminal condition
    if p_idx < len(pattern_parts) and pattern_parts[p_idx] == "#":
        return True

    return p_idx == len(pattern_parts) and t_idx == len(topic_parts)


@dataclass(frozen=True)
class AclRule:
    """Single Mosquitto ACL statement."""
    topic_pattern: str
    access: MqttAccessType


@dataclass
class UserAclProfile:
    """Complete ACL permission profile for an authenticated MQTT username."""
    username: str
    rules: List[AclRule] = field(default_factory=list)

    def can_access(self, topic: str, access: MqttAccessType) -> bool:
        """
        Evaluates whether the user is permitted to perform the requested operation on the topic.
        Mosquitto evaluates rules top-to-bottom; if any rule matches and grants the required access,
        permission is ALLOWED. If no rule matches, default is DENIED (closed by default).
        """
        for rule in self.rules:
            if mqtt_topic_matches(rule.topic_pattern, topic):
                if rule.access == MqttAccessType.READWRITE:
                    return True
                if rule.access == access:
                    return True
        return False


class MosquittoAclPolicy:
    """
    Rule engine managing and evaluating Mosquitto ACL profiles.
    """

    def __init__(self):
        self.profiles: Dict[str, UserAclProfile] = {}

    def add_profile(self, profile: UserAclProfile) -> None:
        self.profiles[profile.username] = profile

    def authorize(self, username: str, topic: str, access: MqttAccessType) -> bool:
        """Returns True if permitted, False otherwise."""
        profile = self.profiles.get(username)
        if not profile:
            # Unknown user is strictly denied
            return False
        return profile.can_access(topic, access)

    @classmethod
    def from_acl_text(cls, acl_text: str) -> "MosquittoAclPolicy":
        """Parses a standard Mosquitto ACL file content into an active policy."""
        policy = cls()
        current_username: Optional[str] = None
        current_rules: List[AclRule] = []

        for raw_line in acl_text.splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#"):
                continue

            tokens = line.split()
            if tokens[0] == "user" and len(tokens) >= 2:
                if current_username:
                    policy.add_profile(UserAclProfile(username=current_username, rules=current_rules))
                current_username = tokens[1]
                current_rules = []
            elif tokens[0] == "topic" and current_username:
                if len(tokens) == 2:
                    # Default Mosquitto access is readwrite if omitted
                    current_rules.append(AclRule(topic_pattern=tokens[1], access=MqttAccessType.READWRITE))
                elif len(tokens) >= 3:
                    access_str = tokens[1].lower()
                    pattern = tokens[2]
                    access = MqttAccessType(access_str) if access_str in [a.value for a in MqttAccessType] else MqttAccessType.READ
                    current_rules.append(AclRule(topic_pattern=pattern, access=access))

        if current_username:
            policy.add_profile(UserAclProfile(username=current_username, rules=current_rules))

        return policy


def generate_device_acl_block(
    username: str,
    device_code: str,
    assigned_seat_codes: List[str],
    assigned_gate_ids: List[str],
    assigned_zone_codes: List[str],
) -> str:
    """
    Generates a least-privilege Mosquitto ACL block for a physical ESP32 controller.
    
    Guarantees:
    - Device can publish ONLY to its own availability, heartbeat, and diagnostics.
    - Device can publish ONLY to the specific seats mapped to its physical microswitches.
    - Device can publish ONLY to the specific gates mapped to its physical break-beams.
    - Device can publish ONLY to the specific zones mapped to its physical microphones.
    - Device can subscribe ONLY to its own command channel.
    - Zero administrative or cross-device access granted.
    """
    lines = [
        f"# Device Principal: {device_code} (User: {username})",
        f"user {username}",
        f"topic write silentra/+/+/device/{device_code}/availability",
        f"topic write silentra/+/+/device/{device_code}/heartbeat",
        f"topic write silentra/+/+/device/{device_code}/diagnostics",
    ]

    for seat_code in sorted(assigned_seat_codes):
        lines.append(f"topic write silentra/+/+/seat/{seat_code}/occupancy")

    for gate_id in sorted(assigned_gate_ids):
        lines.append(f"topic write silentra/+/+/gate/{gate_id}/passage")

    for zone_code in sorted(assigned_zone_codes):
        lines.append(f"topic write silentra/+/+/zone/{zone_code}/noise")

    # Command channel
    lines.append(f"topic read silentra/+/+/device/{device_code}/cmd/#")
    lines.append(f"topic write silentra/+/+/device/{device_code}/ack/#")
    lines.append("")

    return "\n".join(lines)


def generate_backend_service_acl_block(service_username: str = "silentra_backend_srv") -> str:
    """Generates the ACL block for the central backend subscriber daemon."""
    lines = [
        f"# Backend Ingestion Service Principal",
        f"user {service_username}",
        f"topic read silentra/+/+/#",
        f"topic write silentra/+/+/device/+/cmd/#",
        f"topic readwrite silentra/+/+/device/+/ack/#",
        "",
    ]
    return "\n".join(lines)
