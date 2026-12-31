"""Leaves of absence, as the owner decided them.

* An edit or extension cancels seats only on the days it adds, and the member
  is told (2026-12-16).
* An officer's leave touching one the member is on extends it (ORU2-7).
* "On leave" is a leave whose dates cover today, whatever the account status
  says (ORU2-6).
"""

import uuid
from datetime import date, datetime, time, timedelta, timezone
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock

import pytest
from fastapi import BackgroundTasks, HTTPException
from sqlalchemy import select

from app.api.v1.endpoints.member_leaves import (
    LeaveOfAbsenceCreate,
    LeaveOfAbsenceUpdate,
    create_leave_of_absence,
    update_leave_of_absence,
)
from app.models.notification import NotificationLog
from app.models.training import Shift, ShiftAssignment, TimeOffStatus, TrainingWaiver
from app.models.user import MemberLeaveOfAbsence, UserStatus
from app.services.admin_hub_service import _members_on_leave
from app.services.email_service import EmailService
from app.services.member_leave_service import newly_covered_days
from app.services.scheduling_service import SchedulingService
from tests.clock_support import reread_each_test
from tests.test_member_leave_self_grant import officers  # noqa: F401


def _clock() -> dict[str, Any]:
    return {"TODAY": datetime.now(timezone.utc).date()}


(TODAY,) = _clock().values()
_reread_clock = reread_each_test(__name__, _clock)


def _in(days: int) -> date:
    return TODAY + timedelta(days=days)


@pytest.mark.unit
class TestNewlyCoveredDays:
    D = [date(2026, 5, n) for n in range(1, 31)]

    @pytest.mark.parametrize(
        ("before", "after", "added"),
        [
            (None, (5, 9), [(5, 9)]),
            ((5, 9), (5, 9), []),
            ((5, 9), (6, 8), []),
            ((5, 9), (3, 12), [(3, 4), (10, 12)]),
            ((5, 9), (5, None), [(10, None)]),
            ((5, None), (5, 9), []),
            ((5, None), (3, None), [(3, 4)]),
            ((5, 9), (15, 20), [(15, 20)]),
        ],
    )
    def test_only_what_the_change_adds(self, before, after, added):
        def days(pair):
            return tuple(None if n is None else self.D[n] for n in pair)

        assert newly_covered_days(before and days(before), days(after)) == [
            days(pair) for pair in added
        ]


@pytest.fixture
async def rostered(db_session, officers):  # noqa: F811
    """The colleague, seated on a shift 10, 20 and 30 days out."""
    member = officers["colleague"]
    for days in (10, 20, 30):
        day = _in(days)
        start = datetime.combine(day, time(12), tzinfo=timezone.utc)
        shift = Shift(
            id=str(uuid.uuid4()),
            organization_id=member.organization_id,
            shift_date=day,
            start_time=start,
            end_time=start + timedelta(hours=8),
        )
        db_session.add(shift)
        await db_session.flush()
        db_session.add(
            ShiftAssignment(
                organization_id=member.organization_id,
                shift_id=shift.id,
                user_id=member.id,
                position="firefighter",
            )
        )
    await db_session.flush()
    return officers


async def _held(db, member) -> list[date]:
    rows = await db.scalars(
        select(Shift.shift_date)
        .join(ShiftAssignment, ShiftAssignment.shift_id == Shift.id)
        .where(
            ShiftAssignment.user_id == member.id,
            ShiftAssignment.assignment_status != "cancelled",
        )
        .order_by(Shift.shift_date)
    )
    return list(rows)


async def _told(db, member) -> list[str]:
    rows = await db.scalars(
        select(NotificationLog.message).where(
            NotificationLog.recipient_id == member.id,
            NotificationLog.subject.like("You were taken off%"),
        )
    )
    return list(rows)


async def _grant(db, people, start, end, **fields):
    return await create_leave_of_absence(
        LeaveOfAbsenceCreate(
            user_id=people["colleague"].id, start_date=start, end_date=end, **fields
        ),
        BackgroundTasks(),
        db,
        people["officer"],
    )


