"""
What the position list says an officer may give, and who is copied on a drop.

``GET /roles`` offered every position, and assigning one that grants more than
the caller holds is refused *and* reported as an escalation attempt, so an
officer following the screen raised security alerts. The list now carries the
server's own answer.

The copies on a member's property return email were read from the department's
settings, which no screen could change.
"""

import uuid
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from app.api.dependencies import within_grant_ceiling
from app.api.v1.endpoints import organizations as organizations_endpoint
from app.api.v1.endpoints import roles as roles_endpoint
from app.api.v1.endpoints import users as users_endpoint
from app.models.user import Organization, Position
from app.schemas.organization import MemberDropNotificationSettings
from app.schemas.role import RoleWithUserCount


@pytest.mark.unit
class TestWithinGrantCeiling:
    @pytest.mark.parametrize(
        ("permissions", "held", "expected"),
        [
            (["events.view"], {"events.view", "members.manage"}, True),
            (["events.view", "finance.manage"], {"events.view"}, False),
            (["finance.view", "finance.manage"], {"finance.*"}, True),
            (["*"], {"finance.*", "members.*"}, False),
            (["*"], {"*"}, True),
            ([], set(), True),
            (None, set(), True),
        ],
    )
    def test_nobody_gives_what_they_do_not_hold(self, permissions, held, expected):
        assert within_grant_ceiling(permissions, held) is expected


async def _org(db_session) -> Organization:
    org = Organization(
        id=str(uuid.uuid4()),
        name="Ceiling Department",
        slug=f"ceiling-{uuid.uuid4().hex[:8]}",
        timezone="UTC",
    )
    db_session.add(org)
    await db_session.flush()
    return org


def _officer(org: Organization, permissions: list[str]) -> SimpleNamespace:
    return SimpleNamespace(
        id=str(uuid.uuid4()),
        username="officer",
        organization_id=org.id,
        rank=None,
        status="active",
        positions=[SimpleNamespace(slug="coordinator", permissions=permissions)],
        roles=[SimpleNamespace(slug="coordinator", permissions=permissions)],
    )


@pytest.mark.integration
class TestTheListAgreesWithTheRefusal:
    async def test_can_assign_is_what_the_assignment_would_decide(
        self, db_session, monkeypatch
    ):
        monkeypatch.setattr(
            users_endpoint, "report_privilege_escalation_attempt", AsyncMock()
        )
        org = await _org(db_session)
        grants = {"helper": ["events.view"], "treasurer": ["finance.manage"]}
        positions = [
            Position(
                id=str(uuid.uuid4()),
                organization_id=org.id,
                name=slug.title(),
                slug=slug,
                permissions=permissions,
                is_system=False,
                priority=10,
            )
            for slug, permissions in grants.items()
        ]
        db_session.add_all(positions)
        await db_session.flush()
        officer = _officer(org, ["events.view", "members.manage", "positions.view"])

        listed = await roles_endpoint.list_roles(
            include_user_count=False, db=db_session, current_user=officer
        )
        offered = {
            row["slug"]: RoleWithUserCount.model_validate(row).can_assign
            for row in listed
        }

        decided = {}
        for position in positions:
            try:
                await users_endpoint._enforce_role_grant_ceiling(
                    officer, [position], db_session, None
                )
                decided[position.slug] = True
            except HTTPException:
                decided[position.slug] = False
        assert offered == decided == {"helper": True, "treasurer": False}


@pytest.mark.integration
class TestDepartureCopies:
    async def test_a_department_that_never_chose_reads_the_senders_defaults(
        self, db_session
    ):
        org = await _org(db_session)
        stored = await organizations_endpoint.get_member_drop_notification_settings(
            db=db_session, current_user=_officer(org, ["members.manage"])
        )
        assert stored == MemberDropNotificationSettings()

    async def test_a_save_replaces_the_section_and_nothing_else(
        self, db_session, monkeypatch
    ):
        audit = AsyncMock()
        monkeypatch.setattr(organizations_endpoint, "log_audit_event", audit)
        org = await _org(db_session)
        org.settings = {
            "station_mode": "single",
            "member_drop_notifications": {
                "cc_roles": ["quartermaster", "fire_chief"],
                "cc_emails": ["old@example.org"],
                "include_personal_email": True,
            },
        }
        await db_session.flush()
        officer = _officer(org, ["members.manage"])

        chosen = MemberDropNotificationSettings(
            cc_roles=["secretary"], cc_emails=[], include_personal_email=False
        )
        saved = await organizations_endpoint.update_member_drop_notification_settings(
            chosen, db=db_session, current_user=officer
        )

        assert saved == chosen
        await db_session.refresh(org)
        # The key and shape the drop itself reads (member_status.py).
        assert org.settings["member_drop_notifications"] == {
            "cc_roles": ["secretary"],
            "cc_emails": [],
            "include_personal_email": False,
        }
        assert org.settings["station_mode"] == "single"
        # Addresses are counted in the audit trail, not copied into it.
        assert audit.await_args.kwargs["event_data"]["cc_email_count"] == 0


@pytest.mark.unit
class TestDepartureCopyAddresses:
    def test_a_bad_address_is_refused(self):
        with pytest.raises(ValidationError):
            MemberDropNotificationSettings(cc_emails=["records"])
