"""Marking a member not cleared to staff, and clearing them again, over HTTP.

What must hold, by owner decision of 2026-12-27: only a holder of
``members.confirm_clearance`` changes it, and never their own; the member is
always emailed the reason, whatever they switched off; the note reaches nobody
but the member, confirmers and members-managers, and never the audit log; and
their shifts are given back, but not the community outreach seats, which are
events.
"""

import json
import uuid
from datetime import date, datetime, timedelta, timezone

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select, text, update

from app.api.dependencies import get_current_user
from app.api.v1.endpoints import staffing_clearance as endpoints
from app.core.database import get_db
from app.models.audit import AuditLog
from app.models.notification import NotificationLog
from app.models.staffing_hold import HoldReason, HoldState, StaffingHold
from app.models.training import AssignmentStatus, Shift, ShiftAssignment, ShiftStatus
from app.models.user import MemberLeaveOfAbsence, Position, User, UserStatus
from app.services.email_policy import EMAIL_POLICIES, EmailKind
from app.services.email_service import EmailService
from app.services.scheduling_service import SchedulingService
from app.services.staffing_clearance_service import StaffingClearanceService

pytestmark = pytest.mark.integration

NOTE = "CPR card lapsed after her <surgery>"


class _Bench:
    def __init__(self, db, org_id, client, users, sent):
        self.db = db
        self.org_id = org_id
        self.client = client
        self.users = users
        self.sent = sent
        self.caller = users["chief"]
        # Read once: a refused request rolls back, which expires the rows.
        self.ids = {name: str(user.id) for name, user in users.items()}
        self.names = {name: user.display_name for name, user in users.items()}
        self.emails = {name: user.email for name, user in users.items()}

    def as_(self, name: str) -> "_Bench":
        self.caller = self.users[name]
        return self

    def url(self, name: str = "alice") -> str:
        return f"/users/{self.ids[name]}/clearance"

    async def place(self, name="alice", reason="out_of_compliance", note=NOTE):
        return await self.client.post(
            f"{self.url(name)}/holds", json={"reason": reason, "note": note}
        )

    async def shift(
        self, *, hours=72, outreach=False, training=False, flagged=False, member="alice"
    ):
        start = datetime.now(timezone.utc).replace(microsecond=0) + timedelta(
            hours=hours
        )
        shift = Shift(
            organization_id=self.org_id,
            shift_date=start.date(),
            start_time=start,
            end_time=start + timedelta(hours=8),
            positions=[{"position": "firefighter", "required": True}],
            training_positions=[{"position": "firefighter"}] if training else None,
            is_outreach=outreach,
        )
        self.db.add(shift)
        await self.db.flush()
        seat = ShiftAssignment(
            organization_id=self.org_id,
            shift_id=shift.id,
            user_id=self.ids[member],
            position="training:firefighter" if training else "firefighter",
            is_training=flagged,
            assignment_status=AssignmentStatus.ASSIGNED,
        )
        self.db.add(seat)
        await self.db.flush()
        return shift, str(seat.id)

    async def seats(self) -> set[str]:
        return {
            str(i)
            for i in await self.db.scalars(
                select(ShiftAssignment.id).where(
                    ShiftAssignment.organization_id == self.org_id
                )
            )
        }


