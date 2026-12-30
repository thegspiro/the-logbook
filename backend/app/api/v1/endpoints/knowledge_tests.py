"""
Online knowledge tests: authoring, delivery, grading, review and retakes.

Officers (``training.manage``) write a test, its questions and scenarios (or
draw from reusable banks in ``knowledge_test_library``), set its draw rules,
link it to requirements, and publish it; any member may then sit a published
test. The server draws the paper, keeps the answers to itself until the
attempt is submitted, and grades it. An attempt with an answer an officer must
grade (open-ended text, an uploaded file, or an answer the author asked to
review) waits in ``pending_review`` until an officer grades it and finalizes.

A final grade is recorded on each of the member's linked ``knowledge_test``
requirements through ``TrainingProgramService.update_requirement_progress`` —
the same path an officer's typed-in score takes, so ``passing_score`` and
``max_attempts`` hold the same way for both.
"""

import copy
import random
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any, Iterable, Optional, Sequence
from uuid import UUID

from fastapi import (
    APIRouter,
    Depends,
    File,
    Header,
    HTTPException,
    Query,
    UploadFile,
    status,
)
from loguru import logger
from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import (
    AtStation,
    get_current_user,
    require_permission,
    user_has_permission,
)
from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.utils import safe_error_detail
from app.models.knowledge_test import (
    KnowledgeAttemptStatus,
    KnowledgeQuestionBank,
    KnowledgeTest,
    KnowledgeTestAttempt,
    KnowledgeTestAttemptRequirement,
    KnowledgeTestBankLink,
    KnowledgeTestDrawRule,
    KnowledgeTestEvidence,
    KnowledgeTestEvidenceReservation,
    KnowledgeTestQuestion,
    KnowledgeTestRequirementLink,
    KnowledgeTestRetakeUnlock,
    KnowledgeTestScenario,
    KnowledgeTestStatus,
    KnowledgeTopicCategory,
)
from app.models.training import (
    EnrollmentStatus,
    ProgramEnrollment,
    ProgramMilestone,
    ProgramMilestoneItem,
    ProgramRequirement,
    RequirementProgress,
    RequirementProgressStatus,
    RequirementType,
    TrainingProgram,
    TrainingRequirement,
)
from app.models.user import User
from app.schemas.knowledge_test import (
    MAX_QUESTIONS_PER_TEST,
    AnswersUpdate,
    AttemptLeave,
    AttemptResponse,
    AttemptReturn,
    AttemptReview,
    AttemptSummary,
    DrawRuleResponse,
    DrawRuleWrite,
    EvidenceFile,
    KnowledgeTestCreate,
    KnowledgeTestDetail,
    KnowledgeTestResponse,
    KnowledgeTestUpdate,
    KnowledgeTestUsage,
    LinkedRef,
    QuestionAdmin,
    QuestionDelivered,
    QuestionReviewed,
    QuestionWrite,
    RetakeStatus,
    RetakeUnlockCreate,
    RetakeUnlockResponse,
    ReviewQueueItem,
    ScenarioAdmin,
    ScenarioWrite,
    UsageProgram,
)
from app.services import file_storage_service as file_storage
from app.services.file_storage_service import FileRules, FileStorageService, StorageArea
from app.services.knowledge_test_draw import (
    DrawError,
    Rule,
    build_units,
    check_drawable,
    draw_units,
)
from app.services.knowledge_test_grading import (
    apply_officer_grade,
    grade_attempt,
    grade_question,
    pending_count,
    score_percent,
    totals,
)
from app.services.knowledge_test_questions import (
    AnswerError,
    admin_view,
    answer_key,
    clean_answer,
    delivered,
    question_fields,
    snapshot_entry,
)
from app.services.program_milestones import process_user as process_milestones_for_user
from app.utils.counted import counted
from app.utils.model_updates import apply_updates
from app.utils.org_locks import KNOWLEDGE_TEST_EVIDENCE, lock_organization_scope
from app.utils.safe_formula import FormulaError

router = APIRouter()

DEFAULT_PASSING_SCORE = 70.0
# A submission that left the browser just before the clock ran out still
# arrives a moment after it; this much lateness is the network, not cheating.
ANSWER_GRACE_SECONDS = 30
LIST_MAX = 200
# Leaves kept per attempt; only a test with no leave limit can pass a few.
LEAVES_MAX = 500

_SATISFIED = (
    RequirementProgressStatus.COMPLETED,
    RequirementProgressStatus.VERIFIED,
    RequirementProgressStatus.WAIVED,
)
_CLOSED = (
    KnowledgeAttemptStatus.SUBMITTED.value,
    KnowledgeAttemptStatus.PENDING_REVIEW.value,
)

# What a file-upload answer may be, by the kinds an author allows. Bounded
# under MAX_REQUEST_BODY_SIZE (60 MB) so the proxy never cuts a video off.
EVIDENCE_MAX_BYTES = 50 * 1024 * 1024
# What one attempt, and one department's attempts together, may store.
EVIDENCE_ATTEMPT_BUDGET = 250 * 1024 * 1024
EVIDENCE_ORG_BUDGET = 50 * 1024 * 1024 * 1024
# A reservation older than this is from an upload that died mid-store.
EVIDENCE_RESERVATION_TTL = timedelta(hours=1)
_EVIDENCE_TYPES: dict[str, dict[str, str]] = {
    "image": {
        "image/jpeg": ".jpg",
        "image/png": ".png",
        "image/webp": ".webp",
        "image/heic": ".heic",
        "image/heif": ".heif",
    },
    "video": {
        "video/mp4": ".mp4",
        "video/webm": ".webm",
        "video/quicktime": ".mov",
    },
    "document": {"application/pdf": ".pdf"},
}
_KIND_WORDS = {"image": "an image", "video": "a video", "document": "a PDF"}


def evidence_rules(kinds: Iterable[str]) -> FileRules:
    allowed: dict[str, str] = {}
    words = []
    for kind in kinds:
        allowed.update(_EVIDENCE_TYPES.get(kind, {}))
        words.append(_KIND_WORDS.get(kind, kind))
    return FileRules(
        allowed_types=allowed,
        max_bytes=EVIDENCE_MAX_BYTES,
        description=" or ".join(words) or "a file",
    )


def _now() -> datetime:
    return datetime.now(timezone.utc)


async def _evidence_bytes(db: AsyncSession, org_id: str, *filters: Any) -> int:
    """Bytes stored and reserved, read locked so the latest commits count."""
    cutoff = _now() - EVIDENCE_RESERVATION_TTL
    stored = (
        await db.execute(
            select(func.coalesce(func.sum(KnowledgeTestEvidence.file_size), 0))
            .where(KnowledgeTestEvidence.organization_id == org_id)
            .where(*[f(KnowledgeTestEvidence) for f in filters])
            .with_for_update(read=True)
        )
    ).scalar_one()
    held = (
        await db.execute(
            select(
                func.coalesce(func.sum(KnowledgeTestEvidenceReservation.file_size), 0)
            )
            .where(KnowledgeTestEvidenceReservation.organization_id == org_id)
            .where(KnowledgeTestEvidenceReservation.created_at > cutoff)
            .where(*[f(KnowledgeTestEvidenceReservation) for f in filters])
            .with_for_update(read=True)
        )
    ).scalar_one()
    return int(stored) + int(held)


async def reserve_evidence_bytes(
    db: AsyncSession, org_id: str, attempt_id: str, size: int
) -> str:
    """Hold *size* bytes against the attempt's and the department's evidence
    budgets before the file is stored; 413 when either would be passed.

    Serialized per department, so two uploads to different attempts cannot
    both take the last of the department's room. Commits.
    """
    await lock_organization_scope(db, org_id, KNOWLEDGE_TEST_EVIDENCE)
    on_attempt = await _evidence_bytes(
        db, org_id, lambda model: model.attempt_id == attempt_id
    )
    if on_attempt + size > EVIDENCE_ATTEMPT_BUDGET:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail="This attempt has no room left for more files",
        )
    if await _evidence_bytes(db, org_id) + size > EVIDENCE_ORG_BUDGET:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail="The department's storage for test evidence is full",
        )
    reservation = KnowledgeTestEvidenceReservation(
        organization_id=org_id, attempt_id=attempt_id, file_size=size, created_at=_now()
    )
    db.add(reservation)
    await db.commit()
    return reservation.id


async def _release_reservation(
    db: AsyncSession, org_id: str, reservation_id: str
) -> None:
    await db.rollback()
    await db.execute(
        delete(KnowledgeTestEvidenceReservation)
        .where(KnowledgeTestEvidenceReservation.id == reservation_id)
        .where(KnowledgeTestEvidenceReservation.organization_id == org_id)
    )
    await db.commit()


def _utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def _is_officer(user: User, at_station: bool = False) -> bool:
    """SEC: an officer's view carries the answers, so at a shared station, which
    can be left signed in, an officer is answered as any other member."""
    return not at_station and user_has_permission(user, "training.manage")


def _bad(detail: str) -> HTTPException:
    return HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=detail)


def _conflict(detail: str) -> HTTPException:
    return HTTPException(status_code=status.HTTP_409_CONFLICT, detail=detail)


def _not_found(what: str) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_404_NOT_FOUND, detail=f"{what} not found"
    )


async def _get_test(
    db: AsyncSession,
    test_id: UUID | str,
    user: User,
    *,
    for_update: bool = False,
    at_station: bool = False,
) -> KnowledgeTest:
    """The test, org-scoped. A member sees only a published one (404 otherwise)."""
    query = (
        select(KnowledgeTest)
        .where(KnowledgeTest.id == str(test_id))
        .where(KnowledgeTest.organization_id == str(user.organization_id))
    )
    if for_update:
        query = query.with_for_update()
    test: KnowledgeTest | None = (await db.execute(query)).scalar_one_or_none()
    if test is None or (
        not _is_officer(user, at_station)
        and test.status != KnowledgeTestStatus.PUBLISHED.value
    ):
        raise _not_found("Knowledge test")
    return test


# ---------------------------------------------------------------- references


async def validate_requirements(
    db: AsyncSession, requirement_ids: Sequence[UUID | str], org_id: str
) -> list[str]:
    """SEC (XC-1): each linked requirement must be this department's, and a
    knowledge test — a pass completes it, so linking any other kind would let
    a quiz satisfy, say, an hours requirement."""
    ids = list(dict.fromkeys(str(r) for r in requirement_ids))
    if not ids:
        return []
    found = {
        r.id: r
        for r in (
            await db.execute(
                select(TrainingRequirement)
                .where(TrainingRequirement.id.in_(ids))
                .where(TrainingRequirement.organization_id == str(org_id))
            )
        )
        .scalars()
        .all()
    }
    for rid in ids:
        requirement = found.get(rid)
        if requirement is None:
            raise _bad("Requirement not found")
        if requirement.requirement_type != RequirementType.KNOWLEDGE_TEST:
            raise _bad("Only a knowledge-test requirement can be linked to a test")
    return ids


async def validate_banks(
    db: AsyncSession, bank_ids: Sequence[UUID | str], org_id: str
) -> list[str]:
    ids = list(dict.fromkeys(str(b) for b in bank_ids))
    if not ids:
        return []
    found = set(
        (
            await db.execute(
                select(KnowledgeQuestionBank.id)
                .where(KnowledgeQuestionBank.id.in_(ids))
                .where(KnowledgeQuestionBank.organization_id == str(org_id))
            )
        )
        .scalars()
        .all()
    )
    if any(b not in found for b in ids):
        raise _bad("Question bank not found")
    return ids


async def validate_category(
    db: AsyncSession, category_id: UUID | str | None, org_id: str
) -> Optional[str]:
    if category_id is None:
        return None
    found = (
        await db.execute(
            select(KnowledgeTopicCategory.id)
            .where(KnowledgeTopicCategory.id == str(category_id))
            .where(KnowledgeTopicCategory.organization_id == str(org_id))
        )
    ).scalar_one_or_none()
    if found is None:
        raise _bad("Topic category not found")
    return str(found)


