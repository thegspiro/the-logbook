"""The permission lookups report what the permission checks enforce.

They read a member's positions only, so a captain whose access comes from the
rank was listed with no permissions and told they had no admin access.
"""

import uuid

import pytest
from sqlalchemy import select
from sqlalchemy.orm import selectinload

from app.api.dependencies import _collect_user_permissions
from app.api.v1.endpoints.roles import (
    check_admin_access,
    get_my_permissions,
    get_user_permissions,
)
from app.models.user import User

pytestmark = pytest.mark.integration


@pytest.fixture
async def chief_by_rank(db_session, setup_org_and_admin):
    _, admin_id = setup_org_and_admin
    member = (
        await db_session.execute(
            select(User)
            .where(User.id == admin_id)
            .options(selectinload(User.positions))
        )
    ).scalar_one()
    member.rank = "fire_chief"
    member.positions = []
    await db_session.commit()
    await db_session.refresh(member, attribute_names=["positions", "rank"])
    return member


async def test_the_lookups_include_what_the_rank_grants(db_session, chief_by_rank):
    enforced = sorted(_collect_user_permissions(chief_by_rank))
    assert "members.manage" in enforced

    mine = await get_my_permissions(db=db_session, current_user=chief_by_rank)
    theirs = await get_user_permissions(
        user_id=uuid.UUID(str(chief_by_rank.id)),
        db=db_session,
        current_user=chief_by_rank,
    )
    access = await check_admin_access(db=db_session, current_user=chief_by_rank)

    assert mine.permissions == enforced
    assert theirs.permissions == enforced
    assert access["has_access"] is True
