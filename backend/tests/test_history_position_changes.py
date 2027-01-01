"""The Historian is asked for the dates when a rank or an office changes hands.

Against the database, through the assignment paths' own history: a rank set on
a member, a position added to or taken from them. Pinned: nothing reaches a
record before it is confirmed, the dates are the ones the Historian gave, only
followed positions are asked about, and an answer counts once.
"""

from datetime import date, datetime, time, timedelta, timezone
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from sqlalchemy import select, update

from app.api.v1.endpoints.history import (
    confirm_position_changes,
    dismiss_position_changes,
    get_person,
    list_position_changes,
    list_serving_members,
    list_tracked_positions,
    replace_service_periods,
    update_tracked_position,
)
from app.core.database import database_manager
from app.models.history import (
    HistoricalMember,
    HistoryTermReview,
    HistoryTrackedPosition,
    PublicationLevel,
)
from app.models.member_position_term import MemberPositionTerm
from app.models.member_rank_term import MemberRankTerm
from app.models.operational_rank import OperationalRank
from app.models.user import Position, UserStatus
from app.schemas.history import (
    ConfirmedPositionChange,
    PositionChangesConfirm,
    PositionChangesDismiss,
    ServicePeriodsReplace,
    TrackedPositionUpdate,
)
from app.schemas.operational_rank import RankCreate, RankUpdate
from app.services import history_notifications as notices_module
from app.services import history_position_changes as changes_module
from app.services.email_service import EmailService
from app.services.history_member_sync import HistoryMemberSync
from app.services.history_position_changes import HistoryPositionChanges
from app.services.history_service import HistoryService
from app.services.operational_rank_service import OperationalRankService
from tests.test_history_member_sync import _modules
from tests.test_history_module import _org, _position, _user

pytestmark = pytest.mark.integration

SWITCHED = date(2026, 3, 2)
OFFICIAL = date(2026, 3, 16)


def _noon(day: date) -> datetime:
    return datetime.combine(day, time(12), timezone.utc)


@pytest.fixture
async def dept(db_session):
    """A department with History on: a Historian, the outgoing Chief, the
    incoming one and a captain, all in post before History looked."""
    db = db_session
    org_id = await _org(db)
    await _modules(db, org_id, history=True)
    for order, (code, name) in enumerate(
        [("fire_chief", "Chief"), ("captain", "Captain")]
    ):
        db.add(
            OperationalRank(
                organization_id=org_id,
                rank_code=code,
                display_name=name,
                sort_order=order,
            )
        )
    desk = await _position(db, org_id, "Historian", ["history.manage"])
    historian = await _user(db, org_id, "Dana", desk)
    helen = await _user(db, org_id, "Helen")
    owen = await _user(db, org_id, "Owen")
    helen.rank, owen.rank = "fire_chief", "captain"
    helen.hire_date = owen.hire_date = date(2005, 6, 1)
    await db.flush()
    service = HistoryPositionChanges(db)
    await service.followed(org_id)
    # Followed since well before the changes these tests date.
    await db.execute(
        update(HistoryTrackedPosition)
        .where(HistoryTrackedPosition.organization_id == org_id)
        .values(tracked_since=_noon(date(2025, 1, 1)))
    )
    await db.execute(
        update(MemberRankTerm)
        .where(MemberRankTerm.organization_id == org_id)
        .values(started_at=_noon(date(2019, 1, 7)))
    )
    return SimpleNamespace(
        db=db, org=org_id, historian=historian, helen=helen, owen=owen, service=service
    )


async def _set_rank(d, member, rank, day: date) -> None:
    """Change a rank as the member screens do, as though on ``day``."""
    began = datetime.now(timezone.utc) - timedelta(minutes=1)
    member.rank = rank
    await d.db.flush()
    for column in (MemberRankTerm.started_at, MemberRankTerm.ended_at):
        await d.db.execute(
            update(MemberRankTerm)
            .where(MemberRankTerm.user_id == member.id, column >= began)
            .values({column.key: _noon(day)})
        )


async def _switch_chief(d) -> None:
    await _set_rank(d, d.helen, None, SWITCHED)
    await _set_rank(d, d.owen, "fire_chief", SWITCHED)


async def _hold(d, member, position_id: str, start: date, end: date | None = None):
    position = await d.db.get(Position, position_id)
    d.db.add(
        MemberPositionTerm(
            organization_id=d.org,
            user_id=member.id,
            position_id=position_id,
            position_name=position.name,
            position_kind=position.kind,
            started_at=_noon(start),
            ended_at=_noon(end) if end else None,
        )
    )
    await d.db.flush()


