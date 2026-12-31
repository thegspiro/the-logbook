"""
Skills Testing API Endpoints

Endpoints for managing skill templates and skill test sessions.
Supports creating reusable evaluation templates, running test sessions,
and tracking pass/fail results for fire department skills assessments.
"""

import html
from datetime import date, datetime, timedelta, timezone
from typing import Any, SupportsFloat, TypedDict
from uuid import UUID
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import load_only

from app.api.dependencies import (
    AtStation,
    get_current_user,
    require_permission,
    user_has_permission,
)
from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.utils import safe_error_detail
from app.data.skill_sheet_library import (
    SKILL_SHEETS,
    build_template_payload,
    iter_criteria,
    sheet_by_slug,
    slug_for,
)
from app.models.skills_testing import (
    ResultDisclosure,
    SkillTemplate,
    SkillTemplateStatus,
    SkillTemplateVisibility,
    SkillTest,
    SkillTestResult,
    SkillTestStatus,
    SkillTestViewer,
)
from app.models.user import ACTIVE_ACCOUNT_STATUSES, User
from app.schemas.skills_testing import (
    SkillSheetLibraryItem,
    SkillTemplateCreate,
    SkillTemplateListResponse,
    SkillTemplateResponse,
    SkillTemplateUpdate,
    SkillTestBulkValidateRequest,
    SkillTestBulkValidateResponse,
    SkillTestCancelRequest,
    SkillTestCandidateResponse,
    SkillTestCreate,
    SkillTestingSummaryResponse,
    SkillTestListPage,
    SkillTestListResponse,
    SkillTestResponse,
    SkillTestReturnRequest,
    SkillTestUpdate,
    SkillTestViewerCreate,
    SkillTestViewerResponse,
    SkillTestVoidRequest,
)
from app.services.program_milestones import process_user as process_milestones_for_user
from app.services.separation_of_duties import (
    SeparationOfDutiesError,
    assert_different_person,
)
from app.services.skills_testing_service import (
    PASS_MARK_WITHOUT_POINTS,
    RESULT_VIEW_PENDING,
    AttemptLimitReached,
    _find_criterion_result,
    _find_section_result,
    apply_test_pass_to_pipeline,
    assert_attempts_remaining,
    build_score_breakdown,
    build_template_snapshot,
    calculate_test_result,
    candidate_result_view,
    format_score_percent,
    is_pending_validation,
    lock_attempt_capacity,
    notify_candidate_result_available,
    notify_candidate_result_voided,
    pass_mark_has_no_points,
    pending_validation_criteria,
    redact_test_for_view,
    resolve_disclosure_policy,
    resolve_elapsed_seconds,
    resolve_result_view,
    resolve_test_template,
    revert_test_pass_from_pipeline,
    unresolved_criteria,
    viewer_positions_for,
    waived_critical_criteria,
)
from app.services.suspension_policy import is_suspended
from app.services.training_module_config_service import get_practical_skills_method
from app.utils.csv_export import for_excel
from app.utils.held_positions import position_ids_held_by
from app.utils.model_updates import apply_updates
from app.utils.org_timezone import (
    local_day_start_utc,
    local_range_utc,
    resolve_scheduling_timezone,
    today_in,
)
from app.utils.sql_search import LIKE_ESCAPE_CHAR, like_pattern

router = APIRouter()

# Candidate lookup is a search, never a listing — see search_candidates. The
# floor stops a one-character fragment from matching most of the roster; the cap
# bounds what any single search can return.
CANDIDATE_SEARCH_MIN_CHARS = 2
CANDIDATE_SEARCH_MAX_RESULTS = 15

# SKT3-2: every list here used to return the organization's whole history.
# GET /tests pages like the other limit/offset lists in the API (50 by default,
# 200 at most). GET /templates keeps its bare-list shape — every screen that
# reads it searches the full library client-side, and a department's sheet
# library is tens of rows, not thousands — so its cap is a backstop rather than
# a page size, and is set where no real library reaches it.
TEST_LIST_DEFAULT_LIMIT = 50
TEST_LIST_MAX_LIMIT = 200
TEMPLATE_LIST_MAX_LIMIT = 500

# The CSV export is built in memory, so it must be asked for a bounded window.
# A year matches the finance export's synchronous ceiling and covers an annual
# audit packet; a longer review is a few exports rather than one unbounded one.
EXPORT_MAX_SPAN_DAYS = 366

# Statuses whose scorecard is final, and so has a score breakdown to explain.
# A voided test keeps its arithmetic: the record survives the withdrawal, and a
# reader asking why it was voided still needs to see what it said.
_SCORED_TEST_STATUSES = ("completed", "voided")

# These values determine what an official result credits and who may see it.
# They are deliberately still part of the request schemas because officers use
# the same create/update endpoints to make per-test exceptions.
_OFFICER_CONTROLLED_TEST_FIELDS = {
    "requirement_id",
    "result_disclosure",
    "result_release",
    "result_viewer_positions",
}


def _format_points(value: float) -> str:
    """Point totals without float noise: 12.0 -> "12", 12.5 -> "12.5"."""
    return str(int(value)) if float(value).is_integer() else f"{value:.1f}"


def _email_result_text(result: str | None) -> str:
    """Return result text safe for interpolation into an HTML email."""
    return html.escape((result or "incomplete").upper())


def _ensure_test_results_emailable(test: SkillTest) -> None:
    """Reject attempts to email a scorecard before its result is final."""
    if test.status != SkillTestStatus.COMPLETED.value:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Only completed test results can be emailed",
        )


def _ensure_disclosure_allows_email(candidate_view: str) -> None:
    """Reject emailing a result the candidate's own read path would withhold.

    SKT4-4: "completed" (``_ensure_test_results_emailable`` above) is not the
    same as "decided" — an unvalidated official result reads as
    ``RESULT_VIEW_PENDING`` to its own candidate, the same withholding
    ``GET /tests`` and ``GET /tests/{id}`` already apply. Emailing must refuse
    that view too, not just ``none``, or an officer can hand the candidate a
    scorecard the read endpoints are still withholding pending validation.
    """
    if candidate_view in (ResultDisclosure.NONE.value, RESULT_VIEW_PENDING):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                "This test's results are not disclosed to the candidate, or have "
                "not been released yet, so they cannot be emailed."
            ),
        )


# ============================================
# Skill Templates
# ============================================


def _user_has_officer_role(user: User) -> bool:
    """Check if the user has a role typically associated with officers/admins.

    Governs *read* visibility: an officer sees every test in the organization,
    everyone else sees only the ones they are party to or have been granted.

    The real permission is checked first, and that is not a refinement — it is
    the case that matters. The name and attribute checks below only recognise a
    legacy ``user.role`` string or a literal ``user.permissions`` list, and a
    department's training officer normally holds ``training.manage`` through a
    *position* instead, which neither of those sees. Such an officer therefore
    read as a non-officer here while ``_can_manage_tests`` (same authority, real
    resolver) read as one — so the validation queue was permanently empty for
    them: ``GET /summary`` counted the pending results, and the list endpoint
    that is supposed to show them filtered every one away as somebody else's
    test. The two checks have to agree on who an officer is.
    """
    if user_has_permission(user, "training.manage"):
        return True
    if hasattr(user, "role") and user.role in (
        "admin",
        "owner",
        "officer",
        "training_officer",
    ):
        return True
    if hasattr(user, "permissions") and user.permissions:
        perms = user.permissions if isinstance(user.permissions, list) else []
        if any(p in perms for p in ("training.manage", "admin.*", "*")):
            return True
    return False


def _assigned_template_ids(user: User):
    """Templates on which some skill test names *user* as the candidate.

    This is what ``assigned_only`` visibility means (owner decision,
    2026-12-12): the member being tested on a sheet may read it, nobody else
    below officer may. Any test counts, whatever its status, since a member
    who was tested on the sheet is the one who needs to see what they were
    marked against.
    """
    return select(SkillTest.template_id).where(
        SkillTest.organization_id == user.organization_id,
        SkillTest.candidate_id == str(user.id),
    )


async def _member_may_see_template(
    db: AsyncSession, template: SkillTemplate, user: User
) -> bool:
    """The by-id form of the list route's visibility rule, for a non-officer.

    A blank visibility predates the column and reads as ``all_members``.
    """
    visibility = template.visibility or SkillTemplateVisibility.ALL_MEMBERS.value
    if visibility == SkillTemplateVisibility.ALL_MEMBERS.value:
        return True
    if visibility != SkillTemplateVisibility.ASSIGNED_ONLY.value:
        return False
    found = await db.execute(
        _assigned_template_ids(user)
        .where(SkillTest.template_id == str(template.id))
        .limit(1)
    )
    return found.scalar_one_or_none() is not None


def _can_manage_tests(user: User) -> bool:
    """Whether the user may administer official tests.

    The write-side counterpart to :func:`_user_has_officer_role` (which governs
    read visibility). This checks the real granted permission rather than role
    names, because it stands in for the ``require_permission("training.manage")``
    dependency on routes that now admit practice examiners too.
    """
    return user_has_permission(user, "training.manage")


def _guard_official_test_policy_fields(
    fields: set[str], *, is_practice: bool, user: User
) -> None:
    """Keep ordinary examiners from choosing official credit/access policy."""
    restricted = fields & _OFFICER_CONTROLLED_TEST_FIELDS
    if restricted and not is_practice and not _can_manage_tests(user):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=(
                "Only a training officer can set official test fields: "
                f"{', '.join(sorted(restricted))}"
            ),
        )


def _authorize_test_write(test: SkillTest, user: User) -> None:
    """Guard a mutation on ``test``.

    Officers may work any test. Everyone else may drive a test they are running
    as examiner — practice or official — because departments routinely have a
    senior member hold the clipboard. What a member cannot do is decide the
    result stands: an official test they run stays unvalidated until an officer
    signs it off, and once it is signed off this closes to them, so a member
    cannot reopen and rewrite a record an officer has accepted.

    A candidate gets no write access even to their own practice attempt: they
    are being evaluated in it, so letting them edit criteria would make the
    record self-scored.
    """
    # SoD: the candidate must never score or complete their OWN official test —
    # even an officer who holds training.manage. create_test already blocks
    # examiner==candidate; this closes the same self-credit hole on the scoring
    # path (update_test / complete_test are the only callers of this guard).
    # Practice attempts are exempt: they are uncredited and self-drilling is the
    # point, so this check must run before the officer short-circuit below.
    if not test.is_practice and test.candidate_id == str(user.id):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You cannot score or complete your own evaluation",
        )
    if _can_manage_tests(user):
        return
    if test.examiner_id == str(user.id) and not getattr(test, "validated_at", None):
        return
    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail="Only a training officer can modify this test",
    )


# The practical-skills method under which this module records nothing new.
_SKILLS_TESTING_OFF_METHOD = "shift_signoffs"


async def _assert_skills_testing_offered(db: AsyncSession, organization_id) -> None:
    """Refuse to open a new skills test for a department that records skills
    on shift reports instead.

    Only *opening* a test is refused. A test already under way when the
    department switched may still be scored and completed, so nobody is left
    holding a half-scored evaluation, and validating, releasing, voiding and
    every read keep working: switching deletes nothing, and the results on
    file stay the department's to manage. An unrecognised or unset method
    reads as Skills Testing, as everywhere else.
    """
    if await get_practical_skills_method(db, organization_id) == (
        _SKILLS_TESTING_OFF_METHOD
    ):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "Your department records practical skills as sign-offs on shift "
                "reports, so skills tests are not taken. A training officer can "
                "change this under Training Administration > Settings & Data > "
                "Practical Skills."
            ),
        )


async def _org_training_config(db: AsyncSession, organization_id) -> object | None:
    """The organization's training config, or None when it has never been saved."""
    from app.models.training import TrainingModuleConfig

    config: TrainingModuleConfig | None = (
        await db.execute(
            select(TrainingModuleConfig).where(
                TrainingModuleConfig.organization_id == str(organization_id)
            )
        )
    ).scalar_one_or_none()
    return config


async def _named_viewer_ids(db: AsyncSession, test_id: str) -> set[str]:
    """Users individually granted sight of this test's result."""
    rows = await db.execute(
        select(SkillTestViewer.user_id).where(SkillTestViewer.test_id == str(test_id))
    )
    return {str(r) for r in rows.scalars().all()}


async def _user_position_slugs(db: AsyncSession, user: User) -> set[str]:
    """Corporate position slugs the user holds.

    Queried rather than read off ``user.positions``: the relationship is lazily
    loaded, and touching it inside an async request raises rather than emitting
    the implicit IO. Empty while suspended: a position grants nothing then.
    """
    from app.models.user import Position

    if is_suspended(user):
        return set()

    rows = await db.execute(
        select(Position.slug).where(Position.id.in_(position_ids_held_by(user.id)))
    )
    return {str(s) for s in rows.scalars().all() if s}


async def _result_view_for(
    db: AsyncSession,
    test: SkillTest,
    template: SkillTemplate | None,
    user: User,
) -> str:
    """Resolve how much of ``test`` this user may see: none / scores / full.

    Officers short-circuit before any of the lookups below — the common path
    should not pay for three queries to be told what it already knows.
    """
    if _user_has_officer_role(user):
        return ResultDisclosure.FULL.value

    uid = str(user.id)
    if is_suspended(user):
        # Only their own result: examining a test or being named on one
        # lapses with the suspension.
        return resolve_result_view(
            test,
            template,
            await _org_training_config(db, user.organization_id),
            is_officer=False,
            user_id=uid,
            subject_only=True,
        )
    if str(test.examiner_id) == uid:
        return ResultDisclosure.FULL.value

    org_config = await _org_training_config(db, user.organization_id)
    named = await _named_viewer_ids(db, test.id)
    # Only worth the query when some position actually carries a grant.
    positions = (
        await _user_position_slugs(db, user)
        if viewer_positions_for(test, template)
        else set()
    )

    return resolve_result_view(
        test,
        template,
        org_config,
        is_officer=False,
        user_id=uid,
        named_viewer_ids=named,
        user_position_slugs=positions,
    )


_CRITERION_MARK_FIELDS = (
    "passed",
    "score",
    "waived",
    "checklist_completed",
    "time_seconds",
)
_SECTION_MARK_FIELDS = ("section_score", "section_passed")


def _recorded_marks(section_results: Any) -> dict[tuple[Any, Any], tuple[Any, ...]]:
    """Every mark in a set of section results, keyed by section and step.

    Notes are left out, and so is an entry that carries no mark at all (the
    review-notes rows added after completion), so two result sets compare equal
    exactly when they score the same.
    """
    marks: dict[tuple[Any, Any], tuple[Any, ...]] = {}
    for sr in section_results or []:
        if not isinstance(sr, dict):
            continue
        section_key = sr.get("section_id") or sr.get("section_name")
        section_marks = tuple(sr.get(field) for field in _SECTION_MARK_FIELDS)
        if any(value is not None for value in section_marks):
            marks[(section_key, None)] = section_marks
        for cr in sr.get("criteria_results") or []:
            if not isinstance(cr, dict):
                continue
            criterion_marks = tuple(cr.get(field) for field in _CRITERION_MARK_FIELDS)
            if any(value is not None for value in criterion_marks):
                key = (section_key, cr.get("criterion_id") or cr.get("criterion_label"))
                marks[key] = criterion_marks
    return marks