@pytest.fixture
async def bench(db_session, monkeypatch):
    org_id = str(uuid.uuid4())
    await db_session.execute(
        text(
            "INSERT INTO organizations "
            "(id, name, organization_type, slug, timezone, settings) VALUES "
            "(:id, 'Clear FD', 'fire_department', :slug, 'UTC', :settings)"
        ),
        {"id": org_id, "slug": f"clear-{org_id[:8]}", "settings": json.dumps({})},
    )
    grants = {
        "chief": ["members.confirm_clearance"],
        "deputy": ["members.confirm_clearance"],
        "secretary": ["members.manage"],
        "bob": ["members.view"],
        "alice": ["members.view"],
        "stranger": [],
    }
    users = {}
    for name, permissions in grants.items():
        user = User(
            organization_id=org_id,
            username=f"{name}-{uuid.uuid4().hex[:6]}",
            first_name=name.title(),
            last_name="Member",
            email=f"{name}-{uuid.uuid4().hex[:6]}@example.org",
            password_hash="x",
        )
        user.positions = [
            Position(
                organization_id=org_id,
                name=f"{name} position",
                slug=f"{name}-position",
                permissions=permissions,
            )
        ]
        db_session.add(user)
        users[name] = user
    await db_session.flush()
    for user in users.values():
        await db_session.refresh(user, ["positions"])

    sent = []

    async def send_email(self, to_emails, subject, html_body, **kwargs):
        sent.append({"to": to_emails, "subject": subject, "html": html_body})
        return len(to_emails), 0

    monkeypatch.setattr(EmailService, "send_email", send_email)

    app = FastAPI()
    app.include_router(endpoints.router, prefix="/users")

    async def session():
        yield db_session

    app.dependency_overrides[get_db] = session
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://test"
    ) as client:
        result = _Bench(db_session, org_id, client, users, sent)

        async def signed_in():
            # A real request loads its own caller; here every request shares
            # one session, so load them as that would. The commit keeps
            # what the test set up out of a refused request's rollback.
            await db_session.commit()
            await db_session.refresh(result.caller)
            await db_session.refresh(result.caller, ["positions"])
            return result.caller

        app.dependency_overrides[get_current_user] = signed_in
        yield result


def _to_member(bench) -> list[dict]:
    address = bench.emails["alice"]
    return [mail for mail in bench.sent if mail["to"] == [address]]


class TestWhoMayChangeIt:
    @pytest.mark.parametrize("caller", ["secretary", "bob", "stranger"])
    async def test_it_needs_the_permission(self, bench, caller):
        assert (await bench.as_(caller).place()).status_code == 403
        assert bench.sent == []

    async def test_nobody_changes_their_own(self, bench):
        answer = await bench.place("chief")
        assert answer.status_code == 400
        assert "your own clearance" in answer.json()["detail"]

        placed = await bench.as_("deputy").place("chief")
        hold = placed.json()["clearance"]["holds"][0]["id"]
        answer = await bench.as_("chief").client.post(
            f"{bench.url('chief')}/holds/{hold}/end", json={}
        )
        assert answer.status_code == 400

    async def test_a_note_is_required(self, bench):
        assert (await bench.place(note="   ")).status_code == 422
        assert bench.sent == []

    async def test_a_member_of_another_department_is_not_found(self, bench):
        other = str(uuid.uuid4())
        await bench.db.execute(
            text(
                "INSERT INTO organizations (id, name, organization_type, slug, "
                "timezone) VALUES (:id, 'Other', 'fire_department', :slug, 'UTC')"
            ),
            {"id": other, "slug": f"other-{other[:8]}"},
        )
        outsider = User(
            organization_id=other,
            username=f"out-{other[:6]}",
            first_name="Out",
            last_name="Sider",
            email=f"{other[:6]}@example.org",
            password_hash="x",
        )
        bench.db.add(outsider)
        await bench.db.flush()
        bench.ids["outsider"] = str(outsider.id)
        assert (await bench.place("outsider")).status_code == 404
        assert (await bench.client.get(bench.url("outsider"))).status_code == 404


