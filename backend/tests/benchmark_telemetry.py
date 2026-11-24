"""
SILENTRA — Telemetry Pipeline Benchmarking Harness
Executes baseline and post-optimization stress tests across Batches A-D.
"""
import asyncio
from datetime import datetime, timezone
import json
from pathlib import Path
import sys
import time
import tracemalloc
from typing import Dict, List, Tuple

# Ensure backend root is on sys.path
backend_root = Path(__file__).resolve().parents[1]
if str(backend_root) not in sys.path:
    sys.path.insert(0, str(backend_root))

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

# Ensure Windows selector loop
if sys.platform == "win32":
    try:
        asyncio.set_event_loop_policy(asyncio.WindowsSelectorEventLoopPolicy())
    except Exception:
        pass

from app.db.base import Base
from app.models.device import Device, SensorAssignment
from app.models.facility import Floor, Zone
from app.models.seat import Seat
from app.schemas.enums import (
    DataOrigin,
    DeviceStatus,
    SeatStatus,
    SeatType,
    SensorType,
    ZoneType,
)
from app.services.device_provisioning_service import DeviceProvisioningService
from app.mqtt.validator import MessageValidator
from app.mqtt.pipeline import TelemetryIngestionPipeline, TelemetryMetrics
from tests.load_generator import TelemetryLoadGenerator, BenchmarkResult, LatencySummary


async def setup_benchmark_environment():
    """Initializes high-performance SQLite engine and seeds load-testing topology."""
    engine = create_async_engine("sqlite+aiosqlite:///:memory:", echo=False)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    session_factory = async_sessionmaker(bind=engine, expire_on_commit=False, class_=AsyncSession)

    # Seed topology
    async with session_factory() as session:
        floor = Floor(
            floor_number=1,
            name="Level 1 Commons",
            width_meters=36.0,
            length_meters=24.0,
            max_capacity=200,
            is_active=True,
        )
        session.add(floor)
        await session.flush()

        zone = Zone(
            floor_id=floor.id,
            zone_code="ZN-01A",
            name="Quiet Study Zone",
            zone_type=ZoneType.QUIET,
            noise_threshold_db=55.0,
            capacity=50,
        )
        session.add(zone)
        await session.flush()

        seat_1 = Seat(
            floor_id=floor.id,
            zone_id=zone.id,
            seat_code="FL01-ZNA-S001",
            coord_x=5.0,
            coord_y=5.0,
            seat_type=SeatType.DESK_CHAIR,
            status=SeatStatus.AVAILABLE,
            is_monitored_by_hardware=True,
            is_simulated=False,
            data_origin=DataOrigin.HARDWARE,
        )
        seat_2 = Seat(
            floor_id=floor.id,
            zone_id=zone.id,
            seat_code="FL01-ZNA-S002",
            coord_x=7.0,
            coord_y=5.0,
            seat_type=SeatType.DESK_CHAIR,
            status=SeatStatus.AVAILABLE,
            is_monitored_by_hardware=True,
            is_simulated=False,
            data_origin=DataOrigin.HARDWARE,
        )
        session.add_all([seat_1, seat_2])
        await session.flush()

        # Seed load devices
        devices = [
            Device(device_code="ESP32-LOAD-001", mac_address="AA:BB:CC:DD:01:01", floor_id=floor.id, status=DeviceStatus.ONLINE),
            Device(device_code="ESP32-LOAD-002", mac_address="AA:BB:CC:DD:01:02", floor_id=floor.id, status=DeviceStatus.ONLINE),
            Device(device_code="ESP32-LOAD-003", mac_address="AA:BB:CC:DD:01:03", floor_id=floor.id, status=DeviceStatus.ONLINE),
            Device(device_code="ESP32-LOAD-004", mac_address="AA:BB:CC:DD:01:04", floor_id=floor.id, status=DeviceStatus.ONLINE),
            Device(device_code="ESP32-LOAD-005", mac_address="AA:BB:CC:DD:01:05", floor_id=floor.id, status=DeviceStatus.ONLINE),
            # Prototype device (strictly OFFLINE / UNCOMMISSIONED)
            Device(device_code="ESP32-DEV-PROTOTYPE-01", mac_address="AA:BB:CC:DD:EE:99", floor_id=floor.id, status=DeviceStatus.OFFLINE),
        ]
        session.add_all(devices)
        await session.flush()

        # Sensor assignments
        assignments = [
            SensorAssignment(device_id=devices[0].id, sensor_type=SensorType.MICROSWITCH, channel_or_pin="GPIO_14", target_seat_id=seat_1.id, is_active=True),
            SensorAssignment(device_id=devices[1].id, sensor_type=SensorType.MICROSWITCH, channel_or_pin="GPIO_15", target_seat_id=seat_2.id, is_active=True),
            SensorAssignment(device_id=devices[2].id, sensor_type=SensorType.BREAKBEAM, channel_or_pin="GPIO_16", target_floor_id=floor.id, is_active=True),
            SensorAssignment(device_id=devices[3].id, sensor_type=SensorType.I2S_MIC, channel_or_pin="I2S_PORT0", target_zone_id=zone.id, is_active=True),
        ]
        session.add_all(assignments)
        await session.commit()

    # Provision and commission devices
    prov = DeviceProvisioningService()
    prov.provision_device("ESP32-LOAD-001", assigned_seats=["FL01-ZNA-S001"])
    prov.commission_device("ESP32-LOAD-001")

    prov.provision_device("ESP32-LOAD-002", assigned_seats=["FL01-ZNA-S002"])
    prov.commission_device("ESP32-LOAD-002")

    prov.provision_device("ESP32-LOAD-003", assigned_gates=["FL01-GATE-MAIN"])
    prov.commission_device("ESP32-LOAD-003")

    prov.provision_device("ESP32-LOAD-004", assigned_zones=["ZN-01A"])
    prov.commission_device("ESP32-LOAD-004")

    prov.provision_device("ESP32-LOAD-005", assigned_seats=["FL01-ZNA-S001"])
    prov.commission_device("ESP32-LOAD-005")

    return engine, session_factory, prov


