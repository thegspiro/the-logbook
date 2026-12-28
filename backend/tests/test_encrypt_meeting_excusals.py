"""Why a member was excused from a meeting is ciphertext in the database.

The migration runs on a scratch table with rows in it: CI migrates an empty
database, so nothing else shows what an existing reason becomes.
"""

import importlib.util
import uuid
from datetime import date
from pathlib import Path
from unittest.mock import patch

import pytest
import sqlalchemy as sa
from alembic.operations import Operations
from alembic.runtime.migration import MigrationContext
from sqlalchemy.dialects import mysql

from app.core.config import settings
from app.core.security import decrypt_data, encrypt_data
from app.models.meeting import Meeting, MeetingAttendee, MeetingType
from app.services.membership_tier_service import MembershipTierService
from tests.test_election_attendance import _member, _org

pytestmark = pytest.mark.integration

REASON = "Recovering from surgery. Ñ, 日本"
LOOKS_ENCRYPTED = "$gcm2$ typed by a person"

_PATH = next(
    (Path(__file__).resolve().parents[1] / "alembic" / "versions").glob(
        "*_encrypt_meeting_excusal_reasons.py"
    )
)


@pytest.fixture
def table(monkeypatch):
    """The migration, pointed at a scratch table that already holds reasons."""
    spec = importlib.util.spec_from_file_location("_encrypt_excusals", _PATH)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    name = f"zz_excusals_{uuid.uuid4().hex[:8]}"
    monkeypatch.setattr(module, "ATTENDEES", name)
    # Small enough that the four rows take more than one batch.
    monkeypatch.setattr(module, "_BATCH", 2)
    engine = sa.create_engine(settings.SYNC_DATABASE_URL)
    with engine.begin() as conn:
        conn.exec_driver_sql(
            f"CREATE TABLE {name} (id VARCHAR(36) PRIMARY KEY, waiver_reason TEXT)"
            " CHARACTER SET utf8mb4"
        )
        conn.execute(
            sa.text(f"INSERT INTO {name} VALUES (:id, :r)"),
            [
                {"id": "a", "r": REASON},
                {"id": "b", "r": None},
                {"id": "c", "r": " "},
                {"id": "d", "r": LOOKS_ENCRYPTED},
            ],
        )

    class Table:
        def run(self, step):
            with engine.connect() as conn:
                with Operations.context(MigrationContext.configure(conn)):
                    getattr(module, step)()
                conn.commit()

        def rows(self):
            with engine.connect() as conn:
                return dict(conn.execute(sa.text(f"SELECT * FROM {name}")).all())

        def add(self, row_id, value):
            with engine.begin() as conn:
                conn.execute(
                    sa.text(f"INSERT INTO {name} VALUES (:id, :r)"),
                    {"id": row_id, "r": value},
                )

        def widen(self):
            with engine.begin() as conn:
                conn.exec_driver_sql(
                    f"ALTER TABLE {name} MODIFY waiver_reason MEDIUMTEXT"
                )

        def type(self):
            return sa.inspect(engine).get_columns(name)[1]["type"]

    yield Table()
    with engine.begin() as conn:
        conn.exec_driver_sql(f"DROP TABLE IF EXISTS {name}")
    engine.dispose()


class TestMigration:
    def test_encrypts_what_is_there_and_gives_it_back(self, table):
        before = table.rows()
        table.run("upgrade")
        rows = table.rows()
        assert REASON not in str(rows)
        assert decrypt_data(rows["a"]) == REASON
        assert decrypt_data(rows["d"]) == LOOKS_ENCRYPTED
        assert (rows["b"], rows["c"]) == (None, " ")
        assert isinstance(table.type(), mysql.MEDIUMTEXT)

        table.run("upgrade")
        assert table.rows() == rows

        table.run("downgrade")
        assert table.rows() == before
        assert not isinstance(table.type(), mysql.MEDIUMTEXT)

    def test_a_run_stopped_after_widening_can_be_repeated(self, table):
        """MySQL keeps the wider column when the encryption is rolled back."""
        table.widen()
        table.run("upgrade")
        rows = table.rows()
        assert decrypt_data(rows["a"]) == REASON
        assert decrypt_data(rows["d"]) == LOOKS_ENCRYPTED

    def test_without_a_key_nothing_changes(self, table):
        before = table.rows()
        with (
            patch.object(settings, "ENCRYPTION_KEY", ""),
            pytest.raises(RuntimeError, match="Nothing was changed"),
        ):
            table.run("upgrade")
        assert table.rows() == before
        assert not isinstance(table.type(), mysql.MEDIUMTEXT)

    @pytest.mark.parametrize("step", ["upgrade", "downgrade"])
    def test_another_key_stops_it(self, table, step):
        table.run("upgrade")
        before = table.rows()
        with (
            patch("app.core.security.decrypt_data", side_effect=ValueError),
            pytest.raises(RuntimeError, match="Nothing was changed"),
        ):
            table.run(step)
        assert table.rows() == before

    def test_a_reason_too_long_to_go_back_stops_the_downgrade(self, table):
        table.run("upgrade")
        table.add("z", encrypt_data("x" * 70_000))
        before = table.rows()
        with pytest.raises(RuntimeError, match="Nothing was changed"):
            table.run("downgrade")
        assert table.rows() == before


async def test_stored_as_ciphertext_and_still_excuses(db_session):
    org = await _org(db_session)
    member = await _member(db_session, org, "pat")
    meetings = [
        Meeting(
            organization_id=org.id,
            title="Business Meeting",
            meeting_type=MeetingType.BUSINESS,
            meeting_date=date(2026, 6, day),
        )
        for day in (1, 2)
    ]
    db_session.add_all(meetings)
    await db_session.flush()
    excused, attended = (
        MeetingAttendee(
            organization_id=org.id,
            meeting_id=meeting.id,
            user_id=member.id,
            present=present,
            excused=not present,
            waiver_reason=reason,
        )
        for meeting, present, reason in zip(
            meetings, (False, True), (REASON, None), strict=True
        )
    )
    db_session.add_all([excused, attended])
    await db_session.flush()

    stored = (
        await db_session.execute(
            sa.text("SELECT waiver_reason FROM meeting_attendees WHERE id = :id"),
            {"id": excused.id},
        )
    ).scalar_one()
    assert stored != REASON
    assert decrypt_data(stored) == REASON
    await db_session.refresh(excused)
    assert excused.waiver_reason == REASON
    pct = await MembershipTierService(db_session).get_meeting_attendance_pct(
        member.id, org.id, 120
    )
    assert pct == 100.0