class TestWhoMayReadIt:
    async def test_other_members_learn_only_that_they_are_not_cleared(self, bench):
        await bench.place()
        answer = await bench.as_("bob").client.get(bench.url())
        assert answer.status_code == 200
        body = answer.json()
        assert body["cleared"] is False
        assert body["can_see_reason"] is False
        assert body["reasons"] == []
        assert body["holds"] == []
        assert "surgery" not in answer.text
        assert "compliance" not in answer.text

    @pytest.mark.parametrize("caller", ["alice", "deputy", "secretary"])
    async def test_the_member_confirmers_and_managers_read_the_reason(
        self, bench, caller
    ):
        await bench.place()
        body = (await bench.as_(caller).client.get(bench.url())).json()
        assert body["reasons"] == ["out_of_compliance"]
        assert body["holds"][0]["note"] == NOTE
        assert body["holds"][0]["placed_by_name"] == bench.names["chief"]
        assert body["can_change"] is (caller == "deputy")

    async def test_without_a_directory_permission_only_their_own(self, bench):
        bench.as_("stranger")
        assert (await bench.client.get(bench.url())).status_code == 403
        assert (await bench.client.get(bench.url("stranger"))).status_code == 200

    async def test_leave_dates_are_kept_to_the_same_people(self, bench):
        today = datetime.now(timezone.utc).date()
        bench.db.add(
            MemberLeaveOfAbsence(
                organization_id=bench.org_id,
                user_id=bench.ids["alice"],
                start_date=today,
                end_date=today + timedelta(days=9),
            )
        )
        await bench.db.flush()
        seen = (await bench.client.get(bench.url())).json()
        assert seen["reasons"] == ["on_leave"]
        assert seen["leave_end"] == (today + timedelta(days=9)).isoformat()
        hidden = (await bench.as_("bob").client.get(bench.url())).json()
        assert (hidden["cleared"], hidden["leave_start"], hidden["leave_end"]) == (
            False,
            None,
            None,
        )

    async def test_reading_only_a_leave_is_audited_too(self, bench):
        today = datetime.now(timezone.utc).date()
        bench.db.add(
            MemberLeaveOfAbsence(
                organization_id=bench.org_id,
                user_id=bench.ids["alice"],
                leave_type="leave_of_absence",
                start_date=today,
                end_date=today + timedelta(days=3),
                active=True,
            )
        )

        async def reads() -> list[dict]:
            rows = await bench.db.scalars(
                select(AuditLog).where(AuditLog.event_type == "member_clearance_viewed")
            )
            return [
                row.event_data
                for row in rows
                if row.event_data["target_user_id"] == bench.ids["alice"]
            ]

        await bench.as_("bob").client.get(bench.url())
        await bench.as_("alice").client.get(bench.url())
        assert await reads() == []
        await bench.as_("secretary").client.get(bench.url())
        assert await reads() == [
            {"target_user_id": bench.ids["alice"], "record_count": 1}
        ]

    @pytest.mark.parametrize("status", [UserStatus.DECEASED, UserStatus.ARCHIVED])
    async def test_a_former_members_is_for_those_who_manage_the_membership(
        self, bench, status
    ):
        """As their profile is: anyone else gets the answer for no such
        member, which does not confirm they were ever here."""
        bench.users["alice"].status = status
        await bench.db.flush()
        nobody = await bench.as_("bob").client.get(f"/users/{uuid.uuid4()}/clearance")
        for name in ("bob", "chief"):
            answer = await bench.as_(name).client.get(bench.url())
            assert (answer.status_code, answer.json()) == (404, nobody.json())
        for name in ("secretary", "alice"):
            answer = await bench.as_(name).client.get(bench.url())
            assert answer.status_code == 200

    async def test_a_former_members_cannot_be_changed_by_a_confirming_officer(
        self, bench
    ):
        """The answer to a change carries the history, so it follows the same
        rule as reading it."""
        held = (await bench.place()).json()["clearance"]["holds"][0]["id"]
        bench.users["alice"].status = UserStatus.DECEASED
        await bench.db.flush()
        bench.sent.clear()
        nobody = {"detail": "Member not found"}
        placed = await bench.place(reason="officer_decision")
        ended = await bench.client.post(
            f"{bench.url()}/holds/{held}/end", json={"note": None}
        )
        for answer in (placed, ended):
            assert (answer.status_code, answer.json()) == (404, nobody)
        assert bench.sent == []
        states = await bench.db.scalars(
            select(StaffingHold.state).where(StaffingHold.user_id == bench.ids["alice"])
        )
        assert list(states) == [HoldState.IN_EFFECT]

        # The refusals rolled back, which expired the rows.
        chief = bench.users["chief"]
        await bench.db.refresh(chief)
        await bench.db.refresh(chief, ["positions"])
        chief.positions[0].permissions = [
            "members.confirm_clearance",
            "members.manage",
        ]
        await bench.db.flush()
        ended = await bench.client.post(
            f"{bench.url()}/holds/{held}/end", json={"note": None}
        )
        assert ended.status_code == 200

    @pytest.mark.parametrize("change", ["place", "end"])
    async def test_a_member_who_leaves_while_the_change_waits_is_refused_too(
        self, bench, monkeypatch, change
    ):
        """The change waits for the member's row, so who they are is asked
        again once it is held: the retirement may be what it waited for."""
        held = (await bench.place()).json()["clearance"]["holds"][0]["id"]
        lock = StaffingClearanceService._locked_member

        async def retired_meanwhile(service, organization_id, user_id):
            await service.db.execute(
                update(User)
                .where(User.id == user_id)
                .values(status=UserStatus.DECEASED)
                .execution_options(synchronize_session=False)
            )
            return await lock(service, organization_id, user_id)

        monkeypatch.setattr(
            StaffingClearanceService, "_locked_member", retired_meanwhile
        )
        bench.sent.clear()
        if change == "place":
            answer = await bench.place(reason="officer_decision")
        else:
            answer = await bench.client.post(
                f"{bench.url()}/holds/{held}/end", json={"note": None}
            )
        assert (answer.status_code, answer.json()) == (
            404,
            {"detail": "Member not found"},
        )
        assert bench.sent == []


