"""The rules behind Training Administration → Settings & Data → Categories.

Owner decision 2026-12-23: training officers add, rename and retire training
categories themselves.
"""

import uuid

import pytest
from fastapi import HTTPException
from sqlalchemy import select

from app.api.v1.endpoints.training import (
    create_category,
    delete_category,
    list_categories,
    update_category,
)
from app.models.audit import AuditLog
from app.models.training import TrainingCategory
from app.models.user import Organization, User, UserStatus
from app.schemas.training import TrainingCategoryCreate, TrainingCategoryUpdate

pytestmark = pytest.mark.integration


@pytest.fixture
async def officer(db_session):
    org = Organization(name="Category FD", slug=f"cat-{uuid.uuid4().hex[:8]}")
    db_session.add(org)
    await db_session.flush()
    key = uuid.uuid4().hex[:8]
    user = User(
        organization_id=org.id,
        username=f"officer-{key}",
        email=f"officer-{key}@example.test",
        first_name="Avery",
        last_name="Tester",
        status=UserStatus.ACTIVE,
    )
    db_session.add(user)
    await db_session.flush()
    return user


async def _add(db, user, name, **fields):
    return await create_category(TrainingCategoryCreate(name=name, **fields), db, user)


async def _edit(db, user, category, **fields):
    return await update_category(
        category.id, TrainingCategoryUpdate(**fields), db, user
    )


async def _refusal(call):
    with pytest.raises(HTTPException) as refused:
        await call
    assert refused.value.status_code == 400
    return refused.value.detail


class TestNames:
    async def test_a_name_already_in_use_is_refused(self, db_session, officer):
        await _add(db_session, officer, "EMS")
        fire = await _add(db_session, officer, "Fire")

        message = "There is already a category called “ems”."
        assert await _refusal(_add(db_session, officer, "ems ")) == message
        assert await _refusal(_edit(db_session, officer, fire, name="ems")) == message

    async def test_a_retired_name_points_at_the_retired_one(self, db_session, officer):
        ems = await _add(db_session, officer, "EMS")
        await delete_category(ems.id, db_session, officer)

        assert await _refusal(_add(db_session, officer, "EMS")) == (
            "“EMS” is a retired category. Restore it instead."
        )

    async def test_a_name_of_spaces_is_refused(self, db_session, officer):
        assert await _refusal(_add(db_session, officer, "   ")) == (
            "A category needs a name."
        )

    async def test_a_name_is_kept_without_the_spaces_around_it(
        self, db_session, officer
    ):
        assert (await _add(db_session, officer, " Fire ")).name == "Fire"

    async def test_changing_only_the_case_of_its_own_name(self, db_session, officer):
        ems = await _add(db_session, officer, "ems")

        assert (await _edit(db_session, officer, ems, name="EMS")).name == "EMS"


class TestSubcategories:
    async def test_one_level_only(self, db_session, officer):
        fire = await _add(db_session, officer, "Fire")
        ropes = await _add(db_session, officer, "Ropes", parent_category_id=fire.id)
        other = await _add(db_session, officer, "Other")

        nested = "“Ropes” is already inside another category, so it can't hold one."
        assert (
            await _refusal(
                _add(db_session, officer, "Knots", parent_category_id=ropes.id)
            )
            == nested
        )
        assert (
            await _refusal(
                _edit(db_session, officer, fire, parent_category_id=other.id)
            )
            == "“Fire” has subcategories, so it can't go inside another category."
        )
        assert (
            await _refusal(
                _edit(db_session, officer, other, parent_category_id=other.id)
            )
            == "A category can't go inside itself."
        )

    async def test_a_retired_category_cannot_take_one(self, db_session, officer):
        fire = await _add(db_session, officer, "Fire")
        await delete_category(fire.id, db_session, officer)

        assert (
            await _refusal(
                _add(db_session, officer, "Ropes", parent_category_id=fire.id)
            )
            == "“Fire” is retired. Restore it first."
        )


class TestRetiring:
    async def test_a_category_with_subcategories_is_not_retired_from_under_them(
        self, db_session, officer
    ):
        fire = await _add(db_session, officer, "Fire")
        ropes = await _add(db_session, officer, "Ropes", parent_category_id=fire.id)

        message = "“Fire” still has subcategories: Ropes. Move or retire them first."
        assert await _refusal(delete_category(fire.id, db_session, officer)) == message
        assert await _refusal(_edit(db_session, officer, fire, active=False)) == message

        await delete_category(ropes.id, db_session, officer)
        await delete_category(fire.id, db_session, officer)
        assert await list_categories(True, db_session, officer) == []

        # And back: the parent has to return before what was inside it.
        assert (
            await _refusal(_edit(db_session, officer, ropes, active=True))
            == "“Fire” is retired. Restore it first."
        )
        await _edit(db_session, officer, fire, active=True)
        await _edit(db_session, officer, ropes, active=True)
        shown = await list_categories(True, db_session, officer)
        assert [c.name for c in shown] == ["Fire", "Ropes"]

    async def test_a_restored_category_cannot_share_a_name_or_registry_code(
        self, db_session, officer
    ):
        old = await _add(db_session, officer, "Trauma")
        old.registry_code = "NCCR-T"
        await db_session.flush()
        await delete_category(old.id, db_session, officer)
        # What a registry import does once the first one is retired.
        db_session.add(
            TrainingCategory(
                organization_id=officer.organization_id,
                name="Trauma",
                registry_code="NCCR-T",
                active=True,
            )
        )
        await db_session.flush()

        assert await _refusal(_edit(db_session, officer, old, active=True)) == (
            "There is already a category called “Trauma”."
        )
        assert await _refusal(
            _edit(db_session, officer, old, active=True, name="Trauma 2")
        ) == (
            "“Trauma” already covers the same national registry topic (NCCR-T). "
            "Use that one."
        )


async def test_every_change_is_audited(db_session, officer):
    fire = await _add(db_session, officer, "Fire")
    await _edit(db_session, officer, fire, name="Firefighting")
    await delete_category(fire.id, db_session, officer)

    rows = (
        await db_session.execute(
            select(AuditLog.event_type)
            .where(AuditLog.user_id == str(officer.id))
            .order_by(AuditLog.id)
        )
    ).scalars()
    assert list(rows) == [
        "training_category_created",
        "training_category_updated",
        "training_category_retired",
    ]
