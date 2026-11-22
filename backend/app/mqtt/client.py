"""
SILENTRA — MQTT Broker Diagnostic Connectivity Probing
"""
import asyncio
import time
from typing import Dict, Tuple, Any
from app.core.config import settings
from app.core.logging import get_logger

logger = get_logger("mqtt.probe")


async def check_mqtt_connection(
    host: str = None,
    port: int = None,
    timeout_seconds: float = 2.0,
) -> Tuple[bool, Dict[str, Any]]:
    """
    Truthfully probes MQTT broker reachability via TCP socket connection.
    Returns (is_connected, details_dict).
    A running application process must NEVER claim MQTT readiness unless the broker actually responds.
    """
    target_host = host or settings.MQTT_BROKER_HOST
    target_port = port or settings.MQTT_BROKER_PORT
    start_time = time.perf_counter()

    try:
        reader, writer = await asyncio.wait_for(
            asyncio.open_connection(target_host, target_port),
            timeout=timeout_seconds,
        )
        latency_ms = round((time.perf_counter() - start_time) * 1000, 2)
        writer.close()
        await writer.wait_closed()

        return True, {
            "connected": True,
            "broker": f"{target_host}:{target_port}",
            "latency_ms": latency_ms,
        }
    except asyncio.TimeoutError:
        logger.warning(
            "MQTT broker probe timed out at %s:%d after %.2fs",
            target_host,
            target_port,
            timeout_seconds,
        )
        return False, {
            "connected": False,
            "broker": f"{target_host}:{target_port}",
            "error": f"Connection timed out after {timeout_seconds}s",
        }
    except Exception as exc:
        logger.warning(
            "MQTT broker probe failed at %s:%d: %s",
            target_host,
            target_port,
            str(exc),
        )
        return False, {
            "connected": False,
            "broker": f"{target_host}:{target_port}",
            "error": f"Broker unreachable: {str(exc)}",
        }
