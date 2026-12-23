"""
Shift Completion Report Service

Business logic for shift officer reports on trainee experiences,
including automatic pipeline requirement progress updates.
"""

import copy
from datetime import date, datetime, timezone
from typing import Any, Dict, List, Optional
from uuid import UUID

from loguru import logger
from sqlalchemy import delete, desc, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.utils import safe_error_detail
from app.models.apparatus import Apparatus, EquipmentCheckTemplate
from app.models.call_tracking import (
    CALL_TYPES_FROM_ORG_CALLS,
    CALL_TYPES_FROM_SHIFT_CALLS,
)
from app.models.notification import (
    NotificationCategory,
    NotificationChannel,
    NotificationLog,
)
from app.models.training import (
    WORKING_ASSIGNMENT_STATUSES,
    AssignmentStatus,
    BasicApparatus,
    CompetencyLevel,
    EnrollmentStatus,
    MemberCompetency,
    ProgramEnrollment,
    ProgramRequirement,
    ProgressCreditSource,
    RequirementProgress,
    RequirementProgressCredit,
    RequirementProgressStatus,
    RequirementType,
    Shift,
    ShiftAssignment,
    ShiftAttendance,
    ShiftCall,
    ShiftCompletionReport,
    ShiftEquipmentCheck,
    SkillCheckoff,
    SkillEvaluation,
    TrainingRequirement,
)
from app.services.call_tracking_service import CallTrackingService
from app.services.shift_eligibility_service import (
    ShiftEligibilityService,
)
from app.services.shift_scope import BoundShiftScope
from app.services.skill_signoff_service import (
    PASSED,
    PENDING,
    named_evaluator_decision,
)
from app.services.training_module_config_service import (
    TrainingModuleConfigService,
    get_practical_skills_method,
)
from app.services.training_program_service import TrainingProgramService
from app.utils.call_type_matching import matching_call_types
from app.utils.edit_window import as_utc
from app.utils.member_names import format_display_name
from app.utils.model_updates import reject_null_for_required
from app.utils.org_scoping import assert_all_in_org, assert_current_members
from app.utils.org_timezone import resolve_org_today

#: ``settings["shift_reports"]["authorship"]`` value under which a shift's
#: reports are filed only by that shift's assigned Shift Officer. Anything
#: else — including the key being absent, which is every installation that
#: predates the setting — keeps the original rule: any ``training.manage``
#: holder may file (CLAUDE.md pitfall #19, absence means current behaviour).
SHIFT_OFFICER_AUTHORSHIP = "shift_officer"

#: Key in ``SkillCheckoff.evaluation_results`` naming the shift report a
#: sign-off was recorded from. It is what makes re-approving a report a
#: no-op for its sign-offs; checkoffs recorded before it existed carry none.
SHIFT_REPORT_CHECKOFF_KEY = "shift_report_id"

# The report fields the credit calculation reads. An edit to any other field
# (the narrative, ratings, tasks) cannot move the trainee's credit.
CREDIT_INPUT_FIELDS = frozenset(
    {
        "hours_on_shift",
        "calls_responded",
        "call_types",
        "skills_observed",
        "enrollment_id",
    }
)


def _without_report_call_history(notes: dict, report_id: str) -> dict:
    """``notes`` with one shift report's call-type history taken back out.

    Entries are tagged with the report's id when written; the per-type running
    totals are reduced by what each removed entry added. Entries written before
    the tag existed carry none and stay.
    """
    history = notes.get("call_type_history") or []
    removed = [
        h for h in history if isinstance(h, dict) and h.get("source_id") == report_id
    ]
    if not removed:
        return notes
    notes = copy.deepcopy(notes)
    notes["call_type_history"] = [h for h in history if h not in removed]
    totals = notes.get("call_type_totals") or {}
    for entry in removed:
        for call_type in entry.get("types") or []:
            key = str(call_type).lower()
            remaining = totals.get(key, 0) - 1
            if remaining > 0:
                totals[key] = remaining
            else:
                totals.pop(key, None)
    notes["call_type_totals"] = totals
    return notes


SHIFT_OFFICER_ONLY_MESSAGE = (
    "Your department has each shift's reports filed by that shift's officer"
)
NO_SHIFT_OFFICER_MESSAGE = (
    "Your department has each shift's reports filed by that shift's officer, "
    "and this shift has none assigned. Set its Shift Officer first."
)


async def reports_filed_by_shift_officer(db: AsyncSession, organization_id) -> bool:
    """Whether this department restricts filing to each shift's officer."""
    from app.models.user import Organization

    settings = (
        await db.execute(
            select(Organization.settings).where(Organization.id == str(organization_id))
        )
    ).scalar_one_or_none()
    # Read defensively: settings is free-form JSON, and a malformed block must
    # degrade to the original rule rather than refuse every report.
    block = (
        (settings or {}).get("shift_reports") if isinstance(settings, dict) else None
    )
    return (
        isinstance(block, dict) and block.get("authorship") == SHIFT_OFFICER_AUTHORSHIP
    )


def require_shift_officer(shift, author_id) -> None:
    """Raise unless ``author_id`` is ``shift``'s assigned Shift Officer."""
    if not shift.shift_officer_id:
        raise ValueError(NO_SHIFT_OFFICER_MESSAGE)
    if str(shift.shift_officer_id) != str(author_id):
        raise ValueError(SHIFT_OFFICER_ONLY_MESSAGE)


async def reject_future_shift_date(
    db: AsyncSession, organization_id: UUID | str, shift_date: date
) -> None:
    """Refuse a report dated after today on the department's calendar.

    Called where an officer's date enters (the create and batch endpoints),
    not as a schema validator: one cannot see the organization, and the
    server's UTC date refused today's report from a department ahead of UTC
    until UTC midnight, while accepting a US department's tomorrow every
    evening.
    """
    if shift_date > await resolve_org_today(db, organization_id):
        raise ValueError("Shift date cannot be in the future")


