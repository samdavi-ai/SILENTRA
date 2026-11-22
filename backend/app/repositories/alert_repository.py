"""
SILENTRA — Alert & Alert Transition Repositories
"""
import uuid
from datetime import datetime, timezone
from typing import Optional, Sequence, List, Tuple, Union, Any, Dict
from sqlalchemy import select, update, func, case, and_
from sqlalchemy.orm import selectinload
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.alert import Alert, AlertTransition
from app.schemas.enums import (
    AlertAcknowledgementStatus,
    AlertLifecycleStatus,
    AlertSeverity,
    AcousticDataOrigin,
)
from app.repositories.base import BaseRepository


class AlertConcurrencyConflictError(Exception):
    """Raised when an alert update encounters an optimistic concurrency version mismatch."""
    def __init__(self, alert_id: uuid.UUID, expected_version: int, actual_version: int):
        super().__init__(
            f"Alert concurrency conflict on alert '{alert_id}': expected version {expected_version}, but current version is {actual_version}."
        )
        self.alert_id = alert_id
        self.expected_version = expected_version
        self.actual_version = actual_version


class AlertRepository(BaseRepository[Alert]):
    """
    Repository for managing canonical alert incidents.
    
    Architectural Guarantees:
    - Preserves stable event_id across escalation, de-escalation, and resolution.
    - Enforces optimistic concurrency via version checking.
    - Transitions are appended to alert_transitions as an immutable audit trail.
    """

    def __init__(self, session: AsyncSession):
        super().__init__(Alert, session)

    async def get_by_event_id(self, event_id: str) -> Optional[Alert]:
        """Fetch alert by stable canonical event identity."""
        result = await self.session.execute(
            select(Alert)
            .options(selectinload(Alert.transitions))
            .where(Alert.event_id == event_id)
        )
        return result.scalar_one_or_none()

    async def get_with_transitions(self, alert_id: uuid.UUID) -> Optional[Alert]:
        """Fetch alert with eagerly loaded transition history."""
        result = await self.session.execute(
            select(Alert)
            .options(selectinload(Alert.transitions))
            .where(Alert.id == alert_id)
        )
        return result.scalar_one_or_none()

    async def get_active_alerts(
        self,
        floor_id: Optional[uuid.UUID] = None,
        zone_id: Optional[uuid.UUID] = None,
        severity: Optional[AlertSeverity] = None,
        data_origin: Optional[AcousticDataOrigin] = None,
        limit: int = 100,
    ) -> Sequence[Alert]:
        """Fetch unresolved active alerts."""
        query = select(Alert).where(Alert.lifecycle_status != AlertLifecycleStatus.RESOLVED)

        if floor_id:
            query = query.where(Alert.floor_id == floor_id)
        if zone_id:
            query = query.where(Alert.zone_id == zone_id)
        if severity:
            query = query.where(Alert.alert_severity == severity)
        if data_origin:
            query = query.where(Alert.data_origin == data_origin)

        result = await self.session.execute(
            query.order_by(Alert.last_update_timestamp.desc()).limit(limit)
        )
        return result.scalars().all()

    async def get_historical_alerts(
        self,
        floor_id: Optional[uuid.UUID] = None,
        zone_id: Optional[uuid.UUID] = None,
        severity: Optional[AlertSeverity] = None,
        data_origin: Optional[AcousticDataOrigin] = None,
        limit: int = 100,
    ) -> Sequence[Alert]:
        """Fetch resolved historical alerts."""
        query = select(Alert).where(Alert.lifecycle_status == AlertLifecycleStatus.RESOLVED)

        if floor_id:
            query = query.where(Alert.floor_id == floor_id)
        if zone_id:
            query = query.where(Alert.zone_id == zone_id)
        if severity:
            query = query.where(Alert.alert_severity == severity)
        if data_origin:
            query = query.where(Alert.data_origin == data_origin)

        result = await self.session.execute(
            query.order_by(Alert.resolved_at.desc()).limit(limit)
        )
        return result.scalars().all()

    async def list_filtered(
        self,
        floor_id: Optional[uuid.UUID] = None,
        zone_id: Optional[uuid.UUID] = None,
        severity: Optional[AlertSeverity] = None,
        lifecycle_status: Optional[AlertLifecycleStatus] = None,
        data_origin: Optional[AcousticDataOrigin] = None,
        limit: int = 100,
        offset: int = 0,
    ) -> Sequence[Alert]:
        query = select(Alert)
        if floor_id:
            query = query.where(Alert.floor_id == floor_id)
        if zone_id:
            query = query.where(Alert.zone_id == zone_id)
        if severity:
            query = query.where(Alert.alert_severity == severity)
        if lifecycle_status:
            query = query.where(Alert.lifecycle_status == lifecycle_status)
        if data_origin:
            query = query.where(Alert.data_origin == data_origin)

        result = await self.session.execute(
            query.order_by(Alert.last_update_timestamp.desc()).limit(limit).offset(offset)
        )
        return result.scalars().all()

    async def count_filtered(
        self,
        floor_id: Optional[uuid.UUID] = None,
        zone_id: Optional[uuid.UUID] = None,
        severity: Optional[AlertSeverity] = None,
        lifecycle_status: Optional[AlertLifecycleStatus] = None,
        data_origin: Optional[AcousticDataOrigin] = None,
    ) -> int:
        query = select(func.count(Alert.id))
        if floor_id:
            query = query.where(Alert.floor_id == floor_id)
        if zone_id:
            query = query.where(Alert.zone_id == zone_id)
        if severity:
            query = query.where(Alert.alert_severity == severity)
        if lifecycle_status:
            query = query.where(Alert.lifecycle_status == lifecycle_status)
        if data_origin:
            query = query.where(Alert.data_origin == data_origin)

        result = await self.session.execute(query)
        return result.scalar() or 0

    async def get_summary(
        self,
        floor_id: Optional[uuid.UUID] = None,
        zone_id: Optional[uuid.UUID] = None,
    ) -> Dict[str, Any]:
        """Aggregate alert counts across status, severity, and data origin."""
        filter_clauses = []
        if floor_id:
            filter_clauses.append(Alert.floor_id == floor_id)
        if zone_id:
            filter_clauses.append(Alert.zone_id == zone_id)

        # Single aggregation query
        stmt = select(
            func.count(Alert.id).label("total"),
            func.sum(case((Alert.lifecycle_status != AlertLifecycleStatus.RESOLVED, 1), else_=0)).label("active"),
            func.sum(case((Alert.lifecycle_status == AlertLifecycleStatus.RESOLVED, 1), else_=0)).label("resolved"),
            func.sum(case((and_(Alert.lifecycle_status != AlertLifecycleStatus.RESOLVED, Alert.alert_severity == AlertSeverity.WARNING), 1), else_=0)).label("warning"),
            func.sum(case((and_(Alert.lifecycle_status != AlertLifecycleStatus.RESOLVED, Alert.alert_severity == AlertSeverity.CRITICAL), 1), else_=0)).label("critical"),
            func.sum(case((and_(Alert.lifecycle_status != AlertLifecycleStatus.RESOLVED, Alert.is_acknowledged == False), 1), else_=0)).label("unacknowledged"),
            func.sum(case((and_(Alert.lifecycle_status != AlertLifecycleStatus.RESOLVED, Alert.is_acknowledged == True), 1), else_=0)).label("acknowledged"),
            func.sum(case((Alert.data_origin == AcousticDataOrigin.HARDWARE, 1), else_=0)).label("hardware"),
            func.sum(case((Alert.data_origin == AcousticDataOrigin.DEMO, 1), else_=0)).label("demo"),
            func.sum(case((Alert.data_origin == AcousticDataOrigin.ESTIMATED, 1), else_=0)).label("estimated"),
        )
        if filter_clauses:
            stmt = stmt.where(*filter_clauses)

        res = (await self.session.execute(stmt)).one()
        return {
            "total_active_alerts": res.active or 0,
            "warning_alerts_count": res.warning or 0,
            "critical_alerts_count": res.critical or 0,
            "unacknowledged_alerts_count": res.unacknowledged or 0,
            "acknowledged_alerts_count": res.acknowledged or 0,
            "resolved_historical_count": res.resolved or 0,
            "by_origin": {
                "HARDWARE": res.hardware or 0,
                "DEMO": res.demo or 0,
                "ESTIMATED": res.estimated or 0,
            },
        }

    async def update_with_optimistic_lock(self, alert: Alert, expected_version: int) -> Alert:
        """
        Updates an alert checking that the version matches expected_version.
        Uses database-level conditional UPDATE for atomic concurrency protection.
        """
        current = await self.get_by_id(alert.id)
        if not current:
            raise ValueError(f"Alert with ID {alert.id} does not exist.")
        if current.version != expected_version:
            raise AlertConcurrencyConflictError(alert.id, expected_version, current.version)

        new_version = expected_version + 1
        now = datetime.now(timezone.utc)

        # Atomic check-and-set UPDATE
        stmt = (
            update(Alert)
            .where(Alert.id == alert.id, Alert.version == expected_version)
            .values(version=new_version, last_update_timestamp=now)
        )
        res = await self.session.execute(stmt)
        if res.rowcount == 0:
            current_recheck = await self.get_by_id(alert.id)
            actual_version = current_recheck.version if current_recheck else -1
            raise AlertConcurrencyConflictError(alert.id, expected_version, actual_version)

        alert.version = new_version
        alert.last_update_timestamp = now
        merged = await self.session.merge(alert)
        await self.session.flush()
        return merged

    async def record_transition_atomic(
        self,
        alert_id: uuid.UUID,
        expected_version: int,
        transition: AlertTransition,
        **alert_updates: Any,
    ) -> Tuple[Alert, AlertTransition]:
        """
        Atomically updates the alert and appends an immutable transition record
        within a transactional savepoint.
        If transition insertion fails or version conflict occurs, the savepoint
        rolls back all changes, guaranteeing the alert is never left partially updated.
        """
        async with self.session.begin_nested():
            alert = await self.get_by_id(alert_id)
            if not alert:
                raise ValueError(f"Alert with ID {alert_id} does not exist.")
            if alert.version != expected_version:
                raise AlertConcurrencyConflictError(alert_id, expected_version, alert.version)

            new_version = expected_version + 1
            new_seq = alert.sequence_number + 1

            # 1. Update alert
            alert.version = new_version
            alert.sequence_number = new_seq
            alert.last_update_timestamp = datetime.now(timezone.utc)
            for k, v in alert_updates.items():
                setattr(alert, k, v)

            # 2. Synchronize transition
            transition.alert_id = alert.id
            transition.event_id = alert.event_id
            transition.floor_id = alert.floor_id
            transition.zone_id = alert.zone_id
            transition.sequence_number = new_seq
            transition.version = new_version

            self.session.add(transition)
            await self.session.flush()

        return alert, transition

    async def acknowledge_alert(
        self,
        alert_id: uuid.UUID,
        acknowledged_by_id: Optional[uuid.UUID] = None,
        acknowledged_by_name: Optional[str] = None,
        notes: Optional[str] = None,
    ) -> Optional[Alert]:
        """Mark an active alert as acknowledged."""
        alert = await self.get_by_id(alert_id)
        if not alert or alert.lifecycle_status == AlertLifecycleStatus.RESOLVED:
            return None

        now = datetime.now(timezone.utc)
        alert.lifecycle_status = AlertLifecycleStatus.ACKNOWLEDGED
        alert.acknowledgement_status = AlertAcknowledgementStatus.ACKNOWLEDGED
        alert.is_acknowledged = True
        alert.acknowledged_by_id = acknowledged_by_id
        alert.acknowledged_by_name = acknowledged_by_name or "Library Administrator"
        alert.acknowledged_at = now
        alert.last_update_timestamp = now
        alert.version += 1
        if notes:
            alert.notes = notes

        await self.session.flush()
        return alert

    async def resolve_alert(
        self,
        alert_id: uuid.UUID,
        notes: Optional[str] = None,
    ) -> Optional[Alert]:
        """Mark an alert as resolved and archive it to history."""
        alert = await self.get_by_id(alert_id)
        if not alert or alert.lifecycle_status == AlertLifecycleStatus.RESOLVED:
            return None

        now = datetime.now(timezone.utc)
        alert.lifecycle_status = AlertLifecycleStatus.RESOLVED
        alert.acknowledgement_status = AlertAcknowledgementStatus.RESOLVED
        alert.resolved_at = now
        alert.last_update_timestamp = now
        alert.version += 1
        if notes:
            alert.notes = notes

        await self.session.flush()
        return alert


class AlertTransitionRepository(BaseRepository[AlertTransition]):
    """Repository persisting immutable alert lifecycle transition audit records."""

    def __init__(self, session: AsyncSession):
        super().__init__(AlertTransition, session)

    async def list_by_alert(self, alert_id: uuid.UUID) -> Sequence[AlertTransition]:
        result = await self.session.execute(
            select(AlertTransition)
            .where(AlertTransition.alert_id == alert_id)
            .order_by(AlertTransition.sequence_number.asc())
        )
        return result.scalars().all()

    async def list_by_event(self, event_id: str) -> Sequence[AlertTransition]:
        result = await self.session.execute(
            select(AlertTransition)
            .where(AlertTransition.event_id == event_id)
            .order_by(AlertTransition.sequence_number.asc())
        )
        return result.scalars().all()
