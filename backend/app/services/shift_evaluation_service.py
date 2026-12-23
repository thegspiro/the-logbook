"""
Shift evaluation service

Who must be evaluated after a shift, on which form, and saving what the shift
officer fills in.

Who is evaluated (decided per shift, from the shift's crew):

- A member enrolled in an active training program whose program names an
  evaluation form is evaluated on that form, one evaluation per program. When
  the department lets one evaluation count for several programs, a member in
  more than one gets a single evaluation, and the officer picks the form when
  the programs use different ones.
- Otherwise, when the department has a general form switched to optional or
  required, a member who sat in one of that form's evaluated seats gets it.

Close-out (``SchedulingService.finalize_shift``) refuses while a required
evaluation is not submitted, whatever the "require officer shift completion
report" setting says: attaching a form to a program is the department's
opt-in. A department with no form attached sees no change.

The member sees a submitted evaluation on the same terms as their shift
report: at once, unless the department requires report review, in which case
once the report for that shift is approved.

Program credit (evaluated shifts, transports, refusals) lands when the member
can see the evaluation and follows it from then on: an edit restates the
credit, and anything that hides the evaluation again takes it back. Each
credit is keyed on the evaluation in the requirement credit ledger, so
re-running the sync never counts an evaluation twice (Pitfall #36).
"""

import copy
from dataclasses import dataclass, field
from datetime import date, datetime, timezone
from typing import Any, Optional
from uuid import UUID

from loguru import logger
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.external_shift_hours import (
    ExternalAgency,
    ExternalApparatus,
    ExternalShiftHours,
    ExternalShiftHoursStatus,
)
from app.models.shift_evaluation import (
    COMBINED_SCOPE,
    DEFAULT_GENERAL_EVALUATION_MODE,
    EXTERNAL_OCCASION,
    GENERAL_SCOPE,
    SHIFT_OCCASION,
    ShiftEvaluation,
    ShiftEvaluationLink,
    ShiftEvaluationTemplate,
    ShiftEvaluationVersion,
)
from app.models.training import (
    WORKING_ASSIGNMENT_STATUSES,
    EnrollmentStatus,
    ProgramEnrollment,
    ProgramRequirement,
    ProgressCreditSource,
    RequirementProgress,
    RequirementProgressCredit,
    RequirementProgressStatus,
    Shift,
    ShiftAssignment,
    ShiftCompletionReport,
    TrainingModuleConfig,
    TrainingProgram,
    TrainingRequirement,
)
from app.models.user import User
from app.schemas.shift_evaluation import (
    EvaluationItemResponse,
    ShiftEvaluationChange,
    ShiftEvaluationDetail,
    ShiftEvaluationDifference,
    ShiftEvaluationForm,
    ShiftEvaluationRequirement,
    ShiftEvaluationRoster,
    ShiftEvaluationSave,
    ShiftEvaluationSummary,
    TemplateOption,
)
from app.schemas.training_program import RequirementProgressUpdate
from app.services.shift_evaluation_rules import (
    CREDITED_TYPES,
    EVALUATION_REQUIREMENT_TARGETS,
    credit_units,
    evaluation_visible,
)
from app.services.training_program_service import TrainingProgramService
from app.utils.org_timezone import local_date, resolve_scheduling_timezone
from app.utils.positions import canonical_position

# The template fields an evaluation keeps a copy of.
_SNAPSHOT_FIELDS = (
    "name",
    "scale",
    "allow_not_applicable",
    "not_applicable_label",
    "comment_required_at_or_below",
    "header_fields",
    "statistics",
    "sections",
    "closing_comments_label",
    "closing_comments_hint",
)


# Logged outside shifts that call for an evaluation: counted ones, and ones
# awaiting an officer's approval. A rejected one calls for none.
_EVALUATED_ENTRY_STATUSES = (
    ExternalShiftHoursStatus.COUNTED.value,
    ExternalShiftHoursStatus.PENDING.value,
)

# A progress row in one of these states takes no new credit: an officer
# signed it off, or the requirement was set aside for the member. A COMPLETED
# row keeps counting: an evaluation taken back later would otherwise leave the
# member short of a target their other evaluations had met.
_CLOSED_PROGRESS = (
    RequirementProgressStatus.VERIFIED,
    RequirementProgressStatus.WAIVED,
)


def _met_by_value(progress: Any, requirement: Any) -> bool:
    """Whether the row's own value had reached the requirement's target.

    A COMPLETED status pins the percentage at 100 whatever the value, so the
    value is what tells a completion the credit earned from an officer's.
    """
    column = EVALUATION_REQUIREMENT_TARGETS.get(requirement.requirement_type)
    target = getattr(requirement, column, None) if column else None
    if not target:
        return False
    return float(progress.progress_value or 0) >= float(target)


def _is_viewer(member_id: Any, viewer_id: Optional[str]) -> bool:
    return viewer_id is not None and str(member_id) == str(viewer_id)


def _name(user: Optional[User]) -> Optional[str]:
    if user is None:
        return None
    return user.full_name or user.display_name


def template_snapshot(template: ShiftEvaluationTemplate) -> dict[str, Any]:
    """The copy of a template an evaluation is filled out and read back on."""
    snapshot = {name: getattr(template, name) for name in _SNAPSHOT_FIELDS}
    snapshot["id"] = template.id
    snapshot["version"] = template.version
    return snapshot


@dataclass
class _Requirement:
    member: User
    seat: Optional[str]
    scope_key: str
    required: bool
    enrollment_ids: list[str] = field(default_factory=list)
    program_names: list[str] = field(default_factory=list)
    templates: list[ShiftEvaluationTemplate] = field(default_factory=list)
    evaluation: Optional[ShiftEvaluation] = None


def answers_of(
    evaluation: ShiftEvaluation, evaluator_name: Optional[str]
) -> dict[str, Any]:
    """The parts of an evaluation a change can replace, as a version keeps
    them. The average and the counts follow from the ratings."""
    return {
        "evaluator_name": evaluator_name,
        "preceptor_name": evaluation.preceptor_name,
        "header_values": dict(evaluation.header_values or {}),
        "statistics": dict(evaluation.statistics or {}),
        "responses": copy.deepcopy(evaluation.responses or {}),
        "closing_comments": evaluation.closing_comments,
    }


def _shown_answers(
    form: dict[str, Any], answers: dict[str, Any]
) -> dict[str, tuple[str, str]]:
    """{key: (label, text)} for everything a reader of the form sees."""
    shown = {
        "evaluator": ("Evaluator", answers.get("evaluator_name") or ""),
        "preceptor": ("Preceptor", answers.get("preceptor_name") or ""),
    }
    headers = answers.get("header_values") or {}
    for header in form.get("header_fields") or []:
        shown[f"header:{header['key']}"] = (
            header["label"],
            headers.get(header["key"]) or "",
        )
    figures = answers.get("statistics") or {}
    for key in form.get("statistics") or []:
        figure = figures.get(key)
        shown[f"figure:{key}"] = (
            key.capitalize(),
            "" if figure is None else str(figure),
        )
    responses = answers.get("responses") or {}
    not_rated = form.get("not_applicable_label") or "Not Observed"
    for section in form.get("sections") or []:
        for item in section.get("items") or []:
            response = responses.get(item["key"]) or {}
            rating = response.get("rating")
            shown[f"rating:{item['key']}"] = (
                item["label"],
                (
                    not_rated
                    if response.get("not_applicable")
                    else "" if rating is None else str(rating)
                ),
            )
            shown[f"comment:{item['key']}"] = (
                f"{item['label']}: comment",
                response.get("comment") or "",
            )
    shown["closing"] = (
        form.get("closing_comments_label") or "Closing comments",
        answers.get("closing_comments") or "",
    )
    return shown


def evaluation_changes(
    form: dict[str, Any],
    versions: list[ShiftEvaluationVersion],
    current: dict[str, Any],
) -> list[ShiftEvaluationChange]:
    """Each change since submission, newest first. ``versions`` are oldest
    first; what a change made of its version is the next version, or the
    evaluation as it stands."""
    changes = []
    results = [version.replaced for version in versions[1:]] + [current]
    for version, result in zip(versions, results):
        before = _shown_answers(form, version.replaced)
        after = _shown_answers(form, result)
        changes.append(
            ShiftEvaluationChange(
                changed_at=version.changed_at,
                changed_by_name=version.changed_by_name,
                differences=[
                    ShiftEvaluationDifference(
                        label=label, before=text, after=after[key][1]
                    )
                    for key, (label, text) in before.items()
                    if text != after[key][1]
                ],
            )
        )
    return changes[::-1]


def _has_ended(shift: Shift) -> bool:
    """Whether the shift's end has passed, after which its evaluations are fixed.

    A shift with no end time stays live. MySQL hands a DATETIME back naive,
    and everything is stored as UTC, so a naive value is read as UTC.
    """
    end = shift.end_time
    if end is None:
        return False
    if end.tzinfo is None:
        end = end.replace(tzinfo=timezone.utc)
    return end <= datetime.now(timezone.utc)


def _stored_entry(requirement: _Requirement) -> dict[str, Any]:
    """One requirement in ``Shift.evaluation_requirements``' stored shape."""
    return {
        "scope_key": requirement.scope_key,
        "required": requirement.required,
        "seat": requirement.seat,
        "enrollment_ids": list(requirement.enrollment_ids),
        "program_names": list(requirement.program_names),
        "template_ids": [str(t.id) for t in requirement.templates],
    }