class ShiftCompletionService:
    """Service for managing shift completion reports"""

    def __init__(self, db: AsyncSession):
        self.db = db

    async def _get_trainee_equipment_checks_from_shift(
        self, shift_id: str, trainee_id: str
    ) -> list[dict]:
        """Return completed shift checks performed by this trainee.

        Equipment checks are operational records first, but when the member is
        on a training assignment the evaluator also needs them in the linked
        shift report. Keeping the check id in the task payload makes the
        provenance auditable without duplicating checklist answers in training.
        """
        result = await self.db.execute(
            select(ShiftEquipmentCheck, EquipmentCheckTemplate.name)
            .outerjoin(
                EquipmentCheckTemplate,
                EquipmentCheckTemplate.id == ShiftEquipmentCheck.template_id,
            )
            .where(
                ShiftEquipmentCheck.shift_id == shift_id,
                ShiftEquipmentCheck.checked_by == trainee_id,
                ShiftEquipmentCheck.overall_status.in_(["pass", "fail"]),
            )
            .order_by(ShiftEquipmentCheck.checked_at)
        )
        tasks = []
        for check, template_name in result.all():
            timing = (
                "Start of shift"
                if check.check_timing == "start_of_shift"
                else "End of shift"
            )
            tasks.append(
                {
                    "task": template_name or "Equipment check",
                    "description": (
                        f"{timing} equipment check — "
                        f"{check.overall_status.replace('_', ' ').title()}"
                    ),
                    "equipment_check_id": str(check.id),
                }
            )
        return tasks

    async def validate_shift_ownership(
        self,
        shift_id: str,
        organization_id: UUID | str,
    ) -> bool:
        """Check that a shift exists and belongs to the organization."""
        result = (
            await self.db.execute(
                select(Shift.id).where(
                    Shift.id == shift_id,
                    Shift.organization_id == str(organization_id),
                )
            )
        ).scalar_one_or_none()
        return result is not None

    async def _get_trainee_call_data_from_shift(
        self,
        shift_id: str,
        trainee_id: str,
    ) -> tuple[int, list[str]]:
        """Get a trainee's call count and types for a shift.

        Prefers per-incident ``ShiftCall`` records, searching their
        responding_members JSON for the trainee's user ID. A department on
        ``count_only`` tracking has no such records, so this falls back to the
        member credit the officer set at close-out
        (``ShiftAttendance.call_count``) plus the shift's own type tally —
        otherwise every count-only department's trainees would show zero calls
        on every report while their shift plainly says five.

        Callers must validate shift ownership before invoking.
        """
        result = await self.db.execute(
            select(
                ShiftCall.responding_members,
                ShiftCall.incident_type,
            ).where(ShiftCall.shift_id == shift_id)
        )

        rows = result.all()
        calls_responded = 0
        call_types: list[str] = []
        for members, incident_type in rows:
            if not members:
                continue
            member_ids = [str(m) for m in members]
            if trainee_id in member_ids:
                calls_responded += 1
                if incident_type:
                    call_types.append(incident_type)

        if not rows:
            return await self._get_trainee_call_data_from_counts(shift_id, trainee_id)

        return calls_responded, call_types

    async def _edit_preserves_org_slugs(self, report, call_types) -> bool:
        """Whether an edited list still supports an ``org_calls`` marker.

        The marker makes one claim — that ``call_types`` holds this
        department's own type slugs — and readers act on it: the call-volume
        report relabels those values when a type is renamed, and
        ``slugs_locked_by_history`` treats them as a reason not to delete one.
        So it survives an edit exactly when the claim still holds.

        The same rule ``20260905_2200_d7c1b95e2a40`` settled the stored rows
        with, applied at the write (pitfall #20). It differs in one respect,
        deliberately: that migration compared against the built-in defaults as
        well, because a report filed before its department materialized a list
        was written under those. This is a live edit, so the department's
        types **in force now** are what an officer can have picked.

        Never promotes. A marker that was not already ``org_calls`` is not one
        this can restore, and a list emptied outright describes no value at
        all.

        Locks the organization row (``for_update=True``) before deciding,
        joining the same protocol
        ``scheduling.py``'s ``_reject_deleting_a_used_call_type`` uses
        (Pitfall #27, Codex review of SCH-13's first draft). Without it, an
        edit that keeps the ``org_calls`` marker and a concurrent deletion of
        the very slug being written could each pass their own check against a
        stale read of the other's in-flight change: the edit sees the slug
        still configured and preserves the marker, the deletion sees no
        report yet naming it and proceeds, and the report is left claiming a
        slug that no longer exists in settings — the identical orphan
        SCH-13 closed for a call recorded during close-out, reached here by a
        report edit instead. Only taken once the two early returns above have
        ruled out the cases with nothing to protect (no marker to preserve, or
        an emptied list that could not orphan anything either way), so an
        ordinary narrative-only edit that never touches ``call_types`` costs
        no lock at all.
        """
        if (report.data_sources or {}).get("call_types") != CALL_TYPES_FROM_ORG_CALLS:
            return False
        values = list(call_types or [])
        if not values:
            return False
        eligibility = ShiftEligibilityService(self.db)
        org = await eligibility._get_org(str(report.organization_id), for_update=True)
        in_force = eligibility.effective_call_type_slugs(org) if org else set()
        return all(isinstance(v, str) and v in in_force for v in values)

    async def _org_call_types(self, organization_id) -> list:
        """The department's call types, retired ones included."""
        eligibility = ShiftEligibilityService(self.db)
        org = await eligibility._get_org(str(organization_id))
        if org is None:
            return []
        call_types: list = eligibility.get_call_tracking_settings(org).get(
            "call_types", []
        )
        return call_types

    async def _shift_has_incident_rows(self, shift_id: str) -> bool:
        """Whether this shift logged per-incident calls.

        Decides which of the two shapes ``call_types`` holds. Asked rather
        than inferred from the org's current tracking mode: the mode can be
        switched, and a report written under the old one keeps the shape it
        was written with.
        """
        return bool(
            (
                await self.db.execute(
                    select(ShiftCall.id).where(ShiftCall.shift_id == shift_id).limit(1)
                )
            ).scalar_one_or_none()
        )

    async def _get_trainee_call_data_from_counts(
        self,
        shift_id: str,
        trainee_id: str,
    ) -> tuple[int, list[str]]:
        """Count-only fallback: the credit recorded against this member.

        Reads ``ShiftAttendance.call_count`` — the officer's per-member figure,
        which is already capped at what the apparatus ran — so a member who
        came on mid-tour is not credited with the calls that ran before they
        arrived. Only an unset credit falls back to the shift total, matching
        what finalize would write for that member.
        """
        attendance = (
            await self.db.execute(
                select(ShiftAttendance.id, ShiftAttendance.call_count).where(
                    ShiftAttendance.shift_id == shift_id,
                    ShiftAttendance.user_id == trainee_id,
                )
            )
        ).first()
        if attendance is None:
            return 0, []

        call_service = CallTrackingService(self.db)
        shift_total = await call_service.shift_response_count(shift_id)
        # NULL is "not decided yet", not zero: per-member credit is written at
        # finalize, so between the close-out's call-count step and finalizing
        # every member reads NULL. Finalize and the close-out wizard both
        # default an unadjusted member to the apparatus count, so this does
        # too — a report filed in that window credited the trainee nothing.
        # An explicit 0 (an officer's adjustment) stays 0.
        credited = (
            shift_total if attendance.call_count is None else int(attendance.call_count)
        )
        if not credited:
            return 0, []

        # Types are only knowable when the member was on every call the
        # apparatus ran; then the shift's tally is theirs in full. Credited
        # with fewer, nothing records *which* ones they attended, and the
        # alphabetical prefix this used to take was an invention that
        # `create_report` then spent against type-specific requirements — one
        # credit on a shift of one EMS and one fire always became EMS.
        if credited < shift_total:
            return credited, []

        type_counts = await call_service.shift_type_counts(shift_id)
        types: list[str] = []
        for slug in sorted(type_counts):
            types.extend([slug] * type_counts[slug])
        return credited, types

    async def _get_trainee_hours_from_shift(
        self,
        shift_id: str,
        trainee_id: str,
    ) -> Optional[float]:
        """Get a trainee's hours from their ShiftAttendance record.

        Callers must validate shift ownership before invoking.
        """
        result = await self.db.execute(
            select(ShiftAttendance.duration_minutes).where(
                ShiftAttendance.shift_id == shift_id,
                ShiftAttendance.user_id == trainee_id,
            )
        )
        return self._attendance_hours(result.scalar_one_or_none())

    @staticmethod
    def _attendance_hours(minutes: Optional[int]) -> Optional[float]:
        return round(minutes / 60.0, 2) if minutes and minutes > 0 else None

    async def _assert_task_checks_in_org(
        self, tasks_performed: Optional[list], organization_id: UUID | str
    ) -> None:
        """Refuse a task citing another organization's equipment check (XC-1).

        ``equipment_check_id`` is provenance — the check a task was drawn
        from — and the report form sends it back on every save, so it is a
        client-supplied reference into ``shift_equipment_checks`` like any
        other.
        """
        if not tasks_performed:
            return
        check_ids = []
        for task in tasks_performed:
            raw = task.model_dump() if hasattr(task, "model_dump") else task
            if isinstance(raw, dict):
                check_ids.append(raw.get("equipment_check_id"))
        await assert_all_in_org(
            self.db,
            ShiftEquipmentCheck,
            check_ids,
            organization_id,
            label="equipment check",
        )

    async def create_report(
        self,
        organization_id: UUID | str,
        officer_id: UUID | str,
        trainee_id: str,
        shift_date: date,
        hours_on_shift: Optional[float] = None,
        calls_responded: Optional[int] = None,
        call_types: Optional[list] = None,
        shift_id: Optional[str] = None,
        performance_rating: Optional[int] = None,
        areas_of_strength: Optional[str] = None,
        areas_for_improvement: Optional[str] = None,
        officer_narrative: Optional[str] = None,
        skills_observed: Optional[list] = None,
        tasks_performed: Optional[list] = None,
        enrollment_id: Optional[str] = None,
        review_status: str = "approved",
        commit: bool = True,
    ) -> ShiftCompletionReport:
        """Create a shift completion report and update pipeline progress."""

        # A report is an officer's account of somebody else's shift. One about
        # yourself would count your own hours, calls and ratings toward your
        # own training requirements with nobody else's eyes on it. Enforced
        # here because every path — single, batch and the drafts finalize
        # creates — comes through this method.
        if str(trainee_id) == str(officer_id):
            raise ValueError("You can't write a shift report about yourself")

        # Before anything below adds a row: a batch runs this with
        # commit=False and carries on past a refused member.
        await self._assert_task_checks_in_org(tasks_performed, organization_id)

        # Validate shift linkage when provided
        data_sources: dict = {}
        if shift_id:
            shift = (
                await self.db.execute(
                    select(Shift).where(
                        Shift.id == shift_id,
                        Shift.organization_id == str(organization_id),
                    )
                )
            ).scalar_one_or_none()
            if not shift:
                raise ValueError("Shift not found in this organization")

            if shift.shift_date != shift_date:
                raise ValueError("Report date does not match the " "linked shift date")

            if await reports_filed_by_shift_officer(self.db, organization_id):
                require_shift_officer(shift, officer_id)

            # A friendly fast path only — see the flush below, which is the
            # actual concurrency authority (Pitfall #27, matching
            # `submit_check`'s identical shape for the same class of race).
            # Two officers filing a report for the same trainee on the same
            # shift at once both pass this plain, non-locking check.
            existing = (
                await self.db.execute(
                    select(ShiftCompletionReport.id).where(
                        ShiftCompletionReport.shift_id == shift_id,
                        ShiftCompletionReport.trainee_id == trainee_id,
                    )
                )
            ).scalar_one_or_none()
            if existing:
                raise ValueError(
                    "A report already exists for this " "trainee on this shift"
                )

            att_check = (
                await self.db.execute(
                    select(ShiftAttendance.id).where(
                        ShiftAttendance.shift_id == shift_id,
                        ShiftAttendance.user_id == trainee_id,
                    )
                )
            ).scalar_one_or_none()
            if not att_check:
                # Only a seat the member held: a declined, cancelled or
                # no-show row turned into attendance here, which shift-count
                # requirements and the hours figures then counted. The crew
                # list (`get_shift_crew_status`) already offers only these.
                assignment = (
                    await self.db.execute(
                        select(ShiftAssignment.id).where(
                            ShiftAssignment.shift_id == shift_id,
                            ShiftAssignment.user_id == trainee_id,
                            ShiftAssignment.assignment_status.in_(
                                WORKING_ASSIGNMENT_STATUSES
                            ),
                        )
                    )
                ).scalar_one_or_none()
                if not assignment:
                    raise ValueError(
                        "Trainee has no attendance or "
                        "assignment record for this shift"
                    )
                # A finalized shift with no attendance for them says they did
                # not attend, or that close-out missed them; either way the
                # report may not decide it (owner decision 2026-12-15,
                # SCH2-39). Read under a share lock, so a close-out committing
                # now is seen and one still to come waits for this report.
                finalized = await self.db.scalar(
                    select(Shift.is_finalized)
                    .where(
                        Shift.id == shift_id,
                        Shift.organization_id == str(organization_id),
                    )
                    .with_for_update(read=True)
                )
                if finalized:
                    raise ValueError(
                        "This shift is finalized and has no attendance for this "
                        "member. If they worked it, add their hours by "
                        "correcting the close-out first, then file the report"
                    )
                attendance = ShiftAttendance(
                    shift_id=shift_id,
                    user_id=trainee_id,
                )
                self.db.add(attendance)
                await self.db.flush()
        else:
            # No shift linkage: the shift/attendance/assignment checks above are
            # skipped, so the client-supplied trainee_id would otherwise be
            # stored on the report + SkillCheckoff rows without ever being tied
            # to the caller's org. Validate it here (XC-1 / EC-6).
            from app.models.user import User

            trainee = (
                await self.db.execute(
                    select(User.id).where(
                        User.id == trainee_id,
                        User.organization_id == str(organization_id),
                    )
                )
            ).scalar_one_or_none()
            if not trainee:
                raise ValueError("Trainee not found in this organization")

        # When linked to a shift, auto-populate from actual records
        if shift_id:
            actual_calls, actual_types = await self._get_trainee_call_data_from_shift(
                shift_id, trainee_id
            )
            # Auto-population fills what the officer left blank; it does not
            # overwrite what they typed. The call count is an editable field on
            # the report form, pre-filled from these same records and badged
            # "(auto)", so a value arriving here is a deliberate correction —
            # a shift whose runs were logged against the wrong crew, or a
            # member who rode in on one and not the other. Overwriting it
            # acknowledged the edit with a 201 and stored the old number.
            if calls_responded is None:
                calls_responded = actual_calls
                data_sources["calls_responded"] = "shift_calls"
            if call_types is None and actual_types:
                call_types = actual_types
                # Provenance, not decoration. The two sources put different
                # things in this column: detailed tracking stores the incident
                # text an officer typed, count-only stores the org's own type
                # slugs. Only the latter may be resolved through the
                # department's label list — doing it to the former silently
                # rewrites a historical report the day somebody renames a type
                # whose slug happens to match what an officer wrote.
                data_sources["call_types"] = (
                    CALL_TYPES_FROM_SHIFT_CALLS
                    if await self._shift_has_incident_rows(shift_id)
                    else CALL_TYPES_FROM_ORG_CALLS
                )

            # The hours follow the call count's rule (owner decision
            # 2026-12-15, SCH2-43): attendance fills what the officer left
            # blank, and a figure they entered is their correction and stays.
            actual_hours = await self._get_trainee_hours_from_shift(
                shift_id, trainee_id
            )
            if hours_on_shift is None:
                hours_on_shift = actual_hours
            if actual_hours and hours_on_shift == actual_hours:
                data_sources["hours_on_shift"] = "shift_attendance"

            if tasks_performed is None:
                equipment_check_tasks = (
                    await self._get_trainee_equipment_checks_from_shift(
                        shift_id, trainee_id
                    )
                )
                if equipment_check_tasks:
                    tasks_performed = equipment_check_tasks
                    data_sources["tasks_performed"] = "shift_equipment_checks"

        if not hours_on_shift:
            raise ValueError(
                "No hours are recorded for this member on this shift. Enter the "
                "hours they worked"
            )

        # `None` only ever meant "the officer did not supply one"; past this
        # point it is a number that gets stored and counted against call-type
        # requirements.
        if calls_responded is None:
            calls_responded = 0

        # Validate enrollment_id if provided
        if enrollment_id:
            enrollment = (
                await self.db.execute(
                    select(ProgramEnrollment).where(
                        ProgramEnrollment.id == enrollment_id,
                        ProgramEnrollment.user_id == trainee_id,
                        ProgramEnrollment.organization_id == str(organization_id),
                    )
                )
            ).scalar_one_or_none()
            if not enrollment:
                raise ValueError(
                    "Enrollment not found or does not " "belong to this trainee"
                )

        report = ShiftCompletionReport(
            organization_id=str(organization_id),
            officer_id=str(officer_id),
            trainee_id=trainee_id,
            shift_date=shift_date,
            hours_on_shift=hours_on_shift,
            calls_responded=calls_responded,
            call_types=call_types,
            shift_id=shift_id,
            performance_rating=performance_rating,
            areas_of_strength=areas_of_strength,
            areas_for_improvement=areas_for_improvement,
            officer_narrative=officer_narrative,
            skills_observed=(
                [
                    s.model_dump() if hasattr(s, "model_dump") else s
                    for s in skills_observed
                ]
                if skills_observed
                else None
            ),
            tasks_performed=(
                [
                    t.model_dump() if hasattr(t, "model_dump") else t
                    for t in tasks_performed
                ]
                if tasks_performed
                else None
            ),
            enrollment_id=enrollment_id,
            review_status=review_status,
            data_sources=data_sources if data_sources else None,
        )

        try:
            # A SAVEPOINT, not a plain flush: `uq_shift_report_shift_trainee`
            # is the actual concurrency authority for the duplicate guard
            # above (Pitfall #27, the same shape `submit_check` already
            # handles for equipment checks) — the "already exists" check a
            # few lines up is only a friendly fast path, and two officers
            # filing a report for the same trainee on the same shift at once
            # both pass it. A plain `self.db.rollback()` on the loser's
            # `IntegrityError` would expire every object in this request's
            # identity map, including anything loaded earlier on this same
            # session (`batch_create_reports` shares one session, uncommitted,
            # across every crew member in the loop) — `begin_nested()` undoes
            # only this insert.
            async with self.db.begin_nested():
                self.db.add(report)
                await self.db.flush()
        except IntegrityError as exc:
            if shift_id:
                # A locking read, not a plain one: `begin_nested()` rolls
                # back only the failed SAVEPOINT, not the whole transaction,
                # so this session's REPEATABLE READ snapshot is still the one
                # pinned before the race began. A plain SELECT here would
                # still see zero rows — the same staleness Pitfall #27 warns
                # against — and misreport the other side's now-committed
                # winner as "unrelated to idempotency."
                still_exists = (
                    await self.db.execute(
                        select(ShiftCompletionReport.id)
                        .where(
                            ShiftCompletionReport.shift_id == shift_id,
                            ShiftCompletionReport.trainee_id == trainee_id,
                        )
                        .with_for_update()
                    )
                ).scalar_one_or_none()
                if still_exists:
                    raise ValueError(
                        "A report already exists for this " "trainee on this shift"
                    ) from exc
            # The integrity failure was unrelated to this duplicate guard.
            raise

        # Training credit is released only with an approved report. Draft and
        # pending-review reports are provisional and are processed if they
        # later transition to approved.
        if review_status == "approved":
            matched_skill_ids = await self._create_skill_checkoffs(
                organization_id=organization_id,
                trainee_id=trainee_id,
                officer_id=officer_id,
                skills_observed=skills_observed,
                shift_id=shift_id,
                report_id=str(report.id),
            )

            requirements_progressed = await self._update_requirement_progress(
                organization_id=organization_id,
                trainee_id=trainee_id,
                hours_on_shift=hours_on_shift,
                calls_responded=calls_responded,
                call_types=call_types,
                enrollment_id=enrollment_id,
                officer_id=officer_id,
                matched_skill_ids=matched_skill_ids,
                source_id=str(report.id),
            )

            if requirements_progressed:
                report.requirements_progressed = requirements_progressed

        if commit:
            await self.db.commit()
            await self.db.refresh(report)
            await self._sync_evaluation_credit(report, organization_id)

        if review_status == "approved":
            await self._announce_release(organization_id, report, commit=commit)

        return report

    async def get_shift_crew_status(
        self,
        organization_id: UUID | str,
        shift_id: str,
    ) -> List[Dict]:
        """Get crew members for a shift with enrollment and report status.

        Returns a list of dicts with:
        - user_id, user_name, position
        - has_active_enrollment (bool)
        - enrollment_id (str or None)
        - program_name (str or None)
        - has_existing_report (bool)
        - attendance_missing (bool): the shift is finalized without them, so a
          report is refused until the close-out is corrected (SCH2-39)
        - hours_on_shift (float or None): what a report filed now would carry
        """
        from app.models.training import TrainingProgram
        from app.models.user import User

        org_id_str = str(organization_id)

        shift = (
            await self.db.execute(
                select(Shift).where(
                    Shift.id == shift_id,
                    Shift.organization_id == org_id_str,
                )
            )
        ).scalar_one_or_none()
        if not shift:
            return []

        active_statuses = [
            AssignmentStatus.ASSIGNED,
            AssignmentStatus.CONFIRMED,
            AssignmentStatus.PENDING,
        ]
        assignments = (
            (
                await self.db.execute(
                    select(ShiftAssignment)
                    .where(
                        ShiftAssignment.shift_id == str(shift_id),
                        ShiftAssignment.organization_id == org_id_str,
                        ShiftAssignment.assignment_status.in_(active_statuses),
                    )
                    .order_by(ShiftAssignment.created_at.asc())
                )
            )
            .scalars()
            .all()
        )

        if not assignments:
            return []

        user_ids = [a.user_id for a in assignments]

        users = (
            (await self.db.execute(select(User).where(User.id.in_(user_ids))))
            .scalars()
            .all()
        )
        user_map = {str(u.id): u for u in users}

        active_enrollments = (
            await self.db.execute(
                select(ProgramEnrollment, TrainingProgram.name)
                .join(
                    TrainingProgram,
                    ProgramEnrollment.program_id == TrainingProgram.id,
                )
                .where(
                    ProgramEnrollment.user_id.in_(user_ids),
                    ProgramEnrollment.organization_id == org_id_str,
                    ProgramEnrollment.status == EnrollmentStatus.ACTIVE,
                )
            )
        ).all()
        enrollment_map: Dict[str, Dict] = {}
        for enrollment, program_name in active_enrollments:
            enrollment_map[str(enrollment.user_id)] = {
                "enrollment_id": str(enrollment.id),
                "program_name": program_name,
            }

        existing_reports = (
            (
                await self.db.execute(
                    select(ShiftCompletionReport.trainee_id).where(
                        ShiftCompletionReport.shift_id == shift_id,
                        ShiftCompletionReport.organization_id == org_id_str,
                    )
                )
            )
            .scalars()
            .all()
        )
        reported_ids = set(str(tid) for tid in existing_reports)

        attended = {
            str(uid): minutes
            for uid, minutes in (
                await self.db.execute(
                    select(
                        ShiftAttendance.user_id, ShiftAttendance.duration_minutes
                    ).where(ShiftAttendance.shift_id == str(shift_id))
                )
            ).all()
        }

        # Each member's calls as a report filed now would derive them — the
        # same function create_report uses, so the number the form shows is the
        # number that gets stored unless the officer changes it (CLAUDE.md
        # pitfall #29).
        calls_source = (
            "call_log" if await self._shift_has_incident_rows(shift_id) else "closeout"
        )

        result = []
        for assignment in assignments:
            uid = str(assignment.user_id)
            user = user_map.get(uid)
            enrollment_info = enrollment_map.get(uid, {})
            pos = assignment.position
            calls, _types = await self._get_trainee_call_data_from_shift(shift_id, uid)
            result.append(
                {
                    "user_id": uid,
                    "user_name": (user.display_name if user else "Unknown"),
                    "position": pos.value if hasattr(pos, "value") else pos,
                    "has_active_enrollment": uid in enrollment_map,
                    "enrollment_id": enrollment_info.get("enrollment_id"),
                    "program_name": enrollment_info.get("program_name"),
                    "has_existing_report": uid in reported_ids,
                    "calls_responded": calls,
                    "calls_source": calls_source,
                    "hours_on_shift": self._attendance_hours(attended.get(uid)),
                    "attendance_missing": bool(shift.is_finalized)
                    and uid not in attended,
                }
            )

        return result

    async def batch_create_reports(
        self,
        organization_id: UUID | str,
        officer_id: UUID | str,
        shift_id: Optional[str],
        shift_date: date,
        hours_on_shift: float,
        calls_responded: int,
        call_types: Optional[list],
        officer_narrative: Optional[str],
        crew_member_ids: List[str],
        trainee_evaluations: Optional[List[Dict]],
        review_status: str = "approved",
        member_call_counts: Optional[Dict[str, int]] = None,
        member_hours: Optional[Dict[str, float]] = None,
    ) -> Dict:
        """Create shift reports for all crew members in one transaction.

        Non-trainees get hours/calls credit only.
        Trainees get full evaluation data.

        ``member_call_counts`` carries the officer's per-member corrections to
        the calls derived from the shift, and ``member_hours`` to their hours.
        A member they do not name keeps the derived figure. On a linked shift
        ``hours_on_shift`` is used only for a member with no recorded hours.
        """
        eval_map: Dict[str, Dict] = {}
        if trainee_evaluations:
            for ev in trainee_evaluations:
                eval_map[ev["user_id"]] = ev

        # A manual batch names its crew from the member picker, so it may name
        # current members only. A batch linked to a scheduled shift takes its
        # crew from that shift's roster: a member who worked it and has since
        # left still earns the credit, so it is not checked here.
        if not shift_id:
            await assert_current_members(
                self.db, crew_member_ids, organization_id, label="crew members"
            )

        # Checked once, up front: create_report enforces the same rule, but a
        # batch catches its ValueError per member and would report every row
        # as "skipped" with no reason given.
        if shift_id and await reports_filed_by_shift_officer(self.db, organization_id):
            shift = (
                await self.db.execute(
                    select(Shift).where(
                        Shift.id == shift_id,
                        Shift.organization_id == str(organization_id),
                    )
                )
            ).scalar_one_or_none()
            if not shift:
                raise ValueError("Shift not found in this organization")
            require_shift_officer(shift, officer_id)

        created_ids: List[str] = []
        created_members: List[str] = []
        skipped = 0
        skip_reasons: List[str] = []

        for member_id in crew_member_ids:
            evaluation = eval_map.get(member_id, {})
            member_calls: Optional[int] = None
            member_types: Optional[list] = None
            hours: Optional[float] = hours_on_shift
            if shift_id:
                hours = (
                    (member_hours or {}).get(member_id)
                    or await self._get_trainee_hours_from_shift(shift_id, member_id)
                    or hours_on_shift
                )
                override = (member_call_counts or {}).get(member_id)
                if override is not None:
                    derived, _types = await self._get_trainee_call_data_from_shift(
                        shift_id, member_id
                    )
                    # An override equal to the derived figure is the derived
                    # figure: leave both unset so the report keeps its types
                    # and its "shift_calls" provenance. A different count
                    # cannot keep the derived types — nothing says which calls
                    # were dropped — so it is stored with none rather than with
                    # a list that disagrees with it.
                    if override != derived:
                        member_calls = override
                        member_types = []
            else:
                member_calls = calls_responded
                member_types = call_types
            try:
                report = await self.create_report(
                    organization_id=organization_id,
                    officer_id=officer_id,
                    trainee_id=member_id,
                    shift_date=shift_date,
                    hours_on_shift=hours,
                    # A linked shift never uses the shift-level count: handing
                    # one number to every report would credit every rider with
                    # every run. Each member gets the figure derived from the
                    # shift's run log or close-out credit, or the officer's
                    # per-member correction above.
                    calls_responded=member_calls,
                    call_types=member_types,
                    shift_id=shift_id,
                    performance_rating=evaluation.get("performance_rating"),
                    areas_of_strength=evaluation.get("areas_of_strength"),
                    areas_for_improvement=evaluation.get("areas_for_improvement"),
                    officer_narrative=(evaluation.get("remarks") or officer_narrative),
                    skills_observed=evaluation.get("skills_observed"),
                    tasks_performed=evaluation.get("tasks_performed"),
                    enrollment_id=evaluation.get("enrollment_id"),
                    review_status=review_status,
                    commit=False,
                )
                created_ids.append(str(report.id))
                created_members.append(member_id)
            except ValueError as e:
                logger.warning(
                    "Skipped report for member {}: {}",
                    member_id,
                    str(e),
                )
                skipped += 1
                reason = safe_error_detail(e)
                if reason not in skip_reasons:
                    skip_reasons.append(reason)

        if created_ids:
            await self.db.commit()
            if shift_id:
                from app.services.shift_evaluation_service import (
                    ShiftEvaluationService,
                )

                evaluations = ShiftEvaluationService(self.db)
                for member_id in created_members:
                    await evaluations.sync_credit_for_shift_member(
                        shift_id, member_id, organization_id
                    )

        return {
            "created": len(created_ids),
            "skipped": skipped,
            "skip_reasons": skip_reasons,
            "report_ids": created_ids,
        }

    async def _send_notification(
        self,
        organization_id: UUID | str,
        recipient_id: str,
        subject: str,
        message: str,
        action_url: Optional[str] = None,
        notification_metadata: Optional[Dict] = None,
        commit: bool = True,
    ) -> None:
        """Send an in-app training notification.

        ``commit=False`` leaves the row for the caller's transaction: a batch
        commits once, and a commit here would make every report added before
        it durable even if a later crew member's report then fails.
        """
        try:
            notification = NotificationLog(
                organization_id=str(organization_id),
                recipient_id=recipient_id,
                channel=NotificationChannel.IN_APP,
                category=NotificationCategory.TRAINING,
                subject=subject,
                message=message,
                action_url=action_url,
                notification_metadata=notification_metadata,
            )
            self.db.add(notification)
            if commit:
                await self.db.commit()
        except Exception as e:
            logger.error("Failed to send notification: {}", e)

    async def _announce_release(
        self,
        organization_id: UUID | str,
        report: ShiftCompletionReport,
        commit: bool = True,
        released_by: Optional[str] = None,
    ) -> None:
        """Tell the trainee their report is out, and training officers when it
        asks for follow-up.

        The one notice step for every way a report is released: filed as
        approved, submitted from a draft with no review step, or approved by a
        reviewer.
        """
        await self._send_notification(
            organization_id=organization_id,
            recipient_id=str(report.trainee_id),
            subject="Shift report ready for review",
            message=(
                f"A shift completion report for {report.shift_date} is ready "
                f"for your review and acknowledgment."
            ),
            action_url=f"/scheduling?tab=shift-reports&report={report.id}",
            commit=commit,
        )
        await self._maybe_alert_training_officers(
            organization_id=organization_id,
            report=report,
            commit=commit,
            released_by=released_by,
        )

    async def _maybe_alert_training_officers(
        self,
        organization_id: UUID | str,
        report: ShiftCompletionReport,
        commit: bool = True,
        released_by: Optional[str] = None,
    ) -> None:
        """Alert training officers when a report flags trainee follow-up.

        Triggered when an approved report has a low performance rating
        (<= 2 on the 5-point scale) or when the officer recorded
        ``areas_for_improvement``. The shift officer who filed the
        report, and the reviewer who has just released it (``released_by``),
        are left out: they have read it.

        The performance-rating threshold defaults to 2 (out of 5) and
        can be overridden per org via
        ``settings["shift_reports"]["follow_up"]["low_rating_threshold"]``.
        Setting the threshold to 0 disables the low-rating trigger
        entirely (the improvement-text trigger still fires).
        """
        from app.core.constants import ROLE_TRAINING_OFFICER
        from app.models.user import Organization, Role, User, user_roles

        try:
            org_row = (
                await self.db.execute(
                    select(Organization).where(Organization.id == str(organization_id))
                )
            ).scalar_one_or_none()
            org_settings = (org_row.settings if org_row else None) or {}
            fu_cfg = (org_settings.get("shift_reports") or {}).get("follow_up", {})
            try:
                threshold = int(fu_cfg.get("low_rating_threshold", 2))
            except (TypeError, ValueError):
                threshold = 2

            rating = report.performance_rating
            improvement_text = (report.areas_for_improvement or "").strip()
            low_rating = threshold > 0 and rating is not None and rating <= threshold
            has_improvement = bool(improvement_text)
            if not low_rating and not has_improvement:
                return

            role_result = await self.db.execute(
                select(Role)
                .where(Role.slug == ROLE_TRAINING_OFFICER)
                .where(Role.organization_id == str(organization_id))
            )
            t_role = role_result.scalar_one_or_none()
            if not t_role:
                return

            officers_result = await self.db.execute(
                select(User)
                .join(user_roles, User.id == user_roles.c.user_id)
                .where(user_roles.c.position_id == t_role.id)
                .where(User.organization_id == str(organization_id))
                .where(User.is_active)
            )
            officers = list(officers_result.scalars().all())
            if not officers:
                return

            trainee_name = report.trainee_name or "A trainee"
            shift_date_str = (
                report.shift_date.strftime("%b %d, %Y")
                if report.shift_date
                else "an unknown date"
            )
            triggers = []
            if low_rating:
                triggers.append(f"performance rating {rating}/5")
            if has_improvement:
                triggers.append("areas for improvement noted")
            trigger_text = " and ".join(triggers)

            subject = f"Trainee follow-up needed — {trainee_name}"
            message = (
                f"{trainee_name}'s shift on {shift_date_str} was filed "
                f"with {trigger_text}. Please review the report and "
                f"plan any follow-up coaching or remediation."
            )
            action_url = f"/scheduling?tab=shift-reports&report={report.id}"
            metadata = {
                "report_id": str(report.id),
                "trainee_id": str(report.trainee_id),
                "performance_rating": rating,
                "low_rating": low_rating,
                "areas_for_improvement_present": has_improvement,
            }

            already_read = {str(uid) for uid in (report.officer_id, released_by) if uid}
            for to_user in officers:
                if str(to_user.id) in already_read:
                    continue
                notification = NotificationLog(
                    organization_id=str(organization_id),
                    recipient_id=str(to_user.id),
                    channel=NotificationChannel.IN_APP,
                    category=NotificationCategory.TRAINING,
                    subject=subject,
                    message=message,
                    action_url=action_url,
                    notification_metadata=metadata,
                )
                self.db.add(notification)
            if commit:
                await self.db.commit()
        except Exception as e:
            logger.error(
                "Failed to alert training officers for report {}: {}",
                getattr(report, "id", "?"),
                e,
            )

    async def _resolve_skill_evaluations(
        self,
        organization_id: UUID | str,
        skill_names: List[str],
    ) -> Dict[str, str]:
        """Match skill names to SkillEvaluation IDs.

        Returns a dict mapping lowercase skill name to
        SkillEvaluation ID. Uses case-insensitive matching.
        """
        if not skill_names:
            return {}

        result = await self.db.execute(
            select(SkillEvaluation).where(
                SkillEvaluation.organization_id == str(organization_id),
                SkillEvaluation.active.is_(True),
            )
        )
        all_skills = result.scalars().all()

        skill_map: Dict[str, str] = {}
        eval_by_lower = {se.name.lower(): str(se.id) for se in all_skills}
        for name in skill_names:
            match = eval_by_lower.get(name.lower())
            if match:
                skill_map[name.lower()] = match
        return skill_map

    async def _create_skill_checkoffs(
        self,
        organization_id: UUID | str,
        trainee_id: str,
        officer_id: UUID | str | None,
        skills_observed: Optional[list],
        shift_id: Optional[str] = None,
        report_id: Optional[str] = None,
        restate: bool = False,
    ) -> List[str]:
        """Create SkillCheckoff records for demonstrated skills.

        Returns list of matched SkillEvaluation IDs.

        ``restate`` is for an approved report whose figures were edited: a
        sign-off this report recorded for a skill it no longer lists as
        demonstrated is removed. Competency is not stepped back — its history
        is a rolling window that records no source, so there is nothing to
        reverse it by.

        Repeat-safe per report: a report can reach approval more than once
        (approved, flagged by a reviewer, approved again), and each approval
        runs this. A sign-off already recorded from ``report_id`` for a skill
        is not recorded again, and competency moves only with a new sign-off
        — otherwise one observed shift approved twice raised a trainee a
        competency level per approval. The skill still counts as matched, so
        requirement credit (itself keyed on the report) sees the same skills.

        Records nothing for a department that runs Skills Testing: it chose
        that system over these sign-offs, so a skills list on a shift report
        (an older report approved now, or one filed through the API) must not
        quietly raise competency or credit a program step behind it. Both
        approval paths come through here, which is why the check is here.
        """
        if not skills_observed and not restate:
            return []
        method = await get_practical_skills_method(self.db, organization_id)
        if method != "shift_signoffs":
            return []

        demonstrated = self._demonstrated(skills_observed)
        matched = await self._record_skill_checkoffs(
            organization_id, trainee_id, officer_id, demonstrated, report_id
        )
        if restate and report_id:
            # Every skill still listed, not only those counted: a pending or
            # refused sign-off is not in ``matched`` and must survive an edit.
            listed = await self._resolve_skill_evaluations(
                organization_id, self._skill_names(demonstrated)
            )
            await self._remove_stale_report_checkoffs(
                organization_id, trainee_id, report_id, set(listed.values())
            )
        return matched

    @staticmethod
    def _demonstrated(skills_observed: Optional[list]) -> list:
        return [
            s
            for s in (skills_observed or [])
            if (
                s.get("demonstrated")
                if isinstance(s, dict)
                else getattr(s, "demonstrated", False)
            )
        ]

    @staticmethod
    def _skill_names(skills: list) -> List[str]:
        return [
            (
                s.get("skill_name", "")
                if isinstance(s, dict)
                else getattr(s, "skill_name", "")
            )
            for s in skills
        ]

    async def _remove_stale_report_checkoffs(
        self,
        organization_id: UUID | str,
        trainee_id: str,
        report_id: str,
        keep_skill_ids: set,
        pending_only: bool = False,
    ) -> None:
        """Delete this report's sign-offs for skills it no longer lists.

        ``pending_only`` keeps the ones an evaluator has already decided. The
        delete itself asks, because one may be decided after the read here.
        """
        stale = [
            str(checkoff.id)
            for checkoff in await self._report_checkoffs(
                organization_id, trainee_id, report_id
            )
            if str(checkoff.skill_evaluation_id) not in keep_skill_ids
        ]
        if not stale:
            return
        removal = delete(SkillCheckoff).where(
            SkillCheckoff.id.in_(stale),
            SkillCheckoff.organization_id == str(organization_id),
        )
        if pending_only:
            removal = removal.where(SkillCheckoff.status == PENDING)
        await self.db.execute(removal)

    async def _report_checkoffs(
        self, organization_id: UUID | str, trainee_id: str, report_id: str
    ) -> List[SkillCheckoff]:
        """The sign-offs this report recorded for its trainee."""
        rows = await self.db.execute(
            select(SkillCheckoff).where(
                SkillCheckoff.organization_id == str(organization_id),
                SkillCheckoff.user_id == trainee_id,
            )
        )
        return [
            checkoff
            for checkoff in rows.scalars().all()
            if isinstance(checkoff.evaluation_results, dict)
            and checkoff.evaluation_results.get(SHIFT_REPORT_CHECKOFF_KEY)
            == str(report_id)
        ]

    async def _record_skill_checkoffs(
        self,
        organization_id: UUID | str,
        trainee_id: str,
        officer_id: UUID | str | None,
        demonstrated: list,
        report_id: Optional[str],
    ) -> List[str]:
        """Sign off each demonstrated skill once per report."""
        if not demonstrated:
            return []

        skill_map = await self._resolve_skill_evaluations(
            organization_id, self._skill_names(demonstrated)
        )
        if not skill_map:
            return []

        may_sign = await self._skills_officer_may_sign(
            organization_id, officer_id, set(skill_map.values())
        )

        # This report's earlier sign-offs, by skill: each keeps the status it
        # has, which a named evaluator may since have decided.
        already_recorded: Dict[str, str] = {}
        if report_id:
            prior = await self.db.execute(
                select(
                    SkillCheckoff.skill_evaluation_id,
                    SkillCheckoff.evaluation_results,
                    SkillCheckoff.status,
                ).where(
                    SkillCheckoff.organization_id == str(organization_id),
                    SkillCheckoff.user_id == trainee_id,
                    SkillCheckoff.skill_evaluation_id.in_(set(skill_map.values())),
                )
            )
            already_recorded = {
                str(eval_id): str(status)
                for eval_id, results, status in prior.all()
                if isinstance(results, dict)
                and results.get(SHIFT_REPORT_CHECKOFF_KEY) == str(report_id)
            }

        matched_ids: List[str] = []
        for skill in demonstrated:
            name = (
                skill.get("skill_name", "")
                if isinstance(skill, dict)
                else getattr(skill, "skill_name", "")
            )
            notes = (
                skill.get("notes", "")
                if isinstance(skill, dict)
                else getattr(skill, "notes", "")
            )
            comment = (
                skill.get("comment", "")
                if isinstance(skill, dict)
                else getattr(skill, "comment", "")
            )
            score = (
                skill.get("score")
                if isinstance(skill, dict)
                else getattr(skill, "score", None)
            )
            eval_id = skill_map.get(name.lower())
            if not eval_id:
                continue
            if eval_id in already_recorded:
                if already_recorded[eval_id] == PASSED:
                    matched_ids.append(eval_id)
                continue
            status = PASSED if eval_id in may_sign else PENDING
            already_recorded[eval_id] = status
            if status == PASSED:
                matched_ids.append(eval_id)

            checkoff = SkillCheckoff(
                organization_id=str(organization_id),
                user_id=trainee_id,
                skill_evaluation_id=eval_id,
                evaluator_id=str(officer_id) if officer_id else None,
                status=status,
                score=float(score) if score is not None else None,
                notes=comment or notes or None,
                evaluation_results=(
                    {SHIFT_REPORT_CHECKOFF_KEY: str(report_id)} if report_id else None
                ),
            )
            self.db.add(checkoff)
            if status == PENDING:
                # From outside the skill's evaluator list: recorded, and worth
                # nothing until a named evaluator confirms it.
                continue

            await self._update_member_competency(
                organization_id=organization_id,
                user_id=trainee_id,
                skill_evaluation_id=eval_id,
                evaluator_id=str(officer_id) if officer_id else None,
                score=score,
            )

        return matched_ids

    async def _skills_officer_may_sign(
        self,
        organization_id: UUID | str,
        officer_id: UUID | str | None,
        skill_ids: set,
    ) -> set:
        """Those of ``skill_ids`` the filing officer may sign off.

        A skill that names no evaluators is signed off by whoever files the
        report. A filing officer whose account is gone is on nobody's list.
        """
        from app.models.user import User

        skills = (
            await self.db.scalars(
                select(SkillEvaluation).where(
                    SkillEvaluation.id.in_(skill_ids),
                    SkillEvaluation.organization_id == str(organization_id),
                )
            )
        ).all()
        officer = None
        if officer_id and any(skill.allowed_evaluators for skill in skills):
            officer = await self.db.scalar(
                select(User)
                .options(selectinload(User.positions))
                .where(
                    User.id == str(officer_id),
                    User.organization_id == str(organization_id),
                )
            )
        allowed = set()
        for skill in skills:
            if not skill.allowed_evaluators:
                allowed.add(str(skill.id))
            elif officer is not None:
                decision = named_evaluator_decision(skill, officer)
                if decision is not None and decision[0]:
                    allowed.add(str(skill.id))
        return allowed

    async def _update_member_competency(
        self,
        organization_id: UUID | str,
        user_id: str,
        skill_evaluation_id: str,
        evaluator_id: Optional[str],
        score: Optional[int] = None,
    ) -> None:
        """Update MemberCompetency when a skill is observed."""
        result = await self.db.execute(
            select(MemberCompetency).where(
                MemberCompetency.user_id == user_id,
                MemberCompetency.skill_evaluation_id == skill_evaluation_id,
                MemberCompetency.organization_id == str(organization_id),
            )
        )
        comp = result.scalar_one_or_none()

        now = datetime.now(timezone.utc)

        history_entry: dict = {
            "date": now.isoformat(),
            "source": "shift_observation",
        }
        if score is not None:
            history_entry["score"] = score

        if not comp:
            comp = MemberCompetency(
                organization_id=str(organization_id),
                user_id=user_id,
                skill_evaluation_id=skill_evaluation_id,
                current_level=CompetencyLevel.NOVICE,
                last_evaluated_at=now,
                last_evaluator_id=evaluator_id,
                evaluation_count=1,
                score_history=[
                    {
                        **history_entry,
                        "level": CompetencyLevel.NOVICE.value,
                    }
                ],
            )
            self.db.add(comp)
            return

        comp.previous_level = comp.current_level
        comp.last_evaluated_at = now
        comp.last_evaluator_id = evaluator_id
        comp.evaluation_count = (comp.evaluation_count or 0) + 1

        levels = list(CompetencyLevel)
        current_idx = levels.index(comp.current_level)
        max_from_observation = levels.index(CompetencyLevel.COMPETENT)
        if current_idx < max_from_observation:
            comp.current_level = levels[current_idx + 1]

        history = copy.deepcopy(comp.score_history or [])
        history.append(
            {
                **history_entry,
                "level": comp.current_level.value,
            }
        )
        comp.score_history = history[-10:]

    async def _update_requirement_progress(
        self,
        organization_id: UUID | str,
        trainee_id: str,
        hours_on_shift: float,
        calls_responded: int,
        call_types: Optional[list],
        enrollment_id: Optional[str],
        officer_id: UUID | str | None,
        matched_skill_ids: Optional[List[str]] = None,
        source_id: Optional[str] = None,
        prior_entries: Optional[list] = None,
        restored_progress: Optional[Dict[str, datetime]] = None,
    ) -> list:
        """
        Find active enrollment requirements for the trainee and
        increment progress for shift-based and call-based requirements.

        With a ``source_id`` (the shift report) the credit is *restated*: what
        this report credits now replaces what it credited before, on the
        requirement-progress ledger keyed (progress, ``shift_report``, report
        id). The ledger's unique key is what makes a second run a no-op — the
        same figures find their row and change nothing — so approving the
        report, re-approving it, or editing it while approved all converge on
        one credit per requirement. A requirement this report fed before but
        not now (hours cut to zero, a call type removed, the enrollment
        changed) has its credit reversed. Requirements already completed are
        revisited only when this report credited them, so a correction can
        reach them.

        ``prior_entries`` is the report's stored ``requirements_progressed``.
        An entry with no ledger row was credited before the ledger existed
        (or is a linked requirement that keeps no ledger): its units cannot be
        measured, so it is left alone rather than credited a second time.

        ``restored_progress`` holds the requirements a flag took this
        report's credit off (see ``_credit_a_flag_withdrew``). They have no
        ledger row now, so without this an enrollment or requirement that was
        already complete would be passed over and never get its credit back.
        """
        requirements_progressed = []
        credited_units: Dict[str, float] = {}
        unledgered: set = set()
        if source_id:
            ledger_rows = await self.db.execute(
                select(
                    RequirementProgressCredit.progress_id,
                    RequirementProgressCredit.units,
                ).where(
                    RequirementProgressCredit.source_type
                    == ProgressCreditSource.SHIFT_REPORT,
                    RequirementProgressCredit.source_id == str(source_id),
                )
            )
            credited_units = {
                str(pid): float(units or 0) for pid, units in ledger_rows.all()
            }
            unledgered = {
                str(entry.get("requirement_progress_id"))
                for entry in (prior_entries or [])
                if isinstance(entry, dict) and entry.get("requirement_progress_id")
            } - set(credited_units)
        keep_progress_ids: set = set()
        preserved_entries = [
            entry
            for entry in (prior_entries or [])
            if isinstance(entry, dict)
            and str(entry.get("requirement_progress_id")) in unledgered
        ]
        # Resolved on first use: only a call-type breakdown records a date.
        history_date: Optional[date] = None
        # Likewise loaded on first use: only a type-specific requirement needs
        # the department's call-type list.
        org_call_types: Optional[list] = None

        # Find active enrollments for this trainee, and any this report
        # already credited (its credit may have completed one).
        withdrawn_at = restored_progress or {}
        restored = set(withdrawn_at)
        revisited = list(set(credited_units) | restored)
        enrollment_open = ProgramEnrollment.status == EnrollmentStatus.ACTIVE
        if revisited:
            enrollment_open = or_(
                enrollment_open,
                ProgramEnrollment.id.in_(
                    select(RequirementProgress.enrollment_id).where(
                        RequirementProgress.id.in_(revisited)
                    )
                ),
            )
        enrollment_query = select(ProgramEnrollment).where(
            ProgramEnrollment.user_id == trainee_id,
            ProgramEnrollment.organization_id == str(organization_id),
            enrollment_open,
        )

        # If specific enrollment provided, narrow down
        if enrollment_id:
            enrollment_query = enrollment_query.where(
                ProgramEnrollment.id == str(enrollment_id)
            )

        result = await self.db.execute(enrollment_query)
        enrollments = result.scalars().all()

        program_service = TrainingProgramService(self.db)

        for enrollment in enrollments:
            cycle_start = as_utc(enrollment.cycle_started_at)
            # Get requirement progress records for this enrollment
            progress_result = await self.db.execute(
                select(RequirementProgress, TrainingRequirement)
                .join(
                    ProgramRequirement,
                    ProgramRequirement.requirement_id
                    == RequirementProgress.requirement_id,
                )
                .join(TrainingRequirement)
                .where(
                    RequirementProgress.enrollment_id == enrollment.id,
                    or_(
                        RequirementProgress.status.in_(
                            [
                                RequirementProgressStatus.NOT_STARTED,
                                RequirementProgressStatus.IN_PROGRESS,
                            ]
                        ),
                        RequirementProgress.id.in_(revisited),
                    ),
                )
            )
            progress_entries = progress_result.all()

            for progress, requirement in progress_entries:
                if str(progress.id) in unledgered:
                    continue
                flagged_at = withdrawn_at.get(str(progress.id))
                if flagged_at and cycle_start and cycle_start > flagged_at:
                    # A recertification reset has reused this row since. The
                    # credit belonged to the cycle that ended.
                    continue
                has_credit = str(progress.id) in credited_units
                value_to_add = 0.0
                call_type_detail = None

                if requirement.requirement_type == RequirementType.SHIFTS:
                    # Each shift report counts as 1 shift
                    value_to_add = 1.0
                elif (
                    requirement.requirement_type == RequirementType.CALLS
                    and calls_responded > 0
                ):
                    # Check if requirement specifies required call types
                    required_call_types = requirement.required_call_types or []
                    if required_call_types:
                        # Count only calls matching the required types — by
                        # type, not by spelling: a requirement stores slugs,
                        # a report may hold slugs, labels or legacy text.
                        # A report that records how many calls but not which
                        # types credits none of them: nothing says they were
                        # of a type this requirement counts.
                        if org_call_types is None:
                            org_call_types = await self._org_call_types(organization_id)
                        matching_calls = matching_call_types(
                            call_types or [], required_call_types, org_call_types
                        )
                        value_to_add = float(len(matching_calls))
                        if matching_calls:
                            call_type_detail = {
                                "matched_types": matching_calls,
                                "required_types": required_call_types,
                            }
                    else:
                        # No specific types required — count all calls
                        value_to_add = float(calls_responded)
                elif requirement.requirement_type == RequirementType.HOURS:
                    value_to_add = hours_on_shift
                elif (
                    requirement.requirement_type == RequirementType.SKILLS_EVALUATION
                    and matched_skill_ids
                ):
                    req_skills = requirement.required_skills or []
                    if req_skills:
                        newly_matched = [
                            sid for sid in matched_skill_ids if sid in req_skills
                        ]
                        value_to_add = float(len(newly_matched))
                    else:
                        value_to_add = float(len(matched_skill_ids))
                else:
                    continue

                # This report's earlier call-type history comes out before the
                # current one goes in, so a restated report is counted once.
                notes = copy.deepcopy(progress.progress_notes or {})
                if has_credit and source_id:
                    notes = _without_report_call_history(notes, str(source_id))
                    if notes != (progress.progress_notes or {}):
                        progress.progress_notes = copy.deepcopy(notes)

                if value_to_add > 0:
                    from app.schemas.training_program import RequirementProgressUpdate

                    new_value = (progress.progress_value or 0) + value_to_add
                    if source_id:
                        keep_progress_ids.add(str(progress.id))

                    # Track call type breakdown in progress_notes
                    if call_type_detail:
                        if history_date is None:
                            history_date = await resolve_org_today(
                                self.db, organization_id
                            )
                        call_type_history = notes.get("call_type_history", [])
                        history_entry = {
                            "date": str(history_date),
                            "types": call_type_detail["matched_types"],
                            "count": len(call_type_detail["matched_types"]),
                        }
                        if source_id:
                            # What lets a restatement take this entry back out.
                            history_entry["source_id"] = str(source_id)
                        call_type_history.append(history_entry)
                        notes["call_type_history"] = call_type_history

                        # Build running totals per call type
                        type_totals = notes.get("call_type_totals", {})
                        for ct in call_type_detail["matched_types"]:
                            ct_key = ct.lower()
                            type_totals[ct_key] = type_totals.get(ct_key, 0) + 1
                        notes["call_type_totals"] = type_totals

                    if source_id:
                        # Key the accrual on the shift report so re-processing the
                        # same report (draft→approved re-trigger, retry) cannot
                        # double-credit, and restate it so an edited figure
                        # replaces the old one instead of being skipped.
                        if has_credit and notes:
                            # A restatement with unchanged units returns before
                            # writing notes; the call-type history still moves.
                            progress.progress_notes = copy.deepcopy(notes)
                        updated_progress, error = (
                            await program_service.apply_requirement_credit(
                                progress_id=progress.id,
                                organization_id=organization_id,
                                source_type=ProgressCreditSource.SHIFT_REPORT,
                                source_id=str(source_id),
                                units=float(value_to_add),
                                verified_by=officer_id,
                                applied_by=officer_id,
                                progress_notes=notes if notes else None,
                                # A completed requirement being restated keeps
                                # its status; only a fresh credit starts one.
                                mark_in_progress=not has_credit
                                and progress.status
                                in (
                                    RequirementProgressStatus.NOT_STARTED,
                                    RequirementProgressStatus.IN_PROGRESS,
                                ),
                                restate=True,
                                keep_enrollment_completion=(
                                    str(progress.id) in restored
                                ),
                            )
                        )
                    else:
                        update_data = RequirementProgressUpdate(
                            status="in_progress",
                            progress_value=new_value,
                            progress_notes=notes if notes else None,
                        )
                        updated_progress, error = (
                            await program_service.update_requirement_progress(
                                progress_id=progress.id,
                                organization_id=organization_id,
                                updates=update_data,
                                verified_by=officer_id,
                            )
                        )

                    if updated_progress and not error:
                        entry = {
                            "requirement_progress_id": str(progress.id),
                            "value_added": value_to_add,
                        }
                        if call_type_detail:
                            entry["call_types_matched"] = call_type_detail[
                                "matched_types"
                            ]
                        requirements_progressed.append(entry)

        if source_id and credited_units:
            # Whatever this report credited and no longer feeds comes back off.
            await program_service.reverse_credits_for_source_except(
                organization_id=organization_id,
                source_id=str(source_id),
                keep_progress_ids=keep_progress_ids,
                source_type=ProgressCreditSource.SHIFT_REPORT,
                verified_by=officer_id,
            )

        return preserved_entries + requirements_progressed

    async def get_report(
        self,
        report_id: str,
        organization_id: UUID | str | None = None,
    ) -> Optional[ShiftCompletionReport]:
        """Get a single shift completion report.

        Pass ``organization_id`` to scope the fetch to the caller's org — the
        getter is otherwise unscoped and safe only because callers re-check org
        afterward, which is an IDOR waiting for a forgetful caller (EC-9).
        """
        query = select(ShiftCompletionReport).where(
            ShiftCompletionReport.id == report_id
        )
        if organization_id is not None:
            query = query.where(
                ShiftCompletionReport.organization_id == str(organization_id)
            )
        result = await self.db.execute(query)
        report: Optional[ShiftCompletionReport] = result.scalar_one_or_none()
        if report is not None:
            if organization_id is not None:
                await self._attach_shift_labels([report], organization_id)
            else:
                # Unscoped callers re-check org themselves; without an org we
                # cannot resolve the label safely, so leave it empty rather
                # than reaching across tenants for it.
                report.shift_label = None
                report.shift_start_time = None
        return report

    async def _lock_report_for_release(
        self, report_id: str, organization_id: UUID | str
    ) -> Optional[ShiftCompletionReport]:
        """Lock the organization, then the report, before a status change.

        Approving a report runs its deferred training progress once, on the
        transition to released. Read unlocked, two approvals of one report (a
        double click, two reviewers in batch review, a double submit with
        review off) both saw it unreleased and both ran the progress, so a
        competency could rise twice. The second now waits and reads the
        report as released.

        Organization first, then the report: the order
        ``_reject_deleting_a_used_call_type`` takes them in, and the one
        ``update_report`` keeps for its call-type check. A report-first lock
        deadlocked against a call-type deletion.
        """
        await ShiftEligibilityService(self.db)._get_org(
            str(organization_id), for_update=True
        )
        result = await self.db.execute(
            select(ShiftCompletionReport)
            .where(
                ShiftCompletionReport.id == report_id,
                ShiftCompletionReport.organization_id == str(organization_id),
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        report: Optional[ShiftCompletionReport] = result.scalar_one_or_none()
        return report

    async def update_report(
        self,
        report_id: str,
        organization_id: UUID | str,
        officer_id: str,
        updates: dict,
        manages_training: bool = False,
    ) -> Optional[ShiftCompletionReport]:
        """Update a shift completion report and optionally submit a draft.

        When review_status transitions away from 'draft', training
        pipeline progress is triggered with the final report data. A change
        to a report already submitted sends it back to review (EC-17).
        """
        UPDATABLE_FIELDS = {
            "hours_on_shift",
            "calls_responded",
            "call_types",
            "performance_rating",
            "areas_of_strength",
            "areas_for_improvement",
            "officer_narrative",
            "skills_observed",
            "tasks_performed",
            "enrollment_id",
            "review_status",
        }

        report = await self.get_report(report_id, organization_id)
        if not report:
            return None
        # Only a status change can release the report and run its progress,
        # so an ordinary edit still takes no lock here. Re-read under the lock
        # (the same object, refreshed) after the plain read, not before it:
        # that read answers from the transaction's snapshot. The config is
        # read before the lock: a department's first read creates its row and
        # commits, which would release the lock half way through this update.
        review_config = None
        if updates.get("review_status") is not None:
            review_config = await TrainingModuleConfigService(self.db).get_config(
                organization_id
            )
            if await self._lock_report_for_release(report_id, organization_id) is None:
                return None
        if report.organization_id != str(organization_id):
            raise ValueError("Report not found in this organization")
        # A draft whose filing officer's account was permanently deleted has
        # nobody left who could finish it, so a training manager may; anyone
        # else's draft stays theirs.
        orphaned_for_manager = report.officer_id is None and manages_training
        if report.officer_id != officer_id and not orphaned_for_manager:
            raise ValueError("Only the filing officer can update this report")
        # Before the draft-regression check, which skips a None review_status
        # and would let it reach the column.
        reject_null_for_required(
            report, {f: v for f, v in updates.items() if f in UPDATABLE_FIELDS}
        )

        was_draft = report.review_status == "draft"
        was_released = report.review_status == "approved"

        # Prevent regression to draft once pipeline has run
        new_status = updates.get("review_status")
        if new_status == "draft" and not was_draft:
            raise ValueError("Cannot revert to draft after submission")
        # Once submitted, a report's status changes only through review.
        # Letting the filing officer set it would let them approve their own
        # report past a required review, clear a reviewer's flag, or cycle an
        # approved report back through approval and re-run its sign-offs.
        if new_status is not None and new_status != report.review_status:
            if not was_draft:
                raise ValueError(
                    "A submitted report's status is changed through review, "
                    "not by its filing officer"
                )
            # Submitting a draft: the department's review setting decides where
            # the report goes, exactly as create and submit-all decide it. The
            # client's choice of pending_review vs approved is not trusted.
            config = review_config or await TrainingModuleConfigService(
                self.db
            ).get_config(organization_id)
            updates = {
                **updates,
                "review_status": (
                    "pending_review" if config.report_review_required else "approved"
                ),
            }

        # Captured before the write: the marker turns on whether the stored
        # values are still the ones the marker describes.
        previous_call_types = list(getattr(report, "call_types", None) or [])
        call_types_changing = (
            "call_types" in updates
            and list(updates["call_types"] or []) != previous_call_types
        )

        # Decided BEFORE the setattr loop below touches `report` at all.
        # `_edit_preserves_org_slugs` only reads `report.data_sources`
        # (never mutated by that loop — `data_sources` isn't in
        # UPDATABLE_FIELDS) and the *new* `call_types` value already in
        # hand, so it needs nothing the loop would produce. Deciding first
        # keeps its one lock acquisition (when it reaches that far) as the
        # first write-intent operation this transaction takes: `setattr`ing
        # `report.call_types` dirties the ORM object, and SQLAlchemy's
        # autoflush would otherwise flush — and row-lock — the report on
        # the very next query this session issues, including the
        # organization lock taken below. That would have this transaction
        # acquire report-then-organization, the reverse of
        # `_reject_deleting_a_used_call_type`'s organization-then-report
        # order, and a concurrent ordinary report edit and call-type
        # deletion could deadlock each other (Codex review — a real
        # deadlock, not merely a race).
        if "tasks_performed" in updates:
            await self._assert_task_checks_in_org(
                updates["tasks_performed"], organization_id
            )

        preserves_org_slugs = (
            await self._edit_preserves_org_slugs(report, updates["call_types"])
            if call_types_changing
            else None
        )

        # EC-17: compared before the write. The report form resubmits every
        # field whatever was edited, so presence in `updates` is not a change.
        changed_fields = (
            set()
            if was_draft
            else {
                field
                for field, value in updates.items()
                if field in UPDATABLE_FIELDS
                and field != "review_status"
                and getattr(report, field) != value
            }
        )
        content_changed = bool(changed_fields)
        hours_before = report.hours_on_shift

        for field, value in updates.items():
            if field in UPDATABLE_FIELDS:
                setattr(report, field, value)

        # An officer editing the auto-populated list is usually typing readable
        # names, not org slugs, so the provenance recorded at creation no
        # longer describes what is stored. Cleared rather than reassigned:
        # what they typed is their own wording, and leaving the `org_calls`
        # marker would let a later rename rewrite it and let it lock a type
        # from deletion.
        #
        # Only on a real change. The report form resubmits `call_types`
        # whatever was edited, so clearing on presence alone dropped the
        # marker when an officer saved a narrative tweak — and those values
        # are still the slugs the marker describes.
        #
        # And only when the edit actually broke the claim. The draft editor
        # now offers this department's own types on a report that carries
        # slugs, so an edit there yields slugs again and the marker still
        # describes what is stored — clearing it would cost that report its
        # labels and its standing as a reason not to delete a type, for an
        # edit that changed neither.
        if call_types_changing and not preserves_org_slugs:
            sources = copy.deepcopy(report.data_sources or {})
            if sources.pop("call_types", None) is not None:
                report.data_sources = sources or None

        # The same for the hours: a corrected figure is no longer attendance's.
        if "hours_on_shift" in updates and updates["hours_on_shift"] != hours_before:
            sources = copy.deepcopy(report.data_sources or {})
            if sources.pop("hours_on_shift", None) is not None:
                report.data_sources = sources or None

        if content_changed:
            await self._return_edited_report_to_review(report, organization_id)
        if "skills_observed" in changed_fields:
            await self._drop_unlisted_pending_signoffs(report)

        # Training credit is earned only when an officer releases the report.
        # Pending review is still provisional and may be flagged or corrected.
        if not was_released and report.review_status == "approved":
            await self._trigger_deferred_progress(report, officer_id)
        elif (
            was_released
            and report.review_status == "approved"
            and changed_fields & CREDIT_INPUT_FIELDS
        ):
            # Owner decision 2026-11-01: where review is off the edited report
            # stays released, so its credit is restated now rather than waiting
            # for a re-approval that will never come. Same calculation as the
            # approval path; the ledger keeps it to one credit per requirement.
            report.credit_restatement = await self._restate_credit(report, officer_id)

        await self.db.commit()
        await self.db.refresh(report)
        await self._sync_evaluation_credit(report, organization_id)
        if was_draft and report.review_status == "approved":
            await self._announce_release(organization_id, report)
        return report

    async def _restate_credit(
        self, report: ShiftCompletionReport, officer_id: Optional[str]
    ) -> Optional[dict]:
        """Restate an approved report's credit; return what moved, for audit.

        None when nothing moved (an edit to the hours of a trainee with no
        hours requirement, say), so the audit records only real changes.
        """
        report_id = str(report.id)

        async def skill_ids() -> set:
            return {
                str(c.skill_evaluation_id)
                for c in await self._report_checkoffs(
                    report.organization_id, report.trainee_id, report_id
                )
            }

        before = await self._report_credit_units(report_id)
        skills_before = await skill_ids()
        await self._trigger_deferred_progress(report, officer_id, restate=True)
        after = await self._report_credit_units(report_id)
        skills_after = await skill_ids()
        credits = [
            {
                "requirement_progress_id": progress_id,
                "units_before": before.get(progress_id, 0.0),
                "units_after": after.get(progress_id, 0.0),
            }
            for progress_id in sorted(set(before) | set(after))
            if before.get(progress_id) != after.get(progress_id)
        ]
        removed = sorted(skills_before - skills_after)
        added = sorted(skills_after - skills_before)
        if not (credits or removed or added):
            return None
        return {
            "credits": credits,
            "skill_signoffs_added": added,
            "skill_signoffs_removed": removed,
        }

    async def _report_credit_units(self, report_id: str) -> Dict[str, float]:
        """``{progress_id: units}`` this report holds on the credit ledger."""
        rows = await self.db.execute(
            select(
                RequirementProgressCredit.progress_id,
                RequirementProgressCredit.units,
            ).where(
                RequirementProgressCredit.source_type
                == ProgressCreditSource.SHIFT_REPORT,
                RequirementProgressCredit.source_id == report_id,
            )
        )
        return {str(pid): float(units or 0) for pid, units in rows.all()}

    async def _sync_evaluation_credit(
        self, report: ShiftCompletionReport, organization_id: UUID | str
    ) -> None:
        """Follow a review-state change through to the shift's evaluations.

        Under required review an evaluation is visible, and so credited, only
        while this report is approved. Run after the report is committed, and
        the report is refreshed afterwards because a ledger conflict inside
        the sync rolls back and expires the session's rows.
        """
        if not report.shift_id:
            return
        # Imported here: shift_evaluation_service imports this module.
        from app.services.shift_evaluation_service import ShiftEvaluationService

        await ShiftEvaluationService(self.db).sync_credit_for_shift_member(
            report.shift_id, report.trainee_id, organization_id
        )
        await self.db.refresh(report)

    async def _return_edited_report_to_review(
        self, report: ShiftCompletionReport, organization_id: UUID | str
    ) -> None:
        """Send a submitted report its filing officer has changed back to review.

        EC-17, owner decision 2026-10-27: an edit to a reviewed report must not
        stand on the earlier approval. A flagged report goes back to the
        reviewer once revised. An approved one goes back only where the
        department requires review; one that does not would leave the report
        hidden from the trainee in a queue nobody works. The reviewer and review
        date are cleared because they vouched for the earlier text, and the
        printed report names them; the reviewer's notes stay, since a flag's
        reason is what the revision answers.

        Training credit is unaffected: it is keyed on the report, so approving
        it again does not credit the trainee twice.
        """
        if report.review_status == "flagged":
            return_it = True
        elif report.review_status == "approved":
            config = await TrainingModuleConfigService(self.db).get_config(
                organization_id
            )
            return_it = config.report_review_required
        else:
            return_it = False
        if not return_it:
            return
        report.review_status = "pending_review"
        report.reviewed_by = None
        report.reviewed_at = None

    async def _trigger_deferred_progress(
        self,
        report: ShiftCompletionReport,
        officer_id: Optional[str],
        restate: bool = False,
    ) -> None:
        """Trigger training progress deferred until a report is approved.

        ``officer_id`` is None when the filing officer's account was
        permanently deleted before the report was approved. The trainee is
        still credited; the checkoffs and progress simply carry no evaluator,
        the same state SET NULL leaves on records approved earlier.

        The one credit calculation for a shift report, run on every approval
        and — where review is off — on every edit of an approved report
        (``restate``). Requirement credit is always restated against the
        ledger (see ``_update_requirement_progress``), so a re-approval after
        an EC-17 return to review carries the edited figures too; ``restate``
        additionally removes sign-offs for skills the report no longer lists.
        """
        org_id = UUID(report.organization_id)
        officer_uuid = UUID(officer_id) if officer_id else None

        matched_skill_ids = await self._create_skill_checkoffs(
            organization_id=org_id,
            trainee_id=report.trainee_id,
            officer_id=officer_uuid,
            skills_observed=report.skills_observed,
            shift_id=report.shift_id,
            report_id=str(report.id),
            restate=restate,
        )

        requirements_progressed = await self._update_requirement_progress(
            organization_id=org_id,
            trainee_id=report.trainee_id,
            hours_on_shift=report.hours_on_shift,
            calls_responded=report.calls_responded or 0,
            call_types=report.call_types,
            enrollment_id=report.enrollment_id,
            officer_id=officer_uuid,
            matched_skill_ids=matched_skill_ids,
            source_id=str(report.id),
            prior_entries=report.requirements_progressed,
            restored_progress=self._credit_a_flag_withdrew(report),
        )
        if requirements_progressed or report.requirements_progressed:
            report.requirements_progressed = requirements_progressed or None

    @staticmethod
    def _credit_a_flag_withdrew(
        report: ShiftCompletionReport,
    ) -> Dict[str, datetime]:
        """Progress ids flagging took credit off since the last approval, and
        when it did."""
        history = [e for e in (report.review_history or []) if isinstance(e, dict)]
        # review_report records its decision before it credits, so the last
        # entry is the approval being carried out.
        if history and history[-1].get("status") == "approved":
            history.pop()
        withdrawn: Dict[str, datetime] = {}
        for entry in reversed(history):
            if entry.get("status") == "approved":
                break
            for progress_id in entry.get("credit_withdrawn") or []:
                withdrawn[str(progress_id)] = datetime.fromisoformat(entry["timestamp"])
        return withdrawn

    async def _drop_unlisted_pending_signoffs(
        self, report: ShiftCompletionReport
    ) -> None:
        """Remove sign-offs still waiting for a skill the report no longer lists.

        Otherwise a named evaluator could confirm, and raise the trainee's
        competency on, a skill the filing officer has withdrawn. Decided
        sign-offs stay: they are somebody's answer.
        """
        listed = await self._resolve_skill_evaluations(
            report.organization_id,
            self._skill_names(self._demonstrated(report.skills_observed)),
        )
        await self._remove_stale_report_checkoffs(
            report.organization_id,
            str(report.trainee_id),
            str(report.id),
            set(listed.values()),
            pending_only=True,
        )

    async def shift_unit_labels(
        self, shift_ids: set[str], organization_id: UUID | str
    ) -> Dict[str, Optional[str]]:
        """Each shift's apparatus label, keyed by shift id (None when it has none).

        The shift report's own naming, shared with shift evaluations so the two
        screens call a unit the same thing.
        """
        if not shift_ids:
            return {}
        shifts_by_id, labels = await self._shift_unit_labels(shift_ids, organization_id)
        return {
            shift_id: (labels.get(str(apparatus_id)) if apparatus_id else None)
            for shift_id, (apparatus_id, _start) in shifts_by_id.items()
        }

    async def _shift_unit_labels(
        self, shift_ids: set[str], organization_id: UUID | str
    ) -> tuple[Dict[str, tuple], Dict[str, str]]:
        """``({shift_id: (apparatus_id, start_time)}, {apparatus_id: label})``."""
        # Org-scoped even though the ids came from org-scoped reports: a
        # by-id fetch on a client-influenced id is scoped by default here.
        shift_rows = await self.db.execute(
            select(Shift.id, Shift.apparatus_id, Shift.start_time).where(
                Shift.id.in_(shift_ids),
                Shift.organization_id == str(organization_id),
            )
        )
        shifts_by_id = {
            str(row.id): (row.apparatus_id, row.start_time) for row in shift_rows
        }
        apparatus_ids = {a for a, _ in shifts_by_id.values() if a}
        labels: Dict[str, str] = {}
        if apparatus_ids:
            apparatus_rows = await self.db.execute(
                select(
                    Apparatus.id,
                    Apparatus.unit_number,
                    Apparatus.name,
                ).where(
                    Apparatus.id.in_(apparatus_ids),
                    Apparatus.organization_id == str(organization_id),
                )
            )
            for row in apparatus_rows:
                parts = [p for p in (row.unit_number, row.name) if p]
                labels[str(row.id)] = " — ".join(parts)

        # `shift.apparatus_id` predates its foreign key and may reference the
        # onboarding-era basic_apparatus table instead of a full Apparatus
        # record. Ids the Apparatus query did not claim are retried there, so
        # a department still on basic apparatus gets its labels too. Apparatus
        # wins when both tables somehow hold an id — the same priority
        # app/utils/apparatus_ref.py resolves by.
        missing_ids = {a for a in apparatus_ids if str(a) not in labels}
        if missing_ids:
            basic_rows = await self.db.execute(
                select(
                    BasicApparatus.id,
                    BasicApparatus.unit_number,
                    BasicApparatus.name,
                ).where(
                    BasicApparatus.id.in_(missing_ids),
                    BasicApparatus.organization_id == str(organization_id),
                )
            )
            for row in basic_rows:
                parts = [p for p in (row.unit_number, row.name) if p]
                labels[str(row.id)] = " — ".join(parts)

        return shifts_by_id, labels

    async def _attach_shift_labels(
        self,
        reports: List[ShiftCompletionReport],
        organization_id: UUID | str,
    ) -> List[ShiftCompletionReport]:
        """Say which shift each report covers.

        A report carried a person and a date and nothing else, so two reports
        filed on one day were told apart by author alone — a reader could not
        see which truck, or which of a day and night pair, either was about.
        Two transient attributes, not columns: the response schema reads them
        via `from_attributes` and nothing persists them.

        - ``shift_label`` names the apparatus, and is None for a shift that has
          none (an event or a detail).
        - ``shift_start_time`` is the shift's start, in UTC like every other
          datetime the API returns. The frontend renders it in the department's
          timezone; formatting a time here would mean picking a zone in the
          service layer. It is what tells a day shift from a night one on the
          same apparatus and date, so it is sent even when the label is None.

        Batched into two queries rather than a relationship: an eager
        `Shift -> Apparatus` chain hanging off this model would load on every
        query that touches a report, and a lazy one raises MissingGreenlet the
        moment a response model reads it.
        """
        for report in reports:
            report.shift_label = None
            report.shift_start_time = None
        shift_ids = {r.shift_id for r in reports if r.shift_id}
        if not shift_ids:
            return reports
        shifts_by_id, labels = await self._shift_unit_labels(shift_ids, organization_id)

        for report in reports:
            if not report.shift_id:
                continue
            found = shifts_by_id.get(str(report.shift_id))
            if not found:
                continue
            apparatus_id, start_time = found
            report.shift_start_time = start_time
            if apparatus_id:
                report.shift_label = labels.get(str(apparatus_id))
        return reports

    async def get_reports_for_trainee(
        self,
        organization_id: UUID | str,
        trainee_id: str,
        start_date: Optional[date] = None,
        end_date: Optional[date] = None,
        limit: int = 50,
        released_only: bool = False,
        scope: Optional[BoundShiftScope] = None,
    ) -> List[ShiftCompletionReport]:
        """Get shift completion reports for a specific trainee."""
        query = (
            select(ShiftCompletionReport)
            .where(
                ShiftCompletionReport.organization_id == str(organization_id),
                ShiftCompletionReport.trainee_id == trainee_id,
            )
            .order_by(ShiftCompletionReport.shift_date.desc())
            .limit(limit)
        )
        if start_date:
            query = query.where(ShiftCompletionReport.shift_date >= start_date)
        if end_date:
            query = query.where(ShiftCompletionReport.shift_date <= end_date)
        if released_only:
            query = query.where(ShiftCompletionReport.review_status == "approved")
        if scope is not None:
            query = query.where(scope.report_criterion())

        result = await self.db.execute(query)
        return await self._attach_shift_labels(
            list(result.scalars().all()), organization_id
        )

    async def get_reports_by_officer(
        self,
        organization_id: UUID | str,
        officer_id: str,
        limit: int = 50,
        scope: Optional[BoundShiftScope] = None,
    ) -> List[ShiftCompletionReport]:
        """Get shift completion reports filed by a specific officer."""
        query = (
            select(ShiftCompletionReport)
            .where(
                ShiftCompletionReport.organization_id == str(organization_id),
                ShiftCompletionReport.officer_id == officer_id,
            )
            .order_by(ShiftCompletionReport.shift_date.desc())
            .limit(limit)
        )
        if scope is not None:
            query = query.where(scope.report_criterion())
        result = await self.db.execute(query)
        return await self._attach_shift_labels(
            list(result.scalars().all()), organization_id
        )

    async def get_all_reports(
        self,
        organization_id: UUID | str,
        trainee_id: Optional[str] = None,
        officer_id: Optional[str] = None,
        start_date: Optional[date] = None,
        end_date: Optional[date] = None,
        limit: int = 100,
        offset: int = 0,
    ) -> List[ShiftCompletionReport]:
        """Get all shift completion reports for the organization."""
        query = (
            select(ShiftCompletionReport)
            .where(ShiftCompletionReport.organization_id == str(organization_id))
            .order_by(ShiftCompletionReport.shift_date.desc())
            .limit(limit)
            .offset(offset)
        )
        if trainee_id:
            query = query.where(ShiftCompletionReport.trainee_id == trainee_id)
        if officer_id:
            query = query.where(ShiftCompletionReport.officer_id == officer_id)
        if start_date:
            query = query.where(ShiftCompletionReport.shift_date >= start_date)
        if end_date:
            query = query.where(ShiftCompletionReport.shift_date <= end_date)

        result = await self.db.execute(query)
        return await self._attach_shift_labels(
            list(result.scalars().all()), organization_id
        )

    async def acknowledge_report(
        self,
        report_id: str,
        trainee_id: str,
        organization_id: UUID | str,
        trainee_comments: Optional[str] = None,
    ) -> Optional[ShiftCompletionReport]:
        """Trainee acknowledges a shift completion report."""
        report = await self.get_report(report_id, organization_id)
        if (
            not report
            or report.trainee_id != trainee_id
            or report.organization_id != str(organization_id)
            or report.review_status != "approved"
        ):
            return None

        report.trainee_acknowledged = True
        report.trainee_acknowledged_at = datetime.now(timezone.utc)
        if trainee_comments:
            report.trainee_comments = trainee_comments

        await self.db.commit()
        await self.db.refresh(report)
        return report

    async def get_reports_by_status(
        self,
        organization_id: UUID | str,
        review_status: str,
        scope: Optional[BoundShiftScope] = None,
    ) -> List[ShiftCompletionReport]:
        """Get reports filtered by review status."""
        query = (
            select(ShiftCompletionReport)
            .where(
                ShiftCompletionReport.organization_id == str(organization_id),
                ShiftCompletionReport.review_status == review_status,
            )
            .order_by(ShiftCompletionReport.shift_date.desc())
        )
        if scope is not None:
            query = query.where(scope.report_criterion())
        result = await self.db.execute(query)
        return await self._attach_shift_labels(
            list(result.scalars().all()), organization_id
        )

    async def review_report(
        self,
        report_id: str,
        organization_id: UUID | str,
        reviewer_id: str,
        review_status: str,
        reviewer_notes: Optional[str] = None,
        redact_fields: Optional[List[str]] = None,
        reviewer_name: Optional[str] = None,
    ) -> Optional[ShiftCompletionReport]:
        """Review a shift completion report: approve, flag, or redact fields.

        Training pipeline progress is triggered only when the report is
        approved and released to the trainee.
        """
        report = await self.get_report(report_id, organization_id)
        if not report or report.organization_id != str(organization_id):
            return None
        # After the plain read, which answers from the snapshot: the locking
        # re-read refreshes this same object.
        if await self._lock_report_for_release(report_id, organization_id) is None:
            return None

        was_released = report.review_status == "approved"

        # Redact specified fields before approving (clear sensitive content).
        # Only when approving: a flagged report goes back to its officer to
        # revise, who needs the words the reviewer's comment is about.
        REDACTABLE_FIELDS = {
            "performance_rating",
            "areas_of_strength",
            "areas_for_improvement",
            "officer_narrative",
            "skills_observed",
        }
        if redact_fields and review_status == "approved":
            for field in redact_fields:
                if field in REDACTABLE_FIELDS and hasattr(report, field):
                    setattr(report, field, None)
            if "skills_observed" in redact_fields:
                await self._drop_unlisted_pending_signoffs(report)

        now = datetime.now(timezone.utc)
        report.review_status = review_status
        report.reviewed_by = reviewer_id
        report.reviewed_at = now
        if reviewer_notes:
            report.reviewer_notes = reviewer_notes

        history_entry: Dict[str, Any] = {
            "status": review_status,
            "reviewer_id": reviewer_id,
            "reviewer_name": reviewer_name,
            "notes": reviewer_notes,
            "timestamp": now.isoformat(),
        }
        if was_released and review_status == "flagged":
            # What the next approval has to give back, complete or not.
            withdrawn = await self._report_credit_units(str(report.id))
            history_entry["credit_withdrawn"] = sorted(withdrawn)
        existing_history = copy.deepcopy(report.review_history or [])
        existing_history.append(history_entry)
        report.review_history = existing_history

        # Pending review is provisional: do not credit requirements until the
        # reviewer approves the report and releases it to the trainee.
        if not was_released and review_status == "approved":
            await self._trigger_deferred_progress(
                report,
                # The filing officer observed the work. The reviewer merely
                # authorizes release and must not become its evaluator — not
                # even when the officer's account has since been deleted.
                str(report.officer_id) if report.officer_id else None,
            )
        elif was_released and review_status == "flagged":
            # Owner decision 2026-12-15 (SCH2-44): flagging takes back the
            # credit the approval released, and approving it again restores
            # it. The sign-offs stay on file: they credit nothing by
            # themselves, and keeping them is what stops the next approval
            # raising the trainee's competency a second time.
            from app.services.training_program_service import (
                TrainingProgramService,
            )

            await TrainingProgramService(self.db).reverse_credits_for_source(
                organization_id,
                str(report.id),
                source_type=ProgressCreditSource.SHIFT_REPORT,
                verified_by=reviewer_id,
            )
            report.requirements_progressed = None

        await self.db.commit()
        await self.db.refresh(report)
        await self._sync_evaluation_credit(report, organization_id)

        if review_status == "approved" and not was_released:
            await self._announce_release(
                organization_id, report, released_by=str(reviewer_id)
            )

        if review_status == "flagged" and report.officer_id:
            flag_msg = (
                f"Your shift report for {report.shift_date}"
                f" has been flagged for revision."
            )
            if reviewer_notes:
                flag_msg += f" Reviewer comment: {reviewer_notes}"
            await self._send_notification(
                organization_id=organization_id,
                recipient_id=str(report.officer_id),
                subject="Shift report flagged for revision",
                message=flag_msg,
                action_url=f"/scheduling?tab=shift-reports&report={report.id}",
            )

        return report

    async def get_trainee_stats(
        self,
        organization_id: UUID | str,
        trainee_id: str,
        start_date: Optional[date] = None,
        end_date: Optional[date] = None,
        released_only: bool = False,
    ) -> dict:
        """Get aggregate stats for a trainee's shift completion reports."""
        base_filter = [
            ShiftCompletionReport.organization_id == str(organization_id),
            ShiftCompletionReport.trainee_id == trainee_id,
            ShiftCompletionReport.review_status != "draft",
        ]
        if released_only:
            base_filter[-1] = ShiftCompletionReport.review_status == "approved"
        if start_date:
            base_filter.append(ShiftCompletionReport.shift_date >= start_date)
        if end_date:
            base_filter.append(ShiftCompletionReport.shift_date <= end_date)

        result = await self.db.execute(
            select(
                func.count(ShiftCompletionReport.id).label("total_reports"),
                func.sum(ShiftCompletionReport.hours_on_shift).label("total_hours"),
                func.sum(ShiftCompletionReport.calls_responded).label("total_calls"),
                func.avg(ShiftCompletionReport.performance_rating).label("avg_rating"),
                func.count(ShiftCompletionReport.performance_rating).label(
                    "rated_reports"
                ),
            ).where(*base_filter)
        )
        row = result.one()

        # Monthly breakdown for trend display
        monthly_result = await self.db.execute(
            select(
                func.date_format(ShiftCompletionReport.shift_date, "%Y-%m").label(
                    "month"
                ),
                func.count(ShiftCompletionReport.id).label("reports"),
                func.sum(ShiftCompletionReport.hours_on_shift).label("hours"),
                func.sum(ShiftCompletionReport.calls_responded).label("calls"),
            )
            .where(*base_filter)
            .group_by("month")
            # Newest first so LIMIT keeps the latest twelve, then reversed for
            # display — as in get_officer_analytics. Ascending kept a trainee's
            # *first* twelve months once they had thirteen.
            .order_by(desc("month"))
            .limit(12)
        )
        monthly = [
            {
                "month": r.month,
                "reports": r.reports or 0,
                "hours": float(r.hours or 0),
                "calls": int(r.calls or 0),
            }
            for r in reversed(monthly_result.all())
        ]

        return {
            "total_reports": row.total_reports or 0,
            "total_hours": float(row.total_hours or 0),
            "total_calls": int(row.total_calls or 0),
            "avg_rating": (
                round(float(row.avg_rating or 0), 1) if row.avg_rating else None
            ),
            "rated_reports": int(row.rated_reports or 0),
            "monthly": monthly,
        }

    async def get_officer_analytics(
        self,
        organization_id: UUID | str,
        officer_id: Optional[str] = None,
    ) -> dict:
        """Shift report analytics: aggregate totals, per-trainee summary,
        report status counts, and monthly trend data.

        With ``officer_id`` every figure covers only the reports that officer
        filed — the "Written by me" summary. Without it the figures are
        department-wide, which the endpoint serves only to holders of
        ``training.view_analytics``.
        """
        org_filter = [
            ShiftCompletionReport.organization_id == str(organization_id),
        ]
        if officer_id is not None:
            org_filter.append(ShiftCompletionReport.officer_id == str(officer_id))

        # Aggregate totals (exclude drafts from counts)
        active_filter = org_filter + [
            ShiftCompletionReport.review_status != "draft",
        ]
        totals_result = await self.db.execute(
            select(
                func.count(ShiftCompletionReport.id).label("total_reports"),
                func.sum(ShiftCompletionReport.hours_on_shift).label("total_hours"),
                func.sum(ShiftCompletionReport.calls_responded).label("total_calls"),
                func.avg(ShiftCompletionReport.performance_rating).label("avg_rating"),
            ).where(*active_filter)
        )
        totals = totals_result.one()

        # Status breakdown (including drafts)
        status_result = await self.db.execute(
            select(
                ShiftCompletionReport.review_status,
                func.count(ShiftCompletionReport.id).label("count"),
            )
            .where(*org_filter)
            .group_by(ShiftCompletionReport.review_status)
        )
        status_counts = {r.review_status: r.count for r in status_result.all()}

        # Per-trainee summary
        from app.models.user import User

        trainee_result = await self.db.execute(
            select(
                ShiftCompletionReport.trainee_id,
                User.first_name,
                User.last_name,
                User.preferred_name,
                func.count(ShiftCompletionReport.id).label("reports"),
                func.sum(ShiftCompletionReport.hours_on_shift).label("hours"),
                func.sum(ShiftCompletionReport.calls_responded).label("calls"),
                func.avg(ShiftCompletionReport.performance_rating).label("avg_rating"),
            )
            .join(
                User,
                User.id == ShiftCompletionReport.trainee_id,
            )
            .where(*active_filter)
            .group_by(
                ShiftCompletionReport.trainee_id,
                User.first_name,
                User.last_name,
                User.preferred_name,
            )
            .order_by(func.sum(ShiftCompletionReport.hours_on_shift).desc())
        )
        trainees = [
            {
                "trainee_id": r.trainee_id,
                "name": format_display_name(r.first_name, r.last_name, r.preferred_name)
                or "Unknown",
                "reports": r.reports or 0,
                "hours": float(r.hours or 0),
                "calls": int(r.calls or 0),
                "avg_rating": (round(float(r.avg_rating), 1) if r.avg_rating else None),
            }
            for r in trainee_result.all()
        ]

        # Monthly trend (last 6 months)
        monthly_result = await self.db.execute(
            select(
                func.date_format(ShiftCompletionReport.shift_date, "%Y-%m").label(
                    "month"
                ),
                func.count(ShiftCompletionReport.id).label("reports"),
                func.sum(ShiftCompletionReport.hours_on_shift).label("hours"),
            )
            .where(*active_filter)
            .group_by("month")
            # Newest first so LIMIT keeps the latest six; ascending kept the
            # department's *first* six months for ever once it had seven.
            .order_by(desc("month"))
            .limit(6)
        )
        monthly = [
            {
                "month": r.month,
                "reports": r.reports or 0,
                "hours": float(r.hours or 0),
            }
            for r in reversed(monthly_result.all())
        ]

        return {
            "total_reports": totals.total_reports or 0,
            "total_hours": float(totals.total_hours or 0),
            "total_calls": int(totals.total_calls or 0),
            "avg_rating": (
                round(float(totals.avg_rating or 0), 1) if totals.avg_rating else None
            ),
            "status_counts": status_counts,
            "trainees": trainees,
            "monthly": monthly,
        }
