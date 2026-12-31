"""Earlier offices and committees entered or corrected by hand (owner request
2026-12-26): offices held before the dated record began, known perhaps only to
the year, and dates the record caught late."""

import uuid
from datetime import date, datetime, timezone
from zoneinfo import ZoneInfo

import pytest
from fastapi import HTTPException
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.v1.endpoints.member_past_positions import (
    _EDITORS,
    _history_on_for_the_historian,
    add_past_position,
    list_past_position_options,
    remove_past_position,
    router,
    update_past_position,
)
from app.api.v1.endpoints.users import get_member_audit_history
from app.core.permissions import DEFAULT_POSITIONS
from app.models.history import DatePrecision
from app.models.member_position_term import MemberPositionTerm
from app.models.user import Position, User, UserStatus
from app.schemas.member_past_position import PastPositionWrite
from app.services.evaluation_data_service import Coverage, EvaluationDataService
from app.services.member_position_term_service import past_positions_for

pytestmark = [pytest.mark.integration]


async def _org(db: AsyncSession) -> str:
    org_id = str(uuid.uuid4())
    await db.execute(
        text(
            "INSERT INTO organizations (id, name, organization_type, slug, timezone) "
            "VALUES (:id, 'Past', 'fire_department', :slug, 'America/New_York')"
        ),
        {"id": org_id, "slug": f"past-{org_id[:8]}"},
    )
    return org_id


async def _user(db: AsyncSession, org_id: str, name: str) -> User:
    uid = str(uuid.uuid4())
    await db.execute(
        text(
            "INSERT INTO users (id, organization_id, username, first_name, "
            "last_name, email, password_hash, status) "
            "VALUES (:id, :org, :un, :fn, 'Past', :em, 'hashed', 'active')"
        ),
        {
            "id": uid,
            "org": org_id,
            "un": f"{name}-{uid[:8]}",
            "fn": name,
            "em": f"{name}-{uid[:8]}@test.example",
        },
    )
    return (
        await db.execute(
            select(User).where(User.id == uid).options(selectinload(User.positions))
        )
    ).scalar_one()


async def _position(db: AsyncSession, org_id: str, name: str, **extra) -> Position:
    values = {"kind": "office", "slug": f"p-{uuid.uuid4().hex[:8]}", **extra}
    position = Position(organization_id=org_id, name=name, permissions=[], **values)
    db.add(position)
    await db.flush()
    return position


@pytest.fixture
async def dept(db_session: AsyncSession):
    org_id = await _org(db_session)
    member = await _user(db_session, org_id, "member")
    return {
        "db": db_session,
        "org": org_id,
        "member": member,
        "uid": member.id,
        "historian": await _user(db_session, org_id, "historian"),
        "treasurer": await _position(db_session, org_id, "Treasurer"),
    }


def _typed(name: str, start: date, end: date, **extra) -> PastPositionWrite:
    return PastPositionWrite(
        name=name, kind="office", started_on=start, ended_on=end, **extra
    )


async def _add(dept, payload: PastPositionWrite):
    return await add_past_position(
        dept["member"].id, payload, db=dept["db"], current_user=dept["historian"]
    )


async def _stored(dept) -> list[MemberPositionTerm]:
    rows = await dept["db"].execute(
        select(MemberPositionTerm)
        .where(MemberPositionTerm.user_id == dept["member"].id)
        .execution_options(populate_existing=True)
    )
    return list(rows.scalars().all())


def test_the_historian_position_may_edit_them():
    assert set(_EDITORS) & set(DEFAULT_POSITIONS["historian"]["permissions"]) == {
        "history.manage"
    }


