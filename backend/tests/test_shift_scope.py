"""The lists a dashboard staffing tile opens hold the shifts it counted.

Owner decision 2026-12-22: each destination tab honours the tile's station,
platoon, special-operations and horizon filters. The calendar filters
the shifts it already holds; the lists tested here are filtered by the server.
"""

import uuid
from datetime import datetime, time, timedelta, timezone
from types import SimpleNamespace

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import select, text

from app.api.dependencies import ShiftScopeParams
from app.models.training import (
    Shift,
    ShiftAssignment,
    ShiftCompletionReport,
    ShiftStatus,
    ShiftSwapRequest,
    ShiftTimeOff,
)
from app.services.scheduling_service import SchedulingService
from app.services.scheduling_widget_service import SchedulingWidgetService
from app.services.shift_completion_service import ShiftCompletionService
from app.services.shift_scope import ShiftScope
from app.utils.org_timezone import resolve_org_today


def _uid() -> str:
    return str(uuid.uuid4())


@pytest.mark.unit
class TestTheQueryParameters:
    @staticmethod
    def _client():
        app = FastAPI()

        @app.get("/scope")
        async def read(scope: ShiftScopeParams = ShiftScope()):
            return vars(scope)

        return TestClient(app)

    def test_a_tile_link_becomes_a_scope(self):
        answer = self._client().get(
            "/scope?station_id=2&platoon=A&special_operations=true&horizon_days=14"
        )
        assert answer.json() == {
            "station_id": "2",
            "platoon": "A",
            "special_operations": True,
            "horizon_days": 14,
        }

    @pytest.mark.parametrize("days", ["0", "94", "soon"])
    def test_a_horizon_the_tiles_never_offer_is_refused(self, days):
        assert self._client().get(f"/scope?horizon_days={days}").status_code == 422

    async def test_no_filter_adds_nothing_to_the_query(self):
        assert await ShiftScope().bind(None, "org-1") is None


@pytest.fixture
async def dept(db_session):
    org, other_org = _uid(), _uid()
    for org_id in (org, other_org):
        await db_session.execute(
            text(
                "INSERT INTO organizations "
                "(id, name, organization_type, slug, timezone) "
                "VALUES (:id, 'FD', 'fire_department', :slug, 'America/New_York')"
            ),
            {"id": org_id, "slug": f"fd-{org_id[:8]}"},
        )
    members = {}
    for name, owner in (("ng", org), ("ortiz", org), ("else", other_org)):
        members[name] = _uid()
        await db_session.execute(
            text(
                "INSERT INTO users (id, organization_id, username, first_name, "
                "last_name, email, password_hash, status) VALUES "
                "(:id, :org, :un, 'A', :un, :em, 'h', 'active')"
            ),
            {
                "id": members[name],
                "org": owner,
                "un": f"{name}-{members[name][:6]}",
                "em": f"{members[name][:8]}@t.co",
            },
        )
    await db_session.commit()
    today = await resolve_org_today(db_session, org)
    return SimpleNamespace(org=org, other_org=other_org, today=today, **members)


async def _shift(db, dept, day, *, org=None, hours=12, **fields):
    # 17:00 UTC is midday in New York, so the shift's date is the same there.
    start = datetime.combine(
        dept.today + timedelta(days=day), time(17), tzinfo=timezone.utc
    )
    shift = Shift(
        id=_uid(),
        organization_id=org or dept.org,
        shift_date=start.date(),
        start_time=start,
        end_time=start + timedelta(hours=hours) if hours else None,
        **fields,
    )
    db.add(shift)
    await db.flush()
    return shift


async def _swaps(db, dept, **filters):
    scope = await ShiftScope(**filters).bind(db, dept.org)
    rows, total = await SchedulingService(db).get_swap_requests(dept.org, scope=scope)
    assert total == len(rows)
    return {row.id for row in rows}


async def _time_off(db, dept, **filters):
    scope = await ShiftScope(**filters).bind(db, dept.org)
    rows, total = await SchedulingService(db).get_time_off_requests(
        dept.org, scope=scope
    )
    assert total == len(rows)
    return {row.id for row in rows}


