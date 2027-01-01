"""The clock-shift plugin moves the database's clock without stopping it.

``SET timestamp`` freezes ``NOW()`` for the connection. While the plugin set it
once per connection, two members who joined a waiting list one after the other
got the same ``created_at``, their order was random, and the nightly run failed
on a queue that works.
"""

import subprocess
import sys
from datetime import timedelta
from pathlib import Path

import pytest
from sqlalchemy import event, text

from tests import clock_shift
from tests.clock_shift import move_the_database_clock


@pytest.mark.unit
@pytest.mark.parametrize(
    ("statement", "reads"),
    [
        ("INSERT INTO shifts (id) VALUES (%s)", True),
        ("\n  update shifts SET name = %s", True),
        ("SELECT now()", True),
        ("SELECT id FROM events WHERE start_datetime > CURRENT_TIMESTAMP(6)", True),
        ("DELETE FROM sessions WHERE expires_at < UTC_TIMESTAMP()", True),
        ("SELECT shifts.updated_at, shifts.known FROM shifts", False),
        ("SAVEPOINT sa_savepoint_1", False),
    ],
)
def test_only_statements_that_can_read_the_clock_set_it(statement, reads):
    assert bool(clock_shift._READS_THE_CLOCK.search(statement)) is reads


@pytest.mark.integration
async def test_the_database_clock_is_moved_and_keeps_ticking(db_session, monkeypatch):
    monkeypatch.setattr(clock_shift, "_OFFSET", timedelta(hours=5))
    connection = (await db_session.connection()).sync_connection
    real = await db_session.scalar(text("SELECT SYSDATE(6)"))
    event.listen(connection, "before_cursor_execute", move_the_database_clock)
    try:
        first = await db_session.scalar(text("SELECT NOW(6)"))
        second = await db_session.scalar(text("SELECT NOW(6)"))
    finally:
        event.remove(connection, "before_cursor_execute", move_the_database_clock)
        await db_session.execute(text("SET timestamp = DEFAULT"))

    assert timedelta(hours=5) <= first - real < timedelta(hours=5, minutes=1)
    assert first < second


@pytest.mark.unit
def test_the_plugin_loads_the_database_driver_before_it_moves_the_clock():
    # A fresh interpreter: this one has the driver loaded already. Imported
    # inside a shifted test, it sent every datetime to the database as text
    # with its offset, and runs failed or passed on the order of their tests.
    probe = (
        "import sys; import tests.clock_shift; "
        "sys.exit('pymysql.converters' not in sys.modules)"
    )
    result = subprocess.run(
        [sys.executable, "-c", probe],
        cwd=Path(__file__).resolve().parent.parent,
        timeout=25,
    )
    assert result.returncode == 0
