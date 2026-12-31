"""The hours board (owner decisions 2026-12-16).

A department switches it on and sets up lists of members — officers, the rest,
administrative members — each showing the members' hours and calls for a
year, half, quarter or month starting on the department's own date. The
figures are the ones an evaluation shows for the same dates, so the unit tests
here cover the board's own rules (periods, places, filters, visibility, former
members) and the integration tests prove the figures arrive from those
sources: finalized shifts only, training, and the total of the shown hours.
"""

import asyncio
import json
import uuid
from datetime import date, datetime, timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import text
from sqlalchemy.dialects import mysql
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.endpoints.hours_board import (
    BOARD_VIEWS_PER_MINUTE,
    get_hours_board,
    get_hours_board_status,
)
from app.models.operational_rank import OperationalRank
from app.models.training import (
    Shift,
    ShiftAttendance,
    TrainingRecord,
    TrainingStatus,
    TrainingType,
)
from app.models.user import Organization, Position
from app.schemas.hours_board import (
    HoursBoardList,
    HoursBoardListResult,
    HoursBoardRow,
    HoursBoardSettings,
)
from app.services import hours_board_service
from app.services.hours_board_service import (
    BOARD_CACHE_SECONDS,
    HoursBoardService,
    _place_rows,
    clear_board_cache,
    period_end_for,
    period_start_for,
    read_settings,
)
from app.services.organization_service import OrganizationService

# 2025 is a past year whatever the clock says, so no test reads "now".
YEAR_START = date(2025, 1, 1)


@pytest.fixture(autouse=True)
def _fresh_board_cache():
    """A board kept by one test must not answer the next."""
    clear_board_cache()
    yield
    clear_board_cache()


def _uid() -> str:
    return str(uuid.uuid4())


@pytest.mark.unit
class TestPeriods:
    def test_a_calendar_year(self):
        s = HoursBoardSettings()
        assert period_start_for(s, date(2025, 7, 4)) == date(2025, 1, 1)
        assert period_end_for(s, date(2025, 1, 1)) == date(2025, 12, 31)

    def test_an_award_year_starting_in_july(self):
        s = HoursBoardSettings(period_start_month=7)
        assert period_start_for(s, date(2025, 3, 1)) == date(2024, 7, 1)
        assert period_start_for(s, date(2025, 7, 1)) == date(2025, 7, 1)
        assert period_end_for(s, date(2025, 7, 1)) == date(2026, 6, 30)

    def test_quarters_count_from_the_start_date(self):
        s = HoursBoardSettings(
            period="quarter", period_start_month=2, period_start_day=15
        )
        assert period_start_for(s, date(2025, 6, 1)) == date(2025, 5, 15)
        assert period_end_for(s, date(2025, 5, 15)) == date(2025, 8, 14)
        assert period_start_for(s, date(2025, 2, 14)) == date(2024, 11, 15)

    def test_a_start_day_past_28_is_refused(self):
        with pytest.raises(ValidationError):
            HoursBoardSettings(period_start_day=31)


@pytest.mark.unit
class TestSettingsShape:
    def test_columns_are_stored_in_the_boards_order(self):
        s = HoursBoardSettings(columns=["calls", "shift_hours", "calls"])
        assert s.columns == ["shift_hours", "calls"]

    def test_a_hidden_ranking_column_falls_back_to_the_first_shown(self):
        s = HoursBoardSettings(
            columns=["calls", "training_hours"], rank_by="total_hours"
        )
        assert s.ranking_column() == "training_hours"

    def test_two_lists_with_one_id_are_refused(self):
        with pytest.raises(ValidationError):
            HoursBoardSettings(
                lists=[
                    HoursBoardList(id="a", name="A"),
                    HoursBoardList(id="a", name="B"),
                ]
            )

    def test_an_unreadable_stored_section_reads_as_off(self):
        org = Organization(
            settings={"hours_board": {"enabled": True, "period": "decade"}}
        )
        assert read_settings(org).enabled is False

    def test_equal_figures_share_a_place(self):
        rows = [
            HoursBoardRow(user_id=str(i), name=str(i), calls=calls)
            for i, calls in enumerate([9, 7, 7, 3])
        ]
        _place_rows(rows, "calls")
        assert [r.place for r in rows] == [1, 2, 2, 4]


# ---------------------------------------------------------------- database


