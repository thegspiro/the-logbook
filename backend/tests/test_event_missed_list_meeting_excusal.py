"""An approved excusal takes its event off the missed list, whatever kind of
event it excuses (app review B17 pass 10, EV2-91).

The read behind the missed-mandatory list asked for training-session
excusals only, so a member excused from a mandatory business meeting by the
Chief or President still had it listed as missed, in a band they cannot
clear by responding. The integration case is in
``test_attendance_waiver_grading.py``; this holds the query's shape with no
database.
"""

from unittest.mock import AsyncMock, MagicMock

import pytest
from sqlalchemy.dialects import mysql

from app.models.attendance_waiver import AttendanceWaiverWorkflow
from app.services.event_service import EventService

pytestmark = pytest.mark.unit


async def _excusal_read():
    rows = MagicMock()
    rows.all.return_value = [("event-1",)]
    db = MagicMock()
    db.execute = AsyncMock(return_value=rows)

    excused = await EventService(db)._excused_event_ids(
        "org-1", "user-1", ["event-1", "event-2"]
    )

    statement = db.execute.await_args.args[0]
    compiled = statement.compile(
        dialect=mysql.dialect(), compile_kwargs={"literal_binds": True}
    )
    return excused, str(compiled)


async def test_the_read_is_not_limited_to_one_kind_of_excusal():
    excused, sql = await _excusal_read()

    assert excused == {"event-1"}
    for workflow in AttendanceWaiverWorkflow:
        assert workflow.name not in sql
        assert f"'{workflow.value}'" not in sql


async def test_the_read_still_asks_for_this_member_s_approved_excusals_here():
    _, sql = await _excusal_read()

    assert "organization_id = 'org-1'" in sql
    assert "user_id = 'user-1'" in sql
    assert "'APPROVED'" in sql or "'approved'" in sql
    assert "'event-1', 'event-2'" in sql