async def _validate_rules(
    db: AsyncSession,
    rules: Sequence[DrawRuleWrite],
    org_id: str,
    bank_ids: Sequence[str],
) -> list[dict]:
    out = []
    for i, rule in enumerate(rules):
        bank_id = str(rule.bank_id) if rule.bank_id else None
        if bank_id and bank_id not in bank_ids:
            raise _bad("A draw rule names a bank the test does not draw from")
        out.append(
            {
                "bank_id": bank_id,
                "category_id": await validate_category(db, rule.category_id, org_id),
                "question_type": rule.question_type,
                "count": rule.count,
                "sort_order": i,
            }
        )
    return out


async def _requirements_by_test(
    db: AsyncSession, test_ids: Sequence[str], org_id: str
) -> dict[str, list[TrainingRequirement]]:
    if not test_ids:
        return {}
    rows = (
        await db.execute(
            select(KnowledgeTestRequirementLink.test_id, TrainingRequirement)
            .join(
                TrainingRequirement,
                TrainingRequirement.id == KnowledgeTestRequirementLink.requirement_id,
            )
            .where(KnowledgeTestRequirementLink.test_id.in_(list(test_ids)))
            .where(KnowledgeTestRequirementLink.organization_id == org_id)
            .where(TrainingRequirement.organization_id == org_id)
            .order_by(KnowledgeTestRequirementLink.sort_order, TrainingRequirement.id)
        )
    ).all()
    out: dict[str, list[TrainingRequirement]] = {}
    for test_id, requirement in rows:
        out.setdefault(test_id, []).append(requirement)
    return out


async def _banks_by_test(
    db: AsyncSession, test_ids: Sequence[str], org_id: str
) -> dict[str, list[KnowledgeQuestionBank]]:
    if not test_ids:
        return {}
    rows = (
        await db.execute(
            select(KnowledgeTestBankLink.test_id, KnowledgeQuestionBank)
            .join(
                KnowledgeQuestionBank,
                KnowledgeQuestionBank.id == KnowledgeTestBankLink.bank_id,
            )
            .where(KnowledgeTestBankLink.test_id.in_(list(test_ids)))
            .where(KnowledgeTestBankLink.organization_id == org_id)
            .where(KnowledgeQuestionBank.organization_id == org_id)
            .order_by(KnowledgeTestBankLink.sort_order, KnowledgeQuestionBank.id)
        )
    ).all()
    out: dict[str, list[KnowledgeQuestionBank]] = {}
    for test_id, bank in rows:
        out.setdefault(test_id, []).append(bank)
    return out


async def _draw_rules(
    db: AsyncSession, test: KnowledgeTest
) -> list[KnowledgeTestDrawRule]:
    return list(
        (
            await db.execute(
                select(KnowledgeTestDrawRule)
                .where(KnowledgeTestDrawRule.test_id == test.id)
                .where(KnowledgeTestDrawRule.organization_id == test.organization_id)
                .order_by(KnowledgeTestDrawRule.sort_order, KnowledgeTestDrawRule.id)
            )
        )
        .scalars()
        .all()
    )


def _requirement_passing(
    test: KnowledgeTest, requirement: TrainingRequirement, attempt: KnowledgeTestAttempt
) -> float:
    """The mark an attempt must reach to complete one linked requirement: the
    test's own, else the requirement's, else the attempt's."""
    if test.passing_score is not None:
        return float(test.passing_score)
    if requirement.passing_score is not None:
        return float(requirement.passing_score)
    return float(attempt.passing_score)


def _effective_passing(
    test: KnowledgeTest, requirements: Sequence[TrainingRequirement]
) -> float:
    """The test's own threshold, else its first linked requirement's that has
    one, else 70.

    The requirement's own threshold is what an officer-entered score is graded
    against, so a test without one grades the same way.
    """
    if test.passing_score is not None:
        return float(test.passing_score)
    for requirement in requirements:
        if requirement.passing_score is not None:
            return float(requirement.passing_score)
    return DEFAULT_PASSING_SCORE


# ---------------------------------------------------------------- sources


async def _sources(
    db: AsyncSession, test: KnowledgeTest
) -> tuple[list[KnowledgeTestQuestion], dict[str, KnowledgeTestScenario]]:
    """Every active question a paper can be drawn from, in authored order:
    the test's own, then each linked active bank's. And the active scenarios
    among them."""
    org_id = test.organization_id
    banks = [
        b
        for b in (await _banks_by_test(db, [test.id], org_id)).get(test.id, [])
        if b.active
    ]
    bank_order = {b.id: i for i, b in enumerate(banks)}
    owner = KnowledgeTestQuestion.test_id == test.id
    if bank_order:
        owner = owner | KnowledgeTestQuestion.bank_id.in_(list(bank_order))
    questions = list(
        (
            await db.execute(
                select(KnowledgeTestQuestion)
                .where(owner)
                .where(KnowledgeTestQuestion.organization_id == org_id)
                .where(KnowledgeTestQuestion.active.is_(True))
            )
        )
        .scalars()
        .all()
    )
    questions.sort(
        key=lambda q: (
            -1 if q.test_id else bank_order.get(q.bank_id or "", 0),
            q.sort_order or 0,
            q.id,
        )
    )
    scenario_owner = KnowledgeTestScenario.test_id == test.id
    if bank_order:
        scenario_owner = scenario_owner | KnowledgeTestScenario.bank_id.in_(
            list(bank_order)
        )
    scenarios = {
        s.id: s
        for s in (
            await db.execute(
                select(KnowledgeTestScenario)
                .where(scenario_owner)
                .where(KnowledgeTestScenario.organization_id == org_id)
                .where(KnowledgeTestScenario.active.is_(True))
            )
        )
        .scalars()
        .all()
    }
    return questions, scenarios


def _rules(rows: Sequence[KnowledgeTestDrawRule]) -> list[Rule]:
    return [
        Rule(
            count=r.count,
            bank_id=r.bank_id,
            category_id=r.category_id,
            question_type=r.question_type,
        )
        for r in rows
    ]


async def assert_publishable(db: AsyncSession, test: KnowledgeTest) -> None:
    """409 unless a paper can be drawn under the test's current settings."""
    questions, scenarios = await _sources(db, test)
    try:
        check_drawable(
            build_units(questions, scenarios),
            _rules(await _draw_rules(db, test)),
            test.question_count,
            max_questions=MAX_QUESTIONS_PER_TEST,
        )
    except DrawError as e:
        raise _conflict(str(e)) from None


async def lock_published_tests(db: AsyncSession, org_id: str, bank_id: str) -> None:
    """Lock the published tests drawing from a bank, in a fresh transaction.

    Two officers retiring two banks of one test would each check the test
    without the other's change. The commit ends the request's earlier reads,
    so once the lock is granted the recheck sees whatever the other committed.
    """
    await db.commit()
    await db.execute(
        select(KnowledgeTest.id)
        .join(KnowledgeTestBankLink, KnowledgeTestBankLink.test_id == KnowledgeTest.id)
        .where(KnowledgeTestBankLink.bank_id == bank_id)
        .where(KnowledgeTestBankLink.organization_id == org_id)
        .where(KnowledgeTest.organization_id == org_id)
        .where(KnowledgeTest.status == KnowledgeTestStatus.PUBLISHED.value)
        .order_by(KnowledgeTest.id)
        .with_for_update()
    )


async def recheck_published_tests(
    db: AsyncSession, org_id: str, *, bank_id: str
) -> None:
    """409 if a change to a bank leaves a published test unable to draw."""
    tests = (
        (
            await db.execute(
                select(KnowledgeTest)
                .join(
                    KnowledgeTestBankLink,
                    KnowledgeTestBankLink.test_id == KnowledgeTest.id,
                )
                .where(KnowledgeTestBankLink.bank_id == bank_id)
                .where(KnowledgeTest.organization_id == org_id)
                .where(KnowledgeTest.status == KnowledgeTestStatus.PUBLISHED.value)
            )
        )
        .scalars()
        .all()
    )
    for test in tests:
        try:
            await assert_publishable(db, test)
        except HTTPException as e:
            raise _conflict(f'Published test "{test.name}": {e.detail}') from None


async def _draw_snapshot(db: AsyncSession, test: KnowledgeTest) -> list[dict]:
    """Draw and freeze the paper for one attempt."""
    questions, scenarios = await _sources(db, test)
    rng = random.Random(secrets.randbits(64))
    try:
        units = draw_units(
            build_units(questions, scenarios),
            rules=_rules(await _draw_rules(db, test)),
            question_count=test.question_count,
            shuffle=bool(test.shuffle_questions),
            rng=rng,
        )
        snapshot = [
            snapshot_entry(
                q,
                scenario=unit.scenario,
                default_scoring_mode=test.scoring_mode,
                rng=rng,
                shuffle=bool(test.shuffle_questions),
            )
            for unit in units
            for q in unit.questions
        ]
    except (DrawError, FormulaError) as e:
        raise _conflict(str(e)) from None
    if not snapshot:
        raise _conflict("This test has no questions yet")
    return snapshot


# ---------------------------------------------------------------- responses


def scenario_admin(s: KnowledgeTestScenario, question_ids: list[str]) -> ScenarioAdmin:
    return ScenarioAdmin(
        id=s.id,
        test_id=s.test_id,
        bank_id=s.bank_id,
        title=s.title,
        narrative=s.narrative,
        image_url=s.image_url,
        category_id=s.category_id,
        locked_progression=bool(s.locked_progression),
        sort_order=s.sort_order or 0,
        active=bool(s.active),
        question_ids=question_ids,
    )


async def owned_content(
    db: AsyncSession,
    org_id: str,
    *,
    test_id: str | None = None,
    bank_id: str | None = None,
) -> tuple[list[QuestionAdmin], list[ScenarioAdmin]]:
    """A test's or a bank's own questions and scenarios, officer view."""
    q_owner = (
        KnowledgeTestQuestion.test_id == test_id
        if test_id
        else KnowledgeTestQuestion.bank_id == bank_id
    )
    s_owner = (
        KnowledgeTestScenario.test_id == test_id
        if test_id
        else KnowledgeTestScenario.bank_id == bank_id
    )
    questions = list(
        (
            await db.execute(
                select(KnowledgeTestQuestion)
                .where(q_owner)
                .where(KnowledgeTestQuestion.organization_id == org_id)
                .order_by(KnowledgeTestQuestion.sort_order, KnowledgeTestQuestion.id)
            )
        )
        .scalars()
        .all()
    )
    scenarios = list(
        (
            await db.execute(
                select(KnowledgeTestScenario)
                .where(s_owner)
                .where(KnowledgeTestScenario.organization_id == org_id)
                .order_by(KnowledgeTestScenario.sort_order, KnowledgeTestScenario.id)
            )
        )
        .scalars()
        .all()
    )
    members: dict[str, list[KnowledgeTestQuestion]] = {}
    for q in questions:
        if q.scenario_id:
            members.setdefault(q.scenario_id, []).append(q)
    return (
        [QuestionAdmin(**admin_view(q)) for q in questions],
        [
            scenario_admin(
                s,
                [
                    q.id
                    for q in sorted(
                        members.get(s.id, []),
                        key=lambda q: (q.scenario_position or 0, q.sort_order or 0),
                    )
                ],
            )
            for s in scenarios
        ],
    )


def _summary(attempt: KnowledgeTestAttempt, name: str | None = None) -> AttemptSummary:
    leaves = attempt.leaves or []
    return AttemptSummary(
        id=attempt.id,
        test_id=attempt.test_id,
        user_id=attempt.user_id,
        user_name=name,
        status=attempt.status,
        attempt_number=attempt.attempt_number or 1,
        started_at=attempt.started_at,
        expires_at=attempt.expires_at,
        submitted_at=attempt.submitted_at,
        score=attempt.score,
        passed=attempt.passed,
        credited=bool(attempt.credited),
        credit_note=attempt.credit_note,
        reviewed_at=attempt.reviewed_at,
        leave_count=len(leaves),
        away_seconds=sum(int(leave["seconds"] or 0) for leave in leaves),
        leave_limit=attempt.leave_limit,
        ended_by_leaving=bool(attempt.ended_by_leaving),
    )


def _open_leave(attempt: KnowledgeTestAttempt) -> dict[str, Any] | None:
    """The leave the member has not come back from, if they are away."""
    if not attempt.leaves or attempt.leaves[-1]["seconds"] is not None:
        return None
    return attempt.leaves[-1]


