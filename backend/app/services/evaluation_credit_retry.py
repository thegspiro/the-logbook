"""Recording and retrying an evaluation credit re-sync that failed (SCH2-95).

Finalizing or reopening a shift, changing a trainee's seat and deciding or
deleting a logged outside shift all save first and bring evaluation credit into line
afterwards. When that second step fails the change stands, so the failure is
written to the audit log and ``retry_failed_resyncs`` works from those rows.

The audit row is the queue. A retry that succeeds writes
``evaluation_credit_resynced`` naming the newest failure it covered, so a
failure recorded while the retry was running stays outstanding. One that fails
again writes nothing and is picked up by the next run.
"""

from datetime import datetime, timedelta, timezone
from typing import Dict, Iterable, Literal, Tuple
from uuid import UUID

from loguru import logger
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import log_audit_event
from app.models.audit import AuditLog

RESYNC_FAILED = "evaluation_credit_resync_failed"
RESYNCED = "evaluation_credit_resynced"

# A re-sync that has failed on every run for this long needs a person, and the
# audit log keeps the record. It also bounds how much of the log each run reads.
RETRY_WINDOW = timedelta(days=30)

# ``evaluation_id`` is for a deleted outside shift: its evaluations no longer
# say which one they described, so they are named themselves.
Occasion = Literal["shift_id", "external_shift_id", "evaluation_id"]
_OCCASIONS: Tuple[Occasion, ...] = ("shift_id", "external_shift_id", "evaluation_id")


async def record_resync_failure(
    db: AsyncSession,
    organization_id: UUID | str,
    occasion: Occasion,
    ids: Iterable[UUID | str],
) -> None:
    """Record the shifts, outside shifts or evaluations whose credit is out of step.

    Called after the caller has rolled back the failed re-sync. Never raises:
    the change that led here is already saved. A failure to record is logged,
    because that occasion will not be retried.
    """
    targets = sorted({str(i) for i in ids})
    try:
        for target in targets:
            await log_audit_event(
                db=db,
                event_type=RESYNC_FAILED,
                event_category="scheduling",
                severity="warning",
                event_data={occasion: target},
                organization_id=str(organization_id),
            )
        # The audit rows join the caller's transaction, and the caller has
        # nothing further to commit after this, so they are committed here.
        await db.commit()
    except Exception as e:
        await db.rollback()
        logger.error(
            "Could not record the failed credit re-sync for {} {}: {}",
            occasion,
            targets,
            e,
        )


async def _outstanding(
    db: AsyncSession, organization_id: str
) -> Dict[Tuple[Occasion, str], int]:
    """Each occasion with a failure no later retry covered, and the audit id
    of its newest failure."""
    rows = await db.execute(
        select(AuditLog.id, AuditLog.event_type, AuditLog.event_data)
        .where(AuditLog.organization_id == organization_id)
        .where(AuditLog.event_type.in_([RESYNC_FAILED, RESYNCED]))
        .where(AuditLog.timestamp >= datetime.now(timezone.utc) - RETRY_WINDOW)
        .order_by(AuditLog.id)
    )
    failed: Dict[Tuple[Occasion, str], int] = {}
    covered: Dict[Tuple[Occasion, str], int] = {}
    for audit_id, event_type, data in rows.all():
        for occasion in _OCCASIONS:
            target = (data or {}).get(occasion)
            if not target:
                continue
            key = (occasion, str(target))
            if event_type == RESYNC_FAILED:
                failed[key] = audit_id
            else:
                covered[key] = max(
                    covered.get(key, 0), int(data.get("failure_id") or 0)
                )
    return {key: at for key, at in failed.items() if at > covered.get(key, 0)}


async def retry_failed_resyncs(db: AsyncSession, organization_id: UUID | str) -> int:
    """Recompute evaluation credit for every occasion still out of step, from
    its state now. Returns how many were put right."""
    # Imported here: the evaluation service imports the scheduling service,
    # which imports this module.
    from app.services.shift_evaluation_service import ShiftEvaluationService

    org_id = str(organization_id)
    evaluations = ShiftEvaluationService(db)
    resynced = 0
    for (occasion, target), failure_id in (await _outstanding(db, org_id)).items():
        try:
            if occasion == "shift_id":
                await evaluations.sync_credit_for_shift(target, org_id)
            elif occasion == "external_shift_id":
                await evaluations.sync_credit_for_entry(target, org_id)
            else:
                await evaluations._sync_ids([target], org_id)
            await log_audit_event(
                db=db,
                event_type=RESYNCED,
                event_category="scheduling",
                severity="info",
                event_data={occasion: target, "failure_id": failure_id},
                organization_id=org_id,
            )
            await db.commit()
        except Exception as e:
            await db.rollback()
            logger.error(
                "Evaluation credit re-sync failed again for {} {}: {}",
                occasion,
                target,
                e,
            )
            continue
        resynced += 1
    return resynced
