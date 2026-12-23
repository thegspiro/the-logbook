"""Scheduling rules found wrong in the full line-by-line review (2026-12-23)."""

import json
import uuid
from datetime import date, datetime, timedelta, timezone
from unittest.mock import AsyncMock, patch

import pytest
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.notification import NotificationLog
from app.models.training import (
    PatternType,
    Shift,
    ShiftAssignment,
    ShiftAttendance,
    ShiftPattern,
    ShiftTemplate,
)
from app.services.scheduling_service import SchedulingService

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]

SEATS = [
    {"position": "driver", "required": True},
    {"position": "firefighter", "required": True},
]


def _uid() -> str:
    return str(uuid.uuid4())


async def _member(db, org_id, first, status="active"):
    uid = _uid()
    await db.execute(
        text(
            "INSERT INTO users (id, organization_id, username, first_name, "
            "last_name, email, password_hash, status) VALUES "
            "(:id, :org, :un, :fn, 'User', :em, 'hashed', :status)"
        ),
        {
            "id": uid,
            "org": org_id,
            "un": f"{first}-{uid[:6]}",
            "fn": first,
            "em": f"{first}-{uid[:6]}@t.com",
            "status": status,
        },
    )
    return uid


@pytest.fixture
async def dept(db_session: AsyncSession):
    org_id = _uid()
    await db_session.execute(
        text(
            "INSERT INTO organizations "
            "(id, name, organization_type, slug, timezone, settings) "
            "VALUES (:id, 'Review FD', 'fire_department', :slug, 'UTC', :settings)"
        ),
        {
            "id": org_id,
            "slug": f"review-{org_id[:8]}",
            "settings": json.dumps(
                {"scheduling": {"open_positions": ["firefighter", "driver"]}}
            ),
        },
    )
    users = {
        name: await _member(db_session, org_id, name.title())
        for name in ("chief", "alice", "bob")
    }
    users["gone"] = await _member(db_session, org_id, "Gone", status="inactive")
    await db_session.commit()
    return org_id, users


async def _shift(db, org_id, *, start, hours=12, **fields) -> Shift:
    shift = Shift(
        id=_uid(),
        organization_id=org_id,
        shift_date=start.date(),
        start_time=start,
        end_time=start + timedelta(hours=hours),
        positions=SEATS,
        **fields,
    )
    db.add(shift)
    await db.commit()
    return shift


def _soon(days: int = 3) -> datetime:
    day = datetime.now(timezone.utc) + timedelta(days=days)
    return day.replace(hour=7, minute=0, second=0, microsecond=0)


async def _seat(db, org_id, shift_id, user_id, position="firefighter"):
    seat = ShiftAssignment(
        id=_uid(),
        organization_id=org_id,
        shift_id=shift_id,
        user_id=user_id,
        position=position,
        assignment_status="assigned",
    )
    db.add(seat)
    await db.commit()
    return seat


async def _bells(db, user_id):
    rows = await db.execute(
        select(NotificationLog).where(NotificationLog.recipient_id == user_id)
    )
    return list(rows.scalars().all())


class TestShiftOfficer:
    async def test_a_departed_member_cannot_be_the_officer_of_a_new_shift(
        self, db_session, dept
    ):
        """The edit form refuses them; creating a shift seated them."""
        org_id, users = dept
        start = _soon()
        shift, error = await SchedulingService(db_session).create_shift(
            org_id,
            {
                "shift_date": start.date(),
                "start_time": start,
                "end_time": start + timedelta(hours=12),
                "shift_officer_id": users["gone"],
            },
            users["chief"],
        )
        assert shift is None
        assert error == "Shift officer is not an active member"


