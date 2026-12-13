"""Two submissions of the same ``PATCH .../schedule`` must not both create a
calendar event.

Carried over from the Apparatus & NFC rotation's own pass 28 (AP-13), which
found this while tracing a new crew-carry-over caller into
``event_requests.py``: ``schedule_request`` read the request's status,
decided the transition was legal, and only committed once at the very end,
with real work -- creating the calendar ``Event``, copying an apparatus crew,
moving the staffing sheet -- in between and no row lock anywhere in that
window. Two submissions of the same PATCH (a double-click, or a client
retrying a request that timed out after it was processed -- CLAUDE.md
pitfall #36) could both read the pre-transition status before either
committed, both pass the transition check, and each create its own calendar
``Event``: the second commit's ``event_id`` wins the request's own column,
and the first's event is never linked to anything -- a phantom entry on the
department's calendar, not a cross-tenant or data-corruption defect.

``update_event_request_status`` and ``postpone_request`` have the identical
shape (read status, check a transition, mutate, commit at the end, no lock)
and are fixed and guarded the same way here, though without the calendar-event
side effect that makes the ``schedule`` case the sharpest version of the bug.

This test uses two REAL, independently-committing sessions (not the
savepoint-based ``db_session`` fixture, which never truly commits and so can
never demonstrate cross-transaction visibility), following the same
two-phase technique as ``test_emergency_contact_name_race.py``: session A
takes the lock and performs a real transition directly (there is no seam to
pause ``schedule_request`` itself between its own locking read and its
commit), session B is the real production endpoint function run as a
background task and observed to block on A's lock, and only once A commits is
B allowed to proceed -- onto the now-current, already-``SCHEDULED`` row.
"""

import asyncio
import inspect
import uuid
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from typing import Any

import pytest
from fastapi import HTTPException
from sqlalchemy import select

from app.api.v1.endpoints.event_requests import (
    postpone_request,
    schedule_request,
    update_event_request_status,
)
from app.core.database import database_manager
from app.models.event_request import EventRequest, EventRequestStatus
from app.models.user import Organization
from app.schemas.event_request import EventRequestSchedule
from tests.clock_support import reread_each_test

pytestmark = pytest.mark.integration


def _clock() -> dict[str, Any]:
    now = datetime.now(timezone.utc).replace(microsecond=0)
    return {"FUTURE": now + timedelta(days=30)}


(FUTURE,) = _clock().values()
_reread_clock = reread_each_test(__name__, _clock)


class TestTheLocksAreDeclared:
    """A source-level guard, so the fix cannot be quietly reverted where the
    DB-backed race test below is not run."""

    def test_schedule_request_locks_before_checking_the_transition(self):
        source = inspect.getsource(schedule_request)
        select_pos = source.index("select(EventRequest)")
        lock_pos = source.index(".with_for_update()", select_pos)
        check_pos = source.index("VALID_TRANSITIONS.get(event_request.status")
        assert select_pos < lock_pos < check_pos

    def test_update_status_locks_before_checking_the_transition(self):
        source = inspect.getsource(update_event_request_status)
        select_pos = source.index("select(EventRequest)")
        lock_pos = source.index(".with_for_update()", select_pos)
        check_pos = source.index("VALID_TRANSITIONS.get(event_request.status")
        assert select_pos < lock_pos < check_pos

    def test_postpone_request_locks_before_checking_the_transition(self):
        source = inspect.getsource(postpone_request)
        select_pos = source.index("select(EventRequest)")
        lock_pos = source.index(".with_for_update()", select_pos)
        check_pos = source.index("VALID_TRANSITIONS.get(event_request.status")
        assert select_pos < lock_pos < check_pos


@pytest.fixture
async def two_sessions(_initialize_database):
    """Two independent AsyncSessions, each its own real connection and
    transaction -- required to demonstrate cross-transaction visibility."""
    factory = database_manager.session_factory
    sessions = [factory(), factory()]
    try:
        yield sessions
    finally:
        for session in sessions:
            await session.rollback()
            await session.close()