@dataclass
class _Scope:
    """One evaluation a program member is due, before it is matched to a shift."""

    scope_key: str
    enrollments: list[ProgramEnrollment]
    program_names: list[str]
    templates: list[ShiftEvaluationTemplate]
    # Each enrollment's program form, parallel to ``enrollments``.
    template_ids: list[str] = field(default_factory=list)

    def as_of(self, cutoff: tuple[date, Any]) -> Optional["_Scope"]:
        """The scope narrowed to the enrollments begun by the shift's date.

        A shift counts only toward programs the member had joined by then, so
        a combined evaluation drops a program joined afterwards rather than
        crediting it (None when no enrollment is left).
        """
        shift_date, tz = cutoff
        kept = [
            i
            for i, e in enumerate(self.enrollments)
            if e.enrolled_at is None or local_date(e.enrolled_at, tz) <= shift_date
        ]
        if len(kept) == len(self.enrollments):
            return self
        if not kept:
            return None
        kept_template_ids = {self.template_ids[i] for i in kept}
        return _Scope(
            scope_key=self.scope_key,
            enrollments=[self.enrollments[i] for i in kept],
            program_names=[self.program_names[i] for i in kept],
            templates=[t for t in self.templates if str(t.id) in kept_template_ids],
            template_ids=[self.template_ids[i] for i in kept],
        )


@dataclass
class _Scopes:
    by_member: dict[str, list[_Scope]]
    general: Optional[ShiftEvaluationTemplate]
    general_required: bool


@dataclass
class _Occasion:
    """The shift being evaluated: a department shift or a logged outside one."""

    kind: str
    id: str
    shift_date: date
    start: Optional[datetime]
    end: Optional[datetime]
    unit_label: Optional[str]
    platoon: Optional[str]
    shift: Optional[Shift] = None
    entry: Optional[ExternalShiftHours] = None


