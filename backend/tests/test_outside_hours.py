"""Pulling hours from another application, against the database.

What only the database can show: a second pull brings nothing over twice
(pitfall #36), a person sees the first pull before anything is written, and a
nightly pull writes only kinds of hours a person has approved.
"""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import datetime
from types import SimpleNamespace
from typing import Any
from unittest.mock import patch

import pytest
from fastapi import HTTPException
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.endpoints import outside_database as endpoints
from app.core.config import settings
from app.models.admin_hours import AdminHoursCategory, AdminHoursEntry
from app.models.historical_import import HistoricalImport
from app.models.integration import Integration
from app.models.outside_database import OutsideDatabasePull, OutsideSourceRow
from app.models.training import Shift, ShiftAttendance
from app.schemas.outside_database import HoursMapping, HoursPullSave, NightlyUpdate
from app.services import outside_hours_service as module
from app.services.historical_import_service import HistoricalImportService
from app.services.integration_services.outside_database import (
    Join,
    OutsideDatabaseError,
    open_outside_database,
)
from app.services.scheduled_tasks import run_outside_database_pull
from app.services.shift_history_import_service import ShiftHistoryImportService
from tests.test_historical_import import _add_org, _add_user, _uid, _world
from tests.test_outside_database import _own_server

pytestmark = pytest.mark.integration

ADMIN_COLUMN = "Administrative Hours: Meeting"


def _row(row_id: int, number: str, activity: str, day: int, **changes) -> dict:
    return {
        "id_column": row_id,
        "membership_number": number,
        "kind_column": activity,
        "start_column": datetime(2026, 11, day, 8, 0),
        "end_column": datetime(2026, 11, day, 12, 0),
        "description_column": "",
        **changes,
    }


class _OtherServer:
    """The other application's database: its rows, or why it cannot be read."""

    def __init__(self) -> None:
        self.cells: list[dict[str, Any]] = [
            _row(1, "101", "Shift", 1),
            _row(2, "102", "Shift", 2),
            _row(3, "101", "Meeting", 3),
        ]
        self.failure: str | None = None

    async def rows(self, *_args: Any, **_kwargs: Any) -> Any:
        return [dict(row) for row in self.cells], frozenset()

    @asynccontextmanager
    async def open(self, _conn: Any) -> AsyncIterator["_OtherServer"]:
        if self.failure:
            raise OutsideDatabaseError(self.failure)
        yield self


@pytest.fixture
def server():
    other = _OtherServer()
    with (
        patch.object(endpoints, "open_outside_database", other.open),
        patch.object(module, "open_outside_database", other.open),
    ):
        yield other


def _mapping(**changes) -> HoursMapping:
    return HoursMapping(
        **{
            "table": "hour_logs",
            "id_column": "id",
            "membership_number": "badge",
            "start_column": "start_time",
            "end_column": "end_time",
            "kind_column": "activity",
            "kinds": {"Shift": "shift", "Meeting": "admin"},
            "description_column": "note",
            "default_unit": "LA106",
            **changes,
        }
    )


def _save(**changes) -> HoursPullSave:
    return HoursPullSave(source_system="Old App", mapping=_mapping(**changes))


async def _connected(db: AsyncSession) -> tuple[str, SimpleNamespace]:
    org, admin = await _world(db)
    role = _uid()
    await db.execute(
        text(
            "INSERT INTO positions (id, organization_id, name, slug, permissions)"
            " VALUES (:id, :org, 'IT Manager', 'it_manager', :p)"
        ),
        {"id": role, "org": org, "p": '["integrations.historical_import"]'},
    )
    await db.execute(
        text("INSERT INTO user_positions (user_id, position_id) VALUES (:u, :r)"),
        {"u": admin, "r": role},
    )
    integration = Integration(
        organization_id=org,
        integration_type="mysql-database",
        name="MySQL Database",
        category="Data",
        status="connected",
        enabled=True,
        config={
            "host": "db.example.org",
            "database": "app",
            "username": "reader",
            "tls_mode": "verify",
        },
    )
    integration.set_secret("password", "x")
    db.add(integration)
    await db.commit()
    return org, SimpleNamespace(id=admin, organization_id=org)


async def _count(db: AsyncSession, model: Any, org: str) -> int:
    query = select(func.count(model.id))
    if model is ShiftAttendance:
        query = query.join(Shift, Shift.id == ShiftAttendance.shift_id)
        model = Shift
    found = await db.execute(query.where(model.organization_id == org))
    return int(found.scalar() or 0)


async def _approve(db: AsyncSession, org: str, admin: str, import_id: str) -> None:
    """A person's review: commit the shifts, and give meetings a category."""
    imports = HistoricalImportService(db)
    shifts = ShiftHistoryImportService(db)
    for batch in await imports.create_shift_batches(org, import_id, admin):
        await shifts.commit(org, batch.id, admin)
    category = AdminHoursCategory(id=_uid(), organization_id=org, name="Meetings")
    db.add(category)
    await db.flush()
    record = await imports.get(org, import_id)
    await imports.update_admin_settings(
        record,
        {
            **(record.admin_settings or {}),
            "default_categories": {ADMIN_COLUMN: category.id},
        },
    )
    await imports.commit_admin(org, import_id, admin)


