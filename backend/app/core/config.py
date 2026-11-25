"""
SILENTRA — Core Configuration & Application Settings
"""
import json
import re
from enum import Enum
from typing import List, Union
from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class AppMode(str, Enum):
    HYBRID = "HYBRID"                  # Hardware on mapped pins, simulation on unmonitored virtual desks
    HARDWARE_ONLY = "HARDWARE_ONLY"    # Exclusively physical sensors; simulator is off
    SIMULATION_ONLY = "SIMULATION_ONLY"# Full synthetic simulation; hardware disabled


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(".env", "../.env"),
        env_file_encoding="utf-8",
        case_sensitive=True,
        extra="ignore"
    )

    # General & Application Info
    ENVIRONMENT: str = "development"
    APP_NAME: str = "SILENTRA"
    APP_VERSION: str = "0.1.0"
    DEBUG: bool = True
    LOG_LEVEL: str = "INFO"
    SECRET_KEY: str = Field(
        default="silentra_dev_secret_key_change_in_production_min32chars",
        repr=False,
    )

    # Runtime Mode
    APP_MODE: AppMode = AppMode.HYBRID

    # Server & Networking
    BACKEND_HOST: str = "0.0.0.0"
    BACKEND_PORT: int = 8000
    BACKEND_CORS_ORIGINS: Union[List[str], str] = [
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:3000",
    ]

    # Database Configuration
    POSTGRES_SERVER: str = "localhost"
    POSTGRES_PORT: int = 5432
    POSTGRES_USER: str = "silentra_user"
    POSTGRES_PASSWORD: str = Field(default="silentra_password", repr=False)
    POSTGRES_DB: str = "silentra_db"
    DATABASE_URL: str = Field(
        default="postgresql+asyncpg://silentra_user:silentra_password@localhost:5432/silentra_db",
        repr=False,
    )
    SQLITE_DB_URL: str = "sqlite+aiosqlite:///./silentra_dev.db"
    USE_SQLITE_FALLBACK: bool = True

    # MQTT Broker Configuration (Eclipse Mosquitto)
    MQTT_BROKER_HOST: str = "localhost"
    MQTT_BROKER_PORT: int = 1883
    MQTT_CLIENT_ID: str = "silentra_backend_srv"
    MQTT_USERNAME: str = ""
    MQTT_PASSWORD: str = Field(default="", repr=False)
    MQTT_KEEPALIVE: int = 60
    MQTT_TOPIC_PREFIX: str = "silentra"
    ENABLE_MQTT_SUBSCRIBER: bool = False

    # Distributed Cache & Rate Limiting (Redis)
    REDIS_URL: Union[str, None] = None
    REDIS_RATE_LIMIT_ENABLED: bool = False
    REDIS_FAIL_CLOSED_AUTH: bool = False

    # Library Sensor Defaults
    PROTOTYPE_DEVICE_ID: str = "ESP32-DEV-PROTOTYPE-01"
    NOISE_THRESHOLD_DB_SPL: float = 65.0
    NOISE_WARNING_DURATION_SEC: int = 5
    INACTIVITY_TIMEOUT_MINUTES: int = 30

    @field_validator("BACKEND_CORS_ORIGINS", mode="before")
    @classmethod
    def assemble_cors_origins(cls, v: Union[str, List[str]]) -> List[str]:
        if isinstance(v, str):
            if v.startswith("[") and v.endswith("]"):
                try:
                    return json.loads(v)
                except Exception:
                    pass
            return [i.strip() for i in v.split(",") if i.strip()]
        elif isinstance(v, list):
            return v
        return []

    @model_validator(mode="after")
    def validate_production_security(self) -> "Settings":
        if self.ENVIRONMENT.lower() == "production":
            if (
                not self.SECRET_KEY
                or len(self.SECRET_KEY) < 32
                or self.SECRET_KEY.startswith("silentra_dev")
            ):
                raise ValueError(
                    "Production security failure: Insecure or default SECRET_KEY detected. "
                    "Production deployment requires a cryptographically strong SECRET_KEY with at least 32 characters."
                )
        return self

    @property
    def effective_db_url(self) -> str:
        """Returns the active database URL, adhering to SQLite fallback settings."""
        if self.USE_SQLITE_FALLBACK and "postgresql" in self.DATABASE_URL:
            return self.SQLITE_DB_URL
        return self.DATABASE_URL

    @property
    def safe_database_url(self) -> str:
        """Returns the active database URL with masked credentials for safe logging."""
        return re.sub(r":([^:@/]+)@", ":***@", self.effective_db_url)


settings = Settings()