async def _followed_office(d, name: str) -> str:
    """An office followed since before the changes these tests date."""
    office = await _position(d.db, d.org, name)
    await d.service.followed(d.org)
    await d.db.execute(
        update(HistoryTrackedPosition)
        .where(HistoryTrackedPosition.organization_id == d.org)
        .values(tracked_since=_noon(date(2025, 1, 1)))
    )
    return office


async def _waiting(d):
    return await list_position_changes(db=d.db, current_user=d.historian)


async def _confirm(d, *answers: tuple):
    return await confirm_position_changes(
        PositionChangesConfirm(
            changes=[
                ConfirmedPositionChange(id=i, started_on=s, ended_on=e)
                for i, s, e in answers
            ]
        ),
        db=d.db,
        current_user=d.historian,
    )


async def _record(d, member) -> HistoricalMember | None:
    person_id = await d.db.scalar(
        select(HistoricalMember.id).where(HistoricalMember.user_id == member.id)
    )
    return (
        await HistoryService(d.db).get_person(d.org, person_id) if person_id else None
    )


def _held(person, name: str) -> list[tuple]:
    return sorted(
        (
            (t.held_from_date, t.held_to_date)
            for p in person.service_periods
            for t in p.titles
            if t.title.name == name
        ),
        key=str,
    )


class TestAHandover:
    async def test_both_sides_are_offered_together_and_nothing_is_written(self, dept):
        await _switch_chief(dept)
        (group,) = await _waiting(dept)
        assert (group.name, group.kind, group.changed_on) == ("Chief", "rank", SWITCHED)
        left, took = group.changes
        assert (left.member_name, left.asks_start, left.asks_end) == (
            "Helen Tester",
            False,
            True,
        )
        assert (left.started_on, left.ended_on) == (date(2019, 1, 7), SWITCHED)
        assert (took.member_name, took.asks_start, took.asks_end) == (
            "Owen Tester",
            True,
            False,
        )
        assert (took.started_on, took.person_id) == (SWITCHED, None)
        assert await _record(dept, dept.helen) is None
        assert await _record(dept, dept.owen) is None

    async def test_the_historians_dates_are_kept_and_access_is_not_touched(self, dept):
        await _switch_chief(dept)
        (group,) = await _waiting(dept)
        left, took = group.changes
        remaining = await _confirm(
            dept, (left.id, None, SWITCHED), (took.id, OFFICIAL, None)
        )
        assert remaining == []

        helen, owen = await _record(dept, dept.helen), await _record(dept, dept.owen)
        assert _held(helen, "Chief") == [(date(2019, 1, 7), SWITCHED)]
        assert _held(owen, "Chief") == [(OFFICIAL, None)]
        assert owen.publication_level == PublicationLevel.DRAFT
        assert dept.owen.rank == "fire_chief"
        term = await dept.db.scalar(
            select(MemberRankTerm).where(
                MemberRankTerm.user_id == dept.owen.id,
                MemberRankTerm.ended_at.is_(None),
            )
        )
        assert term.started_at.date() == SWITCHED

    async def test_an_existing_entry_is_ended_not_doubled(self, dept):
        await HistoryMemberSync(dept.db).start_record(
            dept.org, dept.helen.id, dept.historian.id
        )
        person = await _record(dept, dept.helen)
        assert _held(person, "Chief") == [(None, None)]
        await _switch_chief(dept)
        (group,) = await _waiting(dept)
        await _confirm(
            dept,
            (group.changes[0].id, None, OFFICIAL),
            (group.changes[1].id, OFFICIAL, None),
        )
        assert _held(await _record(dept, dept.helen), "Chief") == [(None, OFFICIAL)]

    async def test_a_second_answer_is_refused(self, dept):
        await _switch_chief(dept)
        (group,) = await _waiting(dept)
        answer = (group.changes[0].id, None, SWITCHED)
        await _confirm(dept, answer)
        with pytest.raises(HTTPException) as refused:
            await _confirm(dept, answer)
        assert refused.value.status_code == 400
        assert "already been answered" in refused.value.detail
        assert _held(await _record(dept, dept.helen), "Chief") == [
            (date(2019, 1, 7), SWITCHED)
        ]

    async def test_a_date_asked_for_must_be_given(self, dept):
        await _switch_chief(dept)
        (group,) = await _waiting(dept)
        with pytest.raises(HTTPException) as refused:
            await _confirm(dept, (group.changes[1].id, None, None))
        assert "first day for Owen Tester" in refused.value.detail

    async def test_dismissing_leaves_the_record_alone(self, dept):
        await _switch_chief(dept)
        (group,) = await _waiting(dept)
        remaining = await dismiss_position_changes(
            PositionChangesDismiss(ids=[c.id for c in group.changes]),
            db=dept.db,
            current_user=dept.historian,
        )
        assert remaining == []
        assert await _record(dept, dept.owen) is None

    async def test_another_departments_change_cannot_be_answered(self, dept):
        await _switch_chief(dept)
        (group,) = await _waiting(dept)
        elsewhere = await _org(dept.db)
        with pytest.raises(ValueError, match="already been answered"):
            await dept.service.dismiss(
                elsewhere, [group.changes[0].id], dept.historian.id
            )
        assert len(await _waiting(dept)) == 1