async def _leaves(db, member) -> list[tuple]:
    rows = await db.scalars(
        select(MemberLeaveOfAbsence)
        .where(MemberLeaveOfAbsence.user_id == member.id)
        .order_by(MemberLeaveOfAbsence.start_date)
        .execution_options(populate_existing=True)
    )
    return [(row.start_date, row.end_date) for row in rows]


@pytest.mark.integration
class TestTheMemberIsEmailed:
    async def test_which_shifts_a_leave_took_them_off_whatever_they_muted(
        self, db_session, rostered, monkeypatch
    ):
        """Owner decision 2026-12-27: never taken off a shift in silence."""
        sent = []

        async def send_email(self, to_emails, subject, html_body, **kwargs):
            sent.append((to_emails, subject, html_body))
            return len(to_emails), 0

        monkeypatch.setattr(EmailService, "send_email", send_email)
        member = rostered["colleague"]
        member.notification_preferences = {
            "email_notifications": False,
            "email_kinds": {"shift_notices": False, "staffing_clearance": False},
        }
        await db_session.flush()
        first, *_ = await _held(db_session, member)

        await _grant(db_session, rostered, first, first)

        (mail,) = [m for m in sent if m[1].startswith("You were taken off")]
        assert mail[0] == [member.email]
        assert first.strftime("%b %d, %Y") in mail[2]
        assert "before or after your leave" in mail[2]


@pytest.mark.integration
class TestEditingALeave:
    async def test_only_the_added_days_are_cleared(self, db_session, rostered):
        member = rostered["colleague"]
        # Recorded around the first shift without touching it, as though the
        # member had signed up for it during the leave.
        leave = MemberLeaveOfAbsence(
            id=str(uuid.uuid4()),
            organization_id=member.organization_id,
            user_id=member.id,
            leave_type="personal",
            start_date=_in(8),
            end_date=_in(12),
            active=True,
        )
        db_session.add(leave)
        await db_session.flush()

        await update_leave_of_absence(
            leave.id,
            LeaveOfAbsenceUpdate(end_date=_in(21)),
            BackgroundTasks(),
            db_session,
            rostered["officer"],
        )

        assert await _held(db_session, member) == [_in(10), _in(30)]
        (message,) = await _told(db_session, member)
        assert "your shift on it" in message

    async def test_shortening_it_clears_nothing(self, db_session, rostered):
        member = rostered["colleague"]
        leave = MemberLeaveOfAbsence(
            id=str(uuid.uuid4()),
            organization_id=member.organization_id,
            user_id=member.id,
            leave_type="personal",
            start_date=_in(8),
            end_date=_in(25),
            active=True,
        )
        db_session.add(leave)
        await db_session.flush()

        await update_leave_of_absence(
            leave.id,
            LeaveOfAbsenceUpdate(end_date=_in(22)),
            BackgroundTasks(),
            db_session,
            rostered["officer"],
        )

        assert await _held(db_session, member) == [_in(10), _in(20), _in(30)]
        assert await _told(db_session, member) == []


