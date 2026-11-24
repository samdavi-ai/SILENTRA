"""
SILENTRA — Alembic Migration Execution & Reversibility Tests

Verifies:
1. Migration upgrade head creates all expected tables
2. Migration downgrade to base removes all tables cleanly
3. Re-upgrade cycle restores tables without migration drift
"""
import os
import pytest
from alembic.config import Config
from alembic import command
from sqlalchemy import create_engine, inspect


@pytest.fixture
def alembic_cfg(tmp_path):
    """Generates an Alembic config pointing to an isolated temporary SQLite database."""
    test_db_path = tmp_path / "migration_test.db"
    async_db_url = f"sqlite+aiosqlite:///{test_db_path}"
    sync_db_url = f"sqlite:///{test_db_path}"

    base_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
    ini_path = os.path.join(base_dir, "alembic.ini")
    script_loc = os.path.join(base_dir, "alembic")

    cfg = Config(ini_path)
    cfg.set_main_option("script_location", script_loc)
    cfg.set_main_option("sqlalchemy.url", async_db_url)
    return cfg, sync_db_url


def test_alembic_upgrade_downgrade_cycle(alembic_cfg):
    """Verify that Alembic migrations upgrade and downgrade cleanly without errors."""
    cfg, sync_db_url = alembic_cfg
    sync_engine = create_engine(sync_db_url)

    # 1. Upgrade to head
    command.upgrade(cfg, "head")

    inspector = inspect(sync_engine)
    tables_after_upgrade = set(inspector.get_table_names())
    expected_tables = {
        "floors",
        "zones",
        "seats",
        "devices",
        "sensor_assignments",
        "users",
        "students",
        "occupancy_events",
        "entry_exit_events",
        "noise_readings",
        "alerts",
        "alert_transitions",
        "seat_allocations",
        "ingested_messages",
        "quarantine_messages",
        "outbox_events",
        "alembic_version",
    }
    missing_tables = expected_tables - tables_after_upgrade
    assert not missing_tables, f"Tables missing after migration upgrade: {missing_tables}"

    # 2. Downgrade to base
    command.downgrade(cfg, "base")

    inspector = inspect(sync_engine)
    tables_after_downgrade = set(inspector.get_table_names()) - {"alembic_version"}
    assert len(tables_after_downgrade) == 0, f"Tables remaining after downgrade: {tables_after_downgrade}"

    # 3. Re-upgrade to head
    command.upgrade(cfg, "head")
    inspector = inspect(sync_engine)
    tables_re_upgraded = set(inspector.get_table_names())
    assert not (expected_tables - tables_re_upgraded)

    sync_engine.dispose()