class TestAutomaticGeneration:
    async def test_one_failed_pattern_does_not_stop_the_rest(self, db_session, dept):
        """A rollback in one pattern expired the others already loaded, and
        reading the next one's id raised outside the per-pattern guard."""
        org_id, _ = dept
        template = ShiftTemplate(
            id=_uid(),
            organization_id=org_id,
            name="Day",
            start_time_of_day="07:00",
            end_time_of_day="19:00",
            duration_hours=12,
            positions=SEATS,
        )
        db_session.add(template)
        await db_session.flush()
        for name in ("One", "Two"):
            db_session.add(
                ShiftPattern(
                    id=_uid(),
                    organization_id=org_id,
                    name=name,
                    pattern_type=PatternType.DAILY,
                    template_id=template.id,
                    start_date=date(2026, 1, 1),
                    is_active=True,
                )
            )
        await db_session.commit()

        svc = SchedulingService(db_session)
        seen = []

        async def generate(pattern_id, *_args):
            seen.append(pattern_id)
            await db_session.rollback()
            return [], "refused"

        with patch.object(svc, "generate_shifts_from_pattern", generate):
            assert await svc.auto_generate_shifts_for_org(org_id) == 0
        assert len(set(seen)) == 2

    @pytest.mark.parametrize(
        ("ends", "duration", "expected_hours"),
        [("07:00", 48, 48), ("07:00", 24, 24), ("19:00", 12, 12), ("19:00", 36, 36)],
    )
    async def test_a_tour_longer_than_a_day_keeps_its_stated_length(
        self, db_session, dept, ends, duration, expected_hours
    ):
        """The template form offers "a 48-hour tour"; every shift generated
        from one ended within a day."""
        org_id, users = dept
        template = ShiftTemplate(
            id=_uid(),
            organization_id=org_id,
            name="Tour",
            start_time_of_day="07:00",
            end_time_of_day=ends,
            duration_hours=duration,
            positions=SEATS,
        )
        pattern = ShiftPattern(
            id=_uid(),
            organization_id=org_id,
            name="Tours",
            pattern_type=PatternType.DAILY,
            template_id=template.id,
            start_date=date(2026, 1, 1),
            is_active=True,
        )
        db_session.add(template)
        await db_session.flush()
        db_session.add(pattern)
        await db_session.commit()
        day = _soon().date()
        shifts, error = await SchedulingService(
            db_session
        ).generate_shifts_from_pattern(pattern.id, org_id, day, day, users["chief"])
        assert error is None
        assert [(s.end_time - s.start_time).total_seconds() / 3600 for s in shifts] == [
            expected_hours
        ]


class TestAttendance:
    async def test_removing_attendance_takes_back_the_outreach_credit(
        self, db_session, dept
    ):
        org_id, users = dept
        shift = await _shift(db_session, org_id, start=_soon(-1))
        row = ShiftAttendance(id=_uid(), shift_id=shift.id, user_id=users["alice"])
        db_session.add(row)
        await db_session.commit()
        svc = SchedulingService(db_session)
        with patch.object(svc, "_sync_outreach_credit", AsyncMock()) as sync:
            assert await svc.remove_attendance(row.id, org_id) == (True, None)
        sync.assert_awaited_once_with(shift.id, org_id)

    async def test_closing_out_does_not_credit_a_member_who_never_came(
        self, db_session, dept
    ):
        """The wizard sends every assigned member; one left blank got an
        attendance row, and with it a worked shift and every call."""
        org_id, users = dept
        start = _soon(-2)
        shift = await _shift(db_session, org_id, start=start)
        shift_id = shift.id
        for name in ("alice", "bob"):
            await _seat(db_session, org_id, shift_id, users[name])
        svc = SchedulingService(db_session)
        state, error = await svc.save_closeout_attendance(
            shift_id,
            org_id,
            [
                {
                    "user_id": users["alice"],
                    "checked_in_at": start,
                    "checked_out_at": start + timedelta(hours=12),
                },
                {
                    "user_id": users["bob"],
                    "checked_in_at": None,
                    "checked_out_at": None,
                },
            ],
        )
        assert error is None
        # Still offered to the officer to fill in.
        assert {m["user_id"] for m in state["members"]} == {
            users["alice"],
            users["bob"],
        }
        closed, error = await svc.finalize_shift(shift_id, org_id, users["chief"])
        assert error is None
        credited = (
            (
                await db_session.execute(
                    select(ShiftAttendance.user_id).where(
                        ShiftAttendance.shift_id == shift_id
                    )
                )
            )
            .scalars()
            .all()
        )
        assert credited == [users["alice"]]

    async def test_a_row_whose_times_were_cleared_is_not_credited_either(
        self, db_session, dept
    ):
        org_id, users = dept
        start = _soon(-2)
        shift = await _shift(db_session, org_id, start=start)
        shift_id = shift.id
        db_session.add(
            ShiftAttendance(
                id=_uid(),
                shift_id=shift_id,
                user_id=users["alice"],
                checked_in_at=start,
                checked_out_at=start + timedelta(hours=2),
                duration_minutes=120,
            )
        )
        await db_session.commit()
        svc = SchedulingService(db_session)
        await svc.save_closeout_attendance(
            shift_id,
            org_id,
            [
                {
                    "user_id": users["alice"],
                    "checked_in_at": None,
                    "checked_out_at": None,
                }
            ],
        )
        _, error = await svc.finalize_shift(shift_id, org_id, users["chief"])
        assert error is None
        rows = await db_session.execute(
            select(ShiftAttendance).where(ShiftAttendance.shift_id == shift_id)
        )
        assert rows.scalars().all() == []


