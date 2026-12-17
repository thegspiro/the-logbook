"""
The department's knowledge-test library: topic categories and reusable
question banks.

A bank's questions and scenarios are shared by every test linked to it; a
test draws from its own questions plus its banks', sliced by the draw rules
on the test. Topics tag questions so draw rules can ask for, say, three
HazMat questions. All of it is officer-only (``training.manage``).
"""

from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import require_permission
from app.api.v1.endpoints.knowledge_tests import (
    LIST_MAX,
    check_question_refs,
    lock_published_tests,
    next_sort_order,
    owned_content,
    recheck_published_tests,
    scenario_fields,
    validate_category,
)
from app.core.audit import log_audit_event
from app.core.database import get_db
from app.models.knowledge_test import (
    KnowledgeQuestionBank,
    KnowledgeTest,
    KnowledgeTestBankLink,
    KnowledgeTestDrawRule,
    KnowledgeTestQuestion,
    KnowledgeTestScenario,
    KnowledgeTopicCategory,
)
from app.models.user import User
from app.schemas.knowledge_test import (
    MAX_QUESTIONS_PER_TEST,
    BankDetail,
    BankResponse,
    BankUpdate,
    BankWrite,
    CategoryResponse,
    CategoryWrite,
    LinkedRef,
    QuestionWrite,
    ScenarioWrite,
)
from app.services.knowledge_test_questions import question_fields
from app.utils.model_updates import apply_updates

router = APIRouter()

# A bank is meant to be bigger than any one paper drawn from it.
MAX_QUESTIONS_PER_BANK = MAX_QUESTIONS_PER_TEST * 5
MAX_CATEGORIES = 500


def _not_found(what: str) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_404_NOT_FOUND, detail=f"{what} not found"
    )


def _conflict(detail: str) -> HTTPException:
    return HTTPException(status_code=status.HTTP_409_CONFLICT, detail=detail)


# ---------------------------------------------------------------- topics


async def _get_category(
    db: AsyncSession, category_id: UUID, user: User
) -> KnowledgeTopicCategory:
    category = (
        await db.execute(
            select(KnowledgeTopicCategory)
            .where(KnowledgeTopicCategory.id == str(category_id))
            .where(KnowledgeTopicCategory.organization_id == str(user.organization_id))
        )
    ).scalar_one_or_none()
    if category is None:
        raise _not_found("Topic category")
    return category


async def _assert_name_free(
    db: AsyncSession, org_id: str, name: str, exclude_id: str | None = None
) -> None:
    query = (
        select(KnowledgeTopicCategory.id)
        .where(KnowledgeTopicCategory.organization_id == org_id)
        .where(KnowledgeTopicCategory.name == name)
    )
    if exclude_id:
        query = query.where(KnowledgeTopicCategory.id != exclude_id)
    if (await db.execute(query.limit(1))).scalar_one_or_none() is not None:
        raise _conflict("A topic with this name already exists")


async def _category_responses(
    db: AsyncSession, categories: list[KnowledgeTopicCategory], org_id: str
) -> list[CategoryResponse]:
    ids = [c.id for c in categories]
    counts: dict[Any, Any] = {}
    if ids:
        counts = dict(
            (
                await db.execute(
                    select(KnowledgeTestQuestion.category_id, func.count())
                    .where(KnowledgeTestQuestion.category_id.in_(ids))
                    .where(KnowledgeTestQuestion.organization_id == org_id)
                    .group_by(KnowledgeTestQuestion.category_id)
                )
            ).all()
        )
    return [
        CategoryResponse(
            id=c.id,
            name=c.name,
            description=c.description,
            active=bool(c.active),
            question_count=int(counts.get(c.id, 0)),
        )
        for c in categories
    ]