async def _org(db: AsyncSession) -> Organization:
    org_id = _uid()
    await db.execute(
        text(
            "INSERT INTO organizations (id, name, organization_type, slug, timezone, "
            "settings) VALUES (:id, 'Board FD', 'fire_department', :slug, "
            "'America/New_York', :settings)"
        ),
        {"id": org_id, "slug": f"board-{org_id[:8]}", "settings": json.dumps({})},
    )
    db.add_all(
        [
            OperationalRank(
                organization_id=org_id, rank_code="captain", display_name="Captain"
            ),
            OperationalRank(
                organization_id=org_id,
                rank_code="firefighter",
                display_name="Firefighter",
            ),
        ]
    )
    await db.flush()
    return await db.get(Organization, org_id)


async def _member(
    db: AsyncSession,
    org: Organization,
    first: str,
    last: str,
    *,
    rank: str = "firefighter",
    member_class: str = "operational",
    status: str = "active",
) -> str:
    user_id = _uid()
    await db.execute(
        text(
            "INSERT INTO users (id, organization_id, username, first_name, last_name, "
            "email, password_hash, status, `rank`, member_class) VALUES "
            "(:id, :org, :un, :first, :last, :em, 'hashed', :status, :rank, :cls)"
        ),
        {
            "id": user_id,
            "org": org.id,
            "un": f"m-{user_id[:8]}",
            "first": first,
            "last": last,
            "em": f"{user_id[:8]}@test.com",
            "status": status,
            "rank": rank,
            "cls": member_class,
        },
    )
    return user_id


async def _shift(
    db: AsyncSession,
    org: Organization,
    user_id: str,
    day: date,
    minutes: int,
    calls: int,
    *,
    finalized: bool = True,
) -> None:
    shift_id = _uid()
    start = datetime(day.year, day.month, day.day, 8, 0)
    db.add(
        Shift(
            id=shift_id,
            organization_id=org.id,
            shift_date=day,
            start_time=start,
            end_time=start + timedelta(minutes=minutes),
            is_finalized=finalized,
        )
    )
    db.add(
        ShiftAttendance(
            id=_uid(),
            shift_id=shift_id,
            user_id=user_id,
            checked_in_at=start,
            checked_out_at=start + timedelta(minutes=minutes),
            duration_minutes=minutes,
            call_count=calls,
        )
    )
    await db.flush()


async def _training(db: AsyncSession, org: Organization, user_id: str, hours: float):
    db.add(
        TrainingRecord(
            id=_uid(),
            organization_id=org.id,
            user_id=user_id,
            course_name="Company Drill",
            training_type=TrainingType.CONTINUING_EDUCATION,
            status=TrainingStatus.COMPLETED,
            completion_date=date(2025, 3, 10),
            hours_completed=hours,
        )
    )
    await db.flush()


async def _configure(db: AsyncSession, org: Organization, **settings) -> None:
    await HoursBoardService(db).update_settings(
        org.id, HoursBoardSettings(enabled=True, **settings)
    )


async def _board(db, org, *, leadership=(), start=YEAR_START):
    return await HoursBoardService(db).board(
        org.id, viewer_permissions=list(leadership), can_manage=False, start=start
    )


