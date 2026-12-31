"""
A Chief is the Chief whether the member record says so by rank or by position.

The member screens set Chief in the Rank field and keep the seeded Chief
position out of every picker, so a department's Chief holds the rank and no
position row. Everything reserved to or addressed to "the Chief" looked for the
position, and so found nobody: leave and waiver decisions fell through to other
officers, no one could record a requirement override, and notices, letters and
the leave settings behaved as if the office were vacant.
"""

import uuid

import pytest
from sqlalchemy import select
from sqlalchemy.orm import selectinload

from app.core.constants import CHIEF_POSITION_SLUGS
from app.models.user import Organization, Position, User, UserStatus
from app.services.attendance_waiver_service import AttendanceWaiverService
from app.services.cert_alert_service import CertAlertService
from app.services.compliance_config_service import ComplianceConfigService
from app.services.email_template_service import EmailTemplateService
from app.services.finance_budget_ownership import (
    position_holders_query,
    user_holds_position,
)
from app.services.leave_request_service import LeaveRequestService
from app.services.membership_pipeline_service import _approval_roles_held
from app.services.officer_service import OfficerService
from app.services.org_chart_service import OrgChartService
from app.services.position_recipients import current_holder_ids
from app.services.requirement_override_service import holds_chief_position
from app.services.storefront_notification_service import (
    StorefrontNotificationService,
)

pytestmark = pytest.mark.integration


class _Dept:
    def __init__(self, db, org):
        self.db, self.org = db, org

    async def position(self, name, slug, *, is_system=True) -> Position:
        position = Position(
            id=str(uuid.uuid4()),
            organization_id=self.org.id,
            name=name,
            slug=slug,
            permissions=[],
            is_system=is_system,
            priority=10,
        )
        self.db.add(position)
        await self.db.flush()
        return position

    async def member(self, first, *, rank=None, positions=(), status=None) -> User:
        user = User(
            id=str(uuid.uuid4()),
            organization_id=self.org.id,
            username=f"{first.lower()}-{uuid.uuid4().hex[:8]}",
            email=f"{first.lower()}-{uuid.uuid4().hex[:8]}@example.org",
            first_name=first,
            last_name="Avery",
            rank=rank,
            status=status or UserStatus.ACTIVE,
            positions=list(positions),
        )
        self.db.add(user)
        await self.db.flush()
        return user

    async def loaded(self, user) -> User:
        return (
            await self.db.execute(
                select(User)
                .where(User.id == user.id)
                .options(selectinload(User.positions))
            )
        ).scalar_one()


async def _department(db) -> _Dept:
    org = Organization(
        id=str(uuid.uuid4()),
        name="Rank Department",
        slug=f"rank-{uuid.uuid4().hex[:8]}",
        timezone="UTC",
    )
    db.add(org)
    await db.flush()
    return _Dept(db, org)


@pytest.fixture
async def dept(db_session):
    d = await _department(db_session)
    d.chief_position = await d.position("Chief", "fire_chief")
    d.chief = await d.member("Casey", rank="fire_chief")
    d.other = await d.member("Morgan", rank="firefighter")
    return d


class TestTheChiefByRankIsFound:
    async def test_for_leave_decisions_and_the_leave_settings(self, db_session, dept):
        service = LeaveRequestService(db_session)
        settings = await service.get_settings(dept.org.id)

        pool = await service._pool(str(dept.org.id), settings)
        response = await service.settings_response(dept.org.id)

        assert pool.chiefs == {dept.chief.id}
        # The settings screen calls a chosen position with no holder vacant.
        assert {p.name: p.holder_count for p in response.available_positions} == {
            "Chief": 1
        }

    async def test_for_attendance_waivers(self, db_session, dept):
        service = AttendanceWaiverService(db_session)
        held = await service._holder_ids(
            str(dept.org.id), Position.slug.in_(CHIEF_POSITION_SLUGS)
        )
        assert held == {dept.chief.id}

    async def test_for_requirement_overrides_and_application_sign_offs(
        self, db_session, dept
    ):
        chief, other = await dept.loaded(dept.chief), await dept.loaded(dept.other)
        assert holds_chief_position(chief) is True
        assert holds_chief_position(other) is False
        assert "chief" in _approval_roles_held(chief)
        assert "chief" not in _approval_roles_held(other)

    async def test_for_letters_signed_by_the_chief(self, db_session, dept):
        offices = await OfficerService(db_session).resolve(str(dept.org.id))
        chief = next(o for o in offices if o["office_key"] == "chief")
        assert chief["name"] == "Casey Avery"

    async def test_for_notices(self, db_session, dept):
        org_id = str(dept.org.id)
        assert await current_holder_ids(db_session, org_id, ["chief"]) == {
            dept.chief.id
        }
        assert await StorefrontNotificationService(db_session).get_admin_user_ids(
            org_id
        ) == [dept.chief.id]
        assert await CertAlertService(db_session)._get_officer_emails(
            org_id, CHIEF_POSITION_SLUGS
        ) == [dept.chief.email]
        assert await EmailTemplateService(db_session).position_holder_emails(
            org_id, [dept.chief_position.id]
        ) == [dept.chief.email]
        listed = await ComplianceConfigService(db_session).get_available_positions(
            org_id
        )
        assert [(p["name"], p["holders"]) for p in listed] == [("Chief", 1)]

    async def test_for_a_position_named_on_a_budget_or_the_chart(
        self, db_session, dept
    ):
        org_id, position_id = str(dept.org.id), dept.chief_position.id
        holders = await db_session.execute(position_holders_query(org_id, position_id))
        assert [u.id for u in holders.scalars()] == [dept.chief.id]
        assert await user_holds_position(db_session, org_id, dept.chief.id, position_id)
        assert not await user_holds_position(
            db_session, org_id, dept.other.id, position_id
        )
        seats = await OrgChartService(db_session)._position_holders(
            org_id, {position_id}
        )
        assert [h["user_id"] for h in seats[position_id]] == [dept.chief.id]


class TestNobodyElseIs:
    async def test_rank_and_position_together_count_once(self, db_session, dept):
        both = await dept.member(
            "Robin", rank="fire_chief", positions=[dept.chief_position]
        )
        holders = await db_session.execute(
            position_holders_query(str(dept.org.id), dept.chief_position.id)
        )
        assert sorted(u.id for u in holders.scalars()) == sorted(
            [dept.chief.id, both.id]
        )

    async def test_an_office_of_the_departments_own_is_not_the_rank(
        self, db_session, dept
    ):
        own = await dept.position("Firefighter", "firefighter", is_system=False)
        holder = await dept.member("Quinn", positions=[own])
        holders = await db_session.execute(
            position_holders_query(str(dept.org.id), own.id)
        )
        # Morgan has the firefighter rank, not this office.
        assert [u.id for u in holders.scalars()] == [holder.id]

    async def test_another_departments_chief_and_a_former_one_are_left_out(
        self, db_session, dept
    ):
        await dept.member("Gale", rank="fire_chief", status=UserStatus.DECEASED)
        elsewhere = await _department(db_session)
        await elsewhere.member("Reese", rank="fire_chief")
        assert await current_holder_ids(db_session, dept.org.id, ["chief"]) == {
            dept.chief.id
        }
