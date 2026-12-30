"""
`GET /events/{id}/eligible-members` is a member-facing list: `events.manage`
reaches several operational positions, so the email column answers to the
same contact policy as the directory rather than being handed out raw.
"""

import uuid
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from app.api.v1.endpoints.events import get_eligible_members
from app.schemas.event import EligibleMemberResponse
from app.utils.contact_visibility import ContactPolicy

pytestmark = [pytest.mark.unit]

ORG = str(uuid.uuid4())


def _caller(*permissions: str) -> SimpleNamespace:
    return SimpleNamespace(
        id=str(uuid.uuid4()),
        organization_id=ORG,
        positions=[SimpleNamespace(permissions=list(permissions))],
        rank=None,
    )


def _member(profile_visibility=None, preferred_name=None) -> SimpleNamespace:
    return SimpleNamespace(
        id=str(uuid.uuid4()),
        first_name="Jordan",
        last_name="Smith",
        preferred_name=preferred_name,
        membership_number="42",
        email="jsmith@example.com",
        profile_visibility=profile_visibility,
    )


def _db(event, members) -> MagicMock:
    event_result = MagicMock()
    event_result.scalar_one_or_none = MagicMock(return_value=event)
    members_result = MagicMock()
    members_result.scalars = MagicMock(
        return_value=SimpleNamespace(all=lambda: members)
    )
    db = MagicMock()
    db.get = AsyncMock(return_value=None)
    db.execute = AsyncMock(side_effect=[event_result, members_result])
    return db


ALL_ON = ContactPolicy(
    show_email=True, show_phone=True, show_mobile=True, honor_member_choice=True
)


class TestEligibleMembersEmail:
    async def test_check_in_staff_do_not_see_an_email_the_member_hid(self):
        member = _member({"email": False})
        with patch(
            "app.api.v1.endpoints.events.load_contact_policy",
            new=AsyncMock(return_value=ALL_ON),
        ) as load:
            rows = await get_eligible_members(
                event_id=uuid.uuid4(),
                db=_db(SimpleNamespace(id="e1"), [member]),
                current_user=_caller("events.manage"),
            )

        assert rows[0]["email"] is None
        assert rows[0]["last_name"] == "Smith"
        assert load.await_args.kwargs["is_manager"] is False

    async def test_email_shown_where_the_policy_allows(self):
        member = _member(None)
        with patch(
            "app.api.v1.endpoints.events.load_contact_policy",
            new=AsyncMock(return_value=ALL_ON),
        ):
            rows = await get_eligible_members(
                event_id=uuid.uuid4(),
                db=_db(SimpleNamespace(id="e1"), [member]),
                current_user=_caller("events.manage"),
            )

        assert rows[0]["email"] == "jsmith@example.com"

    async def test_hidden_email_survives_response_model_validation(self):
        """A hidden email must not make FastAPI's response-model validation
        fail the whole roster.

        `test_check_in_staff_do_not_see_an_email_the_member_hid` above calls
        the endpoint function directly and never exercises FastAPI's
        `response_model=list[EligibleMemberResponse]` gate — the one that
        actually raised, because `email` was declared as a required `str`
        while `policy.email_for()` can return None. Constructing the schema
        directly is what catches a regression here; calling the endpoint
        function alone would not.
        """
        member = _member({"email": False})
        with patch(
            "app.api.v1.endpoints.events.load_contact_policy",
            new=AsyncMock(return_value=ALL_ON),
        ):
            rows = await get_eligible_members(
                event_id=uuid.uuid4(),
                db=_db(SimpleNamespace(id="e1"), [member]),
                current_user=_caller("events.manage"),
            )

        validated = EligibleMemberResponse(**rows[0])
        assert validated.email is None

    async def test_each_member_carries_their_preferred_name(self):
        """The check-in picker shows and searches the name a member goes by,
        so the payload has to carry it alongside the legal first name."""
        known_as = _member(None, preferred_name="Jo")
        plain = _member(None)
        with patch(
            "app.api.v1.endpoints.events.load_contact_policy",
            new=AsyncMock(return_value=ALL_ON),
        ):
            rows = await get_eligible_members(
                event_id=uuid.uuid4(),
                db=_db(SimpleNamespace(id="e1"), [known_as, plain]),
                current_user=_caller("events.manage"),
            )

        assert rows[0]["preferred_name"] == "Jo"
        assert rows[0]["first_name"] == "Jordan"
        assert rows[1]["preferred_name"] is None
        # Through the response_model too — a field the schema lacks is
        # silently dropped from the wire, whatever the handler returns.
        assert EligibleMemberResponse(**rows[0]).preferred_name == "Jo"

    async def test_members_manager_is_marked_as_such(self):
        with patch(
            "app.api.v1.endpoints.events.load_contact_policy",
            new=AsyncMock(return_value=ALL_ON),
        ) as load:
            await get_eligible_members(
                event_id=uuid.uuid4(),
                db=_db(SimpleNamespace(id="e1"), []),
                current_user=_caller("events.manage", "members.manage"),
            )

        assert load.await_args.kwargs["is_manager"] is True
