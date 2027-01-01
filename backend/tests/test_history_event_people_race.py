"""Two people added to one event at the same moment.

The second request has read something before it waits for the event, so its
REPEATABLE READ snapshot is older than the first addition. It must still number
its revision after the first and record both people.

REAL, independently committing sessions: the ``db_session`` fixture never
commits, so it cannot show one transaction what another has saved. Everything
created is removed explicitly.
"""

import asyncio
from datetime import date

import pytest
from fastapi import HTTPException
from sqlalchemy import select, text
from sqlalchemy.orm import selectinload

from app.api.v1.endpoints.history_events import set_person_event, update_event
from app.core.database import database_manager
from app.models.history import HistoryEvent, HistoryRevision
from app.models.user import User
from app.schemas.history import EventUpdate, PersonEventWrite
from app.services.history_event_service import HistoryEventService
from app.services.history_service import HistoryService
from tests.test_history_module import _org, _user

pytestmark = pytest.mark.integration


@pytest.fixture
async def mill_fire(_initialize_database):
    setup = database_manager.session_factory()
    try:
        org_id = await _org(setup)
        historian = await _user(setup, org_id, "Hana")
        people = HistoryService(setup)
        first, second = [
            await people.create_person(org_id, {"last_name": name}, str(historian.id))
            for name in ("Adams", "Baker")
        ]
        event = await HistoryEventService(setup).create(
            org_id,
            {"title": "Mill fire", "start_date": date(1911, 3, 4)},
            {},
            str(historian.id),
        )
        ids = {
            "org": org_id,
            "historian": str(historian.id),
            "first": first.id,
            "second": second.id,
            "event": event.id,
        }
        await setup.commit()
    finally:
        await setup.close()
    try:
        yield ids
    finally:
        cleanup = database_manager.session_factory()
        try:
            for table in (
                "history_revisions",
                "history_events",
                "historical_members",
                "history_titles",
                "users",
            ):
                await cleanup.execute(
                    text(f"DELETE FROM {table} WHERE organization_id = :org"),
                    {"org": ids["org"]},
                )
            await cleanup.execute(
                text("DELETE FROM organizations WHERE id = :org"), {"org": ids["org"]}
            )
            await cleanup.commit()
        finally:
            await cleanup.close()


async def test_both_are_recorded_under_their_own_revision(mill_fire):
    ids = mill_fire
    earlier = database_manager.session_factory()
    later = database_manager.session_factory()
    try:
        # As signing in does: this opens the later request's snapshot.
        historian = await later.scalar(
            select(User)
            .options(selectinload(User.positions))
            .where(User.id == ids["historian"])
        )
        service = HistoryEventService(earlier)
        person = await HistoryService(earlier).get_person(ids["org"], ids["first"])
        await service.link_person(
            ids["org"], ids["event"], person, "Drove", ids["historian"]
        )
        waiting = asyncio.create_task(
            set_person_event(
                ids["second"],
                ids["event"],
                PersonEventWrite(role="Commanded"),
                later,
                historian,
            )
        )
        await asyncio.sleep(0.5)
        assert not waiting.done()
        await earlier.commit()
        await waiting
    finally:
        await earlier.close()
        await later.close()

    reader = database_manager.session_factory()
    try:
        event = await reader.scalar(
            select(HistoryEvent).where(HistoryEvent.id == ids["event"])
        )
        assert event.revision_number == 3
        revisions = (
            await reader.scalars(
                select(HistoryRevision)
                .where(HistoryRevision.record_id == ids["event"])
                .order_by(HistoryRevision.revision_number)
            )
        ).all()
        assert [r.revision_number for r in revisions] == [1, 2, 3]
        assert {m["member_id"] for m in revisions[-1].snapshot["members"]} == {
            ids["first"],
            ids["second"],
        }
    finally:
        await reader.close()


async def test_a_form_opened_before_an_addition_does_not_undo_it(mill_fire):
    ids = mill_fire
    earlier = database_manager.session_factory()
    later = database_manager.session_factory()
    try:
        historian = await later.scalar(
            select(User)
            .options(selectinload(User.positions))
            .where(User.id == ids["historian"])
        )
        service = HistoryEventService(earlier)
        person = await HistoryService(earlier).get_person(ids["org"], ids["first"])
        await service.link_person(
            ids["org"], ids["event"], person, "Drove", ids["historian"]
        )

        def save(revision):
            return update_event(
                ids["event"],
                EventUpdate(
                    title="Mill fire of 1911",
                    members=[],
                    expected_revision_number=revision,
                ),
                later,
                historian,
            )

        # Sent while the addition is still being saved, from a form that
        # opened on revision 1.
        waiting = asyncio.create_task(save(1))
        await asyncio.sleep(0.5)
        assert not waiting.done()
        await earlier.commit()
        with pytest.raises(HTTPException) as refused:
            await waiting
        assert refused.value.status_code == 409
        # A rollback would expire the signed-in user; this only frees the lock.
        await later.commit()

        reopened = await HistoryEventService(later).get_event(ids["org"], ids["event"])
        assert [m.member_id for m in reopened.members] == [ids["first"]]
        assert reopened.title == "Mill fire"
        saved = await save(reopened.revision_number)
        assert saved.members == []
    finally:
        await earlier.close()
        await later.close()
