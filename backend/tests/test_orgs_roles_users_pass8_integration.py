"""
App review B21 pass 8: three read-then-write races pass 7 left open.

Each test uses two real, independently committing sessions, because the
savepoint-based ``db_session`` fixture never truly commits and so cannot show
what a second transaction sees. Under InnoDB's REPEATABLE READ a plain SELECT
answers from the snapshot a transaction took at its first read -- in a
request, ``get_current_user`` -- so a write another request committed after
that moment stays invisible to it until it takes a locking read.

- A member's second save of a consent they had never answered (a double tap)
  inserted a second row against the unique (user, type) index and answered
  500 instead of recording the choice (ORU2-37, Pitfall #36).
- Replacing a member's service stints validated "one open stint, only while
  serving" against an unlocked copy of the member and the stints, so a drop
  committed meanwhile was undone: the closed stint was reopened on a dropped
  member (ORU2-38, Pitfall #27).
- Acknowledging a setup-checklist item built the new list from an unlocked
  read of the settings, so a second acknowledgement saved meanwhile was
  written over and lost (ORU2-39, Pitfall #27).
"""

import uuid
from datetime import date

import pytest
from fastapi import HTTPException
from sqlalchemy import func, select

from app.core.database import database_manager
from app.models.consent import ConsentType, UserConsent
from app.models.user import (
    MemberServicePeriod,
    Organization,
    Position,
    User,
    UserStatus,
)

pytestmark = [pytest.mark.integration]


@pytest.fixture
async def two_sessions(_initialize_database):
    factory = database_manager.session_factory
    sessions = [factory(), factory()]
    try:
        yield sessions
    finally:
        for session in sessions:
            await session.rollback()
            await session.close()


@pytest.fixture
async def committed_org(_initialize_database):
    """An organization committed for real, removed (with its rows) afterwards."""
    factory = database_manager.session_factory
    setup = factory()
    org = Organization(
        id=str(uuid.uuid4()),
        name="Pass 8",
        slug=f"p8-{uuid.uuid4().hex[:8]}",
        timezone="UTC",
        settings={},
    )
    org_id = org.id
    setup.add(org)
    await setup.commit()
    try:
        yield setup, org_id
    finally:
        await setup.rollback()
        await setup.execute(
            Organization.__table__.delete().where(Organization.id == org_id)
        )
        await setup.commit()
        await setup.close()


async def _member(session, org_id, positions=(), **fields) -> str:
    tag = uuid.uuid4().hex[:10]
    values = dict(
        id=str(uuid.uuid4()),
        organization_id=org_id,
        username=f"u-{tag}",
        email=f"{tag}@p8.test",
        first_name="Pat",
        last_name="Lee",
        password_hash="x",
        status=UserStatus.ACTIVE,
    )
    values.update(fields)
    user = User(**values)
    user.positions = list(positions)
    session.add(user)
    await session.flush()
    return user.id


async def _admin(session, org_id) -> str:
    position = Position(
        id=str(uuid.uuid4()),
        organization_id=org_id,
        name=f"P {uuid.uuid4().hex[:6]}",
        slug=f"p_{uuid.uuid4().hex[:6]}",
        permissions=["*"],
    )
    session.add(position)
    await session.flush()
    return await _member(session, org_id, [position])


async def test_a_second_first_time_consent_save_records_the_choice(
    committed_org, two_sessions
):
    from app.services.consent_service import ConsentService

    setup, org_id = committed_org
    member_id = await _member(setup, org_id)
    await setup.commit()
    session_a, session_b = two_sessions

    # The second tap's request has authenticated -- its snapshot is taken --
    # before the first tap's save commits.
    member_b = await session_b.get(User, member_id)
    member_a = await session_a.get(User, member_id)
    await ConsentService(session_a).set_consent(member_a, ConsentType.PHOTO_USE, True)
    await session_a.commit()

    row = await ConsentService(session_b).set_consent(
        member_b, ConsentType.PHOTO_USE, False
    )
    await session_b.commit()

    assert row.granted is False
    stored = (
        await setup.execute(
            select(func.count(), func.min(UserConsent.granted)).where(
                UserConsent.user_id == member_id,
                UserConsent.consent_type == ConsentType.PHOTO_USE,
            )
        )
    ).one()
    assert stored[0] == 1
    assert not stored[1]


async def test_a_stint_replacement_does_not_reopen_a_drop_made_meanwhile(
    committed_org, two_sessions
):
    from app.api.v1.endpoints.member_service_history import replace_service_periods
    from app.schemas.member_service import ServiceHistoryReplace
    from app.services.member_service_history_service import history_revision

    setup, org_id = committed_org
    admin_id = await _admin(setup, org_id)
    member_id = await _member(setup, org_id, hire_date=date(2015, 1, 1))
    stint = MemberServicePeriod(
        organization_id=org_id,
        user_id=member_id,
        start_date=None,
        end_date=None,
        counts_toward_service=True,
    )
    setup.add(stint)
    await setup.commit()
    stint_id = stint.id
    revision = history_revision([stint])
    session_a, session_b = two_sessions

    # The officer's save has authenticated before the drop commits.
    admin_b = await session_b.get(User, admin_id)

    member_a = await session_a.get(User, member_id)
    stint_a = await session_a.get(MemberServicePeriod, stint_id)
    member_a.status = UserStatus.DROPPED_VOLUNTARY
    stint_a.end_date = date(2024, 6, 1)
    stint_a.separation_status = UserStatus.DROPPED_VOLUNTARY.value
    await session_a.commit()

    payload = ServiceHistoryReplace.model_validate(
        {
            "periods": [{"id": stint_id, "start_date": None, "end_date": None}],
            "revision": revision,
            "hire_date": "2015-01-01",
        }
    )
    with pytest.raises(HTTPException) as refused:
        await replace_service_periods(
            user_id=member_id, payload=payload, db=session_b, current_user=admin_b
        )
    assert refused.value.status_code == 400
    await session_b.rollback()

    end_date = (
        await setup.execute(
            select(MemberServicePeriod.end_date).where(
                MemberServicePeriod.id == stint_id
            )
        )
    ).scalar_one()
    assert end_date == date(2024, 6, 1)


async def test_two_checklist_acknowledgements_both_stick(committed_org, two_sessions):
    from app.api.v1.endpoints.organizations import acknowledge_setup_checklist_item

    setup, org_id = committed_org
    admin_id = await _admin(setup, org_id)
    await setup.commit()
    session_a, session_b = two_sessions

    # The second acknowledgement has authenticated before the first commits.
    admin_b = await session_b.get(User, admin_id)
    admin_a = await session_a.get(User, admin_id)

    await acknowledge_setup_checklist_item(
        item_key="org_settings", acknowledged=True, db=session_a, current_user=admin_a
    )
    await acknowledge_setup_checklist_item(
        item_key="modules", acknowledged=True, db=session_b, current_user=admin_b
    )

    settings = (
        await setup.execute(
            select(Organization.settings)
            .where(Organization.id == org_id)
            .execution_options(populate_existing=True)
        )
    ).scalar_one()
    assert sorted(settings["setup"]["acknowledged"]) == ["modules", "org_settings"]
