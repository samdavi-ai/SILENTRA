"""
SILENTRA — Alert Domain Service
"""
import uuid
from datetime import datetime, timezone
from typing import Tuple, List, Optional
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps_auth import OperatorContext
from app.core.exceptions import EntityNotFoundError, DomainConflictError, ConcurrencyConflictError
from app.models.alert import Alert, AlertTransition
from app.schemas.enums import (
    AcousticDataOrigin,
    AlertAcknowledgementStatus,
    AlertLifecycleStatus,
    AlertSeverity,
)
from app.schemas.alert import AlertSummaryResponse
from app.repositories.alert_repository import (
    AlertRepository,
    AlertTransitionRepository,
    AlertConcurrencyConflictError,
)


class AlertService:
    """
    Business service governing canonical alert incident lifecycles and transitions.
    
    Guarantees:
    - Stable event_id across Warning, Escalated, Acknowledged, and Resolved states.
    - Transitions are appended to alert_transitions as an immutable audit trail.
    - Optimistic concurrency control via atomic version check.
    - Rejected updates on conflict raise ConcurrencyConflictError.
    - Acknowledgement preserves active monitoring until threshold recovery.
    """

    def __init__(self, session: AsyncSession):
        self.session = session
        self.alert_repo = AlertRepository(session)
        self.trans_repo = AlertTransitionRepository(session)

    async def list_alerts(
        self,
        floor_id: Optional[uuid.UUID] = None,
        zone_id: Optional[uuid.UUID] = None,
        severity: Optional[AlertSeverity] = None,
        lifecycle_status: Optional[AlertLifecycleStatus] = None,
        data_origin: Optional[AcousticDataOrigin] = None,
        limit: int = 100,
        offset: int = 0,
    ) -> Tuple[List[Alert], int]:
        alerts = list(await self.alert_repo.list_filtered(
            floor_id=floor_id,
            zone_id=zone_id,
            severity=severity,
            lifecycle_status=lifecycle_status,
            data_origin=data_origin,
            limit=limit,
            offset=offset,
        ))
        total = await self.alert_repo.count_filtered(
            floor_id=floor_id,
            zone_id=zone_id,
            severity=severity,
            lifecycle_status=lifecycle_status,
            data_origin=data_origin,
        )
        return alerts, total

    async def get_alert_by_id(self, alert_id: uuid.UUID) -> Alert:
        alert = await self.alert_repo.get_with_transitions(alert_id)
        if not alert:
            raise EntityNotFoundError("Alert", alert_id)
        return alert

    async def get_alert_transitions(self, alert_id: uuid.UUID) -> List[AlertTransition]:
        alert = await self.alert_repo.get_by_id(alert_id)
        if not alert:
            raise EntityNotFoundError("Alert", alert_id)
        return list(await self.trans_repo.list_by_alert(alert_id))

    async def get_alert_summary(
        self,
        floor_id: Optional[uuid.UUID] = None,
        zone_id: Optional[uuid.UUID] = None,
    ) -> AlertSummaryResponse:
        summary_dict = await self.alert_repo.get_summary(floor_id=floor_id, zone_id=zone_id)
        return AlertSummaryResponse(**summary_dict)

    async def acknowledge_alert(
        self,
        alert_id: uuid.UUID,
        operator: Optional[OperatorContext] = None,
        notes: Optional[str] = None,
        expected_version: Optional[int] = None,
    ) -> Alert:
        alert = await self.alert_repo.get_by_id(alert_id)
        if not alert:
            raise EntityNotFoundError("Alert", alert_id)

        if alert.lifecycle_status == AlertLifecycleStatus.RESOLVED:
            raise DomainConflictError("Resolved alerts cannot be re-acknowledged.")

        curr_version = expected_version if expected_version is not None else alert.version
        if expected_version is not None and alert.version != expected_version:
            raise ConcurrencyConflictError("Alert", alert_id, expected_version, alert.version)

        operator_name = operator.operator_name if operator else "Operator [Unauthenticated Development Context]"
        operator_id = operator.operator_id if operator else None
        now = datetime.now(timezone.utc)

        transition = AlertTransition(
            id=uuid.uuid4(),
            alert_id=alert.id,
            event_id=alert.event_id,
            floor_id=alert.floor_id,
            zone_id=alert.zone_id,
            previous_status=alert.lifecycle_status.value,
            new_status=AlertLifecycleStatus.ACKNOWLEDGED.value,
            previous_severity=alert.alert_severity.value,
            new_severity=alert.alert_severity.value,
            observed_db=alert.observed_db if alert.observed_db is not None else (alert.threshold_db or 0.0),
            threshold_db=alert.threshold_db or 0.0,
            data_origin=alert.data_origin,
            reason=f"Operator acknowledgement by {operator_name}" + (f": {notes}" if notes else ""),
            transition_timestamp=now,
            created_at=now,
        )

        try:
            updated, _ = await self.alert_repo.record_transition_atomic(
                alert_id=alert.id,
                expected_version=curr_version,
                transition=transition,
                lifecycle_status=AlertLifecycleStatus.ACKNOWLEDGED,
                acknowledgement_status=AlertAcknowledgementStatus.ACKNOWLEDGED,
                is_acknowledged=True,
                acknowledged_by_id=operator_id,
                acknowledged_by_name=operator_name,
                acknowledged_at=now,
                notes=notes if notes is not None else alert.notes,
            )
            await self.session.commit()
            return updated
        except AlertConcurrencyConflictError as exc:
            raise ConcurrencyConflictError("Alert", alert_id, exc.expected_version, exc.actual_version)

    async def resolve_alert(
        self,
        alert_id: uuid.UUID,
        operator: Optional[OperatorContext] = None,
        notes: Optional[str] = None,
        expected_version: Optional[int] = None,
    ) -> Alert:
        alert = await self.alert_repo.get_by_id(alert_id)
        if not alert:
            raise EntityNotFoundError("Alert", alert_id)

        if alert.lifecycle_status == AlertLifecycleStatus.RESOLVED:
            raise DomainConflictError("Alert is already resolved.")

        curr_version = expected_version if expected_version is not None else alert.version
        if expected_version is not None and alert.version != expected_version:
            raise ConcurrencyConflictError("Alert", alert_id, expected_version, alert.version)

        operator_name = operator.operator_name if operator else "Operator [Unauthenticated Development Context]"
        now = datetime.now(timezone.utc)

        transition = AlertTransition(
            id=uuid.uuid4(),
            alert_id=alert.id,
            event_id=alert.event_id,
            floor_id=alert.floor_id,
            zone_id=alert.zone_id,
            previous_status=alert.lifecycle_status.value,
            new_status=AlertLifecycleStatus.RESOLVED.value,
            previous_severity=alert.alert_severity.value,
            new_severity=alert.alert_severity.value,
            observed_db=alert.observed_db if alert.observed_db is not None else (alert.threshold_db or 0.0),
            threshold_db=alert.threshold_db or 0.0,
            data_origin=alert.data_origin,
            reason=f"Alert resolved by {operator_name}" + (f": {notes}" if notes else ""),
            transition_timestamp=now,
            created_at=now,
        )

        try:
            updated, _ = await self.alert_repo.record_transition_atomic(
                alert_id=alert.id,
                expected_version=curr_version,
                transition=transition,
                lifecycle_status=AlertLifecycleStatus.RESOLVED,
                acknowledgement_status=AlertAcknowledgementStatus.RESOLVED,
                resolved_at=now,
                notes=notes if notes is not None else alert.notes,
            )
            await self.session.commit()
            return updated
        except AlertConcurrencyConflictError as exc:
            raise ConcurrencyConflictError("Alert", alert_id, exc.expected_version, exc.actual_version)
