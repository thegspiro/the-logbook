"""
Training Module Configuration API Endpoints

GET  /config          - Any authenticated member can read the visibility settings
PUT  /config          - training.configure (or training.manage) to update them
GET  /my-training     - Member's aggregated training data (respects visibility config)
GET  /my-training/records - Member's full training history, paginated and grouped by year
GET  /members/{user_id}/requirements - training.manage: one member's requirements
"""

from datetime import date, timedelta
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from fastapi.responses import StreamingResponse
from loguru import logger
from sqlalchemy import and_, case, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.dependencies import (
    get_current_user,
    require_permission,
    user_has_permission,
)
from app.core.audit import log_audit_event
from app.core.constants import TRAINING_OFFICER_ROLE_SLUGS
from app.core.database import get_db
from app.core.utils import safe_error_detail
from app.models.apparatus import Apparatus
from app.models.training import (
    BasicApparatus,
    ProgramEnrollment,
    RequirementProgress,
    ShiftCompletionReport,
    SkillEvaluation,
    TrainingCourse,
    TrainingProgram,
    TrainingRecord,
    TrainingRequirement,
    TrainingStatus,
    TrainingSubmission,
    TrainingType,
)
from app.models.user import MemberLeaveOfAbsence, User
from app.schemas.training_module_config import (
    MEMBER_DISCLOSURE_FIELDS,
    MemberVisibilityResponse,
    TrainingModuleConfigResponse,
    TrainingModuleConfigUpdate,
)
from app.services.member_service_history_service import MemberServiceHistoryService
from app.services.requirement_seat import credited_seat_labels
from app.services.shift_evaluation_service import ShiftEvaluationService
from app.services.skills_testing_service import member_skill_expirations
from app.services.training_compliance import (
    CATCH_UP_STATUS,
    NOT_YET_HELD_STATUS,
    STANDING_NOT_CURRENT_MEMBER,
    STANDING_NOT_CURRENT_MEMBER_LABEL,
    credit_through,
    is_current_member,
    load_compliance_grading,
    load_credited_shift_dates,
    load_evaluation_credits,
    load_held_sessions,
    load_knowledge_test_attempts,
    member_join_date,
    tally_standing,
)
from app.services.training_course_names import (
    library_course_names,
    member_course_name,
)
from app.services.training_module_config_service import TrainingModuleConfigService
from app.services.training_program_service import TrainingProgramService
from app.services.training_record_source import record_sources
from app.services.training_requirement_courses import (
    load_required_course_catalog,
)
from app.services.training_service import TrainingService
from app.services.training_waiver_service import (
    fetch_user_waivers,
    get_leave_month_rule,
)
from app.utils.certification_currency import not_renewed
from app.utils.csv_export import for_excel
from app.utils.held_positions import holds_any_position
from app.utils.org_timezone import resolve_org_today
from app.utils.sql_search import LIKE_ESCAPE_CHAR, like_pattern
from app.utils.training_attachments import removal_notices

router = APIRouter()


