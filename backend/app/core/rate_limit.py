"""
SILENTRA — Process-Local Sliding Window Rate Limiter & Abuse Protection

Provides thread-safe in-memory sliding window rate limiting for sensitive endpoints:
- Operator login attempts (/api/v1/auth/login)
- Connection ticket generation (/api/v1/auth/ws-ticket)
- Device provisioning operations (/api/v1/devices/{code}/provision)

Architecture & Limitations:
- Memory-bounded sliding window with automatic TTL cleanup preventing memory leaks.
- Emits HTTP 429 Too Many Requests with standard 'Retry-After' header.
- Multi-instance limitation: Process-local rate limiting enforces bounds per backend process.
  In a distributed multi-node deployment, sticky routing or a shared cache (e.g., Redis)
  is required for globally aggregated counts.
"""
from collections import defaultdict
import threading
import time
from typing import Callable, Dict, List, Optional, Tuple
from fastapi import Request, HTTPException, status


class SlidingWindowRateLimiter:
    """
    Thread-safe in-memory sliding window rate limiter.
    """

    def __init__(self, default_limit: int = 60, default_window_seconds: int = 60):
        self._default_limit = default_limit
        self._default_window_seconds = default_window_seconds
        # key -> list of timestamp floats
        self._storage: Dict[str, List[float]] = defaultdict(list)
        self._lock = threading.Lock()
        self._last_cleanup = time.time()
        self._cleanup_interval_seconds = 300  # Clean every 5 minutes

    def _cleanup_stale(self, now: float):
        """Purges keys whose timestamps are entirely outside their sliding window."""
        stale_keys = []
        for key, timestamps in self._storage.items():
            valid = [ts for ts in timestamps if now - ts < self._default_window_seconds]
            if not valid:
                stale_keys.append(key)
            else:
                self._storage[key] = valid
        for k in stale_keys:
            self._storage.pop(k, None)
        self._last_cleanup = now

    def check_rate_limit(
        self,
        key: str,
        limit: Optional[int] = None,
        window_seconds: Optional[int] = None,
    ) -> Tuple[bool, int, int]:
        """
        Evaluates whether an operation under 'key' exceeds the rate limit.
        Returns: (is_allowed: bool, remaining_quota: int, retry_after_seconds: int)
        """
        max_requests = limit or self._default_limit
        window = window_seconds or self._default_window_seconds
        now = time.time()

        with self._lock:
            # Periodic cleanup
            if now - self._last_cleanup > self._cleanup_interval_seconds:
                self._cleanup_stale(now)

            timestamps = self._storage[key]
            # Retain only timestamps within the active sliding window
            valid_timestamps = [ts for ts in timestamps if now - ts < window]
            self._storage[key] = valid_timestamps

            if len(valid_timestamps) >= max_requests:
                # Quota exhausted
                oldest_timestamp = valid_timestamps[0]
                retry_after = max(1, int(window - (now - oldest_timestamp)))
                return False, 0, retry_after

            # Quota available: record current invocation
            self._storage[key].append(now)
            remaining = max(0, max_requests - len(self._storage[key]))
            return True, remaining, 0

    def reset(self, key: Optional[str] = None):
        """Resets rate limit records (primarily for test fixture teardowns)."""
        with self._lock:
            if key:
                self._storage.pop(key, None)
            else:
                self._storage.clear()


# Global rate limiter instance
limiter = SlidingWindowRateLimiter()


def rate_limit(
    limit: int = 5,
    window_seconds: int = 60,
    key_func: Optional[Callable[[Request], str]] = None,
):
    """
    FastAPI dependency factory enforcing rate limits on endpoints.
    Emits HTTP 429 Too Many Requests when quota is exceeded.
    """
    async def _rate_limit_dependency(request: Request):
        # Default key: client IP address + endpoint path
        if key_func:
            key = key_func(request)
        else:
            client_ip = request.client.host if request.client else "unknown_client"
            key = f"{request.url.path}:{client_ip}"

        allowed, remaining, retry_after = limiter.check_rate_limit(
            key=key,
            limit=limit,
            window_seconds=window_seconds,
        )

        if not allowed:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail={
                    "code": "RATE_LIMIT_EXCEEDED",
                    "message": f"Rate limit exceeded. Maximum {limit} requests per {window_seconds}s.",
                    "retry_after_seconds": retry_after,
                },
                headers={"Retry-After": str(retry_after)},
            )

    return _rate_limit_dependency