class TestWhileHistoryIsSwitchedOff:
    async def _editor(self, dept, permission: str) -> User:
        user = await _user(dept["db"], dept["org"], "editor")
        position = await _position(dept["db"], dept["org"], "Editor")
        position.permissions = [permission]
        user.positions.append(position)
        await dept["db"].flush()
        return user

    async def test_the_historian_may_not_edit(self, dept):
        historian = await self._editor(dept, "history.manage")
        with pytest.raises(HTTPException) as refused:
            await _history_on_for_the_historian(historian, frozenset({"training"}))
        assert refused.value.status_code == 403
        assert "History module is not enabled" in str(refused.value.detail)

        await _history_on_for_the_historian(historian, frozenset({"history"}))

    async def test_a_member_manager_still_may(self, dept):
        manager = await self._editor(dept, "members.manage")
        await _history_on_for_the_historian(manager, frozenset({"training"}))

    def test_every_route_checks(self):
        assert router.routes
        for route in router.routes:
            calls = [d.call for d in route.dependant.dependencies]
            assert _history_on_for_the_historian in calls, route.path


class TestAdding:
    async def test_a_year_only_office_covers_its_whole_years(self, dept):
        (listed,) = await _add(
            dept,
            _typed(
                " Second   Assistant Chief ",
                date(1987, 1, 1),
                date(1987, 1, 1),
                started_precision="year",
                started_circa=True,
                ended_precision="year",
            ),
        )
        assert listed.name == "Second Assistant Chief"
        assert (listed.started_on, listed.ended_on) == (
            date(1987, 1, 1),
            date(1987, 12, 31),
        )
        assert (listed.started_precision, listed.started_circa) == ("year", True)
        assert (listed.ended_precision, listed.ended_circa) == ("year", False)

    async def test_the_last_day_counts_as_held(self, dept):
        """A review period starting on an office's final day lists it."""
        await _add(dept, _typed("Secretary", date(2024, 6, 1), date(2024, 6, 1)))
        service = EvaluationDataService(dept["db"])
        tz = ZoneInfo("America/New_York")

        async def held(start: date, end: date) -> list[str]:
            figure = await service._positions(
                dept["org"], dept["member"], Coverage(start, end, ()), tz
            )
            return [item["label"] for item in figure["value"]]

        assert await held(date(2024, 6, 1), date(2024, 6, 30)) == ["Secretary"]
        assert await held(date(2024, 5, 1), date(2024, 6, 1)) == ["Secretary"]
        assert await held(date(2024, 6, 2), date(2024, 6, 30)) == []
        assert await held(date(2024, 5, 1), date(2024, 5, 31)) == []

    @pytest.mark.parametrize("zone", ["America/Los_Angeles", "UTC", "Asia/Tokyo"])
    async def test_a_corrected_time_zone_does_not_move_the_dates(self, dept, zone):
        await _add(dept, _typed("Secretary", date(2020, 1, 1), date(2021, 6, 30)))
        await dept["db"].execute(
            text("UPDATE organizations SET timezone = :tz WHERE id = :id"),
            {"tz": zone, "id": dept["org"]},
        )
        dept["db"].expire_all()
        (listed,) = await past_positions_for(dept["db"], dept["uid"], dept["org"])
        assert (listed["started_on"], listed["ended_on"]) == (
            date(2020, 1, 1),
            date(2021, 6, 30),
        )

    async def test_a_zone_past_the_date_line_keeps_its_day(self, dept):
        await dept["db"].execute(
            text(
                "UPDATE organizations SET timezone = 'Pacific/Auckland' WHERE id = :id"
            ),
            {"id": dept["org"]},
        )
        (listed,) = await _add(
            dept, _typed("Secretary", date(2020, 1, 1), date(2021, 6, 30))
        )
        assert (listed.started_on, listed.ended_on) == (
            date(2020, 1, 1),
            date(2021, 6, 30),
        )

    async def test_the_historian_may_not_open_a_former_member_this_way(self, dept):
        """Their profile is closed to anyone but the membership managers."""
        dept["member"].status = UserStatus.DECEASED
        await dept["db"].flush()
        term = _typed("Secretary", date(2020, 1, 1), date(2021, 6, 30))
        with pytest.raises(HTTPException) as refused:
            await _add(dept, term)
        assert refused.value.status_code == 404
        assert await _stored(dept) == []

        dept["historian"].positions.append(
            Position(
                organization_id=dept["org"],
                name="Membership",
                slug="membership-test",
                permissions=["members.manage"],
            )
        )
        await dept["db"].flush()
        assert len(await _add(dept, term)) == 1

    async def test_an_end_known_to_the_year_may_follow_a_day_in_it(self, dept):
        (listed,) = await _add(
            dept,
            _typed(
                "Captain",
                date(1987, 6, 15),
                date(1987, 1, 1),
                ended_precision="year",
            ),
        )
        assert listed.started_on == date(1987, 6, 15)

    async def test_a_position_on_the_list_is_linked_to_it(self, dept):
        (listed,) = await _add(
            dept,
            PastPositionWrite(
                position_id=dept["treasurer"].id,
                started_on=date(2001, 1, 1),
                ended_on=date(2004, 1, 1),
            ),
        )
        assert (listed.position_id, listed.name) == (dept["treasurer"].id, "Treasurer")

    async def test_another_departments_position_is_refused(self, dept):
        elsewhere = await _position(dept["db"], await _org(dept["db"]), "Chief")
        with pytest.raises(HTTPException) as refused:
            await _add(
                dept,
                PastPositionWrite(
                    position_id=elsewhere.id,
                    started_on=date(2001, 1, 1),
                    ended_on=date(2004, 1, 1),
                ),
            )
        assert refused.value.status_code == 400
        assert await _stored(dept) == []

    async def test_another_departments_member_is_not_found(self, dept):
        stranger = await _user(dept["db"], await _org(dept["db"]), "stranger")
        with pytest.raises(HTTPException) as refused:
            await add_past_position(
                stranger.id,
                _typed("Captain", date(2001, 1, 1), date(2002, 1, 1)),
                db=dept["db"],
                current_user=dept["historian"],
            )
        assert refused.value.status_code == 404

    @pytest.mark.parametrize(
        ("start", "end", "reason"),
        [
            (date(2005, 1, 1), date(2004, 1, 1), "end before it began"),
            (date(2005, 1, 1), date(9000, 1, 1), "end date cannot be in the future"),
            (date(9000, 1, 1), date(9001, 1, 1), "start date cannot be in the"),
        ],
    )
    async def test_impossible_dates_are_refused(self, dept, start, end, reason):
        with pytest.raises(HTTPException) as refused:
            await _add(dept, _typed("Captain", start, end))
        assert refused.value.status_code == 400
        assert reason in refused.value.detail

    async def test_the_same_term_twice_is_refused(self, dept):
        payload = _typed("Captain", date(2001, 1, 1), date(2002, 1, 1))
        await _add(dept, payload)
        with pytest.raises(HTTPException) as refused:
            await _add(dept, payload)
        assert "already listed" in refused.value.detail
        assert len(await _stored(dept)) == 1