@pytest.mark.integration
class TestFigures:
    async def test_a_board_switched_off_shows_nothing(self, db_session):
        org = await _org(db_session)
        await _member(db_session, org, "Dana", "Whitaker")

        board = await _board(db_session, org)

        assert board.enabled is False
        assert board.lists == []

    async def test_hours_and_calls_come_from_finalized_shifts(self, db_session):
        org = await _org(db_session)
        dana = await _member(db_session, org, "Dana", "Whitaker")
        await _shift(db_session, org, dana, date(2025, 2, 1), 720, 3)
        await _shift(db_session, org, dana, date(2025, 2, 8), 600, 2)
        # Not finalized: an officer has not credited it yet.
        await _shift(db_session, org, dana, date(2025, 2, 15), 600, 5, finalized=False)
        # Last year.
        await _shift(db_session, org, dana, date(2024, 12, 31), 600, 4)
        await _training(db_session, org, dana, 6.5)
        await _configure(db_session, org)

        (everyone,) = (await _board(db_session, org)).lists
        (row,) = everyone.rows

        assert row.shift_hours == 22
        assert row.calls == 5
        assert row.training_hours == 6.5
        assert row.admin_hours == 0
        assert row.total_hours == 28.5
        assert row.events_attended is None  # not a chosen column

    async def test_a_ranked_board_with_medals_places_by_the_chosen_column(
        self, db_session
    ):
        org = await _org(db_session)
        a = await _member(db_session, org, "Ann", "Able")
        b = await _member(db_session, org, "Bo", "Baker")
        c = await _member(db_session, org, "Cy", "Cole")
        await _shift(db_session, org, a, date(2025, 3, 1), 60, 1)
        await _shift(db_session, org, b, date(2025, 3, 1), 600, 9)
        await _shift(db_session, org, c, date(2025, 3, 1), 600, 9)
        await _configure(db_session, org, rank_by="calls")

        rows = (await _board(db_session, org)).lists[0].rows

        assert [(r.name, r.place) for r in rows] == [
            ("Bo Baker", 1),
            ("Cy Cole", 1),
            ("Ann Able", 3),
        ]

    async def test_alphabetical_and_plain_boards_show_no_places(self, db_session):
        org = await _org(db_session)
        a = await _member(db_session, org, "Ann", "Able")
        z = await _member(db_session, org, "Zed", "Zane")
        await _shift(db_session, org, z, date(2025, 3, 1), 600, 9)
        await _shift(db_session, org, a, date(2025, 3, 1), 60, 1)

        await _configure(db_session, org, order="alphabetical")
        rows = (await _board(db_session, org)).lists[0].rows
        assert [(r.name, r.place) for r in rows] == [
            ("Ann Able", None),
            ("Zed Zane", None),
        ]

        await _configure(db_session, org, ranking_style="table")
        rows = (await _board(db_session, org)).lists[0].rows
        assert [(r.name, r.place) for r in rows] == [
            ("Zed Zane", None),
            ("Ann Able", None),
        ]

    async def test_a_quarter_counts_only_its_own_months(self, db_session):
        org = await _org(db_session)
        dana = await _member(db_session, org, "Dana", "Whitaker")
        await _shift(db_session, org, dana, date(2025, 3, 31), 600, 1)
        await _shift(db_session, org, dana, date(2025, 4, 1), 120, 2)
        await _configure(db_session, org, period="quarter")

        board = await _board(db_session, org, start=date(2025, 4, 1))

        assert (board.period_start, board.period_end) == (
            date(2025, 4, 1),
            date(2025, 6, 30),
        )
        assert board.previous_start == date(2025, 1, 1)
        assert board.next_start == date(2025, 7, 1)
        assert board.lists[0].rows[0].shift_hours == 2

    async def test_a_date_that_starts_no_period_is_refused(self, db_session):
        org = await _org(db_session)
        await _configure(db_session, org)

        with pytest.raises(ValueError, match="does not start"):
            await _board(db_session, org, start=date(2025, 2, 1))
        with pytest.raises(ValueError, match="not started"):
            await _board(db_session, org, start=date(9999, 1, 1))
        with pytest.raises(ValueError, match="too far back"):
            await _board(db_session, org, start=date(1, 1, 1))