class TestARecordStartedByAnAnswer:
    """A first answer starts the member's record. It carries what nobody has
    asked about, and none of the other changes still waiting or turned down."""

    async def test_other_changes_are_not_written_with_it(self, dept):
        president = await _position(dept.db, dept.org, "President")
        secretary = await _position(dept.db, dept.org, "Secretary")
        treasurer = await _position(dept.db, dept.org, "Treasurer")
        await dept.service.followed(dept.org)
        await dept.db.execute(
            update(HistoryTrackedPosition)
            .where(HistoryTrackedPosition.organization_id == dept.org)
            .values(tracked_since=_noon(date(2025, 1, 1)))
        )
        # Before anything was followed, so never asked about.
        await _hold(dept, dept.owen, treasurer, date(2012, 1, 9), date(2014, 1, 6))
        await _hold(dept, dept.owen, secretary, date(2025, 2, 3), date(2025, 9, 1))
        await _hold(dept, dept.owen, president, date(2026, 1, 5))
        await _switch_chief(dept)
        asked = {
            g.name: c.id
            for g in await _waiting(dept)
            for c in g.changes
            if c.member_name == "Owen Tester"
        }
        assert set(asked) == {"Chief", "President", "Secretary"}
        await dismiss_position_changes(
            PositionChangesDismiss(ids=[asked["Secretary"]]),
            db=dept.db,
            current_user=dept.historian,
        )
        remaining = await _confirm(dept, (asked["President"], OFFICIAL, None))
        owen = await _record(dept, dept.owen)
        assert _held(owen, "President") == [(OFFICIAL, None)]
        assert _held(owen, "Treasurer") == [(date(2012, 1, 9), date(2014, 1, 6))]
        assert _held(owen, "Secretary") == []
        assert _held(owen, "Chief") == []
        assert {g.name for g in remaining} == {"Chief"}

    async def test_an_earlier_time_in_a_rank_can_be_ended_after_a_later_one_began(
        self, dept
    ):
        await _set_rank(dept, dept.helen, None, SWITCHED)
        back = date(2026, 6, 1)
        await _set_rank(dept, dept.helen, "fire_chief", back)
        changes = {
            bool(c.asks_end): c.id for g in await _waiting(dept) for c in g.changes
        }
        await _confirm(dept, (changes[False], back, None))
        assert await _confirm(dept, (changes[True], None, OFFICIAL)) == []
        assert _held(await _record(dept, dept.helen), "Chief") == [
            (date(2019, 1, 7), OFFICIAL),
            (back, None),
        ]

    async def test_an_office_taken_away_and_given_back_is_one_time_in_it(self, dept):
        office = await _position(dept.db, dept.org, "President")
        await dept.service.followed(dept.org)
        await dept.db.execute(
            update(HistoryTrackedPosition)
            .where(HistoryTrackedPosition.organization_id == dept.org)
            .values(tracked_since=_noon(date(2025, 1, 1)))
        )
        await _hold(dept, dept.owen, office, date(2026, 1, 1), date(2026, 3, 1))
        await _hold(dept, dept.owen, office, date(2026, 3, 2))
        (group,) = await _waiting(dept)
        began = date(2026, 1, 15)
        await _confirm(dept, (group.changes[0].id, began, None))
        assert _held(await _record(dept, dept.owen), "President") == [(began, None)]

        await dept.db.execute(
            update(MemberPositionTerm)
            .where(
                MemberPositionTerm.position_id == office,
                MemberPositionTerm.ended_at.is_(None),
            )
            .values(ended_at=_noon(date(2026, 8, 3)))
        )
        (group,) = await _waiting(dept)
        ended = date(2026, 8, 10)
        await _confirm(dept, (group.changes[0].id, None, ended))
        assert _held(await _record(dept, dept.owen), "President") == [(began, ended)]

    @pytest.mark.parametrize("rank", [True, False])
    async def test_one_given_back_after_its_end_was_confirmed_is_a_new_time(
        self, dept, rank
    ):
        """The Historian has said they left, so being back is news."""
        office = await _followed_office(dept, "President")
        again, ended = SWITCHED + timedelta(days=1), date(2026, 8, 3)
        if rank:
            await _set_rank(dept, dept.helen, None, SWITCHED)
        else:
            await _hold(dept, dept.helen, office, date(2019, 1, 7), SWITCHED)
        (group,) = await _waiting(dept)
        await _confirm(dept, (group.changes[0].id, None, SWITCHED))
        if rank:
            await _set_rank(dept, dept.helen, "fire_chief", again)
            await _set_rank(dept, dept.helen, None, ended)
        else:
            await _hold(dept, dept.helen, office, again, ended)
        (group,) = await _waiting(dept)
        (change,) = group.changes
        assert (change.asks_start, change.asks_end) == (True, True)
        assert await _confirm(dept, (change.id, again, ended)) == []
        name = "Chief" if rank else "President"
        assert _held(await _record(dept, dept.helen), name) == [
            (date(2019, 1, 7), SWITCHED),
            (again, ended),
        ]

    async def test_a_rank_can_end_on_its_confirmed_first_day(self, dept):
        await _set_rank(dept, dept.owen, "fire_chief", SWITCHED)
        (group,) = await _waiting(dept)
        await _confirm(dept, (group.changes[0].id, OFFICIAL, None))
        await _set_rank(dept, dept.owen, "captain", date(2026, 3, 20))
        (group,) = await _waiting(dept)
        await _confirm(dept, (group.changes[0].id, None, OFFICIAL))
        assert _held(await _record(dept, dept.owen), "Chief") == [(OFFICIAL, OFFICIAL)]

    async def test_a_rank_renamed_since_ends_the_entry_it_began(self, dept):
        await _set_rank(dept, dept.owen, "fire_chief", SWITCHED)
        (group,) = await _waiting(dept)
        await _confirm(dept, (group.changes[0].id, OFFICIAL, None))
        await dept.db.execute(
            update(OperationalRank)
            .where(
                OperationalRank.organization_id == dept.org,
                OperationalRank.rank_code == "fire_chief",
            )
            .values(display_name="Chief of Department")
        )
        person = await _record(dept, dept.owen)
        view = await get_person(person.id, db=dept.db, current_user=dept.historian)
        assert ("Chief of Department", OFFICIAL) in [
            (h.name, h.since) for h in view.held_now
        ]
        ended = date(2026, 8, 3)
        await _set_rank(dept, dept.owen, "captain", ended)
        (group,) = await _waiting(dept)
        await _confirm(dept, (group.changes[0].id, None, ended))
        owen = await _record(dept, dept.owen)
        assert _held(owen, "Chief") == [(OFFICIAL, ended)]
        assert _held(owen, "Chief of Department") == []

    async def test_a_last_day_is_not_put_on_a_later_time_begun_that_day(self, dept):
        await _set_rank(dept, dept.helen, None, SWITCHED)
        await _set_rank(dept, dept.helen, "fire_chief", date(2026, 6, 1))
        changes = {
            bool(c.asks_end): c.id for g in await _waiting(dept) for c in g.changes
        }
        await _confirm(dept, (changes[False], OFFICIAL, None))
        await _confirm(dept, (changes[True], None, OFFICIAL))
        assert _held(await _record(dept, dept.helen), "Chief") == [
            (date(2019, 1, 7), OFFICIAL),
            (OFFICIAL, None),
        ]