class TestSeatNotices:
    async def _remove(self, db_session, dept, by):
        org_id, users = dept
        shift = await _shift(
            db_session, org_id, start=_soon(), shift_officer_id=users["chief"]
        )
        seat = await _seat(db_session, org_id, shift.id, users["alice"], "driver")
        svc = SchedulingService(db_session)
        assert await svc.delete_assignment(seat.id, org_id, removed_by=users[by]) == (
            True,
            None,
        )
        return users

    async def test_an_officers_removal_is_not_told_as_the_members_doing(
        self, db_session, dept
    ):
        users = await self._remove(db_session, dept, "chief")
        [bell] = await _bells(db_session, users["chief"])
        assert "Alice User was removed from the Driver" in bell.message

    async def test_a_members_own_withdrawal_says_they_gave_it_up(
        self, db_session, dept
    ):
        users = await self._remove(db_session, dept, "alice")
        [bell] = await _bells(db_session, users["chief"])
        assert "Alice User gave up the Driver" in bell.message

    async def test_the_email_names_the_seat_as_the_bell_does(self, db_session, dept):
        org_id, users = dept
        shift = await _shift(
            db_session, org_id, start=_soon(), shift_officer_id=users["chief"]
        )
        svc = SchedulingService(db_session)
        with patch.object(svc, "_send_notification", AsyncMock()) as send:
            await svc._notify_shift_decline(shift.id, users["alice"], "ems", org_id)
        assert send.await_args.kwargs["email_context"]["position"] == "EMT"

    async def test_the_member_an_officer_removes_is_told(self, db_session, dept):
        """They were told of the assignment, so silence leaves them turning
        up for a seat they no longer hold."""
        users = await self._remove(db_session, dept, "chief")
        [bell] = await _bells(db_session, users["alice"])
        assert "taken off" in bell.message

    async def test_a_member_who_withdrew_is_not_told_what_they_did(
        self, db_session, dept
    ):
        users = await self._remove(db_session, dept, "alice")
        assert await _bells(db_session, users["alice"]) == []

    async def test_deleting_a_shift_tells_its_crew(self, db_session, dept):
        org_id, users = dept
        shift = await _shift(db_session, org_id, start=_soon())
        await _seat(db_session, org_id, shift.id, users["alice"])
        assert await SchedulingService(db_session).delete_shift(shift.id, org_id) == (
            True,
            None,
        )
        [bell] = await _bells(db_session, users["alice"])
        assert bell.category == "shift_cancelled"
        assert await _bells(db_session, users["bob"]) == []


class TestSwapRequests:
    async def test_a_seat_on_a_shift_already_worked_cannot_be_offered(
        self, db_session, dept
    ):
        org_id, users = dept
        shift = await _shift(db_session, org_id, start=_soon(-2))
        await _seat(db_session, org_id, shift.id, users["alice"])
        request, error = await SchedulingService(db_session).create_swap_request(
            org_id, users["alice"], {"offering_shift_id": shift.id}
        )
        assert request is None
        assert "ended" in error