@router.get("/categories", response_model=list[CategoryResponse])
async def list_categories(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    List the department's topic categories (HazMat, EMS, ...).

    **Requires permission: training.manage**
    """
    org_id = str(current_user.organization_id)
    categories = list(
        (
            await db.execute(
                select(KnowledgeTopicCategory)
                .where(KnowledgeTopicCategory.organization_id == org_id)
                .order_by(KnowledgeTopicCategory.name, KnowledgeTopicCategory.id)
                .limit(MAX_CATEGORIES)
            )
        )
        .scalars()
        .all()
    )
    return await _category_responses(db, categories, org_id)


@router.post(
    "/categories",
    response_model=CategoryResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_category(
    data: CategoryWrite,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Create a topic category. Names are unique within the department.

    **Requires permission: training.manage**
    """
    org_id = str(current_user.organization_id)
    await _assert_name_free(db, org_id, data.name)
    category = KnowledgeTopicCategory(
        organization_id=org_id,
        name=data.name,
        description=(data.description or "").strip() or None,
        active=data.active,
    )
    db.add(category)
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise _conflict("A topic with this name already exists") from None
    await db.refresh(category)
    return (await _category_responses(db, [category], org_id))[0]


@router.put("/categories/{category_id}", response_model=CategoryResponse)
async def update_category(
    category_id: UUID,
    data: CategoryWrite,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Rename, describe or retire a topic category.

    **Requires permission: training.manage**
    """
    org_id = str(current_user.organization_id)
    category = await _get_category(db, category_id, current_user)
    await _assert_name_free(db, org_id, data.name, exclude_id=category.id)
    category.name = data.name
    category.description = (data.description or "").strip() or None
    category.active = data.active
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise _conflict("A topic with this name already exists") from None
    await db.refresh(category)
    return (await _category_responses(db, [category], org_id))[0]


@router.delete("/categories/{category_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_category(
    category_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Delete a topic category. Its questions become untagged. Refused while a
    draw rule asks for the topic, since removing it would change what that
    test draws.

    **Requires permission: training.manage**
    """
    category = await _get_category(db, category_id, current_user)
    used = (
        await db.execute(
            select(KnowledgeTestDrawRule.id)
            .where(KnowledgeTestDrawRule.category_id == category.id)
            .where(KnowledgeTestDrawRule.organization_id == category.organization_id)
            .limit(1)
        )
    ).scalar_one_or_none()
    if used is not None:
        raise _conflict("A test's draw rule uses this topic. Remove the rule first.")
    await db.delete(category)
    await db.commit()


# ---------------------------------------------------------------- banks


async def _get_bank(
    db: AsyncSession, bank_id: UUID, user: User, *, for_update: bool = False
) -> KnowledgeQuestionBank:
    query = (
        select(KnowledgeQuestionBank)
        .where(KnowledgeQuestionBank.id == str(bank_id))
        .where(KnowledgeQuestionBank.organization_id == str(user.organization_id))
    )
    if for_update:
        # Tests first, then the bank: the order every bank change takes.
        await lock_published_tests(db, str(user.organization_id), str(bank_id))
        query = query.with_for_update()
    bank = (await db.execute(query)).scalar_one_or_none()
    if bank is None:
        raise _not_found("Question bank")
    return bank


async def _bank_responses(
    db: AsyncSession, banks: list[KnowledgeQuestionBank], org_id: str
) -> list[BankResponse]:
    ids = [b.id for b in banks]
    if not ids:
        return []
    counts: dict[str, list[int]] = {}
    for bank_id, active, count in (
        await db.execute(
            select(
                KnowledgeTestQuestion.bank_id,
                KnowledgeTestQuestion.active,
                func.count(),
            )
            .where(KnowledgeTestQuestion.bank_id.in_(ids))
            .where(KnowledgeTestQuestion.organization_id == org_id)
            .group_by(KnowledgeTestQuestion.bank_id, KnowledgeTestQuestion.active)
        )
    ).all():
        if bank_id is None:
            continue
        entry = counts.setdefault(bank_id, [0, 0])
        entry[0] += count
        if active:
            entry[1] += count
    tests: dict[str, list[LinkedRef]] = {}
    for bank_id, test_id, name in (
        await db.execute(
            select(KnowledgeTestBankLink.bank_id, KnowledgeTest.id, KnowledgeTest.name)
            .join(KnowledgeTest, KnowledgeTest.id == KnowledgeTestBankLink.test_id)
            .where(KnowledgeTestBankLink.bank_id.in_(ids))
            .where(KnowledgeTestBankLink.organization_id == org_id)
            .where(KnowledgeTest.organization_id == org_id)
            .order_by(KnowledgeTest.name, KnowledgeTest.id)
        )
    ).all():
        tests.setdefault(bank_id, []).append(LinkedRef(id=test_id, name=name))
    return [
        BankResponse(
            id=b.id,
            name=b.name,
            description=b.description,
            active=bool(b.active),
            question_count=counts.get(b.id, [0, 0])[0],
            active_question_count=counts.get(b.id, [0, 0])[1],
            tests=tests.get(b.id, []),
            created_at=b.created_at,
            updated_at=b.updated_at,
        )
        for b in banks
    ]


async def _bank_detail(db: AsyncSession, bank: KnowledgeQuestionBank) -> BankDetail:
    base = (await _bank_responses(db, [bank], bank.organization_id))[0]
    questions, scenarios = await owned_content(
        db, bank.organization_id, bank_id=bank.id
    )
    return BankDetail(**base.model_dump(), questions=questions, scenarios=scenarios)


@router.get("/banks", response_model=list[BankResponse])
async def list_banks(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    List the department's reusable question banks, with the tests using each.

    **Requires permission: training.manage**
    """
    org_id = str(current_user.organization_id)
    banks = list(
        (
            await db.execute(
                select(KnowledgeQuestionBank)
                .where(KnowledgeQuestionBank.organization_id == org_id)
                .order_by(KnowledgeQuestionBank.name, KnowledgeQuestionBank.id)
                .limit(LIST_MAX)
            )
        )
        .scalars()
        .all()
    )
    return await _bank_responses(db, banks, org_id)


@router.post("/banks", response_model=BankDetail, status_code=status.HTTP_201_CREATED)
async def create_bank(
    data: BankWrite,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Create a reusable question bank.

    **Requires permission: training.manage**
    """
    bank = KnowledgeQuestionBank(
        organization_id=str(current_user.organization_id),
        name=data.name,
        description=(data.description or "").strip() or None,
        active=data.active,
        created_by=str(current_user.id),
    )
    db.add(bank)
    await db.commit()
    await db.refresh(bank)
    await log_audit_event(
        db=db,
        event_type="knowledge_bank_created",
        event_category="training",
        severity="info",
        event_data={"bank_id": bank.id, "name": bank.name},
        user_id=str(current_user.id),
        username=current_user.username,
    )
    return await _bank_detail(db, bank)


@router.get("/banks/{bank_id}", response_model=BankDetail)
async def get_bank(
    bank_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Get a bank with its questions (and their answers) and scenarios.

    **Requires permission: training.manage**
    """
    return await _bank_detail(db, await _get_bank(db, bank_id, current_user))


@router.patch("/banks/{bank_id}", response_model=BankDetail)
async def update_bank(
    bank_id: UUID,
    data: BankUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Rename, describe, or retire a bank. Retiring one is refused while a
    published test could no longer draw a paper without it.

    **Requires permission: training.manage**
    """
    bank = await _get_bank(db, bank_id, current_user, for_update=True)
    try:
        apply_updates(
            bank,
            data.model_dump(exclude_unset=True),
            skip={"id", "organization_id", "created_by"},
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from None
    await db.flush()
    await recheck_published_tests(db, bank.organization_id, bank_id=bank.id)
    await db.commit()
    await db.refresh(bank)
    return await _bank_detail(db, bank)


@router.delete("/banks/{bank_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_bank(
    bank_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Delete a bank and its questions. Refused while any test draws from it;
    attempts already given its questions keep their copies.

    **Requires permission: training.manage**
    """
    bank = await _get_bank(db, bank_id, current_user, for_update=True)
    linked = (
        await db.execute(
            select(KnowledgeTestBankLink.id)
            .where(KnowledgeTestBankLink.bank_id == bank.id)
            .where(KnowledgeTestBankLink.organization_id == bank.organization_id)
            .limit(1)
        )
    ).scalar_one_or_none()
    if linked is not None:
        raise _conflict("A test draws from this bank. Unlink it first.")
    name = bank.name
    await db.delete(bank)
    await db.commit()
    await log_audit_event(
        db=db,
        event_type="knowledge_bank_deleted",
        event_category="training",
        severity="warning",
        event_data={"bank_id": str(bank_id), "name": name},
        user_id=str(current_user.id),
        username=current_user.username,
    )


async def _get_bank_question(
    db: AsyncSession, bank: KnowledgeQuestionBank, question_id: UUID
) -> KnowledgeTestQuestion:
    question = (
        await db.execute(
            select(KnowledgeTestQuestion)
            .where(KnowledgeTestQuestion.id == str(question_id))
            .where(KnowledgeTestQuestion.bank_id == bank.id)
            .where(KnowledgeTestQuestion.organization_id == bank.organization_id)
        )
    ).scalar_one_or_none()
    if question is None:
        raise _not_found("Question")
    return question


@router.post(
    "/banks/{bank_id}/questions",
    response_model=BankDetail,
    status_code=status.HTTP_201_CREATED,
)
async def add_bank_question(
    bank_id: UUID,
    data: QuestionWrite,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Add a question to a bank.

    **Requires permission: training.manage**
    """
    bank = await _get_bank(db, bank_id, current_user, for_update=True)
    count, next_order = await next_sort_order(
        db, KnowledgeTestQuestion, KnowledgeTestQuestion.bank_id, bank.id
    )
    if count >= MAX_QUESTIONS_PER_BANK:
        raise HTTPException(
            status_code=400,
            detail=f"A bank holds at most {MAX_QUESTIONS_PER_BANK} questions",
        )
    refs = await check_question_refs(db, bank.organization_id, data, bank_id=bank.id)
    db.add(
        KnowledgeTestQuestion(
            organization_id=bank.organization_id,
            bank_id=bank.id,
            sort_order=data.sort_order if data.sort_order is not None else next_order,
            **question_fields(data),
            **refs,
        )
    )
    await db.flush()
    await recheck_published_tests(db, bank.organization_id, bank_id=bank.id)
    await db.commit()
    return await _bank_detail(db, bank)


@router.put("/banks/{bank_id}/questions/{question_id}", response_model=BankDetail)
async def replace_bank_question(
    bank_id: UUID,
    question_id: UUID,
    data: QuestionWrite,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Replace a bank question. Every test drawing from the bank gets the new
    version from its next attempt; attempts already started keep theirs.

    **Requires permission: training.manage**
    """
    bank = await _get_bank(db, bank_id, current_user, for_update=True)
    question = await _get_bank_question(db, bank, question_id)
    refs = await check_question_refs(db, bank.organization_id, data, bank_id=bank.id)
    for key, value in {**question_fields(data), **refs}.items():
        setattr(question, key, value)
    if data.sort_order is not None:
        question.sort_order = data.sort_order
    await db.flush()
    await recheck_published_tests(db, bank.organization_id, bank_id=bank.id)
    await db.commit()
    return await _bank_detail(db, bank)


@router.delete("/banks/{bank_id}/questions/{question_id}", response_model=BankDetail)
async def delete_bank_question(
    bank_id: UUID,
    question_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Delete a bank question. Refused while a published test could no longer
    draw a paper without it.

    **Requires permission: training.manage**
    """
    bank = await _get_bank(db, bank_id, current_user, for_update=True)
    question = await _get_bank_question(db, bank, question_id)
    await db.delete(question)
    await db.flush()
    await recheck_published_tests(db, bank.organization_id, bank_id=bank.id)
    await db.commit()
    return await _bank_detail(db, bank)


async def _get_bank_scenario(
    db: AsyncSession, bank: KnowledgeQuestionBank, scenario_id: UUID
) -> KnowledgeTestScenario:
    scenario = (
        await db.execute(
            select(KnowledgeTestScenario)
            .where(KnowledgeTestScenario.id == str(scenario_id))
            .where(KnowledgeTestScenario.bank_id == bank.id)
            .where(KnowledgeTestScenario.organization_id == bank.organization_id)
        )
    ).scalar_one_or_none()
    if scenario is None:
        raise _not_found("Scenario")
    return scenario


@router.post(
    "/banks/{bank_id}/scenarios",
    response_model=BankDetail,
    status_code=status.HTTP_201_CREATED,
)
async def add_bank_scenario(
    bank_id: UUID,
    data: ScenarioWrite,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Add a scenario to a bank. Bank questions join it through their
    ``scenario_id`` and are drawn together, in order.

    **Requires permission: training.manage**
    """
    bank = await _get_bank(db, bank_id, current_user, for_update=True)
    count, next_order = await next_sort_order(
        db, KnowledgeTestScenario, KnowledgeTestScenario.bank_id, bank.id
    )
    if count >= MAX_QUESTIONS_PER_BANK:
        raise HTTPException(
            status_code=400,
            detail=f"A bank holds at most {MAX_QUESTIONS_PER_BANK} scenarios",
        )
    db.add(
        KnowledgeTestScenario(
            organization_id=bank.organization_id,
            bank_id=bank.id,
            category_id=await validate_category(
                db, data.category_id, bank.organization_id
            ),
            sort_order=data.sort_order if data.sort_order is not None else next_order,
            **scenario_fields(data),
        )
    )
    await db.commit()
    return await _bank_detail(db, bank)


@router.put("/banks/{bank_id}/scenarios/{scenario_id}", response_model=BankDetail)
async def replace_bank_scenario(
    bank_id: UUID,
    scenario_id: UUID,
    data: ScenarioWrite,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Replace a bank scenario's text and settings.

    **Requires permission: training.manage**
    """
    bank = await _get_bank(db, bank_id, current_user, for_update=True)
    scenario = await _get_bank_scenario(db, bank, scenario_id)
    scenario.category_id = await validate_category(
        db, data.category_id, bank.organization_id
    )
    for key, value in scenario_fields(data).items():
        setattr(scenario, key, value)
    if data.sort_order is not None:
        scenario.sort_order = data.sort_order
    await db.flush()
    await recheck_published_tests(db, bank.organization_id, bank_id=bank.id)
    await db.commit()
    return await _bank_detail(db, bank)


@router.delete("/banks/{bank_id}/scenarios/{scenario_id}", response_model=BankDetail)
async def delete_bank_scenario(
    bank_id: UUID,
    scenario_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Delete a bank scenario. Its questions stay, as standalone questions.

    **Requires permission: training.manage**
    """
    bank = await _get_bank(db, bank_id, current_user, for_update=True)
    scenario = await _get_bank_scenario(db, bank, scenario_id)
    await db.delete(scenario)
    await db.flush()
    await recheck_published_tests(db, bank.organization_id, bank_id=bank.id)
    await db.commit()
    return await _bank_detail(db, bank)
