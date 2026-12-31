"""Each setup-checklist item counts the catalog its own page shows.

Medical stock and gear share one `inventory_categories` table, separated by
`item_type`, and the ordinary inventory API excludes `MEDICAL_ITEM_TYPES` from
every list it serves. So a count that does not make the same exclusion reports a
department "done" on the gear item on the strength of categories the gear page
never displays — which is the opposite of what a checklist is for, and worse
than having no item at all, because it says the work is finished.
"""

import uuid
from datetime import datetime, timezone

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.endpoints.organizations import get_setup_checklist
from app.models.integration import Integration
from app.models.inventory import InventoryCategory, ItemType
from app.models.user import Organization, Position, User, UserStatus

pytestmark = [pytest.mark.integration]


async def _org(db_session: AsyncSession) -> Organization:
    unique = str(uuid.uuid4())[:8]
    org = Organization(
        name=f"Checklist Test VFD {unique}",
        slug=f"checklist-test-{unique}",
        settings={"modules": {"inventory": True, "medical_supplies": True}},
    )
    db_session.add(org)
    await db_session.flush()
    return org


async def _category(
    db_session: AsyncSession, org: Organization, name: str, item_type: ItemType
) -> InventoryCategory:
    category = InventoryCategory(
        organization_id=org.id,
        name=f"{name}-{str(uuid.uuid4())[:8]}",
        item_type=item_type,
        active=True,
    )
    db_session.add(category)
    await db_session.flush()
    return category


def _caller(org: Organization) -> User:
    return User(organization_id=org.id, username="officer", email="o@example.com")


async def _item(db_session: AsyncSession, org: Organization, key: str):
    response = await get_setup_checklist(db_session, _caller(org))
    for item in response.items:
        if item.key == key:
            return item
    return None


class TestTheInventoryAndMedicalItemsCountSeparately:
    async def test_a_medical_category_alone_does_not_complete_the_gear_item(
        self, db_session: AsyncSession
    ):
        org = await _org(db_session)
        await _category(db_session, org, "Airway", ItemType.MEDICAL)

        gear = await _item(db_session, org, "inventory")

        assert gear is not None
        assert gear.count == 0
        assert gear.is_complete is False

    async def test_a_medical_category_does_complete_the_medical_item(
        self, db_session: AsyncSession
    ):
        org = await _org(db_session)
        await _category(db_session, org, "Airway", ItemType.MEDICAL)

        medical = await _item(db_session, org, "medical_supplies")

        assert medical is not None
        assert medical.count == 1
        assert medical.is_complete is True

    async def test_a_gear_category_alone_does_not_complete_the_medical_item(
        self, db_session: AsyncSession
    ):
        org = await _org(db_session)
        await _category(db_session, org, "Turnout Gear", ItemType.PPE)

        medical = await _item(db_session, org, "medical_supplies")

        assert medical is not None
        assert medical.count == 0
        assert medical.is_complete is False

    async def test_a_gear_category_completes_the_gear_item(
        self, db_session: AsyncSession
    ):
        org = await _org(db_session)
        await _category(db_session, org, "Turnout Gear", ItemType.PPE)

        gear = await _item(db_session, org, "inventory")

        assert gear is not None
        assert gear.count == 1
        assert gear.is_complete is True

    async def test_the_two_counts_do_not_overlap(self, db_session: AsyncSession):
        org = await _org(db_session)
        await _category(db_session, org, "Turnout Gear", ItemType.PPE)
        await _category(db_session, org, "Airway", ItemType.MEDICAL)
        await _category(db_session, org, "Nitrile Gloves", ItemType.MEDICAL)

        gear = await _item(db_session, org, "inventory")
        medical = await _item(db_session, org, "medical_supplies")

        assert gear is not None
        assert medical is not None
        assert (gear.count, medical.count) == (1, 2)


class TestTheMemberItemsCountCurrentMembersOnly:
    """A retired, dropped or deleted account is not on the roster. Counting it
    made the checklist disagree with Platform Analytics about the same
    department, and could mark "Get Members Signed In" done on the strength of
    people who have left."""

    async def _member(self, db_session, org, status, *, deleted=False):
        unique = str(uuid.uuid4())[:8]
        member = User(
            organization_id=org.id,
            username=f"m-{unique}",
            email=f"m-{unique}@example.com",
            status=status,
            last_login_at=datetime.now(timezone.utc),
            mfa_enabled=True,
            deleted_at=datetime.now(timezone.utc) if deleted else None,
        )
        db_session.add(member)
        await db_session.flush()

    async def test_former_and_deleted_accounts_are_left_out(
        self, db_session: AsyncSession
    ):
        org = await _org(db_session)
        await self._member(db_session, org, UserStatus.ACTIVE)
        await self._member(db_session, org, UserStatus.PROBATIONARY)
        await self._member(db_session, org, UserStatus.DECEASED)
        await self._member(db_session, org, UserStatus.DROPPED_VOLUNTARY)
        await self._member(db_session, org, UserStatus.ACTIVE, deleted=True)

        counts = {
            key: (await _item(db_session, org, key)).count
            for key in ("members", "members_signed_in")
        }

        assert counts == {"members": 2, "members_signed_in": 2}


