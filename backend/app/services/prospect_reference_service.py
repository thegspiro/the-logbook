"""The references recorded for an applicant.

Each row is one person the department asked about the applicant: who they are,
when they were contacted and what they said (owner decision MP2-18). A
Reference Check stage is graded on the rows recorded against it, by
:func:`reference_check_progress`, which is also what the applicant's page
shows.
"""

from datetime import date
from typing import Any, Dict, List, Optional

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.utils import generate_uuid
from app.models.membership_pipeline import (
    MembershipPipelineStep,
    PipelineStepType,
    ProspectActivityLog,
    ProspectiveMember,
    ProspectReference,
    ReferenceOutcome,
)
from app.utils.model_updates import apply_updates
from app.utils.org_timezone import resolve_org_today

# Someone who could not be reached has said nothing about the applicant, so
# they do not count toward the references a stage requires.
ANSWERED_OUTCOMES = frozenset(
    {
        ReferenceOutcome.FAVORABLE,
        ReferenceOutcome.RESERVATIONS,
        ReferenceOutcome.UNFAVORABLE,
    }
)

_PROTECTED_FIELDS = frozenset(
    {"id", "prospect_id", "step_id", "recorded_by", "created_at", "updated_at"}
)


def _required_count(config: Dict[str, Any]) -> int:
    try:
        return max(int(config.get("required_count", 1) or 0), 0)
    except (TypeError, ValueError):
        return 1


async def reference_check_progress(
    db: AsyncSession, prospect: ProspectiveMember, step: MembershipPipelineStep
) -> Dict[str, Any]:
    """Where a Reference Check stage stands for this applicant.

    The single grading of the stage: completing it refuses on exactly what this
    reports as unmet. Only references recorded against this stage count.
    """
    config = step.config or {}
    outcomes = (
        (
            await db.execute(
                select(ProspectReference.outcome).where(
                    ProspectReference.prospect_id == str(prospect.id),
                    ProspectReference.step_id == str(step.id),
                )
            )
        )
        .scalars()
        .all()
    )
    required_count = _required_count(config)
    answered = sum(1 for outcome in outcomes if outcome in ANSWERED_OUTCOMES)
    return {
        "step_id": str(step.id),
        "required_count": required_count,
        "answered_count": answered,
        "unfavorable_count": sum(
            1 for outcome in outcomes if outcome == ReferenceOutcome.UNFAVORABLE
        ),
        "required_before_advance": bool(config.get("require_all_before_advance", True)),
        "complete": answered >= required_count,
    }