@pytest.mark.integration
class TestOverlappingLeaves:
    async def test_the_existing_leave_is_extended(self, db_session, rostered):
        member = rostered["colleague"]
        first = await _grant(db_session, rostered, _in(8), _in(12), reason="Knee")
        second = await _grant(
            db_session, rostered, _in(11), _in(21), leave_type="military"
        )

        assert second.id == first.id
        assert (first.extended_existing, second.extended_existing) == (False, True)
        assert (second.leave_type, second.reason) == ("leave_of_absence", "Knee")
        assert await _leaves(db_session, member) == [(_in(8), _in(21))]
        assert await _held(db_session, member) == [_in(30)]
        waivers = (
            await db_session.scalars(
                select(TrainingWaiver)
                .where(TrainingWaiver.user_id == member.id)
                .execution_options(populate_existing=True)
            )
        ).all()
        assert [w.end_date for w in waivers] == [_in(21)]

    async def test_a_double_click_records_one_leave_and_one_notice(
        self, db_session, rostered
    ):
        member = rostered["colleague"]
        await _grant(db_session, rostered, _in(8), _in(12))
        tasks = BackgroundTasks()
        again = await create_leave_of_absence(
            LeaveOfAbsenceCreate(
                user_id=member.id, start_date=_in(8), end_date=_in(12)
            ),
            tasks,
            db_session,
            rostered["officer"],
        )

        assert again.extended_existing is True
        assert tasks.tasks == []
        assert await _leaves(db_session, member) == [(_in(8), _in(12))]
        assert len(await _told(db_session, member)) == 1

    async def test_dates_touching_two_leaves_are_refused(self, db_session, rostered):
        await _grant(db_session, rostered, _in(1), _in(3))
        await _grant(db_session, rostered, _in(8), _in(12))
        with pytest.raises(HTTPException) as refused:
            await _grant(db_session, rostered, _in(2), _in(9))
        assert refused.value.status_code == 400
        assert "more than one" in refused.value.detail

    async def test_a_separate_leave_is_its_own(self, db_session, rostered):
        await _grant(db_session, rostered, _in(1), _in(3))
        later = await _grant(db_session, rostered, _in(8), _in(12))
        assert later.extended_existing is False
        assert len(await _leaves(db_session, rostered["colleague"])) == 2


@pytest.mark.integration
class TestTheHubTile:
    async def test_it_counts_leaves_covering_today(
        self, db_session, officers  # noqa: F811
    ):
        officer, member = officers["officer"], officers["colleague"]
        ctx = SimpleNamespace(
            db=db_session, organization_id=member.organization_id, today=TODAY
        )
        # The status alone is not a leave.
        officer.status = UserStatus.SUSPENDED
        await db_session.flush()
        assert (await _members_on_leave(ctx))[0] == "0"

        officer.status = UserStatus.ACTIVE
        await _grant(db_session, officers, _in(-3), _in(0))
        assert (await _members_on_leave(ctx))[0] == "1"

        ctx.today = _in(1)
        assert (await _members_on_leave(ctx))[0] == "0"


@pytest.mark.integration
class TestAShiftUnderWay:
    """Time off or a leave granted today keeps the roster of a shift that has
    already started, and frees the one still to come (SCH2-6)."""

    async def _two_today(self, db, member) -> None:
        now = datetime.now(timezone.utc)
        for start in (now - timedelta(minutes=1), now + timedelta(minutes=5)):
            shift = Shift(
                id=str(uuid.uuid4()),
                organization_id=member.organization_id,
                shift_date=TODAY,
                start_time=start,
                end_time=start + timedelta(hours=8),
            )
            db.add(shift)
            await db.flush()
            db.add(
                ShiftAssignment(
                    organization_id=member.organization_id,
                    shift_id=shift.id,
                    user_id=member.id,
                    position="firefighter",
                )
            )
        await db.flush()

    @pytest.fixture(autouse=True)
    def _today(self, monkeypatch):
        # Both shifts are dated the department's today at any hour of the run.
        monkeypatch.setattr(
            "app.services.scheduling_service.resolve_org_today",
            AsyncMock(return_value=TODAY),
        )

    async def test_time_off(self, db_session, officers):  # noqa: F811
        member = officers["colleague"]
        await self._two_today(db_session, member)
        service = SchedulingService(db_session)
        request, _ = await service.create_time_off(
            member.organization_id,
            member.id,
            {"start_date": TODAY, "end_date": TODAY},
        )
        _, error = await service.review_time_off(
            request.id,
            member.organization_id,
            officers["officer"].id,
            TimeOffStatus.APPROVED,
        )
        assert error is None
        assert await _held(db_session, member) == [TODAY]

    async def test_a_leave(self, db_session, officers):  # noqa: F811
        member = officers["colleague"]
        await self._two_today(db_session, member)
        await _grant(db_session, officers, TODAY, _in(5))
        assert await _held(db_session, member) == [TODAY]
