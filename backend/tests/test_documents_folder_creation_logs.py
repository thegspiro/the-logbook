"""Folder-creation log lines name the record by id, not by its free text
(CLAUDE.md Pitfall #33): a member's name, an event title or a facility's name
is not needed to say which folder was made, and free text is where PHI turns
up in a log."""

from uuid import uuid4

import pytest
from loguru import logger

from app.models.user import Organization, User
from app.services.documents_service import DocumentsService

pytestmark = pytest.mark.integration

MEMBER_FIRST = "Zebulon"
MEMBER_LAST = "Quixwell"
EVENT_TITLE = "Funeral detail for Captain Quixwell"
FACILITY_NAME = "Station Quixwell Annex"
UNIT_NUMBER = "Quix-Engine-9"


@pytest.fixture
def info_messages():
    messages: list[str] = []
    sink_id = logger.add(lambda m: messages.append(str(m)), level="INFO")
    try:
        yield messages
    finally:
        logger.remove(sink_id)


async def _org_and_member(db_session):
    org = Organization(name="Log Test VFD", slug=f"log-test-{uuid4().hex[:8]}")
    db_session.add(org)
    await db_session.flush()
    user = User(
        organization_id=org.id,
        username=f"u-{uuid4().hex[:8]}",
        email=f"{uuid4().hex[:8]}@example.com",
        first_name=MEMBER_FIRST,
        last_name=MEMBER_LAST,
    )
    db_session.add(user)
    await db_session.flush()
    return str(org.id), user


def _created_lines(messages):
    return [m for m in messages if "Created" in m and "folder" in m]


async def test_member_folder_log_carries_user_id_not_name(db_session, info_messages):
    org_id, user = await _org_and_member(db_session)

    await DocumentsService(db_session).ensure_member_folder(org_id, user)

    lines = _created_lines(info_messages)
    assert lines, "expected a folder-creation log line"
    assert any(str(user.id) in line for line in lines)
    assert not any(MEMBER_LAST in line or MEMBER_FIRST in line for line in lines)


async def test_event_folder_log_carries_event_id_not_title(db_session, info_messages):
    org_id, _ = await _org_and_member(db_session)
    event_id = str(uuid4())

    await DocumentsService(db_session).ensure_event_folder(
        org_id, event_id, EVENT_TITLE
    )

    lines = _created_lines(info_messages)
    assert any(event_id in line for line in lines)
    assert not any("Quixwell" in line for line in lines)


async def test_facility_folder_log_carries_facility_id_not_name(
    db_session, info_messages
):
    org_id, _ = await _org_and_member(db_session)
    facility_id = str(uuid4())

    await DocumentsService(db_session).ensure_facility_folder(
        org_id, facility_id, FACILITY_NAME
    )

    lines = _created_lines(info_messages)
    assert len(lines) >= 2
    assert all(facility_id in line for line in lines)
    assert not any("Quixwell" in line for line in lines)


async def test_apparatus_folder_log_carries_apparatus_id_not_unit_number(
    db_session, info_messages
):
    org_id, _ = await _org_and_member(db_session)
    apparatus_id = str(uuid4())

    await DocumentsService(db_session).ensure_apparatus_folder(
        org_id, apparatus_id, UNIT_NUMBER
    )

    lines = _created_lines(info_messages)
    assert len(lines) >= 2
    assert all(apparatus_id in line for line in lines)
    assert not any(UNIT_NUMBER in line for line in lines)