@pytest.mark.integration
class TestSwapRequests:
    async def _swap(self, db, dept, offering, requesting=None):
        swap = ShiftSwapRequest(
            id=_uid(),
            organization_id=dept.org,
            requesting_user_id=dept.ng,
            offering_shift_id=offering.id,
            requesting_shift_id=requesting.id if requesting else None,
        )
        db.add(swap)
        await db.flush()
        return swap.id

    async def test_each_filter_keeps_the_swaps_on_its_shifts(self, db_session, dept):
        match = await _shift(
            db_session,
            dept,
            3,
            station_id="2",
            platoon="A",
            activities={"special_operations": True},
        )
        plain = await _shift(
            db_session,
            dept,
            20,
            station_id="1",
            platoon="B",
            activities={"special_operations": False},
        )
        bare = await _shift(db_session, dept, -5)
        offered = await self._swap(db_session, dept, match)
        asked_for = await self._swap(db_session, dept, plain, match)
        elsewhere = await self._swap(db_session, dept, plain)
        past = await self._swap(db_session, dept, bare)

        wanted = {offered, asked_for}
        assert await _swaps(db_session, dept, station_id="2") == wanted
        assert await _swaps(db_session, dept, platoon="A") == wanted
        assert await _swaps(db_session, dept, special_operations=True) == wanted
        assert await _swaps(db_session, dept, horizon_days=14) == wanted
        assert await _swaps(db_session, dept, horizon_days=30) == {*wanted, elsewhere}
        assert await _swaps(db_session, dept, station_id="2", platoon="B") == set()
        assert await _swaps(db_session, dept) == {*wanted, elsewhere, past}

    async def test_the_window_is_the_horizon_counted_from_today(self, db_session, dept):
        today = await _shift(db_session, dept, 0)
        last = await _shift(db_session, dept, 6)
        after = await _shift(db_session, dept, 7)
        inside = {
            await self._swap(db_session, dept, today),
            await self._swap(db_session, dept, last),
        }
        await self._swap(db_session, dept, after)

        assert await _swaps(db_session, dept, horizon_days=7) == inside


@pytest.mark.integration
class TestTimeOff:
    async def _request(self, db, dept, user_id, first, last):
        row = ShiftTimeOff(
            id=_uid(),
            organization_id=dept.org,
            user_id=user_id,
            start_date=dept.today + timedelta(days=first),
            end_date=dept.today + timedelta(days=last),
        )
        db.add(row)
        await db.flush()
        return row.id

    async def test_a_window_keeps_requests_that_overlap_it(self, db_session, dept):
        spanning = await self._request(db_session, dept, dept.ng, -3, 1)
        ahead = await self._request(db_session, dept, dept.ng, 6, 9)
        await self._request(db_session, dept, dept.ng, 7, 9)
        await self._request(db_session, dept, dept.ng, -4, -1)

        assert await _time_off(db_session, dept, horizon_days=7) == {spanning, ahead}

    async def test_a_station_keeps_members_rostered_there_on_those_dates(
        self, db_session, dept
    ):
        shift = await _shift(db_session, dept, 3, station_id="2")
        db_session.add(
            ShiftAssignment(
                id=_uid(),
                organization_id=dept.org,
                shift_id=shift.id,
                user_id=dept.ng,
                position="firefighter",
            )
        )
        await db_session.flush()
        rostered = await self._request(db_session, dept, dept.ng, 2, 4)
        await self._request(db_session, dept, dept.ng, 5, 6)
        await self._request(db_session, dept, dept.ortiz, 2, 4)

        assert await _time_off(db_session, dept, station_id="2") == {rostered}
        assert await _time_off(db_session, dept, station_id="2", horizon_days=2) == (
            set()
        )


