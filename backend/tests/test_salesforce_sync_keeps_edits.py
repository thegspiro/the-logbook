"""A Salesforce sync loses no edit, makes no duplicate and counts what it did.

Drives the real sync service against a small in-memory Salesforce, with the
database behind it, so the order of a two-way sync and the pull's cursor are
tested by what ends up in each system.
"""

import re
import uuid
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import text

import app.services.integration_services.salesforce_sync_service as svcmod
from app.api.v1.endpoints import salesforce_sync as endpoints
from app.models.event import Event
from app.models.integration import Integration
from app.models.user import User
from app.services.integration_services import salesforce_service

pytestmark = pytest.mark.integration

INSTANCE = "https://acme.my.salesforce.com"
_CLAUSE = re.compile(r"(\w+) = '([^']*)'")


class FakeSalesforce:
    """Enough of an org for the sync: Contacts and Events with an edit time."""

    skip_unknown_fields = True

    def __init__(self):
        self.rows = {"Contact": {}, "Event": {}}
        self.missing: set[str] = set()
        self.skipped_fields: set[str] = set()
        self.lookups_fail = False
        self.updates_refused = False

    def add(self, sobject, at, **fields):
        record_id = f"003{len(self.rows[sobject])}"
        self.rows[sobject][record_id] = {
            "Id": record_id,
            **fields,
            "LastModifiedDate": at.strftime("%Y-%m-%dT%H:%M:%S.000+0000"),
        }
        return record_id

    async def query(self, soql):
        selected = soql.split(" FROM ")[0]
        if any(field in soql for field in self.missing):
            raise salesforce_service.SalesforceMissingFieldError("no such field")
        sobject = "Event" if "FROM Event" in soql else "Contact"
        found = list(self.rows[sobject].values())
        if " = '" in soql:
            if self.lookups_fail:
                raise Exception("Salesforce query failed (HTTP 503)")
            for field, value in _CLAUSE.findall(soql):
                found = [r for r in found if r.get(field) == value]
        since = re.search(r"LastModifiedDate > (\S+)", soql)
        if since:
            floor = datetime.fromisoformat(since.group(1))
            found = [
                r
                for r in found
                if datetime.fromisoformat(r["LastModifiedDate"]) > floor
            ]
        assert "Id" in selected
        return [dict(r) for r in found]

    async def get_field_names(self, sobject):
        return {"Id", "LastModifiedDate"}

    async def create_record(self, sobject, fields):
        return self.add(sobject, datetime.now(timezone.utc), **fields)

    async def update_record(self, sobject, record_id, fields):
        if self.updates_refused:
            return False
        self.rows[sobject][record_id].update(
            fields,
            LastModifiedDate=datetime.now(timezone.utc).strftime(
                "%Y-%m-%dT%H:%M:%S.000+0000"
            ),
        )
        return True


@pytest.fixture
async def department(db_session, monkeypatch):
    org_id = str(uuid.uuid4())
    await db_session.execute(
        text(
            "INSERT INTO organizations "
            "(id, name, organization_type, slug, timezone) "
            "VALUES (:id, :name, 'fire_department', :slug, 'UTC')"
        ),
        {"id": org_id, "name": f"Dept {org_id[:8]}", "slug": f"sf-{org_id[:8]}"},
    )
    member = User(
        organization_id=org_id,
        username=f"jane-{org_id[:8]}",
        email=f"jane-{org_id[:8]}@dept.org",
        first_name="Jane",
        last_name="Doe",
        phone="555-0100",
        station="Station 1",
    )
    integration = Integration(
        organization_id=org_id,
        integration_type="salesforce",
        name="Salesforce",
        category="Data",
        status="connected",
        enabled=True,
        config={"instance_url": INSTANCE, "sync_direction": "both"},
    )
    db_session.add_all([member, integration])
    await db_session.commit()

    sf = FakeSalesforce()

    async def service(db, _org_id):
        return svcmod.SalesforceSyncService(db, sf, integration)

    monkeypatch.setattr(svcmod, "get_salesforce_sync_service", service)
    monkeypatch.setattr(endpoints, "get_salesforce_sync_service", service)

    class Department:
        pass

    d = Department()
    d.org_id, d.member, d.integration, d.sf = org_id, member, integration, sf
    return d