class TestTheMemberIsTold:
    async def test_the_email_says_who_why_and_which_shifts(self, bench):
        shift, _ = await bench.shift()
        answer = await bench.place()
        assert answer.status_code == 201
        assert answer.json()["email_sent"] is True
        (mail,) = _to_member(bench)
        assert mail["subject"] == "You are not cleared to staff"
        assert "Out of compliance" in mail["html"]
        assert "CPR card lapsed after her &lt;surgery&gt;" in mail["html"]
        assert bench.names["chief"] in mail["html"]
        assert shift.shift_date.strftime("%B %d, %Y") in mail["html"]

    async def test_training_seats_are_promised_only_when_nothing_else_stops_them(
        self, bench
    ):
        await bench.place(reason="in_training", note="Recruit school")
        assert "ride in a training seat" in _to_member(bench)[-1]["html"]
        placed = await bench.place(name="bob", reason="officer_decision")
        assert placed.status_code == 201
        await bench.place(name="bob", reason="in_training", note="Recruit school")
        (last,) = [m for m in bench.sent if m["to"] == [bench.emails["bob"]]][-1:]
        assert "training seat" not in last["html"]

    async def test_a_leave_does_not_hide_the_training_seats_after_it(self, bench):
        today = datetime.now(timezone.utc).date()
        bench.db.add(
            MemberLeaveOfAbsence(
                organization_id=bench.org_id,
                user_id=bench.ids["alice"],
                leave_type="leave_of_absence",
                start_date=today - timedelta(days=1),
                end_date=today + timedelta(days=3),
                active=True,
            )
        )
        await bench.place(reason="in_training", note="Recruit school")
        assert "ride in a training seat" in _to_member(bench)[-1]["html"]

    async def test_it_cannot_be_switched_off(self, bench):
        assert EMAIL_POLICIES[EmailKind.STAFFING_CLEARANCE].required is True
        alice = bench.users["alice"]
        alice.notification_preferences = {
            "email_notifications": False,
            "email_kinds": {"staffing_clearance": False},
        }
        await bench.db.flush()
        assert (await bench.place()).json()["email_sent"] is True

    async def test_the_officer_learns_when_no_email_could_go(self, bench, monkeypatch):
        async def refused(self, to_emails, *args, **kwargs):
            return 0, len(to_emails)

        monkeypatch.setattr(EmailService, "send_email", refused)
        answer = await bench.place()
        assert answer.status_code == 201
        assert answer.json()["email_sent"] is False
        assert answer.json()["clearance"]["cleared"] is False

    async def test_neither_note_nor_reason_reaches_a_bell_or_the_audit_log(self, bench):
        await bench.shift()
        placed = await bench.place()
        hold = placed.json()["clearance"]["holds"][0]["id"]
        await bench.client.post(
            f"{bench.url()}/holds/{hold}/end", json={"note": "Recovered from surgery"}
        )
        bells = (
            await bench.db.scalars(
                select(NotificationLog).where(
                    NotificationLog.recipient_id == bench.ids["alice"]
                )
            )
        ).all()
        assert len(bells) == 2
        audits = (
            await bench.db.scalars(
                select(AuditLog).where(
                    AuditLog.event_type.in_(
                        [
                            "member_not_cleared",
                            "member_clearance_confirmed",
                            "member_future_shifts_released",
                        ]
                    )
                )
            )
        ).all()
        mine = [a for a in audits if bench.ids["alice"] in str(a.event_data)]
        assert {a.event_type for a in mine} == {
            "member_not_cleared",
            "member_clearance_confirmed",
            "member_future_shifts_released",
        }
        for text_ in [f"{b.subject} {b.message}" for b in bells] + [
            str(a.event_data) for a in mine
        ]:
            assert "surgery" not in text_
            assert "compliance" not in text_


