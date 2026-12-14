"""Deleting an event attachment removes its file only once the delete commits.

``delete_event_attachment`` removed the stored file and then rewrote
``Event.attachments`` and committed. When that commit failed (the connection
or the server lost at COMMIT), or the process was killed between the removal
and the commit, the transaction rolled back and the event still listed the
attachment while its file was already gone, so every download answered 404
until somebody deleted the entry again. A lock wait or deadlock on the event
row cannot open this window: it is raised at the ``FOR UPDATE`` read, before
any removal. The file now goes after the commit. A crash or a failed removal
between the two leaves an orphaned file, the safe direction: no row names a
file that is missing.

Against a real database and real files in a temporary upload root. The
``db_session`` fixture rolls back every row a test writes.
"""

import json
import os
import uuid
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import select, text
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import selectinload

from app.api.v1.endpoints import events
from app.models.event import Event
from app.models.user import User
from app.services import file_storage_service

pytestmark = [pytest.mark.integration]


def _uid() -> str:
    return str(uuid.uuid4())


@pytest.fixture
def uploads(tmp_path, monkeypatch):
    monkeypatch.setattr(file_storage_service, "UPLOADS_ROOT", str(tmp_path))
    return tmp_path


def _stored_file(root, org_id: str, name: str = "drill-plan.pdf") -> str:
    folder = os.path.join(str(root), "event-attachments", org_id, _uid())
    os.makedirs(folder)
    path = os.path.join(folder, name)
    with open(path, "wb") as handle:
        handle.write(b"%PDF-1.4 drill plan")
    return path


async def _org(db) -> str:
    org_id = _uid()
    await db.execute(
        text(
            "INSERT INTO organizations (id, name, organization_type, slug, "
            "timezone, settings) "
            "VALUES (:id, :name, 'fire_department', :slug, 'UTC', '{}')"
        ),
        {"id": org_id, "name": f"Dept {org_id}", "slug": f"o-{org_id}"},
    )
    return org_id


async def _manager(db, org_id: str) -> str:
    position_id = _uid()
    await db.execute(
        text(
            "INSERT INTO positions (id, organization_id, name, slug, "
            "permissions, is_system) VALUES (:id, :org, 'Manager', 'manager', "
            "'[\"events.manage\"]', 0)"
        ),
        {"id": position_id, "org": org_id},
    )
    user_id = _uid()
    await db.execute(
        text(
            "INSERT INTO users (id, organization_id, username, first_name, "
            "last_name, email, password_hash, status) "
            "VALUES (:id, :org, :un, 'Pat', 'Manager', :em, 'hashed', 'active')"
        ),
        {
            "id": user_id,
            "org": org_id,
            "un": f"pat-{user_id}",
            "em": f"pat-{user_id}@test.example",
        },
    )
    await db.execute(
        text("INSERT INTO user_positions (user_id, position_id) VALUES (:u, :p)"),
        {"u": user_id, "p": position_id},
    )
    return user_id


async def _event(db, org_id: str, attachments: list[dict]) -> str:
    event_id = _uid()
    start = datetime.now(timezone.utc) - timedelta(hours=1)
    await db.execute(
        text(
            "INSERT INTO events (id, organization_id, title, event_type, "
            "start_datetime, end_datetime, requires_rsvp, is_mandatory, "
            "is_cancelled, is_draft, reminder_schedule, check_in_window_type, "
            "is_recurring, attachments) "
            "VALUES (:id, :org, 'Drill', 'training', :start, :end, 0, 0, 0, "
            "0, '[24]', 'flexible', 0, :attachments)"
        ),
        {
            "id": event_id,
            "org": org_id,
            "start": start,
            "end": start + timedelta(hours=2),
            "attachments": json.dumps(attachments),
        },
    )
    return event_id


def _entry(attachment_id: str, path: str) -> dict:
    return {"id": attachment_id, "file_name": "drill-plan.pdf", "file_path": path}


