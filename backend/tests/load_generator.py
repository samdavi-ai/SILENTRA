"""
SILENTRA — Synthetic MQTT Telemetry Load Generator & Performance Profiler
Enables reproducible, parameterized stress and benchmarking without physical hardware.
"""
import asyncio
from dataclasses import dataclass, field
from datetime import datetime, timezone, timedelta
import json
import math
import random
import time
import tracemalloc
from typing import Any, Dict, List, Optional, Tuple
import uuid


@dataclass
class LatencySummary:
    """Statistical summary of latencies in milliseconds."""
    count: int = 0
    mean_ms: float = 0.0
    min_ms: float = 0.0
    max_ms: float = 0.0
    p50_ms: float = 0.0
    p90_ms: float = 0.0
    p95_ms: float = 0.0
    p99_ms: float = 0.0

    @classmethod
    def from_samples(cls, samples: List[float]) -> "LatencySummary":
        if not samples:
            return cls()
        sorted_samples = sorted(samples)
        count = len(sorted_samples)
        mean_val = sum(sorted_samples) / count

        def percentile(p: float) -> float:
            idx = int(math.ceil(p * count)) - 1
            idx = max(0, min(idx, count - 1))
            return sorted_samples[idx]

        return cls(
            count=count,
            mean_ms=round(mean_val, 3),
            min_ms=round(sorted_samples[0], 3),
            max_ms=round(sorted_samples[-1], 3),
            p50_ms=round(percentile(0.50), 3),
            p90_ms=round(percentile(0.90), 3),
            p95_ms=round(percentile(0.95), 3),
            p99_ms=round(percentile(0.99), 3),
        )


@dataclass
class BenchmarkResult:
    """Comprehensive performance benchmark outcome."""
    batch_name: str
    total_messages: int
    duration_seconds: float
    throughput_msgs_per_sec: float
    accepted_count: int = 0
    duplicate_count: int = 0
    quarantined_count: int = 0
    rejected_count: int = 0
    failed_count: int = 0
    e2e_latency: LatencySummary = field(default_factory=LatencySummary)
    peak_memory_mb: float = 0.0
    queue_high_water_mark: int = 0

    def to_dict(self) -> Dict[str, Any]:
        return {
            "batch_name": self.batch_name,
            "total_messages": self.total_messages,
            "duration_seconds": round(self.duration_seconds, 3),
            "throughput_msgs_per_sec": round(self.throughput_msgs_per_sec, 2),
            "accepted": self.accepted_count,
            "duplicates": self.duplicate_count,
            "quarantined": self.quarantined_count,
            "rejected": self.rejected_count,
            "failed": self.failed_count,
            "latency": {
                "mean_ms": self.e2e_latency.mean_ms,
                "p50_ms": self.e2e_latency.p50_ms,
                "p95_ms": self.e2e_latency.p95_ms,
                "p99_ms": self.e2e_latency.p99_ms,
                "max_ms": self.e2e_latency.max_ms,
            },
            "peak_memory_mb": round(self.peak_memory_mb, 2),
            "queue_high_water_mark": self.queue_high_water_mark,
        }