async def _make_org_and_request(
    session, slug, *, status=EventRequestStatus.IN_PROGRESS
):
    org = Organization(name="Schedule Race VFD", slug=slug, timezone="UTC")
    session.add(org)
    await session.flush()
    request = EventRequest(
        organization_id=org.id,
        contact_name="Riverside Elementary",
        description="Station tour for a third-grade class.",
        status=status,
    )
    session.add(request)
    await session.commit()
    return org.id, request.id


async def _teardown(org_id, request_id):
    factory = database_manager.session_factory
    cleanup = factory()
    try:
        await cleanup.execute(
            EventRequest.__table__.delete().where(EventRequest.id == request_id)
        )
        from app.models.event import Event

        await cleanup.execute(
            Event.__table__.delete().where(Event.organization_id == org_id)
        )
        await cleanup.execute(
            Organization.__table__.delete().where(Organization.id == org_id)
        )
        await cleanup.commit()
    finally:
        await cleanup.close()


class TestConcurrentScheduleSubmissionsCannotBothCreateAnEvent:
    async def test_the_second_submission_is_rejected_not_duplicated(self, two_sessions):
        session_a, session_b = two_sessions
        org_id, request_id = await _make_org_and_request(
            session_a, f"sched-race-{uuid.uuid4().hex[:12]}"
        )
        b_task = None
        try:
            # Session A: take the lock exactly as schedule_request's own
            # first step now does, simulating "A is mid-transaction, has
            # read and locked the row, has not committed yet."
            result = await session_a.execute(
                select(EventRequest)
                .where(EventRequest.id == request_id)
                .with_for_update()
            )
            request_a = result.scalar_one()

            # Session B: the real production endpoint, asking to schedule
            # the same request with a new calendar event. Pre-fix (a plain,
            # non-locking SELECT), this would proceed immediately, read the
            # still-IN_PROGRESS status, and create its own Event concurrently
            # with whatever A is about to do. Post-fix, B's own locking read
            # must block on A's still-held row lock.
            async def _call_b():
                return await schedule_request(
                    request_id=request_id,
                    data=EventRequestSchedule(
                        event_date=FUTURE,
                        event_end_date=FUTURE + timedelta(hours=2),
                        create_calendar_event=True,
                    ),
                    db=session_b,
                    current_user=SimpleNamespace(
                        id=str(uuid.uuid4()), organization_id=org_id
                    ),
                )

            b_task = asyncio.create_task(_call_b())
            await asyncio.sleep(0.3)
            assert not b_task.done(), (
                "schedule_request should still be blocked on A's " "already-locked row"
            )

            # Session A completes a real transition -- another coordinator's
            # already-processed submission -- and commits, releasing the
            # lock B is waiting on.
            request_a.status = EventRequestStatus.SCHEDULED
            request_a.event_date = FUTURE
            await session_a.commit()

            # B unblocks, re-reads the now-current (already SCHEDULED) row
            # via its own locking read, and must refuse to also create an
            # event rather than proceeding on the stale IN_PROGRESS status
            # it would have read without the lock.
            with pytest.raises(HTTPException) as exc_info:
                await asyncio.wait_for(b_task, timeout=10)
            b_task = None
            assert exc_info.value.status_code == 400

            # Read back with a third, fresh session: exactly one Event
            # exists for this organization, not two.
            factory = database_manager.session_factory
            verifier = factory()
            try:
                from app.models.event import Event

                count = (
                    (
                        await verifier.execute(
                            select(Event).where(Event.organization_id == org_id)
                        )
                    )
                    .scalars()
                    .all()
                )
                assert len(count) == 0, (
                    f"{len(count)} calendar event(s) exist after a rejected "
                    "second submission, not 0 -- the duplicate this lock "
                    "exists to prevent was created anyway"
                )
            finally:
                await verifier.close()
        finally:
            if b_task is not None and not b_task.done():
                b_task.cancel()
            for session in (session_a, session_b):
                await session.rollback()
            await _teardown(org_id, request_id)