class TestTheirShifts:
    async def test_future_crew_seats_go_and_the_rest_stay(self, bench):
        _, future = await bench.shift()
        _, under_way = await bench.shift(hours=-1)
        _, outreach = await bench.shift(outreach=True)
        _, someone_elses = await bench.shift(member="bob")
        answer = await bench.place()
        assert answer.json()["shifts_released"] == 1
        left = await bench.seats()
        assert future not in left
        assert {under_way, outreach, someone_elses} <= left

    async def _officer_with_no_seat(self, bench, **kw):
        # A crew list with no officer seat names its officer without one.
        shift, _ = await bench.shift(member="bob", **kw)
        shift.shift_officer_id = bench.ids["alice"]
        await bench.db.flush()
        return shift

    async def test_they_stop_being_officer_of_shifts_that_never_seated_them(
        self, bench
    ):
        future = await self._officer_with_no_seat(bench)
        under_way = await self._officer_with_no_seat(bench, hours=-1)
        outreach = await self._officer_with_no_seat(bench, outreach=True)
        day = future.shift_date
        answer = await bench.place()
        assert answer.json()["shifts_released"] == 1
        for shift in (future, under_way, outreach):
            await bench.db.refresh(shift)
        assert future.shift_officer_id is None
        assert under_way.shift_officer_id == bench.ids["alice"]
        assert outreach.shift_officer_id == bench.ids["alice"]
        [mail] = _to_member(bench)
        assert day.strftime("%B %d, %Y") in mail["html"]

    async def test_a_recruit_keeps_the_training_seat_but_not_the_command(self, bench):
        shift, training = await bench.shift(training=True)
        shift.shift_officer_id = bench.ids["alice"]
        await bench.db.flush()
        answer = await bench.place(reason="in_training")
        await bench.db.refresh(shift)
        assert shift.shift_officer_id is None
        assert training in await bench.seats()
        assert answer.json()["shifts_released"] == 0

    async def test_they_stay_officer_once_another_officer_has_cleared_them(
        self, bench, monkeypatch
    ):
        shift = await self._officer_with_no_seat(bench)
        read_shift = SchedulingService.get_shift_by_id

        async def cleared_meanwhile(self, *args, **kwargs):
            await bench.db.execute(
                update(StaffingHold)
                .where(StaffingHold.user_id == bench.ids["alice"])
                .values(state=HoldState.ENDED, open_key=None)
            )
            return await read_shift(self, *args, **kwargs)

        monkeypatch.setattr(SchedulingService, "get_shift_by_id", cleared_meanwhile)
        answer = await bench.place()
        assert answer.json()["shifts_released"] == 0
        await bench.db.refresh(shift)
        assert shift.shift_officer_id == bench.ids["alice"]

    @pytest.mark.parametrize("meanwhile", ["cancelled", "moved", "started"])
    async def test_a_shift_changed_before_it_was_locked_is_judged_as_it_is_now(
        self, bench, monkeypatch, meanwhile
    ):
        shift = await self._officer_with_no_seat(bench)
        later = shift.shift_date + timedelta(days=2)
        change = {
            "cancelled": {"status": ShiftStatus.CANCELLED},
            "moved": {"shift_date": later},
            "started": {"start_time": shift.start_time - timedelta(hours=73)},
        }[meanwhile]
        read_shift = SchedulingService.get_shift_by_id

        async def changed_meanwhile(self, *args, **kwargs):
            await bench.db.execute(
                update(Shift).where(Shift.id == shift.id).values(**change)
            )
            return await read_shift(self, *args, **kwargs)

        monkeypatch.setattr(SchedulingService, "get_shift_by_id", changed_meanwhile)
        answer = await bench.place()
        await bench.db.refresh(shift)
        if meanwhile == "moved":
            assert shift.shift_officer_id is None
            [mail] = _to_member(bench)
            assert later.strftime("%B %d, %Y") in mail["html"]
        else:
            assert shift.shift_officer_id == bench.ids["alice"]
            assert answer.json()["shifts_released"] == 0

    @pytest.mark.parametrize("meanwhile", ["moved", "started"])
    async def test_a_seats_shift_is_judged_as_it_is_once_locked(
        self, bench, monkeypatch, meanwhile
    ):
        shift, seat = await bench.shift()
        shift_id, start = shift.id, shift.start_time
        later = shift.shift_date + timedelta(days=2)
        change = {
            "moved": {"shift_date": later},
            "started": {"start_time": start - timedelta(hours=73)},
        }[meanwhile]
        read_shift = SchedulingService.get_shift_by_id

        async def changed_meanwhile(self, *args, **kwargs):
            await bench.db.execute(
                update(Shift).where(Shift.id == shift_id).values(**change)
            )
            return await read_shift(self, *args, **kwargs)

        monkeypatch.setattr(SchedulingService, "get_shift_by_id", changed_meanwhile)
        answer = await bench.place()
        [mail] = _to_member(bench)
        if meanwhile == "moved":
            assert seat not in await bench.seats()
            assert later.strftime("%B %d, %Y") in mail["html"]
        else:
            assert seat in await bench.seats()
            assert answer.json()["shifts_released"] == 0

    async def test_a_recruit_keeps_the_seats_they_train_in(self, bench):
        _, crew = await bench.shift()
        _, training = await bench.shift(training=True)
        await bench.place(reason="in_training")
        left = await bench.seats()
        assert crew not in left
        assert training in left

    async def test_a_crew_seat_marked_as_training_is_still_a_crew_seat(self, bench):
        _, flagged = await bench.shift(flagged=True)
        await bench.place(reason="in_training")
        assert flagged not in await bench.seats()

    @pytest.mark.parametrize("on_leave", [False, True])
    async def test_a_seat_is_kept_once_another_officer_has_cleared_them(
        self, bench, monkeypatch, on_leave
    ):
        """The other officer's clearance lands while this release waits for the
        shift, so the hold has to be read after the shift is locked."""
        _, seat = await bench.shift()
        today = datetime.now(timezone.utc).date()
        leave_end = today + timedelta(days=1)
        if on_leave:
            bench.db.add(
                MemberLeaveOfAbsence(
                    organization_id=bench.org_id,
                    user_id=bench.ids["alice"],
                    leave_type="leave_of_absence",
                    start_date=today - timedelta(days=1),
                    end_date=leave_end,
                    active=True,
                )
            )
            await bench.db.commit()
        read_shift = SchedulingService.get_shift_by_id

        async def cleared_meanwhile(self, *args, **kwargs):
            await bench.db.execute(
                update(StaffingHold)
                .where(StaffingHold.user_id == bench.ids["alice"])
                .values(state=HoldState.ENDED, open_key=None)
            )
            return await read_shift(self, *args, **kwargs)

        monkeypatch.setattr(SchedulingService, "get_shift_by_id", cleared_meanwhile)
        answer = await bench.place()
        assert answer.json()["shifts_released"] == 0
        assert seat in await bench.seats()
        # The other officer's "You are cleared" went first, so this one, which
        # the member reads last, may not say they are held.
        [mail] = _to_member(bench)
        assert mail["subject"] == "A reason you were not cleared to staff is resolved"
        if on_leave:
            # The hold is over but the leave still refuses them today.
            assert "You can take shifts again." not in mail["html"]
            assert (
                "You can take shifts again once your leave of absence ends on "
                f"{leave_end.strftime('%B %d, %Y')}." in mail["html"]
            )
        else:
            assert "You can take shifts again." in mail["html"]

    async def test_any_other_reason_takes_training_seats_too(self, bench):
        _, training = await bench.shift(training=True)
        await bench.place(reason="officer_decision")
        assert training not in await bench.seats()