class TestWhatIsAskedAbout:
    async def test_a_deleted_rank_is_still_asked_about(self, dept):
        await _set_rank(dept, dept.helen, None, SWITCHED)
        rank = await dept.db.scalar(
            select(OperationalRank).where(
                OperationalRank.organization_id == dept.org,
                OperationalRank.rank_code == "fire_chief",
            )
        )
        await OperationalRankService(dept.db).delete_rank(rank.id, dept.org)
        (group,) = await _waiting(dept)
        assert (group.name, group.kind) == ("Chief", "rank")
        assert await _confirm(dept, (group.changes[0].id, None, OFFICIAL)) == []

    @pytest.mark.parametrize("tracked", [True, False])
    async def test_a_deleted_office_is_still_asked_about(self, dept, tracked):
        """Deleting it takes it from whoever holds it."""
        office = await _position(dept.db, dept.org, "Quartermaster")
        await dept.service.followed(dept.org)
        await dept.db.execute(
            update(HistoryTrackedPosition)
            .where(HistoryTrackedPosition.position_id == office)
            .values(tracked_since=_noon(date(2025, 1, 1)), is_tracked=tracked)
        )
        await _hold(dept, dept.owen, office, date(2020, 2, 3))
        position = await dept.db.get(Position, office)
        await dept.db.delete(position)
        await dept.db.flush()
        groups = await _waiting(dept)
        if not tracked:
            assert groups == []
            return
        ((change,),) = [g.changes for g in groups]
        assert (groups[0].name, groups[0].kind) == ("Quartermaster", "office")
        assert (change.asks_start, change.asks_end) == (False, True)
        assert await _confirm(dept, (change.id, None, OFFICIAL)) == []
        assert _held(await _record(dept, dept.owen), "Quartermaster") == [
            (date(2020, 2, 3), OFFICIAL)
        ]

    async def test_a_retired_rank_is_still_followed(self, dept):
        """Its holders keep it, so somebody will give it up one day."""
        await dept.db.execute(
            update(OperationalRank)
            .where(OperationalRank.organization_id == dept.org)
            .values(is_active=False)
        )
        await _set_rank(dept, dept.helen, None, SWITCHED)
        (group,) = await _waiting(dept)
        assert (group.name, group.changes[0].ended_on) == ("Chief", SWITCHED)
        listed = await list_tracked_positions(db=dept.db, current_user=dept.historian)
        assert ("Chief", True) in {(p.name, p.is_tracked) for p in listed}

    async def test_a_rank_retired_unused_is_not_offered(self, dept):
        dept.db.add(
            OperationalRank(
                organization_id=dept.org,
                rank_code="deputy_chief",
                display_name="Deputy Chief",
                is_active=False,
            )
        )
        await dept.db.flush()
        listed = await list_tracked_positions(db=dept.db, current_user=dept.historian)
        assert "Deputy Chief" not in {p.name for p in listed}

    async def test_the_first_look_reports_nobody_already_in_post(self, db_session):
        org_id = await _org(db_session)
        db_session.add(
            OperationalRank(
                organization_id=org_id, rank_code="fire_chief", display_name="Chief"
            )
        )
        member = await _user(db_session, org_id, "Ruth")
        member.rank = "fire_chief"
        await db_session.flush()
        await db_session.execute(
            update(MemberRankTerm)
            .where(MemberRankTerm.user_id == member.id)
            .values(started_at=datetime.now(timezone.utc) - timedelta(minutes=5))
        )
        assert await HistoryPositionChanges(db_session).waiting(org_id) == []

    async def test_other_ranks_and_committees_wait_to_be_switched_on(self, dept):
        committee = await _position(dept.db, dept.org, "Bylaws Committee")
        await dept.db.execute(
            update(Position).where(Position.id == committee).values(kind="committee")
        )
        listed = {
            p.name: (p.kind, p.is_tracked)
            for p in await list_tracked_positions(
                db=dept.db, current_user=dept.historian
            )
        }
        assert listed == {
            "Chief": ("rank", True),
            "Captain": ("rank", False),
            "Historian": ("office", True),
            "Bylaws Committee": ("committee", False),
        }

    async def test_a_position_switched_off_is_not_asked_about(self, dept):
        await _switch_chief(dept)
        chief = next(
            p
            for p in await list_tracked_positions(
                db=dept.db, current_user=dept.historian
            )
            if p.name == "Chief"
        )

        async def switch(on: bool) -> None:
            await update_tracked_position(
                chief.id,
                TrackedPositionUpdate(is_tracked=on),
                db=dept.db,
                current_user=dept.historian,
            )

        await switch(False)
        assert await _waiting(dept) == []
        # Back on, it asks about changes from now, not the one it was off for.
        await switch(True)
        assert await _waiting(dept) == []

    async def test_each_member_of_a_shared_office_is_asked_about_alone(self, dept):
        board = await _position(dept.db, dept.org, "Board of Directors")
        await dept.service.followed(dept.org)
        await dept.db.execute(
            update(HistoryTrackedPosition).values(tracked_since=_noon(date(2025, 1, 1)))
        )
        await _hold(dept, dept.helen, board, date(2020, 1, 1), SWITCHED)
        await _hold(dept, dept.owen, board, SWITCHED)
        await _hold(dept, dept.historian, board, SWITCHED)
        groups = await _waiting(dept)
        assert [len(g.changes) for g in groups] == [1, 1, 1]

    async def test_a_slip_put_right_the_same_day_is_not_a_change(self, dept):
        await _set_rank(dept, dept.owen, "fire_chief", SWITCHED)
        await _set_rank(dept, dept.owen, "captain", SWITCHED)
        await _set_rank(dept, dept.helen, None, SWITCHED)
        await _set_rank(dept, dept.helen, "fire_chief", SWITCHED)
        assert await _waiting(dept) == []

    async def test_the_rank_and_the_position_that_mirrors_it_are_one(self, dept):
        mirror = await _position(dept.db, dept.org, "Chief", slug="fire_chief")
        await dept.db.execute(
            update(Position)
            .where(Position.id == mirror)
            .values(is_system=True, kind="system")
        )
        await _set_rank(dept, dept.owen, "fire_chief", SWITCHED)
        await _hold(dept, dept.owen, mirror, SWITCHED + timedelta(days=1))
        (group,) = await _waiting(dept)
        assert [c.started_on for c in group.changes] == [SWITCHED]

    async def test_a_renamed_rank_code_is_not_a_change_of_rank(self, dept):
        await OperationalRankService(dept.db)._move_rank_references(
            dept.org, "fire_chief", "department_chief"
        )
        await dept.db.execute(
            update(OperationalRank)
            .where(OperationalRank.rank_code == "fire_chief")
            .values(rank_code="department_chief")
        )
        assert await _waiting(dept) == []
        await dept.db.refresh(dept.helen, ["rank"])
        assert dept.helen.rank == "department_chief"
        await _set_rank(dept, dept.helen, None, SWITCHED)
        (group,) = await _waiting(dept)
        assert group.name == "Chief"

    @pytest.mark.parametrize("tracked", [True, False])
    async def test_a_rank_may_take_the_code_of_one_deleted(self, dept, tracked):
        """The deleted rank's changes stay its own, and wait as they did."""
        ranks = OperationalRankService(dept.db)
        for code, name in (("company", "Company"), ("station", "Station")):
            dept.db.add(
                OperationalRank(
                    organization_id=dept.org, rank_code=code, display_name=name
                )
            )
        await dept.db.flush()
        await dept.service.followed(dept.org)
        await dept.db.execute(
            update(HistoryTrackedPosition)
            .where(HistoryTrackedPosition.organization_id == dept.org)
            .values(tracked_since=_noon(date(2025, 1, 1)), is_tracked=tracked)
        )
        # From the one straight to the other: two ranks, not one kept on.
        await _set_rank(dept, dept.owen, "company", date(2026, 1, 5))
        await _set_rank(dept, dept.owen, "station", SWITCHED)
        codes = {
            r.rank_code: r.id
            for r in await dept.db.scalars(
                select(OperationalRank).where(
                    OperationalRank.organization_id == dept.org
                )
            )
        }

        def asked(groups):
            return {
                (g.name, c.started_on, c.ended_on, c.asks_start, c.asks_end)
                for g in groups
                for c in g.changes
            }

        before = asked(await _waiting(dept))
        assert len(before) == (3 if tracked else 0)
        await ranks.delete_rank(codes["company"], dept.org)
        await ranks.update_rank(
            codes["station"], RankUpdate(rank_code="company"), dept.org
        )
        assert asked(await _waiting(dept)) == before

    @pytest.mark.parametrize(
        ("name", "code", "same"),
        [
            ("Ladder Company Officer", "company", False),
            ("Company", "company", True),
            # A built-in rank is its code, whatever it is called.
            ("Chief of Department", "fire_chief", True),
        ],
    )
    async def test_a_rank_made_with_a_deleted_ones_code(self, dept, name, code, same):
        if code == "company":
            dept.db.add(
                OperationalRank(
                    organization_id=dept.org, rank_code=code, display_name="Company"
                )
            )
            await dept.db.flush()
            await dept.service.followed(dept.org)
            await dept.db.execute(
                update(HistoryTrackedPosition)
                .where(HistoryTrackedPosition.organization_id == dept.org)
                .values(tracked_since=_noon(date(2025, 1, 1)), is_tracked=True)
            )
            await _set_rank(dept, dept.helen, code, date(2026, 1, 5))
        await _set_rank(dept, dept.helen, "captain", SWITCHED)
        rank_id = await dept.db.scalar(
            select(OperationalRank.id).where(
                OperationalRank.organization_id == dept.org,
                OperationalRank.rank_code == code,
            )
        )
        ranks = OperationalRankService(dept.db)
        await ranks.delete_rank(rank_id, dept.org)
        before = {g.name: len(g.changes) for g in await _waiting(dept)}
        old = "Company" if code == "company" else "Chief"
        assert before[old] == 1
        await ranks.create_rank(RankCreate(rank_code=code, display_name=name), dept.org)
        after = {g.name: len(g.changes) for g in await _waiting(dept)}
        now = name if same else old
        assert after == {now if n == old else n: c for n, c in before.items()}
        (listed,) = [f for f in await dept.service.followed(dept.org) if f.name == name]
        # A rank of its own starts unfollowed; one put back keeps the choice.
        assert listed.is_tracked is same

    async def test_a_rank_code_may_change_only_its_capitals(self, dept):
        rank = OperationalRank(
            organization_id=dept.org, rank_code="Station", display_name="Station"
        )
        dept.db.add(rank)
        await dept.db.flush()
        await dept.service.followed(dept.org)
        await _set_rank(dept, dept.owen, "Station", SWITCHED)
        await _set_rank(dept, dept.owen, "captain", SWITCHED + timedelta(days=9))
        await OperationalRankService(dept.db).update_rank(
            rank.id, RankUpdate(rank_code="station"), dept.org
        )
        codes = await dept.db.scalars(
            select(MemberRankTerm.rank_code).where(
                MemberRankTerm.user_id == dept.owen.id,
                MemberRankTerm.rank_name == "Station",
            )
        )
        assert codes.all() == ["station"]