def _contact(department, at=None, **fields):
    return department.sf.add(
        "Contact",
        at or datetime.now(timezone.utc) - timedelta(hours=1),
        **{
            "Logbook_Member_ID__c": department.member.id,
            "LastName": "Doe",
            "Phone": "555-0100",
            **fields,
        },
    )


async def _add_event(db_session, department, **fields):
    start = datetime.now(timezone.utc) + timedelta(days=3)
    event = Event(
        organization_id=department.org_id,
        title=fields.pop("title", "Drill"),
        event_type="training",
        start_datetime=start,
        end_datetime=start + timedelta(hours=2),
        created_by=department.member.id,
        **fields,
    )
    db_session.add(event)
    await db_session.flush()
    return event


class TestPullCursor:
    async def test_an_events_push_does_not_hide_an_earlier_contact_edit(
        self, db_session, department
    ):
        _contact(department, Phone="555-0199")

        await endpoints.push_events_to_salesforce(
            db=db_session, current_user=department.member
        )
        result = await endpoints.pull_contacts_from_salesforce(
            db=db_session, current_user=department.member
        )

        assert result["updated"] == 1
        assert department.member.phone == "555-0199"

    async def test_a_second_pull_reads_only_what_changed_since(
        self, db_session, department
    ):
        _contact(department)
        first = await endpoints.pull_contacts_from_salesforce(
            db=db_session, current_user=department.member
        )
        second = await endpoints.pull_contacts_from_salesforce(
            db=db_session, current_user=department.member
        )

        assert (first["count"], second["count"]) == (1, 0)

    async def test_a_push_only_department_reviews_without_moving_the_cursor(
        self, db_session, department
    ):
        department.integration.config = {
            "instance_url": INSTANCE,
            "sync_direction": "push",
        }
        _contact(department, Phone="555-0199")

        for _ in range(2):
            result = await endpoints.pull_contacts_from_salesforce(
                db=db_session, current_user=department.member
            )
            assert result["count"] == 1
        assert department.member.phone == "555-0100"

    async def test_a_cursor_from_another_salesforce_org_is_ignored(
        self, db_session, department
    ):
        _contact(department)
        await endpoints.pull_contacts_from_salesforce(
            db=db_session, current_user=department.member
        )
        department.integration.config = {
            **department.integration.config,
            "instance_url": "https://other.my.salesforce.com",
        }

        again = await endpoints.pull_contacts_from_salesforce(
            db=db_session, current_user=department.member
        )

        assert again["count"] == 1

    async def test_a_setting_saved_during_the_pull_is_kept(
        self, db_session, department
    ):
        _contact(department)
        original = department.sf.query

        async def query(soql):
            await db_session.execute(
                text(
                    "UPDATE integrations SET config = "
                    "JSON_SET(config, '$.match_strategy', 'external_id') "
                    "WHERE id = :id"
                ),
                {"id": department.integration.id},
            )
            return await original(soql)

        department.sf.query = query
        await endpoints.pull_contacts_from_salesforce(
            db=db_session, current_user=department.member
        )

        await db_session.refresh(department.integration)
        assert department.integration.config["match_strategy"] == "external_id"
        assert "contacts_cursor" in department.integration.config

    async def test_a_pull_works_before_every_custom_field_exists(
        self, db_session, department
    ):
        department.sf.missing = {"Employee_Number__c"}
        _contact(department, Email=department.member.email, Phone="555-0199")

        result = await endpoints.pull_contacts_from_salesforce(
            db=db_session, current_user=department.member
        )

        assert result["updated"] == 1


class TestTwoWaySync:
    async def test_an_edit_made_in_salesforce_survives_the_next_sync(
        self, db_session, department
    ):
        contact = _contact(department)
        await svcmod.run_salesforce_sync(db_session, department.integration)
        department.sf.rows["Contact"][contact].update(
            Phone="555-0199",
            LastModifiedDate=(
                datetime.now(timezone.utc) + timedelta(seconds=5)
            ).strftime("%Y-%m-%dT%H:%M:%S.000+0000"),
        )

        await svcmod.run_salesforce_sync(db_session, department.integration)

        assert department.member.phone == "555-0199"
        assert department.sf.rows["Contact"][contact]["Phone"] == "555-0199"

    async def test_the_first_sync_keeps_what_the_logbook_holds(
        self, db_session, department
    ):
        contact = _contact(
            department, Phone="555-OLD", MobilePhone="555-0300", MailingCity="Salem"
        )

        await svcmod.run_salesforce_sync(db_session, department.integration)

        assert department.member.phone == "555-0100"
        assert department.sf.rows["Contact"][contact]["Phone"] == "555-0100"
        # What only Salesforce knew is brought over.
        assert department.member.mobile == "555-0300"

    async def test_a_members_push_is_not_read_back_over_a_later_change(
        self, db_session, department
    ):
        _contact(department)
        await endpoints.pull_contacts_from_salesforce(
            db=db_session, current_user=department.member
        )
        await endpoints.push_members_to_salesforce(
            db=db_session, current_user=department.member
        )
        department.member.phone = "555-0777"
        await db_session.flush()

        await endpoints.pull_contacts_from_salesforce(
            db=db_session, current_user=department.member
        )

        assert department.member.phone == "555-0777"


