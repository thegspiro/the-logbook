"""IT & Backup Contacts can be read and changed after setup (ONB2-31).

Setup stored them and every one is emailed on a password-reset request, but
nothing outside setup read or wrote the list: ``GET /organization/settings``
always answered with an empty one.
"""

import uuid
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest
from pydantic import ValidationError
from sqlalchemy import select

import app.api.v1.endpoints.organizations as orgs
from app.models.user import Organization
from app.schemas.organization import ITTeamUpdate
from app.services.organization_service import OrganizationService

STORED = {
    "members": [
        {
            "name": "Dana Lee",
            "email": "dana@example.org",
            "phone": "703-555-0100",
            "role": "IT Manager",
            "rank": "",
        }
    ],
    "backup_access": {"email": "backup@example.org", "phone": "703-555-0102"},
}


async def _org(db_session, it_team):
    org = Organization(
        id=str(uuid.uuid4()),
        name="IT Contacts FD",
        slug=f"it-contacts-{uuid.uuid4().hex[:8]}",
        timezone="UTC",
        settings={"it_team": it_team, "station_mode": "multi_station"},
    )
    db_session.add(org)
    await db_session.flush()
    return org


def _caller(org):
    return SimpleNamespace(
        id=str(uuid.uuid4()), organization_id=org.id, username="chief"
    )


@pytest.mark.integration
class TestTheStoredContacts:
    async def test_what_setup_saved_is_returned(self, db_session):
        org = await _org(db_session, STORED)

        result = await orgs.get_it_team_settings(
            db=db_session, current_user=_caller(org)
        )

        assert [(m.name, m.email) for m in result.members] == [
            ("Dana Lee", "dana@example.org")
        ]
        assert result.backup_access == STORED["backup_access"]

    async def test_a_malformed_entry_does_not_fail_the_read(self, db_session):
        org = await _org(
            db_session,
            {
                "members": ["Dana", {"name": "Sam", "email": 7}, None],
                "backup_access": [],
            },
        )

        result = await orgs.get_it_team_settings(
            db=db_session, current_user=_caller(org)
        )

        assert [(m.name, m.email) for m in result.members] == [("Sam", None)]
        assert result.backup_access == {}

    async def test_a_save_replaces_the_list_and_records_only_the_count(
        self, db_session
    ):
        org = await _org(db_session, STORED)
        update = ITTeamUpdate.model_validate(
            {
                "members": [{"name": " Sam Ortiz ", "email": "sam@example.org"}],
                "backup_access": {"email": "new@example.org", "phone": None},
            }
        )

        with patch.object(orgs, "log_audit_event", AsyncMock()) as audit:
            await orgs.update_it_team_settings(
                it_team=update, db=db_session, current_user=_caller(org)
            )

        stored = (
            await db_session.execute(
                select(Organization.settings).where(Organization.id == org.id)
            )
        ).scalar_one()
        assert stored["it_team"] == {
            "members": [
                {
                    "name": "Sam Ortiz",
                    "email": "sam@example.org",
                    "phone": "",
                    "role": "",
                }
            ],
            "backup_access": {
                "email": "new@example.org",
                "phone": None,
                "secondary_admin_email": None,
            },
        }
        assert stored["station_mode"] == "multi_station"
        assert audit.await_args.kwargs["event_data"] == {
            "settings_changed": ["it_team"],
            "it_contact_count": 1,
        }

    async def test_the_general_settings_answer_leaves_the_contacts_out(
        self, db_session
    ):
        org = await _org(db_session, STORED)

        settings = await OrganizationService(db_session).get_organization_settings(
            org.id
        )

        assert settings.it_team.members == []


@pytest.mark.unit
@pytest.mark.parametrize(
    "contact",
    [
        {"name": "Sam", "email": "sam@"},
        {"name": "  ", "email": "sam@example.org"},
        {"name": "Sam"},
    ],
)
def test_a_contact_that_cannot_be_emailed_or_named_is_refused(contact):
    with pytest.raises(ValidationError):
        ITTeamUpdate.model_validate({"members": [contact], "backup_access": {}})