class TestTellingTheHistorian:
    async def test_one_notice_however_often_it_runs(self, dept, monkeypatch):
        sent = []

        async def send(org_id, user_ids, notice):
            sent.append((org_id, user_ids, notice))
            return True

        monkeypatch.setattr(changes_module, "send_history_notice", send)
        assert await dept.service.tell_historians(dept.org) == 0
        await _switch_chief(dept)
        assert await dept.service.tell_historians(dept.org) == 2
        assert await dept.service.tell_historians(dept.org) == 0
        ((org_id, user_ids, notice),) = sent
        # Whoever may confirm it is told: the Historian, and a Chief, whose
        # rank carries the same duty. Not the Chief who has just stood down.
        assert (org_id, sorted(user_ids)) == (
            dept.org,
            sorted([dept.historian.id, dept.owen.id]),
        )
        assert "Chief" in notice["subject"]
        assert "Owen" not in notice["body_html"] + notice["message"]
        assert len(await _waiting(dept)) == 1

    async def test_a_notice_nobody_received_is_sent_again(self, dept, monkeypatch):
        reached = [False, True]

        async def send(*_):
            return reached.pop(0)

        monkeypatch.setattr(changes_module, "send_history_notice", send)
        await _switch_chief(dept)
        assert await dept.service.tell_historians(dept.org) == 0
        assert await dept.service.tell_historians(dept.org) == 2
        assert await dept.service.tell_historians(dept.org) == 0

    async def test_a_notice_with_nobody_to_send_it_to_waits(self, dept):
        # Nobody holds the duty until a Historian is appointed.
        dept.historian.status = UserStatus.DROPPED_VOLUNTARY
        await _set_rank(dept, dept.helen, None, SWITCHED)
        assert await dept.service.tell_historians(dept.org) == 0
        assert (
            await dept.db.scalar(
                select(HistoryTermReview.id).where(
                    HistoryTermReview.organization_id == dept.org,
                    HistoryTermReview.end_notified_at.is_not(None),
                )
            )
            is None
        )

    @pytest.mark.parametrize(
        ("bell", "email", "reached"),
        [
            (True, (0, 1), True),
            (False, (1, 0), True),
            (False, (0, 1), False),
            (RuntimeError("database away"), (1, 0), False),
        ],
    )
    async def test_the_sender_says_whether_it_reached_anybody(
        self, dept, monkeypatch, bell, email, reached
    ):
        async def session():
            yield dept.db

        async def record(*_):
            if isinstance(bell, Exception):
                raise bell
            return bell

        async def send_email(*_, **__):
            return email

        monkeypatch.setattr(database_manager, "get_session", session)
        monkeypatch.setattr(notices_module, "_record_in_app", record)
        monkeypatch.setattr(EmailService, "send_email", send_email)
        notice = notices_module.position_changes_notice(["Chief"])
        told = await notices_module.send_history_notice(
            dept.org, [dept.historian.id], notice
        )
        assert told is reached

    async def test_silent_while_the_module_is_off(self, dept, monkeypatch):
        async def send(*_):
            raise AssertionError("sent")

        monkeypatch.setattr(changes_module, "send_history_notice", send)
        await _switch_chief(dept)
        await _modules(dept.db, dept.org, history=False)
        dept.db.expire_all()
        assert await dept.service.tell_historians(dept.org) == 0