class TestOneBadContact:
    async def test_the_others_are_still_applied(self, db_session, department):
        other = User(
            organization_id=department.org_id,
            username=f"sam-{department.org_id[:8]}",
            email=f"sam-{department.org_id[:8]}@dept.org",
            first_name="Sam",
            last_name="Roe",
        )
        db_session.add(other)
        await db_session.commit()
        _contact(department, MailingCountry="x" * 400)
        _contact(department, Logbook_Member_ID__c=other.id, Phone="555-0400")

        result = await endpoints.pull_contacts_from_salesforce(
            db=db_session, current_user=department.member
        )

        assert (result["updated"], result["failed"]) == (1, 1)
        await db_session.refresh(other)
        assert other.phone == "555-0400"


class TestNoDuplicates:
    async def test_a_failed_lookup_creates_nothing(self, db_session, department):
        _contact(department)
        await _add_event(db_session, department)
        department.sf.lookups_fail = True

        members = await endpoints.push_members_to_salesforce(
            db=db_session, current_user=department.member
        )
        events = await endpoints.push_events_to_salesforce(
            db=db_session, current_user=department.member
        )

        assert (members["created"], members["failed"]) == (0, 1)
        assert (events["created"], events["failed"]) == (0, 1)
        assert len(department.sf.rows["Contact"]) == 1
        assert department.sf.rows["Event"] == {}

    async def test_an_org_without_the_id_field_still_matches_by_email(
        self, db_session, department
    ):
        department.sf.missing = {"Logbook_Member_ID__c"}
        _contact(department, Email=department.member.email)

        result = await endpoints.push_members_to_salesforce(
            db=db_session, current_user=department.member
        )

        assert (result["adopted"], result["created"]) == (1, 0)


class TestEventPush:
    async def test_a_second_push_reports_updates(self, db_session, department):
        await _add_event(db_session, department)
        first = await endpoints.push_events_to_salesforce(
            db=db_session, current_user=department.member
        )
        second = await endpoints.push_events_to_salesforce(
            db=db_session, current_user=department.member
        )

        assert (first["created"], first["updated"]) == (1, 0)
        assert (second["created"], second["updated"]) == (0, 1)
        assert second["message"] == "Synced 0 new, 1 updated, 0 failed"

    async def test_a_refused_update_counts_as_failed(self, db_session, department):
        await _add_event(db_session, department)
        await endpoints.push_events_to_salesforce(
            db=db_session, current_user=department.member
        )
        department.sf.updates_refused = True

        result = await endpoints.push_events_to_salesforce(
            db=db_session, current_user=department.member
        )

        assert (result["updated"], result["failed"]) == (0, 1)

    @pytest.mark.parametrize("scheduled", [False, True])
    async def test_a_draft_stays_in_the_logbook(
        self, db_session, department, scheduled
    ):
        await _add_event(db_session, department, title="Open house")
        await _add_event(db_session, department, title="Draft drill", is_draft=True)

        if scheduled:
            await svcmod.run_salesforce_sync(db_session, department.integration)
        else:
            await endpoints.push_events_to_salesforce(
                db=db_session, current_user=department.member
            )

        sent = {row["Subject"] for row in department.sf.rows["Event"].values()}
        assert sent == {"Open house"}


async def test_the_cursor_is_not_a_setting_a_caller_can_send():
    from fastapi import HTTPException

    from app.api.v1.endpoints.integrations import _validate_config

    with pytest.raises(HTTPException):
        _validate_config(
            "salesforce",
            {"instance_url": INSTANCE, "contacts_cursor": {"at": "2026-01-01"}},
        )