@pytest.mark.integration
class TestShiftReports:
    async def _report(self, db, dept, shift=None, day=0):
        report = ShiftCompletionReport(
            id=_uid(),
            organization_id=dept.org,
            shift_id=shift.id if shift else None,
            shift_date=shift.shift_date if shift else dept.today + timedelta(days=day),
            trainee_id=dept.ng,
            officer_id=dept.ortiz,
            hours_on_shift=12,
            review_status="approved",
        )
        db.add(report)
        await db.flush()
        return report.id

    async def test_every_report_list_takes_the_scope(self, db_session, dept):
        here = await self._report(
            db_session, dept, await _shift(db_session, dept, 0, station_id="2")
        )
        await self._report(
            db_session, dept, await _shift(db_session, dept, -9, station_id="2")
        )
        await self._report(
            db_session, dept, await _shift(db_session, dept, 0, station_id="1")
        )
        unlinked = await self._report(db_session, dept)
        service = ShiftCompletionService(db_session)

        async def ids(**filters):
            scope = await ShiftScope(**filters).bind(db_session, dept.org)
            lists = [
                await service.get_reports_by_officer(dept.org, dept.ortiz, scope=scope),
                await service.get_reports_for_trainee(dept.org, dept.ng, scope=scope),
                await service.get_reports_by_status(dept.org, "approved", scope=scope),
            ]
            found = [{r.id for r in rows} for rows in lists]
            assert found[0] == found[1] == found[2]
            return found[0]

        assert await ids(station_id="2", horizon_days=7) == {here}
        assert unlinked in await ids(horizon_days=7)
        assert len(await ids(horizon_days=7)) == 3
        assert len(await ids()) == 4


@pytest.mark.integration
async def test_a_tile_counts_an_open_ended_shift(db_session, dept):
    """With no end time, ``end_time > window_start`` is NULL and dropped it."""
    await _shift(db_session, dept, 3, hours=None, min_staffing=2)
    await _shift(db_session, dept, -2, hours=None, min_staffing=2)
    await _shift(db_session, dept, 3, org=dept.other_org, min_staffing=2)

    summary = await SchedulingWidgetService(db_session).summarize(
        dept.org, dept.today, dept.today + timedelta(days=6)
    )

    assert summary["open_slots"] == 2


@pytest.mark.integration
class TestOpenShifts:
    @staticmethod
    async def _candidates(db, dept, first=0, max_candidates=500, **filters):
        scope = await ShiftScope(**filters).bind(db, dept.org)
        # 5 AM in New York on the department's today.
        now = datetime.combine(dept.today, time(10), tzinfo=timezone.utc)
        rows = await SchedulingService(db)._open_shift_candidates(
            dept.org,
            dept.today + timedelta(days=first),
            dept.today + timedelta(days=6),
            max_candidates=max_candidates,
            now=now,
            scope=scope,
        )
        return {row.id for row in rows}

    async def test_last_nights_shift_still_running_is_listed(self, db_session, dept):
        """The tile counts it, so its tab lists it, though it is dated
        yesterday."""
        overnight = await _shift(db_session, dept, -1, hours=20)
        over = await _shift(db_session, dept, -1, hours=4)
        coming = await _shift(db_session, dept, 2)

        assert await self._candidates(db_session, dept, horizon_days=7) == {
            overnight.id,
            coming.id,
        }
        assert over.id not in await self._candidates(db_session, dept, horizon_days=7)

    async def test_a_later_from_date_is_kept(self, db_session, dept):
        await _shift(db_session, dept, 0, hours=30)
        coming = await _shift(db_session, dept, 2)

        listed = await self._candidates(db_session, dept, first=1, horizon_days=7)

        assert listed == {coming.id}

    async def test_the_station_is_applied_before_the_cap(self, db_session, dept):
        for _ in range(2):
            await _shift(db_session, dept, 1, station_id="1")
        wanted = await _shift(db_session, dept, 3, station_id="2")

        listed = await self._candidates(
            db_session, dept, max_candidates=2, station_id="2", horizon_days=7
        )

        assert listed == {wanted.id}

    async def test_a_cancelled_shift_is_out_of_scope(self, db_session, dept):
        cancelled = await _shift(
            db_session, dept, 1, status=ShiftStatus.CANCELLED.value
        )
        scope = await ShiftScope(horizon_days=7).bind(db_session, dept.org)
        rows = await db_session.execute(select(Shift.id).where(*scope.shift_criteria()))
        assert cancelled.id not in set(rows.scalars())