class TelemetryLoadGenerator:
    """
    Thread-safe, deterministic synthetic load generator producing authentic
    SILENTRA MQTT payloads and topics.
    """

    def __init__(
        self,
        building_id: str = "main-lib",
        env: str = "dev",
        seed: int = 42,
    ):
        self.building_id = building_id
        self.env = env
        self.rng = random.Random(seed)
        self.sequence_counters: Dict[str, int] = {}

    def _next_seq(self, device_id: str) -> int:
        cur = self.sequence_counters.get(device_id, 0) + 1
        self.sequence_counters[device_id] = cur
        return cur

    def generate_heartbeat(
        self,
        device_id: str = "ESP32-LOAD-001",
        mac_address: str = "AA:BB:CC:DD:01:01",
    ) -> Tuple[str, bytes]:
        topic = f"silentra/{self.env}/{self.building_id}/device/{device_id}/heartbeat"
        payload = {
            "schema_version": "1.0.0",
            "message_id": str(uuid.uuid4()),
            "device_id": device_id,
            "mac_address": mac_address,
            "sequence_number": self._next_seq(device_id),
            "firmware_version": "1.0.0",
            "uptime_seconds": self.rng.randint(10, 86400),
            "wifi_rssi_dbm": self.rng.randint(-85, -45),
            "free_heap_bytes": self.rng.randint(100000, 250000),
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "data_origin": "HARDWARE",
            "sensors_healthy": {"seat_switch": True, "mic_i2s": True},
        }
        return topic, json.dumps(payload).encode("utf-8")

    def generate_availability(
        self,
        device_id: str = "ESP32-LOAD-001",
        mac_address: str = "AA:BB:CC:DD:01:01",
        status: str = "ONLINE",
    ) -> Tuple[str, bytes]:
        topic = f"silentra/{self.env}/{self.building_id}/device/{device_id}/availability"
        payload = {
            "schema_version": "1.0.0",
            "message_id": str(uuid.uuid4()),
            "device_id": device_id,
            "mac_address": mac_address,
            "status": status,
            "reason": "BOOT_HANDSHAKE" if status == "ONLINE" else "GRACEFUL_SHUTDOWN",
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "data_origin": "HARDWARE",
        }
        return topic, json.dumps(payload).encode("utf-8")

    def generate_occupancy(
        self,
        device_id: str = "ESP32-LOAD-001",
        seat_code: str = "FL01-ZNA-S001",
        channel_or_pin: str = "GPIO_14",
        is_occupied: Optional[bool] = None,
    ) -> Tuple[str, bytes]:
        topic = f"silentra/{self.env}/{self.building_id}/seat/{seat_code}/occupancy"
        occupied = self.rng.choice([True, False]) if is_occupied is None else is_occupied
        payload = {
            "schema_version": "1.0.0",
            "message_id": str(uuid.uuid4()),
            "device_id": device_id,
            "seat_code": seat_code,
            "channel_or_pin": channel_or_pin,
            "sequence_number": self._next_seq(device_id),
            "is_occupied": occupied,
            "raw_state": 0 if occupied else 1,
            "debounce_duration_ms": 1500,
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "data_origin": "HARDWARE",
        }
        return topic, json.dumps(payload).encode("utf-8")

    def generate_entry_exit(
        self,
        device_id: str = "ESP32-LOAD-003",
        gate_id: str = "FL01-GATE-MAIN",
        floor_number: int = 1,
        direction: Optional[str] = None,
    ) -> Tuple[str, bytes]:
        topic = f"silentra/{self.env}/{self.building_id}/gate/{gate_id}/passage"
        dir_val = direction or self.rng.choice(["IN", "OUT"])
        payload = {
            "schema_version": "1.0.0",
            "message_id": str(uuid.uuid4()),
            "device_id": device_id,
            "gate_id": gate_id,
            "floor_number": floor_number,
            "sequence_number": self._next_seq(device_id),
            "direction": dir_val,
            "transit_duration_ms": self.rng.randint(200, 1200),
            "beam_sequence": ["BEAM_A", "BEAM_B"] if dir_val == "IN" else ["BEAM_B", "BEAM_A"],
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "data_origin": "HARDWARE",
        }
        return topic, json.dumps(payload).encode("utf-8")

    def generate_acoustic_sample(
        self,
        device_id: str = "ESP32-LOAD-004",
        zone_code: str = "ZN-01A",
        channel_or_pin: str = "I2S_PORT0",
    ) -> Tuple[str, bytes]:
        topic = f"silentra/{self.env}/{self.building_id}/zone/{zone_code}/noise"
        payload = {
            "schema_version": "1.0.0",
            "message_id": str(uuid.uuid4()),
            "device_id": device_id,
            "zone_code": zone_code,
            "channel_or_pin": channel_or_pin,
            "sequence_number": self._next_seq(device_id),
            "sample_window_ms": 2000,
            "raw_digital_rms": round(self.rng.uniform(120.0, 4500.0), 2),
            "raw_digital_peak": round(self.rng.uniform(500.0, 9500.0), 2),
            "is_device_calibrated": False,
            "is_verified_spl": False,  # Strict invariant: uncalibrated physical sensor cannot assert verified SPL
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "data_origin": "HARDWARE",
        }
        return topic, json.dumps(payload).encode("utf-8")

    def generate_diagnostics(
        self,
        device_id: str = "ESP32-LOAD-005",
    ) -> Tuple[str, bytes]:
        topic = f"silentra/{self.env}/{self.building_id}/device/{device_id}/diagnostics"
        payload = {
            "schema_version": "1.0.0",
            "message_id": str(uuid.uuid4()),
            "device_id": device_id,
            "sequence_number": self._next_seq(device_id),
            "error_code": "ERR_I2S_BUFFER_WARN",
            "severity": "WARNING",
            "component": "I2S_AUDIO",
            "diagnostic_message": "Ring buffer overflow threshold warning 85%",
            "stack_watermark_bytes": self.rng.randint(2048, 8192),
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "data_origin": "HARDWARE",
        }
        return topic, json.dumps(payload).encode("utf-8")

    def generate_malformed(self) -> Tuple[str, bytes]:
        topic = f"silentra/{self.env}/{self.building_id}/seat/FL01-ZNA-S001/occupancy"
        # Invalid JSON syntax
        return topic, b'{"schema_version": "1.0.0", "broken_json_syntax": '

    def generate_workload_batch(
        self,
        count: int,
        mix: Optional[Dict[str, float]] = None,
    ) -> List[Tuple[str, bytes, int]]:
        """
        Generates a balanced, parameterized workload batch of (topic, raw_payload, qos).
        Supports duplicate generation and malformed message injection.
        """
        mix = mix or {
            "occupancy": 0.40,
            "acoustic": 0.20,
            "heartbeat": 0.15,
            "entry_exit": 0.10,
            "diagnostics": 0.05,
            "availability": 0.05,
            "duplicate": 0.03,
            "malformed": 0.02,
        }

        batch: List[Tuple[str, bytes, int]] = []
        recent_valid_messages: List[Tuple[str, bytes]] = []

        for _ in range(count):
            r = self.rng.random()
            cumulative = 0.0

            if r < (cumulative := cumulative + mix["occupancy"]):
                seat_code = self.rng.choice(["FL01-ZNA-S001", "FL01-ZNA-S002"])
                dev_id = "ESP32-LOAD-001" if seat_code == "FL01-ZNA-S001" else "ESP32-LOAD-002"
                pin = "GPIO_14" if seat_code == "FL01-ZNA-S001" else "GPIO_15"
                t, p = self.generate_occupancy(device_id=dev_id, seat_code=seat_code, channel_or_pin=pin)
                recent_valid_messages.append((t, p))
                batch.append((t, p, 1))

            elif r < (cumulative := cumulative + mix["acoustic"]):
                t, p = self.generate_acoustic_sample()
                recent_valid_messages.append((t, p))
                batch.append((t, p, 1))

            elif r < (cumulative := cumulative + mix["heartbeat"]):
                dev = self.rng.choice(["ESP32-LOAD-001", "ESP32-LOAD-002", "ESP32-LOAD-003", "ESP32-LOAD-004", "ESP32-LOAD-005"])
                t, p = self.generate_heartbeat(device_id=dev)
                recent_valid_messages.append((t, p))
                batch.append((t, p, 1))

            elif r < (cumulative := cumulative + mix["entry_exit"]):
                t, p = self.generate_entry_exit()
                recent_valid_messages.append((t, p))
                batch.append((t, p, 1))

            elif r < (cumulative := cumulative + mix["diagnostics"]):
                t, p = self.generate_diagnostics()
                recent_valid_messages.append((t, p))
                batch.append((t, p, 1))

            elif r < (cumulative := cumulative + mix["availability"]):
                dev = self.rng.choice(["ESP32-LOAD-001", "ESP32-LOAD-002"])
                t, p = self.generate_availability(device_id=dev)
                recent_valid_messages.append((t, p))
                batch.append((t, p, 1))

            elif r < (cumulative := cumulative + mix["duplicate"]) and recent_valid_messages:
                # Re-publish an identical message to test deduplication
                dup_t, dup_p = self.rng.choice(recent_valid_messages)
                batch.append((dup_t, dup_p, 1))

            else:
                # Malformed / poisoned
                t, p = self.generate_malformed()
                batch.append((t, p, 1))

        return batch
