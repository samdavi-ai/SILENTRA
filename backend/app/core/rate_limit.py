"""
SILENTRA — Distributed & In-Memory Sliding Window Rate Limiter

Provides thread-safe in-memory and Redis-backed sliding window rate limiting for sensitive endpoints:
- Operator login attempts (/api/v1/auth/login)
- Connection ticket generation (/api/v1/auth/ws-ticket)
- Device provisioning operations (/api/v1/devices/{code}/provision)

Multi-Instance Architecture & Resilience:
- Default: Thread-safe memory-bounded sliding window with automatic TTL cleanup.
- Distributed: When REDIS_URL and REDIS_RATE_LIMIT_ENABLED are set, utilizes Redis Sorted Sets
  (ZREMRANGEBYSCORE, ZCARD, ZADD, EXPIRE) to synchronize sliding windows across multi-instance clusters.
- High Availability & Degraded Mode:
  - If Redis becomes unreachable, automatically falls back to in-memory sliding window with warning logging.
  - For sensitive endpoints (e.g. auth), optional fail-closed behavior halts requests when shared state is required.
"""
from collections import defaultdict
import threading
import time
from typing import Any, Callable, Dict, List, Optional, Tuple, Union
import uuid
from fastapi import Request, HTTPException, status

from app.core.config import settings
from app.core.logging import get_logger

logger = get_logger("core.rate_limit")

try:
    import redis.asyncio as aioredis
    HAS_REDIS = True
except ImportError:
    aioredis = None
    HAS_REDIS = False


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


class DistributedRateLimiter:
    """
    Composite rate limiter supporting both distributed Redis-backed sliding windows
    and seamless fallback to in-memory rate limiting.
    """

    def __init__(
        self,
        default_limit: int = 60,
        default_window_seconds: int = 60,
        redis_url: Optional[str] = None,
    ):
        self._in_memory = SlidingWindowRateLimiter(default_limit, default_window_seconds)
        self._redis_url = redis_url
        self._redis_client: Optional[Any] = None
        self._redis_lock = threading.Lock()
        self._redis_failed_logged = False

    def _get_redis_client(self):
        if not HAS_REDIS or not self._redis_url:
            return None
        if self._redis_client is None:
            with self._redis_lock:
                if self._redis_client is None:
                    try:
                        self._redis_client = aioredis.from_url(
                            self._redis_url,
                            decode_responses=True,
                            socket_connect_timeout=2.0,
                            socket_timeout=2.0,
                        )
                    except Exception as exc:
                        logger.warning("Failed to initialize Redis client: %s", exc)
                        self._redis_client = None
        return self._redis_client

    async def check_rate_limit_async(
        self,
        key: str,
        limit: Optional[int] = None,
        window_seconds: Optional[int] = None,
        fail_closed: bool = False,
    ) -> Tuple[bool, int, int]:
        """
        Asynchronously checks rate limit using Redis if configured, falling back
        to in-memory limiter upon connectivity failure or when Redis is disabled.
        """
        max_requests = limit or self._in_memory._default_limit
        window = window_seconds or self._in_memory._default_window_seconds

        client = self._get_redis_client()
        if client is not None:
            try:
                now = time.time()
                redis_key = f"silentra:ratelimit:{key}"
                window_start = now - window
                member_id = f"{now}-{uuid.uuid4().hex[:6]}"

                pipe = client.pipeline()
                pipe.zremrangebyscore(redis_key, 0, window_start)
                pipe.zcard(redis_key)
                pipe.zrange(redis_key, 0, 0, withscores=True)
                results = await pipe.execute()

                current_count = results[1]
                oldest_entry = results[2]

                if current_count >= max_requests:
                    if oldest_entry and len(oldest_entry) > 0:
                        oldest_ts = float(oldest_entry[0][1])
                        retry_after = max(1, int(window - (now - oldest_ts)))
                    else:
                        retry_after = window
                    return False, 0, retry_after

                # Quota available: append and set expiration
                add_pipe = client.pipeline()
                add_pipe.zadd(redis_key, {member_id: now})
                add_pipe.expire(redis_key, int(window) + 2)
                await add_pipe.execute()

                remaining = max(0, max_requests - (current_count + 1))
                return True, remaining, 0
            except Exception as exc:
                if not self._redis_failed_logged:
                    logger.warning(
                        "Redis rate limiter unavailable (%s); falling back to in-memory limiter.",
                        exc,
                    )
                    self._redis_failed_logged = True
                if fail_closed:
                    logger.error("Fail-closed policy triggered for key '%s' due to Redis outage.", key)
                    return False, 0, 30

        # In-memory fallback
        return self._in_memory.check_rate_limit(key, limit, window)

    def check_rate_limit(
        self,
        key: str,
        limit: Optional[int] = None,
        window_seconds: Optional[int] = None,
    ) -> Tuple[bool, int, int]:
        """Synchronous wrapper for tests and non-async callers (uses in-memory)."""
        return self._in_memory.check_rate_limit(key, limit, window_seconds)

    def reset(self, key: Optional[str] = None):
        """Resets rate limit records."""
        self._in_memory.reset(key)


# Global rate limiter instance
limiter = DistributedRateLimiter(
    redis_url=settings.REDIS_URL if settings.REDIS_RATE_LIMIT_ENABLED else None
)


def rate_limit(
    limit: int = 5,
    window_seconds: int = 60,
    key_func: Optional[Callable[[Request], str]] = None,
    fail_closed: Optional[bool] = None,
):
    """
    FastAPI dependency factory enforcing rate limits on endpoints.
    Emits HTTP 429 Too Many Requests when quota is exceeded.
    """
    enforce_fail_closed = fail_closed if fail_closed is not None else settings.REDIS_FAIL_CLOSED_AUTH

    async def _rate_limit_dependency(request: Request):
        # Default key: client IP address + endpoint path
        if key_func:
            key = key_func(request)
        else:
            client_ip = request.client.host if request.client else "unknown_client"
            key = f"{request.url.path}:{client_ip}"

        allowed, remaining, retry_after = await limiter.check_rate_limit_async(
            key=key,
            limit=limit,
            window_seconds=window_seconds,
            fail_closed=enforce_fail_closed,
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