class TestDashboardTiles:
    async def _summary(self, db, org_id):
        from app.services.scheduling_widget_service import SchedulingWidgetService

        today = datetime.now(timezone.utc).date()
        return await SchedulingWidgetService(db).summarize(
            org_id, today, today + timedelta(days=13)
        )

    async def test_incomplete_closeouts_counts_the_whole_backlog(
        self, db_session, dept
    ):
        """It counted only shifts that ended today, so the older the backlog
        the smaller the number."""
        org_id, _ = dept
        await _shift(db_session, org_id, start=_soon(-20))
        await _shift(db_session, org_id, start=_soon(-3))
        await _shift(db_session, org_id, start=_soon(-4), is_finalized=True)
        summary = await self._summary(db_session, org_id)
        assert summary["incomplete_closeouts"] == 2

    async def test_pending_changes_counts_requests_waiting_for_an_officer(
        self, db_session, dept
    ):
        """It counted assignments in a status nothing sets."""
        org_id, users = dept
        shift = await _shift(db_session, org_id, start=_soon(5))
        await _seat(db_session, org_id, shift.id, users["alice"])
        svc = SchedulingService(db_session)
        _, error = await svc.create_swap_request(
            org_id, users["alice"], {"offering_shift_id": shift.id}
        )
        assert error is None
        day = _soon(8).date()
        _, error = await svc.create_time_off(
            org_id, users["bob"], {"start_date": day, "end_date": day}
        )
        assert error is None
        summary = await self._summary(db_session, org_id)
        assert summary["pending_staffing_changes"] == 2


class TestPatternDaysOff:
    async def test_no_days_off_is_kept(self, db_session, dept):
        """Zero days off was read as one, so every other day was left out."""
        org_id, users = dept
        template = ShiftTemplate(
            id=_uid(),
            organization_id=org_id,
            name="Day",
            start_time_of_day="07:00",
            end_time_of_day="19:00",
            duration_hours=12,
            positions=SEATS,
        )
        start = _soon().date()
        pattern = ShiftPattern(
            id=_uid(),
            organization_id=org_id,
            name="Every day",
            pattern_type=PatternType.PLATOON,
            template_id=template.id,
            days_on=1,
            days_off=0,
            start_date=start,
        )
        db_session.add(template)
        await db_session.flush()
        db_session.add(pattern)
        await db_session.commit()
        await SchedulingService(db_session).generate_shifts_from_pattern(
            pattern.id, org_id, start, start + timedelta(days=3), users["chief"]
        )
        dates = (
            await db_session.execute(
                select(Shift.shift_date).where(Shift.organization_id == org_id)
            )
        ).scalars()
        assert sorted(dates) == [start + timedelta(days=i) for i in range(4)]


class TestOpenSwapList:
    async def test_offers_the_member_cannot_take_do_not_hide_later_ones(
        self, db_session, dept
    ):
        org_id, users = dept
        svc = SchedulingService(db_session)
        for days, seat in ((3, "officer"), (4, "firefighter")):
            shift = await _shift(db_session, org_id, start=_soon(days))
            shift.positions = [{"position": seat, "required": True}]
            await _seat(db_session, org_id, shift.id, users["alice"], seat)
            _, error = await svc.create_swap_request(
                org_id, users["alice"], {"offering_shift_id": shift.id}
            )
            assert error is None
        with patch.object(SchedulingService, "OPEN_SWAP_LIMIT", 1):
            offers = await svc.get_open_swaps_for_member(org_id, users["bob"])
        assert [offer["position"] for offer in offers] == ["firefighter"]


class TestDraftReportNotices:
    async def test_the_evaluator_is_told_of_the_draft_they_must_complete(
        self, db_session, dept
    ):
        """The finalizer was told to complete drafts filed under the training
        seat's evaluator, who heard nothing."""
        org_id, users = dept
        shift = await _shift(db_session, org_id, start=_soon(-2))
        seat = await _seat(db_session, org_id, shift.id, users["alice"])
        seat.is_training = True
        seat.training_evaluator_id = users["bob"]
        db_session.add(
            ShiftAttendance(
                id=_uid(),
                shift_id=shift.id,
                user_id=users["alice"],
                checked_in_at=shift.start_time,
                checked_out_at=shift.end_time,
                duration_minutes=720,
            )
        )
        await db_session.commit()
        _, error = await SchedulingService(db_session).finalize_shift(
            shift.id, org_id, users["chief"]
        )
        assert error is None
        told = {
            name: [
                b
                for b in await _bells(db_session, users[name])
                if b.category == "shift_finalized"
            ]
            for name in ("bob", "chief")
        }
        assert len(told["bob"]) == 1
        assert told["chief"] == []