@pytest.mark.integration
class TestLists:
    async def test_lists_filter_by_rank_and_class(self, db_session):
        org = await _org(db_session)
        await _member(db_session, org, "Cap", "Tain", rank="captain")
        await _member(db_session, org, "Fire", "Fighter")
        await _member(
            db_session, org, "Ad", "Min", rank="", member_class="administrative"
        )
        await _configure(
            db_session,
            org,
            lists=[
                HoursBoardList(id="o", name="Officers", ranks=["captain"]),
                HoursBoardList(
                    id="f",
                    name="Firefighters",
                    ranks=["firefighter"],
                    member_classes=["operational"],
                ),
                HoursBoardList(id="a", name="Admin", member_classes=["administrative"]),
            ],
        )

        board = await _board(db_session, org)

        assert {entry.name: [r.name for r in entry.rows] for entry in board.lists} == {
            "Officers": ["Cap Tain"],
            "Firefighters": ["Fire Fighter"],
            "Admin": ["Ad Min"],
        }
        assert board.lists[0].rows[0].rank == "Captain"

    async def test_a_position_filter(self, db_session):
        org = await _org(db_session)
        treasurer = Position(
            id=_uid(),
            organization_id=org.id,
            name="Treasurer",
            slug=f"treasurer_{_uid()[:6]}",
            permissions=[],
        )
        db_session.add(treasurer)
        lee = await _member(db_session, org, "Lee", "Park")
        await _member(db_session, org, "Other", "Member")
        await db_session.flush()
        await db_session.execute(
            text("INSERT INTO user_positions (user_id, position_id) VALUES (:u, :p)"),
            {"u": lee, "p": treasurer.id},
        )
        await _configure(
            db_session,
            org,
            lists=[HoursBoardList(id="t", name="Board", position_ids=[treasurer.id])],
        )

        rows = (await _board(db_session, org)).lists[0].rows

        assert [r.name for r in rows] == ["Lee Park"]

    async def test_a_leadership_list_is_left_out_for_other_members(self, db_session):
        org = await _org(db_session)
        await _member(db_session, org, "Dana", "Whitaker")
        await _configure(
            db_session,
            org,
            lists=[
                HoursBoardList(id="all", name="Everyone"),
                HoursBoardList(id="short", name="Shortlist", visibility="leadership"),
            ],
        )

        member_view = await _board(db_session, org)
        leader_view = await _board(db_session, org, leadership=["reports.view"])

        assert [entry.name for entry in member_view.lists] == ["Everyone"]
        assert [entry.name for entry in leader_view.lists] == ["Everyone", "Shortlist"]

    async def test_former_members_appear_only_when_chosen_and_credited(
        self, db_session
    ):
        org = await _org(db_session)
        await _member(db_session, org, "Still", "Here")
        left = await _member(
            db_session, org, "Left", "Early", status="dropped_voluntary"
        )
        await _member(db_session, org, "Long", "Gone", status="deceased")
        await _shift(db_session, org, left, date(2025, 2, 1), 600, 2)

        await _configure(db_session, org)
        names = [r.name for r in (await _board(db_session, org)).lists[0].rows]
        assert names == ["Still Here"]

        await _configure(
            db_session, org, include_former_members=True, order="alphabetical"
        )
        rows = (await _board(db_session, org)).lists[0].rows
        assert [(r.name, r.former_member) for r in rows] == [
            ("Left Early", True),
            ("Still Here", False),
        ]

    async def test_a_suspended_member_is_still_a_current_member(self, db_session):
        # A suspension is not time away (member_service_history_service), so the
        # member's work stays on the default board, unmarked.
        org = await _org(db_session)
        quiet = await _member(db_session, org, "Quiet", "Spell", status="suspended")
        await _shift(db_session, org, quiet, date(2025, 2, 1), 600, 2)

        await _configure(db_session, org)
        rows = (await _board(db_session, org)).lists[0].rows

        assert [(r.name, r.former_member) for r in rows] == [("Quiet Spell", False)]


@pytest.mark.unit
class TestRankCodesReadCurrent:
    """A settings save reads rank codes after the organization lock, current.

    A rank rename takes that lock first and rewrites the lists; read from the
    request's snapshot, the old code would pass and be written back.
    """

    async def test_the_save_validates_against_a_locking_read(self):
        service = HoursBoardService(MagicMock())
        org = SimpleNamespace(id="org-1", settings={})
        with (
            patch.object(service, "_organization", AsyncMock(return_value=org)),
            patch.object(
                service, "_rank_names", AsyncMock(return_value={})
            ) as rank_names,
        ):
            service.db.flush = AsyncMock()
            await service.update_settings("org-1", HoursBoardSettings())
        rank_names.assert_awaited_once_with("org-1", current=True)

    async def test_the_current_read_is_a_shared_lock(self):
        db = MagicMock()
        db.execute = AsyncMock(return_value=MagicMock(all=MagicMock(return_value=[])))
        await HoursBoardService(db)._rank_names("org-1", current=True)
        sql = str(db.execute.await_args.args[0].compile(dialect=mysql.dialect()))
        assert "LOCK IN SHARE MODE" in sql or "FOR SHARE" in sql


@pytest.mark.unit
class TestSuspendedViewer:
    """A suspended account keeps only its own records; the board is everyone's."""

    @staticmethod
    def _suspended() -> SimpleNamespace:
        return SimpleNamespace(
            id="u1", organization_id="org-1", status="suspended", deleted_at=None
        )

    async def test_the_board_is_refused(self):
        with pytest.raises(HTTPException) as caught:
            await get_hours_board(
                request=MagicMock(),
                start=None,
                db=MagicMock(),
                current_user=self._suspended(),
            )
        assert caught.value.status_code == 403

    async def test_the_menu_entry_is_hidden(self):
        with patch.object(
            HoursBoardService,
            "get_settings",
            AsyncMock(return_value=HoursBoardSettings(enabled=True)),
        ):
            status = await get_hours_board_status(
                db=MagicMock(), current_user=self._suspended()
            )
        assert status.enabled is False