class TestCorrecting:
    async def _recorded(self, dept) -> MemberPositionTerm:
        """A term the app closed itself, late in the evening in New York."""
        term = MemberPositionTerm(
            organization_id=dept["org"],
            user_id=dept["member"].id,
            position_id=dept["treasurer"].id,
            position_name="Treasurer",
            position_kind="office",
            started_at=datetime(2026, 1, 5, 15, 0, tzinfo=timezone.utc),
            ended_at=datetime(2026, 3, 11, 3, 0, tzinfo=timezone.utc),
        )
        dept["db"].add(term)
        await dept["db"].flush()
        return term

    async def _put(self, dept, term_id: str, start: date, end: date):
        return await update_past_position(
            dept["member"].id,
            term_id,
            PastPositionWrite(
                position_id=dept["treasurer"].id, started_on=start, ended_on=end
            ),
            db=dept["db"],
            current_user=dept["historian"],
        )

    async def test_an_end_recorded_late_is_moved_and_the_start_kept(self, dept):
        term = await self._recorded(dept)
        (listed,) = await self._put(dept, term.id, date(2026, 1, 5), date(2026, 2, 1))
        assert (listed.started_on, listed.ended_on) == (
            date(2026, 1, 5),
            date(2026, 2, 1),
        )
        (stored,) = await _stored(dept)
        assert stored.started_at.hour == 15

    async def test_one_day_is_allowed_when_the_start_has_a_time(self, dept):
        term = await self._recorded(dept)
        (listed,) = await self._put(dept, term.id, date(2026, 1, 5), date(2026, 1, 5))
        assert listed.started_on == listed.ended_on == date(2026, 1, 5)

    async def test_a_start_moved_onto_the_last_day_keeps_the_recorded_end(self, dept):
        term = await self._recorded(dept)
        term.ended_at = datetime(2026, 3, 10, 11, 0, tzinfo=timezone.utc)
        await dept["db"].flush()
        (listed,) = await self._put(dept, term.id, date(2026, 3, 10), date(2026, 3, 10))
        assert listed.started_on == listed.ended_on == date(2026, 3, 10)
        (stored,) = await _stored(dept)
        assert stored.ended_at.hour == 11

    async def test_an_office_still_held_is_not_one_of_these(self, dept):
        dept["member"].positions.append(dept["treasurer"])
        await dept["db"].flush()
        (term,) = await _stored(dept)
        for attempt in (
            self._put(dept, term.id, date(2020, 1, 1), date(2021, 1, 1)),
            remove_past_position(
                dept["member"].id,
                term.id,
                db=dept["db"],
                current_user=dept["historian"],
            ),
        ):
            with pytest.raises(HTTPException) as refused:
                await attempt
            assert refused.value.status_code == 404
        (stored,) = await _stored(dept)
        assert stored.ended_at is None

    async def test_removing_one_leaves_the_rest(self, dept):
        await _add(dept, _typed("Captain", date(2001, 1, 1), date(2002, 1, 1)))
        newest, _ = await _add(
            dept, _typed("Captain", date(2003, 1, 1), date(2004, 1, 1))
        )
        (left,) = await remove_past_position(
            dept["member"].id,
            newest.id,
            db=dept["db"],
            current_user=dept["historian"],
        )
        assert left.started_on == date(2001, 1, 1)


