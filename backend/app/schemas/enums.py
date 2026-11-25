"""
SILENTRA — Canonical Domain Enums & Provenance Types
"""
from enum import Enum


class UserRole(str, Enum):
    ADMIN = "ADMIN"
    LIBRARIAN = "LIBRARIAN"
    OPERATOR = "OPERATOR"
    VIEWER = "VIEWER"


class ZoneType(str, Enum):
    QUIET = "QUIET"
    COLLABORATIVE = "COLLABORATIVE"
    SILENT = "SILENT"
    GENERAL = "GENERAL"


class SeatType(str, Enum):
    DESK_CHAIR = "DESK_CHAIR"
    CARREL = "CARREL"
    STANDING = "STANDING"
    SOFA = "SOFA"


class SeatStatus(str, Enum):
    AVAILABLE = "AVAILABLE"
    OCCUPIED = "OCCUPIED"
    UNKNOWN = "UNKNOWN"
    SENSOR_OFFLINE = "SENSOR_OFFLINE"
    UNCONFIGURED = "UNCONFIGURED"
    MAINTENANCE = "MAINTENANCE"


class DeviceStatus(str, Enum):
    ONLINE = "ONLINE"
    OFFLINE = "OFFLINE"
    DEGRADED = "DEGRADED"


class SensorType(str, Enum):
    MICROSWITCH = "MICROSWITCH"
    BREAKBEAM = "BREAKBEAM"
    I2S_MIC = "I2S_MIC"
    ENVIRONMENTAL = "ENVIRONMENTAL"


class EventSource(str, Enum):
    HARDWARE = "HARDWARE"
    DEMO = "DEMO"
    SIMULATION = "SIMULATION"
    MANUAL = "MANUAL"


class DataOrigin(str, Enum):
    HARDWARE = "HARDWARE"
    DEMO = "DEMO"
    MANUAL = "MANUAL"


class GateDirection(str, Enum):
    IN = "IN"
    OUT = "OUT"


class AcousticDataOrigin(str, Enum):
    HARDWARE = "HARDWARE"
    DEMO = "DEMO"
    ESTIMATED = "ESTIMATED"


class CalibrationStatus(str, Enum):
    UNCALIBRATED = "UNCALIBRATED"
    FACTORY = "FACTORY"
    FIELD_CALIBRATED = "FIELD_CALIBRATED"
    SYNTHETIC = "SYNTHETIC"
    DERIVED = "DERIVED"


class AlertType(str, Enum):
    NOISE_VIOLATION = "NOISE_VIOLATION"
    SENSOR_FAULT = "SENSOR_FAULT"
    OVER_CAPACITY = "OVER_CAPACITY"
    INACTIVITY = "INACTIVITY"


class AlertSeverity(str, Enum):
    WARNING = "WARNING"
    CRITICAL = "CRITICAL"


class AlertLifecycleStatus(str, Enum):
    NORMAL = "NORMAL"
    WARNING = "WARNING"
    CRITICAL = "CRITICAL"
    ACKNOWLEDGED = "ACKNOWLEDGED"
    ESCALATED = "ESCALATED"
    DE_ESCALATED = "DE_ESCALATED"
    RESOLVED = "RESOLVED"


class AlertAcknowledgementStatus(str, Enum):
    UNACKNOWLEDGED = "UNACKNOWLEDGED"
    ACKNOWLEDGED = "ACKNOWLEDGED"
    RESOLVED = "RESOLVED"


class AllocationStatus(str, Enum):
    ACTIVE = "ACTIVE"
    COMPLETED = "COMPLETED"
    CANCELLED = "CANCELLED"
    NO_SHOW = "NO_SHOW"