def _end_leave(attempt: KnowledgeTestAttempt, at: datetime) -> None:
    """Record how long the member was away, up to *at*."""
    leave = _open_leave(attempt)
    if leave is None:
        return
    left_at = datetime.fromisoformat(leave["left_at"])
    seconds = max(0, int((at - left_at).total_seconds()))
    # A new list: a plain JSON column does not see a change made in place.
    attempt.leaves = [*(attempt.leaves or [])[:-1], {**leave, "seconds": seconds}]


async def attempt_history(
    db: AsyncSession, test_id: str, org_id: str, user_id: str
) -> list[KnowledgeTestAttempt]:
    """The member's attempts at the test, newest first, read locked.

    Under REPEATABLE READ a plain SELECT answers from the request's first
    snapshot, so an attempt submitted meanwhile would still look open and a
    retake would skip review, unlock and cooldown.
    """
    return list(
        (
            await db.execute(
                select(KnowledgeTestAttempt)
                .where(KnowledgeTestAttempt.test_id == test_id)
                .where(KnowledgeTestAttempt.organization_id == org_id)
                .where(KnowledgeTestAttempt.user_id == user_id)
                .order_by(KnowledgeTestAttempt.started_at.desc())
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        )
        .scalars()
        .all()
    )


def retake_status(
    test: KnowledgeTest,
    attempts: Sequence[KnowledgeTestAttempt],
    unused_unlocks: int,
    now: datetime | None = None,
) -> RetakeStatus:
    """Whether a member may start a new attempt, from their attempts at the
    test (any order) and their unused officer unlocks.

    An open attempt is resumed, never blocked. A retake waits on an officer's
    review of the last attempt, then on the test's retake rules: an unlock
    lifts both the unlock requirement and the cooldown. Requirement attempt
    caps are checked separately when the attempt starts.
    """
    now = now or _now()
    closed = [a for a in attempts if a.status in _CLOSED]
    if any(a.status == KnowledgeAttemptStatus.IN_PROGRESS.value for a in attempts):
        return RetakeStatus(can_start=True)
    if not closed:
        return RetakeStatus(can_start=True)
    if any(a.status == KnowledgeAttemptStatus.PENDING_REVIEW.value for a in closed):
        return RetakeStatus(
            can_start=False, reason="Your last attempt is awaiting an officer's review"
        )
    if unused_unlocks > 0:
        return RetakeStatus(can_start=True)
    if test.retake_requires_unlock:
        return RetakeStatus(
            can_start=False,
            reason="An officer must unlock a retake",
            needs_unlock=True,
        )
    if test.retake_cooldown_hours:
        ends = [_utc(a.submitted_at) or _utc(a.started_at) for a in closed]
        last = max((e for e in ends if e is not None), default=None)
        if last is not None:
            available = last + timedelta(hours=test.retake_cooldown_hours)
            if available > now:
                return RetakeStatus(
                    can_start=False,
                    reason="The retake cooldown has not passed",
                    available_at=available,
                )
    return RetakeStatus(can_start=True)


async def _unused_unlocks(
    db: AsyncSession,
    org_id: str,
    test_ids: Sequence[str],
    user_id: str,
    *,
    for_update: bool = False,
) -> list[KnowledgeTestRetakeUnlock]:
    if not test_ids:
        return []
    query = (
        select(KnowledgeTestRetakeUnlock)
        .where(KnowledgeTestRetakeUnlock.organization_id == org_id)
        .where(KnowledgeTestRetakeUnlock.test_id.in_(list(test_ids)))
        .where(KnowledgeTestRetakeUnlock.user_id == user_id)
        .where(KnowledgeTestRetakeUnlock.used_by_attempt_id.is_(None))
        .order_by(KnowledgeTestRetakeUnlock.created_at, KnowledgeTestRetakeUnlock.id)
    )
    if for_update:
        query = query.with_for_update()
    return list((await db.execute(query)).scalars().all())


def _paper_size(test: KnowledgeTest, rule_counts: int, active: int) -> int:
    """How many questions (drawable units) a sitting asks."""
    if rule_counts:
        return max(rule_counts, test.question_count or 0)
    return min(active, test.question_count or active)


async def _test_responses(
    db: AsyncSession, tests: list[KnowledgeTest], user: User, officer: bool
) -> list[KnowledgeTestResponse]:
    ids = [t.id for t in tests]
    if not ids:
        return []
    org_id = str(user.organization_id)
    banks = await _banks_by_test(db, ids, org_id)
    bank_ids = sorted({b.id for bs in banks.values() for b in bs if b.active})
    own_counts = dict(
        (
            await db.execute(
                select(KnowledgeTestQuestion.test_id, func.count())
                .where(KnowledgeTestQuestion.test_id.in_(ids))
                .where(KnowledgeTestQuestion.organization_id == org_id)
                .where(KnowledgeTestQuestion.active.is_(True))
                .group_by(KnowledgeTestQuestion.test_id)
            )
        ).all()
    )
    bank_counts: dict = {}
    if bank_ids:
        bank_counts = dict(
            (
                await db.execute(
                    select(KnowledgeTestQuestion.bank_id, func.count())
                    .where(KnowledgeTestQuestion.bank_id.in_(bank_ids))
                    .where(KnowledgeTestQuestion.organization_id == org_id)
                    .where(KnowledgeTestQuestion.active.is_(True))
                    .group_by(KnowledgeTestQuestion.bank_id)
                )
            ).all()
        )
    rule_counts = dict(
        (
            await db.execute(
                select(
                    KnowledgeTestDrawRule.test_id, func.sum(KnowledgeTestDrawRule.count)
                )
                .where(KnowledgeTestDrawRule.test_id.in_(ids))
                .where(KnowledgeTestDrawRule.organization_id == org_id)
                .group_by(KnowledgeTestDrawRule.test_id)
            )
        ).all()
    )
    attempt_counts: dict = {}
    pending_counts: dict = {}
    if officer:
        for test_id, attempt_status, count in (
            await db.execute(
                select(
                    KnowledgeTestAttempt.test_id,
                    KnowledgeTestAttempt.status,
                    func.count(),
                )
                .where(KnowledgeTestAttempt.test_id.in_(ids))
                .where(KnowledgeTestAttempt.organization_id == org_id)
                .group_by(KnowledgeTestAttempt.test_id, KnowledgeTestAttempt.status)
            )
        ).all():
            attempt_counts[test_id] = attempt_counts.get(test_id, 0) + count
            if attempt_status == KnowledgeAttemptStatus.PENDING_REVIEW.value:
                pending_counts[test_id] = count
    mine = (
        (
            await db.execute(
                select(KnowledgeTestAttempt)
                .where(KnowledgeTestAttempt.test_id.in_(ids))
                .where(KnowledgeTestAttempt.organization_id == org_id)
                .where(KnowledgeTestAttempt.user_id == str(user.id))
                .order_by(KnowledgeTestAttempt.started_at.desc())
            )
        )
        .scalars()
        .all()
    )
    my_attempts: dict[str, list[KnowledgeTestAttempt]] = {}
    for attempt in mine:
        my_attempts.setdefault(attempt.test_id, []).append(attempt)
    unlocks: dict[str, int] = {}
    for unlock in await _unused_unlocks(db, org_id, ids, str(user.id)):
        unlocks[unlock.test_id] = unlocks.get(unlock.test_id, 0) + 1
    requirements = await _requirements_by_test(db, ids, org_id)

    out = []
    for t in tests:
        reqs = requirements.get(t.id, [])
        active = int(own_counts.get(t.id, 0)) + sum(
            int(bank_counts.get(b.id, 0)) for b in banks.get(t.id, []) if b.active
        )
        attempts = my_attempts.get(t.id, [])
        out.append(
            KnowledgeTestResponse(
                id=t.id,
                name=t.name,
                description=t.description,
                instructions=t.instructions,
                requirement_ids=[r.id for r in reqs],
                requirements=[LinkedRef(id=r.id, name=r.name) for r in reqs],
                requirement_id=reqs[0].id if reqs else None,
                requirement_name=reqs[0].name if reqs else None,
                passing_score=t.passing_score,
                effective_passing_score=_effective_passing(t, reqs),
                time_limit_minutes=t.time_limit_minutes,
                question_count=t.question_count,
                shuffle_questions=bool(t.shuffle_questions),
                show_correct_answers=bool(t.show_correct_answers),
                scoring_mode=t.scoring_mode,
                retake_fresh_draw=bool(t.retake_fresh_draw),
                retake_cooldown_hours=t.retake_cooldown_hours,
                retake_requires_unlock=bool(t.retake_requires_unlock),
                leave_limit=t.leave_limit,
                status=t.status,
                # A member is told how many questions they will be asked,
                # never how big the bank behind them is.
                active_question_count=(
                    active
                    if officer
                    else _paper_size(t, int(rule_counts.get(t.id) or 0), active)
                ),
                attempt_count=int(attempt_counts.get(t.id, 0)),
                pending_review_count=int(pending_counts.get(t.id, 0)),
                my_latest_attempt=(
                    _summary(attempts[0], user.display_name) if attempts else None
                ),
                my_retake=retake_status(t, attempts, unlocks.get(t.id, 0)),
                created_at=t.created_at,
                updated_at=t.updated_at,
            )
        )
    return out


async def _detail(
    db: AsyncSession, test: KnowledgeTest, user: User
) -> KnowledgeTestDetail:
    base = (await _test_responses(db, [test], user, officer=True))[0]
    questions, scenarios = await owned_content(
        db, test.organization_id, test_id=test.id
    )
    banks = (await _banks_by_test(db, [test.id], test.organization_id)).get(test.id, [])
    source_questions, source_scenarios = await _sources(db, test)
    return KnowledgeTestDetail(
        **base.model_dump(),
        bank_ids=[b.id for b in banks],
        banks=[LinkedRef(id=b.id, name=b.name) for b in banks],
        draw_rules=[
            DrawRuleResponse(
                id=r.id,
                bank_id=r.bank_id,
                category_id=r.category_id,
                question_type=r.question_type,
                count=r.count,
                sort_order=r.sort_order,
            )
            for r in await _draw_rules(db, test)
        ],
        questions=questions,
        scenarios=scenarios,
        drawable_unit_count=len(build_units(source_questions, source_scenarios)),
    )


# ---------------------------------------------------------------- delivery


def _locked_scenario_ids(snapshot: list[dict]) -> set[str]:
    return {
        q["scenario"]["id"]
        for q in snapshot
        if q.get("scenario") and q["scenario"].get("locked")
    }


def _visible(snapshot: list[dict], answers: dict) -> tuple[list[dict], int]:
    """The questions a member can see now. A locked scenario reveals its
    questions one at a time: each next one once the one before is answered."""
    locked = _locked_scenario_ids(snapshot)
    blocked: set[str] = set()
    shown: list[dict] = []
    hidden = 0
    for q in snapshot:
        sid = (q.get("scenario") or {}).get("id")
        if sid in blocked:
            hidden += 1
            continue
        shown.append(q)
        if sid in locked and answers.get(q["id"]) is None:
            blocked.add(sid)
    return shown, hidden


def _is_answer_locked(q: dict, answers: dict, locked_scenarios: set[str]) -> bool:
    if answers.get(q["id"]) is None:
        return False
    sid = (q.get("scenario") or {}).get("id")
    return bool(q.get("locked_progression")) or sid in locked_scenarios


async def _evidence(
    db: AsyncSession, attempt: KnowledgeTestAttempt
) -> list[KnowledgeTestEvidence]:
    return list(
        (
            await db.execute(
                select(KnowledgeTestEvidence)
                .where(KnowledgeTestEvidence.attempt_id == attempt.id)
                .where(KnowledgeTestEvidence.organization_id == attempt.organization_id)
                .order_by(KnowledgeTestEvidence.created_at, KnowledgeTestEvidence.id)
            )
        )
        .scalars()
        .all()
    )


def _attempt_response(
    attempt: KnowledgeTestAttempt,
    test: KnowledgeTest,
    viewer: User,
    owner_name: str | None,
    evidence: Sequence[KnowledgeTestEvidence] = (),
    at_station: bool = False,
) -> AttemptResponse:
    snapshot = attempt.questions_snapshot or []
    answers = attempt.answers or {}
    officer = _is_officer(viewer)
    in_progress = attempt.status == KnowledgeAttemptStatus.IN_PROGRESS.value
    finalized = attempt.status == KnowledgeAttemptStatus.SUBMITTED.value
    locked_scenarios = _locked_scenario_ids(snapshot)
    shown, hidden = _visible(snapshot, answers) if in_progress else (snapshot, 0)
    delivered_questions = [
        QuestionDelivered(
            **delivered(q, locked=_is_answer_locked(q, answers, locked_scenarios))
        )
        for q in shown
    ]
    results = attempt.question_results or {}
    review = None
    # SEC: answers and explanations leave the server only after submission:
    # to the member once the attempt is final and only when the test was set
    # to show them; to an officer as soon as it is submitted, to grade it. Never
    # at a shared station, where the next person could read them.
    if not at_station and (
        (finalized and attempt.show_correct_answers) or (officer and not in_progress)
    ):
        review = []
        for d, q in zip(delivered_questions, snapshot):
            result = results.get(q["id"])
            if result is None and not results and finalized:
                # Graded before per-question results were stored: grade the
                # frozen paper again, as the old endpoint did on every read.
                result = grade_question(q, answers.get(q["id"]))
            result = result or {}
            key = answer_key(q)
            if not officer:
                # The rubric guides the grading officer; it is not an answer.
                key.pop("rubric", None)
            review.append(
                QuestionReviewed(
                    **d.model_dump(),
                    correct=result.get("correct"),
                    points_awarded=result.get("points_awarded"),
                    auto_points=result.get("auto_points") if officer else None,
                    grading_status=result.get("status"),
                    feedback=result.get("feedback"),
                    correct_option_ids=list(q.get("correct_option_ids") or []),
                    answer_key=key,
                    explanation=q.get("explanation"),
                )
            )
    remaining = None
    expires = _utc(attempt.expires_at)
    if expires is not None and in_progress:
        remaining = max(0, int((expires - _now()).total_seconds()))
    open_leave = _open_leave(attempt) if in_progress else None
    summary = _summary(attempt, owner_name)
    return AttemptResponse(
        **summary.model_dump(),
        test_name=test.name,
        instructions=test.instructions,
        passing_score=attempt.passing_score,
        points_earned=attempt.points_earned,
        points_possible=attempt.points_possible,
        answers=answers,
        questions=[] if review is not None else delivered_questions,
        review=review,
        hidden_question_count=hidden,
        pending_question_count=pending_count(results),
        evidence=[
            EvidenceFile(
                id=e.id,
                question_id=e.question_id,
                file_name=e.file_name,
                content_type=e.content_type,
                file_size=e.file_size,
                created_at=e.created_at,
            )
            for e in evidence
        ],
        seconds_remaining=remaining,
        open_leave_id=open_leave["id"] if open_leave else None,
    )


async def _respond(
    db: AsyncSession,
    attempt: KnowledgeTestAttempt,
    test: KnowledgeTest,
    viewer: User,
    owner_name: str | None,
    at_station: bool = False,
) -> AttemptResponse:
    return _attempt_response(
        attempt,
        test,
        viewer,
        owner_name,
        await _evidence(db, attempt),
        at_station=at_station,
    )


# ---------------------------------------------------------------- grading


async def _attempt_requirement_marks(
    db: AsyncSession, attempt: KnowledgeTestAttempt
) -> dict[str, Optional[float]]:
    """The attempt's requirements, each with the mark it froze at the start."""
    rows = await db.execute(
        select(
            KnowledgeTestAttemptRequirement.requirement_id,
            KnowledgeTestAttemptRequirement.passing_score,
        )
        .where(KnowledgeTestAttemptRequirement.attempt_id == attempt.id)
        .where(
            KnowledgeTestAttemptRequirement.organization_id == attempt.organization_id
        )
        .order_by(KnowledgeTestAttemptRequirement.requirement_id)
    )
    return {str(requirement_id): mark for requirement_id, mark in rows.all()}


async def _credit(db: AsyncSession, attempt: KnowledgeTestAttempt, org_id: str) -> None:
    """Record a final attempt on the member's linked requirement(s).

    Runs after the attempt's grade has committed. ``update_requirement_progress``
    commits internally and enforces ``max_attempts``; a refusal is recorded on
    the attempt rather than raised, because the grade already stands.
    """
    from app.schemas.training_program import RequirementProgressUpdate
    from app.services.training_program_service import TrainingProgramService

    marks = await _attempt_requirement_marks(db, attempt)
    requirement_ids = list(marks)
    if not requirement_ids:
        return
    rows = (
        (
            await db.execute(
                select(RequirementProgress)
                .join(
                    ProgramEnrollment,
                    RequirementProgress.enrollment_id == ProgramEnrollment.id,
                )
                .where(
                    ProgramEnrollment.user_id == str(attempt.user_id),
                    ProgramEnrollment.organization_id == org_id,
                    ProgramEnrollment.status == EnrollmentStatus.ACTIVE,
                    RequirementProgress.requirement_id.in_(requirement_ids),
                )
                .order_by(RequirementProgress.id)
            )
        )
        .scalars()
        .all()
    )
    notes: list[str] = []
    credited = False
    if not rows:
        notes.append("Not enrolled in a program with this requirement")
    service = TrainingProgramService(db)
    for progress in rows:
        if progress.status in _SATISFIED:
            notes.append("Requirement already satisfied")
            continue
        _, error = await service.update_requirement_progress(
            progress_id=progress.id,
            organization_id=org_id,
            updates=RequirementProgressUpdate(test_score=attempt.score),
            test_attempt_source={"source": "online_test", "attempt_id": attempt.id},
            test_passing_score=marks.get(str(progress.requirement_id)),
        )
        if error:
            notes.append(error)
        else:
            credited = True
    attempt.credited = credited
    attempt.credit_note = "; ".join(dict.fromkeys(notes))[:500] or None
    await db.commit()


async def _close(db: AsyncSession, attempt: KnowledgeTestAttempt, org_id: str) -> None:
    """Score a fully graded attempt, make it final, then credit it."""
    earned, possible = totals(attempt.question_results or {})
    attempt.points_earned = earned
    attempt.points_possible = possible
    attempt.score = score_percent(earned, possible)
    attempt.passed = attempt.score >= attempt.passing_score
    attempt.status = KnowledgeAttemptStatus.SUBMITTED.value
    await db.commit()
    try:
        await _credit(db, attempt, org_id)
    except Exception as e:  # pragma: no cover - defensive
        logger.error(f"Knowledge test credit failed for attempt {attempt.id}: {e}")
        await db.rollback()
        attempt.credit_note = "Could not record the score on the requirement"
        await db.commit()
    if attempt.passed:
        # A milestone can name this test whether or not a requirement is
        # linked. Never raises: the graded attempt is already saved.
        await process_milestones_for_user(db, org_id, attempt.user_id)


async def _finalize(
    db: AsyncSession, attempt: KnowledgeTestAttempt, org_id: str
) -> None:
    """Grade a submitted attempt. One an officer must grade waits for them;
    any other is scored and credited now."""
    results = grade_attempt(attempt.questions_snapshot or [], attempt.answers or {})
    attempt.question_results = results
    attempt.submitted_at = _now()
    expires = _utc(attempt.expires_at)
    _end_leave(attempt, min(attempt.submitted_at, expires or attempt.submitted_at))
    if pending_count(results):
        attempt.status = KnowledgeAttemptStatus.PENDING_REVIEW.value
        await db.commit()
        return
    await _close(db, attempt, org_id)


def _expired(attempt: KnowledgeTestAttempt, grace: int = 0) -> bool:
    expires = _utc(attempt.expires_at)
    return expires is not None and _now() > expires + timedelta(seconds=grace)


async def _load_attempt(
    db: AsyncSession, attempt_id: UUID, user: User, *, owner_only: bool
) -> tuple[KnowledgeTestAttempt, KnowledgeTest]:
    org_id = str(user.organization_id)
    attempt = (
        await db.execute(
            select(KnowledgeTestAttempt)
            .where(KnowledgeTestAttempt.id == str(attempt_id))
            .where(KnowledgeTestAttempt.organization_id == org_id)
            .with_for_update()
        )
    ).scalar_one_or_none()
    if attempt is None or not (
        str(attempt.user_id) == str(user.id) or (not owner_only and _is_officer(user))
    ):
        raise _not_found("Attempt")
    test = (
        await db.execute(
            select(KnowledgeTest)
            .where(KnowledgeTest.id == attempt.test_id)
            .where(KnowledgeTest.organization_id == org_id)
        )
    ).scalar_one()
    return attempt, test


async def _owner_name(db: AsyncSession, user_id: str, org_id: str) -> str | None:
    owner = (
        await db.execute(
            select(User).where(User.id == user_id, User.organization_id == org_id)
        )
    ).scalar_one_or_none()
    return owner.display_name if owner else None


async def _open_for_answers(
    db: AsyncSession, attempt: KnowledgeTestAttempt, org_id: str
) -> None:
    """409 unless the attempt still takes answers (grading it if time ran out)."""
    if attempt.status != KnowledgeAttemptStatus.IN_PROGRESS.value:
        raise _conflict("This attempt is submitted")
    if _expired(attempt, ANSWER_GRACE_SECONDS):
        await _finalize(db, attempt, org_id)
        raise _conflict("Time is up. The answers saved before it ran out were graded.")


def _clean_answers(
    attempt: KnowledgeTestAttempt, answers: dict[str, Any]
) -> dict[str, Any]:
    """*answers* as they may be stored on the attempt: 400 for one its question
    cannot take, 409 for one that changes a locked answer."""
    snapshot = attempt.questions_snapshot or []
    questions = {q["id"]: q for q in snapshot}
    stored = attempt.answers or {}
    locked_scenarios = _locked_scenario_ids(snapshot)
    if any(qid not in questions for qid in answers):
        raise _bad("An answer refers to a question not on this paper")
    cleaned: dict[str, Any] = {}
    for q in snapshot:
        qid = q["id"]
        if q["question_type"] == "file_upload":
            # Server-held: set by the evidence upload route only.
            if stored.get(qid) is not None:
                cleaned[qid] = stored[qid]
            continue
        try:
            value = clean_answer(q, answers.get(qid))
        except AnswerError as e:
            raise _bad(str(e)) from None
        if _is_answer_locked(q, stored, locked_scenarios):
            if qid in answers and value != stored.get(qid):
                raise _conflict("A locked answer cannot be changed")
            cleaned[qid] = stored[qid]
            continue
        if value is not None:
            cleaned[qid] = value
    for sid in locked_scenarios:
        group = [q for q in snapshot if (q.get("scenario") or {}).get("id") == sid]
        answered = [cleaned.get(q["id"]) is not None for q in group]
        if any(later and not earlier for earlier, later in zip(answered, answered[1:])):
            raise _conflict("Answer this scenario's questions in order")
    return cleaned


# ---------------------------------------------------------------- attempts
# Declared before the /{test_id} routes so "attempts" is never read as an id.


@router.get("/attempts/{attempt_id}", response_model=AttemptResponse)
async def get_attempt(
    attempt_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    at_station: AtStation = False,
):
    """
    Get an attempt: the questions while it is open, the result once submitted.

    The member who sat it, or an officer. A timed attempt whose clock has run
    out is graded on the answers saved so far.

    **Authentication required**
    """
    attempt, test = await _load_attempt(
        db, attempt_id, current_user, owner_only=at_station
    )
    if attempt.status == KnowledgeAttemptStatus.IN_PROGRESS.value and _expired(attempt):
        await _finalize(db, attempt, str(current_user.organization_id))
    return await _respond(
        db,
        attempt,
        test,
        current_user,
        await _owner_name(db, attempt.user_id, str(current_user.organization_id)),
        at_station,
    )


@router.put("/attempts/{attempt_id}/answers", response_model=AttemptResponse)
async def save_answers(
    attempt_id: UUID,
    data: AnswersUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    at_station: AtStation = False,
):
    """
    Save answers on an open attempt (replaces the saved set).

    Only the member sitting it. Refused once submitted or out of time. A
    locked question's answer, once given, cannot be changed or removed, and a
    locked scenario's questions must be answered in order.

    **Authentication required**
    """
    attempt, test = await _load_attempt(db, attempt_id, current_user, owner_only=True)
    await _open_for_answers(db, attempt, str(current_user.organization_id))
    attempt.answers = _clean_answers(attempt, data.answers)
    await db.commit()
    await db.refresh(attempt)
    return await _respond(
        db, attempt, test, current_user, current_user.display_name, at_station
    )


@router.post(
    "/attempts/{attempt_id}/evidence/{question_id}",
    response_model=AttemptResponse,
    status_code=status.HTTP_201_CREATED,
)
async def upload_evidence(
    attempt_id: UUID,
    question_id: str,
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Upload a file (photo, video or PDF) as the answer to a file-upload
    question on an open attempt. Only the member sitting it.

    The file is type-checked from its content, scanned and stored under the
    attempt; an officer grades it after submission.

    **Authentication required**
    """
    org_id = str(current_user.organization_id)

    async def _checked() -> tuple[KnowledgeTestAttempt, KnowledgeTest, dict]:
        attempt, test = await _load_attempt(
            db, attempt_id, current_user, owner_only=True
        )
        await _open_for_answers(db, attempt, org_id)
        snapshot = attempt.questions_snapshot or []
        question = next((q for q in snapshot if q["id"] == question_id), None)
        if question is None or question["question_type"] != "file_upload":
            raise _bad("This question does not take a file")
        answers = attempt.answers or {}
        shown, _ = _visible(snapshot, answers)
        if question not in shown:
            raise _conflict("Answer this scenario's earlier questions first")
        if _is_answer_locked(question, answers, _locked_scenario_ids(snapshot)):
            raise _conflict("A locked answer cannot be changed")
        limit = int((question.get("config") or {}).get("max_files") or 1)
        if len(answers.get(question_id) or []) >= limit:
            raise _bad(f"This question takes at most {counted(limit, 'file')}")
        return attempt, test, question

    attempt, test, question = await _checked()
    kinds = (question.get("config") or {}).get("accepted_kinds") or ["image", "video"]
    # Read, converted, stored and scanned outside the row lock; re-checked
    # locked below.
    await db.commit()
    storage = FileStorageService(db)
    prepared = await storage.prepare_upload(
        file,
        rules=evidence_rules(kinds),
        upload_kind="knowledge_test_evidence",
        user=current_user,
    )
    reservation_id = await reserve_evidence_bytes(
        db, org_id, str(attempt.id), len(prepared.content)
    )
    try:
        stored = await storage.store_prepared(
            prepared,
            organization_id=org_id,
            area=StorageArea.TRAINING_RECORDS,
            user=current_user,
            record_id=str(attempt_id),
        )
    except Exception:
        await _release_reservation(db, org_id, reservation_id)
        raise
    try:
        # Reservations lock the department's evidence rows and then wait on
        # reservation rows, so swapping one for evidence must queue behind
        # them rather than hold a reservation row while inserting.
        await lock_organization_scope(db, org_id, KNOWLEDGE_TEST_EVIDENCE)
        # Shares the lock anonymization takes on the member, so the evidence
        # is either recorded before it (and erased by it) or refused after.
        anonymized = (
            await db.execute(
                select(User.anonymized_at)
                .where(User.id == str(current_user.id))
                .where(User.organization_id == org_id)
                .with_for_update(read=True)
            )
        ).scalar_one_or_none()
        if anonymized is not None:
            raise _conflict("This account has been anonymized")
        # The rows read before the upload are stale: a submit may have
        # committed meanwhile, so reload them under the lock.
        db.expire(attempt)
        db.expire(test)
        attempt, test, question = await _checked()
        # The evidence row takes over the reservation's bytes in one commit.
        await db.execute(
            delete(KnowledgeTestEvidenceReservation)
            .where(KnowledgeTestEvidenceReservation.id == reservation_id)
            .where(KnowledgeTestEvidenceReservation.organization_id == org_id)
        )
        evidence = KnowledgeTestEvidence(
            organization_id=org_id,
            attempt_id=attempt.id,
            question_id=question_id,
            user_id=str(current_user.id),
            file_path=stored.path,
            file_name=stored.original_name,
            content_type=stored.mime_type,
            file_size=stored.size,
        )
        db.add(evidence)
        await db.flush()
        answers = dict(attempt.answers or {})
        answers[question_id] = list(answers.get(question_id) or []) + [evidence.id]
        attempt.answers = answers
        await db.commit()
    except HTTPException:
        await file_storage.delete_quietly(stored.path)
        await _release_reservation(db, org_id, reservation_id)
        raise
    except Exception as e:
        await file_storage.delete_quietly(stored.path)
        await _release_reservation(db, org_id, reservation_id)
        raise _bad(safe_error_detail(e)) from None
    await db.refresh(attempt)
    return await _respond(db, attempt, test, current_user, current_user.display_name)


async def _get_evidence(
    db: AsyncSession, attempt: KnowledgeTestAttempt, evidence_id: UUID
) -> KnowledgeTestEvidence:
    evidence = (
        await db.execute(
            select(KnowledgeTestEvidence)
            .where(KnowledgeTestEvidence.id == str(evidence_id))
            .where(KnowledgeTestEvidence.attempt_id == attempt.id)
            .where(KnowledgeTestEvidence.organization_id == attempt.organization_id)
        )
    ).scalar_one_or_none()
    if evidence is None:
        raise _not_found("File")
    return evidence


@router.delete(
    "/attempts/{attempt_id}/evidence/{evidence_id}", response_model=AttemptResponse
)
async def delete_evidence(
    attempt_id: UUID,
    evidence_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Remove an uploaded file from an open attempt. Only the member sitting it,
    and not once the question's answer is locked.

    **Authentication required**
    """
    attempt, test = await _load_attempt(db, attempt_id, current_user, owner_only=True)
    await _open_for_answers(db, attempt, str(current_user.organization_id))
    evidence = await _get_evidence(db, attempt, evidence_id)
    snapshot = attempt.questions_snapshot or []
    question = next((q for q in snapshot if q["id"] == evidence.question_id), None)
    answers = dict(attempt.answers or {})
    if question is not None and _is_answer_locked(
        question, answers, _locked_scenario_ids(snapshot)
    ):
        raise _conflict("A locked answer cannot be changed")
    path = evidence.file_path
    remaining = [e for e in answers.get(evidence.question_id) or [] if e != evidence.id]
    if remaining:
        answers[evidence.question_id] = remaining
    else:
        answers.pop(evidence.question_id, None)
    attempt.answers = answers
    await db.delete(evidence)
    # Written but not committed until the file is gone: the row's bytes count
    # against the budgets while the file exists, and a write that fails must
    # not leave the answer pointing at a removed file.
    await db.flush()
    if not await file_storage.delete(path):
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="The file could not be removed. Try again.",
        )
    await db.commit()
    await db.refresh(attempt)
    return await _respond(db, attempt, test, current_user, current_user.display_name)


@router.get("/attempts/{attempt_id}/evidence/{evidence_id}/download")
async def download_evidence(
    attempt_id: UUID,
    evidence_id: UUID,
    range_header: Optional[str] = Header(None, alias="range"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Stream an uploaded file. The member who sat the attempt, or an officer.
    Answers byte-range requests so a video can seek.

    **Authentication required**
    """
    attempt, _ = await _load_attempt(db, attempt_id, current_user, owner_only=False)
    evidence = await _get_evidence(db, attempt, evidence_id)
    await db.commit()
    real_path = file_storage.resolve(
        evidence.file_path, attempt.organization_id, StorageArea.TRAINING_RECORDS
    )
    if not real_path or not await file_storage.exists(real_path):
        raise _not_found("File")
    await log_audit_event(
        db=db,
        event_type="knowledge_test_evidence_downloaded",
        event_category="training",
        severity="info",
        event_data={
            "attempt_id": attempt.id,
            "evidence_id": evidence.id,
            "member_id": str(attempt.user_id),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    return await file_storage.file_range_response(
        real_path,
        range_header=range_header,
        filename=evidence.file_name,
        media_type=evidence.content_type,
    )


async def _log_submitted(
    db: AsyncSession, attempt: KnowledgeTestAttempt, user: User
) -> None:
    await log_audit_event(
        db=db,
        event_type="knowledge_test_submitted",
        event_category="training",
        severity="info",
        event_data={
            "attempt_id": attempt.id,
            "test_id": attempt.test_id,
            "status": attempt.status,
            "score": attempt.score,
            "passed": attempt.passed,
            "credited": attempt.credited,
            "leave_count": len(attempt.leaves or []),
            "ended_by_leaving": attempt.ended_by_leaving,
        },
        user_id=str(user.id),
        username=user.username,
    )


@router.post("/attempts/{attempt_id}/leave", response_model=AttemptResponse)
async def leave_attempt(
    attempt_id: UUID,
    data: AttemptLeave,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    at_station: AtStation = False,
):
    """
    Record that the member left an open test, and submit it when that reaches
    the attempt's leave limit.

    Only the member sitting it. Safe to repeat: a leave already recorded, one
    reported while the member is still away, or one on a submitted attempt
    changes nothing. Unsaved answers sent along are saved first; ones that
    cannot be saved are dropped, and the leave still counts.

    **Authentication required**
    """
    attempt, test = await _load_attempt(db, attempt_id, current_user, owner_only=True)
    org_id = str(current_user.organization_id)
    leaves = attempt.leaves or []
    leave_id = str(data.leave_id)
    open_now = attempt.status == KnowledgeAttemptStatus.IN_PROGRESS.value
    if open_now and _expired(attempt, ANSWER_GRACE_SECONDS):
        await _finalize(db, attempt, org_id)
    elif (
        open_now
        and _open_leave(attempt) is None
        and all(leave["id"] != leave_id for leave in leaves)
        and len(leaves) < LEAVES_MAX
    ):
        if data.answers is not None:
            try:
                attempt.answers = _clean_answers(attempt, data.answers)
            except HTTPException as e:
                logger.info(
                    "Answers sent on leaving attempt {} not saved: {}",
                    attempt.id,
                    e.detail,
                )
        now = _now()
        left_at = max(
            now - timedelta(seconds=data.seconds_ago),
            _utc(attempt.started_at) or now,
        )
        attempt.leaves = [
            *leaves,
            {"id": leave_id, "left_at": left_at.isoformat(), "seconds": None},
        ]
        if attempt.leave_limit and len(attempt.leaves) >= attempt.leave_limit:
            attempt.ended_by_leaving = True
            await _finalize(db, attempt, org_id)
            await _log_submitted(db, attempt, current_user)
        else:
            await db.commit()
        await db.refresh(attempt)
    return await _respond(
        db, attempt, test, current_user, current_user.display_name, at_station
    )


@router.post("/attempts/{attempt_id}/return", response_model=AttemptResponse)
async def return_to_attempt(
    attempt_id: UUID,
    data: AttemptReturn,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    at_station: AtStation = False,
):
    """
    Record that the member came back to an open test after leaving it. Only the
    member sitting it; repeating it changes nothing.

    **Authentication required**
    """
    attempt, test = await _load_attempt(db, attempt_id, current_user, owner_only=True)
    leave = _open_leave(attempt)
    if attempt.status == KnowledgeAttemptStatus.IN_PROGRESS.value:
        if _expired(attempt):
            await _finalize(db, attempt, str(current_user.organization_id))
        elif leave is not None and leave["id"] == str(data.leave_id):
            _end_leave(attempt, _now())
            await db.commit()
            await db.refresh(attempt)
    return await _respond(
        db, attempt, test, current_user, current_user.display_name, at_station
    )


@router.post("/attempts/{attempt_id}/submit", response_model=AttemptResponse)
async def submit_attempt(
    attempt_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    at_station: AtStation = False,
):
    """
    Submit an attempt for grading. Idempotent: a submitted attempt is returned.

    The score is computed here from the saved answers; nothing the client sends
    is taken as a score. An attempt with an answer an officer must grade waits
    in pending review, with no score or credit until an officer finalizes it.

    **Authentication required**
    """
    attempt, test = await _load_attempt(db, attempt_id, current_user, owner_only=True)
    if attempt.status == KnowledgeAttemptStatus.IN_PROGRESS.value:
        await _finalize(db, attempt, str(current_user.organization_id))
        await _log_submitted(db, attempt, current_user)
    return await _respond(
        db, attempt, test, current_user, current_user.display_name, at_station
    )


@router.post("/attempts/{attempt_id}/review", response_model=AttemptResponse)
async def review_attempt(
    attempt_id: UUID,
    data: AttemptReview,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Grade an attempt's answers, and optionally finalize it.

    Grades an answer awaiting review, or overrides an automatic grade, each
    bounded by the question's points. ``finalize`` closes a pending review:
    the score, pass/fail and requirement credit follow from the grades. An
    already final attempt can be re-graded only while it has not passed and
    its score has not been recorded on a requirement. An officer cannot grade their own attempt.

    **Requires permission: training.manage**
    """
    org_id = str(current_user.organization_id)
    attempt, test = await _load_attempt(db, attempt_id, current_user, owner_only=False)
    if str(attempt.user_id) == str(current_user.id):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You cannot grade your own attempt",
        )
    if attempt.status == KnowledgeAttemptStatus.IN_PROGRESS.value:
        raise _conflict("This attempt has not been submitted")
    final = attempt.status == KnowledgeAttemptStatus.SUBMITTED.value
    if final and data.grades and attempt.credited:
        raise _conflict(
            "This score is already recorded on the requirement; correct it there"
        )
    if final and data.grades and attempt.passed:
        # A pass may already have awarded a milestone, which a re-grade
        # cannot take back.
        raise _conflict("A passed attempt cannot be re-graded")
    results = dict(attempt.question_results or {})
    for qid, grade in data.grades.items():
        if qid not in results:
            raise _bad("A grade refers to a question not on this paper")
        try:
            results[qid] = apply_officer_grade(
                results[qid], grade.points_awarded, grade.feedback, str(current_user.id)
            )
        except ValueError as e:
            raise _bad(str(e)) from None
    attempt.question_results = results
    if data.grades:
        attempt.reviewed_by = str(current_user.id)
        attempt.reviewed_at = _now()
    finalizing = data.finalize and not final
    if finalizing:
        waiting = pending_count(results)
        if waiting:
            raise _conflict(
                f"{counted(waiting, 'answer still needs', 'answers still need')} a grade"
            )
        attempt.reviewed_by = str(current_user.id)
        attempt.reviewed_at = _now()
    if finalizing or (final and data.grades):
        was_passed = bool(attempt.passed)
        await _close(db, attempt, org_id)
        if final and attempt.passed and not was_passed:
            logger.info(f"Knowledge test attempt {attempt.id} passed on re-grade")
    else:
        await db.commit()
    await log_audit_event(
        db=db,
        event_type="knowledge_test_reviewed",
        event_category="training",
        severity="info",
        event_data={
            "attempt_id": attempt.id,
            "test_id": test.id,
            "graded_questions": sorted(data.grades),
            "finalized": finalizing,
            "score": attempt.score,
            "passed": attempt.passed,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    await db.refresh(attempt)
    return await _respond(
        db, attempt, test, current_user, await _owner_name(db, attempt.user_id, org_id)
    )


@router.get("/review-queue", response_model=list[ReviewQueueItem])
async def review_queue(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Attempts awaiting an officer's review, oldest first.

    **Requires permission: training.manage**
    """
    org_id = str(current_user.organization_id)
    rows = (
        await db.execute(
            select(KnowledgeTestAttempt, KnowledgeTest.name, User)
            .join(KnowledgeTest, KnowledgeTest.id == KnowledgeTestAttempt.test_id)
            .join(User, User.id == KnowledgeTestAttempt.user_id)
            .where(KnowledgeTestAttempt.organization_id == org_id)
            .where(KnowledgeTest.organization_id == org_id)
            .where(User.organization_id == org_id)
            .where(
                KnowledgeTestAttempt.status
                == KnowledgeAttemptStatus.PENDING_REVIEW.value
            )
            .order_by(KnowledgeTestAttempt.submitted_at, KnowledgeTestAttempt.id)
            .limit(LIST_MAX)
        )
    ).all()
    return [
        ReviewQueueItem(
            **_summary(attempt, user.display_name).model_dump(),
            test_name=name,
            pending_question_count=pending_count(attempt.question_results or {}),
        )
        for attempt, name, user in rows
    ]


# ---------------------------------------------------------------- tests


@router.get("", response_model=list[KnowledgeTestResponse])
async def list_knowledge_tests(
    status_filter: str | None = Query(None, alias="status"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    at_station: AtStation = False,
):
    """
    List knowledge tests. Officers see every status; members see published
    tests only, each with their own latest attempt and retake status.

    **Authentication required**
    """
    officer = _is_officer(current_user, at_station)
    query = select(KnowledgeTest).where(
        KnowledgeTest.organization_id == str(current_user.organization_id)
    )
    if not officer:
        query = query.where(KnowledgeTest.status == KnowledgeTestStatus.PUBLISHED.value)
    elif status_filter:
        query = query.where(KnowledgeTest.status == status_filter)
    tests = list(
        (
            await db.execute(
                query.order_by(KnowledgeTest.name, KnowledgeTest.id).limit(LIST_MAX)
            )
        )
        .scalars()
        .all()
    )
    return await _test_responses(db, tests, current_user, officer)


def _requirement_input(
    data: KnowledgeTestCreate | KnowledgeTestUpdate, current: Sequence[str] = ()
) -> list | None:
    """The requirement set a write names, from either field; None when the
    write does not touch it.

    The single ``requirement_id`` is the first link, as the response reports
    it: an editor that only knows that field sends it back on every save, so
    naming a requirement already linked changes nothing, and naming another
    replaces the first link and keeps the rest.
    """
    fields = data.model_fields_set
    if "requirement_ids" in fields:
        return list(data.requirement_ids or [])
    if "requirement_id" in fields:
        if not data.requirement_id:
            return []
        chosen = str(data.requirement_id)
        if chosen in current:
            return None
        return [chosen, *current[1:]]
    return None


async def _replace_links(
    db: AsyncSession,
    test: KnowledgeTest,
    *,
    requirement_ids: list[str] | None,
    bank_ids: list[str] | None,
    rules: list[dict] | None,
) -> None:
    org_id = test.organization_id
    if requirement_ids is not None:
        await db.execute(
            delete(KnowledgeTestRequirementLink).where(
                KnowledgeTestRequirementLink.test_id == test.id,
                KnowledgeTestRequirementLink.organization_id == org_id,
            )
        )
        for i, rid in enumerate(requirement_ids):
            db.add(
                KnowledgeTestRequirementLink(
                    organization_id=org_id,
                    test_id=test.id,
                    requirement_id=rid,
                    sort_order=i,
                )
            )
    if bank_ids is not None:
        await db.execute(
            delete(KnowledgeTestBankLink).where(
                KnowledgeTestBankLink.test_id == test.id,
                KnowledgeTestBankLink.organization_id == org_id,
            )
        )
        for i, bid in enumerate(bank_ids):
            db.add(
                KnowledgeTestBankLink(
                    organization_id=org_id,
                    test_id=test.id,
                    bank_id=bid,
                    sort_order=i,
                )
            )
    if rules is not None:
        await db.execute(
            delete(KnowledgeTestDrawRule).where(
                KnowledgeTestDrawRule.test_id == test.id,
                KnowledgeTestDrawRule.organization_id == org_id,
            )
        )
        for rule in rules:
            db.add(
                KnowledgeTestDrawRule(organization_id=org_id, test_id=test.id, **rule)
            )
    await db.flush()


@router.post(
    "", response_model=KnowledgeTestDetail, status_code=status.HTTP_201_CREATED
)
async def create_knowledge_test(
    data: KnowledgeTestCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Create a knowledge test (as a draft), with its requirement and bank links
    and draw rules.

    **Requires permission: training.manage**
    """
    org_id = str(current_user.organization_id)
    requirement_ids = await validate_requirements(
        db, _requirement_input(data) or [], org_id
    )
    bank_ids = await validate_banks(db, data.bank_ids, org_id)
    rules = await _validate_rules(db, data.draw_rules, org_id, bank_ids)
    test = KnowledgeTest(
        organization_id=org_id,
        name=data.name,
        description=data.description,
        instructions=data.instructions,
        passing_score=data.passing_score,
        time_limit_minutes=data.time_limit_minutes,
        question_count=data.question_count,
        shuffle_questions=data.shuffle_questions,
        show_correct_answers=data.show_correct_answers,
        scoring_mode=data.scoring_mode,
        retake_fresh_draw=data.retake_fresh_draw,
        retake_cooldown_hours=data.retake_cooldown_hours,
        retake_requires_unlock=data.retake_requires_unlock,
        leave_limit=data.leave_limit,
        status=KnowledgeTestStatus.DRAFT.value,
        created_by=str(current_user.id),
    )
    db.add(test)
    await db.flush()
    await _replace_links(
        db, test, requirement_ids=requirement_ids, bank_ids=bank_ids, rules=rules
    )
    await db.commit()
    await db.refresh(test)
    await log_audit_event(
        db=db,
        event_type="knowledge_test_created",
        event_category="training",
        severity="info",
        event_data={"test_id": test.id, "name": test.name},
        user_id=str(current_user.id),
        username=current_user.username,
    )
    return await _detail(db, test, current_user)


@router.get("/{test_id}", response_model=KnowledgeTestDetail | KnowledgeTestResponse)
async def get_knowledge_test(
    test_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    at_station: AtStation = False,
):
    """
    Get a knowledge test. Officers receive its questions with their answers,
    scenarios, sources and draw rules; a member receives the published test's
    details and no questions.

    **Authentication required**
    """
    test = await _get_test(db, test_id, current_user, at_station=at_station)
    if _is_officer(current_user, at_station):
        return await _detail(db, test, current_user)
    return (await _test_responses(db, [test], current_user, officer=False))[0]


_LINK_FIELDS = {"requirement_id", "requirement_ids", "bank_ids", "draw_rules"}


@router.patch("/{test_id}", response_model=KnowledgeTestDetail)
async def update_knowledge_test(
    test_id: UUID,
    data: KnowledgeTestUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Edit a test's settings, links and draw rules, or publish / archive it via
    ``status``.

    Editing a published test does not change attempts already started: each
    attempt grades against the questions, threshold and requirements it was
    given.

    **Requires permission: training.manage**
    """
    org_id = str(current_user.organization_id)
    test = await _get_test(db, test_id, current_user, for_update=True)
    updates = data.model_dump(exclude_unset=True)
    requirement_input = _requirement_input(
        data,
        [
            r.id
            for r in (await _requirements_by_test(db, [test.id], org_id)).get(
                test.id, []
            )
        ],
    )
    requirement_ids = (
        await validate_requirements(db, requirement_input, org_id)
        if requirement_input is not None
        else None
    )
    bank_ids = (
        await validate_banks(db, data.bank_ids or [], org_id)
        if "bank_ids" in updates
        else None
    )
    rules = None
    if "draw_rules" in updates or bank_ids is not None:
        current_banks = (
            bank_ids
            if bank_ids is not None
            else [
                b.id
                for b in (await _banks_by_test(db, [test.id], org_id)).get(test.id, [])
            ]
        )
        if "draw_rules" in updates:
            rules = await _validate_rules(
                db, data.draw_rules or [], org_id, current_banks
            )
        elif any(
            r.bank_id and r.bank_id not in current_banks
            for r in await _draw_rules(db, test)
        ):
            raise _bad("A draw rule names a bank the test does not draw from")
    try:
        changed = apply_updates(
            test,
            {k: v for k, v in updates.items() if k not in _LINK_FIELDS},
            skip={"id", "organization_id", "created_by"},
        )
    except ValueError as e:
        raise _bad(str(e)) from None
    await _replace_links(
        db, test, requirement_ids=requirement_ids, bank_ids=bank_ids, rules=rules
    )
    changed = set(changed) | (_LINK_FIELDS & set(updates))
    if test.status == KnowledgeTestStatus.PUBLISHED.value:
        await assert_publishable(db, test)
    await db.commit()
    await db.refresh(test)
    if changed:
        await log_audit_event(
            db=db,
            event_type="knowledge_test_updated",
            event_category="training",
            severity="info",
            event_data={"test_id": test.id, "fields": sorted(changed)},
            user_id=str(current_user.id),
            username=current_user.username,
        )
    return await _detail(db, test, current_user)


@router.delete("/{test_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_knowledge_test(
    test_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Delete a test nobody has sat. A test with attempts is refused with 409 —
    the attempts are members' results — and should be archived instead.

    **Requires permission: training.manage**
    """
    test = await _get_test(db, test_id, current_user, for_update=True)
    sat = (
        await db.execute(
            select(KnowledgeTestAttempt.id)
            .where(KnowledgeTestAttempt.test_id == test.id)
            .where(KnowledgeTestAttempt.organization_id == test.organization_id)
            .limit(1)
        )
    ).scalar_one_or_none()
    if sat is not None:
        raise _conflict(
            "Members have sat this test. Archive it instead to keep their results."
        )
    name = test.name
    await db.delete(test)
    await db.commit()
    await log_audit_event(
        db=db,
        event_type="knowledge_test_deleted",
        event_category="training",
        severity="warning",
        event_data={"test_id": str(test_id), "name": name},
        user_id=str(current_user.id),
        username=current_user.username,
    )


@router.get("/{test_id}/usage", response_model=KnowledgeTestUsage)
async def get_knowledge_test_usage(
    test_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Where a test is used: the requirements it credits and the pipelines
    (training programs) that reach it through one of them or a milestone.

    **Requires permission: training.manage**
    """
    org_id = str(current_user.organization_id)
    test = await _get_test(db, test_id, current_user)
    requirements = (await _requirements_by_test(db, [test.id], org_id)).get(test.id, [])
    programs: list[UsageProgram] = []
    if requirements:
        rows = (
            await db.execute(
                select(
                    TrainingProgram.id,
                    TrainingProgram.name,
                    ProgramRequirement.requirement_id,
                )
                .join(
                    ProgramRequirement,
                    ProgramRequirement.program_id == TrainingProgram.id,
                )
                .where(
                    ProgramRequirement.requirement_id.in_([r.id for r in requirements])
                )
                .where(TrainingProgram.organization_id == org_id)
                .order_by(TrainingProgram.name, TrainingProgram.id)
            )
        ).all()
        programs.extend(
            UsageProgram(id=pid, name=name, requirement_id=rid, via="requirement")
            for pid, name, rid in rows
        )
    milestone_rows = (
        await db.execute(
            select(TrainingProgram.id, TrainingProgram.name)
            .join(ProgramMilestone, ProgramMilestone.program_id == TrainingProgram.id)
            .join(
                ProgramMilestoneItem,
                ProgramMilestoneItem.milestone_id == ProgramMilestone.id,
            )
            .where(ProgramMilestoneItem.knowledge_test_id == test.id)
            .where(TrainingProgram.organization_id == org_id)
            .distinct()
            .order_by(TrainingProgram.name, TrainingProgram.id)
        )
    ).all()
    programs.extend(
        UsageProgram(id=pid, name=name, via="milestone") for pid, name in milestone_rows
    )
    return KnowledgeTestUsage(
        requirements=[LinkedRef(id=r.id, name=r.name) for r in requirements],
        programs=programs,
    )


# ---------------------------------------------------------------- retakes


@router.get("/{test_id}/retake-unlocks", response_model=list[RetakeUnlockResponse])
async def list_retake_unlocks(
    test_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Retake unlocks granted on a test, newest first.

    **Requires permission: training.manage**
    """
    test = await _get_test(db, test_id, current_user)
    rows = (
        await db.execute(
            select(KnowledgeTestRetakeUnlock, User)
            .join(User, User.id == KnowledgeTestRetakeUnlock.user_id)
            .where(KnowledgeTestRetakeUnlock.test_id == test.id)
            .where(KnowledgeTestRetakeUnlock.organization_id == test.organization_id)
            .order_by(KnowledgeTestRetakeUnlock.created_at.desc())
            .limit(LIST_MAX)
        )
    ).all()
    return [
        RetakeUnlockResponse.model_validate(unlock, from_attributes=True).model_copy(
            update={"user_name": member.full_name}
        )
        for unlock, member in rows
    ]


@router.post(
    "/{test_id}/retake-unlocks",
    response_model=RetakeUnlockResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_retake_unlock(
    test_id: UUID,
    data: RetakeUnlockCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Let one member sit the test once more: lifts the retake-unlock rule and
    the cooldown for their next attempt. Never lifts a requirement's attempt
    cap.

    **Requires permission: training.manage**
    """
    org_id = str(current_user.organization_id)
    test = await _get_test(db, test_id, current_user, for_update=True)
    member = (
        await db.execute(
            select(User.id)
            .where(User.id == str(data.user_id))
            .where(User.organization_id == org_id)
        )
    ).scalar_one_or_none()
    if member is None:
        raise _bad("Member not found")
    if await _unused_unlocks(db, org_id, [test.id], str(member)):
        raise _conflict("This member already has an unused retake unlock")
    unlock = KnowledgeTestRetakeUnlock(
        organization_id=org_id,
        test_id=test.id,
        user_id=str(member),
        unlocked_by=str(current_user.id),
        note=(data.note or "").strip() or None,
    )
    db.add(unlock)
    await db.commit()
    await db.refresh(unlock)
    await log_audit_event(
        db=db,
        event_type="knowledge_test_retake_unlocked",
        event_category="training",
        severity="info",
        event_data={
            "test_id": test.id,
            "member_id": str(member),
            "unlock_id": unlock.id,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    return RetakeUnlockResponse.model_validate(unlock, from_attributes=True)


@router.delete(
    "/{test_id}/retake-unlocks/{unlock_id}", status_code=status.HTTP_204_NO_CONTENT
)
async def delete_retake_unlock(
    test_id: UUID,
    unlock_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Withdraw a retake unlock the member has not used.

    **Requires permission: training.manage**
    """
    test = await _get_test(db, test_id, current_user, for_update=True)
    unlock = (
        await db.execute(
            select(KnowledgeTestRetakeUnlock)
            .where(KnowledgeTestRetakeUnlock.id == str(unlock_id))
            .where(KnowledgeTestRetakeUnlock.test_id == test.id)
            .where(KnowledgeTestRetakeUnlock.organization_id == test.organization_id)
        )
    ).scalar_one_or_none()
    if unlock is None:
        raise _not_found("Retake unlock")
    if unlock.used_by_attempt_id:
        raise _conflict("This unlock has been used")
    await db.delete(unlock)
    await db.commit()


# ---------------------------------------------------------------- questions


async def check_question_refs(
    db: AsyncSession,
    org_id: str,
    data: QuestionWrite,
    *,
    test_id: str | None = None,
    bank_id: str | None = None,
) -> dict[str, Optional[str]]:
    """The question's topic and scenario, checked: the topic is the
    department's, and the scenario belongs to the same test or bank."""
    category_id = await validate_category(db, data.category_id, org_id)
    scenario_id = None
    if data.scenario_id is not None:
        owner = (
            KnowledgeTestScenario.test_id == test_id
            if test_id
            else KnowledgeTestScenario.bank_id == bank_id
        )
        scenario_id = (
            await db.execute(
                select(KnowledgeTestScenario.id)
                .where(KnowledgeTestScenario.id == str(data.scenario_id))
                .where(KnowledgeTestScenario.organization_id == org_id)
                .where(owner)
            )
        ).scalar_one_or_none()
        if scenario_id is None:
            raise _bad("Scenario not found")
    return {"category_id": category_id, "scenario_id": scenario_id}


async def next_sort_order(
    db: AsyncSession, model: Any, owner_column: Any, owner_id: str
) -> tuple[int, int]:
    """(rows the owner has, the next sort_order)."""
    count, top = (
        await db.execute(
            select(func.count(), func.max(model.sort_order)).where(
                owner_column == owner_id
            )
        )
    ).one()
    return int(count or 0), int(top or 0) + 1


async def _get_question(
    db: AsyncSession, test: KnowledgeTest, question_id: UUID
) -> KnowledgeTestQuestion:
    question: KnowledgeTestQuestion | None = (
        await db.execute(
            select(KnowledgeTestQuestion)
            .where(KnowledgeTestQuestion.id == str(question_id))
            .where(KnowledgeTestQuestion.test_id == test.id)
            .where(KnowledgeTestQuestion.organization_id == test.organization_id)
        )
    ).scalar_one_or_none()
    if question is None:
        raise _not_found("Question")
    return question


@router.post(
    "/{test_id}/questions",
    response_model=KnowledgeTestDetail,
    status_code=status.HTTP_201_CREATED,
)
async def add_question(
    test_id: UUID,
    data: QuestionWrite,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Add a question owned by this test.

    **Requires permission: training.manage**
    """
    test = await _get_test(db, test_id, current_user, for_update=True)
    count, next_order = await next_sort_order(
        db, KnowledgeTestQuestion, KnowledgeTestQuestion.test_id, test.id
    )
    if count >= MAX_QUESTIONS_PER_TEST:
        raise _bad(f"A test holds at most {MAX_QUESTIONS_PER_TEST} questions")
    refs = await check_question_refs(db, test.organization_id, data, test_id=test.id)
    question = KnowledgeTestQuestion(
        organization_id=test.organization_id,
        test_id=test.id,
        sort_order=data.sort_order if data.sort_order is not None else next_order,
        **question_fields(data),
        **refs,
    )
    db.add(question)
    await db.flush()
    if test.status == KnowledgeTestStatus.PUBLISHED.value:
        await assert_publishable(db, test)
    await db.commit()
    return await _detail(db, test, current_user)


@router.put("/{test_id}/questions/{question_id}", response_model=KnowledgeTestDetail)
async def replace_question(
    test_id: UUID,
    question_id: UUID,
    data: QuestionWrite,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Replace a question. Attempts already started keep the version they were
    given.

    **Requires permission: training.manage**
    """
    test = await _get_test(db, test_id, current_user, for_update=True)
    question = await _get_question(db, test, question_id)
    refs = await check_question_refs(db, test.organization_id, data, test_id=test.id)
    for key, value in {**question_fields(data), **refs}.items():
        setattr(question, key, value)
    if data.sort_order is not None:
        question.sort_order = data.sort_order
    await db.flush()
    if test.status == KnowledgeTestStatus.PUBLISHED.value:
        await assert_publishable(db, test)
    await db.commit()
    return await _detail(db, test, current_user)


@router.delete("/{test_id}/questions/{question_id}", response_model=KnowledgeTestDetail)
async def delete_question(
    test_id: UUID,
    question_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Delete a question. Attempts that were given it keep their copy.

    **Requires permission: training.manage**
    """
    test = await _get_test(db, test_id, current_user, for_update=True)
    question = await _get_question(db, test, question_id)
    await db.delete(question)
    await db.flush()
    if test.status == KnowledgeTestStatus.PUBLISHED.value:
        await assert_publishable(db, test)
    await db.commit()
    return await _detail(db, test, current_user)


# ---------------------------------------------------------------- scenarios


def scenario_fields(data: ScenarioWrite) -> dict[str, Any]:
    return {
        "title": data.title.strip(),
        "narrative": (data.narrative or "").strip() or None,
        "image_url": data.image_url,
        "locked_progression": data.locked_progression,
        "active": data.active,
    }


async def _get_scenario(
    db: AsyncSession, test: KnowledgeTest, scenario_id: UUID
) -> KnowledgeTestScenario:
    scenario = (
        await db.execute(
            select(KnowledgeTestScenario)
            .where(KnowledgeTestScenario.id == str(scenario_id))
            .where(KnowledgeTestScenario.test_id == test.id)
            .where(KnowledgeTestScenario.organization_id == test.organization_id)
        )
    ).scalar_one_or_none()
    if scenario is None:
        raise _not_found("Scenario")
    return scenario


@router.post(
    "/{test_id}/scenarios",
    response_model=KnowledgeTestDetail,
    status_code=status.HTTP_201_CREATED,
)
async def add_scenario(
    test_id: UUID,
    data: ScenarioWrite,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Add a scenario (a story several questions build on) owned by this test.
    Questions join it through their ``scenario_id``.

    **Requires permission: training.manage**
    """
    test = await _get_test(db, test_id, current_user, for_update=True)
    count, next_order = await next_sort_order(
        db, KnowledgeTestScenario, KnowledgeTestScenario.test_id, test.id
    )
    if count >= MAX_QUESTIONS_PER_TEST:
        raise _bad(f"A test holds at most {MAX_QUESTIONS_PER_TEST} scenarios")
    db.add(
        KnowledgeTestScenario(
            organization_id=test.organization_id,
            test_id=test.id,
            category_id=await validate_category(
                db, data.category_id, test.organization_id
            ),
            sort_order=data.sort_order if data.sort_order is not None else next_order,
            **scenario_fields(data),
        )
    )
    await db.commit()
    return await _detail(db, test, current_user)


@router.put("/{test_id}/scenarios/{scenario_id}", response_model=KnowledgeTestDetail)
async def replace_scenario(
    test_id: UUID,
    scenario_id: UUID,
    data: ScenarioWrite,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Replace a scenario's text and settings. Attempts already started keep the
    version they were given.

    **Requires permission: training.manage**
    """
    test = await _get_test(db, test_id, current_user, for_update=True)
    scenario = await _get_scenario(db, test, scenario_id)
    scenario.category_id = await validate_category(
        db, data.category_id, test.organization_id
    )
    for key, value in scenario_fields(data).items():
        setattr(scenario, key, value)
    if data.sort_order is not None:
        scenario.sort_order = data.sort_order
    await db.flush()
    if test.status == KnowledgeTestStatus.PUBLISHED.value:
        await assert_publishable(db, test)
    await db.commit()
    return await _detail(db, test, current_user)


@router.delete("/{test_id}/scenarios/{scenario_id}", response_model=KnowledgeTestDetail)
async def delete_scenario(
    test_id: UUID,
    scenario_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Delete a scenario. Its questions stay, as standalone questions.

    **Requires permission: training.manage**
    """
    test = await _get_test(db, test_id, current_user, for_update=True)
    scenario = await _get_scenario(db, test, scenario_id)
    await db.delete(scenario)
    await db.flush()
    if test.status == KnowledgeTestStatus.PUBLISHED.value:
        await assert_publishable(db, test)
    await db.commit()
    return await _detail(db, test, current_user)


# ---------------------------------------------------------------- sitting


async def _has_attempts_remaining(
    db: AsyncSession, user_id: str, requirement: TrainingRequirement
) -> bool:
    """Whether the requirement's cap would credit another attempt.

    Attempts are counted across both online attempts that count toward the
    requirement and officer-entered scores on the member's requirement
    progress, so linked department requirements (whose progress rows do not
    store ``progress_notes``) and program-owned requirements enforce
    ``max_attempts`` identically without double-counting online attempts. A
    satisfied requirement is not rationed. An attempt awaiting review counts
    as spent, like one still being sat.
    """
    if not requirement.max_attempts:
        return True
    from app.services.skills_testing_service import (
        attempt_cycle_start,
        lock_attempt_capacity,
    )
    from app.services.training_program_service import TrainingProgramService

    await lock_attempt_capacity(db, requirement.id)
    row_pairs = (
        await db.execute(
            select(RequirementProgress, ProgramEnrollment.program_id)
            .join(
                ProgramEnrollment,
                RequirementProgress.enrollment_id == ProgramEnrollment.id,
            )
            .where(
                ProgramEnrollment.user_id == user_id,
                ProgramEnrollment.status == EnrollmentStatus.ACTIVE,
                RequirementProgress.requirement_id == requirement.id,
            )
            .with_for_update(of=RequirementProgress)
        )
    ).all()
    rows = [progress for progress, _ in row_pairs]
    linked_by_program = (
        await TrainingProgramService(db).linked_requirement_ids(
            [str(program_id) for _, program_id in row_pairs]
        )
        if row_pairs
        else {}
    )
    linked_rows = [
        progress
        for progress, program_id in row_pairs
        if str(progress.requirement_id) in linked_by_program.get(str(program_id), set())
    ]
    owned_rows = [
        progress
        for progress, program_id in row_pairs
        if str(progress.requirement_id)
        not in linked_by_program.get(str(program_id), set())
    ]
    cycle_start = await attempt_cycle_start(db, user_id, str(requirement.id))
    attempt_rows = (
        await db.execute(
            select(
                KnowledgeTestAttempt.id,
                KnowledgeTestAttempt.status,
                KnowledgeTestAttempt.passed,
                KnowledgeTest.status,
            )
            .join(KnowledgeTest, KnowledgeTest.id == KnowledgeTestAttempt.test_id)
            .join(
                KnowledgeTestAttemptRequirement,
                KnowledgeTestAttemptRequirement.attempt_id == KnowledgeTestAttempt.id,
            )
            .where(
                KnowledgeTestAttempt.organization_id
                == str(requirement.organization_id),
                KnowledgeTestAttempt.user_id == str(user_id),
                KnowledgeTestAttemptRequirement.requirement_id == str(requirement.id),
                KnowledgeTestAttempt.status.in_(
                    (
                        KnowledgeAttemptStatus.SUBMITTED.value,
                        KnowledgeAttemptStatus.PENDING_REVIEW.value,
                        KnowledgeAttemptStatus.IN_PROGRESS.value,
                    )
                ),
                *(
                    [KnowledgeTestAttempt.started_at >= cycle_start]
                    if cycle_start
                    else []
                ),
            )
            .with_for_update(of=KnowledgeTestAttempt)
        )
    ).all()
    submitted = [
        (attempt_id, passed)
        for attempt_id, attempt_status, passed, _ in attempt_rows
        if attempt_status in _CLOSED
    ]
    in_progress_count = sum(
        1
        for _, attempt_status, _, test_status in attempt_rows
        if attempt_status == KnowledgeAttemptStatus.IN_PROGRESS.value
        and test_status == KnowledgeTestStatus.PUBLISHED.value
    )
    use_online_ledger = bool(linked_rows) or not owned_rows
    if any(r.status in _SATISFIED for r in rows) or (
        use_online_ledger and any(passed for _, passed in submitted)
    ):
        return True
    if use_online_ledger:
        submitted_ids = {str(attempt_id) for attempt_id, _ in submitted}
        officer_only = max(
            (
                sum(
                    1
                    for entry in (r.progress_notes or {}).get("test_attempts", [])
                    if str(entry.get("attempt_id") or "") not in submitted_ids
                )
                for r in rows
            ),
            default=0,
        )
        spent = len(submitted_ids) + officer_only + in_progress_count
    else:
        # Program-owned requirements keep their attempt ledger on
        # progress_notes["test_attempts"], which officer resets clear. An
        # attempt awaiting review is not on it yet, so it counts as open.
        pending = sum(
            1
            for _, attempt_status, _, _ in attempt_rows
            if attempt_status == KnowledgeAttemptStatus.PENDING_REVIEW.value
        )
        spent = (
            max(
                (
                    len((r.progress_notes or {}).get("test_attempts", []))
                    for r in owned_rows
                ),
                default=0,
            )
            + in_progress_count
            + pending
        )
    return spent < requirement.max_attempts


@router.post(
    "/{test_id}/attempts",
    response_model=AttemptResponse,
    status_code=status.HTTP_201_CREATED,
)
async def start_attempt(
    test_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Start (or resume) sitting a published test.

    A member has at most one open attempt per test; starting again returns it.
    A retake follows the test's retake rules (officer review of the last
    attempt, unlock, cooldown) and the linked requirements' attempt caps. The
    paper is drawn and frozen now — afresh for each retake unless the test
    reuses the last paper — and the correct answers are not sent.

    **Authentication required**
    """
    org_id = str(current_user.organization_id)
    user_id = str(current_user.id)
    test = await _get_test(db, test_id, current_user, for_update=True)
    if test.status != KnowledgeTestStatus.PUBLISHED.value:
        raise _bad("Only a published test can be sat")
    open_attempt = (
        await db.execute(
            select(KnowledgeTestAttempt)
            .where(KnowledgeTestAttempt.test_id == test.id)
            .where(KnowledgeTestAttempt.organization_id == org_id)
            .where(KnowledgeTestAttempt.user_id == user_id)
            .where(
                KnowledgeTestAttempt.status == KnowledgeAttemptStatus.IN_PROGRESS.value
            )
            .with_for_update()
        )
    ).scalar_one_or_none()
    if open_attempt is not None:
        if not _expired(open_attempt):
            return await _respond(
                db, open_attempt, test, current_user, current_user.display_name
            )
        # Its clock ran out unattended: grade what was saved, then start anew.
        await _finalize(db, open_attempt, org_id)
        test = await _get_test(db, test_id, current_user, for_update=True)

    previous = await attempt_history(db, test.id, org_id, user_id)
    unlocks = await _unused_unlocks(db, org_id, [test.id], user_id, for_update=True)
    retake = retake_status(test, previous, len(unlocks))
    if not retake.can_start:
        raise _conflict(retake.reason or "A retake is not available yet")
    # An unlock is spent only by a retake that needed it.
    spend_unlock = (
        bool(previous)
        and bool(unlocks)
        and not retake_status(test, previous, 0).can_start
    )

    requirements = (await _requirements_by_test(db, [test.id], org_id)).get(test.id, [])
    counted: list[TrainingRequirement] = []
    capped: list[TrainingRequirement] = []
    for requirement in sorted(requirements, key=lambda r: r.id):
        if await _has_attempts_remaining(db, user_id, requirement):
            counted.append(requirement)
        else:
            capped.append(requirement)
    if capped and not counted:
        raise _bad(f"Maximum attempts ({capped[0].max_attempts}) reached for this test")

    if previous and not test.retake_fresh_draw:
        snapshot = copy.deepcopy(previous[0].questions_snapshot or [])
    else:
        snapshot = await _draw_snapshot(db, test)
    started = _now()
    attempt = KnowledgeTestAttempt(
        organization_id=org_id,
        test_id=test.id,
        user_id=user_id,
        status=KnowledgeAttemptStatus.IN_PROGRESS.value,
        attempt_number=len(previous) + 1,
        started_at=started,
        expires_at=(
            started + timedelta(minutes=test.time_limit_minutes)
            if test.time_limit_minutes
            else None
        ),
        questions_snapshot=snapshot,
        answers={},
        passing_score=_effective_passing(test, requirements),
        show_correct_answers=bool(test.show_correct_answers),
        leave_limit=test.leave_limit,
        leaves=[],
    )
    db.add(attempt)
    await db.flush()
    for requirement in counted:
        db.add(
            KnowledgeTestAttemptRequirement(
                organization_id=org_id,
                attempt_id=attempt.id,
                requirement_id=requirement.id,
                passing_score=_requirement_passing(test, requirement, attempt),
            )
        )
    if spend_unlock:
        unlocks[0].used_by_attempt_id = attempt.id
    await db.commit()
    await db.refresh(attempt)
    return await _respond(db, attempt, test, current_user, current_user.display_name)


@router.get("/{test_id}/attempts", response_model=list[AttemptSummary])
async def list_attempts(
    test_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    at_station: AtStation = False,
):
    """
    Attempts at a test, newest first. Officers see everyone's; a member sees
    their own.

    **Authentication required**
    """
    test = await _get_test(db, test_id, current_user, at_station=at_station)
    query = (
        select(KnowledgeTestAttempt, User)
        .join(User, User.id == KnowledgeTestAttempt.user_id)
        .where(KnowledgeTestAttempt.test_id == test.id)
        .where(
            KnowledgeTestAttempt.organization_id == str(current_user.organization_id)
        )
    )
    if not _is_officer(current_user, at_station):
        query = query.where(KnowledgeTestAttempt.user_id == str(current_user.id))
    rows = (
        await db.execute(
            query.order_by(KnowledgeTestAttempt.started_at.desc()).limit(LIST_MAX)
        )
    ).all()
    return [_summary(attempt, user.display_name) for attempt, user in rows]