def _list(list_id: str, visibility: str = "members", calls: int = 1):
    return HoursBoardListResult(
        id=list_id,
        name=list_id.title(),
        visibility=visibility,
        rows=[HoursBoardRow(user_id="u1", name="Dana Whitaker", calls=calls)],
    )


@pytest.mark.unit
class TestBoardCache:
    """A board is worked out once and reused for five minutes (owner decision
    2026-12-16), so a department opening it together reads the records once."""

    @staticmethod
    def _org(**settings) -> SimpleNamespace:
        stored = HoursBoardSettings(enabled=True, **settings).model_dump(mode="json")
        return SimpleNamespace(
            id="org-1", settings={"hours_board": stored}, timezone=None
        )

    @staticmethod
    def _db(shown=("u1",)) -> MagicMock:
        """A session answering which kept members are still on the board."""
        db = MagicMock()
        result = MagicMock()
        result.scalars.return_value.all.return_value = list(shown)
        db.execute = AsyncMock(return_value=result)
        return db

    @staticmethod
    async def _view(service, org, computed, *, leadership=("reports.view",)):
        with (
            patch.object(service, "_organization", AsyncMock(return_value=org)),
            patch.object(
                service, "_list_results", AsyncMock(return_value=computed)
            ) as work,
        ):
            board = await service.board(
                "org-1",
                viewer_permissions=list(leadership),
                can_manage=False,
                start=YEAR_START,
            )
        return board, work.await_count

    async def test_a_second_view_reuses_the_first(self):
        service = HoursBoardService(self._db())
        org = self._org()

        first, worked = await self._view(service, org, [_list("all", calls=3)])
        assert worked == 1
        second, worked = await self._view(service, org, [_list("all", calls=9)])

        assert worked == 0
        assert second.lists[0].rows[0].calls == 3
        assert second.lists == first.lists

    async def test_it_is_worked_out_again_after_five_minutes(self):
        service = HoursBoardService(MagicMock())
        org = self._org()
        with patch.object(hours_board_service.time, "monotonic", return_value=1000.0):
            await self._view(service, org, [_list("all", calls=3)])
        later = 1000.0 + BOARD_CACHE_SECONDS + 1
        with patch.object(hours_board_service.time, "monotonic", return_value=later):
            board, worked = await self._view(service, org, [_list("all", calls=9)])

        assert worked == 1
        assert board.lists[0].rows[0].calls == 9

    async def test_a_settings_change_shows_at_once(self):
        service = HoursBoardService(MagicMock())
        await self._view(service, self._org(), [_list("all", calls=3)])

        board, worked = await self._view(
            service, self._org(order="alphabetical"), [_list("all", calls=9)]
        )

        assert worked == 1
        assert board.lists[0].rows[0].calls == 9

    async def test_a_leadership_list_kept_for_leaders_is_not_shown_to_members(self):
        service = HoursBoardService(self._db())
        org = self._org(
            lists=[
                HoursBoardList(id="all", name="All"),
                HoursBoardList(id="officers", name="Officers", visibility="leadership"),
            ]
        )
        computed = [_list("all"), _list("officers", visibility="leadership")]
        leader, _ = await self._view(service, org, computed)
        member, worked = await self._view(service, org, computed, leadership=())

        assert [entry.id for entry in leader.lists] == ["all", "officers"]
        assert worked == 0
        assert [entry.id for entry in member.lists] == ["all"]

    async def test_a_member_removed_since_is_left_off_and_places_move_up(self):
        service = HoursBoardService(self._db(shown=("u2",)))
        org = self._org(rank_by="calls")
        computed = [
            HoursBoardListResult(
                id="all",
                name="All",
                visibility="members",
                rows=[
                    HoursBoardRow(user_id="u1", name="Ann Able", calls=9, place=1),
                    HoursBoardRow(user_id="u2", name="Bo Baker", calls=3, place=2),
                ],
            )
        ]
        await self._view(service, org, computed)

        board, worked = await self._view(service, org, computed)

        assert worked == 0
        assert [(r.user_id, r.place) for r in board.lists[0].rows] == [("u2", 1)]

    @staticmethod
    def _redis(*, claimed: bool, kept=(None,), claim_held=(True,)) -> MagicMock:
        """A connected cache whose board reads answer ``kept`` in turn and
        whose claim is ``claimed`` by this worker or held by another."""
        cache = MagicMock(is_connected=True)
        cache.get = AsyncMock(side_effect=list(kept) + [None] * 200)
        cache.set = AsyncMock(return_value=True)
        client = MagicMock()
        client.set = AsyncMock(return_value=True if claimed else None)
        client.exists = AsyncMock(side_effect=list(claim_held) + [False] * 200)
        client.get = AsyncMock(return_value=None)
        client.delete = AsyncMock(return_value=1)
        cache.redis_client = client
        return cache

    async def test_redis_keeps_it_when_connected(self):
        service = HoursBoardService(MagicMock())
        cache = self._redis(claimed=True)
        with patch.object(hours_board_service, "cache_manager", cache):
            await self._view(service, self._org(), [_list("all", calls=3)])

        key = cache.set.await_args.args[0]
        assert key.startswith("hours_board:lists:org-1:2025-01-01:")
        assert cache.set.await_args.args[1][0]["rows"][0]["calls"] == 3
        assert cache.set.await_args.kwargs == {"ttl": BOARD_CACHE_SECONDS}

    async def test_views_arriving_together_work_it_out_once(self):
        service = HoursBoardService(self._db())
        org = self._org()

        async def slow_work(*_args):
            await asyncio.sleep(0.05)
            return [_list("all", calls=3)]

        work = AsyncMock(side_effect=slow_work)
        with (
            patch.object(service, "_organization", AsyncMock(return_value=org)),
            patch.object(service, "_list_results", work),
        ):
            boards = await asyncio.gather(
                *(
                    service.board(
                        "org-1",
                        viewer_permissions=[],
                        can_manage=False,
                        start=YEAR_START,
                    )
                    for _ in range(4)
                )
            )

        assert work.await_count == 1
        assert {b.lists[0].rows[0].calls for b in boards} == {3}
        assert hours_board_service._turns == {}

    async def test_a_board_another_worker_is_working_out_is_waited_for(self):
        service = HoursBoardService(self._db())
        theirs = [_list("all", calls=7).model_dump(mode="json")]
        cache = self._redis(claimed=False, kept=(None, None, None, theirs))
        with (
            patch.object(hours_board_service, "cache_manager", cache),
            patch.object(hours_board_service, "_POLL_SECONDS", 0),
        ):
            board, worked = await self._view(service, self._org(), [_list("all")])

        assert worked == 0
        assert board.lists[0].rows[0].calls == 7
        cache.redis_client.delete.assert_not_awaited()

    async def test_a_worker_that_gives_up_leaves_it_to_this_one(self):
        service = HoursBoardService(self._db())
        cache = self._redis(claimed=False, claim_held=(False,))
        with (
            patch.object(hours_board_service, "cache_manager", cache),
            patch.object(hours_board_service, "_POLL_SECONDS", 0),
        ):
            board, worked = await self._view(
                service, self._org(), [_list("all", calls=4)]
            )

        assert worked == 1
        assert board.lists[0].rows[0].calls == 4

    async def test_this_workers_claim_is_released_after(self):
        service = HoursBoardService(self._db())
        cache = self._redis(claimed=True)
        token = {}

        async def remember(name, value, **_kwargs):
            token["value"] = value
            return True

        cache.redis_client.set = AsyncMock(side_effect=remember)
        cache.redis_client.get = AsyncMock(side_effect=lambda _k: token["value"])
        with patch.object(hours_board_service, "cache_manager", cache):
            await self._view(service, self._org(), [_list("all")])

        (claim_key,) = cache.redis_client.delete.await_args.args
        assert claim_key.endswith(":claim")
        assert cache.redis_client.set.await_args.kwargs == {
            "nx": True,
            "ex": hours_board_service._CLAIM_SECONDS,
        }

    async def test_the_process_cache_is_capped(self):
        service = HoursBoardService(MagicMock())
        for n in range(hours_board_service._LOCAL_CACHE_MAX + 5):
            await self._view(
                service,
                self._org(lists=[HoursBoardList(id="all", name=f"List {n}")]),
                [_list("all")],
            )

        assert len(hours_board_service._local_cache) == (
            hours_board_service._LOCAL_CACHE_MAX
        )