async def _first_pull(db: AsyncSession) -> tuple[str, SimpleNamespace, str]:
    org, user = await _connected(db)
    await endpoints.save_outside_hours(_save(), db=db, current_user=user)
    pulled = await endpoints.pull_outside_hours(db=db, current_user=user)
    assert pulled.import_id
    return org, user, pulled.import_id


async def _going_nightly(db: AsyncSession) -> tuple[str, SimpleNamespace]:
    org, user, import_id = await _first_pull(db)
    await _approve(db, org, user.id, import_id)
    state = await endpoints.set_outside_hours_nightly(
        NightlyUpdate(nightly=True), db=db, current_user=user
    )
    assert state.pull is not None
    assert state.pull.nightly
    assert state.pull.approved_kinds == ["admin", "shift"]
    return org, user


async def _state(db: AsyncSession, user: SimpleNamespace) -> Any:
    state = await endpoints.get_outside_hours(db=db, current_user=user)
    assert state.pull is not None
    return state.pull


@pytest.mark.usefixtures("server")
class TestTheFirstPull:
    async def test_a_preview_stores_nothing(self, db_session, server):
        org, user = await _connected(db_session)
        server.cells += [
            _row(4, "101", "Parade", 4),
            _row(5, "101", "Shift", 5, end_column=None),
        ]
        preview = await endpoints.preview_outside_hours(
            _save(), db=db_session, current_user=user
        )
        assert preview.counts.rows_read == 5
        assert preview.counts.new_rows == 3
        assert preview.counts.new_activities == {"Parade": 1}
        assert preview.counts.unfinished == 1
        assert [(k.kind, k.rows, k.hours) for k in preview.counts.by_kind] == [
            ("admin", 1, 4.0),
            ("shift", 2, 8.0),
        ]
        assert preview.examples[0][ADMIN_COLUMN] == "4"
        for model in (OutsideDatabasePull, OutsideSourceRow, HistoricalImport):
            assert await _count(db_session, model, org) == 0

    async def test_it_waits_for_a_person_and_comes_over_once(self, db_session):
        org, user, import_id = await _first_pull(db_session)
        assert await _count(db_session, ShiftAttendance, org) == 0
        state = await _state(db_session, user)
        assert (state.waiting, state.review_import_id) == (3, import_id)
        again = await endpoints.pull_outside_hours(db=db_session, current_user=user)
        assert again.import_id is None
        assert again.counts.new_rows == 0
        assert again.counts.known_rows == 3

        await _approve(db_session, org, user.id, import_id)
        assert await _count(db_session, ShiftAttendance, org) == 2
        assert await _count(db_session, AdminHoursEntry, org) == 1
        after = await endpoints.pull_outside_hours(db=db_session, current_user=user)
        assert after.import_id is None
        assert after.counts.changed_rows == 0
        state = await _state(db_session, user)
        assert (state.waiting, state.review_import_id) == (0, None)

    async def test_a_discarded_pull_can_be_taken_again(self, db_session):
        org, user, import_id = await _first_pull(db_session)
        await HistoricalImportService(db_session).discard(org, import_id)
        again = await endpoints.pull_outside_hours(db=db_session, current_user=user)
        assert again.counts.new_rows == 3
        assert again.import_id
        assert await _count(db_session, OutsideSourceRow, org) == 3

    async def test_the_source_cannot_move_once_rows_came_over(self, db_session):
        _, user, _ = await _first_pull(db_session)
        with pytest.raises(HTTPException, match="a second time"):
            await endpoints.save_outside_hours(
                _save(id_column="uuid"), db=db_session, current_user=user
            )
        kept = await endpoints.save_outside_hours(
            _save(default_unit="E1"), db=db_session, current_user=user
        )
        assert kept.pull is not None
        assert kept.pull.locked

    async def test_nightly_needs_an_approved_first_pull(self, db_session):
        _, user, _ = await _first_pull(db_session)
        with pytest.raises(HTTPException, match="Review and import the first"):
            await endpoints.set_outside_hours_nightly(
                NightlyUpdate(nightly=True), db=db_session, current_user=user
            )

    async def test_ids_that_repeat_are_refused(self, db_session, server):
        _, user = await _connected(db_session)
        server.cells.append(_row(1, "102", "Shift", 9))
        with pytest.raises(HTTPException, match="more than once"):
            await endpoints.preview_outside_hours(
                _save(), db=db_session, current_user=user
            )

    async def test_another_department_sees_none_of_it(self, db_session):
        await _first_pull(db_session)
        other = await _add_org(db_session, "Other FD")
        who = SimpleNamespace(
            id=await _add_user(db_session, other, "Zed", "Zee", "1"),
            organization_id=other,
        )
        state = await endpoints.get_outside_hours(db=db_session, current_user=who)
        assert state.pull is None