async def _load(db, user_id: str) -> User:
    result = await db.execute(
        select(User)
        .options(selectinload(User.positions))
        .where(User.id == user_id)
        .execution_options(populate_existing=True)
    )
    return result.scalar_one()


async def _attachment_ids(db, event_id: str) -> list[str]:
    result = await db.execute(
        select(Event)
        .where(Event.id == event_id)
        .execution_options(populate_existing=True)
    )
    return [a["id"] for a in (result.scalar_one().attachments or [])]


async def _setup(db, uploads, *, sibling: bool = False, twin: bool = False):
    """One org, one manager, one event whose ``att-1`` names a real file.

    *sibling* adds a second event (a recurring occurrence or a duplicate)
    naming the same file; *twin* adds a second entry on the same event.
    Committed, so a test's rollback undoes only what the delete wrote.
    """
    org_id = await _org(db)
    manager_id = await _manager(db, org_id)
    path = _stored_file(uploads, org_id)
    entries = [_entry("att-1", path)]
    if twin:
        entries.append(_entry("att-2", path))
    event_id = await _event(db, org_id, entries)
    if sibling:
        await _event(db, org_id, [_entry("att-sibling", path)])
    await db.commit()
    return event_id, path, await _load(db, manager_id)


async def _delete(db, event_id: str, manager: User, attachment_id: str = "att-1"):
    return await events.delete_event_attachment(
        event_id=uuid.UUID(event_id),
        attachment_id=attachment_id,
        db=db,
        current_user=manager,
    )


def _commit_fails(monkeypatch, session) -> None:
    # Any error raised by the COMMIT will do; this error code is a stand-in
    # for the lost connection or server that can actually raise one here.
    async def commit():
        raise OperationalError(
            "COMMIT", {}, Exception(1213, "Deadlock found when trying to get lock")
        )

    monkeypatch.setattr(session, "commit", commit)


async def test_a_failed_commit_keeps_the_entry_and_its_file(
    db_session, uploads, monkeypatch
):
    event_id, path, manager = await _setup(db_session, uploads)
    _commit_fails(monkeypatch, db_session)

    with pytest.raises(OperationalError):
        await _delete(db_session, event_id, manager)
    # What get_db does with the request's transaction after an error.
    monkeypatch.undo()
    await db_session.rollback()

    assert await _attachment_ids(db_session, event_id) == ["att-1"]
    assert os.path.isfile(path), "the file was removed before the commit failed"


async def test_a_committed_delete_removes_the_entry_and_its_file(db_session, uploads):
    event_id, path, manager = await _setup(db_session, uploads)

    assert await _delete(db_session, event_id, manager) is None

    assert await _attachment_ids(db_session, event_id) == []
    assert not os.path.exists(path)


async def test_a_file_a_sibling_occurrence_names_is_kept(db_session, uploads):
    event_id, path, manager = await _setup(db_session, uploads, sibling=True)

    await _delete(db_session, event_id, manager)

    assert await _attachment_ids(db_session, event_id) == []
    assert os.path.isfile(path)


async def test_a_file_another_entry_on_the_event_names_is_kept(db_session, uploads):
    event_id, path, manager = await _setup(db_session, uploads, twin=True)

    await _delete(db_session, event_id, manager)

    assert await _attachment_ids(db_session, event_id) == ["att-2"]
    assert os.path.isfile(path)


@pytest.mark.parametrize("failure", ["reports", "raises"])
async def test_a_removal_failure_after_the_commit_still_deletes_the_entry(
    db_session, uploads, monkeypatch, failure
):
    event_id, path, manager = await _setup(db_session, uploads)
    attempted: list[str] = []

    async def delete(ref):
        attempted.append(ref)
        if failure == "raises":
            raise OSError("storage unreachable")
        return False

    monkeypatch.setattr(events.file_storage, "delete", delete)

    assert await _delete(db_session, event_id, manager) is None
    await db_session.rollback()

    assert attempted == [os.path.realpath(path)]
    assert await _attachment_ids(db_session, event_id) == []
    assert os.path.isfile(path)