@pytest.mark.unit
class TestViewLimit:
    """Any period back to 1900 can be asked for, and each one not kept is
    worked out from every member's records, so each member is limited."""

    async def test_a_member_past_the_limit_is_refused(self):
        member = SimpleNamespace(
            id=_uid(), organization_id="org-1", status="active", deleted_at=None
        )
        request = MagicMock()
        request.headers = {}
        request.client = SimpleNamespace(host="203.0.113.9")
        with (
            patch(
                "app.api.v1.endpoints.hours_board.user_has_permission",
                return_value=False,
            ),
            patch.object(
                HoursBoardService, "board", AsyncMock(return_value="board")
            ) as board,
        ):
            for _ in range(BOARD_VIEWS_PER_MINUTE):
                await get_hours_board(
                    request=request, start=None, db=MagicMock(), current_user=member
                )
            with pytest.raises(HTTPException) as caught:
                await get_hours_board(
                    request=request, start=None, db=MagicMock(), current_user=member
                )

        assert caught.value.status_code == 429
        assert board.await_count == BOARD_VIEWS_PER_MINUTE


@pytest.mark.integration
class TestKeptBoard:
    async def test_an_anonymized_member_leaves_a_kept_board_at_once(self, db_session):
        org = await _org(db_session)
        dana = await _member(db_session, org, "Dana", "Whitaker")
        kim = await _member(db_session, org, "Kim", "Ortiz", status="deceased")
        await _shift(db_session, org, dana, date(2025, 2, 1), 600, 2)
        await _shift(db_session, org, kim, date(2025, 2, 1), 600, 5)
        await _configure(db_session, org, include_former_members=True)
        rows = (await _board(db_session, org)).lists[0].rows
        assert [r.name for r in rows] == ["Kim Ortiz", "Dana Whitaker"]

        await db_session.execute(
            text("UPDATE users SET anonymized_at = NOW() WHERE id = :id"),
            {"id": kim},
        )
        rows = (await _board(db_session, org)).lists[0].rows

        assert [(r.name, r.place) for r in rows] == [("Dana Whitaker", 1)]