@router.get("/config", response_model=TrainingModuleConfigResponse)
async def get_training_module_config(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Get training module configuration (any member)."""
    service = TrainingModuleConfigService(db)
    config = await service.get_config(current_user.organization_id)
    return config


async def _assert_apparatus_ids_in_org(
    db: AsyncSession, apparatus_ids: list[str] | None, organization_id: str
) -> None:
    """Refuse a manual-entry apparatus list naming another org's units (XC-1).

    The list may hold ids from either the full Apparatus module or the
    BasicApparatus fallback (whichever ``/scheduling/apparatus-options``
    served the picker), so an id is accepted when it is in the caller's org
    in either table. ``assert_all_in_org`` checks one model, which would
    refuse a legitimate mix.
    """
    requested = {str(aid) for aid in (apparatus_ids or []) if aid}
    if not requested:
        return
    found: set[str] = set()
    for model in (Apparatus, BasicApparatus):
        rows = await db.execute(
            select(model.id)
            .where(model.id.in_(requested))
            .where(model.organization_id == str(organization_id))
        )
        found.update(str(row[0]) for row in rows.all())
    if requested - found:
        raise HTTPException(status_code=400, detail="Invalid apparatus")


@router.put("/config", response_model=TrainingModuleConfigResponse)
async def update_training_module_config(
    updates: TrainingModuleConfigUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("training.configure", "training.manage")
    ),
):
    """Update training module configuration.

    ``training.configure`` is the grant this panel is really about — setting
    how much of an officer's assessment the assessed member may read. It is
    accepted alongside ``training.manage`` rather than replacing it so that a
    department's own customized position keeps the access it already had.

    It does **not** carry the rest of this schema. The same payload can switch
    shift reports off, rewrite the officer's report form, remap apparatus
    skills and change the review workflow — a Membership Coordinator holding
    only ``training.configure`` would otherwise be able to disable a system
    they deliberately do not administer.
    """
    requested = updates.model_dump(exclude_unset=True)
    beyond_disclosure = sorted(set(requested) - MEMBER_DISCLOSURE_FIELDS)
    if beyond_disclosure and not user_has_permission(current_user, "training.manage"):
        raise HTTPException(
            status_code=403,
            detail=(
                "training.manage is required to change these settings: "
                + ", ".join(beyond_disclosure)
            ),
        )

    if "manual_entry_apparatus_ids" in requested:
        await _assert_apparatus_ids_in_org(
            db,
            requested["manual_entry_apparatus_ids"],
            str(current_user.organization_id),
        )

    service = TrainingModuleConfigService(db)
    try:
        config = await service.update_config(
            organization_id=current_user.organization_id,
            updated_by=str(current_user.id),
            **requested,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    return config


@router.get("/visibility", response_model=MemberVisibilityResponse)
async def get_member_visibility(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Get the member visibility flags (lightweight endpoint for frontend)."""
    service = TrainingModuleConfigService(db)
    visibility = await service.get_member_visibility(current_user.organization_id)
    return visibility


async def _resolve_caller_visibility(
    db: AsyncSession, current_user: User
) -> tuple[dict[str, Any], bool, User | None]:
    """What this caller may see of their own training record.

    Shared by ``/my-training`` and ``/my-training/records`` so the officer
    exemption and the visibility flags have one definition: a second copy is
    how two screens come to disagree about what a member may see.
    Returns ``(visibility, is_officer, user_with_roles)``.
    """
    config_service = TrainingModuleConfigService(db)
    visibility = await config_service.get_member_visibility(
        current_user.organization_id
    )

    # Officers see everything — eagerly load roles to avoid MissingGreenlet
    is_officer = False
    user_with_roles = None
    try:
        user_result = await db.execute(
            select(User)
            .where(User.id == current_user.id)
            .options(selectinload(User.roles))
        )
        user_with_roles = user_result.scalar_one_or_none()
        if user_with_roles:
            # Slugs, not names. This compared TRAINING_OFFICER_ROLE_SLUGS
            # against Position.name until 2026-08-26 — the seeded names are
            # "Training Officer" and "Fire Chief", so the check was
            # unconditionally False on every installation and a training
            # officer opening /my-training got the plain member's visibility
            # policy: their own history, hours and narrative hidden from them.
            is_officer = holds_any_position(
                user_with_roles, TRAINING_OFFICER_ROLE_SLUGS
            )
    except Exception as e:
        logger.warning(
            f"Failed to check training officer role for user {current_user.id}: {e}"
        )

    # Report what this caller may actually see, not the raw org policy. Every
    # branch below reads `is_officer or flag`, and the page then re-applies
    # the same flags client-side — so an officer, exempt on the server, still
    # had the sections hidden from them. One source of truth instead: the
    # officer exemption is folded in here and the page just honours what it
    # receives.
    #
    # `allow_member_report_export` is deliberately not folded in: the export
    # endpoint has no officer exemption either (officers export through the
    # reports screen), so flipping it would offer a button that 403s.
    if is_officer:
        visibility = {
            key: (True if key.startswith("show_") else value)
            for key, value in visibility.items()
        }
    return visibility, is_officer, user_with_roles


async def _member_leaves(db: AsyncSession, org_id: str, user_id: str) -> list:
    """A member's active leaves of absence: dates, type, and whether they excuse training.

    The reason is free text and stays with the leave record; the dates and type
    are what explain a reduced target. ``excuses_training`` is false for a leave
    an officer marked exempt, which keeps the member's training requirements
    in force (``training_waiver_service._leave_and_waiver_periods``).
    """
    leaves = (
        (
            await db.execute(
                select(MemberLeaveOfAbsence)
                .where(
                    MemberLeaveOfAbsence.organization_id == org_id,
                    MemberLeaveOfAbsence.user_id == user_id,
                    MemberLeaveOfAbsence.active.is_(True),
                )
                .order_by(MemberLeaveOfAbsence.start_date.desc())
            )
        )
        .scalars()
        .all()
    )
    return [
        {
            "id": str(leave.id),
            "leave_type": getattr(leave.leave_type, "value", leave.leave_type),
            "start_date": str(leave.start_date),
            "end_date": str(leave.end_date) if leave.end_date else None,
            "excuses_training": not leave.exempt_from_training_waiver,
        }
        for leave in leaves
    ]


async def _evaluate_member_requirements(
    db: AsyncSession,
    member: User,
    member_with_roles: User | None,
    org_id: str,
    today: date,
    include_course_checklist: bool = True,
    credit_cutoff: date | None = None,
) -> tuple[list[dict[str, Any]], list[str], float, list[dict[str, Any]]]:
    """Every active requirement that grades ``member``, evaluated.

    ``credit_cutoff`` is a former member's last day of service: their
    records, shifts, evaluations and test attempts after it are left out.

    ``include_course_checklist`` loads the course names a COURSES
    requirement's ``course_checklist`` lists. A caller that will not return
    the per-requirement breakdown passes False and skips that query; the
    checklist is then null, and no figure depends on it.

    One definition for the member's own page and the officer's view of that
    member (CLAUDE.md pitfall 29), so the two cannot disagree about a target,
    a waived month or a status. The requirement set comes from
    ``ComplianceGrading.for_member`` — the same resolution the compliance
    matrix (``get_compliance_matrix``) and the dashboard
    (``compute_org_compliance_tally``) use — so a member's matching compliance
    profile narrows it here exactly as it does there.

    ``member_with_roles`` is the same member with positions eagerly loaded;
    when absent, ``member`` itself must have them loaded, since profile and
    position matching read ``positions`` (unloaded on an AsyncSession it
    raises MissingGreenlet). Returns ``(details, statuses, progress_sum,
    optional_details)``: the last are the matched profile's optional
    requirements, evaluated by the same rules and counted in nothing (owner
    decision 2026-11-21). They go back under their own key, not flagged inside
    ``details``, so no count, sort or overdue list on either screen -- or in a
    bundle cached from before -- can treat one as unmet.
    """
    user_id = str(member.id)
    req_result = await db.execute(
        select(TrainingRequirement).where(
            TrainingRequirement.organization_id == org_id,
            TrainingRequirement.active.is_(True),
        )
    )
    all_requirements = req_result.scalars().all()

    # Which requirements grade this member is decided once, by
    # ComplianceGrading.for_member: the member's highest-priority matching
    # active compliance profile narrows the set, then requirements that do not
    # apply by type, rank, position or join date drop out. My Training used to
    # skip the profile step and list requirements the department never grades
    # the member on (D10).
    grading = await load_compliance_grading(db, str(org_id))
    subject = member_with_roles or member
    member_grading = grading.for_member(subject, list(all_requirements))
    applicable: list[Any] = member_grading.requirements
    optional: list[Any] = member_grading.optional_requirements
    # The loaders below read each requirement's window, so an optional one
    # needs its shifts, evaluations and sessions loaded as well.
    evaluated: list[Any] = applicable + optional
    join_date = member_join_date(member)

    # --- Fetch active waivers + leaves of absence for this user ---
    user_waivers = await fetch_user_waivers(db, org_id, user_id)

    # --- Pre-fetch all training records for this user (no date filter —
    # the shared evaluator handles date windowing per requirement) ---
    all_records_result = await db.execute(
        select(TrainingRecord).where(
            TrainingRecord.organization_id == org_id,
            TrainingRecord.user_id == user_id,
        )
    )
    member_records = list(all_records_result.scalars().all())
    org_include_current = grading.include_current_month
    # Shifts worked, for a requirement counted from attendance, and
    # evaluation credit; full history, as a rolling one anchors its due date
    # on the latest shift or evaluation.
    shift_dates = (
        await load_credited_shift_dates(
            db,
            str(org_id),
            [user_id],
            evaluated,
            today,
            org_include_current,
            full_history=True,
        )
    ).get(user_id, [])
    evaluation_credits = (
        await load_evaluation_credits(
            db,
            str(org_id),
            [user_id],
            evaluated,
            today,
            org_include_current,
            full_history=True,
        )
    ).get(user_id, {})
    held_sessions = await load_held_sessions(db, str(org_id), evaluated)
    knowledge_test_attempts = (
        await load_knowledge_test_attempts(db, str(org_id), [user_id], evaluated)
    ).get(user_id, {})
    if credit_cutoff is not None:
        # A former member: nothing done after their last day counts.
        credit = credit_through(
            credit_cutoff,
            records=member_records,
            shift_dates=shift_dates,
            evaluation_credits=evaluation_credits,
            knowledge_test_attempts=knowledge_test_attempts,
        )
        member_records = credit.records
        shift_dates = credit.shift_dates
        evaluation_credits = credit.evaluation_credits
        knowledge_test_attempts = credit.knowledge_test_attempts
    course_catalog = (
        await load_required_course_catalog(db, str(org_id), evaluated)
        if include_course_checklist
        else None
    )

    # Evaluate every applicable requirement using the shared helper which
    # handles all requirement types (hours, courses, certification,
    # shifts, calls, fallback) and rolling period windows.
    total_progress_pct = 0.0
    requirements_detail: list[dict[str, Any]] = []
    statuses: list[str] = []

    seat_labels = await credited_seat_labels(db, org_id, evaluated)

    def evaluate(req: Any) -> dict[str, Any]:
        detail = TrainingService.evaluate_requirement_detail(
            req,
            member_records,
            today,
            waivers=user_waivers,
            org_include_current_month=org_include_current,
            count_excluded_month=grading.count_excluded_month,
            join_date=join_date,
            shift_dates=shift_dates,
            held_sessions=held_sessions,
            course_catalog=course_catalog,
            evaluation_credits=evaluation_credits,
            knowledge_test_attempts=knowledge_test_attempts,
        )
        # Only time in this seat counts, so the card says so (owner
        # decisions 2026-11-26); None for a requirement that counts any seat.
        detail["credited_seat_label"] = seat_labels.get(str(req.id))
        return detail

    for req in applicable:
        detail = evaluate(req)
        requirements_detail.append(detail)
        # Listed with its deadline, but left out of the summary until the
        # catch-up period ends — the same rule every compliance screen uses.
        if detail["catch_up_deadline"]:
            statuses.append(CATCH_UP_STATUS)
            continue
        # No linked session held yet: listed, graded neither way (W80-9).
        if detail["not_applicable"]:
            statuses.append(NOT_YET_HELD_STATUS)
            continue
        total_progress_pct += detail["progress_percentage"]
        statuses.append(
            TrainingStatus.COMPLETED.value if detail["is_met"] else "not_met"
        )
    optional_detail = [evaluate(req) for req in optional]
    return requirements_detail, statuses, total_progress_pct, optional_detail


@router.get("/my-training")
async def get_my_training_summary(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Get the current member's aggregated training data.
    Respects the organization's visibility configuration.
    Officers always get the full dataset.
    """
    visibility, is_officer, user_with_roles = await _resolve_caller_visibility(
        db, current_user
    )

    org_id = str(current_user.organization_id)
    user_id = str(current_user.id)
    result: dict[str, Any] = {"visibility": visibility}

    # --- Training History ---
    if is_officer or visibility.get("show_training_history", True):
        records_result = await db.execute(
            select(TrainingRecord)
            .where(
                TrainingRecord.organization_id == str(org_id),
                TrainingRecord.user_id == str(user_id),
            )
            # Undated (pending) records first: MySQL sorts NULL last under
            # DESC, so a member with 100 completed records lost their pending
            # ones to the limit.
            .order_by(
                TrainingRecord.completion_date.is_(None).desc(),
                TrainingRecord.completion_date.desc(),
            )
            .limit(100)
        )
        records = records_result.scalars().all()
        record_course_names = await library_course_names(
            db, org_id, (r.course_id for r in records)
        )

        result["training_records"] = [
            {
                "id": str(r.id),
                "course_name": member_course_name(
                    r.course_id, r.course_name, record_course_names
                ),
                "course_code": r.course_code,
                "training_type": (
                    r.training_type.value
                    if hasattr(r.training_type, "value")
                    else str(r.training_type)
                ),
                "status": (
                    None
                    if r.status is None
                    else (
                        r.status.value if hasattr(r.status, "value") else str(r.status)
                    )
                ),
                "completion_date": (
                    str(r.completion_date) if r.completion_date else None
                ),
                "hours_completed": float(r.hours_completed) if r.hours_completed else 0,
                "expiration_date": (
                    str(r.expiration_date) if r.expiration_date else None
                ),
                "instructor": r.instructor,
                "voided_at": r.voided_at.isoformat() if r.voided_at else None,
                "void_reason": r.void_reason,
            }
            for r in records
        ]

    # --- Training Hours Summary (always returned for core stats) ---
    hours_result = await db.execute(
        select(
            func.count(TrainingRecord.id),
            func.coalesce(func.sum(TrainingRecord.hours_completed), 0),
        ).where(
            TrainingRecord.organization_id == org_id,
            TrainingRecord.user_id == user_id,
            TrainingRecord.status == TrainingStatus.COMPLETED,
        )
    )
    row = hours_result.one()

    # Month-to-date alongside the lifetime figure. The dashboard's hours
    # summary is labelled "This month" and adds training to standby and
    # administrative hours; without this it had only the lifetime total to
    # use, so the headline number summed a lifetime figure with two monthly
    # ones and meant nothing. `total_hours` stays lifetime — that is the right
    # reading for "my training record", which is what this endpoint is.
    # The department's date for "this month", for the requirement grading
    # and for certification expiry below: one day for the whole page.
    today = await resolve_org_today(db, org_id)
    month_start = today.replace(day=1)
    # The first of next month: day 1 plus 32 days is always inside it.
    next_month_start = (month_start + timedelta(days=32)).replace(day=1)
    month_result = await db.execute(
        select(
            func.coalesce(func.sum(TrainingRecord.hours_completed), 0),
        ).where(
            TrainingRecord.organization_id == org_id,
            TrainingRecord.user_id == user_id,
            TrainingRecord.status == TrainingStatus.COMPLETED,
            TrainingRecord.completion_date >= month_start,
            TrainingRecord.completion_date < next_month_start,
        )
    )
    # The calendar year to date, which the member's landing tiles report. The
    # lifetime totals above belong to the History tab: the department has no
    # single "training year" (cycles are per requirement), and a lifetime
    # figure beside "your requirements" read as this year's progress.
    year_start = today.replace(month=1, day=1)
    next_year_start = year_start.replace(year=year_start.year + 1)
    ytd_result = await db.execute(
        select(
            func.count(TrainingRecord.id),
            func.coalesce(func.sum(TrainingRecord.hours_completed), 0),
        ).where(
            TrainingRecord.organization_id == org_id,
            TrainingRecord.user_id == user_id,
            TrainingRecord.status == TrainingStatus.COMPLETED,
            TrainingRecord.completion_date >= year_start,
            TrainingRecord.completion_date < next_year_start,
        )
    )
    ytd_row = ytd_result.one()
    # The counts stay regardless — "how many courses have I completed" is
    # history, not hours, and the page's core stat row needs it. Only the two
    # hour figures answer to ``show_training_hours``; a department that hides
    # them must not have them handed back through the same payload.
    hours_summary: dict[str, Any] = {
        "total_records": row[0],
        "completed_courses": row[0],
    }
    if is_officer or visibility.get("show_training_hours", True):
        hours_summary["total_hours"] = float(row[1])
        hours_summary["hours_this_month"] = float(month_result.scalar() or 0)
        hours_summary["year_to_date_hours"] = float(ytd_row[1])
    hours_summary["year_to_date_courses"] = ytd_row[0]
    hours_summary["year"] = today.year
    result["hours_summary"] = hours_summary

    # --- Requirements Summary (always returned for core stats) ---
    shows_requirement_details = is_officer or visibility.get(
        "show_requirement_details", True
    )
    requirements_detail, statuses, total_progress_pct, optional_detail = (
        await _evaluate_member_requirements(
            db,
            current_user,
            user_with_roles,
            org_id,
            today,
            include_course_checklist=shows_requirement_details,
        )
    )

    met_count, total_reqs = tally_standing(statuses)
    avg_compliance = (
        round(total_progress_pct / total_reqs, 1) if total_reqs > 0 else None
    )

    result["requirements_summary"] = {
        "total_requirements": total_reqs,
        "met_requirements": met_count,
        "avg_compliance": avg_compliance,
    }

    # ``cert_expired`` and ``blocks_activity`` exist only to surface a lapsed
    # certification, so hiding certification status has to hide them too —
    # otherwise the requirements list keeps rendering "Certification expired —
    # renew ASAP" for a department that switched certification status off.
    # The requirement still reports itself as unmet, with its progress bar, so
    # what the member loses is the reason rather than the fact.
    # ``expiry_date`` goes with them: it is the date the card reads as
    # "Expired (Mar 14, 2026)" or "On file (Expires ...)", which is the
    # certification status by another name. The explicit flag tells the card
    # the status was withheld, so it shows the bare count rather than reading
    # a withheld date as "Not recorded".
    if not is_officer and not visibility.get("show_certification_status", True):
        for detail in requirements_detail + optional_detail:
            detail.pop("cert_expired", None)
            detail.pop("blocks_activity", None)
            detail.pop("expiry_date", None)
            detail["certification_status_hidden"] = True

    # The *summary* (an average compliance percentage) is the core stat and
    # always goes back. The per-requirement breakdown is what
    # ``show_requirement_details`` names, and until now only the copy nested
    # inside Pipeline Progress honoured it while this one — hours, due dates,
    # overdue-by-N-days — was returned to everybody.
    if shows_requirement_details:
        result["requirements_detail"] = requirements_detail
        result["optional_requirements_detail"] = optional_detail
        # The leave behind a reduced target, so a member reading "11 months
        # on leave" can see which leave it was without asking an officer.
        result["leaves_of_absence"] = await _member_leaves(db, org_id, user_id)
        result["leave_month_rule"] = await get_leave_month_rule(db, org_id)

    # --- Certification Status ---
    if is_officer or visibility.get("show_certification_status", True):
        cert_result = await db.execute(
            select(TrainingRecord)
            .where(
                TrainingRecord.organization_id == org_id,
                TrainingRecord.user_id == user_id,
                # Voided records are cancelled, not completed.
                TrainingRecord.status == TrainingStatus.COMPLETED,
                TrainingRecord.expiration_date.isnot(None),
                not_renewed(),
            )
            .order_by(TrainingRecord.expiration_date.asc())
        )
        certs = cert_result.scalars().all()
        cert_course_names = await library_course_names(
            db, org_id, (c.course_id for c in certs)
        )
        result["certifications"] = [
            {
                "id": str(c.id),
                "course_name": member_course_name(
                    c.course_id, c.course_name, cert_course_names
                ),
                "certification_number": c.certification_number,
                "expiration_date": (
                    str(c.expiration_date) if c.expiration_date else None
                ),
                "is_expired": c.expiration_date < today if c.expiration_date else False,
                "days_until_expiry": (
                    (c.expiration_date - today).days if c.expiration_date else None
                ),
            }
            for c in certs
        ]

    # A passing official skills test lapses only when its template carries a
    # validity period; the service applies the same result-disclosure gate the
    # test screen does, so a withheld result never reveals its pass date here.
    result["skill_test_expirations"] = await member_skill_expirations(
        db, org_id, user_id, is_officer=is_officer, today=today
    )

    # --- Pipeline Progress ---
    if is_officer or visibility.get("show_pipeline_progress", True):
        enrollments_result = await db.execute(
            select(ProgramEnrollment)
            .where(ProgramEnrollment.user_id == str(user_id))
            .order_by(ProgramEnrollment.enrolled_at.desc())
        )
        enrollments = enrollments_result.scalars().all()
        # A linked requirement reads the compliance result (W26-1), so this
        # card and the Training Requirements list above it show one figure.
        program_service = TrainingProgramService(db)
        if await program_service.refresh_linked_progress(list(enrollments)):
            enrollments_result = await db.execute(
                select(ProgramEnrollment)
                .where(ProgramEnrollment.user_id == str(user_id))
                .order_by(ProgramEnrollment.enrolled_at.desc())
                .execution_options(populate_existing=True)
            )
            enrollments = enrollments_result.scalars().all()
        linked_by_program = await program_service.linked_requirement_ids(
            list({str(e.program_id) for e in enrollments})
        )

        # The card named neither the program nor its requirements, so a member
        # enrolled in two programs saw two anonymous progress bars.
        program_ids = list({str(e.program_id) for e in enrollments})
        program_names: dict[str, str] = {}
        if program_ids:
            names = await db.execute(
                select(TrainingProgram.id, TrainingProgram.name).where(
                    TrainingProgram.id.in_(program_ids)
                )
            )
            program_names = {str(row[0]): row[1] for row in names.all()}

        enrollment_list: list[dict[str, Any]] = []
        for enrollment in enrollments:
            entry: dict[str, Any] = {
                "id": str(enrollment.id),
                "program_id": str(enrollment.program_id),
                "program_name": program_names.get(str(enrollment.program_id), ""),
                "status": (
                    None
                    if enrollment.status is None
                    else (
                        enrollment.status.value
                        if hasattr(enrollment.status, "value")
                        else str(enrollment.status)
                    )
                ),
                "progress_percentage": float(enrollment.progress_percentage or 0),
                "enrolled_at": (
                    enrollment.enrolled_at.isoformat()
                    if enrollment.enrolled_at
                    else None
                ),
                "target_completion_date": (
                    str(enrollment.target_completion_date)
                    if enrollment.target_completion_date
                    else None
                ),
                "completed_at": (
                    enrollment.completed_at.isoformat()
                    if enrollment.completed_at
                    else None
                ),
            }

            # Requirement details (if allowed)
            if shows_requirement_details:
                rp_result = await db.execute(
                    select(RequirementProgress).where(
                        RequirementProgress.enrollment_id == str(enrollment.id)
                    )
                )
                rps = rp_result.scalars().all()

                # Batch-fetch requirement names
                req_ids = [str(rp.requirement_id) for rp in rps]
                name_map: dict[str, str] = {}
                if req_ids:
                    names_result = await db.execute(
                        select(TrainingRequirement.id, TrainingRequirement.name).where(
                            TrainingRequirement.id.in_(req_ids)
                        )
                    )
                    name_map = {str(row[0]): row[1] for row in names_result.all()}

                entry["requirements"] = [
                    {
                        "id": str(rp.id),
                        "requirement_id": str(rp.requirement_id),
                        "requirement_name": name_map.get(str(rp.requirement_id), ""),
                        "status": (
                            None
                            if rp.status is None
                            else (
                                rp.status.value
                                if hasattr(rp.status, "value")
                                else str(rp.status)
                            )
                        ),
                        "progress_value": float(rp.progress_value or 0),
                        "progress_percentage": float(rp.progress_percentage or 0),
                        "completed_at": (
                            rp.completed_at.isoformat() if rp.completed_at else None
                        ),
                        "reads_compliance": str(rp.requirement_id)
                        in linked_by_program.get(str(enrollment.program_id), set()),
                    }
                    for rp in rps
                ]

            enrollment_list.append(entry)

        result["enrollments"] = enrollment_list

    # A report is visible to its trainee only once it is approved. The other
    # member-facing reader of this data — ``/shift-completion/my-*`` — passes
    # ``released_only=True`` for exactly this reason; these two queries did
    # not, so a department running ``report_review_required`` showed the
    # trainee draft, pending and flagged reports anyway. ``review_status``
    # defaults to "approved", so a department not using review is unaffected.
    released_only = (
        [] if is_officer else [ShiftCompletionReport.review_status == "approved"]
    )

    # --- Shift Reports ---
    if is_officer or visibility.get("show_shift_reports", True):
        sr_result = await db.execute(
            select(ShiftCompletionReport)
            .where(
                ShiftCompletionReport.organization_id == org_id,
                ShiftCompletionReport.trainee_id == user_id,
                *released_only,
            )
            .order_by(ShiftCompletionReport.shift_date.desc())
            .limit(50)
        )
        shift_reports = sr_result.scalars().all()

        sr_list = []
        for sr in shift_reports:
            report_entry: dict[str, Any] = {
                "id": str(sr.id),
                "shift_date": str(sr.shift_date),
                "hours_on_shift": float(sr.hours_on_shift),
                "calls_responded": sr.calls_responded,
                "call_types": sr.call_types,
                "tasks_performed": sr.tasks_performed,
                "trainee_acknowledged": sr.trainee_acknowledged,
            }

            if is_officer or visibility.get("show_performance_rating", True):
                report_entry["performance_rating"] = sr.performance_rating
            if is_officer or visibility.get("show_areas_of_strength", True):
                report_entry["areas_of_strength"] = sr.areas_of_strength
            if is_officer or visibility.get("show_areas_for_improvement", True):
                report_entry["areas_for_improvement"] = sr.areas_for_improvement
            # Alone among these, the narrative's column default is False —
            # candid officer prose is opt-in, so the fallback has to match.
            if is_officer or visibility.get("show_officer_narrative", False):
                report_entry["officer_narrative"] = sr.officer_narrative
            if is_officer or visibility.get("show_skills_observed", True):
                report_entry["skills_observed"] = sr.skills_observed

            sr_list.append(report_entry)

        result["shift_reports"] = sr_list

    # --- Shift Stats ---
    if is_officer or visibility.get("show_shift_stats", True):
        stats_result = await db.execute(
            select(
                func.count(ShiftCompletionReport.id),
                func.coalesce(func.sum(ShiftCompletionReport.hours_on_shift), 0),
                func.coalesce(func.sum(ShiftCompletionReport.calls_responded), 0),
                func.avg(ShiftCompletionReport.performance_rating),
            ).where(
                ShiftCompletionReport.organization_id == org_id,
                ShiftCompletionReport.trainee_id == user_id,
                *released_only,
            )
        )
        srow = stats_result.one()
        # Counted from ShiftCompletionReport, so these are shifts actually
        # worked and hours actually reported — not the scheduled figures the
        # scheduling module reports under similar names.
        result["shift_stats"] = {
            "shifts_completed": srow[0],
            "hours_reported": float(srow[1]),
            "total_calls": int(srow[2]),
            "avg_rating": round(float(srow[3]), 1) if srow[3] else None,
            # Per form, never pooled with avg_rating's 1-5 report scale.
            "evaluation_averages": await ShiftEvaluationService(db).averages_by_form(
                user_id, org_id, member_view=not is_officer
            ),
        }

    # --- Submission History ---
    if is_officer or visibility.get("show_submission_history", True):
        sub_result = await db.execute(
            select(TrainingSubmission)
            .where(
                TrainingSubmission.organization_id == org_id,
                TrainingSubmission.submitted_by == user_id,
            )
            .order_by(TrainingSubmission.submitted_at.desc())
            .limit(50)
        )
        submissions = sub_result.scalars().all()
        result["submissions"] = [
            {
                "id": str(s.id),
                "course_name": s.course_name,
                "training_type": (
                    s.training_type.value
                    if hasattr(s.training_type, "value")
                    else str(s.training_type)
                ),
                "completion_date": (
                    str(s.completion_date) if s.completion_date else None
                ),
                "hours_completed": float(s.hours_completed) if s.hours_completed else 0,
                "status": (
                    s.status.value if hasattr(s.status, "value") else str(s.status)
                ),
                "submitted_at": s.submitted_at.isoformat() if s.submitted_at else None,
                "reviewed_at": s.reviewed_at.isoformat() if s.reviewed_at else None,
                "file_removals": removal_notices(s.attachments),
            }
            for s in submissions
        ]

    return result


UNDATED_YEAR = "undated"


def _record_year_filter(year: str | None) -> list[Any]:
    """The WHERE clause for one year group of the history, or none for all.

    ``undated`` selects records with no completion date, which belong to no
    year: classes not yet finished, and completed records imported without
    one.
    """
    if year is None:
        return []
    if year == UNDATED_YEAR:
        return [TrainingRecord.completion_date.is_(None)]
    if not year.isdigit() or len(year) != 4:
        raise HTTPException(status_code=400, detail="Invalid year")
    return [func.extract("year", TrainingRecord.completion_date) == int(year)]


@router.get("/members/{user_id}/requirements")
async def get_member_requirements(
    user_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """One member's requirements, as the member sees them on My Training.

    For the training officer's view of a member. Gated on ``training.manage``,
    the permission behind the compliance matrix and a member's training
    records (``GET /training/records``); a member reads their own through
    ``/my-training``, which applies the department's visibility settings.
    The officer exemption from those settings is the same one ``/my-training``
    grants an officer reading their own record.
    """
    org_id = str(current_user.organization_id)
    member = (
        await db.execute(
            select(User)
            .where(User.id == user_id, User.organization_id == org_id)
            .options(selectinload(User.roles))
        )
    ).scalar_one_or_none()
    if member is None:
        raise HTTPException(status_code=404, detail="Member not found")

    # A former member is graded as of the last day they served, so a member
    # who returns finds the figures they left with (owner decision
    # 2026-12-15); ``standing`` labels them. It is None for a current member,
    # whose grade is the summary.
    current = is_current_member(member)
    if current:
        today = await resolve_org_today(db, org_id)
    else:
        today = await MemberServiceHistoryService(db).last_day_of_service_for(member)
    requirements_detail, statuses, total_progress_pct, optional_detail = (
        await _evaluate_member_requirements(
            db,
            member,
            member,
            org_id,
            today,
            credit_cutoff=None if current else today,
        )
    )
    met_count, total_reqs = tally_standing(statuses)

    return {
        "user_id": str(member.id),
        "as_of": str(today),
        "standing": None if current else STANDING_NOT_CURRENT_MEMBER,
        "standing_label": None if current else STANDING_NOT_CURRENT_MEMBER_LABEL,
        "leave_month_rule": await get_leave_month_rule(db, org_id),
        "requirements_summary": {
            "total_requirements": total_reqs,
            "met_requirements": met_count,
            "avg_compliance": (
                round(total_progress_pct / total_reqs, 1) if total_reqs > 0 else None
            ),
        },
        "requirements_detail": requirements_detail,
        "optional_requirements_detail": optional_detail,
        "leaves_of_absence": await _member_leaves(db, org_id, str(member.id)),
    }


@router.get("/my-training/records")
async def get_my_training_records(
    year: str | None = Query(None, max_length=8),
    search: str | None = Query(None, max_length=100),
    training_type: str | None = Query(None, max_length=50),
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=100),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """The member's entire training history, one page at a time.

    ``/my-training`` caps its record list at the newest 100 so the page loads
    quickly, which silently drops the oldest records of a member with a long
    history. This is the uncapped view: ``years`` totals every year the filters
    match, and ``items`` is one page of the requested ``year`` (or of everything
    when no year is given). Answers to the same visibility flags as the summary.
    """
    visibility, is_officer, _ = await _resolve_caller_visibility(db, current_user)
    if not (is_officer or visibility.get("show_training_history", True)):
        raise HTTPException(
            status_code=403,
            detail="Your department does not make training history visible to members.",
        )
    show_hours = is_officer or visibility.get("show_training_hours", True)

    filters: list[Any] = [
        TrainingRecord.organization_id == str(current_user.organization_id),
        TrainingRecord.user_id == str(current_user.id),
    ]
    if search and search.strip():
        pattern = like_pattern(search.strip())
        # A member searches by the name they are shown, which for a record
        # linked to a library course is that course's name, not the stored one.
        filters.append(
            or_(
                TrainingRecord.course_name.ilike(pattern, escape=LIKE_ESCAPE_CHAR),
                TrainingRecord.course_id.in_(
                    select(TrainingCourse.id).where(
                        TrainingCourse.organization_id
                        == str(current_user.organization_id),
                        TrainingCourse.name.ilike(pattern, escape=LIKE_ESCAPE_CHAR),
                    )
                ),
            )
        )
    if training_type:
        try:
            filters.append(TrainingRecord.training_type == TrainingType(training_type))
        except ValueError:
            raise HTTPException(status_code=400, detail="Invalid training type")
    year_filters = _record_year_filter(year)

    year_col = func.extract("year", TrainingRecord.completion_date)
    counted = (
        TrainingRecord.status == TrainingStatus.COMPLETED,
        TrainingRecord.voided_at.is_(None),
    )
    # Hours come only from completed, unvoided records; every record counts.
    counted_hours = func.coalesce(
        func.sum(case((and_(*counted), TrainingRecord.hours_completed), else_=0)),
        0,
    )
    aggregate_columns: list[Any] = [year_col, func.count(TrainingRecord.id)]
    if show_hours:
        aggregate_columns.append(counted_hours)
    aggregate_result = await db.execute(
        select(*aggregate_columns).where(*filters).group_by(year_col)
    )
    years: list[dict[str, Any]] = []
    for row in aggregate_result.all():
        entry: dict[str, Any] = {
            "year": str(int(row[0])) if row[0] is not None else UNDATED_YEAR,
            "records": row[1],
            "months": [],
        }
        if show_hours:
            entry["hours"] = float(row[2])
        years.append(entry)

    # The same totals per calendar month, so the history can head each month
    # with its whole total even while only one page of its rows is loaded.
    # A separate query rather than summing these into the year figures: the
    # year totals stay exactly what they were. Only months with a record
    # appear; undated records have no month and keep an empty list.
    month_col = func.extract("month", TrainingRecord.completion_date)
    month_columns: list[Any] = [
        year_col.label("year"),
        month_col.label("month"),
        func.count(TrainingRecord.id).label("records"),
    ]
    if show_hours:
        month_columns.append(counted_hours.label("hours"))
    month_result = await db.execute(
        select(*month_columns)
        .where(*filters, TrainingRecord.completion_date.is_not(None))
        .group_by(year_col, month_col)
    )
    by_year = {y["year"]: y for y in years}
    for month_row in month_result.mappings():
        year_entry = by_year.get(str(int(month_row["year"])))
        if year_entry is None:
            continue
        month_entry: dict[str, Any] = {
            "month": f"{int(month_row['year']):04d}-{int(month_row['month']):02d}",
            "records": month_row["records"],
        }
        if show_hours:
            month_entry["hours"] = float(month_row["hours"])
        year_entry["months"].append(month_entry)
    for year_entry in years:
        year_entry["months"].sort(key=lambda m: m["month"], reverse=True)
    # Newest year first, undated records (no year) ahead of all of them.
    years.sort(key=lambda y: (y["year"] == UNDATED_YEAR, y["year"]), reverse=True)

    total = (
        await db.execute(
            select(func.count(TrainingRecord.id)).where(*filters, *year_filters)
        )
    ).scalar() or 0
    records_result = await db.execute(
        select(TrainingRecord)
        .where(*filters, *year_filters)
        .order_by(
            TrainingRecord.completion_date.is_(None).desc(),
            TrainingRecord.completion_date.desc(),
            TrainingRecord.id,
        )
        .offset((page - 1) * page_size)
        .limit(page_size)
    )
    page_records = records_result.scalars().all()
    page_course_names = await library_course_names(
        db, str(current_user.organization_id), (r.course_id for r in page_records)
    )
    page_sources = await record_sources(
        db, str(current_user.organization_id), page_records
    )
    items: list[dict[str, Any]] = []
    for r in page_records:
        source = page_sources[str(r.id)]
        item: dict[str, Any] = {
            "id": str(r.id),
            "course_name": member_course_name(
                r.course_id, r.course_name, page_course_names
            ),
            "course_code": r.course_code,
            "training_type": (
                r.training_type.value
                if hasattr(r.training_type, "value")
                else str(r.training_type)
            ),
            "status": r.status.value if r.status else "",
            "completion_date": str(r.completion_date) if r.completion_date else None,
            "expiration_date": str(r.expiration_date) if r.expiration_date else None,
            "instructor": r.instructor,
            "voided_at": r.voided_at.isoformat() if r.voided_at else None,
            "void_reason": r.void_reason,
            "source": source.kind,
            "source_label": source.label,
            # Why a certificate on this record is gone (owner decision
            # 2026-11-23): retention or the malware scan, and when.
            "file_removals": removal_notices(r.attachments),
        }
        if show_hours:
            item["hours_completed"] = (
                float(r.hours_completed) if r.hours_completed else 0
            )
        items.append(item)

    return {
        "items": items,
        "total": total,
        "page": page,
        "page_size": page_size,
        "years": years,
    }


@router.get("/my-training/export")
async def export_my_training(
    format: str = Query("csv", pattern=r"^(csv|pdf)$"),
    start_date: date | None = Query(None),
    end_date: date | None = Query(None),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Download the current member's own training history as CSV or PDF.

    Gated by the organization's ``allow_member_report_export`` setting so that
    officers control whether members may export their own records, and by the
    same visibility flags the page honours — an export is not a way around
    them. Omitting ``start_date`` returns the member's entire history (e.g.
    for an outside audit or a prospective employer).
    """
    config_service = TrainingModuleConfigService(db)
    config = await config_service.get_config(current_user.organization_id)
    if not config.allow_member_report_export:
        raise HTTPException(
            status_code=403,
            detail="Member training export is disabled for this organization.",
        )

    # The export is the training history, so it has to answer to the same
    # flags the page does — otherwise enabling export hands back in a CSV
    # exactly what ``show_training_history`` was set to withhold.
    if not config.show_training_history:
        raise HTTPException(
            status_code=403,
            detail=(
                "Your department does not make training history visible to "
                "members, so it cannot be exported."
            ),
        )

    from app.services.training_enhancement_service import ReportExportService

    export_service = ReportExportService(db)
    user_id = str(current_user.id)
    include_certifications = bool(config.show_certification_status)

    await log_audit_event(
        db=db,
        event_type="my_training_record_exported",
        event_category="training",
        severity="info",
        event_data={
            "format": format,
            "start_date": start_date.isoformat() if start_date else None,
            "end_date": end_date.isoformat() if end_date else None,
        },
        user_id=user_id,
        organization_id=str(current_user.organization_id),
    )

    try:
        if format == "pdf":
            pdf_buf = await export_service.generate_individual_pdf(
                user_id,
                current_user.organization_id,
                start_date=start_date,
                end_date=end_date,
                include_certifications=include_certifications,
                generated_by=current_user.full_name,
            )
            return StreamingResponse(
                pdf_buf,
                media_type="application/pdf",
                headers={
                    "Content-Disposition": (
                        'attachment; filename="my_training_record.pdf"'
                    )
                },
            )

        csv_content = await export_service.generate_individual_csv(
            user_id,
            current_user.organization_id,
            start_date=start_date,
            end_date=end_date,
            include_certifications=include_certifications,
        )
        return Response(
            content=for_excel(csv_content),
            media_type="text/csv",
            headers={
                "Content-Disposition": ('attachment; filename="my_training_record.csv"')
            },
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.get("/skill-names")
async def get_skill_evaluation_names(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("training.configure", "training.manage")
    ),
):
    """Return a list of active SkillEvaluation names.

    Used by the settings panel to show which apparatus-type
    skill names match formal SkillEvaluation records.
    """
    result = await db.execute(
        select(
            SkillEvaluation.id,
            SkillEvaluation.name,
            SkillEvaluation.category,
        )
        .where(
            SkillEvaluation.organization_id == str(current_user.organization_id),
            SkillEvaluation.active.is_(True),
        )
        .order_by(SkillEvaluation.name)
    )
    return [
        {
            "id": row.id,
            "name": row.name,
            "category": row.category,
        }
        for row in result.all()
    ]
