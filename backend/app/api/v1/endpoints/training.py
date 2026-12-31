"""
Training API Endpoints

Endpoints for training management including courses, records, requirements, and reports.
"""

import calendar
import csv
import math
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from typing import Any, Iterator, TypedDict
from uuid import UUID

from dateutil.relativedelta import relativedelta
from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    File,
    HTTPException,
    Query,
    Response,
    UploadFile,
    status,
)
from loguru import logger
from pydantic import BaseModel
from sqlalchemy import and_, exists, func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.dependencies import (
    AtStation,
    _collect_user_permissions,
    _has_permission,
    can_view_officer_training_data,
    get_current_user,
    require_permission,
    user_has_permission,
)
from app.api.draft_visibility import event_visible_clause
from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.utils import (
    generate_uuid,
    list_within_detail_limit,
    safe_error_detail,
)
from app.models.event import Event, EventRSVP
from app.models.training import (
    CourseClass,
    DueDateType,
    RequirementType,
    SkillEvaluation,
    SubmissionStatus,
    TrainingCategory,
    TrainingCourse,
    TrainingProgram,
    TrainingRecord,
    TrainingRequirement,
    TrainingSession,
    TrainingStatus,
    TrainingSubmission,
    TrainingType,
)
from app.models.user import ACTIVE_ACCOUNT_STATUSES, User
from app.schemas.column_bounds import FLOAT32_MAX
from app.schemas.enum_validation import validate_enum_value
from app.schemas.training import (
    MAX_TRAINING_CSV_ROWS,
    BulkTrainingRecordCreate,
    BulkTrainingRecordResult,
    CertAlertSettings,
    CertAlertSettingsUpdate,
    ComplianceSummary,
    CourseLinkCourse,
    CourseLinkHistory,
    CourseLinkHistoryItem,
    CourseLinkName,
    CourseLinkRequest,
    CourseLinkResult,
    CourseLinkSpelling,
    CourseLinksView,
    CourseMappingEntry,
    CourseUnlinkResult,
    DoubleCreditPair,
    DoubleCreditRecord,
    DoubleCreditView,
    DuplicateWarning,
    HistoricalImportConfirmRequest,
    HistoricalImportParsedRow,
    HistoricalImportRecheckResponse,
    RequirementChangeScope,
    RequirementOverrideCreate,
    RequirementOverrideResponse,
    RequirementProgress,
    TrainingCategoryCreate,
    TrainingCategoryResponse,
    TrainingCategoryUpdate,
    TrainingCourseCreate,
    TrainingCourseResponse,
    TrainingCourseUpdate,
    TrainingRecordCreate,
    TrainingRecordResponse,
    TrainingRecordUpdate,
    TrainingReport,
    TrainingRequirementCreate,
    TrainingRequirementDeletionImpact,
    TrainingRequirementReference,
    TrainingRequirementResponse,
    TrainingRequirementUpdate,
    UserTrainingStats,
    grandfathering_error,
    moved_period_day_errors,
)
from app.services.cert_alert_service import restart_expiry_alerts
from app.services.event_audience_service import (
    TRAINING_RECORD_MASKED_FIELDS,
    mask_training_record,
    masked_training_record_ids,
)
from app.services.imported_signup_service import ImportedSignupService
from app.services.member_service_history_service import MemberServiceHistoryService
from app.services.member_supervisor_service import MemberSupervisorService
from app.services.qualification_service import (
    QUALIFICATIONS,
    QualificationService,
    department_qualification_labels,
)
from app.services.requirement_override_service import (
    RequirementOverrideService,
    accepts_override,
    holds_chief_position,
)
from app.services.requirement_seat import credited_seat_labels, settle_credited_seat
from app.services.training_category_service import TrainingCategoryService
from app.services.training_compliance import (
    STANDING_NOT_APPLICABLE,
    STANDING_NOT_CURRENT_MEMBER,
    STANDING_NOT_CURRENT_MEMBER_LABEL,
    UNGRADED_STATUSES,
    OrgComplianceTally,
    credit_through,
    evaluate_member_requirement,
    get_requirement_date_window,
    grade_members,
    is_current_member,
    load_compliance_grading,
    load_credited_shift_dates,
    load_evaluation_credits,
    load_graded_records,
    load_held_sessions,
    load_knowledge_test_attempts,
    member_join_date,
    tally_standing,
)
from app.services.training_course_links import (
    CourseLinkBusy,
    TrainingCourseLinkService,
    UnlinkedName,
)
from app.services.training_course_names import (
    library_course_names,
    member_course_name,
)
from app.services.training_credit_duplicates import (
    DuplicateCreditPair,
    keep_both,
    list_open_flags,
    submission_record_ids,
)
from app.services.training_import_rows import (
    RepeatCheck,
    first_reasons,
    hours_between,
    read_hours,
    read_passed,
    too_long_errors,
)
from app.services.training_record_notices import (
    CHANGED,
    VOIDED,
    describe_changes,
    send_training_record_notice,
    snapshot,
)
from app.services.training_record_source import (
    SOURCE_IMPORTED,
    ledger_csv_imports,
    record_sources,
)
from app.services.training_requirement_removal import (
    purge_requirement,
    remove_requirement,
    requirement_references,
)
from app.services.training_service import TrainingService
from app.services.training_waiver_service import fetch_org_waivers, fetch_user_waivers
from app.services.upload_scanning import reject_if_malicious
from app.utils.certification_currency import held_by_current_member, not_renewed
from app.utils.csv_reading import surplus_values_problem
from app.utils.membership import effective_member_class
from app.utils.org_locks import SIGNUP_MATCHING, lock_organization_scope
from app.utils.org_scoping import assert_all_in_org
from app.utils.org_timezone import resolve_org_today
from app.utils.upload_limits import read_upload_limited

router = APIRouter()

MAX_TRAINING_CSV_BYTES = 10 * 1024 * 1024
# The largest page GET /training/records serves; see list_records.
MAX_TRAINING_RECORDS_PAGE = 500


@router.get("/dashboard-summary")
async def get_training_dashboard_summary(
    expiration_days: int = Query(90, ge=1, le=365),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """Return bounded, officer-authorized data for training dashboard widgets.

    This deliberately replaces the dashboard's former downloads of the complete
    user and training-record collections.  Member names are only returned from
    this ``training.manage`` endpoint, whose callers can already open both the
    member and training detail views.  Count-only validation data never contains
    member identity fields.
    """
    org_id = current_user.organization_id
    today = await resolve_org_today(db, org_id)
    now = datetime.now(timezone.utc)
    year_start = date(today.year, 1, 1)
    recent_start = today - timedelta(days=30)
    cutoff = today + timedelta(days=expiration_days)

    # positions eager-loaded: the applicability check reads each member's
    # role ids, and a lazy load per member raises MissingGreenlet here.
    members = list(
        (
            await db.execute(
                select(User)
                .options(selectinload(User.positions))
                .where(
                    User.organization_id == org_id,
                    User.status.in_(ACTIVE_ACCOUNT_STATUSES),
                    User.compliance_exempt.is_(False),
                    User.deleted_at.is_(None),
                )
            )
        )
        .scalars()
        .all()
    )
    requirements = list(
        (
            await db.execute(
                select(TrainingRequirement).where(
                    TrainingRequirement.organization_id == org_id,
                    TrainingRequirement.active.is_(True),
                )
            )
        )
        .scalars()
        .all()
    )
    # The same resolution the compliance matrix and compute_org_compliance_pct
    # use: a member's requirement set comes through their compliance profile
    # and their standing through classify_standing with the profile's
    # thresholds. This card links into the matrix, and used to grade every
    # applicable requirement at a fixed 100% instead (TR4-3).
    grading = await load_compliance_grading(db, str(org_id))
    # Only the records the grader can read, plus the three lists this
    # response builds from the same rows below — not every record the
    # department ever logged (TR2-4).
    completed = TrainingRecord.status == TrainingStatus.COMPLETED
    records = await load_graded_records(
        db,
        str(org_id),
        [m.id for m in members],
        requirements,
        today,
        grading.include_current_month,
        also=(
            and_(completed, TrainingRecord.expiration_date.between(today, cutoff)),
            and_(
                completed, TrainingRecord.completion_date.between(recent_start, today)
            ),
            and_(completed, TrainingRecord.completion_date.between(year_start, today)),
        ),
    )
    by_user: dict[str, list[TrainingRecord]] = {}
    for record in records:
        by_user.setdefault(str(record.user_id), []).append(record)
    shifts_by_user = await load_credited_shift_dates(
        db,
        str(org_id),
        [m.id for m in members],
        requirements,
        today,
        grading.include_current_month,
    )
    evaluations_by_user = await load_evaluation_credits(
        db,
        str(org_id),
        [m.id for m in members],
        requirements,
        today,
        grading.include_current_month,
    )
    held_sessions = await load_held_sessions(db, str(org_id), requirements)
    knowledge_attempts_by_user = await load_knowledge_test_attempts(
        db, str(org_id), [m.id for m in members], requirements
    )
    waivers = await fetch_org_waivers(db, str(org_id))

    compliant = 0
    not_applicable = 0
    intervention: list[dict] = []
    risk_counts: dict[str, int] = {str(req.id): 0 for req in requirements}
    applicable_counts: dict[str, int] = {str(req.id): 0 for req in requirements}
    for member in members:
        member_grading = grading.for_member(member, requirements)
        join_date = member_join_date(member)
        unmet: list[str] = []
        statuses: list[str] = []
        for req in member_grading.requirements:
            req_status, _, _ = _evaluate_member_requirement(
                req,
                by_user.get(str(member.id), []),
                today,
                waivers=waivers.get(str(member.id), []),
                org_include_current_month=grading.include_current_month,
                count_excluded_month=grading.count_excluded_month,
                join_date=join_date,
                shift_dates=shifts_by_user.get(str(member.id), []),
                held_sessions=held_sessions,
                evaluation_credits=evaluations_by_user.get(str(member.id), {}),
                knowledge_test_attempts=knowledge_attempts_by_user.get(
                    str(member.id), {}
                ),
            )
            statuses.append(req_status)
            # Inside an existing member's catch-up period, or with no session
            # held yet, the requirement is neither unmet nor part of the
            # at-risk denominator.
            if req_status in UNGRADED_STATUSES:
                continue
            applicable_counts[str(req.id)] += 1
            if req_status != TrainingStatus.COMPLETED.value:
                unmet.append(str(req.id))
                risk_counts[str(req.id)] += 1
        standing, _ = grading.classify(member_grading, *tally_standing(statuses))
        if standing == STANDING_NOT_APPLICABLE:
            # Nothing grades this member: outside the percentage entirely,
            # not a compliant member (TR4-4).
            not_applicable += 1
        elif standing == "compliant":
            compliant += 1
        # The intervention list stays "any open item", not "not compliant":
        # it backs the matrix's status=noncompliant deep link, which filters
        # on open items so a member under a sub-100% threshold who still has
        # one is not hidden from the coordinator sent to find them.
        if unmet:
            intervention.append(
                {
                    "member_id": str(member.id),
                    "member_name": member.display_name or member.username,
                    "unmet_count": len(unmet),
                    "requirement_id": unmet[0],
                }
            )

    # Which of them a later record has renewed is asked of the database: the
    # renewal need not be among the rows loaded above.
    current_ids = set(
        await db.scalars(
            select(TrainingRecord.id).where(
                TrainingRecord.organization_id == str(org_id),
                completed,
                TrainingRecord.expiration_date.between(today, cutoff),
                not_renewed(),
            )
        )
    )
    # Soonest first: the card lists five, and they must be the five to act on.
    expiring_records = sorted(
        (r for r in records if r.id in current_ids),
        key=lambda r: r.expiration_date or date.max,
    )
    user_map = {str(m.id): m for m in members}
    recent = sorted(
        [
            r
            for r in records
            if r.status == TrainingStatus.COMPLETED
            and r.completion_date
            and recent_start <= r.completion_date <= today
        ],
        # The filter above keeps only records with a completion date.
        key=lambda r: r.completion_date or date.min,
        reverse=True,
    )
    year_records = [
        r
        for r in records
        if r.status == TrainingStatus.COMPLETED
        and r.completion_date
        and year_start <= r.completion_date <= today
    ]
    total_hours = round(sum(r.hours_completed or 0 for r in year_records), 2)

    pending = (
        await db.scalar(
            select(func.count(TrainingSubmission.id)).where(
                TrainingSubmission.organization_id == org_id,
                TrainingSubmission.status == SubmissionStatus.PENDING_REVIEW,
            )
        )
        or 0
    )

    # What the department has built so far. The dashboard's setup guide ticks
    # its steps off these, so a fresh install is walked through courses,
    # requirements, a first session and (optionally) a program.
    active_courses = (
        await db.scalar(
            select(func.count(TrainingCourse.id)).where(
                TrainingCourse.organization_id == org_id,
                TrainingCourse.active.is_(True),
            )
        )
        or 0
    )
    training_sessions = (
        await db.scalar(
            select(func.count(TrainingSession.id)).where(
                TrainingSession.organization_id == org_id,
            )
        )
        or 0
    )
    active_programs = (
        await db.scalar(
            select(func.count(TrainingProgram.id)).where(
                TrainingProgram.organization_id == org_id,
                TrainingProgram.active.is_(True),
                TrainingProgram.is_template.is_(False),
            )
        )
        or 0
    )

    capacity_query = (
        select(TrainingSession, Event)
        .join(Event, TrainingSession.event_id == Event.id)
        .where(
            TrainingSession.organization_id == org_id,
            Event.start_datetime >= now,
            Event.max_attendees.isnot(None),
            Event.is_cancelled.isnot(True),
        )
    )
    # The same draft rule as the training calendar (owner decision
    # 2026-11-23): a training manager sees a Training draft, not another
    # type's draft that kept a session.
    visible = event_visible_clause(current_user)
    if visible is not None:
        capacity_query = capacity_query.where(visible)
    session_rows = (
        await db.execute(capacity_query.order_by(Event.start_datetime).limit(5))
    ).all()
    capacities = []
    for session, event in session_rows:
        # The query above keeps only events with a cap.
        if event.max_attendees is None:
            continue
        registered = (
            await db.scalar(
                select(func.count(EventRSVP.id)).where(
                    EventRSVP.event_id == event.id,
                    EventRSVP.status == "going",
                )
            )
            or 0
        )
        capacities.append(
            {
                "session_id": str(session.id),
                "title": event.title,
                "start_datetime": event.start_datetime.isoformat(),
                "capacity": event.max_attendees,
                "registered": registered,
                "remaining": max(0, event.max_attendees - registered),
            }
        )

    tracked = len(members)
    graded_members = tracked - not_applicable
    return {
        "widget_metadata": {
            key: {"module": "training", "permission": "training.manage"}
            for key in (
                "compliance-overview",
                "upcoming-expirations",
                "recent-completions",
                "training-hours",
                "requirements-status",
                "members-needing-intervention",
                "upcoming-session-capacity",
                "pending-validation",
                "requirements-at-risk",
            )
        },
        "stats": {
            "total_members": tracked,
            "tracked_members": tracked,
            "active_requirements": len(requirements),
            "active_courses": active_courses,
            "training_sessions": training_sessions,
            "active_programs": active_programs,
            "graded_members": graded_members,
            "not_applicable_members": not_applicable,
            "compliant_members": compliant,
            # The Admin hub's figure, to its one decimal: one department must
            # not read 67% here and 66.7% there (pitfall 29). None when no
            # member is graded against anything: an empty population is not
            # applicable, not 100%.
            "compliance_percentage": OrgComplianceTally(
                compliant=compliant,
                graded=graded_members,
                not_applicable=not_applicable,
                active_requirements=len(requirements),
            ).pct,
            "expiring_count": len(expiring_records),
            "completions_last_30_days": len(recent),
            "total_hours_this_year": total_hours,
            "average_hours_per_member": (
                round(total_hours / tracked, 1) if tracked else 0
            ),
        },
        "expirations": [
            {
                "id": str(r.id),
                "member_id": str(r.user_id),
                "member_name": user_map[str(r.user_id)].display_name
                or user_map[str(r.user_id)].username,
                "course_name": r.course_name,
                "expiration_date": expiry.isoformat(),
                "days_left": (expiry - today).days,
            }
            for r in expiring_records[:5]
            if (expiry := r.expiration_date)
        ],
        "recent_completions": [
            {
                "id": str(r.id),
                "member_id": str(r.user_id),
                "member_name": user_map[str(r.user_id)].display_name
                or user_map[str(r.user_id)].username,
                "course_name": r.course_name,
                "completion_date": completed_on.isoformat(),
                "hours_completed": r.hours_completed or 0,
            }
            for r in recent[:5]
            if (completed_on := r.completion_date)
        ],
        "requirements": [
            {
                "id": str(r.id),
                "name": r.name,
                "due_date": r.due_date.isoformat() if r.due_date else None,
            }
            for r in sorted(
                requirements, key=lambda r: (r.due_date or date.max, r.name.lower())
            )[:5]
        ],
        "members_needing_intervention": sorted(
            intervention, key=lambda x: x["unmet_count"], reverse=True
        )[:5],
        "upcoming_session_capacity": capacities,
        "pending_validation": {"count": pending},
        "requirements_at_risk": [
            {
                "requirement_id": str(r.id),
                "name": r.name,
                "members_at_risk": risk_counts[str(r.id)],
                "applicable_members": applicable_counts[str(r.id)],
            }
            for r in sorted(
                requirements, key=lambda r: (-risk_counts[str(r.id)], r.name.lower())
            )[:5]
            if risk_counts[str(r.id)] > 0
        ],
    }


async def _require_self_or_training_officer(
    db: AsyncSession, current_user: User, user_id: UUID
) -> None:
    """Authorize a per-member training-PII read.

    Training stats/compliance/reports can expose certifications and scores that
    are not roster-public, so a member may only read their own unless they hold
    ``training.manage`` (mirrors the gate on GET /records) or supervise the
    member today (owner decision 2026-11-01, crew views: a line officer sees
    their crew's training standing). The supervisor check is made per request
    against the dated assignments and the caller's department, so an ended
    assignment or another department's member grants nothing.
    """
    if str(user_id) == str(current_user.id):
        return
    if _has_permission("training.manage", _collect_user_permissions(current_user)):
        return
    if await MemberSupervisorService(db).is_current_supervisor(
        str(current_user.organization_id), str(current_user.id), str(user_id)
    ):
        return
    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail="Not authorized to view this member's training data",
    )


def _member_requirement_response(requirement) -> TrainingRequirementResponse:
    """Return a requirement without checklist steps reserved for officers.

    Mirrors the sanitization in training_programs.py: steps flagged
    ``member_visible: false`` (background checks, reference calls, …) must not
    reach members through this route either.
    """
    response: TrainingRequirementResponse = TrainingRequirementResponse.model_validate(
        requirement
    )
    member_view: TrainingRequirementResponse = response.model_copy(
        update={
            "checklist_items": [
                item for item in (response.checklist_items or []) if item.member_visible
            ]
        }
    )
    return member_view