@pytest.mark.integration
class TestSavingSettings:
    async def test_a_rank_or_position_from_elsewhere_is_refused(self, db_session):
        org = await _org(db_session)
        service = HoursBoardService(db_session)

        with pytest.raises(ValueError, match="rank"):
            await service.update_settings(
                org.id,
                HoursBoardSettings(
                    lists=[HoursBoardList(id="x", name="X", ranks=["admiral"])]
                ),
            )
        with pytest.raises(ValueError, match="position"):
            await service.update_settings(
                org.id,
                HoursBoardSettings(
                    lists=[HoursBoardList(id="x", name="X", position_ids=[_uid()])]
                ),
            )

    async def test_a_deleted_rank_or_position_a_list_held_does_not_block_saves(
        self, db_session
    ):
        org = await _org(db_session)
        gone_position = _uid()
        # Stored while the rank and position existed; both have since been
        # deleted, which nothing on the rank or position screens prevents.
        org.settings = {
            "hours_board": {
                "enabled": True,
                "lists": [
                    {
                        "id": "x",
                        "name": "Crew leads",
                        "ranks": ["crew_lead"],
                        "position_ids": [gone_position],
                    }
                ],
            }
        }
        await db_session.flush()
        service = HoursBoardService(db_session)
        kept = HoursBoardList(
            id="x", name="Crew leads", ranks=["crew_lead"], position_ids=[gone_position]
        )

        saved = await service.update_settings(
            org.id, HoursBoardSettings(enabled=False, lists=[kept])
        )
        assert saved.enabled is False

        with pytest.raises(ValueError, match="rank"):
            await service.update_settings(
                org.id,
                HoursBoardSettings(
                    lists=[kept.model_copy(update={"ranks": ["crew_lead", "admiral"]})]
                ),
            )
        with pytest.raises(ValueError, match="rank"):
            await service.update_settings(
                org.id,
                HoursBoardSettings(
                    lists=[kept.model_copy(update={"id": "y", "name": "Copy"})]
                ),
            )

    async def test_the_general_settings_save_cannot_write_the_board(self, db_session):
        org = await _org(db_session)
        await _configure(db_session, org, period="quarter")

        await OrganizationService(db_session).update_organization_settings(
            org.id, {"hours_board": {"enabled": False, "lists": [{"id": "x"}]}}
        )

        stored = await HoursBoardService(db_session).get_settings(org.id)
        assert stored.enabled is True
        assert stored.period == "quarter"
