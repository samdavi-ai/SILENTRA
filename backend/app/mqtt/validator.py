"""
SILENTRA — JSON Schema Validation & Message Contract Safety
"""
import json
import os
from pathlib import Path
from typing import Any, Dict, Optional, Tuple
import jsonschema
from jsonschema import Draft202012Validator

from app.mqtt.topic_router import ParsedTopic, TelemetryMessageType


class IngestionValidationError(Exception):
    """Base exception for message ingestion validation failures."""
    pass


class OversizedPayloadError(IngestionValidationError):
    """Payload exceeds byte limit."""
    pass


class MalformedPayloadError(IngestionValidationError):
    """Invalid UTF-8 or malformed JSON."""
    pass


class UnsupportedSchemaVersionError(IngestionValidationError):
    """Schema version not supported."""
    pass


class SchemaValidationError(IngestionValidationError):
    """Payload violates JSON Schema contract."""
    pass


class IdentityMismatchError(IngestionValidationError):
    """Topic entity identifier does not match payload entity."""
    pass


class MaliciousCalibrationClaimError(IngestionValidationError):
    """Device attempted to self-certify verified SPL without server authorization."""
    pass


# Default payload size ceiling: 64 KB (65,536 bytes)
MAX_PAYLOAD_SIZE_BYTES = 65_536
SUPPORTED_SCHEMA_VERSION = "1.0.0"


class MessageValidator:
    """
    Thread-safe message validator pre-compiling Draft 2020-12 JSON Schema contracts.
    """

    def __init__(self, schemas_dir: Optional[Path] = None):
        if schemas_dir is None:
            # Resolve relative to repo root (docs/mqtt/schemas)
            repo_root = Path(__file__).resolve().parents[3]
            schemas_dir = repo_root / "docs" / "mqtt" / "schemas"

        self.schemas_dir = schemas_dir
        self._validators: Dict[str, Draft202012Validator] = {}
        self._load_and_compile_schemas()

    def _load_and_compile_schemas(self):
        if not self.schemas_dir.exists():
            raise FileNotFoundError(f"MQTT Schemas directory not found at: {self.schemas_dir}")

        for schema_file in self.schemas_dir.glob("*.schema.json"):
            with open(schema_file, "r", encoding="utf-8") as f:
                schema_json = json.load(f)
            validator = Draft202012Validator(
                schema_json,
                format_checker=Draft202012Validator.FORMAT_CHECKER,
            )
            self._validators[schema_file.name] = validator

    def validate_raw(
        self,
        raw_payload: bytes,
        parsed_topic: ParsedTopic,
        max_size_bytes: int = MAX_PAYLOAD_SIZE_BYTES,
    ) -> Dict[str, Any]:
        """
        Executes strict pipeline validation on raw wire bytes:
        1. Payload byte length check
        2. UTF-8 decoding
        3. JSON parsing
        4. Schema version check
        5. JSON Schema validation
        6. Topic-to-payload identity matching
        7. Security & calibration safety invariants
        """
        # 1. Payload size check
        if len(raw_payload) > max_size_bytes:
            raise OversizedPayloadError(
                f"Payload size {len(raw_payload)} bytes exceeds maximum {max_size_bytes} bytes"
            )

        # 2. UTF-8 decoding
        try:
            payload_str = raw_payload.decode("utf-8")
        except UnicodeDecodeError as exc:
            raise MalformedPayloadError(f"Payload is not valid UTF-8: {exc}")

        # 3. JSON parsing
        try:
            payload = json.loads(payload_str)
        except json.JSONDecodeError as exc:
            raise MalformedPayloadError(f"Malformed JSON: {exc.msg} at line {exc.lineno} col {exc.colno}")

        if not isinstance(payload, dict):
            raise MalformedPayloadError(f"JSON payload must be an object/dict, got {type(payload).__name__}")

        # 4. Schema version check
        schema_version = payload.get("schema_version")
        if schema_version != SUPPORTED_SCHEMA_VERSION:
            raise UnsupportedSchemaVersionError(
                f"Unsupported schema version: '{schema_version}'; expected '{SUPPORTED_SCHEMA_VERSION}'"
            )

        # 5. JSON Schema validation (optimized short-circuit evaluation)
        validator = self._validators.get(parsed_topic.expected_schema)
        if not validator:
            raise SchemaValidationError(f"No schema validator compiled for: '{parsed_topic.expected_schema}'")

        err = next(validator.iter_errors(payload), None)
        if err is not None:
            err_path = ".".join(str(p) for p in err.absolute_path) or "root"
            raise SchemaValidationError(f"Schema validation failed at '{err_path}': {err.message}")

        # 6. Anti-spoofing Topic-to-Payload Identity Matching
        topic_entity = parsed_topic.entity_id
        if parsed_topic.domain == "device":
            payload_dev = payload.get("device_id")
            if payload_dev != topic_entity:
                raise IdentityMismatchError(
                    f"Device ID mismatch: topic specifies '{topic_entity}' but payload claims '{payload_dev}'"
                )
        elif parsed_topic.domain == "seat":
            payload_seat = payload.get("seat_code")
            if payload_seat != topic_entity:
                raise IdentityMismatchError(
                    f"Seat code mismatch: topic specifies '{topic_entity}' but payload claims '{payload_seat}'"
                )
        elif parsed_topic.domain == "gate":
            payload_gate = payload.get("gate_id")
            if payload_gate != topic_entity:
                raise IdentityMismatchError(
                    f"Gate ID mismatch: topic specifies '{topic_entity}' but payload claims '{payload_gate}'"
                )
        elif parsed_topic.domain == "zone":
            payload_zone = payload.get("zone_code")
            if payload_zone != topic_entity:
                raise IdentityMismatchError(
                    f"Zone code mismatch: topic specifies '{topic_entity}' but payload claims '{payload_zone}'"
                )

        # 7. Acoustic calibration claim invariant
        if parsed_topic.message_type == TelemetryMessageType.ACOUSTIC_SAMPLE:
            if payload.get("is_verified_spl") is True:
                raise MaliciousCalibrationClaimError(
                    "Device cannot self-assert is_verified_spl=True; field must be false"
                )

        return payload
