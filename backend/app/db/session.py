"""
SILENTRA — Asynchronous Database Session & Diagnostic Connectivity Probing
"""
import asyncio
import time
from typing import AsyncGenerator, Dict, Tuple, Any
from sqlalchemy import text
from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)
from app.core.config import settings
from app.core.logging import get_logger
from sqlalchemy import event

logger = get_logger("db.session")

# Create asynchronous SQLAlchemy engine
engine: AsyncEngine = create_async_engine(
    settings.effective_db_url,
    echo=False,
    pool_pre_ping=True,
    future=True,
)


@event.listens_for(engine.sync_engine, "connect")
def _set_sqlite_pragma(dbapi_connection, connection_record):
    """Enforce foreign key constraints on SQLite connections to match PostgreSQL semantics."""
    try:
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()
    except Exception:
        pass

# Async session factory
AsyncSessionLocal = async_sessionmaker(
    bind=engine,
    autocommit=False,
    autoflush=False,
    expire_on_commit=False,
    class_=AsyncSession,
)


async def get_db() -> AsyncGenerator[AsyncSession, None]:
    """FastAPI dependency yielding an async database session."""
    async with AsyncSessionLocal() as session:
        try:
            yield session
        finally:
            await session.close()


async def check_database_connection(
    target_engine: AsyncEngine = None,
    timeout_seconds: float = 2.0,
) -> Tuple[bool, Dict[str, Any]]:
    """
    Truthfully probes database connectivity.
    Executes 'SELECT 1' with timeout without exposing credentials in error output.
    Returns (is_connected, details_dict).
    """
    active_engine = target_engine or engine
    start_time = time.perf_counter()
    url_obj = active_engine.url
    dialect_name = url_obj.get_dialect().name if hasattr(url_obj, "get_dialect") else "unknown"

    try:
        async def _ping():
            async with active_engine.connect() as conn:
                await conn.execute(text("SELECT 1"))

        await asyncio.wait_for(_ping(), timeout=timeout_seconds)
        latency_ms = round((time.perf_counter() - start_time) * 1000, 2)
        return True, {
            "connected": True,
            "dialect": dialect_name,
            "database": url_obj.database or "memory",
            "latency_ms": latency_ms,
        }
    except asyncio.TimeoutError:
        logger.warning("Database connectivity probe timed out after %.2fs", timeout_seconds)
        return False, {
            "connected": False,
            "dialect": dialect_name,
            "error": f"Database probe timed out after {timeout_seconds}s",
        }
    except Exception as exc:
        # Sanitize error message to prevent credential disclosure
        err_msg = str(exc)
        if "@" in err_msg and ":" in err_msg:
            # Mask potential user:pass in connection strings
            import re
            err_msg = re.sub(r":([^:@/]+)@", ":***@", err_msg)
        logger.warning("Database connectivity probe failed: %s", err_msg)
        return False, {
            "connected": False,
            "dialect": dialect_name,
            "error": f"Database unreachable: {err_msg}",
        }