@router.get("/templates", response_model=list[SkillTemplateListResponse])
async def list_templates(
    status_filter: str | None = Query(
        None, alias="status", description="Filter by status (draft/published/archived)"
    ),
    category: str | None = Query(None, description="Filter by category"),
    visibility: str | None = Query(
        None,
        description="Filter by visibility (all_members/officers_only/assigned_only)",
    ),
    limit: int = Query(TEMPLATE_LIST_MAX_LIMIT, ge=1, le=TEMPLATE_LIST_MAX_LIMIT),
    offset: int = Query(0, ge=0),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    List all skill templates for the organization.

    Supports filtering by status, category, and visibility. Returns summary
    items with section and criteria counts. Visibility filtering is applied
    based on the user's role: officers see all templates, regular members
    see templates with visibility='all_members' and the 'assigned_only' ones
    a skill test names them as the candidate on.

    ``limit``/``offset`` bound the response; the default is the cap, so a
    caller that sends neither still gets the whole library of any real
    department.

    **Authentication required**
    """
    query = select(SkillTemplate).where(
        SkillTemplate.organization_id == current_user.organization_id
    )

    # In SQL rather than after the fetch, so limit/offset count only templates
    # the reader may see. A blank visibility predates the column and has always
    # read as all_members.
    if not _user_has_officer_role(current_user):
        query = query.where(
            or_(
                SkillTemplate.visibility == "all_members",
                SkillTemplate.visibility.is_(None),
                SkillTemplate.visibility == "",
                (SkillTemplate.visibility == "assigned_only")
                & SkillTemplate.id.in_(_assigned_template_ids(current_user)),
            )
        )

    if status_filter:
        query = query.where(SkillTemplate.status == status_filter)

    if category:
        query = query.where(SkillTemplate.category == category)

    if visibility:
        query = query.where(SkillTemplate.visibility == visibility)

    # id breaks ties between same-named templates so a page boundary is stable.
    query = query.order_by(SkillTemplate.name, SkillTemplate.id)
    query = query.limit(limit).offset(offset)

    result = await db.execute(query)
    templates = result.scalars().all()

    # Build list responses with computed counts
    items = []
    for t in templates:
        sections = t.sections or []
        section_count = len(sections)
        criteria_count = sum(
            len(s.get("criteria", [])) for s in sections if isinstance(s, dict)
        )

        items.append(
            SkillTemplateListResponse(
                id=t.id,
                name=t.name,
                description=t.description,
                category=t.category,
                status=t.status,
                visibility=t.visibility or "all_members",
                version=t.version,
                section_count=section_count,
                criteria_count=criteria_count,
                requirement_id=t.requirement_id,
                tags=t.tags,
                created_at=t.created_at,
                updated_at=t.updated_at,
            )
        )

    return items


def _refuse_pass_mark_without_points(
    sections: Any, passing_percentage: float | None, score_pass_fail: Any
) -> None:
    if pass_mark_has_no_points(sections, passing_percentage, bool(score_pass_fail)):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=PASS_MARK_WITHOUT_POINTS
        )


@router.post(
    "/templates",
    response_model=SkillTemplateResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_template(
    template_data: SkillTemplateCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Create a new skill template.

    Templates define the structure for skills evaluations including sections,
    criteria, scoring rules, and time limits.

    **Authentication required**
    **Requires permission: training.manage**
    """
    # Convert sections to JSON-serializable dicts
    sections_json = [s.model_dump() for s in template_data.sections]
    _refuse_pass_mark_without_points(
        sections_json,
        template_data.passing_percentage,
        template_data.score_pass_fail_criteria,
    )

    requirement_id = await _validate_requirement_link(
        db, template_data.requirement_id, current_user.organization_id
    )

    new_template = SkillTemplate(
        organization_id=current_user.organization_id,
        created_by=current_user.id,
        name=template_data.name,
        description=template_data.description,
        category=template_data.category,
        sections=sections_json,
        time_limit_seconds=template_data.time_limit_seconds,
        passing_percentage=template_data.passing_percentage,
        require_all_critical=template_data.require_all_critical,
        score_pass_fail_criteria=template_data.score_pass_fail_criteria,
        requirement_id=requirement_id,
        valid_for_months=template_data.valid_for_months,
        tags=template_data.tags,
        visibility=template_data.visibility,
        result_disclosure=template_data.result_disclosure,
        result_release=template_data.result_release,
        result_viewer_positions=template_data.result_viewer_positions,
    )

    db.add(new_template)
    await db.commit()
    await db.refresh(new_template)

    await log_audit_event(
        db=db,
        event_type="skill_template_created",
        event_category="training",
        severity="info",
        event_data={
            "template_id": str(new_template.id),
            "template_name": new_template.name,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return new_template


@router.get("/library", response_model=list[SkillSheetLibraryItem])
async def list_library_sheets(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    The starter sheets a department can copy into its own library.

    Skills Testing otherwise opens on an empty table and a New Template button,
    and building an NREMT-style sheet from scratch is twenty minutes of typing
    before the first candidate can be tested.

    These are read from a static definition rather than seeded as system-level
    rows: ``skill_templates.organization_id`` is NOT NULL, and making a tenancy
    column nullable to hold shared records is a bigger change than the feature
    needs. Copying on demand also gets the ownership right — an imported sheet
    is the department's, editable and publishable like any other, not a shared
    row that shifts under them when the application updates.

    **Authentication required**
    **Requires permission: training.manage**
    """
    existing = (
        (
            await db.execute(
                select(SkillTemplate.name).where(
                    SkillTemplate.organization_id == current_user.organization_id
                )
            )
        )
        .scalars()
        .all()
    )
    held = {name for name in existing if name}

    items: list[SkillSheetLibraryItem] = []
    for sheet in SKILL_SHEETS:
        criteria = [c for *_, c in iter_criteria(sheet)]
        items.append(
            SkillSheetLibraryItem(
                slug=slug_for(sheet),
                name=sheet["name"],
                description=sheet.get("description"),
                category=sheet.get("category"),
                tags=sheet.get("tags") or [],
                section_count=len(sheet["sections"]),
                criteria_count=len(criteria),
                critical_count=sum(
                    1
                    for c in criteria
                    if c.get("required") and c.get("type") != "statement"
                ),
                passing_percentage=sheet.get("passing_percentage"),
                time_limit_seconds=sheet.get("time_limit_seconds"),
                already_imported=sheet["name"] in held,
            )
        )
    return items


@router.post(
    "/library/{slug}/import",
    response_model=SkillTemplateResponse,
    status_code=status.HTTP_201_CREATED,
)
async def import_library_sheet(
    slug: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Copy a starter sheet into the department's own library.

    Lands as a **draft**, deliberately. A published template can be selected for
    a live evaluation, and a sheet nobody in the department has read yet should
    not be. The officer reviews it — the printed blank sheet is the easiest way
    — adjusts anything their SOPs word differently, and publishes it themselves.

    Goes through ``SkillTemplateCreate`` rather than straight into the model, so
    the criterion-type whitelist and every other schema rule apply to imported
    content exactly as they do to hand-authored content. An import path that
    bypassed that validation is how unscorable templates got into a database
    once already.

    **Authentication required**
    **Requires permission: training.manage**
    """
    sheet = sheet_by_slug(slug)
    if sheet is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No starter sheet with that id",
        )

    # Validated, not trusted. Same gate as an authored template.
    payload = SkillTemplateCreate(**build_template_payload(sheet))

    new_template = SkillTemplate(
        organization_id=current_user.organization_id,
        created_by=current_user.id,
        name=payload.name,
        description=payload.description,
        category=payload.category,
        sections=[s.model_dump() for s in payload.sections],
        time_limit_seconds=payload.time_limit_seconds,
        passing_percentage=payload.passing_percentage,
        require_all_critical=payload.require_all_critical,
        score_pass_fail_criteria=payload.score_pass_fail_criteria,
        tags=payload.tags,
        visibility=payload.visibility,
        status=SkillTemplateStatus.DRAFT.value,
    )

    db.add(new_template)
    await db.commit()
    await db.refresh(new_template)

    await log_audit_event(
        db=db,
        event_type="skill_template_imported",
        event_category="training",
        severity="info",
        event_data={
            "template_id": str(new_template.id),
            "template_name": new_template.name,
            "library_slug": slug,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return new_template


@router.get("/templates/{template_id}", response_model=SkillTemplateResponse)
async def get_template(
    template_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Get a specific skill template by ID.

    **Authentication required**
    """
    result = await db.execute(
        select(SkillTemplate)
        .where(SkillTemplate.id == str(template_id))
        .where(SkillTemplate.organization_id == current_user.organization_id)
    )
    template = result.scalar_one_or_none()

    if not template:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Skill template not found"
        )

    # Mirror the list route's visibility model: a non-officer may fetch a
    # template visible to all members, or an assigned_only one they have been
    # tested on. 404 so restricted templates aren't confirmed to exist.
    if not _user_has_officer_role(current_user) and not await _member_may_see_template(
        db, template, current_user
    ):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Skill template not found",
        )

    return template


@router.put("/templates/{template_id}", response_model=SkillTemplateResponse)
async def update_template(
    template_id: UUID,
    template_update: SkillTemplateUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Update a skill template.

    Only draft templates can be freely edited. Published templates will
    have their version incremented on update.

    **Authentication required**
    **Requires permission: training.manage**
    """
    result = await db.execute(
        select(SkillTemplate)
        .where(SkillTemplate.id == str(template_id))
        .where(SkillTemplate.organization_id == current_user.organization_id)
    )
    template = result.scalar_one_or_none()

    if not template:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Skill template not found"
        )

    if template.status == "archived":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot update an archived template",
        )

    update_data = template_update.model_dump(exclude_unset=True)

    # Convert sections to JSON-serializable dicts if provided
    if "sections" in update_data and template_update.sections is not None:
        update_data["sections"] = [s.model_dump() for s in template_update.sections]

    # A published sheet is in use, so it keeps to what publishing required.
    if template.status == "published" and "sections" in update_data:
        if not any(
            section.get("criteria") for section in update_data["sections"] or []
        ):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="A published template must keep at least one criterion",
            )

    # Validate/normalize the requirement link (UUID -> str for the FK column)
    if "requirement_id" in update_data:
        update_data["requirement_id"] = await _validate_requirement_link(
            db, update_data["requirement_id"], current_user.organization_id
        )

    # Increment version if template is published and structural fields change
    structural_fields = {
        "sections",
        "passing_percentage",
        "require_all_critical",
        "score_pass_fail_criteria",
        "time_limit_seconds",
    }
    if structural_fields & set(update_data):
        # Judged on what the sheet will be, stored values included.
        _refuse_pass_mark_without_points(
            update_data.get("sections", template.sections),
            update_data.get("passing_percentage", template.passing_percentage),
            update_data.get(
                "score_pass_fail_criteria", template.score_pass_fail_criteria
            ),
        )
    if template.status == "published" and structural_fields & set(update_data.keys()):
        template.version = (template.version or 1) + 1

    try:
        apply_updates(template, update_data)
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )

    await db.commit()
    await db.refresh(template)

    await log_audit_event(
        db=db,
        event_type="skill_template_updated",
        event_category="training",
        severity="info",
        event_data={
            "template_id": str(template_id),
            "fields_updated": list(update_data.keys()),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return template


@router.delete("/templates/{template_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_template(
    template_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Soft-delete (archive) a skill template.

    Templates are not physically deleted; they are set to "archived" status
    so that existing test records that reference them remain valid.

    **Authentication required**
    **Requires permission: training.manage**
    """
    result = await db.execute(
        select(SkillTemplate)
        .where(SkillTemplate.id == str(template_id))
        .where(SkillTemplate.organization_id == current_user.organization_id)
    )
    template = result.scalar_one_or_none()

    if not template:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Skill template not found"
        )

    template.status = "archived"
    await db.commit()

    await log_audit_event(
        db=db,
        event_type="skill_template_archived",
        event_category="training",
        severity="info",
        event_data={
            "template_id": str(template_id),
            "template_name": template.name,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )


@router.post("/templates/{template_id}/publish", response_model=SkillTemplateResponse)
async def publish_template(
    template_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Publish a skill template, making it available for use in test sessions.

    Only draft templates can be published. The template must have at least
    one section with at least one criterion.

    **Authentication required**
    **Requires permission: training.manage**
    """
    result = await db.execute(
        select(SkillTemplate)
        .where(SkillTemplate.id == str(template_id))
        .where(SkillTemplate.organization_id == current_user.organization_id)
    )
    template = result.scalar_one_or_none()

    if not template:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Skill template not found"
        )

    if template.status == "published":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Template is already published",
        )

    if template.status == "archived":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot publish an archived template",
        )

    # Validate template has sections with criteria
    sections = template.sections or []
    if not sections:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Template must have at least one section before publishing",
        )

    has_criteria = any(
        len(s.get("criteria", [])) > 0 for s in sections if isinstance(s, dict)
    )
    if not has_criteria:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Template must have at least one criterion before publishing",
        )
    _refuse_pass_mark_without_points(
        sections, template.passing_percentage, template.score_pass_fail_criteria
    )

    template.status = "published"
    await db.commit()
    await db.refresh(template)

    await log_audit_event(
        db=db,
        event_type="skill_template_published",
        event_category="training",
        severity="info",
        event_data={
            "template_id": str(template_id),
            "template_name": template.name,
            "version": template.version,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return template


_COPY_SUFFIX = " (Copy)"
# SkillTemplate.name is String(255).
_TEMPLATE_NAME_MAX = 255


def _copy_name(name: str) -> str:
    """The duplicate's name, trimmed so the suffix still fits the column.

    A source named at the limit otherwise fails the insert with a 500.
    """
    base = (name or "")[: _TEMPLATE_NAME_MAX - len(_COPY_SUFFIX)]
    return f"{base}{_COPY_SUFFIX}"


@router.post(
    "/templates/{template_id}/duplicate",
    response_model=SkillTemplateResponse,
    status_code=status.HTTP_201_CREATED,
)
async def duplicate_template(
    template_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Duplicate an existing skill template.

    Creates a new draft template with the same sections, criteria, and
    configuration as the source template. The name is suffixed with " (Copy)".

    **Authentication required**
    **Requires permission: training.manage**
    """
    result = await db.execute(
        select(SkillTemplate)
        .where(SkillTemplate.id == str(template_id))
        .where(SkillTemplate.organization_id == current_user.organization_id)
    )
    source = result.scalar_one_or_none()

    if not source:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Skill template not found"
        )

    new_template = SkillTemplate(
        organization_id=current_user.organization_id,
        created_by=current_user.id,
        name=_copy_name(source.name),
        description=source.description,
        category=source.category,
        version=1,
        status="draft",
        sections=source.sections,
        time_limit_seconds=source.time_limit_seconds,
        passing_percentage=source.passing_percentage,
        require_all_critical=source.require_all_critical,
        requirement_id=source.requirement_id,
        valid_for_months=source.valid_for_months,
        score_pass_fail_criteria=source.score_pass_fail_criteria,
        tags=source.tags,
        visibility=source.visibility,
        result_disclosure=source.result_disclosure,
        result_release=source.result_release,
        result_viewer_positions=source.result_viewer_positions,
    )

    db.add(new_template)
    await db.commit()
    await db.refresh(new_template)

    await log_audit_event(
        db=db,
        event_type="skill_template_duplicated",
        event_category="training",
        severity="info",
        event_data={
            "source_template_id": str(template_id),
            "new_template_id": str(new_template.id),
            "new_template_name": new_template.name,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return new_template


# ============================================
# Skill Tests
# ============================================


@router.get(
    "/candidates",
    response_model=list[SkillTestCandidateResponse],
    response_model_exclude_none=True,
)
async def search_candidates(
    q: str = Query(
        ...,
        min_length=CANDIDATE_SEARCH_MIN_CHARS,
        max_length=100,
        description="Name fragment to match; required",
    ),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("training.view", "training.manage")
    ),
):
    """
    Look up a member by name to test them.

    Examining is open to every member, so every member needs to name the person
    they are testing — and ``GET /users`` requires ``users.view``, which the
    baseline member position does not carry. Widening that permission was the
    wrong trade: it opens the full member admin payload, contact details
    included.

    Deliberately a *lookup*, not a listing. ``q`` is required, so there is no
    request that returns the roster: a caller can confirm a name they already
    know, which is what the picker needs, but cannot enumerate the department.
    The result cap holds even for a broad fragment, so a caller cannot widen a
    match into a bulk export by searching for a single common letter — and
    because the cap truncates silently, a short fragment is a worse way to
    harvest names than it looks.

    Matching is on the full display name rather than the two columns
    separately, so "john s" finds John Smith; a first-name-only or
    surname-only search still matches because the fragment can sit anywhere.

    **Authentication required**
    **Requires permission: training.view or training.manage**
    """
    fragment = q.strip()
    if len(fragment) < CANDIDATE_SEARCH_MIN_CHARS:
        # A query of only whitespace passes min_length but would match the whole
        # roster through the LIKE below.
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=(
                f"Search for at least {CANDIDATE_SEARCH_MIN_CHARS} characters "
                "of the member's name"
            ),
        )

    # Escape the LIKE wildcards a member could otherwise type: a bare "%" would
    # match every row, turning the search-only rule back into a full listing.
    pattern = like_pattern(fragment)

    full_name = func.concat(
        func.coalesce(User.first_name, ""), " ", func.coalesce(User.last_name, "")
    )
    # A member known as "Terry" is looked up as "Terry"; the legal name still
    # matches so an evaluator working from a roster finds them either way.
    preferred_full_name = func.concat(
        func.coalesce(User.preferred_name, ""), " ", func.coalesce(User.last_name, "")
    )

    rows = await db.execute(
        select(User)
        .where(
            User.organization_id == current_user.organization_id,
            User.status.in_(ACTIVE_ACCOUNT_STATUSES),
            User.deleted_at.is_(None),
            or_(
                full_name.like(pattern, escape=LIKE_ESCAPE_CHAR),
                preferred_full_name.like(pattern, escape=LIKE_ESCAPE_CHAR),
            ),
        )
        .order_by(User.last_name, User.first_name)
        .limit(CANDIDATE_SEARCH_MAX_RESULTS)
    )

    can_manage = user_has_permission(current_user, "training.manage")
    return [
        # A picker, not a record: the test itself is still filed under the
        # legal name by _format_user_name everywhere else in this module.
        SkillTestCandidateResponse(
            id=u.id,
            name=u.display_name or "Unknown",
            member_reference=(
                f"#{u.membership_number}"
                if can_manage and u.membership_number
                else None
            ),
        )
        for u in rows.scalars().all()
    ]


def _test_activity_date():
    """The date a test is filed under: its completion, or its opening if unfinished.

    One expression for the list and the export, so the window an officer picks
    on screen is the window the file covers. Completion rather than creation
    for a finished test — a draft opened in December for an evaluation run in
    January belongs in January's packet — and creation for one still open, or
    an in-progress evaluation would vanish from every dated view until it was
    finished. It is also the date the member-facing lists display.
    """
    return func.coalesce(SkillTest.completed_at, SkillTest.created_at)


def _apply_test_filters(
    query,
    *,
    organization_id: str,
    status_filter: str | None,
    candidate_id: UUID | None,
    template_id: UUID | None,
    include_practice: bool,
    pending_validation: bool,
    search: str | None,
    date_from: date | None,
    date_to: date | None,
    tz: ZoneInfo | None,
):
    """The filters ``GET /tests`` and its CSV export share.

    Shared rather than repeated because the export's contract is "the rows the
    records tab is showing": when the two drifted, the Export button under
    "Needs Validation" quietly widened to every official test on file, which is
    the one place a wrong export is least likely to be noticed and most likely
    to be handed to somebody.
    """
    if not include_practice:
        query = query.where(SkillTest.is_practice.is_(False))

    # The review queue is not expressible as a status — it is a status *and*
    # the absence of a validation.
    if pending_validation:
        query = query.where(*pending_validation_criteria(organization_id))

    if status_filter:
        query = query.where(SkillTest.status == status_filter)

    if candidate_id:
        query = query.where(SkillTest.candidate_id == str(candidate_id))

    if template_id:
        query = query.where(SkillTest.template_id == str(template_id))

    fragment = (search or "").strip()
    if fragment:
        # Server-side now that the list is paged: a filter applied in the
        # browser would only ever search the page on screen.
        pattern = like_pattern(fragment)
        full_name = func.concat(
            func.coalesce(User.first_name, ""),
            " ",
            func.coalesce(User.last_name, ""),
        )
        preferred_full_name = func.concat(
            func.coalesce(User.preferred_name, ""),
            " ",
            func.coalesce(User.last_name, ""),
        )
        matching_users = select(User.id).where(
            User.organization_id == organization_id,
            or_(
                full_name.ilike(pattern, escape=LIKE_ESCAPE_CHAR),
                preferred_full_name.ilike(pattern, escape=LIKE_ESCAPE_CHAR),
                User.username.ilike(pattern, escape=LIKE_ESCAPE_CHAR),
            ),
        )
        matching_templates = select(SkillTemplate.id).where(
            SkillTemplate.organization_id == organization_id,
            SkillTemplate.name.ilike(pattern, escape=LIKE_ESCAPE_CHAR),
        )
        query = query.where(
            or_(
                SkillTest.template_id.in_(matching_templates),
                SkillTest.candidate_id.in_(matching_users),
                SkillTest.examiner_id.in_(matching_users),
            )
        )

    if date_from and date_to and date_from > date_to:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="date_from must be on or before date_to",
        )
    # The department's days, not UTC's: a test finished at 20:00 in New York
    # on the 30th is stored on the 1st, and a month's filter or export left
    # it out while the list itself showed it on the 30th (app-review CS6-5).
    if date_from or date_to:
        start, end = local_range_utc(date_from, date_to, tz or ZoneInfo("UTC"))
        if start is not None:
            query = query.where(_test_activity_date() >= start)
        if end is not None:
            query = query.where(_test_activity_date() < end)

    return query


# What a list row and its disclosure check read — and nothing else. A full row
# carries the template snapshot and every section result as JSON, none of which
# a list item shows; for a non-officer every candidate row is fetched to run the
# disclosure pass, so the difference is paid per row of their history.
_TEST_LIST_COLUMNS = (
    SkillTest.id,
    SkillTest.organization_id,
    SkillTest.template_id,
    SkillTest.candidate_id,
    SkillTest.examiner_id,
    SkillTest.status,
    SkillTest.result,
    SkillTest.is_practice,
    SkillTest.overall_score,
    SkillTest.started_at,
    SkillTest.completed_at,
    SkillTest.created_at,
    SkillTest.voided_at,
    SkillTest.validated_at,
    SkillTest.released_at,
    SkillTest.returned_at,
    SkillTest.result_disclosure,
    SkillTest.result_release,
    SkillTest.result_viewer_positions,
)


@router.get("/tests", response_model=SkillTestListPage)
async def list_tests(
    status_filter: str | None = Query(
        None, alias="status", description="Filter by status"
    ),
    candidate_id: UUID | None = Query(None, description="Filter by candidate"),
    template_id: UUID | None = Query(None, description="Filter by template"),
    include_practice: bool = Query(
        False, description="Include practice attempts in results"
    ),
    pending_validation: bool = Query(
        False,
        description="Only official results still awaiting an officer's sign-off",
    ),
    search: str | None = Query(
        None,
        max_length=100,
        description="Match the template, candidate or examiner name",
    ),
    date_from: date | None = Query(
        None,
        description=(
            "Only tests completed (or, if unfinished, opened) on or after this "
            "date, in the department's timezone"
        ),
    ),
    date_to: date | None = Query(
        None,
        description=(
            "Only tests completed (or, if unfinished, opened) on or before this "
            "date, in the department's timezone"
        ),
    ),
    limit: int = Query(TEST_LIST_DEFAULT_LIMIT, ge=1, le=TEST_LIST_MAX_LIMIT),
    offset: int = Query(0, ge=0),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    List skill tests for the organization, one page at a time.

    Supports filtering by status, candidate, template, a name search and a date
    window. Practice tests are excluded by default; pass include_practice=true
    to see them. Pass pending_validation=true for the officer review queue —
    member-run official results nobody has signed off yet.

    Returns ``{items, total}``: newest first, ``limit`` rows (default 50, at
    most 200) from ``offset``, and the count of every row the reader may see
    under these filters.

    **Authentication required**
    """
    org_id = current_user.organization_id
    query = select(SkillTest).where(SkillTest.organization_id == org_id)

    # Skills-test rows carry PHI-adjacent data (pass/fail, scores, examiner
    # notes). A non-officer sees only tests they are party to or have been
    # granted. Officers (training.manage / officer role) keep the full org view.
    #
    # Two passes: this narrows the query to rows the reader could plausibly see,
    # then the loop below drops any the disclosure policy withholds. The split
    # exists because "withheld" depends on template and organization settings
    # that are not join-able portably — position grants live in a JSON column,
    # and JSON_OVERLAPS is MySQL-only while MariaDB is a supported target.
    is_officer = _user_has_officer_role(current_user)
    suspended = is_suspended(current_user)
    if not is_officer:
        uid = str(current_user.id)
        # A suspended reader lists only the tests they took: examining one or
        # being named on one lapses with the suspension.
        grant_clauses = (
            [SkillTest.candidate_id == uid]
            if suspended
            else [
                SkillTest.candidate_id == uid,
                SkillTest.examiner_id == uid,
                SkillTest.id.in_(
                    select(SkillTestViewer.test_id).where(
                        SkillTestViewer.user_id == uid
                    )
                ),
            ]
        )

        position_slugs = await _user_position_slugs(db, current_user)
        if position_slugs:
            granting_templates = (
                await db.execute(
                    select(
                        SkillTemplate.id, SkillTemplate.result_viewer_positions
                    ).where(
                        SkillTemplate.organization_id == org_id,
                        SkillTemplate.result_viewer_positions.isnot(None),
                    )
                )
            ).all()
            template_ids = [
                tid
                for tid, slugs in granting_templates
                if isinstance(slugs, list) and position_slugs & {str(s) for s in slugs}
            ]
            if template_ids:
                grant_clauses.append(SkillTest.template_id.in_(template_ids))

            # Per-test grants, which the template scan above cannot see.
            granting_tests = (
                await db.execute(
                    select(SkillTest.id, SkillTest.result_viewer_positions).where(
                        SkillTest.organization_id == org_id,
                        SkillTest.result_viewer_positions.isnot(None),
                    )
                )
            ).all()
            test_ids = [
                tid
                for tid, slugs in granting_tests
                if isinstance(slugs, list) and position_slugs & {str(s) for s in slugs}
            ]
            if test_ids:
                grant_clauses.append(SkillTest.id.in_(test_ids))

        query = query.where(or_(*grant_clauses))

    query = _apply_test_filters(
        query,
        tz=(
            await resolve_scheduling_timezone(db, org_id)
            if date_from or date_to
            else None
        ),
        organization_id=org_id,
        status_filter=status_filter,
        candidate_id=candidate_id,
        template_id=template_id,
        include_practice=include_practice,
        pending_validation=pending_validation,
        search=search,
        date_from=date_from,
        date_to=date_to,
    )

    # id breaks ties between tests opened in the same second, so a row cannot
    # appear on two pages or on neither.
    ordered = query.options(load_only(*_TEST_LIST_COLUMNS)).order_by(
        SkillTest.created_at.desc(), SkillTest.id.desc()
    )

    async def _templates_for(ids: set[str]) -> dict[str, SkillTemplate]:
        if not ids:
            return {}
        rows = await db.execute(
            select(SkillTemplate)
            .options(
                load_only(
                    SkillTemplate.id,
                    SkillTemplate.name,
                    SkillTemplate.result_disclosure,
                    SkillTemplate.result_release,
                    SkillTemplate.result_viewer_positions,
                )
            )
            .where(
                SkillTemplate.organization_id == org_id,
                SkillTemplate.id.in_(list(ids)),
            )
        )
        return {tmpl.id: tmpl for tmpl in rows.scalars().all()}

    # (test, view) for each row on the requested page.
    page: list[tuple[SkillTest, str]]
    if is_officer:
        # An officer sees every row the filters match, so SQL can page and
        # count directly.
        total = (
            await db.execute(select(func.count()).select_from(query.subquery()))
        ).scalar_one()
        tests = (await db.execute(ordered.limit(limit).offset(offset))).scalars().all()
        templates_map = await _templates_for({t.template_id for t in tests})
        page = [(t, ResultDisclosure.FULL.value) for t in tests]
    else:
        # The disclosure pass cannot run in SQL (see above), so a SQL LIMIT
        # would page over rows the reader may not see: short pages, and a total
        # that counts withheld results. Instead the narrowed rows — only the
        # reader's own tests and the ones granted to them, in list columns
        # only — are resolved here, then counted and sliced.
        candidates = (await db.execute(ordered)).scalars().all()
        templates_map = await _templates_for({t.template_id for t in candidates})
        uid = str(current_user.id)
        org_config = await _org_training_config(db, org_id)
        positions = await _user_position_slugs(db, current_user)
        named = {
            str(tid)
            for tid in (
                await db.execute(
                    select(SkillTestViewer.test_id).where(
                        SkillTestViewer.user_id == uid
                    )
                )
            )
            .scalars()
            .all()
        }
        visible: list[tuple[SkillTest, str]] = []
        for t in candidates:
            # resolve_result_view asks "is this reader named on this test", so
            # pass their own id only when the grant covers this row.
            view = resolve_result_view(
                t,
                templates_map.get(t.template_id),
                org_config,
                is_officer=False,
                user_id=uid,
                named_viewer_ids={uid} if str(t.id) in named else set(),
                user_position_slugs=positions,
                subject_only=suspended,
            )
            if view != ResultDisclosure.NONE.value:
                visible.append((t, view))
        total = len(visible)
        page = visible[offset : offset + limit]

    # Names for this page only.
    user_ids = {i for t, _ in page for i in (t.candidate_id, t.examiner_id) if i}
    users_map = {}
    if user_ids:
        users_result = await db.execute(
            select(User).where(
                User.organization_id == org_id, User.id.in_(list(user_ids))
            )
        )
        users_map = {u.id: u for u in users_result.scalars().all()}

    items = []
    for t, view in page:
        candidate = users_map.get(t.candidate_id)
        examiner = users_map.get(t.examiner_id) if t.examiner_id else None
        tmpl = templates_map.get(t.template_id)

        candidate_name = _format_user_name(candidate) if candidate else None
        examiner_name = _format_user_name(examiner) if examiner else None
        template_name = tmpl.name if tmpl else None

        # A reader awaiting someone else's sign-off is told the test is under
        # review, not how it went — the same withholding the detail endpoint
        # applies, repeated here because a list row carries the score too.
        awaiting_review = view == RESULT_VIEW_PENDING

        items.append(
            SkillTestListResponse(
                id=t.id,
                template_id=t.template_id,
                template_name=template_name,
                candidate_id=t.candidate_id,
                candidate_name=candidate_name,
                examiner_id=t.examiner_id,
                examiner_name=examiner_name,
                status=t.status,
                result=(
                    SkillTestResult.INCOMPLETE.value if awaiting_review else t.result
                ),
                is_practice=t.is_practice or False,
                overall_score=None if awaiting_review else t.overall_score,
                started_at=t.started_at,
                completed_at=t.completed_at,
                created_at=t.created_at,
                voided_at=t.voided_at,
                validated_at=t.validated_at,
                pending_validation=is_pending_validation(t),
            )
        )

    return SkillTestListPage(items=items, total=total)


async def _replay_offline_create(
    db: AsyncSession,
    existing: SkillTest,
    test_data: SkillTestCreate,
    template: SkillTemplate,
    current_user: User,
) -> SkillTestResponse:
    """Answer a replayed offline create with the test it already made.

    Anything else holding that id is refused with one message whoever owns it,
    so the answer says nothing about another department's tests.
    """
    if not (
        existing.organization_id == current_user.organization_id
        and str(existing.examiner_id) == str(current_user.id)
        and str(existing.template_id) == str(test_data.template_id)
        and str(existing.candidate_id) == str(test_data.candidate_id)
        and bool(existing.is_practice) == bool(test_data.is_practice)
    ):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="That test id is already in use",
        )
    replay_candidate = (
        await db.execute(
            select(User)
            .where(User.id == existing.candidate_id)
            .where(User.organization_id == current_user.organization_id)
        )
    ).scalar_one_or_none()
    return _build_test_response(
        existing,
        template,
        replay_candidate,
        current_user,
        org_config=await _org_training_config(db, current_user.organization_id),
    )


@router.post(
    "/tests",
    response_model=SkillTestResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_test(
    test_data: SkillTestCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Create a new skill test session.

    The current user becomes the examiner. The template must be published
    and the candidate must exist in the same organization.

    Any member may examine, official or practice — departments routinely use
    senior members as evaluators. The officer's authority sits at validation
    instead: an official test run by a member is submitted for review and
    credits nothing until an officer signs it off. Practice attempts are never
    recorded, credited, or counted at all.

    **Authentication required**
    """
    is_officer = _can_manage_tests(current_user)

    # A member may record the scorecard, but only an officer may choose what an
    # official result credits or override its disclosure policy.  Otherwise a
    # member-supplied value would become authoritative when an officer validates
    # the result. Null values are harmless because they retain template policy.
    supplied_policy_fields = {
        field
        for field in _OFFICER_CONTROLLED_TEST_FIELDS
        if getattr(test_data, field) is not None
    }
    _guard_official_test_policy_fields(
        supplied_policy_fields,
        is_practice=test_data.is_practice,
        user=current_user,
    )

    # Verify template exists, is published, and belongs to org
    template_result = await db.execute(
        select(SkillTemplate)
        .where(SkillTemplate.id == str(test_data.template_id))
        .where(SkillTemplate.organization_id == current_user.organization_id)
    )
    template = template_result.scalar_one_or_none()

    if not template:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Skill template not found"
        )

    # A client-minted id (offline cold start). A replay of a create that
    # already landed — the response was lost, or the queue retried — returns
    # the test it made instead of a second one. Anything else holding that id
    # is refused with one message whoever owns it, so the answer says nothing
    # about another department's tests.
    if test_data.id is not None:
        existing = (
            await db.execute(select(SkillTest).where(SkillTest.id == str(test_data.id)))
        ).scalar_one_or_none()
        if existing is not None:
            return await _replay_offline_create(
                db, existing, test_data, template, current_user
            )

    # After the replay check, not before it: a queued create that already
    # landed before the department switched returns its test rather than an
    # error, while a genuinely new one is refused.
    await _assert_skills_testing_offered(db, current_user.organization_id)

    # Mirror get_template's visibility rule. The test response carries the full
    # template body (template_sections), so without this a member could practice
    # against a template hidden from them and read the very content
    # that route hides from them. 404 to match, so restricted templates aren't
    # confirmed to exist.
    if not is_officer and not await _member_may_see_template(
        db, template, current_user
    ):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Skill template not found"
        )

    # A test naming a member as candidate is what grants them an assigned_only
    # sheet (_assigned_template_ids). A member who could start one for someone
    # else would pass the sheet on to whoever they chose, and so could that
    # member, so below officer the only test allowed on it is on themselves.
    if (
        not is_officer
        and template.visibility == SkillTemplateVisibility.ASSIGNED_ONLY.value
        and str(test_data.candidate_id) != str(current_user.id)
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only an officer can assign this skill sheet to another member",
        )

    if template.status != "published":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Template must be published before it can be used for testing",
        )

    # Scored on a device against a cached copy of the sheet: the snapshot
    # frozen below must be the sheet that was scored, or the scorecard's
    # criterion ids may not line up with it.
    if (
        test_data.expected_template_version is not None
        and (template.version or 1) != test_data.expected_template_version
    ):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "This skill sheet was changed after the evaluation was started "
                "offline, so it cannot be filed against the new version. The "
                "scoring is still on the examiner's device."
            ),
        )

    # Verify candidate exists in org
    candidate_result = await db.execute(
        select(User)
        .where(User.id == str(test_data.candidate_id))
        .where(User.organization_id == current_user.organization_id)
    )
    candidate = candidate_result.scalar_one_or_none()

    if not candidate:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Candidate not found"
        )
    # Practice included: the picker offers current members only, and a member
    # who has left has no use for either (owner decision CS7-11, no override).
    if (
        candidate.status not in ACTIVE_ACCOUNT_STATUSES
        or candidate.deleted_at is not None
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                "This member is not a current member, so a skills test cannot be "
                "opened for them"
            ),
        )

    # SEC (CS-8): the examiner is always the caller and the candidate comes
    # from the request body, so without this anyone could examine themselves
    # and record a pass — which then satisfies the linked program requirement
    # and counts toward certification. Still enforced now that members may
    # examine: opening the examiner seat widens who may evaluate someone else,
    # not whether anyone may evaluate themselves. Practice attempts are exempt —
    # they are not logged, not credited, and self-drilling is the point of them.
    if not test_data.is_practice:
        try:
            assert_different_person(
                current_user.id,
                str(test_data.candidate_id),
                action="examine",
                record="skills test",
            )
        except SeparationOfDutiesError as e:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))

    # Hybrid link: an explicit per-test requirement overrides the template's
    # default; otherwise the test inherits the template's requirement.
    if test_data.requirement_id is not None:
        requirement_id = await _validate_requirement_link(
            db, test_data.requirement_id, current_user.organization_id
        )
    else:
        requirement_id = template.requirement_id

    # Refuse before the evaluation starts rather than after it is scored. An
    # examiner who runs a full skills test only to be told at submission that
    # it cannot count has wasted the candidate's attempt slot and their own
    # time. Practice attempts are exempt — they are never credited, so they
    # never consume one.
    if not test_data.is_practice:
        try:
            await assert_attempts_remaining(
                db=db,
                candidate_id=str(test_data.candidate_id),
                requirement_id=requirement_id,
                organization_id=current_user.organization_id,
            )
        except AttemptLimitReached as e:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))

    new_test = SkillTest(
        # A client-minted id when one was sent; otherwise the column default.
        **({"id": str(test_data.id)} if test_data.id is not None else {}),
        organization_id=current_user.organization_id,
        template_id=str(test_data.template_id),
        candidate_id=str(test_data.candidate_id),
        examiner_id=current_user.id,
        requirement_id=requirement_id,
        status="draft",
        result="incomplete",
        notes=test_data.notes,
        is_practice=test_data.is_practice,
        result_disclosure=test_data.result_disclosure,
        result_release=test_data.result_release,
        result_viewer_positions=test_data.result_viewer_positions,
        # Freeze the structure and scoring rules now. A later edit to this
        # published template must not re-label or re-score this test.
        template_snapshot=build_template_snapshot(template),
    )

    # Two deliveries of the same offline create can both miss the replay
    # lookup above; the loser's insert then hits the primary key. Inside a
    # savepoint, so the collision unwinds only this insert, and the loser
    # answers as a replay with the test the winner made instead of a 500.
    try:
        async with db.begin_nested():
            db.add(new_test)
            await db.flush()
    except IntegrityError:
        if test_data.id is None:
            raise
        # A locking read: under REPEATABLE READ a plain SELECT answers from
        # this transaction's snapshot, taken by the lookup above, before the
        # winner committed.
        winner = (
            await db.execute(
                select(SkillTest)
                .where(SkillTest.id == str(test_data.id))
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalar_one_or_none()
        if winner is None:
            raise
        return await _replay_offline_create(
            db, winner, test_data, template, current_user
        )
    await db.commit()
    await db.refresh(new_test)

    # Practice attempts are not logged
    if not test_data.is_practice:
        await log_audit_event(
            db=db,
            event_type="skill_test_created",
            event_category="training",
            severity="info",
            event_data={
                "test_id": str(new_test.id),
                "template_id": str(test_data.template_id),
                "template_name": template.name,
                "candidate_id": str(test_data.candidate_id),
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )

    return _build_test_response(
        new_test,
        template,
        candidate,
        current_user,
        org_config=await _org_training_config(db, current_user.organization_id),
    )


@router.get("/tests/{test_id}", response_model=SkillTestResponse)
async def get_test(
    test_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Get a specific skill test by ID.

    Returns the full test detail including section results and
    denormalized participant names.

    **Authentication required**
    """
    result = await db.execute(
        select(SkillTest)
        .where(SkillTest.id == str(test_id))
        .where(SkillTest.organization_id == current_user.organization_id)
    )
    test = result.scalar_one_or_none()

    if not test:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Skill test not found"
        )

    # Fetch related entities for display names
    template = None
    template_result = await db.execute(
        select(SkillTemplate).where(SkillTemplate.id == test.template_id)
    )
    template = template_result.scalar_one_or_none()

    # What this reader may see, under the department's disclosure policy. The
    # full detail exposes examiner notes and per-criterion scores, so this is
    # PHI-adjacent. 404 rather than 403 throughout, so neither an unrelated
    # member nor a candidate whose results are withheld learns the record
    # exists — a 403 on a withheld result announces "you were evaluated and are
    # not allowed to know how it went."
    result_view = await _result_view_for(db, test, template, current_user)
    if result_view == ResultDisclosure.NONE.value:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Skill test not found"
        )

    candidate = None
    candidate_result = await db.execute(
        select(User).where(User.id == test.candidate_id)
    )
    candidate = candidate_result.scalar_one_or_none()

    examiner = None
    examiner_result = await db.execute(select(User).where(User.id == test.examiner_id))
    examiner = examiner_result.scalar_one_or_none()

    return _build_test_response(
        test,
        template,
        candidate,
        examiner,
        view=result_view,
        **await _test_officers(db, test),
        org_config=await _org_training_config(db, current_user.organization_id),
    )


@router.put("/tests/{test_id}", response_model=SkillTestResponse)
async def update_test(
    test_id: UUID,
    test_update: SkillTestUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Update a skill test (save progress or results).

    Use this endpoint to save in-progress results as the examiner
    works through the evaluation. Only tests in draft or in_progress
    status can be updated.

    Officers may update any test; anyone else may update a test, practice or
    official, that they are running as examiner, until an officer validates it.

    **Authentication required**
    """
    # Locked: an unlocked read let a save pass its status and validation
    # guards while a concurrent complete, validate or void was committing, and
    # then write marks under the result that call had just filed. Only the row
    # is locked, never the attempt cap, so this cannot invert complete's order
    # (attempt cap, then row).
    test = await _lock_test_for_transition(db, test_id, current_user.organization_id)

    if not test:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Skill test not found"
        )

    _authorize_test_write(test, current_user)

    if test.status == "cancelled":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot update a cancelled test",
        )

    # A voided result is the frozen record of a withdrawn test. Reopening it for
    # edits would let the underlying scorecard drift away from what was voided.
    if test.status == SkillTestStatus.VOIDED.value:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot update a voided test",
        )

    update_data = test_update.model_dump(exclude_unset=True)

    # Unlike create, an explicit null on update is significant: it can erase an
    # officer's override and fall back to a broader template/org policy. Check
    # field presence before processing or writing any values.
    _guard_official_test_policy_fields(
        set(update_data), is_practice=bool(test.is_practice), user=current_user
    )

    # Optimistic concurrency. Refuse rather than silently overwrite when the
    # client's copy is stale — two examiners on one test, or an officer editing
    # the scorecard while a phone still holds unsaved criteria, previously lost
    # one side's work and returned success to the loser. Clients that send no
    # expected_version keep the old last-write-wins behavior.
    #
    # Popped before the completed-test field check below: this is the version the
    # client is writing against, not a column it is asking to change. Counting it
    # as one told every caller — the test screen sends it on every save — that it
    # "cannot update expected_version on a completed test", which named the wrong
    # problem entirely.
    expected_version = update_data.pop("expected_version", None)

    # Popped for the same reason as expected_version: it is a fact the client is
    # reporting, not a column it is asking to set. The count is incremented
    # here rather than assigned, so a client cannot inflate it — and a save that
    # merely repeats the flag cannot either, because the examiner screen sends
    # it once per pickup.
    #
    # Only the examiner's own pickup counts (owner decision CS6-F3): an officer
    # looking at a live test from Records does not touch its clock.
    resumed = update_data.pop("resumed", None) and str(test.examiner_id) == str(
        current_user.id
    )

    # A test's outcome is computed by completing it, never set by saving it
    # (owner decision SKT4-7). complete_test scores the section results and
    # refuses a scorecard with a blank or waived critical step; a bare PUT of
    # status="completed" with a hand-picked result would skip all of that,
    # and the officer validating it would credit a fabricated result. The one
    # status a save may still set is "in_progress", which the examiner screen
    # sends to start a draft.
    refused = sorted(
        {"result", "overall_score"} & set(update_data)
        | (
            {"status"}
            if "status" in update_data
            and update_data["status"] != SkillTestStatus.IN_PROGRESS.value
            else set()
        )
    )
    if refused:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                f"{', '.join(refused)} cannot be saved directly. Finish the test "
                "to record its outcome."
            ),
        )

    # Completed tests only allow notes updates (section_results for criterion notes, top-level notes)
    if test.status == "completed":
        allowed_fields = {"section_results", "notes"}
        disallowed = set(update_data.keys()) - allowed_fields
        if disallowed:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Cannot update {', '.join(sorted(disallowed))} on a completed test",
            )
        # Notes only, as the comment says: section_results also carries the
        # marks, and replacing them rewrote a validated pass's scorecard while
        # its stored result stood, with no audit entry (app-review CS6-2).
        if "section_results" in update_data and _recorded_marks(
            update_data["section_results"]
        ) != _recorded_marks(test.section_results):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    "A completed test's marks cannot be changed. Only notes can be "
                    "added; return the test to the examiner to re-score it."
                ),
            )

    if expected_version is not None and expected_version != test.version:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "This test was changed elsewhere since you opened it. "
                "Reload to see the current results before saving again."
            ),
        )

    # After the conflict check, so a refused write cannot bump the count.
    # Incremented rather than assigned, so a client cannot set it directly — and
    # a replayed save cannot inflate it either, because the examiner screen
    # sends the flag once per pickup.
    #
    # Only while scoring can actually run (draft/in_progress): a completed test
    # still accepts notes edits through this endpoint, and letting a stray flag
    # ride along on one would retroactively mark a validated record's timing
    # unverified — changing what a signed scorecard asserts.
    if resumed and test.status in (
        SkillTestStatus.DRAFT.value,
        SkillTestStatus.IN_PROGRESS.value,
    ):
        test.resume_count = (test.resume_count or 0) + 1

    # Convert section_results to JSON-serializable dicts if provided
    if "section_results" in update_data and test_update.section_results is not None:
        update_data["section_results"] = [
            sr.model_dump() for sr in test_update.section_results
        ]

    # Validate/normalize the requirement override (UUID -> str for the FK column)
    if "requirement_id" in update_data:
        update_data["requirement_id"] = await _validate_requirement_link(
            db, update_data["requirement_id"], current_user.organization_id
        )

    # Auto-set started_at when transitioning to in_progress
    if update_data.get("status") == "in_progress" and test.started_at is None:
        test.started_at = datetime.now(timezone.utc)

    for field, value in update_data.items():
        setattr(test, field, value)

    test.version = (test.version or 1) + 1

    await db.commit()
    await db.refresh(test)

    # Fetch related entities for response
    template_result = await db.execute(
        select(SkillTemplate).where(SkillTemplate.id == test.template_id)
    )
    template = template_result.scalar_one_or_none()

    candidate_result = await db.execute(
        select(User).where(User.id == test.candidate_id)
    )
    candidate = candidate_result.scalar_one_or_none()

    examiner_result = await db.execute(select(User).where(User.id == test.examiner_id))
    examiner = examiner_result.scalar_one_or_none()

    return _build_test_response(
        test,
        template,
        candidate,
        examiner,
        org_config=await _org_training_config(db, current_user.organization_id),
        **await _test_officers(db, test),
    )


def _ensure_utc(dt: datetime | None) -> datetime | None:
    """Ensure a datetime is timezone-aware (UTC).

    MySQL returns naive datetimes even for timezone-aware columns.
    This helper attaches UTC tzinfo so Pydantic serializes the offset
    and JavaScript can correctly convert to the user's local timezone.
    """
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt


async def _lock_test_for_transition(
    db: AsyncSession, test_id: UUID, organization_id: UUID | str
) -> SkillTest | None:
    """Fetch a test with its row locked for the rest of the transaction.

    The three exits from a submitted result — validate, return and void — each
    read the row, check its status and validation state, then write a *different*
    set of columns. An unlocked read lets two of them pass their guards against
    the same row and both commit: the second UPDATE touches columns the first
    never wrote, so nothing collides and nothing is rejected. What lands is a row
    claiming both transitions — ``validated_at`` set on an ``in_progress`` /
    ``incomplete`` test, its requirement already credited, and the examiner
    locked out of correcting it because writes reject a validated test.

    ``FOR UPDATE`` makes the second caller wait for the first to commit and then
    re-read, so its guard sees the transition that already happened and returns
    the ordinary 400 instead of compounding it. Two officers working the same
    review queue is the normal case, not a rare one — bulk validate makes a whole
    screenful of these calls at once.
    """
    result = await db.execute(
        select(SkillTest)
        .where(SkillTest.id == str(test_id))
        .where(SkillTest.organization_id == organization_id)
        .with_for_update()
        # A row this session already loaded would otherwise keep its stale
        # attributes, and the guard would read the state from before the wait.
        .execution_options(populate_existing=True)
    )
    locked_test: SkillTest | None = result.scalar_one_or_none()
    return locked_test


@router.post("/tests/{test_id}/complete", response_model=SkillTestResponse)
async def complete_test(
    test_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    at_station: AtStation = False,
):
    """
    Mark a skill test as complete and calculate the final result.

    Evaluates section results against the template's scoring rules:
    - Calculates overall score from section scores
    - Checks if passing percentage is met
    - Checks if all critical (required) criteria passed when require_all_critical is enabled
    - Sets result to pass or fail accordingly

    Rejects a scorecard that still has unmarked steps (400, listing them in
    ``detail.unresolved_criteria``). Every step must carry a judgement before a
    result is filed — a mark, or a waiver with a reason. Critical steps cannot
    be waived.

    Officers may complete any test; anyone else may complete a test they are
    running as examiner, up until an officer has validated it.

    Completion by an officer validates the result in the same step — they are
    the authority the separate step exists to obtain. Completion by a member
    leaves the official result pending an officer's review: it is scored and
    stored, but credits no requirement and consumes no attempt until then. A
    test completed at a shared station waits the same way, whoever ran it.

    **Authentication required**
    """
    # Locked, in validate's order (attempt cap, then the row): an unlocked read
    # let a double tap or an offline replay pass the "already completed" check
    # twice, re-stamping the completion and sending the candidate's notice and
    # the audit entry twice (app-review CS6-6).
    requirement_peek = (
        await db.execute(
            select(SkillTest.requirement_id).where(
                SkillTest.id == str(test_id),
                SkillTest.organization_id == current_user.organization_id,
            )
        )
    ).first()
    if requirement_peek and requirement_peek.requirement_id:
        await lock_attempt_capacity(db, requirement_peek.requirement_id)
    test = await _lock_test_for_transition(db, test_id, current_user.organization_id)

    if not test:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Skill test not found"
        )

    _authorize_test_write(test, current_user)

    if test.status == SkillTestStatus.VOIDED.value:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot complete a voided test",
        )

    if test.status == "completed":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Test is already completed",
        )

    if test.status == "cancelled":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot complete a cancelled test",
        )

    # Fetch template for scoring rules
    template_result = await db.execute(
        select(SkillTemplate).where(SkillTemplate.id == test.template_id)
    )
    template = template_result.scalar_one_or_none()

    if not template:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Associated template not found",
        )

    # A scorecard is judged against the structure the test was taken under, so
    # every check below reads the snapshot rather than the live template.
    scoring_template = resolve_test_template(test, template)

    # A blank step is not a neutral omission: a point-carrying one enlarges the
    # denominator and earns nothing, so it silently costs the candidate full
    # marks, and a blank critical step is already scored as a failure. Refusing
    # the completion is the only point at which that can still be corrected by
    # the person who watched the evolution.
    blanks = unresolved_criteria(test, scoring_template)
    if blanks:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={
                "message": (
                    f"{len(blanks)} step{'' if len(blanks) == 1 else 's'} "
                    "on this scorecard have no result. Mark each one, or "
                    "record it as not observed with a reason."
                ),
                "unresolved_criteria": blanks,
            },
        )

    # See waived_critical_criteria: a waiver is how an examiner says a step did
    # not apply, and that is never true of a step the candidate must perform.
    waived_critical = waived_critical_criteria(test, scoring_template)
    if waived_critical:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={
                "message": (
                    "A critical step cannot be recorded as not observed. "
                    "Mark it Pass or Fail."
                ),
                "waived_critical_criteria": waived_critical,
            },
        )

    # An officer's completion is also the sign-off, so the result counts from
    # here. A member's completion is a submission awaiting review.
    # SEC: so is anybody's at a shared station. Whoever finds an officer's screen
    # left signed in could otherwise pass themselves and be credited for it.
    auto_validate = (
        not test.is_practice and not at_station and _can_manage_tests(current_user)
    )

    # Checked again at submission, not only at creation: several tests can be
    # started before any is completed, so the cap can fall between the two
    # points. Only when this completion also validates — that is the point the
    # attempt is spent and a pass reaches the pipeline. A member's submission is
    # checked later, when an officer validates it.
    if auto_validate:
        try:
            await assert_attempts_remaining(
                db=db,
                candidate_id=test.candidate_id,
                requirement_id=test.requirement_id,
                organization_id=current_user.organization_id,
            )
        except AttemptLimitReached as e:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))

    # Score against the structure this test was taken under, not whatever the
    # template says now.
    overall_score, test_result = calculate_test_result(test, scoring_template)

    test.status = "completed"
    test.result = test_result
    test.version = (test.version or 1) + 1
    test.overall_score = overall_score
    test.completed_at = datetime.now(timezone.utc)

    if auto_validate:
        test.validated_at = test.completed_at
        test.validated_by = str(current_user.id)

    # The examiner's stopwatch reading wins over wall clock; see
    # resolve_elapsed_seconds for why.
    test.elapsed_seconds = resolve_elapsed_seconds(
        test.elapsed_seconds,
        _ensure_utc(test.started_at),
        _ensure_utc(test.completed_at),
    )

    await db.commit()
    await db.refresh(test)

    # A passing, non-practice test linked to a pipeline requirement marks that
    # requirement complete on the candidate's enrollment — but only once it has
    # been validated, which for a member-run test happens later via /validate.
    # Runs after the commit above because the progress updater commits
    # internally.
    if (
        test.result == SkillTestResult.PASS.value
        and not test.is_practice
        and test.validated_at
        and test.requirement_id
    ):
        await apply_test_pass_to_pipeline(
            db=db,
            candidate_id=test.candidate_id,
            requirement_id=test.requirement_id,
            organization_id=current_user.organization_id,
            verified_by=current_user.id,
        )
    # A milestone can name this skill whether or not a requirement is linked.
    if (
        test.result == SkillTestResult.PASS.value
        and not test.is_practice
        and test.validated_at
    ):
        await process_milestones_for_user(
            db, current_user.organization_id, test.candidate_id
        )

    # Fetch participant info for response
    candidate_result = await db.execute(
        select(User).where(User.id == test.candidate_id)
    )
    candidate = candidate_result.scalar_one_or_none()

    examiner_result = await db.execute(select(User).where(User.id == test.examiner_id))
    examiner = examiner_result.scalar_one_or_none()

    # Practice attempts are not logged
    if not test.is_practice:
        await log_audit_event(
            db=db,
            event_type="skill_test_completed",
            event_category="training",
            severity="info",
            event_data={
                "test_id": str(test_id),
                "template_name": template.name,
                "candidate_id": test.candidate_id,
                "candidate_name": _format_user_name(candidate) if candidate else None,
                "result": test_result,
                "overall_score": overall_score,
                "validated": bool(test.validated_at),
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )

    org_config = await _org_training_config(db, current_user.organization_id)

    # An officer's completion is also the sign-off, so for them this is the
    # moment the result becomes the candidate's to read. A member's submission
    # notifies nobody yet — the helper sees it is pending validation and stays
    # quiet until an officer accepts it.
    await notify_candidate_result_available(
        db,
        test=test,
        template=template,
        org_config=org_config,
        organization_id=current_user.organization_id,
    )

    return _build_test_response(
        test,
        template,
        candidate,
        examiner,
        org_config=org_config,
        **await _test_officers(db, test),
    )


@router.delete("/tests/{test_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_test(
    test_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Delete a *practice* skill test record.

    Permanently removes the test and all associated results. This action
    cannot be undone.

    Official results cannot be deleted through this route — a member's
    certification may rest on them, so a withdrawn result is voided
    (``POST /tests/{test_id}/void``), which keeps the record and its reason.

    **Authentication required**
    **Requires permission: training.manage**
    """
    result = await db.execute(
        select(SkillTest)
        .where(SkillTest.id == str(test_id))
        .where(SkillTest.organization_id == current_user.organization_id)
    )
    test = result.scalar_one_or_none()

    if not test:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Skill test not found"
        )

    if not test.is_practice:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                "Official test results cannot be deleted. Void the test instead "
                "to withdraw it while preserving the record."
            ),
        )

    # Capture info for audit log before deleting
    template_result = await db.execute(
        select(SkillTemplate).where(SkillTemplate.id == test.template_id)
    )
    template = template_result.scalar_one_or_none()

    candidate_result = await db.execute(
        select(User).where(User.id == test.candidate_id)
    )
    candidate = candidate_result.scalar_one_or_none()

    await db.delete(test)
    await db.commit()

    await log_audit_event(
        db=db,
        event_type="skill_test_deleted",
        event_category="training",
        severity="warning",
        event_data={
            "test_id": str(test_id),
            "template_name": template.name if template else None,
            "candidate_name": _format_user_name(candidate) if candidate else None,
            "test_status": test.status,
            "test_result": test.result,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )


@router.delete("/tests/{test_id}/discard", status_code=status.HTTP_204_NO_CONTENT)
async def discard_practice_test(
    test_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Discard a practice test — permanently deletes it with no audit trail.

    Only practice tests can be discarded, by anyone party to them — the
    candidate whose attempt it was, the examiner who ran it, or a training
    officer. The candidate is included because practice notes are theirs to
    review and clear once they're done with them; without it a member whose
    peer acted as examiner could never delete their own drill record.

    **Authentication required**
    """
    result = await db.execute(
        select(SkillTest)
        .where(SkillTest.id == str(test_id))
        .where(SkillTest.organization_id == current_user.organization_id)
    )
    test = result.scalar_one_or_none()

    if not test:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Skill test not found"
        )

    if not test.is_practice:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Only practice tests can be discarded",
        )

    uid = str(current_user.id)
    if (
        test.candidate_id != uid
        and test.examiner_id != uid
        and not _can_manage_tests(current_user)
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You cannot discard this practice test",
        )

    await db.delete(test)
    await db.commit()


@router.post("/tests/{test_id}/validate", response_model=SkillTestResponse)
async def validate_test(
    test_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Accept a member-run official result against the candidate's record.

    Examining is open to any member, so an official test submitted by a peer is
    scored and stored but credits nothing on its own. This is where an officer
    decides the result stands: from here it counts toward the candidate's
    record, credits its linked pipeline requirement if it passed, spends one of
    the requirement's attempts, and becomes visible to the candidate under the
    template's normal disclosure rules.

    The rejection path is ``/void``, which keeps the record and its reason
    rather than deleting an evaluation someone sat for.

    Idempotent: validating an already-validated result returns it unchanged.

    **Authentication required**
    **Requires permission: training.manage**
    """
    # SEC: acquire the attempt-cap serialization lock before locking this
    # specific test row. Two officers validating different pending tests for
    # the same candidate+requirement must not each hold their own test row
    # locked and then deadlock waiting on the capacity lock in the opposite
    # order — that scan touches every test row for that candidate+requirement,
    # including whichever one the other transaction is holding
    # (Codex review, PR #1901). A non-locking peek is enough to learn which
    # requirement, if any, this test is linked to; assert_attempts_remaining
    # re-acquires the same lock further down, which is then a no-op.
    requirement_peek = (
        await db.execute(
            select(SkillTest.requirement_id).where(
                SkillTest.id == str(test_id),
                SkillTest.organization_id == current_user.organization_id,
            )
        )
    ).first()
    if requirement_peek and requirement_peek.requirement_id:
        await lock_attempt_capacity(db, requirement_peek.requirement_id)

    test = await _lock_test_for_transition(db, test_id, current_user.organization_id)

    if not test:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Skill test not found"
        )

    if test.is_practice:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Practice attempts are never recorded, so there is nothing to validate",
        )

    if test.status == SkillTestStatus.VOIDED.value:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot validate a voided test",
        )

    if test.status != SkillTestStatus.COMPLETED.value:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Only a completed test has a result to validate",
        )

    template_result = await db.execute(
        select(SkillTemplate).where(SkillTemplate.id == test.template_id)
    )
    template = template_result.scalar_one_or_none()

    candidate_result = await db.execute(
        select(User).where(User.id == test.candidate_id)
    )
    candidate = candidate_result.scalar_one_or_none()

    examiner_result = await db.execute(select(User).where(User.id == test.examiner_id))
    examiner = examiner_result.scalar_one_or_none()

    org_config = await _org_training_config(db, current_user.organization_id)

    if test.validated_at:
        return _build_test_response(
            test,
            template,
            candidate,
            examiner,
            org_config=org_config,
            **await _test_officers(db, test),
        )

    # SEC (CS-8): validation is the step that makes a result count, so it is the
    # step self-dealing has to be blocked at. Without this an officer could have
    # a peer "examine" them and then sign off their own pass — the same
    # certification fraud the examiner-side check prevents, one hop removed.
    try:
        assert_different_person(
            current_user.id,
            str(test.candidate_id),
            action="validate",
            record="skills test",
        )
    except SeparationOfDutiesError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))

    # The cap is spent here rather than at completion, so it is enforced here.
    try:
        await assert_attempts_remaining(
            db=db,
            candidate_id=test.candidate_id,
            requirement_id=test.requirement_id,
            organization_id=current_user.organization_id,
        )
    except AttemptLimitReached as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))

    test.validated_at = datetime.now(timezone.utc)
    test.validated_by = str(current_user.id)
    test.version = (test.version or 1) + 1

    await db.commit()
    await db.refresh(test)

    # Now that the result stands, feed a pass into the pipeline — the step
    # complete_test skips for a member-run test. After the commit, because the
    # progress updater commits internally.
    if test.result == SkillTestResult.PASS.value and test.requirement_id:
        await apply_test_pass_to_pipeline(
            db=db,
            candidate_id=test.candidate_id,
            requirement_id=test.requirement_id,
            organization_id=current_user.organization_id,
            verified_by=current_user.id,
        )
    if test.result == SkillTestResult.PASS.value and not test.is_practice:
        await process_milestones_for_user(
            db, current_user.organization_id, test.candidate_id
        )

    await log_audit_event(
        db=db,
        event_type="skill_test_validated",
        event_category="training",
        severity="info",
        event_data={
            "test_id": str(test_id),
            "template_name": template.name if template else None,
            "candidate_id": test.candidate_id,
            "candidate_name": _format_user_name(candidate) if candidate else None,
            "examiner_id": test.examiner_id,
            "examiner_name": _format_user_name(examiner) if examiner else None,
            "result": test.result,
            "overall_score": test.overall_score,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    # Tell the candidate, but only if this is the step that actually put the
    # result in front of them. Under the on_release mode it is not — the helper
    # re-resolves visibility and stays silent until the separate release.
    await notify_candidate_result_available(
        db,
        test=test,
        template=template,
        org_config=org_config,
        organization_id=current_user.organization_id,
    )

    return _build_test_response(
        test,
        template,
        candidate,
        examiner,
        org_config=org_config,
        **await _test_officers(db, test),
    )


@router.post("/tests/bulk-validate", response_model=SkillTestBulkValidateResponse)
async def bulk_validate_tests(
    payload: SkillTestBulkValidateRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Accept several submissions in one action.

    After a drill night an officer has a queue of peer-run results to sign off,
    and every other approval surface in the product has a bulk path. This is
    that path — but validation is not a bulk *write*: each one credits a
    pipeline requirement, spends an attempt against its cap, and notifies a
    candidate.

    So this does not reimplement any of it. It calls ``validate_test`` per id,
    which means separation of duties, the attempt cap, the pipeline apply, the
    audit entry and the notification all behave exactly as they do for a single
    validation — there is no second implementation of the rules to drift.

    **Partial success is the normal outcome**, not an error. A colleague may
    have validated or voided one of the selection between the officer loading
    the queue and pressing the button, and an officer capped out on one
    candidate's attempts should still get the other nine signed off. Each
    refusal is reported with its reason rather than failing the batch — and
    because each validation commits as it goes, the ones that succeeded stand.

    **Authentication required**
    **Requires permission: training.manage**
    """
    validated: list[UUID] = []
    skipped: list[dict] = []

    for test_id in payload.test_ids:
        try:
            await validate_test(test_id=test_id, db=db, current_user=current_user)
            validated.append(test_id)
        except HTTPException as exc:
            skipped.append({"test_id": str(test_id), "reason": exc.detail})

    # One entry for the action itself, beside the per-test entries validate_test
    # already wrote. A reader asking "why did nine results change at 21:40?"
    # should find the answer as one deliberate act rather than infer it.
    await log_audit_event(
        db=db,
        event_type="skill_tests_bulk_validated",
        event_category="training",
        severity="info",
        event_data={
            "requested": len(payload.test_ids),
            "validated": len(validated),
            "skipped": skipped,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return SkillTestBulkValidateResponse(validated=validated, skipped=skipped)


@router.post("/tests/{test_id}/release", response_model=SkillTestResponse)
async def release_test_results(
    test_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Release a completed result to the candidate.

    Only meaningful under the ``on_release`` disclosure mode, where a finished
    result stays invisible to the person tested until an officer releases it —
    so a chief can review the scorecard, or deliver a failure in person, before
    the member reads it.

    Idempotent: releasing an already-released result returns it unchanged
    rather than erroring, since the outcome the caller wanted is already true.

    **Authentication required**
    **Requires permission: training.manage**
    """
    # Locked, so a double tap or two officers releasing at once see each
    # other: the second waits, reads ``released_at`` and returns unchanged,
    # instead of both releasing and the candidate getting two notices.
    test = await _lock_test_for_transition(db, test_id, current_user.organization_id)

    if not test:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Skill test not found"
        )

    if test.status != SkillTestStatus.COMPLETED.value:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Only a completed test has a result to release",
        )

    template_result = await db.execute(
        select(SkillTemplate).where(SkillTemplate.id == test.template_id)
    )
    template = template_result.scalar_one_or_none()

    candidate_result = await db.execute(
        select(User).where(User.id == test.candidate_id)
    )
    candidate = candidate_result.scalar_one_or_none()

    examiner_result = await db.execute(select(User).where(User.id == test.examiner_id))
    examiner = examiner_result.scalar_one_or_none()

    org_config = await _org_training_config(db, current_user.organization_id)

    if test.released_at:
        return _build_test_response(
            test,
            template,
            candidate,
            examiner,
            org_config=org_config,
            **await _test_officers(db, test),
        )

    disclosure, _release = resolve_disclosure_policy(test, template, org_config)
    if disclosure == ResultDisclosure.NONE.value:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                "This test's results are configured never to be shown to the "
                "candidate. Change its disclosure setting before releasing."
            ),
        )

    # Read before release changes it. Under on_completion a validated result
    # was already the candidate's to read, and complete or validate told them
    # so; release must not announce it a second time (app-review CS8-1). The
    # notice belongs to the hidden-to-readable transition, whichever step makes it.
    already_readable = candidate_result_view(test, template, org_config) in (
        ResultDisclosure.SCORES.value,
        ResultDisclosure.FULL.value,
    )

    test.released_at = datetime.now(timezone.utc)
    test.released_by = str(current_user.id)
    test.version = (test.version or 1) + 1

    await db.commit()
    await db.refresh(test)

    await log_audit_event(
        db=db,
        event_type="skill_test_released",
        event_category="training",
        severity="info",
        event_data={
            "test_id": str(test_id),
            "template_name": template.name if template else None,
            "candidate_id": test.candidate_id,
            "candidate_name": _format_user_name(candidate) if candidate else None,
            "disclosure": disclosure,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    # Releasing is the moment the member can read a result that was deliberately
    # held back, so it is the moment worth telling them about. Silent if the
    # test is still awaiting validation — there is no decided result to read.
    if not already_readable:
        await notify_candidate_result_available(
            db,
            test=test,
            template=template,
            org_config=org_config,
            organization_id=current_user.organization_id,
        )

    return _build_test_response(
        test,
        template,
        candidate,
        examiner,
        org_config=org_config,
        **await _test_officers(db, test),
    )


@router.get("/tests/{test_id}/viewers", response_model=list[SkillTestViewerResponse])
async def list_test_viewers(
    test_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    List the people individually granted sight of this test's result.

    Officer-only: who has been shown a member's evaluation is itself sensitive,
    and the candidate cannot change the list, so there is nothing here for them
    to act on.

    **Authentication required**
    **Requires permission: training.manage**
    """
    test = (
        await db.execute(
            select(SkillTest)
            .where(SkillTest.id == str(test_id))
            .where(SkillTest.organization_id == current_user.organization_id)
        )
    ).scalar_one_or_none()

    if not test:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Skill test not found"
        )

    viewers = (
        (
            await db.execute(
                select(SkillTestViewer).where(SkillTestViewer.test_id == str(test_id))
            )
        )
        .scalars()
        .all()
    )

    user_ids = {v.user_id for v in viewers} | {
        v.granted_by for v in viewers if v.granted_by
    }
    users_map = {}
    if user_ids:
        users_map = {
            u.id: u
            for u in (await db.execute(select(User).where(User.id.in_(list(user_ids)))))
            .scalars()
            .all()
        }

    return [
        SkillTestViewerResponse(
            id=v.id,
            test_id=v.test_id,
            user_id=v.user_id,
            user_name=(
                _format_user_name(users_map[v.user_id])
                if v.user_id in users_map
                else None
            ),
            granted_by=v.granted_by,
            granted_by_name=(
                _format_user_name(users_map[v.granted_by])
                if v.granted_by and v.granted_by in users_map
                else None
            ),
            granted_at=_ensure_utc(v.granted_at),
        )
        for v in viewers
    ]


@router.post(
    "/tests/{test_id}/viewers",
    response_model=SkillTestViewerResponse,
    status_code=status.HTTP_201_CREATED,
)
async def add_test_viewer(
    test_id: UUID,
    viewer_data: SkillTestViewerCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Grant one person sight of this test's result.

    For the relationships the candidate and position rules cannot express — a
    preceptor, an FTO, a mentor. The grantee sees the result at the same
    disclosure level the candidate does; sharing a result never shows the
    observer more of it than its subject.

    **Authentication required**
    **Requires permission: training.manage**
    """
    test = (
        await db.execute(
            select(SkillTest)
            .where(SkillTest.id == str(test_id))
            .where(SkillTest.organization_id == current_user.organization_id)
        )
    ).scalar_one_or_none()

    if not test:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Skill test not found"
        )

    # Pitfall #14c: a client-supplied user id must be proven in-org before it is
    # stored, or a grant can be written naming someone else's member.
    viewer = (
        await db.execute(
            select(User)
            .where(User.id == str(viewer_data.user_id))
            .where(User.organization_id == current_user.organization_id)
        )
    ).scalar_one_or_none()

    if not viewer:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Member not found"
        )

    if str(viewer.id) == str(test.candidate_id):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="The candidate can already see their own result as policy allows",
        )

    # The examiner already holds FULL disclosure on their own scoring
    # (resolve_result_view short-circuits on examiner_id before any viewer
    # grant is consulted), so a grant naming them would be a no-op the officer
    # could not tell had done nothing — same reasoning as the candidate check
    # above, and the docstring's own claim ("the API rejects granting to
    # them") that TestViewersPanel.tsx's picker exclusion relies on.
    if str(viewer.id) == str(test.examiner_id):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="The examiner already sees this result in full",
        )

    existing = (
        await db.execute(
            select(SkillTestViewer)
            .where(SkillTestViewer.test_id == str(test_id))
            .where(SkillTestViewer.user_id == str(viewer.id))
        )
    ).scalar_one_or_none()

    created = False
    if existing:
        grant = existing
    else:
        grant = SkillTestViewer(
            test_id=str(test_id),
            user_id=str(viewer.id),
            granted_by=str(current_user.id),
        )
        # Two grants at once (a double tap on Add) can both miss the lookup
        # above, and the loser's insert then hits uq_skill_test_viewer. Inside
        # a savepoint, so the collision unwinds only this insert and the loser
        # answers with the winner's grant, as a re-grant does (app-review CS8-3).
        try:
            async with db.begin_nested():
                db.add(grant)
                await db.flush()
            created = True
        except IntegrityError:
            # A locking read: under REPEATABLE READ a plain SELECT answers from
            # the snapshot the lookup above took, before the winner committed.
            winner = (
                await db.execute(
                    select(SkillTestViewer)
                    .where(SkillTestViewer.test_id == str(test_id))
                    .where(SkillTestViewer.user_id == str(viewer.id))
                    .with_for_update()
                    .execution_options(populate_existing=True)
                )
            ).scalar_one_or_none()
            if winner is None:
                raise
            grant = winner

    if created:
        await db.commit()
        await db.refresh(grant)

        await log_audit_event(
            db=db,
            event_type="skill_test_viewer_granted",
            event_category="training",
            severity="info",
            event_data={
                "test_id": str(test_id),
                "viewer_id": str(viewer.id),
                "viewer_name": _format_user_name(viewer),
                "candidate_id": test.candidate_id,
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )

    return SkillTestViewerResponse(
        id=grant.id,
        test_id=grant.test_id,
        user_id=grant.user_id,
        user_name=_format_user_name(viewer),
        granted_by=grant.granted_by,
        granted_by_name=_format_user_name(current_user),
        granted_at=_ensure_utc(grant.granted_at),
    )


@router.delete(
    "/tests/{test_id}/viewers/{user_id}", status_code=status.HTTP_204_NO_CONTENT
)
async def remove_test_viewer(
    test_id: UUID,
    user_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Withdraw one person's access to this test's result.

    **Authentication required**
    **Requires permission: training.manage**
    """
    test = (
        await db.execute(
            select(SkillTest)
            .where(SkillTest.id == str(test_id))
            .where(SkillTest.organization_id == current_user.organization_id)
        )
    ).scalar_one_or_none()

    if not test:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Skill test not found"
        )

    grant = (
        await db.execute(
            select(SkillTestViewer)
            .where(SkillTestViewer.test_id == str(test_id))
            .where(SkillTestViewer.user_id == str(user_id))
        )
    ).scalar_one_or_none()

    if not grant:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Viewer grant not found"
        )

    await db.delete(grant)
    await db.commit()

    await log_audit_event(
        db=db,
        event_type="skill_test_viewer_revoked",
        event_category="training",
        severity="info",
        event_data={
            "test_id": str(test_id),
            "viewer_id": str(user_id),
            "candidate_id": test.candidate_id,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )


@router.post("/tests/{test_id}/cancel", response_model=SkillTestResponse)
async def cancel_test(
    test_id: UUID,
    cancel_data: SkillTestCancelRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Cancel a test that was started but never finished.

    For evaluations abandoned mid-session — the candidate withdrew, equipment
    failed, weather stopped the drill. The test keeps whatever partial results
    were recorded but is closed out, so it stops sitting in the active list.

    Distinct from voiding: a cancelled test was never scored, so there is no
    result to withdraw and nothing to release from the training pipeline. A
    *completed* test cannot be cancelled — use void for that.

    Officers may cancel any test; anyone else may cancel a test, practice or
    official, that they are running as examiner, until an officer validates it.

    **Authentication required**
    """
    # Locked, so a cancel cannot pass its "not completed" guard while a
    # concurrent complete is filing the result, and then close a scored test.
    test = await _lock_test_for_transition(db, test_id, current_user.organization_id)

    if not test:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Skill test not found"
        )

    _authorize_test_write(test, current_user)

    if test.status == SkillTestStatus.COMPLETED.value:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                "This test has already been scored. Void it instead to withdraw "
                "the result."
            ),
        )

    if test.status == SkillTestStatus.VOIDED.value:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot cancel a voided test",
        )

    if test.status == SkillTestStatus.CANCELLED.value:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Test is already cancelled",
        )

    test.status = SkillTestStatus.CANCELLED.value
    test.version = (test.version or 1) + 1
    if cancel_data.reason:
        test.notes = (
            f"{test.notes}\n\nCancelled: {cancel_data.reason}"
            if test.notes
            else f"Cancelled: {cancel_data.reason}"
        )

    await db.commit()
    await db.refresh(test)

    template_result = await db.execute(
        select(SkillTemplate).where(SkillTemplate.id == test.template_id)
    )
    template = template_result.scalar_one_or_none()

    candidate_result = await db.execute(
        select(User).where(User.id == test.candidate_id)
    )
    candidate = candidate_result.scalar_one_or_none()

    examiner_result = await db.execute(select(User).where(User.id == test.examiner_id))
    examiner = examiner_result.scalar_one_or_none()

    # Practice attempts are not logged, matching create/complete.
    if not test.is_practice:
        await log_audit_event(
            db=db,
            event_type="skill_test_cancelled",
            event_category="training",
            severity="info",
            event_data={
                "test_id": str(test_id),
                "template_name": template.name if template else None,
                "candidate_id": test.candidate_id,
                "candidate_name": _format_user_name(candidate) if candidate else None,
                "reason": cancel_data.reason,
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )

    return _build_test_response(
        test,
        template,
        candidate,
        examiner,
        org_config=await _org_training_config(db, current_user.organization_id),
        **await _test_officers(db, test),
    )


@router.post("/tests/{test_id}/void", response_model=SkillTestResponse)
async def void_test(
    test_id: UUID,
    void_data: SkillTestVoidRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Void an official test result, withdrawing it without deleting it.

    Official results are never removed — a member's certification may rest on
    one, and an erased evaluation leaves no trail of what happened. Voiding
    instead keeps the row and its scorecard, stamps who voided it and why, and:

    - drops the test out of totals, pass rate, and average-score math
    - releases any training-pipeline requirement the pass had credited

    This is also the rejection path for a member-run result an officer declines
    to validate: the submission and the reason it was refused stay on the
    record, and because it never counted, nothing has to be released.

    Practice attempts are not voidable — they were never recorded in the first
    place, so they are simply discarded.

    **Authentication required**
    **Requires permission: training.manage**
    """
    test = await _lock_test_for_transition(db, test_id, current_user.organization_id)

    if not test:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Skill test not found"
        )

    if test.is_practice:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Practice attempts are not recorded, so they cannot be voided",
        )

    if test.status == SkillTestStatus.VOIDED.value:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Test is already voided",
        )

    # SEC: the same self-dealing risk validate_test blocks (CS-8) — an
    # officer-candidate could otherwise void their own unfavorable result and
    # walk it out of the pass-rate/average-score totals themselves.
    try:
        assert_different_person(
            current_user.id,
            str(test.candidate_id),
            action="void",
            record="skills test",
        )
    except SeparationOfDutiesError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))

    # Snapshot before the status is overwritten — the audit entry records what
    # was withdrawn, which is the whole point of voiding over deleting.
    prior_status = test.status
    prior_result = test.result
    # Only a validated pass ever reached the pipeline. Rejecting a member-run
    # submission has nothing to release, and calling the revert anyway would
    # clear a requirement the candidate satisfied by some other route.
    credited_requirement = (
        test.requirement_id
        if test.result == SkillTestResult.PASS.value and test.validated_at
        else None
    )

    test.status = SkillTestStatus.VOIDED.value
    test.version = (test.version or 1) + 1
    test.voided_at = datetime.now(timezone.utc)
    test.voided_by = str(current_user.id)
    test.void_reason = void_data.reason

    await db.commit()
    await db.refresh(test)

    # Release the pipeline requirement this pass had credited. After the commit
    # because the progress updater commits internally, mirroring the apply path
    # in complete_test. Another pass validated this cycle keeps it met.
    if credited_requirement:
        await revert_test_pass_from_pipeline(
            db=db,
            candidate_id=test.candidate_id,
            requirement_id=credited_requirement,
            organization_id=current_user.organization_id,
            voided_test=test,
        )

    template_result = await db.execute(
        select(SkillTemplate).where(SkillTemplate.id == test.template_id)
    )
    template = template_result.scalar_one_or_none()

    candidate_result = await db.execute(
        select(User).where(User.id == test.candidate_id)
    )
    candidate = candidate_result.scalar_one_or_none()

    examiner_result = await db.execute(select(User).where(User.id == test.examiner_id))
    examiner = examiner_result.scalar_one_or_none()

    await log_audit_event(
        db=db,
        event_type="skill_test_voided",
        event_category="training",
        severity="warning",
        event_data={
            "test_id": str(test_id),
            "template_name": template.name if template else None,
            "candidate_id": test.candidate_id,
            "candidate_name": _format_user_name(candidate) if candidate else None,
            "prior_status": prior_status,
            "prior_result": prior_result,
            "overall_score": test.overall_score,
            "reason": void_data.reason,
            "requirement_released": credited_requirement,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    org_config = await _org_training_config(db, current_user.organization_id)

    # Only a candidate who could see the test needs to hear it was voided. For
    # anyone else the notification would be the disclosure the policy exists to
    # prevent: "your evaluation has been voided" says one happened.
    await notify_candidate_result_voided(
        db,
        test=test,
        template=template,
        org_config=org_config,
        organization_id=current_user.organization_id,
    )

    return _build_test_response(
        test,
        template,
        candidate,
        examiner,
        org_config=org_config,
        **await _test_officers(db, test),
    )


@router.post("/tests/{test_id}/return", response_model=SkillTestResponse)
async def return_test_for_correction(
    test_id: UUID,
    return_data: SkillTestReturnRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Send a submitted result back to its examiner instead of accepting it.

    The third exit from a pending submission, beside ``/validate`` and
    ``/void``. Voiding is the right instrument for a result that was *wrong* —
    the record survives with its reason, which is what a candidate who sat the
    evaluation is owed. It is the wrong one for a result that was simply not
    finished properly: "the captain mis-scored step 4, have him redo it" should
    not cost a permanent, candidate-visible withdrawal and a second test.

    A return spends no void. The test reopens to its examiner at
    ``in_progress`` with every mark intact, so they correct the step rather than
    re-running the evolution, and complete it again for review.

    **Only an unvalidated submission can be returned.** Once an officer has
    validated a result it has credited its requirement, spent an attempt and
    become visible to the candidate — undoing that is a void, which releases all
    three. Returning it would silently strip a result the candidate has already
    been shown.

    Practice attempts are never validated, so there is nothing to send back.

    The candidate is deliberately **not** notified. Nothing has been claimed
    about them yet — the submission never counted — and "your evaluation was
    returned to the examiner" discloses both that they were tested and that
    something was wrong with it, which is the officer's business with the
    examiner until a result actually stands.

    **Authentication required**
    **Requires permission: training.manage**
    """
    test = await _lock_test_for_transition(db, test_id, current_user.organization_id)

    if not test:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Skill test not found"
        )

    if test.is_practice:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Practice attempts are not reviewed, so there is nothing to return",
        )

    if test.status != SkillTestStatus.COMPLETED.value:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Only a completed test awaiting review can be returned",
        )

    if test.validated_at is not None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                "This result has already been validated. Void it instead — "
                "that releases the requirement it credited and the attempt it "
                "spent."
            ),
        )

    # SEC: same self-dealing risk as validate_test (CS-8) and void_test — an
    # officer-candidate could otherwise unilaterally force unlimited redo
    # cycles on their own submission with no attempt spent until a result
    # they like is validated.
    try:
        assert_different_person(
            current_user.id,
            str(test.candidate_id),
            action="return",
            record="skills test",
        )
    except SeparationOfDutiesError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))

    test.status = SkillTestStatus.IN_PROGRESS.value
    # The outcome goes with the status. Leaving a stale pass/fail on a reopened
    # test would report a verdict for a submission nobody has accepted, and
    # complete_test recomputes it from the marks anyway.
    test.result = SkillTestResult.INCOMPLETE.value
    test.overall_score = None
    test.completed_at = None
    test.version = (test.version or 1) + 1
    test.returned_at = datetime.now(timezone.utc)
    test.returned_by = str(current_user.id)
    test.return_reason = return_data.reason
    test.return_count = (test.return_count or 0) + 1
    # The release belonged to the submission being sent back. Kept, the
    # corrected result would read as already released the moment it is
    # completed again, before any officer has reviewed it.
    test.released_at = None
    test.released_by = None

    await db.commit()
    await db.refresh(test)

    template_result = await db.execute(
        select(SkillTemplate).where(SkillTemplate.id == test.template_id)
    )
    template = template_result.scalar_one_or_none()

    candidate_result = await db.execute(
        select(User).where(User.id == test.candidate_id)
    )
    candidate = candidate_result.scalar_one_or_none()

    examiner_result = await db.execute(select(User).where(User.id == test.examiner_id))
    examiner = examiner_result.scalar_one_or_none()

    await log_audit_event(
        db=db,
        event_type="skill_test_returned",
        event_category="training",
        severity="info",
        event_data={
            "test_id": str(test_id),
            "template_name": template.name if template else None,
            "candidate_id": test.candidate_id,
            "candidate_name": _format_user_name(candidate) if candidate else None,
            "examiner_id": test.examiner_id,
            "examiner_name": _format_user_name(examiner) if examiner else None,
            "reason": return_data.reason,
            # The count is the part a reader needs: one return is a slip, a
            # third is a training conversation.
            "return_count": test.return_count,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    officers = await _test_officers(db, test)
    officers["returner"] = current_user
    return _build_test_response(
        test,
        template,
        candidate,
        examiner,
        org_config=await _org_training_config(db, current_user.organization_id),
        **officers,
    )


@router.post("/tests/{test_id}/email-results")
async def email_test_results(
    test_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Email a summary of the test results to the candidate.

    Builds an HTML email with the test scorecard and sends it to the
    candidate's email address. Works for both official and practice tests.

    Only training officers may send results. The test must be complete, so this
    endpoint cannot be used to send draft or attacker-authored result content.

    **Requires permission: training.manage**
    """
    result = await db.execute(
        select(SkillTest)
        .where(SkillTest.id == str(test_id))
        .where(SkillTest.organization_id == current_user.organization_id)
    )
    test = result.scalar_one_or_none()

    if not test:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Skill test not found"
        )

    _authorize_test_write(test, current_user)

    _ensure_test_results_emailable(test)

    # Load template, candidate, examiner
    template_result = await db.execute(
        select(SkillTemplate).where(SkillTemplate.id == test.template_id)
    )
    template = template_result.scalar_one_or_none()

    candidate_result = await db.execute(
        select(User).where(User.id == test.candidate_id)
    )
    candidate = candidate_result.scalar_one_or_none()

    examiner_result = await db.execute(select(User).where(User.id == test.examiner_id))
    examiner = examiner_result.scalar_one_or_none()

    if not candidate or not candidate.email:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Candidate has no email address on file",
        )

    # Load organization for email service
    from app.models.user import Organization

    org_result = await db.execute(
        select(Organization).where(Organization.id == current_user.organization_id)
    )
    org = org_result.scalar_one_or_none()

    # Build email body
    candidate_name = _format_user_name(candidate)
    # examiner_id is NULL once the examiner's account was permanently deleted;
    # the result stands, credited to a former member.
    if examiner:
        examiner_name = _format_user_name(examiner)
    elif test.examiner_id is None:
        examiner_name = "Former member"
    else:
        examiner_name = "Unknown"
    template_name = template.name if template else "Unknown Template"
    test_type = "Practice" if test.is_practice else "Official"
    result_text = _email_result_text(test.result)

    # Same rule as the API response: the emailed scorecard must reflect the
    # structure the test was taken under, not the template's current state.
    scored_against = resolve_test_template(test, template)
    email_breakdown = (
        build_score_breakdown(test, scored_against)
        if scored_against and test.status in _SCORED_TEST_STATUSES
        else None
    )

    # A bare percentage in an email invites exactly the question this endpoint
    # cannot answer: which of the steps below it it was computed from. The point
    # total at least says how much of the sheet carried points.
    percent = (
        format_score_percent(test.overall_score)
        if test.overall_score is not None
        else None
    )
    if percent is None:
        score_text = "N/A"
    elif email_breakdown and email_breakdown["method"] == "points":
        earned = _format_points(email_breakdown["earned"])
        available = _format_points(email_breakdown["available"])
        score_text = f"{percent} ({earned} of {available} points)"
    else:
        score_text = percent

    # The email is another way for the candidate to read their result, so it
    # obeys the same disclosure policy the API does — otherwise "email results"
    # is a one-click bypass of a department's decision to withhold or redact
    # them. Resolved for the *recipient*, not the officer sending it.
    candidate_view = resolve_result_view(
        test,
        template,
        await _org_training_config(db, current_user.organization_id),
        is_officer=False,
        user_id=str(test.candidate_id),
        named_viewer_ids=set(),
        user_position_slugs=set(),
    )
    _ensure_disclosure_allows_email(candidate_view)

    # Build section summaries
    sections_html = ""
    template_sections = scored_against.sections or [] if scored_against else []
    section_results = redact_test_for_view(
        {"notes": test.notes, "section_results": test.section_results or []},
        candidate_view,
    )["section_results"]
    for si, section_def in enumerate(template_sections):
        if not isinstance(section_def, dict):
            continue
        section_name = section_def.get("name", f"Section {si + 1}")
        # The grader's own matching: by id first, by name only for a result
        # that carries no id. "Id or name, first hit" mailed a failed critical
        # step as its passed namesake's PASS (app-review CS6-1).
        sr = _find_section_result(section_results, si, section_def)

        criteria_html = ""
        for ci, criterion in enumerate(section_def.get("criteria", [])):
            if not isinstance(criterion, dict):
                continue
            c_type = criterion.get("type", "")
            if c_type == "statement":
                continue

            label = criterion.get("label", "")
            cr = _find_criterion_result(sr, si, ci, criterion)

            if cr and cr.get("waived"):
                badge = "Not observed"
            elif cr:
                passed = cr.get("passed")
                if c_type == "score":
                    score = cr.get("score")
                    max_score = criterion.get("max_score")
                    if score is None:
                        badge = "—"
                    elif max_score:
                        badge = (
                            f"{_format_points(score)}/{_format_points(max_score)} pts"
                        )
                    else:
                        badge = f"{_format_points(score)} pts"
                elif passed is True:
                    badge = "PASS"
                elif passed is False:
                    badge = "FAIL"
                else:
                    badge = "—"
            else:
                badge = "—"

            criteria_html += (
                f'<tr><td style="padding:4px 8px;border-bottom:1px solid #eee;">'
                f"{html.escape(str(label))}</td>"
                f'<td style="padding:4px 8px;border-bottom:1px solid #eee;'
                f'text-align:center;font-weight:bold;">{badge}</td></tr>'
            )

        if criteria_html:
            sections_html += (
                f'<h3 style="margin:16px 0 8px;">{html.escape(str(section_name))}</h3>'
                f'<table style="width:100%;border-collapse:collapse;">'
                f"{criteria_html}</table>"
            )

    from app.services.email_service import EmailService, wrap_email_body
    from app.services.email_theme import ACCENT_AMBER, fact, facts

    html_body = wrap_email_body(
        org,
        f"Skills Test Results — {test_type}",
        facts(
            [
                [fact("Template", html.escape(str(template_name)))],
                [
                    fact("Candidate", html.escape(str(candidate_name))),
                    fact("Examiner", html.escape(str(examiner_name))),
                ],
                [fact("Result", result_text), fact("Score", score_text)],
            ]
        )
        + sections_html
        + '<p class="fineprint">'
        + (
            "This was a practice attempt and is not part of official records."
            if test.is_practice
            else "This is an official evaluation record."
        )
        + "</p>",
        header_color=ACCENT_AMBER,
        chip="Practice attempt" if test.is_practice else "Skills test",
    )

    email_service = EmailService(organization=org)
    subject = f"Skills Test Results: {template_name} ({test_type})"

    try:
        success, failure = await email_service.send_email(
            to_emails=[candidate.email],
            subject=subject,
            html_body=html_body,
            db=db,
            # "evaluation" marks it sensitive in the Recipients report
            # (recipient_report_service._SENSITIVE_WORDS): a candidate's
            # result is training data a settings-only reader must not see.
            template_type="skills_evaluation_results",
            sent_by=str(current_user.id),
        )
    except Exception as e:
        # SEC4-1: never hand the transport's own exception text back. An SMTP
        # failure raises with the provider's response and the configured host
        # in it (``[Errno -2] Name or service not known: 'smtp.internal...'``,
        # ``(535, b'5.7.8 Username and Password not accepted')``), which is
        # mail-infrastructure detail the caller has no business seeing.
        # safe_error_detail logs the real error and returns the fallback.
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=safe_error_detail(e, fallback="Failed to send email"),
        ) from e

    # The request's session commits only on success, so the FAILED
    # message-history row would roll back with the error below.
    await db.commit()

    if failure > 0:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to deliver email to candidate",
        )

    return {"message": f"Results emailed to {candidate.email}"}


# ============================================
# Export
# ============================================


def _csv_bool(value: object) -> str:
    return "Yes" if value else "No"


def _csv_points(value: object) -> str:
    """A signed point movement, or blank when the step moved nothing.

    Blank rather than "0" so an export reader can see at a glance which steps
    are in the point pool at all — a sheet where most steps are recorded-only
    would otherwise be a column of zeroes with the real figures buried in it.

    Note the leading "+": a bare "1" in a spreadsheet column that also holds
    "-1" reads as a magnitude, not a direction. ``SafeCsvWriter`` neutralizes
    the leading "-" of a negative so Excel cannot read it as a formula.
    """
    if not isinstance(value, (SupportsFloat, str)):
        return ""
    try:
        points = float(value)
    except ValueError:
        return ""
    if points == 0:
        return ""
    trimmed = f"{points:g}"
    return f"+{trimmed}" if points > 0 else trimmed


def _csv_dt(value: object) -> str:
    """An ISO-8601 UTC stamp, or blank.

    Deliberately not localized. Everything is stored as UTC, and an export is
    read months later by an auditor in an unknown timezone — a bare local
    string with no offset is the one format that cannot be checked.

    Which is why the offset has to be *attached*: MySQL hands back naive
    datetimes even for timezone-aware columns (see ``_ensure_utc``), so a plain
    ``isoformat()`` emits ``2026-08-11T09:00:00`` — a stamp this function's own
    header calls UTC and an auditor cannot tell from local time.
    """
    if not value:
        return ""
    if isinstance(value, datetime):
        stamped = _ensure_utc(value)
        return stamped.isoformat() if stamped else ""
    return value.isoformat() if hasattr(value, "isoformat") else str(value)


@router.get("/tests/export/csv")
async def export_tests_csv(
    detail: str = Query(
        "summary",
        description="'summary' for one row per test, 'criteria' for one row per step",
    ),
    status_filter: str | None = Query(None, alias="status"),
    pending_validation: bool = Query(
        False,
        description=(
            "Only completed, unvalidated official results — the officer review "
            "queue. Same predicate as GET /tests."
        ),
    ),
    candidate_id: UUID | None = Query(None),
    template_id: UUID | None = Query(None),
    include_practice: bool = Query(False),
    search: str | None = Query(
        None,
        max_length=100,
        description="Match the template, candidate or examiner name",
    ),
    date_from: date | None = Query(
        None,
        description=(
            "Required. Only tests completed (or, if unfinished, opened) on or "
            "after this date, in the department's timezone"
        ),
    ),
    date_to: date | None = Query(
        None,
        description=(
            "Required. Only tests completed (or, if unfinished, opened) on or "
            f"before this date, in the department's timezone; at most {EXPORT_MAX_SPAN_DAYS} days after "
            "date_from"
        ),
    ),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Export skill test records as CSV, for an audit packet or a training file.

    Officer-only, deliberately. The list endpoint runs a two-pass disclosure
    filter so a member sees only what the policy allows; an export that tried
    to honour the same rules would silently produce a different file for every
    reader, which is the opposite of what an audit hand-off needs. Officers
    already see every result in full, so restricting the route to
    ``training.manage`` makes the file's contents a single, explainable thing.

    ``detail=criteria`` emits one row per evaluated step — what a state or ISO
    reviewer actually asks for — flattened through
    :func:`iter_criterion_rows` so the outcomes match the scorecard exactly.

    Practice attempts are excluded unless asked for: they are never validated,
    credit nothing, and are purged on a retention sweep, so including them by
    default would pad an audit file with runs the department does not consider
    records.

    A date window is required and may span at most ``EXPORT_MAX_SPAN_DAYS``
    (SKT3-2): the file is assembled in memory, so an unfiltered request scaled
    with the department's entire testing history.

    **Authentication required**
    **Requires permission: training.manage**
    """
    import io

    from starlette.responses import StreamingResponse

    from app.services.skills_testing_service import iter_criterion_rows
    from app.utils.csv_export import SafeCsvWriter

    if detail not in ("summary", "criteria"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="detail must be 'summary' or 'criteria'",
        )

    if date_from is None or date_to is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Choose a date range (date_from and date_to) to export",
        )
    if date_to - date_from > timedelta(days=EXPORT_MAX_SPAN_DAYS):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                f"An export can cover at most {EXPORT_MAX_SPAN_DAYS} days; "
                "narrow the date range"
            ),
        )

    query = _apply_test_filters(
        select(SkillTest).where(
            SkillTest.organization_id == current_user.organization_id
        ),
        tz=(
            await resolve_scheduling_timezone(db, current_user.organization_id)
            if date_from or date_to
            else None
        ),
        organization_id=current_user.organization_id,
        status_filter=status_filter,
        candidate_id=candidate_id,
        template_id=template_id,
        include_practice=include_practice,
        pending_validation=pending_validation,
        search=search,
        date_from=date_from,
        date_to=date_to,
    )
    query = query.order_by(SkillTest.completed_at.desc(), SkillTest.created_at.desc())

    tests = (await db.execute(query)).scalars().all()

    user_ids: set[str] = set()
    template_ids: set[str] = set()
    for t in tests:
        user_ids.update(
            i for i in (t.candidate_id, t.examiner_id, t.validated_by, t.voided_by) if i
        )
        template_ids.add(t.template_id)

    users_map: dict[str, User] = {}
    if user_ids:
        users_map = {
            u.id: u
            for u in (await db.execute(select(User).where(User.id.in_(list(user_ids)))))
            .scalars()
            .all()
        }
    templates_map: dict[str, SkillTemplate] = {}
    if template_ids:
        templates_map = {
            tmpl.id: tmpl
            for tmpl in (
                await db.execute(
                    select(SkillTemplate).where(
                        SkillTemplate.id.in_(list(template_ids))
                    )
                )
            )
            .scalars()
            .all()
        }

    def name_of(user_id: str | None) -> str:
        user = users_map.get(user_id) if user_id else None
        return _format_user_name(user) if user else ""

    output = io.StringIO()
    # SafeCsvWriter neutralizes spreadsheet formula injection. Mandatory here
    # rather than defensive: examiner notes, criterion labels and void reasons
    # are all free text a member can influence, and this file is opened in
    # Excel by whoever assembles the audit packet.
    writer = SafeCsvWriter(output)

    if detail == "summary":
        writer.writerow(
            [
                "Test ID",
                "Template",
                "Category",
                "Candidate",
                "Examiner",
                "Status",
                "Result",
                "Score %",
                "Practice",
                "Started (UTC)",
                "Completed (UTC)",
                "Elapsed (s)",
                "Timing Verified",
                "Validated (UTC)",
                "Validated By",
                "Voided (UTC)",
                "Voided By",
                "Void Reason",
                "Notes",
            ]
        )
        for t in tests:
            tmpl = templates_map.get(t.template_id)
            writer.writerow(
                [
                    t.id,
                    tmpl.name if tmpl else "",
                    (tmpl.category or "") if tmpl else "",
                    name_of(t.candidate_id),
                    name_of(t.examiner_id),
                    t.status or "",
                    t.result or "",
                    "" if t.overall_score is None else t.overall_score,
                    _csv_bool(t.is_practice),
                    _csv_dt(t.started_at),
                    _csv_dt(t.completed_at),
                    "" if t.elapsed_seconds is None else t.elapsed_seconds,
                    # A resumed test's clock carried on from the last save, so
                    # the seconds are not a stopwatch reading. An audit packet
                    # that presented them as one would be overstating what the
                    # record can support.
                    _csv_bool(not (t.resume_count or 0)),
                    _csv_dt(t.validated_at),
                    name_of(t.validated_by),
                    _csv_dt(t.voided_at),
                    name_of(t.voided_by),
                    t.void_reason or "",
                    t.notes or "",
                ]
            )
    else:
        writer.writerow(
            [
                "Test ID",
                "Template",
                "Candidate",
                "Examiner",
                "Completed (UTC)",
                "Test Result",
                "Timing Verified",
                "Section #",
                "Section",
                "Step #",
                "Step",
                "Type",
                "Critical",
                "Outcome",
                # What the step moved the point total by, signed. A reviewer
                # reconciling the percentage against the marks needs the
                # deduction as a figure; "Fail" alone does not say whether it
                # cost anything.
                "Points Effect",
                "Score",
                "Max Score",
                "Time (s)",
                "Checklist",
                "Step Notes",
                # The Outcome column already reports "waived"; without the
                # reason beside it an auditor can see a step left the point
                # pool and not why, which is the whole substance of a waiver.
                "Not Observed Reason",
            ]
        )
        for t in tests:
            tmpl = templates_map.get(t.template_id)
            # The frozen snapshot, not the live template: a test is judged
            # against the structure it was created with.
            effective = resolve_test_template(t, tmpl)
            if effective is None:
                continue
            candidate_name = name_of(t.candidate_id)
            examiner_name = name_of(t.examiner_id)
            completed = _csv_dt(t.completed_at)
            # Same judgement as the summary export: a resumed test's clock
            # carried on from the last save, so its recorded seconds are not a
            # stopwatch reading. The per-step file is the one auditors are
            # actually handed, and a time_limit step's Time (s) column read as
            # verified evidence without this.
            timing_verified = _csv_bool(not (t.resume_count or 0))
            for row in iter_criterion_rows(t, effective):
                ticked = row["checklist"]
                writer.writerow(
                    [
                        t.id,
                        tmpl.name if tmpl else "",
                        candidate_name,
                        examiner_name,
                        completed,
                        t.result or "",
                        timing_verified,
                        row["section_index"] + 1,
                        row["section_name"],
                        row["criterion_index"] + 1,
                        row["label"],
                        row["type"],
                        _csv_bool(row["critical"]),
                        row["outcome"],
                        _csv_points(row["points_delta"]),
                        "" if row["score"] is None else row["score"],
                        "" if row["max_score"] is None else row["max_score"],
                        "" if row["time_seconds"] is None else row["time_seconds"],
                        (
                            f"{sum(1 for c in ticked if c)}/{len(ticked)} ticked"
                            if ticked
                            else ""
                        ),
                        row["notes"] or "",
                        row["waive_reason"] or "",
                    ]
                )

    # A bulk read of every member's evaluation results leaving the system is
    # exactly the access an audit trail exists to record.
    await log_audit_event(
        db=db,
        event_type="skill_tests_exported",
        event_category="training",
        severity="info",
        event_data={
            "detail": detail,
            "test_count": len(tests),
            "include_practice": include_practice,
            "candidate_id": str(candidate_id) if candidate_id else None,
            "template_id": str(template_id) if template_id else None,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    output.seek(0)
    return StreamingResponse(
        iter([for_excel(output.getvalue())]),
        media_type="text/csv",
        headers={
            "Content-Disposition": f"attachment; filename=skill_tests_{detail}.csv"
        },
    )


# ============================================
# Summary / Stats
# ============================================


@router.get("/summary", response_model=SkillTestingSummaryResponse)
async def get_testing_summary(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Get overall skills testing summary statistics for the organization.

    Returns counts of templates (total and published), tests (total and
    this month), pass rate, and average score.

    **Authentication required**
    """
    org_id = current_user.organization_id

    # Total templates
    total_templates_result = await db.execute(
        select(func.count(SkillTemplate.id)).where(
            SkillTemplate.organization_id == org_id,
            SkillTemplate.status != "archived",
        )
    )
    total_templates = total_templates_result.scalar() or 0

    # Published templates
    published_templates_result = await db.execute(
        select(func.count(SkillTemplate.id)).where(
            SkillTemplate.organization_id == org_id,
            SkillTemplate.status == "published",
        )
    )
    published_templates = published_templates_result.scalar() or 0

    # Total tests (excluding practice and voided). The pass-rate and average-
    # score queries below filter on status == "completed", which already drops
    # voided rows; these two counts span every status, so they exclude it
    # explicitly — a withdrawn result should not inflate the department's
    # testing volume.
    voided = SkillTestStatus.VOIDED.value
    total_tests_result = await db.execute(
        select(func.count(SkillTest.id)).where(
            SkillTest.organization_id == org_id,
            SkillTest.is_practice.is_(False),
            SkillTest.status != voided,
        )
    )
    total_tests = total_tests_result.scalar() or 0

    # Tests this month (excluding practice and voided). The department's month,
    # not UTC's: from the first of the UTC month, a US department's last
    # evening of a month was counted in the next one (app-review CS8-2).
    tz = await resolve_scheduling_timezone(db, org_id)
    month_start = local_day_start_utc(today_in(tz).replace(day=1), tz)
    tests_this_month_result = await db.execute(
        select(func.count(SkillTest.id)).where(
            SkillTest.organization_id == org_id,
            SkillTest.created_at >= month_start,
            SkillTest.is_practice.is_(False),
            SkillTest.status != voided,
        )
    )
    tests_this_month = tests_this_month_result.scalar() or 0

    # Outcome figures are for officers only (owner decision SKT4-3). Any
    # member may read this summary, and in a small department one validated
    # test is the whole population, so the "average score" is that member's
    # exact score, whatever the test's own disclosure settings say.
    pass_rate = None
    average_score = None
    if _can_manage_tests(current_user):
        # Pass rate (validated non-practice tests only). A member-run result nobody
        # has signed off is a submission, not yet the department's finding — folding
        # it into the pass rate would let the headline number move on evaluations an
        # officer may still reject.
        completed_tests_result = await db.execute(
            select(func.count(SkillTest.id)).where(
                SkillTest.organization_id == org_id,
                SkillTest.status == "completed",
                SkillTest.validated_at.isnot(None),
                SkillTest.is_practice.is_(False),
            )
        )
        completed_count = completed_tests_result.scalar() or 0

        if completed_count > 0:
            passed_tests_result = await db.execute(
                select(func.count(SkillTest.id)).where(
                    SkillTest.organization_id == org_id,
                    SkillTest.status == "completed",
                    SkillTest.validated_at.isnot(None),
                    SkillTest.result == "pass",
                    SkillTest.is_practice.is_(False),
                )
            )
            passed_count = passed_tests_result.scalar() or 0
            pass_rate = round((passed_count / completed_count) * 100, 1)

        # Average score (validated non-practice tests with scores)
        avg_score_result = await db.execute(
            select(func.avg(SkillTest.overall_score)).where(
                SkillTest.organization_id == org_id,
                SkillTest.status == "completed",
                SkillTest.validated_at.isnot(None),
                SkillTest.overall_score.isnot(None),
                SkillTest.is_practice.is_(False),
            )
        )
        avg_score_raw = avg_score_result.scalar()
        average_score = (
            round(float(avg_score_raw), 1) if avg_score_raw is not None else None
        )

    # Review queue depth. Only meaningful to someone who can act on it, and it
    # is an org-wide count — a member would learn how many other people's
    # evaluations are outstanding, which is not theirs to see.
    pending_validation_count = 0
    if _can_manage_tests(current_user):
        pending_validation_result = await db.execute(
            select(func.count(SkillTest.id)).where(*pending_validation_criteria(org_id))
        )
        pending_validation_count = pending_validation_result.scalar() or 0

    return SkillTestingSummaryResponse(
        total_templates=total_templates,
        published_templates=published_templates,
        total_tests=total_tests,
        tests_this_month=tests_this_month,
        pass_rate=pass_rate,
        average_score=average_score,
        pending_validation=pending_validation_count,
    )


# ============================================
# Helper Functions
# ============================================


def _format_user_name(user: User) -> str:
    """Format a user's display name."""
    if user.last_name and user.first_name:
        return f"{user.first_name} {user.last_name}"
    return user.first_name or user.last_name or user.username or "Unknown"


async def _validate_requirement_link(
    db: AsyncSession, requirement_id, organization_id
) -> str | None:
    """Ensure an optional requirement link points to a real requirement in the
    org. Returns the id as a string, or None when unset."""
    if requirement_id is None:
        return None
    from app.models.training import TrainingRequirement

    result = await db.execute(
        select(TrainingRequirement).where(
            TrainingRequirement.id == str(requirement_id),
            TrainingRequirement.organization_id == str(organization_id),
        )
    )
    if not result.scalar_one_or_none():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Linked training requirement not found",
        )
    return str(requirement_id)


class _TestOfficers(TypedDict):
    voider: User | None
    validator: User | None
    returner: User | None


async def _test_officers(db: AsyncSession, test: SkillTest) -> _TestOfficers:
    """Who voided, validated and returned this test, for the response's names."""
    ids = (test.voided_by, test.validated_by, test.returned_by)
    wanted = {str(i) for i in ids if i}
    people: dict[str, User] = {}
    if wanted:
        rows = await db.execute(
            select(User)
            .where(User.id.in_(wanted))
            .where(User.organization_id == str(test.organization_id))
        )
        people = {str(u.id): u for u in rows.scalars().all()}
    voider, validator, returner = (people.get(str(i)) if i else None for i in ids)
    return _TestOfficers(voider=voider, validator=validator, returner=returner)


def _build_test_response(
    test: SkillTest,
    template: SkillTemplate | None,
    candidate: User | None,
    examiner: User | None,
    voider: User | None = None,
    view: str = ResultDisclosure.FULL.value,
    validator: User | None = None,
    org_config: object | None = None,
    returner: User | None = None,
) -> SkillTestResponse:
    """Build a SkillTestResponse with denormalized names and template structure.

    ``view`` is the caller's resolved disclosure tier. Redaction happens here,
    at the single point every read path funnels through, rather than at each
    endpoint — a new endpoint that forgets to redact is a leak, and this way
    there is nothing to forget.

    ``org_config`` is the department's training config, needed only to resolve
    the effective disclosure policy. Passing None resolves against the test and
    template alone, which is correct wherever the department has set no default
    and harmless elsewhere — the field is advisory UI copy, never a gate.
    """
    # The structure the client renders the scorecard from must be the one this
    # test was taken under — the live template may have been edited since, and
    # criterion identity is positional.
    scored_against = resolve_test_template(test, template)
    effective_disclosure, effective_release = resolve_disclosure_policy(
        test, template, org_config
    )

    response = SkillTestResponse(
        id=test.id,
        organization_id=test.organization_id,
        template_id=test.template_id,
        candidate_id=test.candidate_id,
        examiner_id=test.examiner_id,
        requirement_id=test.requirement_id,
        status=test.status,
        result=test.result,
        is_practice=test.is_practice or False,
        version=test.version or 1,
        section_results=test.section_results,
        overall_score=test.overall_score,
        elapsed_seconds=test.elapsed_seconds,
        notes=test.notes,
        started_at=_ensure_utc(test.started_at),
        completed_at=_ensure_utc(test.completed_at),
        created_at=_ensure_utc(test.created_at),
        updated_at=_ensure_utc(test.updated_at),
        result_disclosure=test.result_disclosure,
        result_release=test.result_release,
        effective_result_disclosure=effective_disclosure,
        effective_result_release=effective_release,
        result_viewer_positions=test.result_viewer_positions,
        released_at=_ensure_utc(test.released_at),
        released_by=test.released_by,
        voided_at=_ensure_utc(test.voided_at),
        voided_by=test.voided_by,
        void_reason=test.void_reason,
        returned_at=_ensure_utc(test.returned_at),
        returned_by=test.returned_by,
        returned_by_name=_format_user_name(returner) if returner else None,
        return_reason=test.return_reason,
        return_count=test.return_count or 0,
        resume_count=test.resume_count or 0,
        timing_verified=not (test.resume_count or 0),
        validated_at=_ensure_utc(test.validated_at),
        validated_by=test.validated_by,
        pending_validation=is_pending_validation(test),
        template_name=template.name if template else None,
        candidate_name=_format_user_name(candidate) if candidate else None,
        examiner_name=_format_user_name(examiner) if examiner else None,
        voided_by_name=_format_user_name(voider) if voider else None,
        validated_by_name=_format_user_name(validator) if validator else None,
        template_sections=scored_against.sections if scored_against else None,
        template_time_limit_seconds=(
            scored_against.time_limit_seconds if scored_against else None
        ),
        # What the grader applies (build_score_breakdown reads it through
        # bool()), so a snapshot holding null reads as off here too.
        template_require_all_critical=(
            bool(getattr(scored_against, "require_all_critical", False))
            if scored_against
            else None
        ),
        template_score_pass_fail_criteria=(
            bool(getattr(scored_against, "score_pass_fail_criteria", False))
            if scored_against
            else None
        ),
        # Only a finished test has arithmetic worth explaining. A breakdown of a
        # half-scored sheet would report every step the examiner has not reached
        # yet as points not earned.
        score_breakdown=(
            build_score_breakdown(test, scored_against)
            if scored_against and test.status in _SCORED_TEST_STATUSES
            else None
        ),
    )

    if view == ResultDisclosure.FULL.value:
        return response
    return SkillTestResponse(**redact_test_for_view(response.model_dump(), view))