class ShiftEvaluationService:
    def __init__(self, db: AsyncSession):
        self.db = db

    # -- Loading ---------------------------------------------------------

    async def get_shift(
        self, shift_id: UUID | str, organization_id: UUID | str
    ) -> Optional[Shift]:
        result = await self.db.execute(
            select(Shift).where(
                Shift.id == str(shift_id),
                Shift.organization_id == str(organization_id),
            )
        )
        return result.scalar_one_or_none()

    async def _config(
        self, organization_id: UUID | str
    ) -> Optional[TrainingModuleConfig]:
        # Read without creating: a department with no settings row has no
        # general form, which is the "off" default.
        result = await self.db.execute(
            select(TrainingModuleConfig).where(
                TrainingModuleConfig.organization_id == str(organization_id)
            )
        )
        return result.scalars().first()

    async def _unit_label(
        self, shift: Shift, organization_id: UUID | str
    ) -> Optional[str]:
        # The shift report's own labelling (Apparatus, then basic apparatus),
        # reused rather than copied so the two screens name a unit alike.
        from app.services.shift_completion_service import ShiftCompletionService

        labels = await ShiftCompletionService(self.db).shift_unit_labels(
            {shift.id}, organization_id
        )
        return labels.get(shift.id)

    # -- What is being evaluated ------------------------------------------

    async def occasion_for_shift(
        self, shift: Shift, organization_id: UUID | str
    ) -> "_Occasion":
        return _Occasion(
            kind=SHIFT_OCCASION,
            id=str(shift.id),
            shift_date=shift.shift_date,
            start=shift.start_time,
            end=shift.end_time,
            unit_label=await self._unit_label(shift, organization_id),
            platoon=shift.platoon,
            shift=shift,
        )

    @staticmethod
    def occasion_for_entry(entry: ExternalShiftHours) -> "_Occasion":
        return _Occasion(
            kind=EXTERNAL_OCCASION,
            id=str(entry.id),
            shift_date=entry.shift_date,
            start=entry.start_at,
            end=entry.end_at,
            unit_label=f"{entry.agency_name} {entry.apparatus_name}".strip(),
            platoon=None,
            entry=entry,
        )

    async def get_entry(
        self, entry_id: UUID | str, organization_id: UUID | str
    ) -> Optional[ExternalShiftHours]:
        result = await self.db.execute(
            select(ExternalShiftHours).where(
                ExternalShiftHours.id == str(entry_id),
                ExternalShiftHours.organization_id == str(organization_id),
            )
        )
        return result.scalar_one_or_none()

    async def _evaluated_apparatus_ids(self, organization_id: UUID | str) -> set[str]:
        """Outside units whose agency asks for its shifts to be evaluated."""
        rows = await self.db.execute(
            select(ExternalApparatus.id)
            .join(ExternalAgency, ExternalAgency.id == ExternalApparatus.agency_id)
            .where(
                ExternalApparatus.organization_id == str(organization_id),
                ExternalAgency.organization_id == str(organization_id),
                ExternalAgency.evaluate_shifts.is_(True),
            )
        )
        return {str(i) for i in rows.scalars()}

    # -- Who is evaluated ------------------------------------------------

    async def _program_scopes(
        self, member_ids: list[str], organization_id: UUID | str
    ) -> "_Scopes":
        """Each member's program evaluations, and the department's general form.

        Shared by department and outside shifts so both read "who needs which
        evaluation" from one rule (Pitfall #29).
        """
        org = str(organization_id)
        enrollments: dict[str, list[tuple[ProgramEnrollment, TrainingProgram]]] = {}
        if member_ids:
            rows = (
                await self.db.execute(
                    select(ProgramEnrollment, TrainingProgram)
                    .join(
                        TrainingProgram,
                        TrainingProgram.id == ProgramEnrollment.program_id,
                    )
                    .where(
                        ProgramEnrollment.user_id.in_(member_ids),
                        ProgramEnrollment.organization_id == org,
                        ProgramEnrollment.status == EnrollmentStatus.ACTIVE,
                        TrainingProgram.organization_id == org,
                        TrainingProgram.shift_evaluation_template_id.is_not(None),
                    )
                    # Ordered so the per-program evaluations, and the form
                    # offered first on a combined one, come out the same way
                    # on every read.
                    .order_by(TrainingProgram.name, ProgramEnrollment.id)
                )
            ).all()
            for enrollment, program in rows:
                enrollments.setdefault(str(enrollment.user_id), []).append(
                    (enrollment, program)
                )

        config = await self._config(org)
        general_id = config.general_shift_evaluation_template_id if config else None
        general_mode = (
            config.general_shift_evaluation_mode if config else None
        ) or DEFAULT_GENERAL_EVALUATION_MODE
        combine = bool(config and config.one_shift_evaluation_for_multiple_programs)

        template_ids = {
            str(program.shift_evaluation_template_id)
            for pairs in enrollments.values()
            for _, program in pairs
        }
        if general_id and general_mode != "off":
            template_ids.add(str(general_id))
        templates: dict[str, ShiftEvaluationTemplate] = {}
        if template_ids:
            for template in (
                await self.db.execute(
                    select(ShiftEvaluationTemplate).where(
                        ShiftEvaluationTemplate.id.in_(template_ids),
                        ShiftEvaluationTemplate.organization_id == org,
                    )
                )
            ).scalars():
                templates[str(template.id)] = template

        scopes: dict[str, list[_Scope]] = {}
        for member_id, member_pairs in enrollments.items():
            pairs = [
                (e, p)
                for e, p in member_pairs
                if str(p.shift_evaluation_template_id) in templates
            ]
            if pairs and combine and len(pairs) > 1:
                options: list[ShiftEvaluationTemplate] = []
                for _, program in pairs:
                    template = templates[str(program.shift_evaluation_template_id)]
                    if template not in options:
                        options.append(template)
                scopes[member_id] = [
                    _Scope(
                        scope_key=COMBINED_SCOPE,
                        enrollments=[e for e, _ in pairs],
                        program_names=[p.name for _, p in pairs],
                        templates=options,
                        template_ids=[
                            str(p.shift_evaluation_template_id) for _, p in pairs
                        ],
                    )
                ]
            elif pairs:
                scopes[member_id] = [
                    _Scope(
                        scope_key=str(enrollment.id),
                        enrollments=[enrollment],
                        program_names=[program.name],
                        templates=[
                            templates[str(program.shift_evaluation_template_id)]
                        ],
                        template_ids=[str(program.shift_evaluation_template_id)],
                    )
                    for enrollment, program in pairs
                ]
        general = (
            templates.get(str(general_id))
            if general_id and general_mode != "off"
            else None
        )
        return _Scopes(
            by_member=scopes,
            general=general,
            general_required=general_mode == "required",
        )

    async def requirements(
        self, shift: Shift, organization_id: UUID | str, *, store: bool = True
    ) -> list[_Requirement]:
        return await self._requirements(
            await self.occasion_for_shift(shift, organization_id),
            organization_id,
            store=store,
        )

    async def entry_requirements(
        self, entry: ExternalShiftHours, organization_id: UUID | str
    ) -> list[_Requirement]:
        return await self._requirements(self.occasion_for_entry(entry), organization_id)

    async def _requirements(
        self,
        occasion: "_Occasion",
        organization_id: UUID | str,
        *,
        store: bool = True,
    ) -> list[_Requirement]:
        """Every evaluation the occasion calls for, and any on file it no
        longer does.

        ``store``: commit the end-of-shift snapshot when this read writes it.
        Only close-out passes False; see the comment where it is written.
        """
        org = str(organization_id)
        # member_id -> (seat, user)
        members: dict[str, tuple[Optional[str], User]] = {}
        if occasion.shift is not None:
            crew_rows = (
                await self.db.execute(
                    select(ShiftAssignment, User)
                    .join(User, User.id == ShiftAssignment.user_id)
                    .where(
                        ShiftAssignment.shift_id == occasion.shift.id,
                        # Crew who took the shift, the trainee-report gate's
                        # rule: a no-show is not evaluated (owner decision,
                        # 2026-11-14).
                        ShiftAssignment.assignment_status.in_(
                            WORKING_ASSIGNMENT_STATUSES
                        ),
                        User.organization_id == org,
                    )
                    .order_by(User.last_name, User.first_name, User.id)
                )
            ).all()
            for assignment, user in crew_rows:
                members[str(user.id)] = (
                    canonical_position(
                        str(
                            getattr(assignment.position, "value", assignment.position)
                            or ""
                        )
                    ),
                    user,
                )
            existing_filter = ShiftEvaluation.shift_id == occasion.shift.id
        else:
            entry = occasion.entry
            if entry is None:
                raise ValueError("An outside-shift occasion needs its entry")
            # An outside shift is evaluated only while it counts, or awaits an
            # officer's approval, and only on an agency the department asked
            # to evaluate. A pending one is evaluated without waiting, since a
            # preceptor's link closes days after the shift; the member sees it,
            # and credit lands, once the shift is approved (visible_to_member).
            if entry.status in _EVALUATED_ENTRY_STATUSES and (
                str(entry.external_apparatus_id or "")
                in await self._evaluated_apparatus_ids(org)
            ):
                logged_by = (
                    await self.db.execute(
                        select(User).where(
                            User.id == entry.user_id, User.organization_id == org
                        )
                    )
                ).scalar_one_or_none()
                if logged_by is not None:
                    members[str(logged_by.id)] = (None, logged_by)
            existing_filter = ShiftEvaluation.external_shift_id == entry.id

        existing = {
            (str(e.member_id), e.scope_key): e
            for e in (
                await self.db.execute(
                    select(ShiftEvaluation).where(
                        existing_filter, ShiftEvaluation.organization_id == org
                    )
                )
            ).scalars()
        }

        shift = occasion.shift
        if shift is not None and _has_ended(shift):
            # Fixed at the end of the shift (owner decision, 2026-11-14): a
            # member already stored is read back from the shift, so a setting
            # changed or a program joined since cannot orphan evaluations on
            # file or re-block close-out. The crew itself stays live: the
            # members loop above decides who is asked for, so a stored member
            # who is no longer crew is simply not read, and one added since is
            # worked out by today's rules and joins the stored set.
            stored: dict[str, Any] = dict(shift.evaluation_requirements or {})
            known = {m: v for m, v in members.items() if m in stored}
            fresh = {m: v for m, v in members.items() if m not in stored}
            by_member = await self._stored_requirements(stored, known, org)
            by_member.update(await self._live_requirements(occasion, fresh, org))
            if shift.evaluation_requirements is None or fresh:
                # A fresh dict, so the change is seen (Pitfall #12).
                shift.evaluation_requirements = {
                    **stored,
                    **{
                        member_id: [
                            _stored_entry(r) for r in by_member.get(member_id, [])
                        ]
                        for member_id in fresh
                    },
                }
                # Committed here, before the caller changes anything, so a
                # roster or a form that only reads still keeps it; every such
                # caller reaches this point with nothing else pending (save
                # looks the requirement up before it touches the evaluation).
                # Close-out cannot commit mid-transaction without releasing
                # its lock on the shift, so it passes ``store=False`` and the
                # value rides on its own commit (or is dropped with a refused
                # close-out and stored on the next read). Two first reads at
                # once both write: the content is the same, and the last write
                # wins; a member one of them missed is not stored and is
                # simply worked out again, and stored, on the next read.
                if store:
                    await self.db.commit()
        else:
            by_member = await self._live_requirements(occasion, members, org)

        result: list[_Requirement] = [
            requirement
            for member_id in members
            for requirement in by_member.get(member_id, [])
        ]

        for requirement in result:
            requirement.evaluation = existing.pop(
                (str(requirement.member.id), requirement.scope_key), None
            )
            # Every form it could be filled out on has been deleted. It stays
            # listed, but close-out cannot wait for what nobody can write.
            if requirement.evaluation is None and not requirement.templates:
                requirement.required = False

        # An evaluation already on file that no rule calls for any more (the
        # member left the program, a seat was changed) stays listed, so it is
        # neither orphaned nor counted as required.
        if existing:
            orphan_members = {member_id for member_id, _ in existing}
            users = {
                str(u.id): u
                for u in (
                    await self.db.execute(
                        select(User).where(
                            User.id.in_(orphan_members), User.organization_id == org
                        )
                    )
                ).scalars()
            }
            for (member_id, scope_key), evaluation in existing.items():
                orphan = users.get(member_id)
                if orphan is None:
                    continue
                result.append(
                    _Requirement(
                        member=orphan,
                        seat=None,
                        scope_key=scope_key,
                        required=False,
                        enrollment_ids=list(evaluation.enrollment_ids or []),
                        program_names=list(evaluation.program_names or []),
                        evaluation=evaluation,
                    )
                )
        return result

    async def _live_requirements(
        self,
        occasion: "_Occasion",
        members: dict[str, tuple[Optional[str], User]],
        organization_id: str,
    ) -> dict[str, list[_Requirement]]:
        """The members' evaluations by today's settings and enrollments."""
        if not members:
            return {}
        program_scopes = await self._program_scopes(list(members), organization_id)
        scopes = program_scopes.by_member
        general = program_scopes.general
        general_required = program_scopes.general_required
        cutoff = await self._enrollment_cutoff(occasion, organization_id)

        result: dict[str, list[_Requirement]] = {}
        for member_id, (seat, user) in members.items():
            member_scopes = [
                narrowed
                for scope in scopes.get(member_id, [])
                if (narrowed := scope.as_of(cutoff)) is not None
            ]
            if member_scopes:
                result[member_id] = [
                    _Requirement(
                        member=user,
                        seat=seat,
                        scope_key=scope.scope_key,
                        required=True,
                        enrollment_ids=[str(e.id) for e in scope.enrollments],
                        program_names=list(scope.program_names),
                        templates=list(scope.templates),
                    )
                    for scope in member_scopes
                ]
            elif (
                general is not None
                and occasion.shift is not None
                and member_id not in scopes
                and seat
                and seat in (general.evaluated_seats or [])
            ):
                # The general form is chosen by seat, which only a
                # department shift has.
                result[member_id] = [
                    _Requirement(
                        member=user,
                        seat=seat,
                        scope_key=GENERAL_SCOPE,
                        required=general_required,
                        templates=[general],
                    )
                ]
        return result

    async def _stored_requirements(
        self,
        stored: dict[str, Any],
        members: dict[str, tuple[Optional[str], User]],
        organization_id: str,
    ) -> dict[str, list[_Requirement]]:
        """The members' evaluations as stored on the shift when it ended.

        Forms are re-read by id, in the stored order; one deleted since drops
        out of the options. With none left, opening the evaluation says its
        form no longer exists, as it does for a live one, and it stops being
        required unless a draft, which carries its own form, is on file.
        """
        entries = {
            member_id: [e for e in (stored.get(member_id) or []) if isinstance(e, dict)]
            for member_id in members
        }
        template_ids = {
            str(template_id)
            for member_entries in entries.values()
            for entry in member_entries
            for template_id in entry.get("template_ids") or []
        }
        templates: dict[str, ShiftEvaluationTemplate] = {}
        if template_ids:
            for template in (
                await self.db.execute(
                    select(ShiftEvaluationTemplate).where(
                        ShiftEvaluationTemplate.id.in_(template_ids),
                        ShiftEvaluationTemplate.organization_id == organization_id,
                    )
                )
            ).scalars():
                templates[str(template.id)] = template

        result: dict[str, list[_Requirement]] = {}
        for member_id, member_entries in entries.items():
            user = members[member_id][1]
            result[member_id] = [
                _Requirement(
                    member=user,
                    seat=entry.get("seat"),
                    scope_key=str(entry.get("scope_key")),
                    required=bool(entry.get("required")),
                    enrollment_ids=[str(i) for i in entry.get("enrollment_ids") or []],
                    program_names=[str(n) for n in entry.get("program_names") or []],
                    templates=[
                        templates[str(t)]
                        for t in entry.get("template_ids") or []
                        if str(t) in templates
                    ],
                )
                for entry in member_entries
                if entry.get("scope_key")
            ]
        return result

    async def _enrollment_cutoff(
        self, occasion: "_Occasion", organization_id: str
    ) -> tuple[date, Any]:
        """The shift's date and the department's timezone.

        A shift counts only toward programs the member had joined by its
        date, department and outside shifts alike (owner decision,
        2026-11-13): an evaluation submitted or re-saved later must not
        credit a program the member joined after the shift.
        """
        return (
            occasion.shift_date,
            await resolve_scheduling_timezone(self.db, organization_id),
        )

    async def missing_required(
        self, shift_id: UUID | str, organization_id: UUID | str, *, store: bool = True
    ) -> list[tuple[str, str]]:
        """Required evaluations not yet submitted, as ``(member_id, label)``.

        ``store=False`` from close-out, which holds the shift locked: the
        end-of-shift snapshot is set on the shift but committed with the
        close-out itself rather than here.
        """
        shift = await self.get_shift(shift_id, organization_id)
        if shift is None:
            return []
        missing = []
        for requirement in await self.requirements(shift, organization_id, store=store):
            if not requirement.required:
                continue
            if requirement.evaluation and requirement.evaluation.status == "submitted":
                continue
            label = _name(requirement.member) or "A member"
            if requirement.program_names:
                label = f"{label} ({', '.join(requirement.program_names)})"
            missing.append((str(requirement.member.id), label))
        return missing

    # -- Responses ---------------------------------------------------------

    def _requirement_response(
        self, requirement: _Requirement, users: dict[str, User], own: bool = False
    ) -> ShiftEvaluationRequirement:
        """One roster row. ``own``: the viewer is the evaluated member, who
        sees where it stands (close-out depends on it) but not its scores."""
        evaluation = requirement.evaluation
        options = [TemplateOption(id=t.id, name=t.name) for t in requirement.templates]
        if evaluation is not None and not options:
            options = [
                TemplateOption(
                    id=str(evaluation.template_id or ""),
                    name=str((evaluation.template_snapshot or {}).get("name", "")),
                )
            ]
        return ShiftEvaluationRequirement(
            member_id=str(requirement.member.id),
            member_name=_name(requirement.member) or "A member",
            seat=requirement.seat,
            scope_key=requirement.scope_key,
            program_names=requirement.program_names,
            required=requirement.required,
            template_options=options,
            evaluation=(
                ShiftEvaluationSummary(
                    id=evaluation.id,
                    status=evaluation.status,
                    average_rating=None if own else evaluation.average_rating,
                    rated_count=0 if own else evaluation.rated_count,
                    low_rating_count=0 if own else evaluation.low_rating_count,
                    evaluator_name=_name(users.get(str(evaluation.evaluator_id))),
                    submitted_at=evaluation.submitted_at,
                    updated_at=evaluation.updated_at,
                )
                if evaluation is not None
                else None
            ),
        )

    async def _users(
        self, ids: set[str], organization_id: UUID | str
    ) -> dict[str, User]:
        ids = {i for i in ids if i}
        if not ids:
            return {}
        rows = await self.db.execute(
            select(User).where(
                User.id.in_(ids), User.organization_id == str(organization_id)
            )
        )
        return {str(u.id): u for u in rows.scalars()}

    async def roster(
        self,
        shift: Shift,
        organization_id: UUID | str,
        viewer_id: Optional[str] = None,
    ) -> ShiftEvaluationRoster:
        return await self._roster(
            await self.occasion_for_shift(shift, organization_id),
            organization_id,
            viewer_id,
        )

    async def entry_roster(
        self,
        entry: ExternalShiftHours,
        organization_id: UUID | str,
        viewer_id: Optional[str] = None,
    ) -> ShiftEvaluationRoster:
        return await self._roster(
            self.occasion_for_entry(entry), organization_id, viewer_id
        )

    async def _roster(
        self,
        occasion: _Occasion,
        organization_id: UUID | str,
        viewer_id: Optional[str] = None,
    ) -> ShiftEvaluationRoster:
        requirements = await self._requirements(occasion, organization_id)
        users = await self._users(
            {
                str(r.evaluation.evaluator_id)
                for r in requirements
                if r.evaluation and r.evaluation.evaluator_id
            },
            organization_id,
        )
        return ShiftEvaluationRoster(
            occasion=occasion.kind,
            shift_id=occasion.id if occasion.kind == SHIFT_OCCASION else None,
            external_shift_id=(
                occasion.id if occasion.kind == EXTERNAL_OCCASION else None
            ),
            shift_date=occasion.shift_date,
            shift_start=occasion.start,
            shift_end=occasion.end,
            unit_label=occasion.unit_label,
            platoon=occasion.platoon,
            requirements=[
                self._requirement_response(
                    r, users, own=_is_viewer(r.member.id, viewer_id)
                )
                for r in requirements
            ],
        )

    async def detail(
        self, evaluation: ShiftEvaluation, organization_id: UUID | str
    ) -> ShiftEvaluationDetail:
        return (await self.details([evaluation], organization_id))[0]

    async def details(
        self, evaluations: list[ShiftEvaluation], organization_id: UUID | str
    ) -> list[ShiftEvaluationDetail]:
        """The detail of each, with the names and preceptor links behind them
        read once for the whole list."""
        if not evaluations:
            return []
        users = await self._users(
            {str(e.member_id) for e in evaluations}
            | {str(e.evaluator_id) for e in evaluations if e.evaluator_id},
            organization_id,
        )
        links = {
            str(link.evaluation_id): link
            for link in (
                await self.db.execute(
                    select(ShiftEvaluationLink).where(
                        ShiftEvaluationLink.evaluation_id.in_(
                            [e.id for e in evaluations]
                        ),
                        ShiftEvaluationLink.organization_id == str(organization_id),
                    )
                )
            ).scalars()
        }
        versions: dict[str, list[ShiftEvaluationVersion]] = {}
        for version in (
            await self.db.execute(
                select(ShiftEvaluationVersion)
                .where(
                    ShiftEvaluationVersion.evaluation_id.in_(
                        [e.id for e in evaluations]
                    ),
                    ShiftEvaluationVersion.organization_id == str(organization_id),
                )
                .order_by(ShiftEvaluationVersion.number)
            )
        ).scalars():
            versions.setdefault(str(version.evaluation_id), []).append(version)
        return [
            self._detail_from(
                e, users, links.get(str(e.id)), versions.get(str(e.id), [])
            )
            for e in evaluations
        ]

    @staticmethod
    def _detail_from(
        evaluation: ShiftEvaluation,
        users: dict[str, User],
        link: Optional[ShiftEvaluationLink],
        versions: list[ShiftEvaluationVersion],
    ) -> ShiftEvaluationDetail:
        responses = {
            key: EvaluationItemResponse.model_validate(value)
            for key, value in (evaluation.responses or {}).items()
            if isinstance(value, dict)
        }
        return ShiftEvaluationDetail(
            id=evaluation.id,
            member_id=str(evaluation.member_id),
            member_name=_name(users.get(str(evaluation.member_id))),
            evaluator_id=(
                str(evaluation.evaluator_id) if evaluation.evaluator_id else None
            ),
            evaluator_name=_name(users.get(str(evaluation.evaluator_id))),
            occasion=evaluation.occasion or SHIFT_OCCASION,
            shift_id=evaluation.shift_id,
            external_shift_id=evaluation.external_shift_id,
            preceptor_name=evaluation.preceptor_name,
            via_preceptor_link=link is not None,
            link_created_by_member=bool(link is not None and link.created_by_member),
            shift_date=evaluation.shift_date,
            shift_start=evaluation.shift_start,
            shift_end=evaluation.shift_end,
            unit_label=evaluation.unit_label,
            scope_key=evaluation.scope_key,
            program_names=list(evaluation.program_names or []),
            template_id=evaluation.template_id,
            template_version=evaluation.template_version,
            template=dict(evaluation.template_snapshot or {}),
            status=evaluation.status,
            header_values=dict(evaluation.header_values or {}),
            statistics=dict(evaluation.statistics or {}),
            responses=responses,
            closing_comments=evaluation.closing_comments,
            average_rating=evaluation.average_rating,
            rated_count=evaluation.rated_count,
            low_rating_count=evaluation.low_rating_count,
            submitted_at=evaluation.submitted_at,
            updated_at=evaluation.updated_at,
            changes=evaluation_changes(
                dict(evaluation.template_snapshot or {}),
                versions,
                answers_of(evaluation, _name(users.get(str(evaluation.evaluator_id)))),
            ),
        )

    # -- The form ----------------------------------------------------------

    async def _find_requirement(
        self,
        occasion: _Occasion,
        member_id: str,
        scope_key: str,
        organization_id: UUID | str,
    ) -> _Requirement:
        for requirement in await self._requirements(occasion, organization_id):
            if (
                str(requirement.member.id) == str(member_id)
                and requirement.scope_key == scope_key
            ):
                return requirement
        raise LookupError("No evaluation is needed for this member on this shift")

    @staticmethod
    def _pick_template(
        requirement: _Requirement, template_id: Optional[str]
    ) -> Optional[ShiftEvaluationTemplate]:
        if template_id:
            for template in requirement.templates:
                if str(template.id) == str(template_id):
                    return template
            raise ValueError("That form is not one this evaluation can use")
        return requirement.templates[0] if requirement.templates else None

    async def _prefill_statistics(
        self, occasion: _Occasion, member_id: str
    ) -> dict[str, int]:
        # The same per-member call count the shift report pre-fills, from the
        # call log or the close-out tally. Transports and refusals are typed.
        # An outside shift has no call log here, so everything is typed.
        if occasion.shift is None:
            return {}
        from app.services.shift_completion_service import ShiftCompletionService

        calls, _types = await ShiftCompletionService(
            self.db
        )._get_trainee_call_data_from_shift(occasion.shift.id, str(member_id))
        return {"calls": int(calls or 0)}

    async def form(
        self,
        shift: Shift,
        member_id: str,
        scope_key: str,
        organization_id: UUID | str,
        template_id: Optional[str] = None,
        viewer_id: Optional[str] = None,
    ) -> ShiftEvaluationForm:
        return await self._form(
            await self.occasion_for_shift(shift, organization_id),
            member_id,
            scope_key,
            organization_id,
            template_id,
            viewer_id,
        )

    async def entry_form(
        self,
        entry: ExternalShiftHours,
        scope_key: str,
        organization_id: UUID | str,
        template_id: Optional[str] = None,
        viewer_id: Optional[str] = None,
    ) -> ShiftEvaluationForm:
        return await self._form(
            self.occasion_for_entry(entry),
            str(entry.user_id),
            scope_key,
            organization_id,
            template_id,
            viewer_id,
        )

    async def _form(
        self,
        occasion: _Occasion,
        member_id: str,
        scope_key: str,
        organization_id: UUID | str,
        template_id: Optional[str] = None,
        viewer_id: Optional[str] = None,
    ) -> ShiftEvaluationForm:
        requirement = await self._find_requirement(
            occasion, member_id, scope_key, organization_id
        )
        if _is_viewer(member_id, viewer_id):
            # The page opens a member's own evaluation read-only, to say
            # someone else must fill it out; it must not carry the answers a
            # draft, or one still waiting on review, already holds.
            requirement.evaluation = None
        users = await self._users(
            (
                {str(requirement.evaluation.evaluator_id)}
                if requirement.evaluation and requirement.evaluation.evaluator_id
                else set()
            ),
            organization_id,
        )
        evaluation = requirement.evaluation
        if evaluation is not None and not template_id:
            snapshot = dict(evaluation.template_snapshot or {})
            chosen_id = evaluation.template_id
        else:
            template = self._pick_template(requirement, template_id)
            if template is None:
                raise LookupError("This evaluation's form no longer exists")
            snapshot = template_snapshot(template)
            chosen_id = template.id
        return ShiftEvaluationForm(
            requirement=self._requirement_response(requirement, users),
            occasion=occasion.kind,
            shift_id=occasion.id if occasion.kind == SHIFT_OCCASION else None,
            external_shift_id=(
                occasion.id if occasion.kind == EXTERNAL_OCCASION else None
            ),
            shift_date=occasion.shift_date,
            shift_start=occasion.start,
            shift_end=occasion.end,
            unit_label=occasion.unit_label,
            platoon=occasion.platoon,
            template=snapshot,
            template_id=chosen_id,
            evaluation=(
                await self.detail(evaluation, organization_id) if evaluation else None
            ),
            prefill_statistics=await self._prefill_statistics(occasion, member_id),
        )

    # -- Saving ------------------------------------------------------------

    @staticmethod
    def _settle_answers(
        snapshot: dict[str, Any], body: ShiftEvaluationSave
    ) -> dict[str, Any]:
        """Check the body against the form and compute the summary figures.

        Keys the form does not have are dropped rather than stored, so the
        stored shape is always the form's (Pitfall #20). A draft may be
        incomplete; a submission may not.
        """
        scale_values = {int(level["value"]) for level in snapshot.get("scale") or []}
        allow_na = bool(snapshot.get("allow_not_applicable"))
        threshold = snapshot.get("comment_required_at_or_below")
        problems: list[str] = []

        header_values: dict[str, str] = {}
        for header in snapshot.get("header_fields") or []:
            raw = (body.header_values.get(header["key"]) or "").strip()
            if len(raw) > 200:
                raise ValueError(f"'{header['label']}' is limited to 200 characters")
            if (
                raw
                and header.get("type") == "choice"
                and raw not in (header.get("options") or [])
            ):
                raise ValueError(
                    f"'{raw}' is not one of the choices for '{header['label']}'"
                )
            if raw:
                header_values[header["key"]] = raw
            elif header.get("required"):
                problems.append(f"Answer '{header['label']}'.")

        statistics: dict[str, int] = {}
        for key in snapshot.get("statistics") or []:
            if key in body.statistics:
                statistics[key] = int(body.statistics[key])
            else:
                problems.append(f"Enter the number of {key}.")
        if "calls" in statistics:
            outcomes = statistics.get("transports", 0) + statistics.get("refusals", 0)
            if outcomes > statistics["calls"]:
                # A submission's rule, not a draft's: refusing the draft would
                # stop every later autosave until the counts were fixed.
                problems.append(
                    "Transports and refusals together cannot exceed the number of calls."
                )

        responses: dict[str, dict[str, Any]] = {}
        ratings: list[int] = []
        low = 0
        for section in snapshot.get("sections") or []:
            for item in section.get("items") or []:
                answer = body.responses.get(item["key"])
                if answer is None:
                    problems.append(f"Rate '{item['label']}'.")
                    continue
                if answer.rating is not None and answer.rating not in scale_values:
                    raise ValueError(f"'{answer.rating}' is not a rating on this form")
                if answer.not_applicable and not allow_na:
                    raise ValueError(f"This form needs a rating for '{item['label']}'")
                if answer.rating is None and not answer.not_applicable:
                    problems.append(f"Rate '{item['label']}'.")
                needs_comment = bool(item.get("comment_always_required")) or (
                    answer.rating is not None
                    and threshold is not None
                    and answer.rating <= int(threshold)
                )
                if needs_comment and not answer.comment:
                    problems.append(f"Add a comment for '{item['label']}'.")
                if answer.rating is not None:
                    ratings.append(answer.rating)
                    if threshold is not None and answer.rating <= int(threshold):
                        low += 1
                responses[item["key"]] = {
                    "rating": answer.rating,
                    "not_applicable": answer.not_applicable,
                    "comment": answer.comment,
                }

        if body.submit and problems:
            raise ValueError("Finish the evaluation first: " + " ".join(problems[:5]))

        return {
            "header_values": header_values,
            "statistics": statistics,
            "responses": responses,
            "closing_comments": (
                body.closing_comments
                if snapshot.get("closing_comments_label")
                else None
            ),
            "average_rating": (
                round(sum(ratings) / len(ratings), 2) if ratings else None
            ),
            "rated_count": len(ratings),
            "low_rating_count": low,
        }

    async def save(
        self,
        shift: Shift,
        member_id: str,
        scope_key: str,
        organization_id: UUID | str,
        body: ShiftEvaluationSave,
        evaluator: User,
    ) -> ShiftEvaluation:
        """Create or update the evaluation; raises ValueError / LookupError."""
        return await self._save(
            await self.occasion_for_shift(shift, organization_id),
            member_id,
            scope_key,
            organization_id,
            body,
            evaluator,
        )

    async def save_for_entry(
        self,
        entry: ExternalShiftHours,
        scope_key: str,
        organization_id: UUID | str,
        body: ShiftEvaluationSave,
        evaluator: Optional[User],
    ) -> ShiftEvaluation:
        """Enter the outside preceptor's evaluation of a logged outside shift.

        The preceptor has no account, so the person entering it is the
        evaluator of record and the preceptor is named on the form; a
        submission must name them.
        """
        if body.submit and not body.preceptor_name:
            raise ValueError("Enter the name of the preceptor who evaluated the shift")
        return await self._save(
            self.occasion_for_entry(entry),
            str(entry.user_id),
            scope_key,
            organization_id,
            body,
            evaluator,
        )

    async def _save(
        self,
        occasion: _Occasion,
        member_id: str,
        scope_key: str,
        organization_id: UUID | str,
        body: ShiftEvaluationSave,
        evaluator: Optional[User],
        *,
        retry_conflict: bool = True,
    ) -> ShiftEvaluation:
        # No evaluator: an outside preceptor submitting through a link, who
        # has no account here (ShiftEvaluationLinkService.submit).
        evaluator_id = str(evaluator.id) if evaluator is not None else None
        if evaluator_id is not None and str(member_id) == evaluator_id:
            raise ValueError("You cannot evaluate yourself")
        requirement = await self._find_requirement(
            occasion, member_id, scope_key, organization_id
        )
        evaluation = requirement.evaluation
        if evaluation is not None:
            # Two officers changing one evaluation are taken in turn, so each
            # change records what it really replaced.
            await self.db.refresh(evaluation, with_for_update=True)

        if evaluation is None or (
            body.template_id
            and str(body.template_id) != str(evaluation.template_id)
            and evaluation.status == "draft"
        ):
            template = self._pick_template(
                requirement, str(body.template_id) if body.template_id else None
            )
            if template is None:
                raise LookupError("This evaluation's form no longer exists")
            snapshot = template_snapshot(template)
            template_id: Optional[str] = template.id
            version = template.version
        else:
            snapshot = dict(evaluation.template_snapshot or {})
            template_id = evaluation.template_id
            version = evaluation.template_version

        if (
            evaluation is not None
            and evaluation.status == "submitted"
            and not body.submit
        ):
            # A submitted evaluation stays one: an edit to it is held to the
            # submission's rules, or a draft save could empty it while it
            # still counted for close-out and credit.
            body = body.model_copy(update={"submit": True})
        if (
            occasion.kind == EXTERNAL_OCCASION
            and body.submit
            and not body.preceptor_name
        ):
            raise ValueError("Enter the name of the preceptor who evaluated the shift")
        answers = self._settle_answers(snapshot, body)
        replaced = (
            answers_of(evaluation, await self._evaluator_name(evaluation))
            if evaluation is not None and evaluation.status == "submitted"
            else None
        )

        if evaluation is None:
            evaluation = ShiftEvaluation(
                organization_id=str(organization_id),
                occasion=occasion.kind,
                shift_id=occasion.id if occasion.kind == SHIFT_OCCASION else None,
                external_shift_id=(
                    occasion.id if occasion.kind == EXTERNAL_OCCASION else None
                ),
                member_id=str(member_id),
                scope_key=scope_key,
            )
            self.db.add(evaluation)

        evaluation.shift_date = occasion.shift_date
        evaluation.shift_start = occasion.start
        evaluation.shift_end = occasion.end
        evaluation.unit_label = occasion.unit_label
        if occasion.kind == EXTERNAL_OCCASION:
            evaluation.preceptor_name = body.preceptor_name
        evaluation.evaluator_id = evaluator_id
        evaluation.enrollment_ids = list(requirement.enrollment_ids)
        evaluation.program_names = list(requirement.program_names)
        evaluation.template_id = template_id
        evaluation.template_version = version
        evaluation.template_snapshot = snapshot
        for column, value in answers.items():
            setattr(evaluation, column, value)
        if body.submit:
            if evaluation.status != "submitted":
                evaluation.submitted_at = datetime.now(timezone.utc)
            evaluation.status = "submitted"
        elif evaluation.status != "submitted":
            evaluation.status = "draft"
        if replaced is not None and replaced != answers_of(
            evaluation, _name(evaluator)
        ):
            await self._keep_version(evaluation, replaced, evaluator)

        try:
            await self.db.commit()
        except IntegrityError:
            # Two officers opened the same evaluation and both created it: the
            # unique key kept one row; apply this save to it (Pitfall #36).
            await self.db.rollback()
            # Once: a conflict that survives the retry is not the race this
            # handles, and retrying it again would only recurse.
            if not retry_conflict:
                raise
            # The rollback expired every loaded row, the shift, entry and
            # evaluator included, and an expired row cannot be read lazily
            # here: reload what the retry needs from plain ids.
            reloaded = await self._reload_occasion(
                occasion.kind, occasion.id, organization_id
            )
            evaluator = (
                await self._reload_user(evaluator_id, organization_id)
                if evaluator_id is not None
                else None
            )
            if reloaded is None or (evaluator_id is not None and evaluator is None):
                raise
            occasion = reloaded
            requirement = await self._find_requirement(
                occasion, member_id, scope_key, organization_id
            )
            if requirement.evaluation is None:
                raise
            return await self._save(
                occasion,
                member_id,
                scope_key,
                organization_id,
                body,
                evaluator,
                retry_conflict=False,
            )
        await self.db.refresh(evaluation)
        if evaluation.status == "submitted":
            await self.sync_credit(evaluation, organization_id)
            await self.db.refresh(evaluation)
        return evaluation

    async def _evaluator_name(self, evaluation: ShiftEvaluation) -> Optional[str]:
        if not evaluation.evaluator_id:
            return None
        return _name(
            await self._reload_user(
                str(evaluation.evaluator_id), evaluation.organization_id
            )
        )

    async def _keep_version(
        self,
        evaluation: ShiftEvaluation,
        replaced: dict[str, Any],
        author: Optional[User],
    ) -> None:
        """Keep what a change to a submitted evaluation replaced (SCH2-42)."""
        latest = await self.db.scalar(
            select(func.max(ShiftEvaluationVersion.number))
            .where(ShiftEvaluationVersion.evaluation_id == evaluation.id)
            .with_for_update()
        )
        self.db.add(
            ShiftEvaluationVersion(
                organization_id=str(evaluation.organization_id),
                evaluation_id=evaluation.id,
                number=int(latest or 0) + 1,
                changed_by=str(author.id) if author is not None else None,
                changed_by_name=(
                    _name(author) if author is not None else evaluation.preceptor_name
                ),
                changed_at=datetime.now(timezone.utc),
                replaced=replaced,
            )
        )

    async def _reload_occasion(
        self, kind: str, occasion_id: str, organization_id: UUID | str
    ) -> Optional[_Occasion]:
        if kind == EXTERNAL_OCCASION:
            entry = await self.get_entry(occasion_id, organization_id)
            return self.occasion_for_entry(entry) if entry is not None else None
        shift = await self.get_shift(occasion_id, organization_id)
        return (
            await self.occasion_for_shift(shift, organization_id)
            if shift is not None
            else None
        )

    async def _reload_user(
        self, user_id: str, organization_id: UUID | str
    ) -> Optional[User]:
        return (
            await self.db.execute(
                select(User).where(
                    User.id == user_id, User.organization_id == str(organization_id)
                )
            )
        ).scalar_one_or_none()

    # -- Program credit ------------------------------------------------------

    async def sync_credit(
        self, evaluation: ShiftEvaluation, organization_id: UUID | str
    ) -> None:
        """Bring the evaluation's program credit in line with what it says now.

        Called after the evaluation or the state that decides its visibility
        has been committed: the credit ledger's own conflict handling rolls the
        session back, which must not take an uncommitted change with it.

        A department requirement linked into a program keeps no ledger: its
        row reads the compliance grader, which counts the member's visible
        evaluations itself (owner decision, 2026-11-14). So the program's own
        rows take the credit here, and the member's linked rows are re-read
        afterwards — on a submission, an edit or a revocation alike, and
        whichever program the evaluation was scoped to.
        """
        member_id = str(evaluation.member_id)
        await self._sync_own_credit(evaluation, organization_id)
        await self._refresh_linked_rows(member_id, organization_id)

    async def _refresh_linked_rows(
        self, member_id: str, organization_id: UUID | str
    ) -> None:
        enrollments = list(
            (
                await self.db.execute(
                    select(ProgramEnrollment).where(
                        ProgramEnrollment.organization_id == str(organization_id),
                        ProgramEnrollment.user_id == member_id,
                    )
                )
            ).scalars()
        )
        if enrollments:
            await TrainingProgramService(self.db).refresh_linked_progress(enrollments)

    async def _sync_own_credit(
        self, evaluation: ShiftEvaluation, organization_id: UUID | str
    ) -> None:
        """The ledger credit to the program's own requirements.

        Owner decision (2026-11-16): the credit follows the programs the
        evaluation counts for now. A program that dropped out of a combined
        evaluation's scope before this save loses the credit the evaluation
        gave it (:meth:`_dropped_rows`).
        """
        enrollment_ids = [str(e) for e in (evaluation.enrollment_ids or [])]
        rows = await self._credited_rows(evaluation, enrollment_ids, organization_id)
        dropped = await self._dropped_rows(
            evaluation, {str(progress.id) for progress, _, _ in rows}, organization_id
        )
        if not rows and not dropped:
            return
        visible = await self.visible_to_member(
            evaluation, organization_id
        ) and await self._still_on_crew(evaluation, organization_id)
        program_service = TrainingProgramService(self.db)
        credited = (
            set(
                (
                    await self.db.execute(
                        select(RequirementProgressCredit.progress_id).where(
                            RequirementProgressCredit.progress_id.in_(
                                [str(progress.id) for progress, _, _ in rows]
                            ),
                            RequirementProgressCredit.source_type
                            == ProgressCreditSource.SHIFT_EVALUATION,
                            RequirementProgressCredit.source_id == str(evaluation.id),
                        )
                    )
                ).scalars()
            )
            if rows
            else set()
        )
        # Plain values first: a ledger conflict rolls the session back and
        # expires every loaded row.
        plan = [
            (
                str(progress.id),
                credit_units(evaluation, requirement) if visible else 0.0,
                str(progress.id) in credited,
                enrollment.status == EnrollmentStatus.ACTIVE
                and progress.status not in _CLOSED_PROGRESS,
                progress.status == RequirementProgressStatus.NOT_STARTED,
                _met_by_value(progress, requirement),
            )
            for progress, requirement, enrollment in rows
        ] + [
            # Worth nothing to a program the evaluation no longer counts for:
            # _apply_plan's revoke branch takes its credit back.
            (
                str(progress.id),
                0.0,
                True,
                False,
                False,
                _met_by_value(progress, requirement),
            )
            for progress, requirement in dropped
        ]
        await self._apply_plan(evaluation, plan, program_service, organization_id)

    async def _credited_rows(
        self,
        evaluation: ShiftEvaluation,
        enrollment_ids: list[str],
        organization_id: UUID | str,
    ) -> list[Any]:
        """The program-owned rows of evaluation types in the enrollments the
        evaluation counts for; a linked row is the grader's
        (``_refresh_linked_rows`` re-reads it)."""
        if not enrollment_ids:
            return []
        rows = (
            await self.db.execute(
                select(RequirementProgress, TrainingRequirement, ProgramEnrollment)
                .join(
                    ProgramEnrollment,
                    ProgramEnrollment.id == RequirementProgress.enrollment_id,
                )
                .join(
                    TrainingRequirement,
                    TrainingRequirement.id == RequirementProgress.requirement_id,
                )
                .join(
                    ProgramRequirement,
                    (ProgramRequirement.requirement_id == TrainingRequirement.id)
                    & (ProgramRequirement.program_id == ProgramEnrollment.program_id),
                )
                .where(
                    RequirementProgress.enrollment_id.in_(enrollment_ids),
                    ProgramEnrollment.organization_id == str(organization_id),
                    ProgramEnrollment.user_id == evaluation.member_id,
                    TrainingRequirement.requirement_type.in_(CREDITED_TYPES),
                )
            )
        ).all()
        linked = await TrainingProgramService(self.db).linked_requirement_ids(
            list({str(enrollment.program_id) for _, _, enrollment in rows})
        )
        return [
            row
            for row in rows
            if str(row[1].id) not in linked.get(str(row[2].program_id), set())
        ]

    async def _dropped_rows(
        self,
        evaluation: ShiftEvaluation,
        kept: set[str],
        organization_id: UUID | str,
    ) -> list[Any]:
        """Rows this evaluation credited that it no longer counts for.

        Read from the ledger rather than from the evaluation's previous scope,
        which is not kept: whatever the evaluation credited outside the rows it
        credits now is a program that dropped out of it.
        """
        query = (
            select(RequirementProgress, TrainingRequirement)
            .join(
                RequirementProgressCredit,
                RequirementProgressCredit.progress_id == RequirementProgress.id,
            )
            .join(
                TrainingRequirement,
                TrainingRequirement.id == RequirementProgress.requirement_id,
            )
            .join(
                ProgramEnrollment,
                ProgramEnrollment.id == RequirementProgress.enrollment_id,
            )
            .where(
                RequirementProgressCredit.source_type
                == ProgressCreditSource.SHIFT_EVALUATION,
                RequirementProgressCredit.source_id == str(evaluation.id),
                ProgramEnrollment.organization_id == str(organization_id),
                ProgramEnrollment.user_id == evaluation.member_id,
            )
        )
        if kept:
            query = query.where(RequirementProgress.id.not_in(kept))
        return [tuple(row) for row in (await self.db.execute(query)).all()]

    async def _apply_plan(
        self,
        evaluation: ShiftEvaluation,
        plan: list[tuple[str, float, bool, bool, bool, bool]],
        program_service: TrainingProgramService,
        organization_id: UUID | str,
    ) -> None:
        """Credit, restate or revoke each planned row."""
        evaluation_id = str(evaluation.id)
        evaluator_id = evaluation.evaluator_id
        for (
            progress_id,
            units,
            has_credit,
            open_for_credit,
            not_started,
            met_before,
        ) in plan:
            if units > 0 and (has_credit or open_for_credit):
                _, error = await program_service.apply_requirement_credit(
                    progress_id=progress_id,
                    organization_id=organization_id,
                    source_type=ProgressCreditSource.SHIFT_EVALUATION,
                    source_id=evaluation_id,
                    units=units,
                    verified_by=evaluator_id,
                    applied_by=evaluator_id,
                    # Only a row not yet begun is started: marking a COMPLETED
                    # one in progress would undo an officer's sign-off.
                    mark_in_progress=not has_credit and not_started,
                    restate=True,
                )
            elif units <= 0 and has_credit:
                _, error = await program_service.revoke_requirement_credit(
                    progress_id=progress_id,
                    organization_id=organization_id,
                    source_type=ProgressCreditSource.SHIFT_EVALUATION,
                    source_id=evaluation_id,
                    verified_by=evaluator_id,
                )
            else:
                continue
            if error:
                logger.error(
                    "Shift evaluation {} credit to progress {} failed: {}",
                    evaluation_id,
                    progress_id,
                    error,
                )
            elif met_before:
                await self._reopen_if_short(
                    program_service, progress_id, organization_id
                )

    async def _still_on_crew(
        self, evaluation: ShiftEvaluation, organization_id: UUID | str
    ) -> bool:
        """A department shift's evaluation credits while its member still holds
        a seat they worked: taken off the shift, or marked No-show, the shift
        is not one they did. Outside shifts follow their logged entry."""
        if (evaluation.occasion or SHIFT_OCCASION) == EXTERNAL_OCCASION:
            return True
        if not evaluation.shift_id:
            return False
        return (
            await self.db.execute(
                select(ShiftAssignment.id)
                .where(
                    ShiftAssignment.shift_id == evaluation.shift_id,
                    ShiftAssignment.user_id == evaluation.member_id,
                    ShiftAssignment.organization_id == str(organization_id),
                    # The close-out roster's rule: crew who took the shift.
                    ShiftAssignment.assignment_status.in_(WORKING_ASSIGNMENT_STATUSES),
                )
                .limit(1)
            )
        ).scalar_one_or_none() is not None

    async def sync_credit_for_requirement(
        self, requirement_id: str, organization_id: UUID | str
    ) -> None:
        """Re-sync after a requirement's crediting rule changed.

        Every submitted evaluation counted toward an enrollment that tracks the
        requirement is restated; when the requirement no longer takes
        evaluation credit at all, what evaluations credited it comes off.
        """
        org = str(organization_id)
        requirement = (
            await self.db.execute(
                select(TrainingRequirement).where(
                    TrainingRequirement.id == str(requirement_id),
                    TrainingRequirement.organization_id == org,
                )
            )
        ).scalar_one_or_none()
        if requirement is None:
            return
        progress_rows = (
            await self.db.execute(
                select(
                    RequirementProgress.id,
                    ProgramEnrollment.id,
                    ProgramEnrollment.user_id,
                )
                .join(
                    ProgramEnrollment,
                    ProgramEnrollment.id == RequirementProgress.enrollment_id,
                )
                .where(
                    RequirementProgress.requirement_id == requirement.id,
                    ProgramEnrollment.organization_id == org,
                )
            )
        ).all()
        if not progress_rows:
            return
        if requirement.requirement_type not in CREDITED_TYPES:
            program_service = TrainingProgramService(self.db)
            credits = (
                await self.db.execute(
                    select(
                        RequirementProgressCredit.progress_id,
                        RequirementProgressCredit.source_id,
                    ).where(
                        RequirementProgressCredit.progress_id.in_(
                            [str(p) for p, _, _ in progress_rows]
                        ),
                        RequirementProgressCredit.source_type
                        == ProgressCreditSource.SHIFT_EVALUATION,
                    )
                )
            ).all()
            for progress_id, source_id in credits:
                await program_service.revoke_requirement_credit(
                    progress_id=progress_id,
                    organization_id=org,
                    source_type=ProgressCreditSource.SHIFT_EVALUATION,
                    source_id=source_id,
                )
            return
        enrollment_ids = {str(e) for _, e, _ in progress_rows}
        member_ids = {str(m) for _, _, m in progress_rows}
        evaluations = (
            await self.db.execute(
                select(ShiftEvaluation.id, ShiftEvaluation.enrollment_ids).where(
                    ShiftEvaluation.organization_id == org,
                    ShiftEvaluation.member_id.in_(member_ids),
                    ShiftEvaluation.status == "submitted",
                )
            )
        ).all()
        await self._sync_ids(
            [
                str(evaluation_id)
                for evaluation_id, counted_for in evaluations
                if enrollment_ids.intersection(str(e) for e in (counted_for or []))
            ],
            organization_id,
        )

    async def sync_credit_for_shift_member(
        self,
        shift_id: Optional[str],
        member_id: str,
        organization_id: UUID | str,
    ) -> None:
        """Re-sync after the member's shift report changed review state."""
        if not shift_id:
            return
        evaluations = (
            await self.db.execute(
                select(ShiftEvaluation).where(
                    ShiftEvaluation.organization_id == str(organization_id),
                    ShiftEvaluation.shift_id == str(shift_id),
                    ShiftEvaluation.member_id == str(member_id),
                    ShiftEvaluation.status == "submitted",
                )
            )
        ).scalars()
        for evaluation_id in [e.id for e in evaluations]:
            evaluation = await self.get(evaluation_id, organization_id)
            if evaluation is not None:
                await self.sync_credit(evaluation, organization_id)

    async def _reopen_if_short(
        self,
        program_service: TrainingProgramService,
        progress_id: str,
        organization_id: UUID | str,
    ) -> None:
        """Owner decision (2026-11-13): a requirement its credit had completed
        goes back to In progress once that credit falls below the target.

        Only called for a row whose value had met the target before this
        change, so one an officer marked complete below target is left alone.
        """
        progress = (
            await self.db.execute(
                select(RequirementProgress).where(RequirementProgress.id == progress_id)
            )
        ).scalar_one_or_none()
        if (
            progress is None
            or progress.status != RequirementProgressStatus.COMPLETED
            or (progress.progress_percentage or 0.0) >= 100.0
        ):
            return
        _, error = await program_service.update_requirement_progress(
            progress_id=progress_id,
            organization_id=organization_id,
            updates=RequirementProgressUpdate(
                status=RequirementProgressStatus.IN_PROGRESS.value
            ),
            # Bookkeeping, like the reversal that led here.
            enforce_prerequisites=False,
        )
        if error:
            logger.error(
                "Reopening progress {} after its credit fell failed: {}",
                progress_id,
                error,
            )

    async def sync_credit_for_shift(
        self, shift_id: UUID | str, organization_id: UUID | str
    ) -> None:
        """Re-sync after the shift was finalized or reopened."""
        evaluation_ids = list(
            (
                await self.db.execute(
                    select(ShiftEvaluation.id).where(
                        ShiftEvaluation.organization_id == str(organization_id),
                        ShiftEvaluation.shift_id == str(shift_id),
                        ShiftEvaluation.status == "submitted",
                    )
                )
            ).scalars()
        )
        await self._sync_ids(evaluation_ids, organization_id)

    async def sync_credit_for_entry(
        self, entry_id: UUID | str, organization_id: UUID | str
    ) -> None:
        """Re-sync after a logged outside shift was rejected, restored or edited."""
        evaluation_ids = list(
            (
                await self.db.execute(
                    select(ShiftEvaluation.id).where(
                        ShiftEvaluation.organization_id == str(organization_id),
                        ShiftEvaluation.external_shift_id == str(entry_id),
                        ShiftEvaluation.status == "submitted",
                    )
                )
            ).scalars()
        )
        await self._sync_ids(evaluation_ids, organization_id)

    async def submitted_ids_for_entry(
        self, entry_id: UUID | str, organization_id: UUID | str
    ) -> list[str]:
        """Read before an entry is deleted: SET NULL leaves nothing to find."""
        return [
            str(i)
            for i in (
                await self.db.execute(
                    select(ShiftEvaluation.id).where(
                        ShiftEvaluation.organization_id == str(organization_id),
                        ShiftEvaluation.external_shift_id == str(entry_id),
                        ShiftEvaluation.status == "submitted",
                    )
                )
            ).scalars()
        ]

    async def _sync_ids(
        self, evaluation_ids: list[str], organization_id: UUID | str
    ) -> None:
        for evaluation_id in evaluation_ids:
            evaluation = await self.get(evaluation_id, organization_id)
            if evaluation is not None:
                await self.sync_credit(evaluation, organization_id)

    # -- Outside shifts: what is outstanding --------------------------------

    async def entry_statuses(
        self, entries: list[ExternalShiftHours], organization_id: UUID | str
    ) -> dict[str, Optional[str]]:
        states = await self._entry_states(entries, organization_id)
        return {entry_id: state for entry_id, (state, _) in states.items()}

    async def _entry_states(
        self, entries: list[ExternalShiftHours], organization_id: UUID | str
    ) -> dict[str, tuple[Optional[str], Optional[str]]]:
        """Each logged outside shift's evaluation state, for the shift lists.

        ``needed`` while an evaluation the shift calls for is missing,
        ``draft`` while one is started but not submitted, ``submitted`` once
        every one is in, and None when the shift calls for none. Worked out
        for the whole page at once from the same rule ``_requirements``
        applies to one shift (``_program_scopes``, ``_Scope.as_of``).
        """
        org = str(organization_id)
        # entry_id -> (status, the first scope still to submit)
        statuses: dict[str, tuple[Optional[str], Optional[str]]] = {
            str(e.id): (None, None) for e in entries
        }
        if not entries:
            return statuses
        entry_ids = [str(e.id) for e in entries]
        on_file: dict[str, list[ShiftEvaluation]] = {}
        for evaluation in (
            await self.db.execute(
                select(ShiftEvaluation).where(
                    ShiftEvaluation.organization_id == org,
                    ShiftEvaluation.external_shift_id.in_(entry_ids),
                )
            )
        ).scalars():
            on_file.setdefault(str(evaluation.external_shift_id), []).append(evaluation)

        evaluated = await self._evaluated_apparatus_ids(org)
        candidates = [
            e
            for e in entries
            if e.status in _EVALUATED_ENTRY_STATUSES
            and str(e.external_apparatus_id or "") in evaluated
        ]
        scopes = (
            await self._program_scopes(
                sorted({str(e.user_id) for e in candidates}), org
            )
        ).by_member
        tz = await resolve_scheduling_timezone(self.db, org)
        candidate_ids = {str(e.id) for e in candidates}

        for entry in entries:
            entry_id = str(entry.id)
            evaluations = {e.scope_key: e for e in on_file.get(entry_id, [])}
            required = (
                [
                    scope.scope_key
                    for scope in scopes.get(str(entry.user_id), [])
                    if scope.as_of((entry.shift_date, tz)) is not None
                ]
                if entry_id in candidate_ids
                else []
            )
            if required:
                done = [
                    key
                    for key in required
                    if key in evaluations and evaluations[key].status == "submitted"
                ]
                open_scope = next((k for k in required if k not in done), None)
                if open_scope is None:
                    statuses[entry_id] = ("submitted", None)
                elif any(key in evaluations for key in required):
                    statuses[entry_id] = ("draft", open_scope)
                else:
                    statuses[entry_id] = ("needed", open_scope)
            elif evaluations:
                statuses[entry_id] = (
                    (
                        "submitted"
                        if all(e.status == "submitted" for e in evaluations.values())
                        else "draft"
                    ),
                    None,
                )
        return statuses

    async def outstanding_entries(
        self, organization_id: UUID | str, limit: int = 200
    ) -> list[tuple[ExternalShiftHours, str, str]]:
        """Outside shifts still waiting on an evaluation, newest first.

        Pending shifts are included as well as counted ones, so one can be
        evaluated before it is approved; a rejected shift is left out.

        Each with its status and the scope to open first.
        """
        org = str(organization_id)
        evaluated = await self._evaluated_apparatus_ids(org)
        if not evaluated:
            return []
        member_ids = list(
            (
                await self.db.execute(
                    select(ProgramEnrollment.user_id)
                    .join(
                        TrainingProgram,
                        TrainingProgram.id == ProgramEnrollment.program_id,
                    )
                    .where(
                        ProgramEnrollment.organization_id == org,
                        ProgramEnrollment.status == EnrollmentStatus.ACTIVE,
                        TrainingProgram.organization_id == org,
                        TrainingProgram.shift_evaluation_template_id.is_not(None),
                    )
                    .distinct()
                )
            ).scalars()
        )
        if not member_ids:
            return []
        entries = list(
            (
                await self.db.execute(
                    select(ExternalShiftHours)
                    .where(
                        ExternalShiftHours.organization_id == org,
                        ExternalShiftHours.status.in_(_EVALUATED_ENTRY_STATUSES),
                        ExternalShiftHours.external_apparatus_id.in_(evaluated),
                        ExternalShiftHours.user_id.in_(member_ids),
                    )
                    .order_by(
                        ExternalShiftHours.shift_date.desc(),
                        ExternalShiftHours.created_at.desc(),
                    )
                )
            ).scalars()
        )
        states = await self._entry_states(entries, org)
        outstanding = []
        for entry in entries:
            state, scope_key = states[str(entry.id)]
            if state in ("needed", "draft") and scope_key:
                outstanding.append((entry, state, scope_key))
        return outstanding[:limit]

    async def sync_credit_for_organization(self, organization_id: UUID | str) -> None:
        """Re-sync after report review is toggled: the department-shift
        evaluations it decides, not the outside ones, whose visibility follows
        their logged shift whatever the setting."""
        evaluation_ids = list(
            (
                await self.db.execute(
                    select(ShiftEvaluation.id).where(
                        ShiftEvaluation.organization_id == str(organization_id),
                        ShiftEvaluation.status == "submitted",
                        ShiftEvaluation.occasion != EXTERNAL_OCCASION,
                    )
                )
            ).scalars()
        )
        for evaluation_id in evaluation_ids:
            evaluation = await self.get(evaluation_id, organization_id)
            if evaluation is not None:
                await self.sync_credit(evaluation, organization_id)

    # -- Reading -----------------------------------------------------------

    async def get(
        self, evaluation_id: UUID | str, organization_id: UUID | str
    ) -> Optional[ShiftEvaluation]:
        result = await self.db.execute(
            select(ShiftEvaluation).where(
                ShiftEvaluation.id == str(evaluation_id),
                ShiftEvaluation.organization_id == str(organization_id),
            )
        )
        return result.scalar_one_or_none()

    async def visible_to_member(
        self, evaluation: ShiftEvaluation, organization_id: UUID | str
    ) -> bool:
        """Whether the evaluated member may see it, on the shift report's terms."""
        return evaluation.id in await self.visible_ids([evaluation], organization_id)

    async def visible_ids(
        self, evaluations: list[ShiftEvaluation], organization_id: UUID | str
    ) -> set[str]:
        """Which of these the evaluated member may see, decided for the whole
        list at once (a fixed handful of queries however many there are).

        Reads the facts ``evaluation_visible`` needs, in batches; the
        compliance grader batches the same facts for a whole department
        (``training_compliance.load_evaluation_credits``). Finalize and reopen
        re-sync credit through sync_credit_for_shift.
        """
        org = str(organization_id)
        submitted = [e for e in evaluations if e.status == "submitted"]
        outside = [
            e
            for e in submitted
            if (e.occasion or SHIFT_OCCASION) == EXTERNAL_OCCASION
            and e.external_shift_id
        ]
        department = [
            e for e in submitted if (e.occasion or SHIFT_OCCASION) != EXTERNAL_OCCASION
        ]

        entry_statuses: dict[str, Any] = {}
        if outside:
            for entry_id, status in (
                await self.db.execute(
                    select(ExternalShiftHours.id, ExternalShiftHours.status).where(
                        ExternalShiftHours.id.in_(
                            {str(e.external_shift_id) for e in outside}
                        ),
                        ExternalShiftHours.organization_id == org,
                    )
                )
            ).all():
                entry_statuses[str(entry_id)] = getattr(status, "value", status)

        review_required = False
        reports: dict[tuple[str, str], Any] = {}
        finalized: set[str] = set()
        if department:
            config = await self._config(organization_id)
            review_required = bool(config and config.report_review_required)
        on_shift = [e for e in department if e.shift_id]
        if review_required and on_shift:
            shift_ids = {str(e.shift_id) for e in on_shift}
            for shift_id, trainee_id, review_status in (
                await self.db.execute(
                    select(
                        ShiftCompletionReport.shift_id,
                        ShiftCompletionReport.trainee_id,
                        ShiftCompletionReport.review_status,
                    ).where(
                        ShiftCompletionReport.shift_id.in_(shift_ids),
                        ShiftCompletionReport.trainee_id.in_(
                            {str(e.member_id) for e in on_shift}
                        ),
                        ShiftCompletionReport.organization_id == org,
                    )
                )
            ).all():
                # One report per trainee per shift is the rule; should a
                # second exist, the first read decides, as the one-at-a-time
                # read did.
                reports.setdefault(
                    (str(shift_id), str(trainee_id)),
                    getattr(review_status, "value", review_status),
                )
            finalized = {
                str(shift_id)
                for shift_id in (
                    await self.db.execute(
                        select(Shift.id).where(
                            Shift.id.in_(shift_ids),
                            Shift.organization_id == org,
                            Shift.is_finalized.is_(True),
                        )
                    )
                ).scalars()
            }

        visible: set[str] = set()
        for e in submitted:
            key = (str(e.shift_id), str(e.member_id))
            if evaluation_visible(
                e,
                review_required=review_required,
                report_status=reports.get(key),
                has_report=key in reports,
                shift_finalized=str(e.shift_id) in finalized,
                entry_status=entry_statuses.get(str(e.external_shift_id)),
            ):
                visible.add(e.id)
        return visible

    async def list_for_member(
        self,
        member_id: UUID | str,
        organization_id: UUID | str,
        *,
        start_date=None,
        end_date=None,
        member_view: bool = False,
    ) -> list[ShiftEvaluation]:
        query = select(ShiftEvaluation).where(
            ShiftEvaluation.organization_id == str(organization_id),
            ShiftEvaluation.member_id == str(member_id),
            ShiftEvaluation.status == "submitted",
        )
        if start_date is not None:
            query = query.where(ShiftEvaluation.shift_date >= start_date)
        if end_date is not None:
            query = query.where(ShiftEvaluation.shift_date <= end_date)
        query = query.order_by(ShiftEvaluation.shift_date.desc(), ShiftEvaluation.id)
        evaluations = list((await self.db.execute(query)).scalars())
        if member_view:
            visible = await self.visible_ids(evaluations, organization_id)
            evaluations = [e for e in evaluations if e.id in visible]
        return evaluations

    async def averages_by_form(
        self,
        member_id: UUID | str,
        organization_id: UUID | str,
        *,
        start_date=None,
        end_date=None,
        member_view: bool = False,
    ) -> list[dict[str, Any]]:
        """The member's average rating on each evaluation form.

        One figure per form and scale, never pooled: a 1-4 shift evaluation
        and a 1-5 report rating, or two forms on different scales, do not
        average into anything meaningful. Each evaluation weighs the same,
        however many items it rated; one with every item N/A has no rating
        and is left out.
        """
        evaluations = await self.list_for_member(
            member_id,
            organization_id,
            start_date=start_date,
            end_date=end_date,
            member_view=member_view,
        )
        groups: dict[tuple[str, int], dict[str, Any]] = {}
        # Newest first, so each group takes the form's latest name.
        for evaluation in evaluations:
            if evaluation.average_rating is None:
                continue
            snapshot = evaluation.template_snapshot or {}
            values = [
                int(level["value"])
                for level in snapshot.get("scale") or []
                if "value" in level
            ]
            if not values:
                continue
            scale_max = max(values)
            name = snapshot.get("name") or "Shift evaluation"
            key = (str(evaluation.template_id or name), scale_max)
            group = groups.setdefault(
                key,
                {
                    "template_id": evaluation.template_id,
                    "form_name": name,
                    "scale_max": scale_max,
                    "ratings": [],
                },
            )
            group["ratings"].append(float(evaluation.average_rating))
        averages = [
            {
                "template_id": group["template_id"],
                "form_name": group["form_name"],
                "scale_max": group["scale_max"],
                "average": round(sum(group["ratings"]) / len(group["ratings"]), 1),
                "evaluations": len(group["ratings"]),
            }
            for group in groups.values()
        ]
        return sorted(averages, key=lambda a: (a["form_name"].lower(), a["scale_max"]))
