"""
SILENTRA — MQTT Topic Router & Canonical Pattern Parser
"""
import re
from dataclasses import dataclass
from enum import Enum
from typing import Optional


class TelemetryMessageType(str, Enum):
    DEVICE_AVAILABILITY = "DEVICE_AVAILABILITY"
    DEVICE_HEARTBEAT = "DEVICE_HEARTBEAT"
    SEAT_OCCUPANCY = "SEAT_OCCUPANCY"
    ENTRY_EXIT = "ENTRY_EXIT"
    ACOUSTIC_SAMPLE = "ACOUSTIC_SAMPLE"
    DEVICE_DIAGNOSTICS = "DEVICE_DIAGNOSTICS"


class InvalidTopicError(ValueError):
    """Raised when an MQTT topic does not conform to canonical SILENTRA topic structure."""
    pass


@dataclass(frozen=True)
class ParsedTopic:
    """Structured representation of a parsed canonical SILENTRA MQTT topic."""
    raw_topic: str
    environment: str
    building_id: str
    domain: str
    entity_id: str
    channel_or_action: str
    message_type: TelemetryMessageType
    expected_schema: str


# Mapping of (domain, channel_or_action) to (TelemetryMessageType, schema_name)
_TOPIC_ACTION_MAP = {
    ("device", "availability"): (
        TelemetryMessageType.DEVICE_AVAILABILITY,
        "device_availability.v1.schema.json",
    ),
    ("device", "heartbeat"): (
        TelemetryMessageType.DEVICE_HEARTBEAT,
        "device_heartbeat.v1.schema.json",
    ),
    ("seat", "occupancy"): (
        TelemetryMessageType.SEAT_OCCUPANCY,
        "occupancy_event.v1.schema.json",
    ),
    ("gate", "passage"): (
        TelemetryMessageType.ENTRY_EXIT,
        "entry_exit_event.v1.schema.json",
    ),
    ("zone", "noise"): (
        TelemetryMessageType.ACOUSTIC_SAMPLE,
        "acoustic_sample.v1.schema.json",
    ),
    ("device", "diagnostics"): (
        TelemetryMessageType.DEVICE_DIAGNOSTICS,
        "device_diagnostics.v1.schema.json",
    ),
}

# Regex for entity identifier validation (alphanumeric, dashes, underscores)
_ENTITY_ID_REGEX = re.compile(r"^[A-Za-z0-9_-]{2,64}$")


def parse_telemetry_topic(topic: str, expected_env: Optional[str] = None) -> ParsedTopic:
    """
    Parses a concrete MQTT topic against the canonical SILENTRA schema:
    silentra/{env}/{building_id}/{domain}/{entity_id}/{channel_or_action}

    Raises InvalidTopicError if the topic is invalid, malformed, or targets an unsupported action.
    """
    if not topic or not isinstance(topic, str):
        raise InvalidTopicError("Topic must be a non-empty string")

    parts = topic.strip().split("/")
    if len(parts) != 6:
        raise InvalidTopicError(
            f"Topic '{topic}' has {len(parts)} segments; exactly 6 expected "
            "(silentra/{env}/{building_id}/{domain}/{entity_id}/{channel_or_action})"
        )

    prefix, env, building_id, domain, entity_id, channel_or_action = parts

    if prefix != "silentra":
        raise InvalidTopicError(f"Topic prefix must be 'silentra', got '{prefix}'")

    if expected_env and env != expected_env:
        raise InvalidTopicError(f"Topic environment '{env}' does not match expected '{expected_env}'")

    if not _ENTITY_ID_REGEX.match(building_id):
        raise InvalidTopicError(f"Invalid building identifier in topic: '{building_id}'")

    if not _ENTITY_ID_REGEX.match(entity_id):
        raise InvalidTopicError(f"Invalid entity identifier in topic: '{entity_id}'")

    mapping = _TOPIC_ACTION_MAP.get((domain, channel_or_action))
    if not mapping:
        raise InvalidTopicError(
            f"Unsupported domain/action combination in topic: domain='{domain}', action='{channel_or_action}'"
        )

    msg_type, schema_name = mapping
    return ParsedTopic(
        raw_topic=topic,
        environment=env,
        building_id=building_id,
        domain=domain,
        entity_id=entity_id,
        channel_or_action=channel_or_action,
        message_type=msg_type,
        expected_schema=schema_name,
    )