class TestCloseoutPayload:
    def test_a_member_listed_twice_is_refused(self):
        """Both rows were inserted and the whole close-out failed with a
        database error."""
        from app.schemas.scheduling import ShiftFinalizeRequest

        user_id = _uid()
        with pytest.raises(ValueError, match="only once"):
            ShiftFinalizeRequest(
                manual_hours=[
                    {"user_id": user_id, "hours": 4},
                    {"user_id": user_id, "hours": 8},
                ]
            )


class TestStandingShiftPreview:
    async def _preview(self, db, org_id, user_id, shift):
        from app.models.training import StandingShiftPattern, StandingShiftPeriod
        from app.services.standing_shift_service import StandingShiftService

        return await StandingShiftService(db).preview(
            org_id,
            user_id,
            StandingShiftPattern.WEEKLY,
            (shift.shift_date.weekday() + 1) % 7,
            StandingShiftPeriod.DAY,
            shift.shift_date,
            shift.shift_date,
        )

    async def test_a_full_shift_is_not_promised(self, db_session, dept):
        org_id, users = dept
        shift = await _shift(db_session, org_id, start=_soon())
        await _seat(db_session, org_id, shift.id, users["alice"], "driver")
        await _seat(db_session, org_id, shift.id, users["chief"])
        result = await self._preview(db_session, org_id, users["bob"], shift)
        assert result["claimable_count"] == 0
        assert [d["status"] for d in result["dates"]] == ["full"]

    async def test_a_second_unit_with_a_seat_left_is_used(self, db_session, dept):
        org_id, users = dept
        shift = await _shift(db_session, org_id, start=_soon())
        await _seat(db_session, org_id, shift.id, users["alice"], "driver")
        await _seat(db_session, org_id, shift.id, users["chief"])
        second = await _shift(db_session, org_id, start=_soon() + timedelta(minutes=30))
        result = await self._preview(db_session, org_id, users["bob"], shift)
        assert result["dates"][0]["shift_id"] == second.id
        assert result["claimable_count"] == 1


class TestClaudeShiftList:
    async def test_a_unit_on_the_simple_apparatus_list_is_named(self, db_session, dept):
        from app.mcp.tools.scheduling import _reference_names
        from app.models.training import BasicApparatus

        org_id, _ = dept
        unit = BasicApparatus(
            id=_uid(),
            organization_id=org_id,
            unit_number="E7",
            name="Engine 7",
            apparatus_type="engine",
        )
        db_session.add(unit)
        shift = await _shift(db_session, org_id, start=_soon(), apparatus_id=unit.id)
        apparatus, _ = await _reference_names(db_session, org_id, [shift])
        assert apparatus == {unit.id: "E7"}


class TestCallDetail:
    def test_a_member_who_may_view_shifts_may_open_one_of_their_calls(self):
        """The call list took either permission and one call took only manage."""
        import inspect

        from app.api.v1.endpoints.scheduling import get_call, list_shift_calls

        def needed(endpoint):
            gate = inspect.signature(endpoint).parameters["current_user"].default
            return set(gate.dependency.required_permissions)

        assert needed(get_call) == needed(list_shift_calls)


class TestReopen:
    async def test_reopening_reads_the_shift_under_a_lock(self, db_session, dept):
        """A close-out committing at the same moment must be seen, not undone."""
        service = SchedulingService(db_session)
        with patch.object(
            service, "get_shift_by_id", AsyncMock(return_value=None)
        ) as read:
            await service.reopen_shift(uuid.uuid4(), uuid.UUID(dept[0]))
        assert read.await_args.kwargs.get("for_update") is True