class TestClearingThem:
    async def test_the_last_reason_clears_them_and_says_so(self, bench):
        placed = await bench.place()
        hold = placed.json()["clearance"]["holds"][0]["id"]
        answer = await bench.as_("deputy").client.post(
            f"{bench.url()}/holds/{hold}/end", json={"note": "New card seen"}
        )
        assert answer.status_code == 200
        body = answer.json()
        assert body["clearance"]["cleared"] is True
        assert body["clearance"]["holds"][0]["end_note"] == "New card seen"
        assert _to_member(bench)[-1]["subject"] == "You are cleared to staff"

        again = await bench.client.post(f"{bench.url()}/holds/{hold}/end", json={})
        assert again.status_code == 400
        assert len(_to_member(bench)) == 2

    async def test_a_reason_can_be_ended_but_not_added_once_not_operational(
        self, bench
    ):
        placed = await bench.place()
        assert placed.json()["clearance"]["can_add"] is True
        hold = placed.json()["clearance"]["holds"][0]["id"]
        bench.users["alice"].member_class = "administrative"
        body = (await bench.as_("deputy").client.get(bench.url())).json()
        assert (body["can_change"], body["can_add"]) == (True, False)
        refused = await bench.place()
        assert refused.status_code == 400
        ended = await bench.as_("deputy").client.post(
            f"{bench.url()}/holds/{hold}/end", json={}
        )
        assert ended.json()["clearance"]["applies"] is False

    async def test_with_something_left_they_are_told_what(self, bench):
        placed = await bench.place()
        hold = placed.json()["clearance"]["holds"][0]["id"]
        await bench.place(reason="officer_decision", note="Pending review")
        answer = await bench.client.post(f"{bench.url()}/holds/{hold}/end", json={})
        assert answer.json()["clearance"]["cleared"] is False
        assert answer.json()["clearance"]["reasons"] == ["officer_decision"]
        mail = _to_member(bench)[-1]
        assert mail["subject"] == "You are still not cleared to staff"
        assert "An officer&#x27;s decision" in mail["html"]

    async def test_a_hold_is_ended_only_through_its_own_member(self, bench):
        placed = await bench.place()
        hold = placed.json()["clearance"]["holds"][0]["id"]
        answer = await bench.client.post(
            f"{bench.url('bob')}/holds/{hold}/end", json={}
        )
        assert answer.status_code == 404