async def run_benchmark_batch(
    pipeline: TelemetryIngestionPipeline,
    batch_name: str,
    messages: List[Tuple[str, bytes, int]],
) -> BenchmarkResult:
    """Executes a benchmark run for a given batch of messages."""
    tracemalloc.start()
    latencies: List[float] = []
    accepted = 0
    duplicates = 0
    quarantined = 0
    rejected = 0
    failed = 0

    start_time = time.perf_counter()

    for topic, payload, qos in messages:
        t0 = time.perf_counter()
        res = await pipeline.ingest_message(topic, payload, qos=qos)
        elapsed_ms = (time.perf_counter() - t0) * 1000
        latencies.append(elapsed_ms)

        if res.status == "ACCEPTED":
            accepted += 1
        elif res.status == "DUPLICATE":
            duplicates += 1
        elif res.status == "QUARANTINED":
            quarantined += 1
        elif res.status == "REJECTED":
            rejected += 1
        elif res.status == "FAILED":
            failed += 1

    total_duration = time.perf_counter() - start_time
    _, peak_bytes = tracemalloc.get_traced_memory()
    tracemalloc.stop()

    throughput = len(messages) / total_duration if total_duration > 0 else 0.0

    return BenchmarkResult(
        batch_name=batch_name,
        total_messages=len(messages),
        duration_seconds=total_duration,
        throughput_msgs_per_sec=throughput,
        accepted_count=accepted,
        duplicate_count=duplicates,
        quarantined_count=quarantined,
        rejected_count=rejected,
        failed_count=failed,
        e2e_latency=LatencySummary.from_samples(latencies),
        peak_memory_mb=peak_bytes / (1024 * 1024),
        queue_high_water_mark=pipeline.metrics.queue_high_water_mark,
    )


async def main():
    engine, session_factory, prov = await setup_benchmark_environment()
    generator = TelemetryLoadGenerator()
    pipeline = TelemetryIngestionPipeline(
        session_factory=session_factory,
        validator=MessageValidator(),
        provisioning_service=prov,
        metrics=TelemetryMetrics(),
    )

    batches = [
        ("Batch A (100)", 100),
        ("Batch B (1,000)", 1000),
        ("Batch C (5,000)", 5000),
    ]

    print("================================================================================")
    print("SILENTRA TELEMETRY INGESTION PERFORMANCE BENCHMARK (BASELINE)")
    print("================================================================================")

    results = []
    for name, count in batches:
        print(f"\nGenerating {name} ({count} messages)...")
        workload = generator.generate_workload_batch(count)
        print(f"Running {name}...")
        res = await run_benchmark_batch(pipeline, name, workload)
        results.append(res)
        print(f"Result for {name}:")
        print(f"  Throughput: {res.throughput_msgs_per_sec:.2f} msgs/sec")
        print(f"  Duration:   {res.duration_seconds:.3f} s")
        print(f"  Latency:    Mean={res.e2e_latency.mean_ms:.2f}ms | P50={res.e2e_latency.p50_ms:.2f}ms | P95={res.e2e_latency.p95_ms:.2f}ms | P99={res.e2e_latency.p99_ms:.2f}ms | Max={res.e2e_latency.max_ms:.2f}ms")
        print(f"  Outcomes:   Accepted={res.accepted_count} | Duplicates={res.duplicate_count} | Quarantined={res.quarantined_count} | Rejected={res.rejected_count} | Failed={res.failed_count}")
        print(f"  Memory:     Peak={res.peak_memory_mb:.2f} MB")

    await engine.dispose()
    print("\nBenchmark complete.")


if __name__ == "__main__":
    asyncio.run(main())
