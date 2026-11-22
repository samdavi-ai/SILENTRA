"""
SILENTRA — Structured Logging Configuration
"""
import logging
import sys
from app.core.config import settings


def setup_logging() -> None:
    """Configures global structured logging for SILENTRA backend."""
    log_level = getattr(logging, settings.LOG_LEVEL.upper(), logging.INFO)

    log_format = (
        "[%(asctime)s] [%(process)d] [%(levelname)s] [%(name)s:%(lineno)d]: %(message)s"
    )
    date_format = "%Y-%m-%d %H:%M:%S"

    # Configure root logger
    logging.basicConfig(
        level=log_level,
        format=log_format,
        datefmt=date_format,
        handlers=[
            logging.StreamHandler(sys.stdout),
        ],
        force=True,
    )

    # Suppress overly verbose noisy third-party loggers in INFO mode
    if log_level <= logging.INFO:
        logging.getLogger("uvicorn.access").setLevel(logging.WARNING)
        logging.getLogger("aiosqlite").setLevel(logging.WARNING)


def get_logger(name: str) -> logging.Logger:
    """Returns a named logger configured with SILENTRA settings."""
    return logging.getLogger(name)