async def _lapse(bench, state=HoldState.PROPOSED, member="alice", **fields):
    row = StaffingHold(
        organization_id=bench.org_id,
        user_id=bench.ids[member],
        reason=HoldReason.OUT_OF_COMPLIANCE,
        state=state,
        **{
            "cause": "screening:abc",
            "label": "Annual physical",
            "lapses_on": date(2026, 1, 31),
            "warned_at": datetime(2026, 1, 1, tzinfo=timezone.utc),
            "grace_ends_on": date(2026, 2, 28),
            **fields,
        },
    )
    row.open_key = StaffingHold.open_key_for(row.user_id, row.reason, row.cause)
    bench.db.add(row)
    await bench.db.commit()
    return str(row.id)


class TestDecidingALapse:
    async def test_confirming_takes_effect_and_says_what_lapsed(
        self, bench, monkeypatch
    ):
        async def still_lapsed(*_args):
            return None

        # The lapse is made by hand here, with no settings that would find it.
        monkeypatch.setattr(endpoints, "confirm_refusal", still_lapsed)
        await bench.shift()
        hold = await _lapse(bench)
        answer = await bench.client.post(
            f"{bench.url()}/holds/{hold}/confirm", json={"note": "See me"}
        )
        assert answer.status_code == 200, answer.text
        body = answer.json()
        assert body["shifts_released"] == 1
        assert body["clearance"]["cleared"] is False
        # The Chief cannot see screenings, so learns only that one is due.
        [shown] = body["clearance"]["holds"]
        assert shown["label"] == "A department requirement"
        assert "Annual physical" not in answer.text
        [mail] = _to_member(bench)
        assert "Annual physical" in mail["html"]
        assert "See me" in mail["html"]

    async def test_one_still_inside_its_grace_cannot_be_confirmed(self, bench):
        hold = await _lapse(bench, HoldState.WARNED)
        answer = await bench.client.post(f"{bench.url()}/holds/{hold}/confirm", json={})
        assert answer.status_code == 400
        assert "still inside the time" in answer.json()["detail"]
        assert bench.sent == []

    async def test_one_fixed_since_the_last_run_is_not_confirmed(
        self, bench, monkeypatch
    ):
        async def fixed(*_args):
            return "The member has fixed this since it was proposed."

        monkeypatch.setattr(endpoints, "confirm_refusal", fixed)
        hold = await _lapse(bench)
        answer = await bench.client.post(f"{bench.url()}/holds/{hold}/confirm", json={})
        assert answer.status_code == 400
        assert "has fixed this" in answer.json()["detail"]
        state = await bench.client.get(bench.url())
        assert state.json()["cleared"] is True
        assert bench.sent == []

    @pytest.mark.parametrize("act", ["confirm", "dismiss", "told"])
    async def test_a_former_members_lapse_is_not_decided(self, bench, act):
        """They have left the list, and the answer would carry their history."""
        hold = await _lapse(bench)
        bench.users["alice"].status = UserStatus.DECEASED
        await bench.db.flush()
        answer = await bench.as_("chief").client.post(
            f"{bench.url()}/holds/{hold}/{act}", json={}
        )
        assert (answer.status_code, answer.json()) == (
            404,
            {"detail": "Member not found"},
        )
        states = await bench.db.scalars(
            select(StaffingHold.state).where(StaffingHold.id == hold)
        )
        assert list(states) == [HoldState.PROPOSED]

    async def test_dismissing_leaves_them_cleared(self, bench):
        hold = await _lapse(bench)
        answer = await bench.client.post(
            f"{bench.url()}/holds/{hold}/dismiss", json={"note": "Extension"}
        )
        assert answer.status_code == 200
        body = answer.json()
        assert (body["cleared"], body["lapses"], body["holds"]) == (True, [], [])
        again = await bench.client.post(f"{bench.url()}/holds/{hold}/confirm", json={})
        assert again.status_code == 400

    @pytest.mark.parametrize("action", ["confirm", "dismiss", "told"])
    async def test_only_another_confirming_officer_decides(self, bench, action):
        hold = await _lapse(bench, member="chief")
        url = f"{bench.url('chief')}/holds/{hold}/{action}"
        assert (await bench.client.post(url, json={})).status_code == 400
        for name in ("secretary", "bob"):
            answer = await bench.as_(name).client.post(url, json={})
            assert answer.status_code == 403

    @pytest.mark.parametrize("action", ["confirm", "dismiss", "told"])
    async def test_a_lapse_is_reached_only_through_its_own_member(self, bench, action):
        hold = await _lapse(bench)
        answer = await bench.client.post(
            f"{bench.url('bob')}/holds/{hold}/{action}", json={}
        )
        assert answer.status_code == 404