@pytest.mark.usefixtures("server")
class TestNightly:
    async def test_new_rows_of_an_approved_kind_are_written(self, db_session, server):
        org, user = await _going_nightly(db_session)
        server.cells += [_row(4, "102", "Shift", 10), _row(5, "102", "Meeting", 11)]
        result = await run_outside_database_pull(db_session)
        assert result["rows_imported"] == 2
        assert await _count(db_session, ShiftAttendance, org) == 3
        assert await _count(db_session, AdminHoursEntry, org) == 2
        state = await _state(db_session, user)
        assert (state.last_imported, state.waiting) == (2, 0)

        twice = await run_outside_database_pull(db_session)
        assert twice["rows_imported"] == 0
        assert await _count(db_session, ShiftAttendance, org) == 3

    async def test_an_unknown_member_waits_in_one_import(self, db_session, server):
        org, user = await _going_nightly(db_session)
        before = await _count(db_session, HistoricalImport, org)
        server.cells.append(_row(4, "999", "Shift", 10))
        await run_outside_database_pull(db_session)
        assert await _count(db_session, ShiftAttendance, org) == 2
        assert (await _state(db_session, user)).waiting == 1
        await run_outside_database_pull(db_session)
        assert await _count(db_session, HistoricalImport, org) == before + 1

        await _add_user(db_session, org, "New", "Person", "999")
        await db_session.commit()
        result = await run_outside_database_pull(db_session)
        assert result["rows_imported"] == 1
        assert await _count(db_session, ShiftAttendance, org) == 3
        assert await _count(db_session, HistoricalImport, org) == before + 1

    async def test_a_kind_nobody_approved_waits(self, db_session, server):
        org, user = await _going_nightly(db_session)
        await endpoints.save_outside_hours(
            _save(
                kinds={"Shift": "shift", "Meeting": "admin", "Drill": "training"},
            ),
            db=db_session,
            current_user=user,
        )
        assert not (await _state(db_session, user)).nightly
        await endpoints.set_outside_hours_nightly(
            NightlyUpdate(nightly=True), db=db_session, current_user=user
        )
        server.cells += [_row(4, "101", "Drill", 10), _row(5, "101", "Shift", 11)]
        result = await run_outside_database_pull(db_session)
        assert result["rows_imported"] == 1
        state = await _state(db_session, user)
        assert state.waiting == 1
        assert state.last_counts.changed_rows == 0

    async def test_a_changed_or_deleted_row_is_counted_not_written(
        self, db_session, server
    ):
        org, user = await _going_nightly(db_session)
        server.cells[0]["end_column"] = datetime(2026, 11, 1, 20, 0)
        del server.cells[1]
        await run_outside_database_pull(db_session)
        counts = (await _state(db_session, user)).last_counts
        assert (counts.changed_rows, counts.missing_rows) == (1, 1)
        minutes = (
            await db_session.execute(
                select(ShiftAttendance.duration_minutes)
                .join(Shift, Shift.id == ShiftAttendance.shift_id)
                .where(Shift.organization_id == org)
            )
        ).scalars()
        assert sorted(minutes) == [240, 240]

    async def test_a_server_that_does_not_answer_is_reported(self, db_session, server):
        _, user = await _going_nightly(db_session)
        server.failure = "Nothing answered at db.example.org port 3306."
        result = await run_outside_database_pull(db_session)
        assert result["departments_failed"] == 1
        assert "Nothing answered" in (await _state(db_session, user)).last_error
        server.failure = None
        await run_outside_database_pull(db_session)
        assert (await _state(db_session, user)).last_error is None

    async def test_it_stops_when_its_person_may_no_longer_import(
        self, db_session, server
    ):
        org, user = await _going_nightly(db_session)
        await db_session.execute(
            text("DELETE FROM user_positions WHERE user_id = :u"), {"u": user.id}
        )
        await db_session.commit()
        server.cells.append(_row(4, "101", "Shift", 10))
        await run_outside_database_pull(db_session)
        assert await _count(db_session, ShiftAttendance, org) == 2
        assert "can no longer" in (await _state(db_session, user)).last_error


async def test_reading_chosen_columns_from_a_real_server(db_session):
    conn = await _own_server(db_session)
    with patch.object(settings, "OUTSIDE_DATABASE_ALLOW_PRIVATE_ADDRESS", True):
        async with open_outside_database(conn) as database:
            rows, utc = await database.rows(
                "users",
                {"id_column": "id"},
                join=Join("organizations", "id", "organization_id", {"name": "name"}),
                limit=5,
            )
            values, truncated = await database.values("organizations", "timezone")
            with pytest.raises(OutsideDatabaseError, match="no longer in users"):
                await database.rows("users", {"id_column": "id` FROM x -- "}, limit=5)
            with pytest.raises(OutsideDatabaseError, match="not shown"):
                await database.values("users", "password_hash")
            assert await database.foreign_keys()
    assert all(set(row) == {"id_column", "name"} for row in rows)
    assert utc == frozenset()
    assert isinstance(values, list)
    assert not truncated