class ProspectReferenceService:
    """Records references. The caller has already checked access to the applicant."""

    def __init__(self, db: AsyncSession):
        self.db = db

    async def _prospect(
        self, prospect_id: str, organization_id: str
    ) -> ProspectiveMember:
        prospect = await self.db.scalar(
            select(ProspectiveMember)
            .where(
                ProspectiveMember.id == str(prospect_id),
                ProspectiveMember.organization_id == str(organization_id),
            )
            .options(selectinload(ProspectiveMember.current_step))
        )
        if prospect is None:
            raise LookupError("Prospect not found")
        return prospect

    async def _reference(
        self, prospect_id: str, reference_id: str, organization_id: str
    ) -> ProspectReference:
        reference = await self.db.scalar(
            select(ProspectReference)
            .join(
                ProspectiveMember,
                ProspectReference.prospect_id == ProspectiveMember.id,
            )
            .where(
                ProspectReference.id == str(reference_id),
                ProspectReference.prospect_id == str(prospect_id),
                ProspectiveMember.organization_id == str(organization_id),
            )
            .options(selectinload(ProspectReference.recorder))
        )
        if reference is None:
            raise LookupError("Reference not found")
        return reference

    async def list_references(
        self, prospect_id: str, organization_id: str
    ) -> List[ProspectReference]:
        await self._prospect(prospect_id, organization_id)
        result = await self.db.execute(
            select(ProspectReference)
            .where(ProspectReference.prospect_id == str(prospect_id))
            .options(selectinload(ProspectReference.recorder))
            # created_at is kept to the second, so two entered together need a
            # second key to stay in one order.
            .order_by(ProspectReference.created_at, ProspectReference.name)
        )
        return list(result.scalars().all())

    async def stage_progress(
        self, prospect_id: str, organization_id: str
    ) -> Optional[Dict[str, Any]]:
        """Progress of the applicant's current stage, or None on another kind."""
        prospect = await self._prospect(prospect_id, organization_id)
        step = prospect.current_step
        if step is None or step.step_type != PipelineStepType.REFERENCE_CHECK:
            return None
        return await reference_check_progress(self.db, prospect, step)

    async def _assert_consistent(
        self,
        outcome: Optional[ReferenceOutcome],
        contacted_on: Optional[date],
        organization_id: str,
    ) -> None:
        if outcome is not None and contacted_on is None:
            raise ValueError("Enter the date this reference was contacted")
        if contacted_on is not None:
            today = await resolve_org_today(self.db, organization_id)
            if contacted_on > today:
                raise ValueError("The contact date cannot be in the future")

    async def create_reference(
        self,
        prospect_id: str,
        organization_id: str,
        recorded_by: str,
        data: Dict[str, Any],
    ) -> ProspectReference:
        """Record a reference against the applicant's current stage."""
        # Imported here, as in _auto_advance: the pipeline service grades its
        # Reference Check stage through this module.
        from app.services.membership_pipeline_service import CLOSED_PROSPECT_STATUSES

        prospect = await self._prospect(prospect_id, organization_id)
        if prospect.status in CLOSED_PROSPECT_STATUSES:
            raise ValueError(
                "This application is closed, so no reference can be added to it"
            )
        await self._assert_consistent(
            data.get("outcome"), data.get("contacted_on"), organization_id
        )
        reference = ProspectReference(
            id=generate_uuid(),
            prospect_id=str(prospect_id),
            step_id=(
                str(prospect.current_step_id) if prospect.current_step_id else None
            ),
            recorded_by=str(recorded_by),
            **data,
        )
        self.db.add(reference)
        self._log(prospect_id, "reference_added", reference, recorded_by)
        await self.db.commit()
        await self.db.refresh(reference)
        await self._auto_advance(reference, organization_id, recorded_by)
        return await self._reference(prospect_id, str(reference.id), organization_id)

    async def update_reference(
        self,
        prospect_id: str,
        reference_id: str,
        organization_id: str,
        updated_by: str,
        updates: Dict[str, Any],
    ) -> ProspectReference:
        """Apply a partial update: an absent key is left alone, None clears."""
        reference = await self._reference(prospect_id, reference_id, organization_id)
        await self._assert_consistent(
            updates.get("outcome", reference.outcome),
            updates.get("contacted_on", reference.contacted_on),
            organization_id,
        )
        apply_updates(reference, updates, skip=_PROTECTED_FIELDS)
        self._log(prospect_id, "reference_updated", reference, updated_by)
        await self.db.commit()
        await self.db.refresh(reference)
        await self._auto_advance(reference, organization_id, updated_by)
        return await self._reference(prospect_id, reference_id, organization_id)

    async def delete_reference(
        self,
        prospect_id: str,
        reference_id: str,
        organization_id: str,
        deleted_by: str,
    ) -> None:
        reference = await self._reference(prospect_id, reference_id, organization_id)
        self._log(prospect_id, "reference_deleted", reference, deleted_by)
        await self.db.delete(reference)
        await self.db.commit()

    def _log(
        self, prospect_id: str, action: str, reference: ProspectReference, by: str
    ) -> None:
        # The id and the outcome, not the name: the log outlives the reference,
        # and a deleted one should not leave a stranger's details behind.
        self.db.add(
            ProspectActivityLog(
                id=generate_uuid(),
                prospect_id=str(prospect_id),
                action=action,
                details={
                    "reference_id": str(reference.id),
                    "outcome": reference.outcome.value if reference.outcome else None,
                },
                performed_by=str(by),
            )
        )

    async def _auto_advance(
        self, reference: ProspectReference, organization_id: str, by: str
    ) -> None:
        if not reference.step_id or reference.outcome not in ANSWERED_OUTCOMES:
            return
        # Counted here because the stage's own check may not be: with "Require
        # all references before advancing" off, it lets a coordinator go early,
        # and would let the first answer move the applicant too.
        progress = await self.stage_progress(
            str(reference.prospect_id), organization_id
        )
        if (
            progress is None
            or progress["step_id"] != str(reference.step_id)
            or not progress["complete"]
        ):
            return
        from app.services.membership_pipeline_service import MembershipPipelineService

        await MembershipPipelineService(self.db).try_auto_advance_step(
            str(reference.prospect_id),
            organization_id,
            str(reference.step_id),
            step_type=PipelineStepType.REFERENCE_CHECK,
            trigger="reference recorded",
            completed_by=str(by),
        )