class TestWhoIsWaiting:
    async def test_the_list_says_what_an_officer_needs(self, bench):
        await bench.shift()
        await bench.shift(outreach=True)
        # Named officer of one shift with no seat, and of one they sit on.
        unseated, _ = await bench.shift(member="secretary")
        seated, _ = await bench.shift()
        for shift in (unseated, seated):
            shift.shift_officer_id = bench.ids["alice"]
        await bench.db.flush()
        await _lapse(bench)
        await _lapse(bench, HoldState.WARNED, "chief", cause="dues", label="Dues")
        await _lapse(
            bench,
            HoldState.IN_EFFECT,
            "bob",
            effective_at=datetime(2026, 3, 1, tzinfo=timezone.utc),
            fixed_at=datetime(2026, 3, 9, tzinfo=timezone.utc),
        )
        answer = await bench.client.get("/users/clearance/waiting")
        assert answer.status_code == 200
        members = {m["user_id"]: m for m in answer.json()["members"]}
        alice = members[bench.ids["alice"]]
        assert (alice["future_shifts"], alice["ready"]) == (3, False)
        assert alice["items"][0]["label"] == "A department requirement"
        assert members[bench.ids["bob"]]["ready"] is True
        own = members[bench.ids["chief"]]
        assert own["can_decide"] is False
        assert own["items"][0]["label"] == "Dues"

    async def test_it_needs_the_permission(self, bench):
        for name in ("secretary", "bob"):
            answer = await bench.as_(name).client.get("/users/clearance/waiting")
            assert answer.status_code == 403

    async def test_the_member_sees_their_own_warning_and_colleagues_do_not(self, bench):
        await _lapse(bench)
        own = (await bench.as_("alice").client.get(bench.url())).json()
        assert own["cleared"] is True
        assert own["lapses"][0]["label"] == "Annual physical"
        other = (await bench.as_("bob").client.get(bench.url())).json()
        assert other["lapses"] == []
