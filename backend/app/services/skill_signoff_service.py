"""Who may sign a skill off, and the sign-offs waiting for someone who may.

A skill can name its evaluators (``SkillEvaluation.allowed_evaluators``). A
shift report filed by anyone else still records the skill, but as a *pending*
``SkillCheckoff``: it raises no competency and credits no requirement until a
named evaluator confirms it here (owner decision 2026-12-15, CS6-4). A skill
that names nobody is signed off by whoever files the report, as before.
"""

import copy
from typing import Any, Dict, List, Optional, Sequence, Tuple

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.training import ShiftCompletionReport, SkillCheckoff, SkillEvaluation
from app.models.user import User
from app.services.suspension_policy import authority_positions

PENDING = "pending"
PASSED = "passed"
FAILED = "failed"


def named_evaluator_decision(
    skill: SkillEvaluation, user: User
) -> Optional[Tuple[bool, str]]:
    """Whether the skill's own list lets ``user`` sign it off, and why.

    None when the skill names nobody, which leaves the choice to the caller.
    """
    allowed = skill.allowed_evaluators
    if not allowed:
        return None
    if allowed.get("type") == "roles":
        required = set(allowed.get("roles") or [])
        held = {p.slug for p in authority_positions(user)}
        matching = sorted(held & required)
        if matching:
            return True, f"Authorized via position(s): {', '.join(matching)}"
        return False, f"Required position(s): {', '.join(sorted(required))}"
    if allowed.get("type") == "specific_users":
        ok = str(user.id) in {str(u) for u in allowed.get("user_ids") or []}
        return ok, (
            "Authorized as designated evaluator"
            if ok
            else "Not in designated evaluators list"
        )
    # An unrecognised shape fails closed.
    return False, "Evaluator rule not recognised"


class SkillSignoffService:
    def __init__(self, db: AsyncSession):
        self.db = db

    async def list_pending(
        self, organization_id: str, user: User, can_manage: bool
    ) -> List[Dict[str, Any]]:
        """Sign-offs waiting for a named evaluator.

        A training officer sees all of them; anyone else sees the ones they
        may decide. Nobody decides their own.
        """
        rows = (
            await self.db.execute(
                select(SkillCheckoff, SkillEvaluation)
                .join(
                    SkillEvaluation,
                    SkillEvaluation.id == SkillCheckoff.skill_evaluation_id,
                )
                .where(
                    SkillCheckoff.organization_id == str(organization_id),
                    SkillEvaluation.organization_id == str(organization_id),
                    SkillCheckoff.status == PENDING,
                )
                .order_by(SkillCheckoff.created_at, SkillCheckoff.id)
            )
        ).all()
        shown = [
            (checkoff, skill, self._may_decide(checkoff, skill, user, can_manage))
            for checkoff, skill in rows
        ]
        shown = [row for row in shown if row[2] or can_manage]
        names = await self._names(
            organization_id,
            [c.user_id for c, _, _ in shown] + [c.evaluator_id for c, _, _ in shown],
        )
        return [
            {
                "id": str(checkoff.id),
                "skill_id": str(skill.id),
                "skill_name": skill.name,
                "member_id": str(checkoff.user_id),
                "member_name": names.get(str(checkoff.user_id), "A member"),
                "recorded_by_name": names.get(str(checkoff.evaluator_id)),
                "recorded_at": checkoff.created_at,
                "notes": checkoff.notes,
                "can_sign": can_sign,
            }
            for checkoff, skill, can_sign in shown
        ]

    async def decide(
        self,
        organization_id: str,
        checkoff_id: str,
        user: User,
        can_manage: bool,
        passed: bool,
    ) -> SkillCheckoff:
        """Confirm a pending sign-off, or record that the skill was not met."""
        # Locked: two evaluators answering at once must not both raise the
        # member's competency.
        row = (
            await self.db.execute(
                select(SkillCheckoff, SkillEvaluation)
                .join(
                    SkillEvaluation,
                    SkillEvaluation.id == SkillCheckoff.skill_evaluation_id,
                )
                .where(
                    SkillCheckoff.id == str(checkoff_id),
                    SkillCheckoff.organization_id == str(organization_id),
                )
                .with_for_update(of=SkillCheckoff)
                .execution_options(populate_existing=True)
            )
        ).first()
        if row is None:
            raise LookupError("Sign-off not found")
        checkoff, skill = row
        if checkoff.status != PENDING:
            raise ValueError("This sign-off has already been decided")
        if not self._may_decide(checkoff, skill, user, can_manage):
            raise PermissionError("You are not one of this skill's named evaluators")

        checkoff.status = PASSED if passed else FAILED
        results = copy.deepcopy(checkoff.evaluation_results or {})
        # Kept because evaluator_id now names the person who decided.
        results["recorded_by"] = checkoff.evaluator_id
        checkoff.evaluation_results = results
        checkoff.evaluator_id = str(user.id)
        if passed:
            await self._credit(checkoff)
        await self.db.commit()
        await self.db.refresh(checkoff)
        return checkoff

    async def _credit(self, checkoff: SkillCheckoff) -> None:
        """What a sign-off is worth, now that it counts."""
        # Imported here: shift_completion_service imports this module.
        from app.services.shift_completion_service import (
            SHIFT_REPORT_CHECKOFF_KEY,
            ShiftCompletionService,
        )

        service = ShiftCompletionService(self.db)
        await service._update_member_competency(
            organization_id=checkoff.organization_id,
            user_id=str(checkoff.user_id),
            skill_evaluation_id=str(checkoff.skill_evaluation_id),
            evaluator_id=checkoff.evaluator_id,
            score=int(checkoff.score) if checkoff.score is not None else None,
        )
        report_id = (checkoff.evaluation_results or {}).get(SHIFT_REPORT_CHECKOFF_KEY)
        if not report_id:
            return
        report = (
            await self.db.execute(
                select(ShiftCompletionReport).where(
                    ShiftCompletionReport.id == str(report_id),
                    ShiftCompletionReport.organization_id == checkoff.organization_id,
                )
            )
        ).scalar_one_or_none()
        # A report back in review credits nothing now; its next approval finds
        # this sign-off passed and counts it.
        if report is not None and report.review_status == "approved":
            await service._trigger_deferred_progress(report, report.officer_id)

    @staticmethod
    def _may_decide(
        checkoff: SkillCheckoff, skill: SkillEvaluation, user: User, can_manage: bool
    ) -> bool:
        if str(checkoff.user_id) == str(user.id):
            return False
        decision = named_evaluator_decision(skill, user)
        # The list was cleared after this was recorded: the default applies.
        return can_manage if decision is None else decision[0]

    async def _names(
        self, organization_id: str, user_ids: Sequence[Optional[str]]
    ) -> Dict[str, str]:
        ids = {str(uid) for uid in user_ids if uid}
        if not ids:
            return {}
        users = await self.db.scalars(
            select(User).where(
                User.id.in_(ids), User.organization_id == str(organization_id)
            )
        )
        return {str(u.id): u.display_name for u in users}