class TestSomebodyStillServing:
    async def test_everyone_on_the_roster_is_listed_with_their_record(self, dept):
        ruth = await _user(dept.db, dept.org, "Ruth")
        ruth.status = UserStatus.DROPPED_VOLUNTARY
        await _user(dept.db, await _org(dept.db), "Elsewhere")
        person = await HistoryMemberSync(dept.db).start_record(
            dept.org, dept.helen.id, dept.historian.id
        )
        found = await list_serving_members(
            search=None, limit=50, offset=0, db=dept.db, current_user=dept.historian
        )
        assert [(m.name, m.positions, m.person_id) for m in found.items] == [
            ("Dana Tester", ["Historian"], None),
            ("Helen Tester", ["Chief"], person.id),
            ("Owen Tester", ["Captain"], None),
        ]
        assert found.total == 3
        assert found.items[2].service_years is None
        only = await list_serving_members(
            search="ow", limit=50, offset=0, db=dept.db, current_user=dept.historian
        )
        assert [m.name for m in only.items] == ["Owen Tester"]

    async def test_the_roster_filter_tells_serving_from_past(self, dept):
        sync = HistoryMemberSync(dept.db)
        for member in (dept.helen, dept.owen):
            await sync.start_record(dept.org, member.id, dept.historian.id)
        dept.owen.status = UserStatus.DROPPED_VOLUNTARY
        await dept.db.flush()
        from app.services.history_service import Viewer

        service, viewer = HistoryService(dept.db), Viewer.of(dept.historian)
        for serving, name in ((True, "Helen"), (False, "Owen")):
            people, total = await service.list_people(viewer, serving=serving)
            assert ([p.first_name for p in people], total) == ([name], 1)

    async def test_the_record_shows_what_they_hold_now_apart(self, dept):
        person = await HistoryMemberSync(dept.db).start_record(
            dept.org, dept.helen.id, dept.historian.id
        )
        view = await get_person(person.id, db=dept.db, current_user=dept.historian)
        assert [(h.name, h.since) for h in view.held_now] == [
            ("Chief", date(2019, 1, 7))
        ]
        assert [
            (t.name, t.is_current) for p in view.service_periods for t in p.titles
        ] == [("Chief", True)]

    async def test_an_earlier_time_in_an_office_held_again_is_not_current(self, dept):
        """Even with no last day, which the Historian chose not to record."""
        office = await _followed_office(dept, "President")
        first, again = date(2025, 2, 3), date(2026, 5, 4)
        await _hold(dept, dept.owen, office, first)
        (group,) = await _waiting(dept)
        await _confirm(dept, (group.changes[0].id, first, None))
        await dept.db.execute(
            update(MemberPositionTerm)
            .where(MemberPositionTerm.position_id == office)
            .values(ended_at=_noon(date(2025, 9, 1)))
        )
        await _hold(dept, dept.owen, office, again)
        await dept.db.refresh(dept.owen, ["positions"])
        dept.owen.positions.append(await dept.db.get(Position, office))
        await dept.db.flush()
        later = next(c for g in await _waiting(dept) for c in g.changes if c.asks_start)
        await _confirm(dept, (later.id, again, None))
        person = await _record(dept, dept.owen)
        view = await get_person(person.id, db=dept.db, current_user=dept.historian)
        assert {
            t.held_from_date: t.is_current
            for p in view.service_periods
            for t in p.titles
            if t.name == "President"
        } == {first: False, again: True}

    async def test_a_title_renamed_in_history_is_still_what_they_hold(self, dept):
        office = await _followed_office(dept, "President")
        await _hold(dept, dept.owen, office, SWITCHED)
        await dept.db.refresh(dept.owen, ["positions"])
        dept.owen.positions.append(await dept.db.get(Position, office))
        await dept.db.flush()
        (group,) = await _waiting(dept)
        await _confirm(dept, (group.changes[0].id, OFFICIAL, None))
        title = await HistoryService(dept.db)._title_by_key(dept.org, "president")
        title.name, title.name_key = "Board President", "board president"
        await dept.db.flush()
        person = await _record(dept, dept.owen)
        view = await get_person(person.id, db=dept.db, current_user=dept.historian)
        assert ("President", OFFICIAL) in [(h.name, h.since) for h in view.held_now]
        assert ("Board President", True) in [
            (t.name, t.is_current) for p in view.service_periods for t in p.titles
        ]

    @pytest.mark.parametrize(
        ("ended", "accepted"), [(None, False), ("2015-01-01", True)]
    )
    async def test_only_a_past_position_can_be_added(self, dept, ended, accepted):
        person = await HistoryMemberSync(dept.db).start_record(
            dept.org, dept.helen.id, dept.historian.id
        )
        captain = await HistoryService(dept.db)._title_by_key(dept.org, "captain")
        chief = person.service_periods[0].titles[0]
        payload = ServicePeriodsReplace(
            periods=[
                {
                    "start_date": "2005-06-01",
                    "start_precision": "day",
                    "is_ongoing": True,
                    "titles": [
                        {"title_id": chief.title_id},
                        {
                            "title_id": captain.id,
                            "held_from_date": "2012-01-01",
                            "held_to_date": ended,
                        },
                    ],
                }
            ],
            expected_revision_number=person.revision_number,
            edit_kind="substantial",
        )
        save = replace_service_periods(
            person.id, payload, db=dept.db, current_user=dept.historian
        )
        if accepted:
            view = await save
            assert len(view.service_periods[0].titles) == 2
        else:
            with pytest.raises(HTTPException) as refused:
                await save
            assert refused.value.status_code == 400
            assert "come from the membership record" in refused.value.detail