# Training Courses


def _course_link_view(name: UnlinkedName) -> CourseLinkName:
    return CourseLinkName(
        key=name.key,
        label=name.label,
        spellings=[
            CourseLinkSpelling(name=s.name, records=s.records) for s in name.spellings
        ],
        records=name.records,
        members=len(name.members),
        first_date=name.first_date,
        last_date=name.last_date,
        suggested_course=(
            CourseLinkCourse.model_validate(name.suggested_course)
            if name.suggested_course
            else None
        ),
    )


@router.get("/course-links", response_model=CourseLinksView)
async def list_course_links(
    search: str | None = Query(None, max_length=100),
    offset: int = Query(0, ge=0),
    limit: int = Query(25, ge=1, le=100),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    The names training records with no library course carry, each with a
    suggested course.

    Spellings that differ only in case, punctuation, a trailing provider id or
    a "CAPCE" prefix are grouped as one name. Most records first.

    **Requires permission: training.manage**
    """
    service = TrainingCourseLinkService(db)
    names = await service.unlinked_names(str(current_user.organization_id))
    suggested = [n for n in names if n.suggested_course]
    if search and search.strip():
        needle = search.strip().casefold()
        names = [
            n
            for n in names
            if any(needle in s.name.casefold() for s in n.spellings)
            or (n.suggested_course and needle in n.suggested_course.name.casefold())
        ]
    courses = await service.library(str(current_user.organization_id))
    return CourseLinksView(
        items=[_course_link_view(n) for n in names[offset : offset + limit]],
        total=len(names),
        offset=offset,
        limit=limit,
        suggested_names=len(suggested),
        suggested_records=sum(n.records for n in suggested),
        courses=[CourseLinkCourse.model_validate(c) for c in courses],
    )


@router.post("/course-links", response_model=CourseLinkResult)
async def link_course_name(
    payload: CourseLinkRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Link every training record carrying a name, and no course, to a library
    course. The records take the course's category and training type; each
    keeps its own name, date and hours. Records that already have a course are
    left alone, so linking a name twice changes nothing.

    **Requires permission: training.manage**
    """
    try:
        result = await TrainingCourseLinkService(db).link(
            str(current_user.organization_id),
            payload.key,
            str(payload.course_id),
            linked_by=str(current_user.id),
        )
    except CourseLinkBusy as e:
        await db.rollback()
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    await db.commit()
    await log_audit_event(
        db=db,
        event_type="training_course_name_linked",
        event_category="training",
        severity="info",
        event_data={"course_id": str(payload.course_id), "records": result.records},
        user_id=str(current_user.id),
        username=current_user.username,
    )
    return CourseLinkResult(names=result.names, records=result.records)


@router.post("/course-links/link-suggested", response_model=CourseLinkResult)
async def link_suggested_course_names(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Link every name that has a suggested course to that course, as linking
    each one would.

    **Requires permission: training.manage**
    """
    try:
        result = await TrainingCourseLinkService(db).link_suggested(
            str(current_user.organization_id), linked_by=str(current_user.id)
        )
    except CourseLinkBusy as e:
        await db.rollback()
        raise HTTPException(status_code=409, detail=str(e))
    await db.commit()
    await log_audit_event(
        db=db,
        event_type="training_course_names_linked",
        event_category="training",
        severity="info",
        event_data={"names": result.names, "records": result.records},
        user_id=str(current_user.id),
        username=current_user.username,
    )
    return CourseLinkResult(names=result.names, records=result.records)


@router.get("/course-links/history", response_model=CourseLinkHistory)
async def course_link_history(
    offset: int = Query(0, ge=0),
    limit: int = Query(10, ge=1, le=100),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    The department's course links, newest first, with who made and undid each.

    **Requires permission: training.manage**
    """
    links, total = await TrainingCourseLinkService(db).history(
        str(current_user.organization_id), offset, limit
    )
    people = {
        str(u.id): f"{u.first_name or ''} {u.last_name or ''}".strip() or u.username
        for u in (
            await db.execute(
                select(User).where(
                    User.organization_id == current_user.organization_id,
                    User.id.in_(
                        {
                            i
                            for link in links
                            for i in (link.linked_by, link.undone_by)
                            if i
                        }
                    ),
                )
            )
        )
        .scalars()
        .all()
    }
    return CourseLinkHistory(
        items=[
            CourseLinkHistoryItem(
                id=link.id,
                course_id=link.course_id,
                course_name=link.course_name,
                label=link.label,
                record_count=link.record_count,
                linked_by_name=people.get(str(link.linked_by)),
                linked_at=link.linked_at,
                undone_at=link.undone_at,
                undone_by_name=people.get(str(link.undone_by)),
            )
            for link in links
        ],
        total=total,
        offset=offset,
        limit=limit,
    )


@router.post("/course-links/{link_id}/undo", response_model=CourseUnlinkResult)
async def undo_course_link(
    link_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Put a link's records back as they were: no course, and the category and
    training type each had before. A record changed since the link, or linked
    to another course by hand, keeps its course.

    **Requires permission: training.manage**
    """
    try:
        result = await TrainingCourseLinkService(db).unlink(
            str(current_user.organization_id), str(link_id), str(current_user.id)
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    await db.commit()
    await log_audit_event(
        db=db,
        event_type="training_course_link_undone",
        event_category="training",
        severity="info",
        event_data={
            "link_id": str(link_id),
            "reverted": result.reverted,
            "kept": result.kept,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    return CourseUnlinkResult(reverted=result.reverted, kept=result.kept)


def _double_credit_record(record: TrainingRecord) -> DoubleCreditRecord:
    return DoubleCreditRecord(
        id=str(record.id),
        course_name=record.course_name,
        course_id=str(record.course_id) if record.course_id else None,
        completion_date=record.completion_date,
        hours_completed=float(record.hours_completed or 0),
        source_event_id=str(record.source_event_id) if record.source_event_id else None,
    )


def _double_credit_view(pair: DuplicateCreditPair) -> DoubleCreditPair:
    return DoubleCreditPair(
        id=str(pair.flag.id),
        user_id=str(pair.flag.user_id),
        member_name=pair.member_name,
        match_reason=pair.flag.match_reason,
        detected_at=pair.flag.created_at,
        event_record=_double_credit_record(pair.event_record),
        other_record=_double_credit_record(pair.other_record),
        other_from_self_report=pair.other_from_self_report,
        other_imported=pair.other_imported,
    )


@router.get("/double-credit", response_model=DoubleCreditView)
async def list_double_credit(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Possible double credit waiting on an officer: a finalized event's record
    beside a self-report or hand-entered record of the same member, on the
    same day, with the same course or a close name (owner decision
    2026-11-23). Oldest first. A pair leaves the list once an officer keeps
    both or voids either record.

    **Requires permission: training.manage**
    """
    pairs = await list_open_flags(db, str(current_user.organization_id))
    return DoubleCreditView(
        items=[_double_credit_view(p) for p in pairs], total=len(pairs)
    )


@router.post("/double-credit/{flag_id}/keep-both", response_model=DoubleCreditPair)
async def keep_both_double_credit(
    flag_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Decide that both records of a possible double credit stand. Neither
    record changes; the pair leaves the review list and a later re-finalize
    of the event does not raise it again. Keeping a pair twice changes
    nothing.

    **Requires permission: training.manage**
    """
    org = str(current_user.organization_id)
    flag = await keep_both(db, org, str(flag_id), str(current_user.id))
    if flag is None:
        raise HTTPException(status_code=404, detail="Possible double credit not found")
    await db.commit()
    await log_audit_event(
        db=db,
        event_type="training_double_credit_kept",
        event_category="training",
        severity="info",
        event_data={
            "flag_id": str(flag_id),
            "event_record_id": str(flag.event_record_id),
            "other_record_id": str(flag.other_record_id),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    # Read back with both records for the response.
    event_record = await db.get(TrainingRecord, str(flag.event_record_id))
    other_record = await db.get(TrainingRecord, str(flag.other_record_id))
    member = await db.get(User, str(flag.user_id))
    if event_record is None or other_record is None:
        raise HTTPException(status_code=404, detail="Possible double credit not found")
    claimed = await submission_record_ids(db, [str(other_record.id)])
    sources = await record_sources(db, org, [other_record])
    return _double_credit_view(
        DuplicateCreditPair(
            flag=flag,
            member_name=(
                (member.display_name or member.username or "Member")
                if member
                else "Member"
            ),
            event_record=event_record,
            other_record=other_record,
            other_from_self_report=str(other_record.id) in claimed,
            other_imported=sources[str(other_record.id)].kind == SOURCE_IMPORTED,
        )
    )


@router.get("/courses", response_model=list[TrainingCourseResponse])
async def list_courses(
    active_only: bool = True,
    with_classes: bool = False,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    List all training courses

    ``with_classes=true`` keeps only courses with at least one class on their
    syllabus: the ones a cohort can be generated from.

    **Authentication required**
    """
    query = select(TrainingCourse).where(
        TrainingCourse.organization_id == current_user.organization_id
    )

    if active_only:
        query = query.where(TrainingCourse.active.is_(True))

    if with_classes:
        # Correlated on the course itself, which is already org-scoped above,
        # so another department's class rows cannot make a course qualify.
        query = query.where(exists().where(CourseClass.course_id == TrainingCourse.id))

    query = query.order_by(TrainingCourse.name)

    result = await db.execute(query)
    return result.scalars().all()


async def _validate_course_references(
    db: AsyncSession, data: dict, organization_id
) -> None:
    """Refuse course-library references that are not in the caller's org (XC-1).

    ``category_ids`` and ``prerequisites`` are JSON arrays of client-supplied
    ids; nothing about the write constrains them to the caller's tenant. Only
    keys present in ``data`` are checked, so an update that leaves them alone
    does not re-validate what is already stored.
    """
    try:
        await assert_all_in_org(
            db,
            TrainingCategory,
            data.get("category_ids"),
            organization_id,
            label="training category",
        )
        await assert_all_in_org(
            db,
            TrainingCourse,
            data.get("prerequisites"),
            organization_id,
            label="prerequisite course",
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )


async def _check_course_qualification(
    db: AsyncSession,
    data: dict,
    current_user: User,
    current: str | None = None,
) -> None:
    """Who may say what completing a course certifies, and with what.

    A course that certifies a qualification grants it to everyone recorded as
    completing it, so naming one on a course is granting it. The rule is the
    member profile's (owner decision, 2026-12-11): a built-in qualification is
    ``members.manage``'s to hand out, and ``training.manage`` alone may point a
    course only at one the department defined. That holds for taking a
    built-in one off a course too: completions already recorded keep what
    they earned, and every one recorded after it earns nothing.

    Checked only when the value changes. The course form sends every field on
    each save, and a training officer correcting a course's hours must not be
    refused over a certification somebody else set.

    A department's own is read with a shared lock held to the commit, so its
    definition cannot be deleted between this check and the course saved.
    """
    if "grants_qualification" not in data:
        return
    wanted = data["grants_qualification"]
    if wanted == current:
        return
    if (wanted in QUALIFICATIONS or current in QUALIFICATIONS) and not (
        user_has_permission(current_user, "members.manage")
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=(
                "Changing a built-in qualification on a course needs the "
                "Manage members permission. A course can certify one of the "
                "department's own qualifications without it."
            ),
        )
    if wanted and wanted not in QUALIFICATIONS:
        defined = await department_qualification_labels(
            db, current_user.organization_id, [wanted], lock=True
        )
        if wanted not in defined:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="This department has not defined that qualification.",
            )


@router.post(
    "/courses",
    response_model=TrainingCourseResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_course(
    course: TrainingCourseCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Create a new training course

    Requires training officer permissions. A course that certifies a
    built-in qualification also needs ``members.manage``
    (``_check_course_qualification``).

    **Authentication required**
    **Requires permission: training.manage**
    """
    course_data = course.model_dump()
    await _validate_course_references(db, course_data, current_user.organization_id)
    await _check_course_qualification(db, course_data, current_user)

    new_course = TrainingCourse(
        organization_id=current_user.organization_id,
        created_by=current_user.id,
        **course_data,
    )

    db.add(new_course)
    await db.commit()
    await db.refresh(new_course)

    return new_course


@router.get("/courses/{course_id}", response_model=TrainingCourseResponse)
async def get_course(
    course_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Get a specific training course

    **Authentication required**
    """
    result = await db.execute(
        select(TrainingCourse)
        .where(TrainingCourse.id == str(course_id))
        .where(TrainingCourse.organization_id == current_user.organization_id)
    )
    course = result.scalar_one_or_none()

    if not course:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Course not found"
        )

    return course


@router.patch("/courses/{course_id}", response_model=TrainingCourseResponse)
async def update_course(
    course_id: UUID,
    course_update: TrainingCourseUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Update a training course

    Requires training officer permissions. Putting a built-in qualification
    on the course, or taking one off, also needs ``members.manage``
    (``_check_course_qualification``).

    **Authentication required**
    **Requires permission: training.manage**
    """
    result = await db.execute(
        select(TrainingCourse)
        .where(TrainingCourse.id == str(course_id))
        .where(TrainingCourse.organization_id == current_user.organization_id)
    )
    course = result.scalar_one_or_none()

    if not course:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Course not found"
        )

    updates = course_update.model_dump(exclude_unset=True)
    await _validate_course_references(db, updates, current_user.organization_id)
    await _check_course_qualification(
        db, updates, current_user, current=course.grants_qualification
    )

    newly_certifies = updates.get("grants_qualification")
    if newly_certifies and newly_certifies != course.grants_qualification:
        # Prospective: what is already completed on the course earned what it
        # earned, and is marked so a later edit to it earns nothing new.
        await QualificationService(db).settle_course_change(
            str(current_user.organization_id), str(course.id)
        )

    # Update fields
    for field, value in updates.items():
        setattr(course, field, value)

    await db.commit()
    await db.refresh(course)

    return course


# Training Records


async def _sync_qualifications(db: AsyncSession, records) -> None:
    """Grant the qualifications these completed records confer.

    Called after the records themselves are committed. A course that names a
    ``grants_qualification`` is the department saying "completing this
    certifies the member", so the grant follows from the record rather than
    needing a second, forgettable entry on another screen.

    Failures are logged and swallowed: a qualification that did not get written
    is a scheduling inconvenience, and raising here would fail the request that
    recorded training which did happen and is already saved.
    """
    service = QualificationService(db)
    for record in records:
        try:
            await service.sync_from_training_record(record)
        except Exception as e:  # pragma: no cover - defensive
            logger.error(f"Failed to sync qualification from training record: {e}")
    # Unconditional: a recompute that removes a grant returns None, the same
    # as one that changed nothing, and its delete is only flushed.
    await db.commit()


@router.get("/records", response_model=list[TrainingRecordResponse])
async def list_records(
    response: Response,
    user_id: UUID | None = None,
    status: TrainingStatus | None = None,
    start_date: date | None = None,
    end_date: date | None = None,
    skip: int = Query(0, ge=0),
    limit: int = Query(MAX_TRAINING_RECORDS_PAGE, ge=1, le=MAX_TRAINING_RECORDS_PAGE),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    at_station: AtStation = False,
):
    """
    List training records, a page at a time.

    Officers (training.manage) may list any member's records; other members
    may only see their own — training records can include certifications and
    scores that aren't roster-public.

    Paged with ``skip``/``limit`` (at most ``MAX_TRAINING_RECORDS_PAGE`` a
    request) because an officer listing the whole organization read its
    entire training history in one response (TR2-2). ``X-Total-Count``
    carries the number of matching records, so a caller can tell a full
    page from the last one.

    At a shared station an officer opens one named member's records at a
    time; with no ``user_id`` they get their own, as any member does.

    **Authentication required**
    """
    query = select(TrainingRecord).where(
        TrainingRecord.organization_id == current_user.organization_id
    )

    is_officer = _has_permission(
        "training.manage", _collect_user_permissions(current_user)
    )
    if is_officer and (user_id or not at_station):
        if user_id:
            query = query.where(TrainingRecord.user_id == str(user_id))
    elif (
        user_id
        and str(user_id) != str(current_user.id)
        and await MemberSupervisorService(db).is_current_supervisor(
            str(current_user.organization_id), str(current_user.id), str(user_id)
        )
    ):
        # A supervisor may list one crew member's records at a time (owner
        # decision 2026-11-01, crew views).
        query = query.where(TrainingRecord.user_id == str(user_id))
    else:
        # Everyone else is confined to their own records regardless of filter.
        query = query.where(TrainingRecord.user_id == str(current_user.id))

    if status:
        query = query.where(TrainingRecord.status == status)

    if start_date:
        query = query.where(TrainingRecord.completion_date >= start_date)

    if end_date:
        query = query.where(TrainingRecord.completion_date <= end_date)

    total = await db.scalar(select(func.count()).select_from(query.subquery()))
    response.headers["X-Total-Count"] = str(total or 0)

    # The id tiebreak keeps pages disjoint: completion dates repeat, and an
    # order MySQL may break differently per query can show a record twice
    # and skip another across consecutive pages.
    query = (
        query.order_by(TrainingRecord.completion_date.desc(), TrainingRecord.id)
        .offset(skip)
        .limit(limit)
    )

    result = await db.execute(query)
    records = result.scalars().all()
    sources = await record_sources(db, str(current_user.organization_id), records)
    masked = await masked_training_record_ids(db, records)
    names = (
        {}
        if is_officer
        else await library_course_names(
            db, str(current_user.organization_id), (r.course_id for r in records)
        )
    )
    # Copies, never the ORM rows: assigning to a loaded record would let the
    # session flush the display name into the stored one.
    responses = []
    for r in records:
        source = sources[str(r.id)]
        update: dict[str, Any] = {"source": source.kind, "source_label": source.label}
        if not is_officer:
            # Officers get the stored name: the record edit form sends it back
            # on save, so a display name here would overwrite it.
            update["course_name"] = member_course_name(
                r.course_id, r.course_name, names
            )
        if str(r.id) in masked:
            update.update(
                mask_training_record({f: None for f in TRAINING_RECORD_MASKED_FIELDS})
            )
        responses.append(
            TrainingRecordResponse.model_validate(r).model_copy(update=update)
        )
    return responses


# Owner decision 2026-12-15 (TR2-8), as for approving a submission: a record
# counts as training, and may grant a qualification that clears a shift seat, so
# the officer it is about cannot be the one who enters or changes it.
OWN_TRAINING_RECORD_ERROR = (
    "You cannot enter or change your own training record. Use Submit Training "
    "instead, or ask another training officer to record it."
)


def _refuse_own_record(current_user: User, member_id: UUID | str) -> None:
    if str(member_id) == str(current_user.id):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=OWN_TRAINING_RECORD_ERROR
        )


@router.post(
    "/records",
    response_model=TrainingRecordResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_record(
    record: TrainingRecordCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Create a new training record

    **Authentication required**
    **Requires permission: training.manage**
    """
    _refuse_own_record(current_user, record.user_id)
    record_data = record.model_dump()

    # XC-1: a client-supplied course_id must belong to the caller's org,
    # same shape as the category_id check below — an unvalidated id would
    # persist a dangling cross-tenant reference. Reuse the fetched course
    # for the expiration_date auto-calc so this isn't a second query.
    course = None
    if record_data.get("course_id"):
        course_result = await db.execute(
            select(TrainingCourse).where(
                TrainingCourse.id == str(record_data["course_id"]),
                TrainingCourse.organization_id == str(current_user.organization_id),
            )
        )
        course = course_result.scalar_one_or_none()
        if not course:
            raise HTTPException(status_code=404, detail="Training course not found")

    # Auto-calculate expiration_date from the course's expiration_months
    # when not explicitly provided but completion_date and course_id are set
    if (
        not record_data.get("expiration_date")
        and course
        and record_data.get("completion_date")
        and course.expiration_months
    ):
        comp = record_data["completion_date"]
        # Add expiration_months to completion_date
        month = comp.month - 1 + course.expiration_months
        year = comp.year + month // 12
        month = month % 12 + 1
        day = min(comp.day, calendar.monthrange(year, month)[1])
        record_data["expiration_date"] = date(year, month, day)

    # SECURITY: the client-supplied user_id must belong to the caller's org.
    # Validate unconditionally (previously this only ran when rank/station were
    # omitted, so a record could be attributed to an arbitrary/foreign user by
    # supplying both fields). Reuse the fetched member to auto-populate
    # rank/station when not explicitly set.
    member_result = await db.execute(
        select(User)
        .where(User.id == str(record_data["user_id"]))
        .where(User.organization_id == str(current_user.organization_id))
    )
    member = member_result.scalar_one_or_none()
    if not member:
        raise HTTPException(status_code=404, detail="Member not found")
    if not record_data.get("rank_at_completion"):
        record_data["rank_at_completion"] = member.rank
    if not record_data.get("station_at_completion"):
        record_data["station_at_completion"] = member.station

    # XC-1: a client-supplied category_id must belong to the caller's org.
    # Without this a foreign category is stored on the record and its
    # name/code leaks back through the category-hours breakdown endpoint.
    if record_data.get("category_id"):
        cat_ok = await db.execute(
            select(TrainingCategory.id).where(
                TrainingCategory.id == str(record_data["category_id"]),
                TrainingCategory.organization_id == str(current_user.organization_id),
            )
        )
        if not cat_ok.scalar_one_or_none():
            raise HTTPException(status_code=404, detail="Training category not found")

    # Check for potential duplicates and include warning in response
    dupes = await _check_duplicate_records(
        db,
        str(current_user.organization_id),
        str(record_data["user_id"]),
        record_data["course_name"],
        record_data.get("completion_date"),
    )

    new_record = TrainingRecord(
        organization_id=current_user.organization_id,
        created_by=current_user.id,
        **record_data,
    )

    await lock_organization_scope(
        db, str(current_user.organization_id), SIGNUP_MATCHING
    )
    db.add(new_record)
    await _answer_imported_signups(db, current_user, [new_record])
    await db.commit()
    await db.refresh(new_record)

    await _sync_qualifications(db, [new_record])

    await log_audit_event(
        db=db,
        event_type="training_record_created",
        event_category="training",
        severity="info",
        event_data={
            "record_id": str(new_record.id),
            "user_id": str(new_record.user_id),
            "duplicate_warning": bool(dupes),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    response = TrainingRecordResponse.model_validate(new_record)
    response_data = response.model_dump(mode="json")
    if dupes:
        response_data["_duplicate_warning"] = {
            "message": f"Potential duplicate: '{record_data['course_name']}' already recorded for this member on {dupes[0].completion_date}",
            "existing_record_id": str(dupes[0].id),
        }
    return response_data


async def _answer_imported_signups(
    db: AsyncSession, current_user: User, records: list[TrainingRecord]
) -> None:
    """Settle the imported sign-ups training an officer has just entered
    answers. The caller commits."""
    await db.flush()
    await ImportedSignupService(db).recheck_records(
        str(current_user.organization_id),
        {str(r.id): str(r.user_id) for r in records},
    )


# ------------------------------------------------------------------
# Duplicate Detection Helper
# ------------------------------------------------------------------


async def _check_duplicate_records(
    db: AsyncSession,
    organization_id: str,
    user_id: str,
    course_name: str,
    completion_date: date | None,
) -> list[TrainingRecord]:
    """
    Check for potential duplicate training records.

    A duplicate is defined as: same member + same course name (case-insensitive)
    + same completion date (or within 1 day). A cancelled, voided or failed
    record credits nothing, so entering the training again is not a repeat.
    """
    if not completion_date:
        return []

    query = (
        select(TrainingRecord)
        .where(TrainingRecord.organization_id == organization_id)
        .where(TrainingRecord.user_id == user_id)
        .where(func.lower(TrainingRecord.course_name) == course_name.lower())
        .where(TrainingRecord.voided_at.is_(None))
        .where(
            TrainingRecord.status.notin_(
                [TrainingStatus.CANCELLED, TrainingStatus.FAILED]
            )
        )
        .where(TrainingRecord.completion_date >= completion_date - timedelta(days=1))
        .where(TrainingRecord.completion_date <= completion_date + timedelta(days=1))
    )
    result = await db.execute(query)
    return list(result.scalars().all())


# ------------------------------------------------------------------
# Bulk Training Record Creation
# ------------------------------------------------------------------


@router.post(
    "/records/bulk",
    response_model=BulkTrainingRecordResult,
    status_code=status.HTTP_201_CREATED,
)
async def create_records_bulk(
    payload: BulkTrainingRecordCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Create training records for multiple members at once.

    Supports company drills, walk-in training, tabletop exercises, and
    other ad-hoc training events that aren't pre-scheduled.

    Includes duplicate detection: flags records where the same member
    already has a record with the same course name on the same date.
    Use ``override_duplicates=true`` to create anyway, or
    ``skip_duplicates=true`` to silently skip them.

    **Requires permission: training.manage**
    """
    org_id = str(current_user.organization_id)
    created = 0
    skipped = 0
    failed = 0
    duplicate_warnings: list[DuplicateWarning] = []
    errors: list[str] = []
    created_ids: list[str] = []
    created_records: list[TrainingRecord] = []
    await lock_organization_scope(db, org_id, SIGNUP_MATCHING)

    # Pre-fetch members (scoped to this org) for rank/station and to validate
    # that every record targets an in-org member — never trust client user_ids.
    unique_user_ids = list({str(r.user_id) for r in payload.records})
    members_result = await db.execute(
        select(User)
        .where(User.id.in_(unique_user_ids))
        .where(User.organization_id == org_id)
    )
    members_by_id = {str(m.id): m for m in members_result.scalars().all()}

    # XC-1: a row's category_id is client-supplied too. Resolve the in-org
    # set once, so a foreign category fails its row rather than being stored.
    requested_category_ids = {
        str(r.category_id) for r in payload.records if r.category_id
    }
    valid_category_ids: set[str] = set()
    if requested_category_ids:
        category_result = await db.execute(
            select(TrainingCategory.id)
            .where(TrainingCategory.id.in_(requested_category_ids))
            .where(TrainingCategory.organization_id == org_id)
        )
        valid_category_ids = {str(cid) for (cid,) in category_result.all()}

    for idx, entry in enumerate(payload.records):
        user_id_str = str(entry.user_id)

        if user_id_str == str(current_user.id):
            errors.append(f"Row {idx + 1}: {OWN_TRAINING_RECORD_ERROR}")
            failed += 1
            continue

        # Check for duplicates
        dupes = await _check_duplicate_records(
            db,
            org_id,
            user_id_str,
            entry.course_name,
            entry.completion_date,
        )
        if dupes:
            dupe = dupes[0]
            warning = DuplicateWarning(
                user_id=entry.user_id,
                course_name=entry.course_name,
                completion_date=entry.completion_date,
                existing_record_id=dupe.id,
                existing_completion_date=dupe.completion_date,
                message=f"Row {idx + 1}: Potential duplicate — '{entry.course_name}' already recorded for this member on {dupe.completion_date}",
            )
            duplicate_warnings.append(warning)

            if payload.skip_duplicates:
                skipped += 1
                continue
            if not payload.override_duplicates:
                skipped += 1
                continue

        # Reject rows for users that are not members of this org.
        member = members_by_id.get(user_id_str)
        if member is None:
            errors.append(f"Row {idx + 1}: user is not a member of this organization")
            failed += 1
            continue

        if entry.category_id and str(entry.category_id) not in valid_category_ids:
            errors.append(f"Row {idx + 1}: training category not found")
            failed += 1
            continue

        record_data = entry.model_dump()

        # TR-17: the enum fields are checked here, per row, rather than by a
        # schema validator. A validator on a list-carried field rejects the
        # whole request before any row is looked at, and the import's contract
        # is to record the good rows and report the bad ones.
        try:
            record_data["training_type"] = validate_enum_value(
                record_data.get("training_type"), TrainingType, "training_type"
            )
            record_data["status"] = validate_enum_value(
                record_data.get("status"), TrainingStatus, "status"
            )
        except ValueError as e:
            errors.append(f"Row {idx + 1}: {e}")
            failed += 1
            continue

        # Auto-populate rank/station from member
        record_data.setdefault("rank_at_completion", member.rank)
        record_data.setdefault("station_at_completion", member.station)

        # XC-1: a client-supplied course_id must belong to the caller's org
        # (same shape as the member-org check above) before it's stored.
        course_obj = None
        if record_data.get("course_id"):
            course_result = await db.execute(
                select(TrainingCourse).where(
                    TrainingCourse.id == str(record_data["course_id"]),
                    TrainingCourse.organization_id == str(current_user.organization_id),
                )
            )
            course_obj = course_result.scalar_one_or_none()
            if not course_obj:
                errors.append(f"Row {idx + 1}: training course not found")
                failed += 1
                continue

        # Auto-calculate expiration from course
        if (
            not record_data.get("expiration_date")
            and course_obj
            and record_data.get("completion_date")
            and course_obj.expiration_months
        ):
            comp = record_data["completion_date"]
            month = comp.month - 1 + course_obj.expiration_months
            year = comp.year + month // 12
            month = month % 12 + 1
            day = min(comp.day, calendar.monthrange(year, month)[1])
            record_data["expiration_date"] = date(year, month, day)

        try:
            # A savepoint per row: a failed flush otherwise leaves the session
            # needing a rollback, and every later row — and the final commit —
            # fails with it instead of only this one.
            async with db.begin_nested():
                new_record = TrainingRecord(
                    organization_id=org_id,
                    created_by=current_user.id,
                    **record_data,
                )
                db.add(new_record)
            created_ids.append(str(new_record.id))
            created_records.append(new_record)
            created += 1
        except Exception as e:
            errors.append(f"Row {idx + 1}: {safe_error_detail(e)}")
            failed += 1

    await _answer_imported_signups(db, current_user, created_records)
    await db.commit()

    await _sync_qualifications(db, created_records)

    if created > 0:
        await log_audit_event(
            db=db,
            event_type="training_records_bulk_created",
            event_category="training",
            severity="info",
            event_data={
                "total": len(payload.records),
                "created": created,
                "skipped": skipped,
                "duplicates_found": len(duplicate_warnings),
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )

    return BulkTrainingRecordResult(
        total=len(payload.records),
        created=created,
        skipped=skipped,
        failed=failed,
        duplicate_warnings=duplicate_warnings,
        errors=errors,
        created_record_ids=created_ids,
    )


@router.patch("/records/{record_id}", response_model=TrainingRecordResponse)
async def update_record(
    record_id: UUID,
    record_update: TrainingRecordUpdate,
    background_tasks: BackgroundTasks,
    reason: str | None = Query(
        default=None,
        max_length=1000,
        description="Why the record was changed; shown to the member",
    ),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Update a training record

    The member is told what changed, by bell and email, when any value they
    see on their own record changes.

    **Authentication required**
    **Requires permission: training.manage**
    """
    result = await db.execute(
        select(TrainingRecord)
        .where(TrainingRecord.id == str(record_id))
        .where(TrainingRecord.organization_id == current_user.organization_id)
    )
    record = result.scalar_one_or_none()

    if not record:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Record not found"
        )

    _refuse_own_record(current_user, record.user_id)

    # A void is final: editing the status back would hand back credit the
    # department removed, behind the member's notice that it was gone.
    if record.voided_at is not None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="A voided training record can't be edited",
        )

    # Update fields
    update_fields = record_update.model_dump(exclude_unset=True)
    # The editor was shown "Private meeting" in place of what the record
    # copied from a restricted meeting they may not see, so what the form
    # sends back for those fields is not an edit of them.
    masked = bool(await masked_training_record_ids(db, [record]))
    if masked:
        for field in TRAINING_RECORD_MASKED_FIELDS:
            update_fields.pop(field, None)

    # XC-1: a client-supplied category_id must belong to the caller's org
    # before it is stored (the update schema can reassign it via the blind
    # setattr loop below), or a foreign category leaks via the breakdown read.
    if update_fields.get("category_id"):
        cat_ok = await db.execute(
            select(TrainingCategory.id).where(
                TrainingCategory.id == str(update_fields["category_id"]),
                TrainingCategory.organization_id == current_user.organization_id,
            )
        )
        if not cat_ok.scalar_one_or_none():
            raise HTTPException(status_code=404, detail="Training category not found")

    # With no date it would count toward nothing while still reading Completed.
    status_after = update_fields.get("status", record.status)
    date_after = update_fields.get("completion_date", record.completion_date)
    if (
        {"status", "completion_date"} & update_fields.keys()
        and status_after == TrainingStatus.COMPLETED
        and date_after is None
    ):
        raise HTTPException(
            status_code=400, detail="A completed record needs a completion date"
        )

    before = snapshot(record)
    expiry_before = record.expiration_date
    # It may answer a different imported sign-up afterwards, or none.
    weigh_signups = bool(
        {"status", "completion_date", "start_time", "hours_completed"}
        & update_fields.keys()
    )
    if weigh_signups:
        await lock_organization_scope(
            db, str(current_user.organization_id), SIGNUP_MATCHING
        )
    for field, value in update_fields.items():
        setattr(record, field, value)

    # Derive the expiry the create paths derive. A record PATCHed to completed
    # with a completion date and no explicit expiration would otherwise keep a
    # null expiration_date, which reads as "never lapses" to the certification
    # alerts, the compliance hub and shift eligibility alike -- so a credential
    # completed through this workflow would clear its seats indefinitely.
    if not record.expiration_date and record.course_id and record.completion_date:
        course_result = await db.execute(
            select(
                TrainingCourse.expiration_months, TrainingCourse.grants_qualification
            ).where(
                TrainingCourse.id == str(record.course_id),
                TrainingCourse.organization_id == str(current_user.organization_id),
            )
        )
        found = course_result.first()
        months, certifies = found if found else (None, None)
        if (
            record.granted_qualification
            and record.granted_by_course_id == record.course_id
            and record.granted_qualification != certifies
        ):
            # The record earned a qualification the course has since stopped
            # certifying. Its cycle is the one it was earned under, kept on
            # the record; the course's cycle today belongs to something else.
            # Found in review: correcting the hours on such a record gave a
            # card that never lapsed the new qualification's expiry.
            months = record.granted_expiration_months
        record.expiration_date = QualificationService._course_expiry(
            record.completion_date, months
        )
    if record.expiration_date != expiry_before:
        restart_expiry_alerts(record)
    if weigh_signups:
        await ImportedSignupService(db).record_changed(
            str(current_user.organization_id), str(record.id), str(record.user_id)
        )

    await db.commit()
    await db.refresh(record)

    await _sync_qualifications(db, [record])

    event_data: dict[str, Any] = {
        "record_id": str(record_id),
        "fields_updated": list(update_fields.keys()),
    }
    # Detect completion
    if (
        "status" in update_fields
        and update_fields["status"] == TrainingStatus.COMPLETED.value
    ):
        event_data["completion_recorded"] = True
    changes = describe_changes(before, snapshot(record))
    if reason and reason.strip():
        event_data["reason"] = reason.strip()
    await log_audit_event(
        db=db,
        event_type="training_record_updated",
        event_category="training",
        severity="info",
        event_data=event_data,
        user_id=str(current_user.id),
        username=current_user.username,
    )

    if changes:
        background_tasks.add_task(
            send_training_record_notice,
            str(current_user.organization_id),
            str(record_id),
            str(current_user.id),
            CHANGED,
            reason=reason,
            changes=changes,
        )

    if masked:
        return TrainingRecordResponse.model_validate(record).model_copy(
            update=mask_training_record(
                {f: None for f in TRAINING_RECORD_MASKED_FIELDS}
            )
        )
    return record


@router.delete("/records/{record_id}", status_code=status.HTTP_204_NO_CONTENT)
async def void_record(
    record_id: UUID,
    background_tasks: BackgroundTasks,
    reason: str = Query(
        ...,
        min_length=1,
        max_length=1000,
        description="Why the record is being voided; shown to the member",
    ),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Void a training record entered in error, or one a member should not have
    been credited for.

    The record is marked ``cancelled`` (never hard-deleted, so the correction
    stays auditable) and any pipeline-requirement credit it produced is
    un-applied — so a mistaken or duplicate entry can be reversed cleanly
    without leaving inflated progress behind. A reason is required: the
    member is told of the void, by bell and email, and sees the reason on
    the record. An imported record keeps its provider id, so a later sync or
    upload of the same completion links to it rather than crediting it again.

    **Authentication required**
    **Requires permission: training.manage**
    """
    reason = reason.strip()
    if not reason:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="A reason is required to void a training record",
        )

    from app.services.training_program_service import TrainingProgramService

    result = await db.execute(
        select(TrainingRecord)
        .where(TrainingRecord.id == str(record_id))
        .where(TrainingRecord.organization_id == current_user.organization_id)
    )
    record = result.scalar_one_or_none()
    if not record:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Record not found"
        )

    if record.status == TrainingStatus.CANCELLED:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Record is already voided",
        )

    # Un-apply any pipeline credit this record fed before voiding it, so the
    # member's requirement progress reflects the correction.
    program_service = TrainingProgramService(db)
    credits_reversed = await program_service.reverse_credits_for_source(
        organization_id=current_user.organization_id,
        source_id=str(record_id),
        verified_by=current_user.id,
    )
    # An officer who applied a submission to a requirement on approval filed
    # that credit under the submission's id, so it is reversed here too, as
    # reversing the approval does.
    approved_from = await db.execute(
        select(TrainingSubmission.id).where(
            TrainingSubmission.training_record_id == str(record_id),
            TrainingSubmission.organization_id == str(current_user.organization_id),
        )
    )
    for submission_id in approved_from.scalars().all():
        credits_reversed += await program_service.reverse_credits_for_source(
            organization_id=current_user.organization_id,
            source_id=str(submission_id),
            verified_by=current_user.id,
        )

    await lock_organization_scope(
        db, str(current_user.organization_id), SIGNUP_MATCHING
    )
    record.status = TrainingStatus.CANCELLED
    record.voided_at = datetime.now(timezone.utc)
    record.voided_by = str(current_user.id)
    record.void_reason = reason
    void_note = f"[VOIDED by {current_user.username}: {reason}]"
    record.notes = f"{record.notes}\n{void_note}" if record.notes else void_note
    # An imported sign-up this class answered needs an answer again.
    await ImportedSignupService(db).reopen_unbacked(
        str(current_user.organization_id), str(record_id)
    )

    await db.commit()

    # A qualification this record conferred is recomputed from the records
    # still standing, so a void removes a grant nothing else supports rather
    # than leaving the member cleared for a seat on a credential they lost.
    await _sync_qualifications(db, [record])

    await log_audit_event(
        db=db,
        event_type="training_record_voided",
        event_category="training",
        severity="warning",
        event_data={
            "record_id": str(record_id),
            "reason": reason,
            "credits_reversed": credits_reversed,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    background_tasks.add_task(
        send_training_record_notice,
        str(current_user.organization_id),
        str(record_id),
        str(current_user.id),
        VOIDED,
        reason=reason,
    )


# Training Categories


async def _audit_category(
    db: AsyncSession,
    current_user: User,
    change: str,
    category: TrainingCategory,
    fields: list[str] | None = None,
) -> None:
    await log_audit_event(
        db=db,
        event_type=f"training_category_{change}",
        event_category="training",
        severity="info",
        event_data={
            "category_id": str(category.id),
            "name": category.name,
            **({"fields": fields} if fields else {}),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )


@router.get("/categories", response_model=list[TrainingCategoryResponse])
async def list_categories(
    active_only: bool = True,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    List all training categories

    **Authentication required**
    """
    query = select(TrainingCategory).where(
        TrainingCategory.organization_id == current_user.organization_id
    )

    if active_only:
        query = query.where(TrainingCategory.active.is_(True))

    query = query.order_by(TrainingCategory.sort_order, TrainingCategory.name)

    result = await db.execute(query)
    return result.scalars().all()


@router.post(
    "/categories",
    response_model=TrainingCategoryResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_category(
    category: TrainingCategoryCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Create a new training category

    Requires training officer permissions.

    **Authentication required**
    **Requires permission: training.manage**
    """
    try:
        new_category = await TrainingCategoryService(db).create(
            str(current_user.organization_id),
            str(current_user.id),
            category.model_dump(),
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )
    await db.commit()
    await db.refresh(new_category)
    await _audit_category(db, current_user, "created", new_category)

    return new_category


@router.get("/categories/{category_id}", response_model=TrainingCategoryResponse)
async def get_category(
    category_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Get a specific training category

    **Authentication required**
    """
    result = await db.execute(
        select(TrainingCategory)
        .where(TrainingCategory.id == str(category_id))
        .where(TrainingCategory.organization_id == current_user.organization_id)
    )
    category = result.scalar_one_or_none()

    if not category:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Category not found"
        )

    return category


@router.patch("/categories/{category_id}", response_model=TrainingCategoryResponse)
async def update_category(
    category_id: UUID,
    category_update: TrainingCategoryUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Update a training category

    Requires training officer permissions.

    **Authentication required**
    **Requires permission: training.manage**
    """
    result = await db.execute(
        select(TrainingCategory)
        .where(TrainingCategory.id == str(category_id))
        .where(TrainingCategory.organization_id == current_user.organization_id)
    )
    category = result.scalar_one_or_none()

    if not category:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Category not found"
        )

    updates = category_update.model_dump(exclude_unset=True)
    was_active = category.active
    try:
        await TrainingCategoryService(db).update(category, updates)
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    await db.commit()
    await db.refresh(category)
    change = (
        "updated"
        if category.active == was_active
        else ("restored" if category.active else "retired")
    )
    await _audit_category(db, current_user, change, category, sorted(updates))

    return category


@router.delete("/categories/{category_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_category(
    category_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Delete a training category (soft delete by setting active=False)

    Requires training officer permissions.

    **Authentication required**
    **Requires permission: training.manage**
    """
    result = await db.execute(
        select(TrainingCategory)
        .where(TrainingCategory.id == str(category_id))
        .where(TrainingCategory.organization_id == current_user.organization_id)
    )
    category = result.scalar_one_or_none()

    if not category:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Category not found"
        )

    if not category.active:
        return
    try:
        await TrainingCategoryService(db).update(category, {"active": False})
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )
    await db.commit()
    await _audit_category(db, current_user, "retired", category)


# Training Requirements


@router.get("/requirements", response_model=list[TrainingRequirementResponse])
async def list_requirements(
    year: int | None = Query(None, description="Filter by year"),
    active_only: bool = True,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    List training requirements

    **Authentication required**
    """
    query = select(TrainingRequirement).where(
        TrainingRequirement.organization_id == current_user.organization_id
    )

    if active_only:
        query = query.where(TrainingRequirement.active.is_(True))

    if year:
        query = query.where(TrainingRequirement.year == year)

    query = query.order_by(TrainingRequirement.due_date)

    result = await db.execute(query)
    requirements = result.scalars().all()

    if can_view_officer_training_data(current_user):
        return requirements
    return [_member_requirement_response(requirement) for requirement in requirements]


@router.post(
    "/requirements",
    response_model=TrainingRequirementResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_requirement(
    requirement: TrainingRequirementCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Create a new training requirement

    Requires training officer permissions.

    **Authentication required**
    **Requires permission: training.manage**
    """
    # required_courses is a client-supplied array of course-library ids, so it
    # must be checked against the caller's org before it is stored (XC-1).
    try:
        await assert_all_in_org(
            db,
            TrainingCourse,
            requirement.required_courses,
            current_user.organization_id,
            label="linked course",
        )
        # category_ids is the same shape: training in these categories credits
        # the requirement, so a foreign id would grade against another org's
        # catalog.
        await assert_all_in_org(
            db,
            TrainingCategory,
            requirement.category_ids,
            current_user.organization_id,
            label="training category",
        )
        # required_skills holds skill-evaluation ids a SKILLS_EVALUATION
        # requirement is graded against; a foreign one can never be met.
        await assert_all_in_org(
            db,
            SkillEvaluation,
            requirement.required_skills,
            current_user.organization_id,
            label="required skill",
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    requirement_values = requirement.model_dump()
    # An explicit NULL would bypass the model's type-dependent default and
    # fail the NOT NULL column; omitted means "let the type decide".
    if requirement_values.get("shift_credited") is None:
        requirement_values.pop("shift_credited", None)
    new_requirement = TrainingRequirement(
        organization_id=current_user.organization_id,
        created_by=current_user.id,
        **requirement_values,
    )
    try:
        settle_credited_seat(
            new_requirement, sent=requirement_values.get("credited_seat") is not None
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )
    # due_date only means anything for fixed_date -- clear anything else the
    # client sent so a stale value from a form that hasn't cleared its own
    # state on a due_date_type change (see update_requirement below) can
    # never be persisted in the first place.
    if (
        new_requirement.due_date_type not in (None, DueDateType.FIXED_DATE)
        and new_requirement.due_date is not None
    ):
        new_requirement.due_date = None

    db.add(new_requirement)
    await db.flush()
    if new_requirement.new_member_cutoff_date is not None:
        await _audit_grandfathering(
            db,
            current_user,
            new_requirement,
            "training_requirement_grandfathering_set",
            before=None,
        )
    await db.commit()
    await db.refresh(new_requirement)

    return new_requirement


def _grandfathering_snapshot(requirement: TrainingRequirement) -> dict:
    """The fields that decide which members a requirement exempts."""
    return {
        field: (value.isoformat() if value else None)
        for field in (
            "new_member_cutoff_date",
            "existing_member_deadline",
            "applies_to_joined_before",
        )
        for value in [getattr(requirement, field)]
    }


async def _audit_grandfathering(
    db: AsyncSession,
    current_user: User,
    requirement: TrainingRequirement,
    event_type: str,
    before: dict | None,
    extra: dict | None = None,
) -> None:
    """Record a change to who a requirement grades.

    Logged separately from an ordinary edit because it can move a whole roster
    in or out of compliance at once, and "who exempted the existing members,
    and when" is the question a compliance officer will be asked.
    """
    await log_audit_event(
        db=db,
        event_type=event_type,
        event_category="training",
        severity="info",
        event_data={
            "requirement_id": str(requirement.id),
            "requirement_name": requirement.name,
            "before": before,
            "after": _grandfathering_snapshot(requirement),
            **(extra or {}),
        },
        user_id=str(current_user.id),
        username=current_user.username,
        organization_id=str(current_user.organization_id),
    )


@router.patch(
    "/requirements/{requirement_id}", response_model=TrainingRequirementResponse
)
async def update_requirement(
    requirement_id: UUID,
    requirement_update: TrainingRequirementUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Update a training requirement

    Requires training officer permissions.

    ``apply_to`` decides who the edit reaches. ``everyone`` (the default)
    edits the requirement in place. ``new_members_only`` leaves this
    requirement unchanged for members who joined before ``effective_date``
    (default: today) and creates a copy carrying the edit for members who
    joined on or after it; the response is that new copy.

    **Authentication required**
    **Requires permission: training.manage**
    """
    updates = requirement_update.model_dump(exclude_unset=True)
    apply_to = updates.pop("apply_to", RequirementChangeScope.EVERYONE)
    effective_date = updates.pop("effective_date", None)
    splitting = apply_to == RequirementChangeScope.NEW_MEMBERS_ONLY

    query = (
        select(TrainingRequirement)
        .where(TrainingRequirement.id == str(requirement_id))
        .where(TrainingRequirement.organization_id == current_user.organization_id)
    )
    if splitting:
        # Two concurrent splits of one requirement would each create a copy
        # and leave two "new member" standards behind; the lock serializes
        # them so the second sees applies_to_joined_before and is refused.
        query = query.with_for_update()
    requirement = (await db.execute(query)).scalar_one_or_none()

    if not requirement:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Requirement not found"
        )

    # Both paths: a copy for new members carries the stored boundaries too.
    period_errors = moved_period_day_errors(requirement, updates)
    if period_errors:
        # The validation handler's shape (main.py), so the editor flags the
        # boundary and saves the rest of the edit without it.
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=[
                {"field": field, "message": message}
                for field, message in period_errors.items()
            ],
        )

    if (
        "required_courses" in updates
        or "category_ids" in updates
        or "required_skills" in updates
    ):
        try:
            await assert_all_in_org(
                db,
                TrainingCourse,
                updates.get("required_courses"),
                current_user.organization_id,
                label="linked course",
            )
            await assert_all_in_org(
                db,
                TrainingCategory,
                updates.get("category_ids"),
                current_user.organization_id,
                label="training category",
            )
            await assert_all_in_org(
                db,
                SkillEvaluation,
                updates.get("required_skills"),
                current_user.organization_id,
                label="required skill",
            )
        except ValueError as e:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
            )

    if splitting:
        before = _grandfathering_snapshot(requirement)
        try:
            new_requirement = TrainingService(db).split_requirement_for_new_members(
                requirement,
                updates,
                effective_date
                or await resolve_org_today(db, current_user.organization_id),
                created_by=str(current_user.id),
            )
        except ValueError as e:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
            )
        if (
            new_requirement.due_date_type not in (None, DueDateType.FIXED_DATE)
            and new_requirement.due_date is not None
        ):
            new_requirement.due_date = None
        try:
            settle_credited_seat(
                new_requirement, sent=updates.get("credited_seat") is not None
            )
        except ValueError as e:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
            )
        await db.flush()
        await _audit_grandfathering(
            db,
            current_user,
            requirement,
            "training_requirement_split_for_new_members",
            before=before,
            extra={
                "new_requirement_id": str(new_requirement.id),
                "changed_fields": sorted(updates.keys()),
            },
        )
        await db.commit()
        await db.refresh(new_requirement)
        return new_requirement

    error = grandfathering_error(
        updates.get("new_member_cutoff_date", requirement.new_member_cutoff_date),
        updates.get("existing_member_deadline", requirement.existing_member_deadline),
    )
    if error:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=error)
    before = _grandfathering_snapshot(requirement)
    # Deactivating or reactivating changes whether pipelines require it.
    active_changed = updates.get("active") is not None and (
        updates["active"] is True
    ) != (requirement.active is True)

    # Update fields
    for field, value in updates.items():
        setattr(requirement, field, value)
    try:
        settle_credited_seat(requirement, sent=updates.get("credited_seat") is not None)
    except ValueError as e:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    # due_date only means anything for fixed_date -- RequirementModal.tsx
    # seeds its due_date field from the existing row and only clears/edits
    # it on the fixed_date screen, so switching to any other due_date_type
    # can still submit the old value alongside it. Clearing it here (not
    # just at the days_until_due calculators, which already ignore a stale
    # value for this reason) is what keeps every other reader -- the
    # requirements dashboard widget, the requirement detail page -- from
    # ever seeing it, and also cleans up a value a requirement already
    # carries from before this normalization existed.
    if (
        requirement.due_date_type
        not in (
            None,
            DueDateType.FIXED_DATE,
        )
        and requirement.due_date is not None
    ):
        requirement.due_date = None

    if _grandfathering_snapshot(requirement) != before:
        await _audit_grandfathering(
            db,
            current_user,
            requirement,
            "training_requirement_grandfathering_changed",
            before=before,
        )
    await db.commit()
    if active_changed:
        await _recalculate_pipelines_for_requirement(
            db, requirement_id, current_user.organization_id
        )
    await db.refresh(requirement)

    return requirement


async def _recalculate_pipelines_for_requirement(
    db: AsyncSession, requirement_id: UUID, organization_id: Any
) -> None:
    """Bring pipeline enrollments up to date after a requirement's ``active``
    flag changed, since an inactive requirement does not count toward
    pipeline completion. Runs after the flag is committed, so the
    recalculation reads it."""
    from app.services.training_program_service import TrainingProgramService

    await TrainingProgramService(db).recalculate_enrollments_for_requirement(
        requirement_id, organization_id
    )


async def _org_requirement(
    db: AsyncSession, requirement_id: UUID, organization_id: Any
) -> TrainingRequirement:
    result = await db.execute(
        select(TrainingRequirement)
        .where(TrainingRequirement.id == str(requirement_id))
        .where(TrainingRequirement.organization_id == organization_id)
    )
    requirement = result.scalar_one_or_none()
    if not requirement:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Requirement not found"
        )
    return requirement


@router.get(
    "/requirements/{requirement_id}/deletion-impact",
    response_model=TrainingRequirementDeletionImpact,
)
async def get_requirement_deletion_impact(
    requirement_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    List what uses a training requirement, before it is deleted.

    An ordinary delete deactivates a requirement anything here references;
    a permanent delete removes or unlinks each of them as ``on_delete`` says.

    **Authentication required**
    **Requires permission: training.manage**
    """
    requirement = await _org_requirement(
        db, requirement_id, current_user.organization_id
    )
    references = await requirement_references(db, requirement)
    return TrainingRequirementDeletionImpact(
        requirement_id=requirement.id,
        name=requirement.name,
        active=requirement.active is True,
        total=sum(ref.count for ref in references),
        references=[
            TrainingRequirementReference(
                kind=ref.kind,
                label=ref.label,
                count=ref.count,
                on_delete=ref.on_delete,
            )
            for ref in references
        ],
    )


@router.delete("/requirements/{requirement_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_requirement(
    requirement_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
    # A plain default rather than Query(False): the tests call this handler
    # directly, where a Query object would arrive as a truthy FieldInfo and
    # take the permanent path. FastAPI reads a scalar default as a query
    # parameter either way.
    permanent: bool = False,
):
    """
    Delete a training requirement.

    A requirement that a pipeline, member progress, a skills or knowledge
    test, a recertification pathway, a training session, a course class, a
    Chief override, a compliance profile or a waiver still references is
    deactivated rather than deleted, so those records keep it. Only an
    unreferenced requirement is deleted.

    With ``permanent=true`` it is deleted regardless: records that exist only
    for this requirement (pipeline links, member progress, recertification
    pathways, session attendance links, Chief overrides) are deleted with it,
    and records that merely point at it are kept without the link. This is
    for a department clearing out requirements it created while setting up;
    retiring a requirement that members were graded against is what the
    ordinary delete's deactivation is for.

    Requires training officer permissions.

    **Authentication required**
    **Requires permission: training.manage**
    """
    requirement = await _org_requirement(
        db, requirement_id, current_user.organization_id
    )
    requirement_name = requirement.name
    was_active = requirement.active is True

    if permanent:
        from app.services.training_program_service import TrainingProgramService

        program_service = TrainingProgramService(db)
        # Read before the purge: afterwards no link joins these enrollments to
        # the requirement, and their progress percentages still count it.
        enrollment_ids = await program_service.live_enrollment_ids_for_requirement(
            requirement_id, current_user.organization_id
        )
        references = await purge_requirement(db, requirement)
        await log_audit_event(
            db=db,
            event_type="training_requirement_permanently_deleted",
            event_category="training",
            severity="warning",
            event_data={
                "requirement_id": str(requirement_id),
                "requirement_name": requirement_name,
                "action": "permanently_deleted",
                "references": {ref.kind: ref.count for ref in references},
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )
        await db.commit()
        await program_service.recalculate_enrollments(enrollment_ids)
        return

    deleted = await remove_requirement(db, requirement)
    await log_audit_event(
        db=db,
        event_type=(
            "training_requirement_deleted"
            if deleted
            else "training_requirement_deactivated"
        ),
        event_category="training",
        severity="warning",
        event_data={
            "requirement_id": str(requirement_id),
            "requirement_name": requirement_name,
            "action": "deleted" if deleted else "deactivated_in_place_of_delete",
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    await db.commit()
    if not deleted and was_active:
        await _recalculate_pipelines_for_requirement(
            db, requirement_id, current_user.organization_id
        )


# Chief overrides of session-attendance requirements


async def _override_responses(
    service: RequirementOverrideService, overrides: list
) -> list[RequirementOverrideResponse]:
    names = await service.names(
        [o.user_id for o in overrides]
        + [o.granted_by for o in overrides]
        + [o.revoked_by for o in overrides]
    )
    return [
        RequirementOverrideResponse(
            id=o.id,
            requirement_id=o.requirement_id,
            user_id=o.user_id,
            member_name=names.get(str(o.user_id), "Unknown member"),
            start_date=o.start_date,
            end_date=o.end_date,
            reason=o.reason,
            granted_by_name=names.get(str(o.granted_by)) if o.granted_by else None,
            granted_at=o.granted_at,
            revoked_at=o.revoked_at,
            revoked_by_name=names.get(str(o.revoked_by)) if o.revoked_by else None,
        )
        for o in overrides
    ]


async def _override_requirement(
    service: RequirementOverrideService, current_user: User, requirement_id: UUID
) -> TrainingRequirement:
    requirement = await service.get_requirement(
        str(current_user.organization_id), str(requirement_id)
    )
    if requirement is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Requirement not found"
        )
    return requirement


def _require_chief(current_user: User) -> None:
    # A position, not a permission: see requirement_override_service.
    if not holds_chief_position(current_user):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the Chief can override a requirement",
        )


@router.get(
    "/requirements/{requirement_id}/overrides",
    response_model=list[RequirementOverrideResponse],
)
async def list_requirement_overrides(
    requirement_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    The Chief's overrides of a session-attendance requirement, revoked ones
    included, newest first.

    Readable by the Chief and by holders of training.manage, who need to see
    why a member reads as meeting a requirement they fall short of.

    **Authentication required**
    """
    service = RequirementOverrideService(db)
    await _override_requirement(service, current_user, requirement_id)
    if not (
        holds_chief_position(current_user)
        or user_has_permission(current_user, "training.manage")
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to view overrides",
        )
    overrides = await service.list_overrides(
        str(current_user.organization_id), str(requirement_id)
    )
    return await _override_responses(service, overrides)


@router.post(
    "/requirements/{requirement_id}/overrides",
    response_model=RequirementOverrideResponse,
    status_code=status.HTTP_201_CREATED,
)
async def grant_requirement_override(
    requirement_id: UUID,
    body: RequirementOverrideCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Record a Chief's override: the member counts as meeting this
    session-attendance requirement whenever it is graded as of a date from
    start_date to end_date.

    Only a member holding a Chief position, and only on a requirement that
    allows overrides. 400 when the rules refuse it (another live override on
    those dates, a member of another department, dates out of order).

    **Authentication required**
    """
    _require_chief(current_user)
    service = RequirementOverrideService(db)
    requirement = await _override_requirement(service, current_user, requirement_id)
    try:
        override = await service.grant(
            str(current_user.organization_id),
            requirement,
            str(body.user_id),
            body.start_date,
            body.end_date,
            body.reason,
            str(current_user.id),
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )
    # Ids and dates only: the reason may be medical.
    await log_audit_event(
        db=db,
        event_type="training_requirement_override_granted",
        event_category="training",
        severity="warning",
        event_data={
            "override_id": str(override.id),
            "requirement_id": str(requirement_id),
            "member_id": str(body.user_id),
            "start_date": body.start_date.isoformat(),
            "end_date": body.end_date.isoformat(),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    await db.commit()
    await db.refresh(override)
    return (await _override_responses(service, [override]))[0]


@router.post(
    "/requirements/{requirement_id}/overrides/{override_id}/revoke",
    response_model=RequirementOverrideResponse,
)
async def revoke_requirement_override(
    requirement_id: UUID,
    override_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Revoke a Chief's override. The record stays, marked revoked; revoking one
    already revoked changes nothing.

    Only a member holding a Chief position.

    **Authentication required**
    """
    _require_chief(current_user)
    service = RequirementOverrideService(db)
    await _override_requirement(service, current_user, requirement_id)
    override = await service.revoke(
        str(current_user.organization_id),
        str(requirement_id),
        str(override_id),
        str(current_user.id),
    )
    if override is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Override not found"
        )
    await log_audit_event(
        db=db,
        event_type="training_requirement_override_revoked",
        event_category="training",
        severity="warning",
        event_data={
            "override_id": str(override_id),
            "requirement_id": str(requirement_id),
            "member_id": str(override.user_id),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    await db.commit()
    await db.refresh(override)
    return (await _override_responses(service, [override]))[0]


# Statistics and Reports


@router.get("/stats/user/{user_id}", response_model=UserTrainingStats)
async def get_user_stats(
    user_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Get training statistics for a user

    **Authentication required**
    """
    await _require_self_or_training_officer(db, current_user, user_id)
    training_service = TrainingService(db)
    stats = await training_service.get_user_training_stats(
        user_id=user_id, organization_id=current_user.organization_id
    )
    return stats


# The traffic-light vocabulary for each classify_standing() value, shared by
# the profile card and the period roster. A member nothing grades is
# "not_applicable", not green: no screen may show a member as passing what
# nobody measured (TR4-4). Both maps cover every classify_standing() output,
# so a new standing raises KeyError rather than being shown under a wrong one.
# A member the department exempts from compliance: graded, listed, and
# counted in no department figure (owner decision 2026-12-15).
STANDING_EXEMPT = "exempt"


# A former member is never graded and reads "not_current_member" (pitfall 32).
_STANDING_COLOR = {
    "compliant": "green",
    "at_risk": "yellow",
    "non_compliant": "red",
    STANDING_NOT_APPLICABLE: STANDING_NOT_APPLICABLE,
    STANDING_NOT_CURRENT_MEMBER: STANDING_NOT_CURRENT_MEMBER,
}
_STANDING_LABEL = {
    "compliant": "Compliant",
    "at_risk": "At Risk",
    "non_compliant": "Non-Compliant",
    STANDING_NOT_APPLICABLE: "Not Applicable",
    STANDING_NOT_CURRENT_MEMBER: STANDING_NOT_CURRENT_MEMBER_LABEL,
}


@router.get("/compliance-summary/{user_id}", response_model=ComplianceSummary)
async def get_compliance_summary(
    user_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Get a compliance summary for a member's profile card.

    Returns requirements met/total, cert expiration counts, and the member's
    compliance matrix standing as a green/yellow/red indicator.

    Uses ``_evaluate_member_requirement()`` for consistent per-type
    evaluation (hours, certification, shifts, calls, courses, fallback).
    The requirements counted are the ones ``ComplianceGrading.for_member``
    resolves — the member's matching compliance profile narrows them, as on
    the compliance matrix and the dashboard — so the card's "N of M" matches
    those screens (D10). The indicator is ``ComplianceGrading.classify`` over
    that tally: the profile's threshold overrides, else the department's
    thresholds, and the department's threshold type — the matrix's standing
    for the member (owner decision 2026-11-20). The certificate counts are
    reported for display only.
    """
    await _require_self_or_training_officer(db, current_user, user_id)
    org_id = current_user.organization_id
    today = await resolve_org_today(db, org_id)

    # Get user stats for hours and cert counts
    training_service = TrainingService(db)
    stats = await training_service.get_user_training_stats(
        user_id=user_id, organization_id=org_id
    )

    # Load user with roles for requirement applicability filtering.
    # SECURITY: Verify user belongs to the same organization to prevent
    # cross-org data access (IDOR).
    user_result = await db.execute(
        select(User)
        .where(User.id == str(user_id))
        .where(User.organization_id == str(org_id))
        .options(selectinload(User.roles))
    )
    target_user = user_result.scalar_one_or_none()
    if not target_user:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found",
        )
    # A former member is graded as of the last day they served and labelled
    # "Not a Current Member", so a member who returns finds the figures they
    # left with (owner decision 2026-12-15). The live matrix still lists
    # current members only. The label is decided before the exemption, which a
    # member who has left may still carry.
    is_current = is_current_member(target_user)
    graded_as_of: date | None = None
    if not is_current:
        today = await MemberServiceHistoryService(db).last_day_of_service_for(
            target_user
        )
        graded_as_of = today

    # An exempt member is graded like anyone else and labelled Exempt at the
    # end, so the figures are there the day the exemption ends (owner decision
    # 2026-12-15).
    is_exempt = bool(target_user.compliance_exempt)

    # Get all active requirements
    requirements_result = await db.execute(
        select(TrainingRequirement)
        .where(TrainingRequirement.organization_id == org_id)
        .where(TrainingRequirement.active.is_(True))
    )
    all_requirements = list(requirements_result.scalars().all())

    # The requirements that grade this member: the matching compliance
    # profile narrows the set, then applicability by type, rank, position and
    # join date. One resolution, shared with the matrix and the dashboard
    # (CLAUDE.md pitfall 29).
    grading = await load_compliance_grading(db, str(org_id))
    org_include_current = grading.include_current_month
    member_grading = grading.for_member(target_user, all_requirements)
    requirements = member_grading.requirements

    # The member's records the grader can read for these requirements.
    member_records = await load_graded_records(
        db, str(org_id), [str(user_id)], requirements, today, org_include_current
    )
    shift_dates = (
        await load_credited_shift_dates(
            db, str(org_id), [str(user_id)], requirements, today, org_include_current
        )
    ).get(str(user_id), [])
    evaluation_credits = (
        await load_evaluation_credits(
            db, str(org_id), [str(user_id)], requirements, today, org_include_current
        )
    ).get(str(user_id), {})
    held_sessions = await load_held_sessions(db, str(org_id), requirements)
    knowledge_test_attempts = (
        await load_knowledge_test_attempts(
            db, str(org_id), [str(user_id)], requirements
        )
    ).get(str(user_id), {})
    if graded_as_of is not None:
        # Nothing done after their last day counts toward it.
        credit = credit_through(
            graded_as_of,
            records=member_records,
            shift_dates=shift_dates,
            evaluation_credits=evaluation_credits,
            knowledge_test_attempts=knowledge_test_attempts,
        )
        member_records = credit.records
        shift_dates = credit.shift_dates
        evaluation_credits = credit.evaluation_credits
        knowledge_test_attempts = credit.knowledge_test_attempts

    # Fetch waivers
    waivers = await fetch_user_waivers(db, str(org_id), str(user_id))

    # Evaluate each applicable requirement using the shared evaluator. A
    # requirement inside the member's catch-up period counts neither way.
    join_date = member_join_date(target_user)
    requirements_met, requirements_total = tally_standing(
        _evaluate_member_requirement(
            req,
            member_records,
            today,
            waivers=waivers,
            org_include_current_month=org_include_current,
            count_excluded_month=grading.count_excluded_month,
            join_date=join_date,
            shift_dates=shift_dates,
            held_sessions=held_sessions,
            evaluation_credits=evaluation_credits,
            knowledge_test_attempts=knowledge_test_attempts,
        )[0]
        for req in requirements
    )

    # The colour is the matrix's standing, never the certificate counts. The
    # counts cover every certificate the member holds, required or not, and
    # measure expiry against today
    # (TrainingService.get_user_training_stats), while the grader reads the
    # latest record matching a requirement and judges
    # it at the requirement's as-of cut-off, which with the current month left
    # out is the end of last month. A certificate the department grades
    # already lowers the tally through its requirement's "expired" status.
    standing, _ = grading.classify(member_grading, requirements_met, requirements_total)
    if not is_current:
        standing = STANDING_NOT_CURRENT_MEMBER
    compliance_status = (
        "exempt" if is_exempt and is_current else _STANDING_COLOR[standing]
    )
    compliance_label = (
        "Exempt" if is_exempt and is_current else _STANDING_LABEL[standing]
    )
    certs_expiring_soon = stats.expiring_soon
    certs_expired = stats.expired

    return ComplianceSummary(
        user_id=user_id,
        requirements_met=requirements_met,
        requirements_total=requirements_total,
        certs_expiring_soon=certs_expiring_soon,
        expiring_certificate_ids=stats.expiring_certificate_ids,
        certs_expired=certs_expired,
        compliance_status=compliance_status,
        compliance_label=compliance_label,
        hours_this_year=stats.hours_this_year,
        active_certifications=stats.active_certifications,
        is_exempt=is_exempt,
        graded_as_of=graded_as_of,
    )


@router.get("/reports/user/{user_id}", response_model=TrainingReport)
async def generate_user_report(
    user_id: UUID,
    start_date: date = Query(..., description="Start date for report"),
    end_date: date = Query(..., description="End date for report"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Generate a training report for a user

    **Authentication required**
    """
    await _require_self_or_training_officer(db, current_user, user_id)
    training_service = TrainingService(db)
    report = await training_service.generate_training_report(
        organization_id=current_user.organization_id,
        start_date=start_date,
        end_date=end_date,
        user_id=user_id,
    )
    return report


@router.get(
    "/requirements/progress/{user_id}", response_model=list[RequirementProgress]
)
async def get_requirements_progress(
    user_id: UUID,
    year: int | None = Query(None, description="Year for requirements"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Get progress towards all requirements for a user

    **Authentication required**
    """
    await _require_self_or_training_officer(db, current_user, user_id)
    training_service = TrainingService(db)
    progress = await training_service.get_all_requirements_progress(
        user_id=user_id, organization_id=current_user.organization_id, year=year
    )
    return progress


@router.get("/certifications/expiring", response_model=list[TrainingRecordResponse])
async def get_expiring_certifications(
    days_ahead: int = Query(
        90, ge=0, le=3650, description="Number of days to look ahead"
    ),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Get certifications expiring within the specified timeframe

    **Authentication required** — non-officers see only their own certifications;
    `training.manage` holders see the whole organization.
    """
    is_officer = _has_permission(
        "training.manage", _collect_user_permissions(current_user)
    )
    training_service = TrainingService(db)
    expiring = await training_service.get_expiring_certifications(
        organization_id=current_user.organization_id,
        days_ahead=days_ahead,
        user_id=None if is_officer else current_user.id,
    )
    return expiring


# ============================================
# Certification Expiration Alert Processing
# ============================================


@router.get("/certifications/alert-settings", response_model=CertAlertSettings)
async def get_certification_alert_settings(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Read the department's certification expiry alert switches.

    Alerts are off until a training manager turns them on, so a department that
    has never opened this reads all three as off.

    Requires `training.manage` permission.
    """
    from app.services.cert_alert_service import CertAlertService

    service = CertAlertService(db)
    return await service.get_alert_settings(current_user.organization_id)


@router.put("/certifications/alert-settings", response_model=CertAlertSettings)
async def update_certification_alert_settings(
    updates: CertAlertSettingsUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Turn certification expiry alerts on or off, and choose who else is copied.

    - `enabled`: members are emailed (and notified in the app) at 90, 60, 30
      and 7 days before a certification expires, and again once it has.
    - `cc_chief_on_escalation`: the chief officers are copied on the expired
      notice.
    - `include_personal_email_on_final`: the expired notice also goes to the
      member's personal address.

    Only the switches sent are changed; the officer position lists kept in the
    same setting are left as they are.

    Requires `training.manage` permission.
    """
    from app.services.cert_alert_service import CertAlertService

    changes = updates.model_dump(exclude_unset=True)
    service = CertAlertService(db)
    settings = await service.update_alert_settings(
        current_user.organization_id, changes
    )
    if settings is None:
        raise HTTPException(status_code=404, detail="Organization not found")

    await log_audit_event(
        db=db,
        event_type="cert_alert_settings_updated",
        event_category="training",
        severity="info",
        event_data={"changes": changes, "settings": settings},
        user_id=str(current_user.id),
    )
    return settings


@router.post("/certifications/process-alerts")
async def process_certification_alerts(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Trigger the certification expiration alert pipeline for this organization.

    Sends both in-app notifications (always) and email (unless member has
    disabled email). Tiered alerts:
    - 90/60 days: notify member only
    - 30 days: notify member + CC training officer
    - 7 days: notify member + CC training + compliance officers
    - Expired: escalation with CC to chief + optional personal email

    This endpoint is idempotent — each tier is sent only once.
    Also triggered automatically by the daily cron job.

    Requires `training.manage` permission.
    """
    from app.services.cert_alert_service import CertAlertService

    service = CertAlertService(db)
    result = await service.process_alerts(current_user.organization_id)
    return result


@router.post("/certifications/process-alerts/all-orgs")
async def process_all_org_certification_alerts(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("system.admin")),
):
    """
    Run daily certification expiration alerts for ALL organizations.

    Intended for cron job / system scheduler. Processes every organization
    that has cert alerts enabled.

    Requires `system.admin` permission (cron service account).
    """
    from app.services.cert_alert_service import run_daily_cert_alerts

    result = await run_daily_cert_alerts(db)
    return result


# ============================================
# Historical Training Import (CSV)
# ============================================


class _UnmatchedCourseTally(TypedDict):
    name: str
    code: str | None
    count: int


def _csv_lines(text: str) -> Iterator[str]:
    """The text's lines, each with its newline, as ``io.StringIO`` gives them.

    StringIO copies the whole text into a buffer of up to four bytes a
    character, which for a 10 MB upload is the memory this reading avoids.
    Split on "\\n" alone, as StringIO's default does; the csv reader handles
    a "\\r\\n" ending and a quoted cell that spans lines from these pieces.
    """
    start = 0
    while (end := text.find("\n", start)) != -1:
        yield text[start : end + 1]
        start = end + 1
    if start < len(text):
        yield text[start:]


def _read_csv_rows(text: str) -> tuple[list[str], Iterator[dict[str, str]]]:
    """A CSV upload's headers, and its rows once the whole file has read.

    A file over ``MAX_TRAINING_CSV_ROWS`` data rows is refused here, before
    any row is matched (owner decision 2026-12-20).

    The csv reader raises ``csv.Error`` mid-iteration on a malformed file,
    most often a cell over its 131,072-character field limit. A first pass
    reads every row and keeps none, so that error is one 400 before anything
    is matched or saved, rather than a 500 partway through the rows. The rows
    are then read again one at a time: holding them all cost about 25 times
    the file's size, which a 10 MB upload can make more than the backend has.
    """
    checked = csv.reader(_csv_lines(text))
    fieldnames: list[str] | None = None
    data_rows = 0
    try:
        fieldnames = next(checked, [])
        for row in checked:
            # DictReader skips a blank line, and the preview numbers the
            # rows it yields, so a blank line is not a data row here either.
            if row:
                data_rows += 1
                problem = surplus_values_problem(
                    f"Data row {data_rows}", row, len(fieldnames)
                )
                if problem:
                    raise HTTPException(status_code=400, detail=problem)
                if data_rows > MAX_TRAINING_CSV_ROWS:
                    raise HTTPException(
                        status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                        detail=(
                            f"The CSV file has more than "
                            f"{MAX_TRAINING_CSV_ROWS:,} rows. Split it into "
                            f"files of {MAX_TRAINING_CSV_ROWS:,} rows or fewer "
                            "and import each one."
                        ),
                    )
    except csv.Error as exc:
        # Counted in records, not lines: a quoted cell can span lines, and
        # the reader's line count is not advanced for the line that failed.
        where = "the header" if fieldnames is None else f"data row {data_rows + 1}"
        raise HTTPException(
            status_code=400,
            detail=f"The CSV file could not be read at {where}: {exc}",
        )
    # The same text and the same reader settings, so this pass cannot fail
    # where the first succeeded.
    return fieldnames, iter(csv.DictReader(_csv_lines(text)))


@router.post("/import/parse")
async def parse_historical_import(
    file: UploadFile = File(...),
    match_by: str = Query(
        "membership_number",
        pattern=r"^(email|membership_number)$",
        description="How to match CSV rows to members: membership_number or email",
    ),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Parse a CSV file of historical training records and return a preview.

    Matches members using the strategy specified by `match_by`:
    - **membership_number**: Match by membership number (default, most reliable)
    - **email**: Match by email address (checks both primary and personal email)

    Also matches courses by name/code.
    Returns parsed rows with match status so the user can review
    and map unmatched courses before confirming the import.

    **Requires permission: training.manage**
    """
    if not file.filename or not file.filename.lower().endswith(".csv"):
        raise HTTPException(status_code=400, detail="Only CSV files are accepted")

    # Read and decode CSV
    try:
        contents = await read_upload_limited(file, MAX_TRAINING_CSV_BYTES)
        # Parsed in memory and never stored, but a file entering the
        # platform all the same: scanned before it is read.
        await reject_if_malicious(
            db,
            contents,
            upload_kind="training_history_import",
            detected_mime=None,
            user=current_user,
        )
        decoded = contents.decode("utf-8-sig")  # Handle BOM
    # UnicodeDecodeError first: it is a ValueError subclass, so with the
    # oversize handler first a non-UTF-8 file was reported as "exceeds the
    # 10MB limit" and never reached the Latin-1 fallback.
    except UnicodeDecodeError:
        try:
            decoded = contents.decode("latin-1")
        except Exception:
            raise HTTPException(
                status_code=400,
                detail="Unable to decode file. Please use UTF-8 encoding.",
            )
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail="CSV file exceeds the 10MB limit.",
        )

    column_headers, csv_rows = _read_csv_rows(decoded)
    if not column_headers:
        raise HTTPException(status_code=400, detail="CSV file has no headers")

    # Normalize header lookup: lowercase stripped
    header_map = {h.strip().lower().replace(" ", "_"): h for h in column_headers}

    # Determine which CSV columns map to which fields
    def find_col(candidates: list[str]) -> str | None:
        for c in candidates:
            if c in header_map:
                return header_map[c]
        return None

    col_email = find_col(["email", "member_email", "user_email", "e-mail", "e_mail"])
    col_membership = find_col(
        [
            "membership_number",
            "badge_number",
            "badge",
            "badge_no",
            "employee_id",
            "employee_number",
            "member_id",
            "id_number",
        ]
    )
    col_name = find_col(["name", "member_name", "full_name", "member", "employee_name"])
    col_course = find_col(
        ["course_name", "course", "training", "training_name", "class", "class_name"]
    )
    col_course_code = find_col(["course_code", "code", "class_code"])
    col_type = find_col(["training_type", "type", "category"])
    col_date = find_col(
        ["completion_date", "date_completed", "date", "completed", "completed_date"]
    )
    col_expiration = find_col(
        ["expiration_date", "expires", "expiry", "expiry_date", "cert_expiration"]
    )
    col_hours = find_col(
        ["hours_completed", "hours", "duration", "credit_hours", "total_hours"]
    )
    col_start = find_col(["start_time", "time_in", "start", "started", "begin_time"])
    col_end = find_col(["end_time", "time_out", "end", "ended", "finish_time"])
    col_credit = find_col(["credit_hours", "credits", "ceu", "ce_hours"])
    col_cert = find_col(
        ["certification_number", "cert_number", "cert_no", "certificate"]
    )
    col_agency = find_col(["issuing_agency", "agency", "issuer", "issued_by"])
    col_instructor = find_col(["instructor", "trainer", "taught_by"])
    col_location = find_col(["location", "venue", "training_location", "site"])
    col_score = find_col(["score", "grade", "test_score"])
    col_passed = find_col(["passed", "pass", "pass_fail", "result"])
    col_notes = find_col(["notes", "comments", "remarks", "description"])

    # Validate required columns based on match strategy
    if match_by == "email" and not col_email:
        raise HTTPException(
            status_code=400,
            detail="CSV must contain an 'email' column for email matching. "
            f"Found columns: {', '.join(column_headers)}",
        )
    if match_by == "membership_number" and not col_membership:
        raise HTTPException(
            status_code=400,
            detail="CSV must contain a 'membership_number' column for membership number matching. "
            f"Found columns: {', '.join(column_headers)}",
        )
    if not col_course:
        raise HTTPException(
            status_code=400,
            detail="CSV must contain a 'course_name' or 'course' column. "
            f"Found columns: {', '.join(column_headers)}",
        )

    # Pre-load org members and build lookup maps
    members_result = await db.execute(
        select(User)
        .where(User.organization_id == current_user.organization_id)
        .where(User.status != "archived")
    )
    members = members_result.scalars().all()

    email_to_user = {}
    membership_to_user = {}

    for m in members:
        if m.email:
            email_to_user[m.email.strip().lower()] = m
        if hasattr(m, "personal_email") and m.personal_email:
            email_to_user[m.personal_email.strip().lower()] = m
        if hasattr(m, "membership_number") and m.membership_number:
            membership_to_user[m.membership_number.strip().lower()] = m

    # Pre-load existing courses
    courses_result = await db.execute(
        select(TrainingCourse)
        .where(TrainingCourse.organization_id == current_user.organization_id)
        .where(TrainingCourse.active.is_(True))
    )
    courses = courses_result.scalars().all()
    course_name_map = {c.name.strip().lower(): c for c in courses}
    course_code_map = {c.code.strip().lower(): c for c in courses if c.code}

    # Parse rows
    rows = []
    parse_errors = []
    unmatched_course_counts: dict[str, _UnmatchedCourseTally] = {}
    members_matched_set = set()
    members_unmatched_set = set()
    row_num = 0

    for raw_row in csv_rows:
        row_num += 1
        row_errors = []

        # Extract match fields
        email_val = (raw_row.get(col_email) or "").strip().lower() if col_email else ""
        membership_val = (
            (raw_row.get(col_membership) or "").strip().lower()
            if col_membership
            else ""
        )

        # Extract name for display (optional column)
        name_val = (raw_row.get(col_name) or "").strip() if col_name else ""

        # Validate required match field
        match_key = ""
        if match_by == "email":
            match_key = email_val
            if not match_key:
                row_errors.append("Missing email")
        elif match_by == "membership_number":
            match_key = membership_val
            if not match_key:
                row_errors.append("Missing membership number")

        course_val = (raw_row.get(col_course) or "").strip()
        if not course_val:
            row_errors.append("Missing course name")

        # Match member by selected strategy
        user_id = None
        matched_name = None
        member_matched = False

        def try_match(lookup: dict, key: str) -> bool:
            nonlocal user_id, matched_name, member_matched
            if key and key in lookup:
                user = lookup[key]
                user_id = str(user.id)
                matched_name = (
                    f"{user.first_name or ''} {user.last_name or ''}".strip()
                    or user.username
                )
                member_matched = True
                return True
            return False

        if match_by == "email":
            try_match(email_to_user, email_val)
        elif match_by == "membership_number":
            try_match(membership_to_user, membership_val)

        if user_id == str(current_user.id):
            row_errors.append(OWN_TRAINING_RECORD_ERROR)

        if member_matched:
            members_matched_set.add(match_key)
        elif match_key:
            members_unmatched_set.add(match_key)

        # Match course
        course_matched = False
        matched_course_id = None
        course_code_val = (
            (raw_row.get(col_course_code) or "").strip() if col_course_code else None
        )
        course_lower = course_val.lower()

        if course_code_val and course_code_val.lower() in course_code_map:
            course_matched = True
            matched_course_id = str(course_code_map[course_code_val.lower()].id)
        elif course_lower in course_name_map:
            course_matched = True
            matched_course_id = str(course_name_map[course_lower].id)

        if not course_matched and course_val:
            key = course_val.lower()
            if key not in unmatched_course_counts:
                unmatched_course_counts[key] = {
                    "name": course_val,
                    "code": course_code_val,
                    "count": 0,
                }
            unmatched_course_counts[key]["count"] += 1

        # Parse date fields
        def parse_date(val: str | None) -> date | None:
            if not val:
                return None
            val = val.strip()
            for fmt in (
                "%Y-%m-%d",
                "%m/%d/%Y",
                "%m-%d-%Y",
                "%d/%m/%Y",
                "%m/%d/%y",
                "%Y/%m/%d",
            ):
                try:
                    return datetime.strptime(val, fmt).date()
                except ValueError:
                    continue
            row_errors.append(f"Invalid date format: {val}")
            return None

        raw_completion = (raw_row.get(col_date) or "").strip() if col_date else ""
        completion = parse_date(raw_completion)
        # The wizard imports every row as completed, and a completed record
        # with no date counts toward no requirement window and no period total
        # while still showing in the member's history. An unreadable date has
        # already said so above; a blank or missing one says so here.
        if not raw_completion:
            row_errors.append("Missing completion date")
        expiration = parse_date(raw_row.get(col_expiration) if col_expiration else None)

        # Parse numeric fields
        def parse_score(val: str | None) -> float | None:
            if not val or not val.strip():
                return None
            try:
                number = float(val.strip())
            except ValueError:
                number = math.nan
            # float() reads "nan" and "inf", which no column here can hold.
            if math.isnan(number) or abs(number) > FLOAT32_MAX:
                row_errors.append(f"Invalid number: {val}")
                return None
            if number < 0:
                row_errors.append(f"Score cannot be negative: {val.strip()}")
                return None
            return number

        def parse_hours(val: str | None) -> float | None:
            if not val or not val.strip():
                return None
            try:
                return read_hours(val)
            except ValueError as unreadable:
                row_errors.append(str(unreadable))
                return None

        # Start and end times, when a row has both, are the hours; the hours
        # or duration column is read only without them (owner decision
        # 2026-12-15).
        start_val = (raw_row.get(col_start) or "").strip() if col_start else ""
        end_val = (raw_row.get(col_end) or "").strip() if col_end else ""
        if start_val and end_val:
            try:
                hours: float | None = hours_between(start_val, end_val)
            except ValueError as bad_times:
                row_errors.append(str(bad_times))
                hours = None
        elif start_val:
            row_errors.append("A start time needs an end time")
            hours = None
        elif end_val:
            row_errors.append("An end time needs a start time")
            hours = None
        else:
            hours = parse_hours(raw_row.get(col_hours) if col_hours else None)
        credit = parse_hours(raw_row.get(col_credit) if col_credit else None)
        score = parse_score(raw_row.get(col_score) if col_score else None)

        # Parse passed
        passed_val = None
        if col_passed:
            try:
                passed_val = read_passed(raw_row.get(col_passed) or "")
            except ValueError as unreadable:
                row_errors.append(str(unreadable))

        parsed_row = HistoricalImportParsedRow(
            row_number=row_num,
            email=email_val or None,
            membership_number=membership_val or None,
            member_name=name_val or None,
            user_id=user_id,
            matched_member_name=matched_name,
            member_matched=member_matched,
            course_name=course_val,
            course_code=course_code_val,
            course_matched=course_matched,
            matched_course_id=matched_course_id,
            training_type=((raw_row.get(col_type) or "").strip() if col_type else None),
            completion_date=completion,
            expiration_date=expiration,
            hours_completed=hours,
            credit_hours=credit,
            certification_number=(
                (raw_row.get(col_cert) or "").strip() if col_cert else None
            ),
            issuing_agency=(
                (raw_row.get(col_agency) or "").strip() if col_agency else None
            ),
            instructor=(
                (raw_row.get(col_instructor) or "").strip() if col_instructor else None
            ),
            location=(
                (raw_row.get(col_location) or "").strip() if col_location else None
            ),
            score=score,
            passed=passed_val,
            notes=(raw_row.get(col_notes) or "").strip() if col_notes else None,
        )
        row_errors.extend(too_long_errors(parsed_row.model_dump()))
        parsed_row.errors = row_errors
        rows.append(parsed_row)

        if row_errors:
            for e in row_errors:
                parse_errors.append(f"Row {row_num}: {e}")

    # Repeats of records already accepted, and of earlier rows in this file.
    # Only a row that would otherwise import is checked: one with errors or
    # no member says so already.
    repeat_check = await RepeatCheck.load(
        db,
        str(current_user.organization_id),
        (
            (r.user_id, r.completion_date)
            for r in rows
            if r.user_id and r.completion_date and not r.errors
        ),
    )
    for r in rows:
        if not r.user_id or r.completion_date is None or r.errors:
            continue
        r.duplicate_reason, r.review_reason = repeat_check.check(
            r.row_number,
            r.user_id,
            r.completion_date,
            r.matched_course_id,
            r.course_name,
            r.hours_completed or 0,
            failed=r.passed is False,
        )
        r.review_course_id = r.matched_course_id if r.review_reason else None
        # Only a row that imports as it stands shuts out a later one; a row
        # held for review is imported only if the officer chooses it.
        if r.duplicate_reason is None and r.review_reason is None:
            repeat_check.add(
                r.row_number,
                r.user_id,
                r.completion_date,
                r.matched_course_id,
                r.course_name,
                r.hours_completed or 0,
                failed=r.passed is False,
            )

    from app.schemas.training import HistoricalImportParseResponse, UnmatchedCourse

    unmatched_courses = [
        UnmatchedCourse(
            csv_course_name=v["name"],
            csv_course_code=v["code"],
            occurrences=v["count"],
        )
        for v in sorted(unmatched_course_counts.values(), key=lambda x: -x["count"])
    ]

    return HistoricalImportParseResponse(
        total_rows=row_num,
        valid_rows=sum(
            1
            for r in rows
            if not r.errors
            and r.member_matched
            and r.duplicate_reason is None
            and r.review_reason is None
        ),
        members_matched=len(members_matched_set),
        members_unmatched=len(members_unmatched_set),
        courses_matched=sum(1 for r in rows if r.course_matched),
        unmatched_courses=unmatched_courses,
        column_headers=column_headers,
        rows=rows,
        parse_errors=first_reasons(parse_errors, 50),
    )


@dataclass(frozen=True)
class _RowCourse:
    """Where one import row's record goes, or why it goes nowhere."""

    skip: bool = False
    mapping_error: str | None = None
    outside_catalog: bool = False
    course_id: str | None = None
    # Set when the row's course is created with its first imported record.
    new_course_name: str | None = None
    training_type: str = ""


@dataclass
class _ImportCourses:
    """A confirm request's course mappings, with its member and course ids
    checked against the caller's organization.

    Shared by the confirm step and the re-check before it, so the preview
    judges each row against the course the confirm step will record it under.
    """

    course_map: dict[str, CourseMappingEntry]
    # A create_new mapping whose type is not a training type creates nothing,
    # and the rows that use it fail with that reason (TR-17) instead of the
    # whole confirm failing on the course's flush.
    invalid_mappings: dict[str, str]
    # Created with the first record imported under it, so a course whose
    # every row is refused is not left behind in the catalog.
    new_course_types: dict[str, str]
    valid_member_ids: set[str]
    valid_course_ids: set[str]

    @classmethod
    async def load(
        cls,
        db: AsyncSession,
        request: HistoricalImportConfirmRequest,
        organization_id: str,
    ) -> "_ImportCourses":
        course_map = {m.csv_course_name.lower(): m for m in request.course_mappings}
        new_course_types: dict[str, str] = {}
        invalid_mappings: dict[str, str] = {}
        for mapping in request.course_mappings:
            if mapping.action == "create_new":
                try:
                    t_type = validate_enum_value(
                        mapping.new_training_type or request.default_training_type,
                        TrainingType,
                        "training_type",
                    )
                except ValueError as e:
                    invalid_mappings[mapping.csv_course_name.lower()] = str(e)
                    continue
                new_course_types[mapping.csv_course_name.lower()] = t_type

        # Every targeted user must be a member of this org: the
        # client-supplied row.user_id is never trusted.
        row_user_ids = {str(r.user_id) for r in request.rows if r.user_id}
        valid_member_ids: set[str] = set()
        if row_user_ids:
            member_result = await db.execute(
                select(User.id)
                .where(User.id.in_(row_user_ids))
                .where(User.organization_id == organization_id)
            )
            valid_member_ids = {str(uid) for (uid,) in member_result.all()}

        # XC-1: every course_id the request could resolve to (either a row's
        # already-"matched" id or a map_existing mapping's id) must belong to
        # the caller's org before it's stored. Both are client-supplied on
        # this exact request — a parse-time match doesn't survive the round
        # trip through the client, so it's re-validated here alongside the
        # mapping ids rather than trusted.
        candidate_course_ids = {
            str(r.matched_course_id) for r in request.rows if r.matched_course_id
        } | {
            str(m.existing_course_id)
            for m in request.course_mappings
            if m.action == "map_existing" and m.existing_course_id
        }
        valid_course_ids: set[str] = set()
        if candidate_course_ids:
            course_result = await db.execute(
                select(TrainingCourse.id)
                .where(TrainingCourse.id.in_(candidate_course_ids))
                .where(TrainingCourse.organization_id == organization_id)
            )
            valid_course_ids = {str(cid) for (cid,) in course_result.all()}

        return cls(
            course_map,
            invalid_mappings,
            new_course_types,
            valid_member_ids,
            valid_course_ids,
        )

    def resolve(
        self,
        row: HistoricalImportParsedRow,
        created_courses: dict[str, str],
        default_training_type: str,
    ) -> _RowCourse:
        course_id = row.matched_course_id
        new_course_name: str | None = None
        training_type = row.training_type or default_training_type

        if not row.course_matched:
            name = row.course_name.lower()
            mapping_error = self.invalid_mappings.get(name)
            if mapping_error:
                return _RowCourse(mapping_error=mapping_error)
            row_mapping = self.course_map.get(name)
            if row_mapping:
                if row_mapping.action == "skip":
                    return _RowCourse(skip=True)
                if row_mapping.action == "map_existing":
                    course_id = row_mapping.existing_course_id
                elif row_mapping.action == "create_new":
                    course_id = created_courses.get(name)
                    if course_id is None:
                        new_course_name = row_mapping.csv_course_name
                    if row_mapping.new_training_type:
                        training_type = row_mapping.new_training_type
            # With no mapping the row is imported with course_name only.

        # created_courses' ids are server-generated (always in-org);
        # matched_course_id and existing_course_id are client-supplied.
        if (
            course_id
            and course_id not in created_courses.values()
            and course_id not in self.valid_course_ids
        ):
            return _RowCourse(outside_catalog=True)

        # The CSV's type column may be a free-text "category" column (the
        # parser accepts either name), so a value that is not a training type
        # falls back to the import's default rather than failing the row.
        # Case and spacing are forgiven first, so "Certification" is kept as
        # certification rather than quietly becoming the default.
        normalized_type = (training_type or "").strip().lower()
        return _RowCourse(
            course_id=course_id,
            new_course_name=new_course_name,
            training_type=(
                normalized_type
                if normalized_type in {t.value for t in TrainingType}
                else default_training_type
            ),
        )


@router.post("/import/recheck", response_model=HistoricalImportRecheckResponse)
async def recheck_historical_import(
    request: HistoricalImportConfirmRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Check the preview's rows again once their courses have been mapped.

    The preview checks a row whose course the catalog did not match by its
    name alone. Mapped to a catalog course, it may repeat or differ from a
    record already under that course, which the officer must see (and be
    able to approve) before confirming. Each row is resolved exactly as the
    confirm step resolves it. An approval is kept only while the reason it
    answered, and the course it was found under, are unchanged. Nothing is
    saved.

    **Requires permission: training.manage**
    """
    courses = await _ImportCourses.load(db, request, str(current_user.organization_id))
    # Checked in place: the parsed request is this call's own, and a deep copy
    # of every row doubled what a large upload held in memory (security review).
    rows = request.rows
    repeat_check = await RepeatCheck.load(
        db,
        str(current_user.organization_id),
        (
            (str(r.user_id), r.completion_date)
            for r in rows
            if r.user_id
            and str(r.user_id) in courses.valid_member_ids
            and r.completion_date is not None
            and not r.errors
        ),
    )
    created_courses: dict[str, str] = {}
    for row in rows:
        if (
            not row.user_id
            or str(row.user_id) not in courses.valid_member_ids
            or row.completion_date is None
            or row.errors
        ):
            continue
        resolved = courses.resolve(row, created_courses, request.default_training_type)
        if resolved.skip:
            continue
        if resolved.mapping_error is not None:
            row.errors.append(resolved.mapping_error)
            continue
        if resolved.outside_catalog:
            row.errors.append(
                f"Course '{row.course_name}' is not in this organization's catalog"
            )
            continue
        previous_review = (row.review_reason, row.review_course_id)
        row.duplicate_reason, row.review_reason = repeat_check.check(
            row.row_number,
            str(row.user_id),
            row.completion_date,
            resolved.course_id,
            row.course_name,
            row.hours_completed or 0,
            failed=row.passed is False,
        )
        row.review_course_id = resolved.course_id if row.review_reason else None
        # The reason's text names neither the course nor the stored record, so
        # a remap to another course with a matching record reads the same.
        if (
            row.review_reason is None
            or (row.review_reason, row.review_course_id) != previous_review
        ):
            row.import_anyway = False
        if row.duplicate_reason is None and (
            row.review_reason is None or row.import_anyway
        ):
            repeat_check.add(
                row.row_number,
                str(row.user_id),
                row.completion_date,
                resolved.course_id,
                row.course_name,
                row.hours_completed or 0,
                failed=row.passed is False,
            )
    return HistoricalImportRecheckResponse(rows=rows)


@router.post("/import/confirm")
async def confirm_historical_import(
    request: HistoricalImportConfirmRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Confirm and execute a historical training import.

    Takes the parsed rows (possibly with updated course mappings) and creates
    TrainingRecord entries for each valid, matched row.

    **Requires permission: training.manage**
    """
    from app.schemas.training import HistoricalImportResult

    await lock_organization_scope(
        db, str(current_user.organization_id), SIGNUP_MATCHING
    )
    courses = await _ImportCourses.load(db, request, str(current_user.organization_id))
    created_courses: dict[str, str] = {}

    imported = 0
    skipped = 0
    failed = 0
    errors = []
    notices: list[str] = []
    imported_records: list[TrainingRecord] = []

    # The preview's repeat check is asked again here, against the records as
    # they are now: the rows come back from the client, and a second confirm
    # of the same preview (a double click, a re-upload) must not import
    # anything twice (pitfall #36).
    repeat_check = await RepeatCheck.load(
        db,
        str(current_user.organization_id),
        (
            (str(r.user_id), r.completion_date)
            for r in request.rows
            if r.user_id
            and str(r.user_id) in courses.valid_member_ids
            and r.completion_date is not None
        ),
    )

    for row in request.rows:
        # Skip rows without matched member
        if not row.user_id:
            skipped += 1
            continue

        # Reject rows targeting a user outside this org.
        if str(row.user_id) not in courses.valid_member_ids:
            failed += 1
            errors.append(
                f"Row {row.row_number}: the member is not in this organization"
            )
            continue

        # Asked again here for the same reason as the rules below: the preview
        # flags the row, but the rows come back from the client.
        if str(row.user_id) == str(current_user.id):
            failed += 1
            errors.append(f"Row {row.row_number}: {OWN_TRAINING_RECORD_ERROR}")
            continue

        # The preview lists a row with errors under Errors, not as ready, so
        # it is not imported: a bad hours value would otherwise become 0.
        if row.errors:
            failed += 1
            errors.append(f"Row {row.row_number}: {row.errors[0]}")
            continue

        # The rows come back from the client, so the lengths are asked again.
        too_long = too_long_errors(row.model_dump())
        if too_long:
            failed += 1
            errors.append(f"Row {row.row_number}: {too_long[0]}")
            continue

        # The parse step flags these, but the confirm request carries every
        # row it was handed, so the rule is enforced where the record is made.
        if (
            request.default_status == TrainingStatus.COMPLETED.value
            and row.completion_date is None
        ):
            failed += 1
            errors.append(f"Row {row.row_number}: no completion date")
            continue

        resolved = courses.resolve(row, created_courses, request.default_training_type)
        if resolved.skip:
            skipped += 1
            continue
        if resolved.mapping_error is not None:
            failed += 1
            errors.append(f"Row {row.row_number}: {resolved.mapping_error}")
            continue
        if resolved.outside_catalog:
            failed += 1
            errors.append(
                f"Row {row.row_number}: course '{row.course_name}' is not in this "
                "organization's catalog"
            )
            continue
        course_id = resolved.course_id
        course_name = row.course_name
        new_course_name = resolved.new_course_name
        training_type = resolved.training_type

        if row.completion_date is not None:
            duplicate_reason, review_reason = repeat_check.check(
                row.row_number,
                str(row.user_id),
                row.completion_date,
                str(course_id) if course_id else None,
                course_name,
                row.hours_completed or 0,
                failed=row.passed is False,
            )
            if duplicate_reason is not None:
                skipped += 1
                notices.append(f"Row {row.row_number} skipped: {duplicate_reason}")
                continue
            if review_reason is not None and not row.import_anyway:
                skipped += 1
                notices.append(
                    f"Row {row.row_number} skipped: needs review. {review_reason}"
                )
                continue

        try:
            async with db.begin_nested():
                if new_course_name is not None:
                    # One savepoint with the record: a refused insert takes
                    # the course with it, and the next row creates it again.
                    new_course = TrainingCourse(
                        id=generate_uuid(),
                        organization_id=current_user.organization_id,
                        name=new_course_name,
                        training_type=courses.new_course_types[new_course_name.lower()],
                        duration_hours=0,
                        active=True,
                        created_by=current_user.id,
                    )
                    db.add(new_course)
                    await db.flush()
                    course_id = str(new_course.id)
                record = TrainingRecord(
                    organization_id=current_user.organization_id,
                    user_id=row.user_id,
                    course_id=course_id,
                    course_name=course_name,
                    course_code=row.course_code,
                    training_type=training_type,
                    completion_date=row.completion_date,
                    expiration_date=row.expiration_date,
                    hours_completed=row.hours_completed or 0,
                    credit_hours=row.credit_hours,
                    certification_number=row.certification_number,
                    issuing_agency=row.issuing_agency,
                    # A class the member failed earns nothing: only completed
                    # records are credited.
                    status=(
                        TrainingStatus.FAILED.value
                        if row.passed is False
                        and request.default_status == TrainingStatus.COMPLETED.value
                        else request.default_status
                    ),
                    score=row.score,
                    passed=row.passed,
                    instructor=row.instructor,
                    location=row.location,
                    notes=row.notes or "Imported from historical CSV",
                    created_by=current_user.id,
                )
                db.add(record)
            # Only once the savepoint has released: a row whose insert failed
            # was rolled back, and must not be ledgered or synced.
            if new_course_name is not None and course_id is not None:
                created_courses[new_course_name.lower()] = course_id
            imported_records.append(record)
            imported += 1
            if row.completion_date is not None:
                repeat_check.add(
                    row.row_number,
                    str(row.user_id),
                    row.completion_date,
                    str(course_id) if course_id else None,
                    course_name,
                    row.hours_completed or 0,
                    failed=row.passed is False,
                )
        except Exception as e:
            failed += 1
            errors.append(f"Row {row.row_number}: {safe_error_detail(e)}")

    await ledger_csv_imports(db, str(current_user.organization_id), imported_records)
    await _answer_imported_signups(db, current_user, imported_records)
    await db.commit()

    # A backfilled certification confers the same qualification a freshly
    # recorded one does; sync_from_training_record never pulls a live card's
    # expiry backwards, so importing history cannot lapse a current one.
    await _sync_qualifications(db, imported_records)

    await log_audit_event(
        db=db,
        event_type="historical_training_imported",
        event_category="training",
        severity="info",
        event_data={
            "total": len(request.rows),
            "imported": imported,
            "skipped": skipped,
            "failed": failed,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return HistoricalImportResult(
        total=len(request.rows),
        imported=imported,
        skipped=skipped,
        failed=failed,
        errors=first_reasons(errors, 20),
        notices=first_reasons(notices, 50),
    )


# ============================================
# Compliance Matrix
# ============================================


class RequirementStatusItem(BaseModel):
    """One cell of the compliance matrix.

    Everything below ``expiry_date`` was added for the triage view and is
    optional: a certification has no count to report, and a caller written
    against the original four fields keeps working unchanged.
    """

    requirement_id: str
    requirement_name: str
    # "completed", "in_progress", "expired", "not_started", "catch_up" for an
    # existing member's unmet requirement before its catch-up deadline, or
    # "not_applicable" for a session-attendance requirement with no session
    # held yet in the member's window (graded neither way, W80-9).
    status: str
    completion_date: str | None = None
    expiry_date: str | None = None
    # Countable requirement types (hours, shifts, calls, courses) report how
    # far along the member is; certifications and pass/fail types report None.
    progress_current: float | None = None
    progress_required: float | None = None
    progress_unit: str | None = None
    # base_required is the target before waiver proration. It differs from
    # progress_required only when waived_months > 0, which is what lets the UI
    # say "target reduced 24 -> 16 for 2 waived months" instead of showing a
    # number nobody can account for.
    base_required: float | None = None
    waived_months: int = 0
    # waived_months split by reason, so the cell can say "on leave" only when
    # a leave of absence is why; a month both covered counts in both.
    leave_months: int = 0
    waiver_months: int = 0
    window_start: str | None = None
    window_end: str | None = None
    # The date THIS cell was judged against. Requirements can each override
    # include_current_month, so one cell may be settled through last month-end
    # while its neighbour is settled through today. The top-level as_of is the
    # earliest of these; a renewal warning measured from that earliest date
    # would read a certificate as comfortably valid when it is in fact inside
    # the renewal window today.
    as_of: str | None = None
    # Set with status "catch_up": the date the existing member has until.
    catch_up_deadline: str | None = None
    # Met by a Chief's override rather than by the count.
    overridden: bool = False
    # Met because the member was excused from every session or month of the
    # period (owner decision 2026-12-01): counts as met, reads "Excused".
    excused: bool = False
    # HOURS only: average hours a month in the months not excused, and the
    # department's monthly pace (training_compliance.MonthlyPace). Shown
    # beside the total; the status above is still graded on the total.
    monthly_average: float | None = None
    monthly_needed: float | None = None


class MemberComplianceRow(BaseModel):
    user_id: str
    member_name: str
    requirements: list[RequirementStatusItem]
    # None when nothing grades the member (standing "not_applicable").
    completion_pct: float | None
    membership_type: str | None = None
    # "operational" | "administrative" | "social", for the matrix's class
    # filter. None for a membership tier the class map does not know and no
    # recorded class: the screen lists such a member only under "All" rather
    # than guessing a class for them.
    member_class: str | None = None
    # Counts of *applicable* requirements — a requirement restricted to another
    # membership type is not in this member's denominator.
    requirements_met: int = 0
    requirements_total: int = 0
    # "compliant" | "at_risk" | "non_compliant" | "not_applicable", from
    # classify_standing with the org's configured thresholds so the matrix
    # agrees with the dashboard; "exempt" for a member the department exempts,
    # whose requirements and counts are still their real grade.
    standing: str = "compliant"


class MatrixRequirementItem(BaseModel):
    id: str
    name: str
    requirement_type: str | None = None
    frequency: str | None = None
    target: float | None = None
    target_unit: str | None = None
    # How the one seat this requirement counts reads, or None when time in
    # any seat counts (owner decisions 2026-11-26).
    credited_seat_label: str | None = None
    # The viewer may record a Chief's override on this requirement.
    can_override: bool = False


def _enum_value(value) -> str | None:
    """Unwrap a SQLAlchemy Enum column to its string value."""
    if value is None:
        return None
    return value.value if hasattr(value, "value") else str(value)


# Which "required_*" column carries the target, per requirement type. Types not
# listed here (certification, skills_evaluation, checklist, ...) are pass/fail
# and have no number to count toward.
_TARGET_BY_TYPE = {
    RequirementType.HOURS.value: ("required_hours", "hours"),
    RequirementType.SHIFTS.value: ("required_shifts", "shifts"),
    RequirementType.CALLS.value: ("required_calls", "calls"),
    RequirementType.EVALUATED_SHIFTS.value: ("required_shifts", "evaluated shifts"),
    RequirementType.TRANSPORTS.value: ("required_transports", "transports"),
    RequirementType.REFUSALS.value: ("required_refusals", "refusals"),
    RequirementType.EVALUATED_CALLS.value: ("required_calls", "evaluated calls"),
    # A share, not a count: the screen renders it "60% of sessions".
    RequirementType.SESSION_ATTENDANCE.value: (
        "required_attendance_pct",
        "percent_of_sessions",
    ),
}


def _requirement_target(req) -> float | None:
    """The countable target for a requirement, or None if it is pass/fail."""
    req_type = _enum_value(req.requirement_type)
    if req_type == RequirementType.COURSES.value:
        return float(len(req.required_courses or [])) or None
    field = _TARGET_BY_TYPE.get(req_type or "")
    if not field:
        return None
    value = getattr(req, field[0], None)
    return float(value) if value else None


def _requirement_target_unit(req) -> str | None:
    """The unit its target is counted in ("hours", "shifts", ...)."""
    req_type = _enum_value(req.requirement_type)
    if req_type == RequirementType.COURSES.value:
        return "courses"
    field = _TARGET_BY_TYPE.get(req_type or "")
    return field[1] if field else None


# Aliases for the shared compliance utilities (kept for local references)
_get_requirement_date_window = get_requirement_date_window
_evaluate_member_requirement = evaluate_member_requirement


@router.get("/category-hours/{user_id}")
async def get_category_hour_breakdown(
    user_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Get per-category hour breakdown for a member.

    Returns total hours completed in each training category within the
    current biannual cycle, so training officers can verify NCCR topic
    area progress against national/state minimums.
    """
    await _require_self_or_training_officer(db, current_user, user_id)
    from app.models.training import TrainingCategory

    org_id = str(current_user.organization_id)

    # Verify target user belongs to same org
    user_result = await db.execute(
        select(User).where(User.id == str(user_id), User.organization_id == org_id)
    )
    if not user_result.scalar_one_or_none():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="User not found"
        )

    # Default to a 2-year window for biannual NREMT cycles
    today = await resolve_org_today(db, org_id)
    # relativedelta lands Feb 29 on Feb 28; replace(year=...) raised there.
    window_start = today - relativedelta(years=2)

    records_result = await db.execute(
        select(TrainingRecord).where(
            TrainingRecord.user_id == str(user_id),
            TrainingRecord.organization_id == org_id,
            TrainingRecord.status == TrainingStatus.COMPLETED,
            TrainingRecord.completion_date >= window_start,
            TrainingRecord.category_id.isnot(None),
        )
    )
    records = records_result.scalars().all()

    # Sum hours per category
    hours_by_category: dict[str, float] = {}
    for rec in records:
        cid = rec.category_id
        # The query above keeps only records with a category.
        if cid is None:
            continue
        hours_by_category[cid] = hours_by_category.get(cid, 0) + (
            rec.hours_completed or 0
        )

    # Look up category details
    cat_ids = list(hours_by_category.keys())
    categories: dict[str, dict] = {}
    if cat_ids:
        cat_result = await db.execute(
            select(TrainingCategory).where(
                TrainingCategory.id.in_(cat_ids),
                TrainingCategory.organization_id == org_id,
            )
        )
        for cat in cat_result.scalars().all():
            categories[cat.id] = {
                "name": cat.name,
                "code": cat.code,
                "registry_code": cat.registry_code,
            }

    # Build response
    breakdown = []
    for cid, hours in sorted(
        hours_by_category.items(),
        key=lambda x: x[1],
        reverse=True,
    ):
        cat_info = categories.get(cid, {})
        breakdown.append(
            {
                "category_id": cid,
                "category_name": cat_info.get("name", "Unknown"),
                "category_code": cat_info.get("code"),
                "registry_code": cat_info.get("registry_code"),
                "hours_completed": round(hours, 2),
            }
        )

    # Also include uncategorized hours
    uncat_result = await db.execute(
        select(TrainingRecord).where(
            TrainingRecord.user_id == str(user_id),
            TrainingRecord.organization_id == org_id,
            TrainingRecord.status == TrainingStatus.COMPLETED,
            TrainingRecord.completion_date >= window_start,
            TrainingRecord.category_id.is_(None),
        )
    )
    uncat_records = uncat_result.scalars().all()
    uncat_hours = sum(r.hours_completed or 0 for r in uncat_records)

    total_hours = sum(h for h in hours_by_category.values()) + uncat_hours

    return {
        "user_id": str(user_id),
        "window_start": window_start.isoformat(),
        "window_end": today.isoformat(),
        "total_hours": round(total_hours, 2),
        "uncategorized_hours": round(uncat_hours, 2),
        "categories": breakdown,
    }


@router.get("/compliance-matrix")
async def get_compliance_matrix(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Training compliance matrix: for each active member, shows status
    of each active training requirement (completed, expired, in_progress, not_started).
    Uses requirement-type-aware matching (hours, courses, certifications, etc.)
    with frequency-based date windows.
    """
    org_id = current_user.organization_id

    # Every current member. An exempt member is graded and listed with the
    # standing "exempt" (owner decision 2026-12-15), so their figures are there
    # the day the exemption ends; the screen counts them in nothing.
    # positions is eager-loaded because _find_matching_profile reads it for
    # every member below, and it is a lazy relationship: touching it unloaded
    # on an AsyncSession raises MissingGreenlet. Only the *caller* arrives with
    # positions warmed by the auth dependency, so relying on that would fail on
    # the second member of any org that uses compliance profiles.
    members_result = await db.execute(
        select(User)
        .options(selectinload(User.positions))
        .where(
            User.organization_id == org_id,
            User.status.in_(ACTIVE_ACCOUNT_STATUSES),
            User.deleted_at.is_(None),
        )
        .order_by(User.last_name, User.first_name)
    )
    members = members_result.scalars().all()

    # Get active requirements only
    reqs_result = await db.execute(
        select(TrainingRequirement)
        .where(
            TrainingRequirement.organization_id == org_id,
            TrainingRequirement.active.is_(True),
        )
        .order_by(TrainingRequirement.name)
    )
    requirements = reqs_result.scalars().all()

    if not requirements:
        return {
            "members": [],
            "requirements": [],
            "generated_at": datetime.now(timezone.utc).isoformat(),
        }

    today = await resolve_org_today(db, org_id)

    # One config load for the whole matrix. get_org_include_current_month()
    # would issue this same query — with the same selectinload of profiles —
    # so calling both cost every configured org a duplicate config+profile
    # round trip on each visit.
    grading = await load_compliance_grading(db, str(org_id))

    viewer_is_chief = holds_chief_position(current_user)

    # The shared batch grader, so the matrix, the compliance exports, the
    # forecast and the member notices cannot read a member differently
    # (CLAUDE.md pitfall 29). It loads only the records the grader can read
    # for these requirements (TR4-2), and keeps the members' order.
    graded = await grade_members(
        db,
        str(org_id),
        members,
        requirements,
        today,
        grading,
        waivers_by_user=await fetch_org_waivers(db, str(org_id)),
        held_sessions=await load_held_sessions(db, str(org_id), requirements),
    )

    matrix = []
    # The evaluation cut-off can differ per requirement (each may override
    # include_current_month), so report the earliest one reached: that is the
    # date through which *every* cell in the matrix is settled.
    as_of: str | None = None

    for compliance in graded:
        member = compliance.member
        req_statuses = []
        # A compliance profile narrows which requirements grade this member and
        # can override the thresholds; requirements that do not apply are
        # absent from the evaluations. The same resolution feeds the dashboard
        # percentage and the "Department Compliance" card this screen links
        # from.
        for req, ev in compliance.evaluations:
            if ev.as_of and (as_of is None or ev.as_of < as_of):
                as_of = ev.as_of

            req_statuses.append(
                RequirementStatusItem(
                    requirement_id=req.id,
                    requirement_name=req.name,
                    status=ev.status,
                    completion_date=ev.completion_date,
                    expiry_date=ev.expiry_date,
                    progress_current=ev.progress_current,
                    progress_required=ev.progress_required,
                    progress_unit=ev.progress_unit,
                    base_required=ev.base_required,
                    waived_months=ev.waived_months,
                    leave_months=ev.leave_months,
                    waiver_months=ev.waiver_months,
                    window_start=ev.window_start,
                    window_end=ev.window_end,
                    as_of=ev.as_of,
                    catch_up_deadline=ev.catch_up_deadline,
                    overridden=ev.overridden,
                    excused=ev.excused,
                    monthly_average=ev.monthly_average,
                    monthly_needed=ev.monthly_needed,
                )
            )

        # Denominator is the member's *applicable* requirements, not every
        # active requirement in the org. A cell in its catch-up period is shown
        # but counts neither way. The standing and percentage are the grader's.
        completed_count, applicable_total = tally_standing(
            item.status for item in req_statuses
        )
        standing, pct = compliance.standing, compliance.pct
        if member.compliance_exempt:
            standing = STANDING_EXEMPT
        member_name = (
            f"{member.last_name}, {member.first_name}"
            if member.last_name
            else member.first_name or member.username
        )
        matrix.append(
            MemberComplianceRow(
                user_id=member.id,
                member_name=member_name,
                requirements=req_statuses,
                completion_pct=pct,
                membership_type=member.membership_type,
                member_class=effective_member_class(
                    member.member_class, member.membership_type
                ),
                requirements_met=completed_count,
                requirements_total=applicable_total,
                standing=standing,
            )
        )

    seat_labels = await credited_seat_labels(db, org_id, requirements)
    return {
        "members": [m.model_dump() for m in matrix],
        "requirements": [
            MatrixRequirementItem(
                id=r.id,
                name=r.name,
                requirement_type=_enum_value(r.requirement_type),
                frequency=_enum_value(r.frequency),
                target=_requirement_target(r),
                target_unit=_requirement_target_unit(r),
                credited_seat_label=seat_labels.get(str(r.id)),
                can_override=viewer_is_chief and accepts_override(r),
            ).model_dump()
            for r in requirements
        ],
        "as_of": as_of or today.isoformat(),
        "threshold_type": grading.threshold_type,
        "generated_at": datetime.now(timezone.utc).isoformat(),
    }


# ============================================
# Member Period Status (month-at-a-glance roster)
# ============================================


class MemberPeriodStatusRow(BaseModel):
    user_id: str
    member_name: str
    # Activity within the selected [start_date, end_date] window
    trainings_completed: int
    hours_completed: float
    last_activity: str | None = None  # ISO date of latest completion in window
    # Current overall compliance standing (not period-scoped)
    # "green" | "yellow" | "red" | "exempt" | "not_applicable"
    compliance_status: str
    requirements_met: int
    requirements_total: int


@router.get("/records/member-status")
async def get_member_period_status(
    start_date: date = Query(..., description="Period start (inclusive)"),
    end_date: date = Query(..., description="Period end (inclusive)"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """Month-at-a-glance roster: for every active member, their training
    *activity* inside the selected period (completions, hours, last activity)
    plus their current *compliance standing*. Lets a training officer see how
    everyone is doing over a chosen window in one view.
    """
    if end_date < start_date:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="end_date must be on or after start_date",
        )

    org_id = current_user.organization_id

    members_result = await db.execute(
        select(User)
        .options(selectinload(User.positions))
        .where(
            User.organization_id == org_id,
            User.status.in_(ACTIVE_ACCOUNT_STATUSES),
            User.deleted_at.is_(None),
        )
        .order_by(User.last_name, User.first_name)
    )
    members = members_result.scalars().all()

    reqs_result = await db.execute(
        select(TrainingRequirement).where(
            TrainingRequirement.organization_id == org_id,
            TrainingRequirement.active.is_(True),
        )
    )
    requirements = reqs_result.scalars().all()

    if not members:
        return {
            "start_date": start_date.isoformat(),
            "end_date": end_date.isoformat(),
            "members": [],
            "generated_at": datetime.now(timezone.utc).isoformat(),
        }

    today = await resolve_org_today(db, org_id)
    # One config load for the whole roster: which requirements grade each
    # member, the thresholds and the current-month cut-off, as the matrix
    # resolves them (owner decision 2026-11-20, CLAUDE.md pitfall 29).
    # get_org_include_current_month() would repeat the same query.
    grading = await load_compliance_grading(db, str(org_id))
    org_include_current = grading.include_current_month

    # The records the standing grades from, plus the selected period's
    # completions the activity columns count — not every record on file.
    records_by_user: dict = {}
    for r in await load_graded_records(
        db,
        str(org_id),
        [m.id for m in members],
        requirements,
        today,
        org_include_current,
        also=(
            and_(
                TrainingRecord.status == TrainingStatus.COMPLETED,
                TrainingRecord.completion_date.between(start_date, end_date),
            ),
        ),
    ):
        records_by_user.setdefault(r.user_id, []).append(r)
    shifts_by_user = await load_credited_shift_dates(
        db,
        str(org_id),
        [m.id for m in members],
        requirements,
        today,
        org_include_current,
    )
    evaluations_by_user = await load_evaluation_credits(
        db,
        str(org_id),
        [m.id for m in members],
        requirements,
        today,
        org_include_current,
    )
    held_sessions = await load_held_sessions(db, str(org_id), requirements)
    knowledge_attempts_by_user = await load_knowledge_test_attempts(
        db, str(org_id), [m.id for m in members], requirements
    )

    waivers_by_user = await fetch_org_waivers(db, str(org_id))

    rows: list[MemberPeriodStatusRow] = []
    for member in members:
        member_records = records_by_user.get(member.id, [])
        member_waivers = waivers_by_user.get(str(member.id), [])
        member_name = (
            f"{member.last_name}, {member.first_name}"
            if member.last_name
            else member.first_name or member.username
        )

        # ---- Activity within the selected window ----
        in_window = [
            r
            for r in member_records
            if r.status == TrainingStatus.COMPLETED
            and r.completion_date
            and start_date <= r.completion_date <= end_date
        ]
        hours = sum(r.hours_completed or 0 for r in in_window)
        last_dates = [r.completion_date for r in in_window if r.completion_date]
        last_activity = max(last_dates).isoformat() if last_dates else None

        # ---- Current compliance standing ----

        # The member's profile narrows the set and may override the
        # thresholds; applicability by type, rank and join date follows.
        member_grading = grading.for_member(member, list(requirements))
        join_date = member_join_date(member)
        met, total = tally_standing(
            _evaluate_member_requirement(
                req,
                member_records,
                today,
                waivers=member_waivers,
                org_include_current_month=org_include_current,
                count_excluded_month=grading.count_excluded_month,
                join_date=join_date,
                shift_dates=shifts_by_user.get(str(member.id), []),
                held_sessions=held_sessions,
                evaluation_credits=evaluations_by_user.get(str(member.id), {}),
                knowledge_test_attempts=knowledge_attempts_by_user.get(
                    str(member.id), {}
                ),
            )[0]
            for req in member_grading.requirements
        )
        standing, _ = grading.classify(member_grading, met, total)
        # An exempt member is graded like anyone else, so the figures are there
        # the day the exemption ends, and labelled Exempt in place of a colour
        # (owner decision 2026-12-15).
        status_color = (
            "exempt"
            if getattr(member, "compliance_exempt", False)
            else _STANDING_COLOR[standing]
        )

        rows.append(
            MemberPeriodStatusRow(
                user_id=member.id,
                member_name=member_name,
                trainings_completed=len(in_window),
                hours_completed=round(hours, 2),
                last_activity=last_activity,
                compliance_status=status_color,
                requirements_met=met,
                requirements_total=total,
            )
        )

    return {
        "start_date": start_date.isoformat(),
        "end_date": end_date.isoformat(),
        "members": [r.model_dump() for r in rows],
        "generated_at": datetime.now(timezone.utc).isoformat(),
    }


# ============================================
# Expiring Certifications
# ============================================


@router.get("/expiring-certifications")
async def get_expiring_certifications_detailed(
    days: int = Query(90, ge=1, le=365, description="Number of days to look ahead"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Returns training records with certifications expiring within the specified window.
    Used by Training Coordinators and Driver Trainers to proactively manage renewals.
    """
    org_id = current_user.organization_id
    today = await resolve_org_today(db, org_id)
    cutoff_date = today + timedelta(days=days)

    # Also include already-expired certifications so the tab shows them, but
    # only a card no renewal has replaced, held by a member still on the
    # roster: otherwise a renewed card reads "Expired" for good.
    result = await db.execute(
        select(TrainingRecord)
        .where(
            TrainingRecord.organization_id == org_id,
            TrainingRecord.status == TrainingStatus.COMPLETED,
            TrainingRecord.expiration_date.isnot(None),
            TrainingRecord.expiration_date <= cutoff_date,
            not_renewed(),
            held_by_current_member(org_id),
        )
        .order_by(TrainingRecord.expiration_date.asc())
    )
    records = result.scalars().all()

    # Enrich with member names. user_ids come from records already filtered
    # to this org above, so a foreign id shouldn't reach here today -- but
    # scope the lookup anyway, matching every other enrichment query in this
    # module, so it stays true if that upstream guarantee ever changes.
    user_ids = list({r.user_id for r in records})
    users_map: dict = {}
    if user_ids:
        users_result = await db.execute(
            select(User).where(User.id.in_(user_ids), User.organization_id == org_id)
        )
        users_map = {u.id: u for u in users_result.scalars().all()}

    # Return flat array matching frontend ExpiringCertification interface
    return [
        {
            "user_id": r.user_id,
            "member_name": (
                f"{users_map[r.user_id].last_name}, {users_map[r.user_id].first_name}"
                if r.user_id in users_map and users_map[r.user_id].last_name
                else (
                    users_map[r.user_id].username
                    if r.user_id in users_map
                    else "Unknown"
                )
            ),
            "requirement_id": r.course_id or r.id,
            "requirement_name": r.course_name or "Certification",
            "expiry_date": r.expiration_date.isoformat() if r.expiration_date else None,
            "days_until_expiry": (
                (r.expiration_date - today).days if r.expiration_date else 0
            ),
            "status": (
                "expired"
                if r.expiration_date and r.expiration_date < today
                else (
                    "expiring_soon"
                    if r.expiration_date and r.expiration_date <= cutoff_date
                    else "current"
                )
            ),
        }
        for r in records
    ]


VALID_TRAINING_TYPES = {t.value for t in TrainingType}
VALID_STATUSES = {"scheduled", "in_progress", "completed", "cancelled", "failed"}


def _read_upload_row(
    row: dict[str, str], col_map: dict[str, str], org_users: dict[str, User]
) -> dict[str, Any]:
    """One uploaded row as record values, or ``ValueError`` saying what is wrong.

    A value that is present but unreadable refuses the row. Dropping it, or
    reading an unknown status as completed, would record something the file
    does not say.
    """

    def cell(name: str) -> str:
        return (row.get(col_map.get(name.lower(), ""), "") or "").strip()

    def needed(name: str) -> str:
        value = cell(name)
        if not value:
            raise ValueError(f"Missing {name}")
        return value

    def day(name: str, text: str) -> date:
        try:
            return date.fromisoformat(text)
        except ValueError:
            raise ValueError(f"Invalid {name} format: '{text[:40]}'. Use YYYY-MM-DD")

    def one_of(name: str, value: str, allowed: set[str]) -> str:
        if value.lower() not in allowed:
            raise ValueError(
                list_within_detail_limit(
                    f"Invalid {name}: '{value[:40]}'. Must be one of: ",
                    sorted(allowed),
                )
            )
        return value.lower()

    email = needed("memberEmail").lower()
    user = org_users.get(email)
    if not user:
        raise ValueError(f"No member found with email: {email[:255]}")
    course_name = needed("courseName")
    training_type = one_of("trainingType", needed("trainingType"), VALID_TRAINING_TYPES)
    completion_date = day("completionDate", needed("completionDate"))
    hours_completed = read_hours(needed("hoursCompleted"))

    score = None
    if score_text := cell("score"):
        try:
            score = float(score_text)
        except ValueError:
            score = math.nan
        if not 0 <= score <= FLOAT32_MAX:
            raise ValueError(
                f"Invalid score: '{score_text[:40]}'. Must be a non-negative number"
            )
    expiration = cell("expirationDate")
    credit = cell("creditHours")
    values = {
        "user_id": str(user.id),
        "course_name": course_name,
        "course_code": cell("courseCode") or None,
        "training_type": training_type,
        "completion_date": completion_date,
        "expiration_date": day("expirationDate", expiration) if expiration else None,
        "hours_completed": hours_completed,
        "credit_hours": read_hours(credit) if credit else None,
        "certification_number": cell("certificationNumber") or None,
        "issuing_agency": cell("issuingAgency") or None,
        "status": one_of("status", cell("status") or "completed", VALID_STATUSES),
        "score": score,
        "instructor": cell("instructor") or None,
        "location": cell("location") or None,
        "notes": cell("notes") or None,
    }
    too_long = too_long_errors(values)
    if too_long:
        raise ValueError(too_long[0])
    return values


@router.post("/records/import-csv")
async def import_training_csv(
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Import historical training records from a CSV file.

    The CSV must include headers. Required columns: memberEmail, courseName,
    trainingType, completionDate, hoursCompleted. Users are matched by email
    within the current organisation. A row with a value that cannot be read is
    listed under ``errors``, and one already recorded, or on file with
    different hours, under ``notices``; neither is saved.

    **Requires permission: training.manage**
    """
    if not file.filename or not file.filename.lower().endswith(".csv"):
        raise HTTPException(status_code=400, detail="File must be a .csv")

    try:
        content = await read_upload_limited(file, MAX_TRAINING_CSV_BYTES)
        # Parsed in memory and never stored, but a file entering the
        # platform all the same: scanned before it is read.
        await reject_if_malicious(
            db,
            content,
            upload_kind="training_record_import",
            detected_mime=None,
            user=current_user,
        )
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail="CSV file exceeds the 10MB limit.",
        )
    try:
        text = content.decode("utf-8-sig")  # handle BOM from Excel
    except UnicodeDecodeError:
        text = content.decode("latin-1")

    fieldnames, csv_rows = _read_csv_rows(text)
    if not fieldnames:
        raise HTTPException(
            status_code=400, detail="CSV file is empty or has no headers"
        )

    lower_fields = [f.strip().lower() for f in fieldnames]
    required = {
        "memberemail",
        "coursename",
        "trainingtype",
        "completiondate",
        "hourscompleted",
    }
    missing = required - set(lower_fields)
    if missing:
        raise HTTPException(
            status_code=400,
            detail=f"Missing required columns: {', '.join(sorted(missing))}",
        )

    col_map = {f.strip().lower(): f for f in fieldnames}

    # Pre-load all org users keyed by lowercase email for fast lookup
    result = await db.execute(
        select(User)
        .where(User.organization_id == current_user.organization_id)
        .where(User.deleted_at.is_(None))
    )
    org_users = {u.email.lower(): u for u in result.scalars().all() if u.email}

    failures: list[dict[str, Any]] = []
    notices: list[dict[str, Any]] = []
    imported_records: list[TrainingRecord] = []
    readable: list[tuple[int, dict[str, Any]]] = []

    for row_num, row in enumerate(csv_rows, start=2):  # row 1 is header
        try:
            values = _read_upload_row(row, col_map, org_users)
        except ValueError as unreadable:
            failures.append({"row": row_num, "error": str(unreadable)})
            continue
        if values["user_id"] == str(current_user.id):
            failures.append({"row": row_num, "error": OWN_TRAINING_RECORD_ERROR})
            continue
        readable.append((row_num, values))

    # A file uploaded twice, or a row repeated in it, records nothing twice:
    # the same rule the import wizard follows (owner decision 2026-12-15).
    repeat_check = await RepeatCheck.load(
        db,
        str(current_user.organization_id),
        ((r["user_id"], r["completion_date"]) for _number, r in readable),
    )
    if readable:
        await lock_organization_scope(
            db, str(current_user.organization_id), SIGNUP_MATCHING
        )
    for row_num, values in readable:
        seen = (
            row_num,
            values["user_id"],
            values["completion_date"],
            None,
            values["course_name"],
            values["hours_completed"],
        )
        failed = values["status"] == TrainingStatus.FAILED.value
        duplicate_reason, review_reason = repeat_check.check(*seen, failed=failed)
        if duplicate_reason is not None or review_reason is not None:
            notices.append(
                {
                    "row": row_num,
                    "notice": duplicate_reason or f"Needs review. {review_reason}",
                }
            )
            continue
        try:
            # A savepoint per row, so one the database refuses does not take
            # the rest of the file with it.
            async with db.begin_nested():
                record = TrainingRecord(
                    organization_id=current_user.organization_id,
                    created_by=current_user.id,
                    **values,
                )
                db.add(record)
        except Exception as e:
            failures.append({"row": row_num, "error": safe_error_detail(e)})
            continue
        imported_records.append(record)
        repeat_check.add(*seen, failed=failed)

    if imported_records:
        await ledger_csv_imports(
            db, str(current_user.organization_id), imported_records
        )
        await _answer_imported_signups(db, current_user, imported_records)
        await db.commit()
        await _sync_qualifications(db, imported_records)

    await log_audit_event(
        db=db,
        event_type="training_records_imported",
        event_category="training",
        severity="info",
        event_data={
            "imported": len(imported_records),
            "skipped": len(notices),
            "failed": len(failures),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    failures.sort(key=lambda failure: failure["row"])
    return {
        "success": len(imported_records),
        "skipped": len(notices),
        "failed": len(failures),
        "errors": failures,
        "notices": notices,
    }