async def test_the_form_is_offered_offices_and_not_the_rank_mirrors(dept):
    await _position(dept["db"], dept["org"], "Captain", slug="captain", is_system=True)
    offered = await list_past_position_options(
        dept["member"].id, db=dept["db"], current_user=dept["historian"]
    )
    assert [option.name for option in offered] == ["Treasurer"]


async def test_each_change_is_in_the_members_audit_history(dept):
    path = {"db": dept["db"], "current_user": dept["historian"]}
    (added,) = await _add(dept, _typed("Captain", date(2001, 1, 1), date(2002, 1, 1)))
    await update_past_position(
        dept["member"].id,
        added.id,
        _typed("Captain", date(2001, 1, 1), date(2003, 1, 1)),
        **path,
    )
    await remove_past_position(dept["member"].id, added.id, **path)

    entries = await get_member_audit_history(
        user_id=uuid.UUID(dept["member"].id),
        page=1,
        page_size=50,
        event_type=None,
        **path,
    )
    assert {entry.description for entry in entries} == {
        "Earlier position added: Captain",
        "Earlier position corrected: Captain",
        "Earlier position removed: Captain",
    }


async def test_the_audit_history_says_no_more_than_was_known(dept):
    """A year-only date is stored as a moment nobody entered."""
    path = {"db": dept["db"], "current_user": dept["historian"]}
    years = {
        "started_precision": DatePrecision.YEAR,
        "ended_precision": DatePrecision.YEAR,
    }
    typed = _typed("Captain", date(2001, 1, 1), date(2003, 1, 1), **years)
    (added,) = await _add(dept, typed)
    await update_past_position(
        dept["member"].id,
        added.id,
        typed.model_copy(update={"ended_circa": True}),
        **path,
    )

    entries = await get_member_audit_history(
        user_id=uuid.UUID(dept["member"].id),
        page=1,
        page_size=50,
        event_type=None,
        **path,
    )
    (added_entry,) = [e for e in entries if "added" in e.description]
    (corrected,) = [e for e in entries if "corrected" in e.description]
    before = {"position": "Captain", "started": "2001", "ended": "2003"}
    assert added_entry.event_data == {"target_user_id": dept["member"].id, **before}
    assert corrected.event_data["from"] == before
    assert corrected.event_data["to"] == {**before, "ended": "about 2003"}
