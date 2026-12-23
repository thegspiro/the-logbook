"""A record's own folder in Documents follows the record's name.

A member's personal folder and an apparatus, facility or event folder were
named once, when they were made: a member who married kept a folder under the
former surname, and a renumbered engine one under its old number.
"""

import uuid
from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock, patch

import pytest

from app.api.v1.endpoints.users import update_user_profile
from app.models.apparatus import Apparatus, ApparatusStatus, ApparatusType
from app.models.event import Event, EventType
from app.models.facilities import Facility, FacilityStatus, FacilityType
from app.models.user import Organization, User, UserStatus
from app.schemas.apparatus import ApparatusUpdate
from app.schemas.event import EventUpdate
from app.schemas.facilities import FacilityUpdate
from app.schemas.user import UserUpdate
from app.services.apparatus_service import ApparatusService
from app.services.documents_service import DocumentsService
from app.services.event_service import EventService
from app.services.facilities_service import FacilitiesService
from tests.fake_request import fake_request

pytestmark = pytest.mark.integration

_USERS = "app.api.v1.endpoints.users"


async def _add(db, row):
    db.add(row)
    await db.flush()
    return row


async def _org(db) -> Organization:
    return await _add(
        db, Organization(name="Folder FD", slug=f"folder-{uuid.uuid4().hex[:8]}")
    )


async def _member(db, org) -> User:
    tag = uuid.uuid4().hex[:8]
    return await _add(
        db,
        User(
            organization_id=org.id,
            username=f"f-{tag}",
            email=f"{tag}@folder.test",
            first_name="Dana",
            last_name="Okafor",
            password_hash="x",
            status=UserStatus.ACTIVE,
        ),
    )


async def _rename_member(db, member, **changes):
    with (
        patch(f"{_USERS}._has_permission", return_value=True),
        patch(f"{_USERS}.log_audit_event", new=AsyncMock()),
    ):
        await update_user_profile(
            uuid.UUID(member.id),
            UserUpdate(**changes),
            db,
            member,
            request=fake_request(),
        )


async def _name(db, folder) -> str:
    await db.refresh(folder)
    return folder.name


async def test_a_members_folder_takes_their_new_surname(db_session):
    org = await _org(db_session)
    member = await _member(db_session, org)
    colleague = await _member(db_session, org)
    documents = DocumentsService(db_session)
    mine = await documents.ensure_member_folder(org.id, member)
    # Same name, another member: theirs is not touched.
    theirs = await documents.ensure_member_folder(org.id, colleague)
    assert mine.name == "Okafor, Dana"

    await _rename_member(db_session, member, last_name="Reyes")

    assert await _name(db_session, mine) == "Reyes, Dana"
    assert await _name(db_session, theirs) == "Okafor, Dana"


async def test_a_folder_renamed_by_hand_keeps_that_name(db_session):
    org = await _org(db_session)
    member = await _member(db_session, org)
    folder = await DocumentsService(db_session).ensure_member_folder(org.id, member)
    folder.name = "Dana (training captain)"
    await db_session.flush()

    await _rename_member(db_session, member, last_name="Reyes")

    assert await _name(db_session, folder) == "Dana (training captain)"


async def test_an_apparatus_folder_takes_the_new_unit_number(db_session):
    org = await _org(db_session)
    kind = await _add(
        db_session,
        ApparatusType(organization_id=org.id, name="Engine", code="engine"),
    )
    status = await _add(
        db_session,
        ApparatusStatus(organization_id=org.id, name="In Service", code="in_service"),
    )
    engine = await _add(
        db_session,
        Apparatus(
            organization_id=org.id,
            unit_number="E-41",
            apparatus_type_id=kind.id,
            status_id=status.id,
        ),
    )
    folder = await DocumentsService(db_session).ensure_apparatus_folder(
        org.id, engine.id, engine.unit_number
    )

    await ApparatusService(db_session).update_apparatus(
        engine.id, ApparatusUpdate(unit_number="E-406"), org.id, None
    )

    assert await _name(db_session, folder) == "E-406"


async def test_a_facility_folder_takes_the_new_name(db_session):
    org = await _org(db_session)
    kind = await _add(
        db_session, FacilityType(organization_id=org.id, name="Fire Station")
    )
    status = await _add(
        db_session, FacilityStatus(organization_id=org.id, name="Operational")
    )
    station = await _add(
        db_session,
        Facility(
            organization_id=org.id,
            name="Station 1",
            facility_number="101",
            facility_type_id=kind.id,
            status_id=status.id,
        ),
    )
    folder = await DocumentsService(db_session).ensure_facility_folder(
        org.id, station.id, station.display_name
    )
    assert folder.name == "101 - Station 1"

    await FacilitiesService(db_session).update_facility(
        station.id, FacilityUpdate(name="Headquarters"), org.id, None
    )

    assert await _name(db_session, folder) == "101 - Headquarters"


async def test_an_event_folder_takes_the_new_title(db_session):
    org = await _org(db_session)
    officer = await _member(db_session, org)
    start = datetime.now(timezone.utc) + timedelta(days=10)
    event = await _add(
        db_session,
        Event(
            organization_id=org.id,
            title="Open house",
            event_type=EventType.PUBLIC_EDUCATION,
            start_datetime=start,
            end_datetime=start + timedelta(hours=2),
            created_by=officer.id,
        ),
    )
    folder = await DocumentsService(db_session).ensure_event_folder(
        org.id, event.id, event.title
    )

    await EventService(db_session).update_event(
        event.id, org.id, EventUpdate(title="Fall open house"), officer.id
    )

    assert await _name(db_session, folder) == "Fall open house"