class TestTheMfaItemCountsAdministrators:
    """It asks for MFA on the administrators' accounts. Any one member turning
    it on used to finish it, with every administrator still on a password."""

    async def _member(self, db_session, org, *, positions=(), mfa=False, **fields):
        unique = str(uuid.uuid4())[:8]
        member = User(
            organization_id=org.id,
            username=f"m-{unique}",
            email=f"m-{unique}@example.com",
            status=fields.get("status", UserStatus.ACTIVE),
            mfa_enabled=mfa,
        )
        member.positions = list(positions)
        db_session.add(member)
        await db_session.flush()

    async def _administrator(self, db_session, org) -> Position:
        position = Position(
            organization_id=org.id,
            name="IT Manager",
            slug=f"it-{str(uuid.uuid4())[:8]}",
            permissions=["*"],
        )
        db_session.add(position)
        await db_session.flush()
        return position

    async def test_an_ordinary_member_does_not_finish_it(self, db_session):
        org = await _org(db_session)
        admin = await self._administrator(db_session, org)
        await self._member(db_session, org, positions=[admin])
        await self._member(db_session, org, mfa=True)

        item = await _item(db_session, org, "mfa")

        assert (item.count, item.is_complete) == (0, False)

    async def test_it_waits_for_the_last_administrator(self, db_session):
        org = await _org(db_session)
        admin = await self._administrator(db_session, org)
        await self._member(db_session, org, positions=[admin], mfa=True)
        await self._member(db_session, org, positions=[admin])

        item = await _item(db_session, org, "mfa")

        assert (item.count, item.is_complete) == (1, False)

    async def test_it_is_done_when_every_current_administrator_has_it(self, db_session):
        org = await _org(db_session)
        admin = await self._administrator(db_session, org)
        await self._member(db_session, org, positions=[admin], mfa=True)
        await self._member(
            db_session, org, positions=[admin], status=UserStatus.DECEASED
        )
        await self._member(db_session, org)

        item = await _item(db_session, org, "mfa")

        assert (item.count, item.is_complete) == (1, True)


class TestTheRolesItemWaitsForAReview:
    async def test_the_seeded_positions_do_not_finish_it(self, db_session):
        org = await _org(db_session)
        for name in ("Chief", "Captain", "Member"):
            db_session.add(
                Position(
                    organization_id=org.id,
                    name=name,
                    slug=name.lower(),
                    permissions=[],
                )
            )
        await db_session.flush()

        item = await _item(db_session, org, "roles")

        assert (item.kind, item.is_complete) == ("review", False)

        org.settings = {**(org.settings or {}), "setup": {"acknowledged": ["roles"]}}
        await db_session.flush()

        assert (await _item(db_session, org, "roles")).is_complete is True


class TestTheIntegrationsItemCompletes:
    """The step was hard-coded incomplete, so no department could ever finish
    it. It counts what the Integrations page's Active tile counts."""

    async def _org_with_integrations(self, db_session):
        unique = str(uuid.uuid4())[:8]
        org = Organization(
            name=f"Checklist Test VFD {unique}",
            slug=f"checklist-test-{unique}",
            settings={"modules": {"integrations": True}},
        )
        db_session.add(org)
        await db_session.flush()
        return org

    async def _integration(self, db_session, org, integration_type, status, enabled):
        db_session.add(
            Integration(
                organization_id=org.id,
                integration_type=integration_type,
                name=integration_type,
                category="Messaging",
                status=status,
                config={},
                enabled=enabled,
            )
        )
        await db_session.flush()

    async def test_nothing_connected_leaves_it_open(self, db_session: AsyncSession):
        org = await self._org_with_integrations(db_session)
        await self._integration(db_session, org, "slack", "available", False)

        item = await _item(db_session, org, "integrations")

        assert item is not None
        assert (item.count, item.is_complete) == (0, False)

    async def test_a_connected_integration_completes_it(self, db_session: AsyncSession):
        org = await self._org_with_integrations(db_session)
        await self._integration(db_session, org, "slack", "connected", True)
        await self._integration(db_session, org, "discord", "available", False)

        item = await _item(db_session, org, "integrations")

        assert item is not None
        assert (item.count, item.is_complete) == (1, True)
