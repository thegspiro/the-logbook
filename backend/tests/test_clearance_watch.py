"""From the first warning about a lapse to an officer's decision.

What must hold, by owner decision of 2026-12-27: nothing happens until the
department turns a lapse on; nobody is proposed before they were told and given
their time; an officer decides, never the application; and once the lapse is
fixed the officers hear about it, unless something else still holds the member.

The days are fixed literals and the run is told what day it is, so nothing here
depends on when it runs.
"""

import json
import uuid
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal

import pytest
from sqlalchemy import select, text

from app.models.finance import DuesFrequency, DuesSchedule, DuesStatus, MemberDues
from app.models.medical_screening import (
    ScreeningRecord,
    ScreeningRequirement,
    ScreeningStatus,
    ScreeningType,
)
from app.models.notification import NotificationLog
from app.models.staffing_hold import HoldReason, HoldState, StaffingHold
from app.models.training import (
    DueDateType,
    RequirementFrequency,
    RequirementType,
    TrainingRecord,
    TrainingRequirement,
    TrainingStatus,
    TrainingType,
)
from app.models.user import MemberLeaveOfAbsence, Organization, Position, User
from app.services import clearance_watch
from app.services.clearance_lapses import LapseSettings
from app.services.clearance_watch import record_told_in_person, watch_lapses
from app.services.email_service import EmailService
from app.services.staffing_clearance_service import StaffingClearanceService

EXPIRES = date(2026, 6, 30)


@pytest.mark.unit
class TestReadingTheSettings:
    def test_nothing_is_on_until_the_department_says_so(self):
        for stored in (None, {}, {"clearance_lapses": "yes"}):
            settings = LapseSettings.from_settings(stored)
            assert not any(rule.enabled for rule in settings.rules.values())
            assert settings.minimum_notice_days == 14
            assert settings.automatic_return is False

    def test_one_bad_value_costs_only_itself(self):
        settings = LapseSettings.from_settings(
            {
                "clearance_lapses": {
                    "minimum_notice_days": "soon",
                    "dues": {"enabled": True, "warn_days": -4, "grace_days": 10},
                    "meetings": {"enabled": "true", "min_pct": 400},
                }
            }
        )
        dues = settings.rules[_kind("dues")]
        assert (dues.enabled, dues.warn_days, dues.grace_days) == (True, 7, 10)
        assert settings.minimum_notice_days == 14
        assert settings.rules[_kind("meetings")].enabled is False
        assert settings.meetings_min_pct == 50


def _kind(value):
    from app.services.clearance_lapses import LapseKind

    return LapseKind(value)


class _Dept:
    def __init__(self, db, org, users, sent, monkeypatch):
        self.db = db
        self.org = org
        self.org_id = str(org.id)
        self.users = users
        self.ids = {name: str(user.id) for name, user in users.items()}
        self.emails = {name: user.email for name, user in users.items()}
        self.sent = sent
        self._monkeypatch = monkeypatch

    async def configure(self, **lapses):
        modules = {"finance": True, "medical_screening": True, "minutes": True}
        org = await self.db.get(Organization, self.org_id)
        org.settings = {"modules": modules, "clearance_lapses": lapses}
        await self.db.commit()

    async def run(self, day: date) -> int:
        at = datetime(day.year, day.month, day.day, 13, 40, tzinfo=timezone.utc)
        self._monkeypatch.setattr(clearance_watch, "org_today", lambda _org: day)
        self._monkeypatch.setattr(clearance_watch, "_now", lambda: at)
        org = await self.db.get(Organization, self.org_id)
        return await watch_lapses(self.db, org)

    async def rows(self, name="alice") -> list[StaffingHold]:
        rows = await self.db.scalars(
            select(StaffingHold)
            .where(StaffingHold.user_id == self.ids[name])
            .order_by(StaffingHold.created_at, StaffingHold.id)
            .execution_options(populate_existing=True)
        )
        return list(rows)

    def mail(self, name) -> list[dict]:
        return [m for m in self.sent if m["to"] == [self.emails[name]]]

    async def cleared(self, day: date, name="alice") -> bool:
        member = await self.db.get(User, self.ids[name])
        answer = await StaffingClearanceService(self.db).on_day(
            self.org_id, member, day
        )
        return answer.cleared

    async def cpr(self, expires=EXPIRES) -> TrainingRequirement:
        requirement = TrainingRequirement(
            organization_id=self.org_id,
            name="CPR card",
            requirement_type=RequirementType.CERTIFICATION,
            frequency=RequirementFrequency.ONE_TIME,
            training_type=TrainingType.CERTIFICATION,
            applies_to_all=True,
            active=True,
        )
        self.db.add(requirement)
        await self.renew(expires)
        # Everybody else holds one that outlasts the test.
        for name in ("chief", "deputy", "bob"):
            await self.renew(date(2030, 1, 1), name)
        return requirement

    async def renew(self, expires: date, name="alice"):
        self.db.add(
            TrainingRecord(
                organization_id=self.org_id,
                user_id=self.ids[name],
                course_name="CPR card",
                certification_number="C-1",
                training_type=TrainingType.CERTIFICATION,
                status=TrainingStatus.COMPLETED,
                completion_date=min(expires - timedelta(days=730), date(2026, 1, 3)),
                expiration_date=expires,
                hours_completed=0,
            )
        )
        await self.db.commit()

    async def confirm(self, name="alice"):
        row = next(r for r in await self.rows(name) if r.state is HoldState.PROPOSED)
        await StaffingClearanceService(self.db).confirm_proposal(
            self.org_id,
            self.ids[name],
            row.id,
            None,
            await self.db.get(User, self.ids["chief"]),
        )
        await self.db.commit()

    async def cpr_confirmed(self) -> TrainingRequirement:
        """Alice's card lapsed and the Chief confirmed it."""
        requirement = await self.cpr()
        await self.configure(**_cert(requirement))
        await self.run(EXPIRES - timedelta(days=30))
        await self.run(EXPIRES + timedelta(days=1))
        await self.confirm()
        self.sent.clear()
        return requirement


def _cert(requirement, **more):
    return {
        "certification": {
            "enabled": True,
            "warn_days": 90,
            "grace_days": 0,
            "requirement_ids": [str(requirement.id)],
        },
        **more,
    }


async def _hours(dept, frequency, **more) -> TrainingRequirement:
    """Ten hours a period, watched with 30 days' warning and a week's grace."""
    requirement = TrainingRequirement(
        organization_id=dept.org_id,
        name="Drill hours",
        requirement_type=RequirementType.HOURS,
        required_hours=10,
        frequency=frequency,
        due_date_type=DueDateType.CALENDAR_PERIOD,
        applies_to_all=True,
        active=True,
        **more,
    )
    dept.db.add(requirement)
    await dept.db.commit()
    await dept.configure(
        minimum_notice_days=0,
        training={
            "enabled": True,
            "warn_days": 30,
            "grace_days": 7,
            "requirement_ids": [str(requirement.id)],
        },
    )
    return requirement


async def _class(dept, day: date) -> None:
    dept.db.add(
        TrainingRecord(
            organization_id=dept.org_id,
            user_id=dept.ids["alice"],
            course_name="Hose",
            training_type=TrainingType.CONTINUING_EDUCATION,
            status=TrainingStatus.COMPLETED,
            completion_date=day,
            hours_completed=12,
        )
    )
    await dept.db.commit()


async def _two_bills(dept) -> tuple[MemberDues, MemberDues]:
    """Alice's dues for March 1 and April 1, both unpaid."""
    bills = []
    for number, month in enumerate((3, 4)):
        due_at = datetime(2026, month, 1, tzinfo=timezone.utc)
        schedule = DuesSchedule(
            organization_id=dept.org_id,
            name=f"Dues {number}",
            amount=Decimal("50.00"),
            frequency=DuesFrequency.ANNUAL,
            due_date=due_at,
            created_by=dept.ids["chief"],
        )
        dept.db.add(schedule)
        await dept.db.flush()
        bill = MemberDues(
            organization_id=dept.org_id,
            dues_schedule_id=schedule.id,
            billing_period="2026",
            user_id=dept.ids["alice"],
            amount_due=Decimal("50.00"),
            amount_paid=Decimal("0.00"),
            status=DuesStatus.PENDING,
            due_date=due_at,
        )
        dept.db.add(bill)
        bills.append(bill)
    await dept.db.commit()
    march, april = bills
    return march, april


@pytest.fixture
async def dept(db_session, monkeypatch):
    org_id = str(uuid.uuid4())
    await db_session.execute(
        text(
            "INSERT INTO organizations "
            "(id, name, organization_type, slug, timezone, settings) VALUES "
            "(:id, 'Watch FD', 'fire_department', :slug, 'UTC', :settings)"
        ),
        {"id": org_id, "slug": f"watch-{org_id[:8]}", "settings": json.dumps({})},
    )
    users = {}
    for name in ("chief", "deputy", "alice", "bob"):
        user = User(
            organization_id=org_id,
            username=f"{name}-{uuid.uuid4().hex[:6]}",
            first_name=name.title(),
            last_name="Member",
            email=f"{name}-{uuid.uuid4().hex[:6]}@example.org",
            password_hash="x",
            hire_date=date(2020, 1, 1),
        )
        user.positions = [
            Position(
                organization_id=org_id,
                name=name,
                slug=name,
                permissions=(
                    ["members.confirm_clearance"]
                    if name in ("chief", "deputy")
                    else ["members.view"]
                ),
            )
        ]
        db_session.add(user)
        users[name] = user
    await db_session.flush()

    sent = []

    async def send_email(self, to_emails, subject, html_body, **kwargs):
        sent.append({"to": to_emails, "subject": subject, "html": html_body})
        return len(to_emails), 0

    monkeypatch.setattr(EmailService, "send_email", send_email)
    org = await db_session.get(Organization, org_id)
    await db_session.commit()
    return _Dept(db_session, org, users, sent, monkeypatch)


@pytest.mark.integration
class TestWarningFirst:
    async def test_a_lapse_that_is_off_does_nothing(self, dept):
        await dept.cpr()
        await dept.configure()
        assert await dept.run(EXPIRES + timedelta(days=400)) == 0
        assert await dept.rows() == []

    async def test_warned_once_then_proposed_the_day_after_it_expires(self, dept):
        await dept.configure(**_cert(await dept.cpr()))
        assert await dept.run(EXPIRES - timedelta(days=91)) == 0

        assert await dept.run(EXPIRES - timedelta(days=90)) == 1
        [mail] = dept.mail("alice")
        assert "CPR card: good through June 30, 2026." in mail["html"]
        assert "After June 30, 2026 an officer can mark you" in mail["html"]
        assert await dept.run(EXPIRES - timedelta(days=89)) == 0
        assert await dept.run(EXPIRES) == 0

        await dept.run(EXPIRES + timedelta(days=1))
        [row] = await dept.rows()
        assert row.state is HoldState.PROPOSED
        assert await dept.cleared(EXPIRES + timedelta(days=1))
        # Both officers hear, by name only, and only once.
        for officer in ("chief", "deputy"):
            [mail] = dept.mail(officer)
            assert "Alice Member" in mail["html"]
            assert "CPR" not in mail["html"]
        assert await dept.run(EXPIRES + timedelta(days=2)) == 0

    async def test_a_lapse_entered_late_still_gets_the_minimum_notice(self, dept):
        await dept.configure(**_cert(await dept.cpr()))
        found = EXPIRES + timedelta(days=200)
        assert await dept.run(found) == 1
        await dept.run(found + timedelta(days=14))
        assert (await dept.rows())[0].state is HoldState.WARNED
        await dept.run(found + timedelta(days=15))
        assert (await dept.rows())[0].state is HoldState.PROPOSED

    async def test_an_unsent_warning_never_becomes_a_proposal(self, dept, monkeypatch):
        await dept.configure(**_cert(await dept.cpr()))

        async def refused(self, to_emails, **kwargs):
            return 0, len(to_emails)

        with monkeypatch.context() as broken:
            broken.setattr(EmailService, "send_email", refused)
            for days in (0, 1, 100):
                await dept.run(EXPIRES + timedelta(days=days))
        [row] = await dept.rows()
        assert (row.state, row.warned_at) == (HoldState.WARNED, None)
        bells = await dept.db.scalars(
            select(NotificationLog).where(
                NotificationLog.recipient_id == dept.ids["alice"]
            )
        )
        assert bells.all() == []

        # Told in person, their time starts that day.
        told = EXPIRES + timedelta(days=100)
        await record_told_in_person(dept.db, dept.org, row)
        await dept.db.commit()
        await dept.run(told + timedelta(days=14))
        assert (await dept.rows())[0].state is HoldState.WARNED
        await dept.run(told + timedelta(days=15))
        assert (await dept.rows())[0].state is HoldState.PROPOSED
        with pytest.raises(ValueError, match="already been told"):
            await record_told_in_person(dept.db, dept.org, (await dept.rows())[0])

    async def test_a_longer_notice_reaches_members_already_told(self, dept):
        requirement = await dept.cpr()
        told = EXPIRES + timedelta(days=1)
        await dept.configure(**_cert(requirement), minimum_notice_days=14)
        await dept.run(told)
        await dept.run(told + timedelta(days=15))
        [row] = await dept.rows()
        assert row.state is HoldState.PROPOSED

        await dept.configure(**_cert(requirement), minimum_notice_days=30)
        org = await dept.db.get(Organization, dept.org_id)
        assert await clearance_watch.confirm_refusal(dept.db, org, row)
        await dept.run(told + timedelta(days=16))
        [row] = await dept.rows()
        assert (row.state, row.grace_ends_on) == (
            HoldState.WARNED,
            told + timedelta(days=30),
        )
        await dept.run(told + timedelta(days=31))
        assert (await dept.rows())[0].state is HoldState.PROPOSED

    async def test_a_date_already_given_is_not_brought_forward(self, dept):
        requirement = await dept.cpr()
        slow = _cert(requirement)
        slow["certification"]["grace_days"] = 60
        await dept.configure(**slow)
        await dept.run(EXPIRES - timedelta(days=30))
        await dept.configure(**_cert(requirement))
        await dept.run(EXPIRES + timedelta(days=60))
        assert (await dept.rows())[0].state is HoldState.WARNED
        await dept.run(EXPIRES + timedelta(days=61))
        assert (await dept.rows())[0].state is HoldState.PROPOSED

    async def test_a_member_on_leave_is_passed_over(self, dept):
        await dept.configure(**_cert(await dept.cpr()))
        dept.db.add(
            MemberLeaveOfAbsence(
                organization_id=dept.org_id,
                user_id=dept.ids["alice"],
                start_date=EXPIRES - timedelta(days=100),
                end_date=EXPIRES + timedelta(days=100),
                active=True,
            )
        )
        await dept.db.commit()
        assert await dept.run(EXPIRES + timedelta(days=1)) == 0
        assert await dept.rows() == []


@pytest.mark.integration
class TestWhatEndsIt:
    async def test_renewing_in_time_closes_it_quietly(self, dept):
        await dept.configure(**_cert(await dept.cpr()))
        await dept.run(EXPIRES - timedelta(days=30))
        dept.sent.clear()
        await dept.renew(date(2028, 6, 30))
        assert await dept.run(EXPIRES + timedelta(days=1)) == 0
        [row] = await dept.rows()
        assert (row.state, row.open_key) == (HoldState.ENDED, None)
        # The next lapse, two years on, is warned about afresh.
        assert await dept.run(date(2028, 6, 1)) == 1
        assert len(await dept.rows()) == 2

    async def test_turning_the_lapse_off_withdraws_the_proposal(self, dept):
        await dept.configure(**_cert(await dept.cpr()))
        await dept.run(EXPIRES - timedelta(days=30))
        await dept.run(EXPIRES + timedelta(days=1))
        await dept.configure()
        await dept.run(EXPIRES + timedelta(days=2))
        assert (await dept.rows())[0].state is HoldState.ENDED

    async def test_a_dismissed_lapse_is_not_proposed_again(self, dept):
        await dept.configure(**_cert(await dept.cpr()))
        await dept.run(EXPIRES - timedelta(days=30))
        await dept.run(EXPIRES + timedelta(days=1))
        [row] = await dept.rows()
        chief = await dept.db.get(User, dept.ids["chief"])
        await StaffingClearanceService(dept.db).dismiss_proposal(
            dept.org_id, dept.ids["alice"], row.id, "Card is in the mail", chief
        )
        await dept.db.commit()
        dept.sent.clear()
        assert await dept.run(EXPIRES + timedelta(days=40)) == 0
        [row] = await dept.rows()
        assert row.state is HoldState.DISMISSED

    async def test_a_later_card_entered_already_expired_is_not_dismissed_too(
        self, dept
    ):
        await dept.configure(**_cert(await dept.cpr()))
        await dept.run(EXPIRES - timedelta(days=30))
        await dept.run(EXPIRES + timedelta(days=1))
        [row] = await dept.rows()
        chief = await dept.db.get(User, dept.ids["chief"])
        await StaffingClearanceService(dept.db).dismiss_proposal(
            dept.org_id, dept.ids["alice"], row.id, "Let this one go", chief
        )
        await dept.db.commit()
        dept.sent.clear()
        later = EXPIRES + timedelta(days=60)
        await dept.renew(later)
        await dept.run(later + timedelta(days=1))
        states = {r.state: r for r in await dept.rows()}
        assert set(states) == {HoldState.ENDED, HoldState.WARNED}
        # Told only now, so they get the shortest notice anyone gets.
        assert states[HoldState.WARNED].grace_ends_on == later + timedelta(days=15)
        assert len(dept.mail("alice")) == 1

    async def test_a_member_who_stopped_staffing_is_not_confirmed(self, dept):
        await dept.configure(**_cert(await dept.cpr()))
        await dept.run(EXPIRES - timedelta(days=30))
        await dept.run(EXPIRES + timedelta(days=1))
        alice = await dept.db.get(User, dept.ids["alice"])
        alice.member_class = "administrative"
        await dept.db.commit()
        with pytest.raises(ValueError, match="Only operational members"):
            await dept.confirm()
        await dept.db.rollback()
        assert (await dept.rows())[0].state is HoldState.PROPOSED


@pytest.mark.integration
class TestOnceItIsFixed:
    async def test_the_officers_are_asked_to_clear_them(self, dept):
        await dept.cpr_confirmed()
        assert not await dept.cleared(EXPIRES + timedelta(days=3650))
        await dept.renew(date(2028, 6, 30))
        await dept.run(EXPIRES + timedelta(days=20))
        for officer in ("chief", "deputy"):
            [mail] = dept.mail(officer)
            assert "have fixed everything that held them" in mail["html"]
        assert dept.mail("alice") == []
        [row] = await dept.rows()
        # Still an officer's to confirm.
        assert row.state is HoldState.IN_EFFECT
        assert row.fixed_at is not None
        assert await dept.run(EXPIRES + timedelta(days=21)) == 0

    async def test_the_member_hears_instead_when_something_else_holds_them(self, dept):
        await dept.cpr_confirmed()
        await StaffingClearanceService(dept.db).place_hold(
            dept.org_id,
            dept.ids["alice"],
            HoldReason.OFFICER_DECISION,
            "Ride-along review",
            await dept.db.get(User, dept.ids["chief"]),
        )
        await dept.renew(date(2028, 6, 30))
        await dept.run(EXPIRES + timedelta(days=20))
        assert dept.mail("chief") + dept.mail("deputy") == []
        [mail] = dept.mail("alice")
        assert mail["subject"] == "You are still not cleared to staff"
        assert "CPR card" in mail["html"]
        assert "officer&#x27;s decision" in mail["html"]

    async def test_a_department_can_choose_to_clear_them_at_once(self, dept):
        requirement = await dept.cpr_confirmed()
        await dept.renew(date(2028, 6, 30))
        # Found fixed while an officer still had to confirm, then switched.
        await dept.run(EXPIRES + timedelta(days=20))
        dept.sent.clear()
        await dept.configure(**_cert(requirement, automatic_return=True))
        await dept.run(EXPIRES + timedelta(days=21))
        assert (await dept.rows())[0].state is HoldState.ENDED
        [mail] = dept.mail("alice")
        assert mail["subject"] == "You are cleared to staff"

    async def test_nobody_is_told_they_are_cleared_while_a_fixed_hold_waits(self, dept):
        """The card was fixed while an officer had to confirm, and is no longer
        counted, so clearing members at once leaves it to that officer."""
        requirement = await dept.cpr_confirmed()
        march, april = await _two_bills(dept)
        dues = {"enabled": True, "warn_days": 7, "grace_days": 5}
        await dept.configure(**_cert(requirement, dues=dues))
        await dept.run(EXPIRES + timedelta(days=2))
        await dept.run(EXPIRES + timedelta(days=30))
        await dept.confirm()
        await dept.renew(date(2028, 6, 30))
        await dept.run(EXPIRES + timedelta(days=31))
        for bill in (march, april):
            bill.status, bill.amount_paid = DuesStatus.PAID, bill.amount_due
        await dept.configure(dues=dues, automatic_return=True)
        dept.sent.clear()
        await dept.run(EXPIRES + timedelta(days=32))
        assert sorted(r.state.value for r in await dept.rows()) == [
            "ended",
            "in_effect",
        ]
        [mail] = dept.mail("alice")
        assert mail["subject"] == "You are still not cleared to staff"
        assert "CPR card (fixed, and waiting for an officer to confirm)" in mail["html"]
        assert "Alice Member" in dept.mail("chief")[0]["html"]

    async def test_nobody_is_asked_about_themselves(self, dept):
        requirement = await dept.cpr()
        await dept.renew(EXPIRES, "chief")
        for record in await dept.db.scalars(
            select(TrainingRecord).where(
                TrainingRecord.user_id == dept.ids["chief"],
                TrainingRecord.expiration_date > EXPIRES,
            )
        ):
            await dept.db.delete(record)
        await dept.renew(date(2030, 1, 1), "alice")
        await dept.configure(**_cert(requirement))
        await dept.run(EXPIRES - timedelta(days=30))
        dept.sent.clear()
        await dept.run(EXPIRES + timedelta(days=1))
        assert dept.mail("chief") == []
        assert "Chief Member" in dept.mail("deputy")[0]["html"]


@pytest.mark.integration
class TestWhatEachLapseReads:
    async def test_hours_not_done_by_new_year_stay_open_until_made_up(self, dept):
        """The new year's requirement has only just begun, which must not read
        as last year's having been met."""
        requirement = TrainingRequirement(
            organization_id=dept.org_id,
            name="Annual hours",
            requirement_type=RequirementType.HOURS,
            required_hours=10,
            frequency=RequirementFrequency.ANNUAL,
            due_date_type=DueDateType.CALENDAR_PERIOD,
            applies_to_all=True,
            active=True,
        )
        dept.db.add(requirement)
        await dept.db.commit()
        await dept.configure(
            training={
                "enabled": True,
                "warn_days": 30,
                "grace_days": 30,
                "requirement_ids": [str(requirement.id)],
            }
        )
        await dept.run(date(2025, 12, 10))
        assert "good through December 31, 2025" in dept.mail("alice")[0]["html"]
        await dept.run(date(2026, 1, 30))
        assert (await dept.rows())[0].state is HoldState.WARNED
        await dept.run(date(2026, 1, 31))
        assert (await dept.rows())[0].state is HoldState.PROPOSED
        # Last year's class, written up late, settles it.
        dept.db.add(
            TrainingRecord(
                organization_id=dept.org_id,
                user_id=dept.ids["alice"],
                course_name="Hose",
                training_type=TrainingType.CONTINUING_EDUCATION,
                status=TrainingStatus.COMPLETED,
                completion_date=date(2025, 11, 1),
                hours_completed=12,
            )
        )
        await dept.db.commit()
        await dept.run(date(2026, 2, 1))
        assert (await dept.rows())[0].state is HoldState.ENDED
        assert (await dept.rows("bob"))[0].state is HoldState.PROPOSED

    async def test_a_month_made_up_stays_made_up_when_the_next_begins(self, dept):
        requirement = await _hours(dept, RequirementFrequency.MONTHLY)
        await dept.run(date(2026, 1, 5))
        await dept.run(date(2026, 2, 1))
        await dept.run(date(2026, 2, 10))
        await dept.confirm()
        await _class(dept, date(2026, 2, 12))
        await dept.run(date(2026, 2, 13))
        [row] = await dept.rows()
        fixed_at = row.fixed_at
        assert fixed_at is not None

        await dept.run(date(2026, 3, 1))
        [row] = await dept.rows()
        assert row.fixed_at == fixed_at
        # March goes by with nothing done: that deadline is a new one missed.
        await dept.run(date(2026, 4, 1))
        [row] = await dept.rows()
        assert row.fixed_at is None
        assert requirement.name == row.label

    async def test_the_next_month_gets_a_warning_of_its_own(self, dept):
        """January was finished after its last check, so nothing was ever seen
        as fixed, and February is already inside the warning window."""
        await _hours(dept, RequirementFrequency.MONTHLY)
        await dept.run(date(2026, 1, 5))
        await dept.run(date(2026, 1, 31))
        assert len(dept.mail("alice")) == 1
        await _class(dept, date(2026, 1, 31))
        await dept.run(date(2026, 2, 1))
        assert len(dept.mail("alice")) == 2
        assert "February 28, 2026" in dept.mail("alice")[1]["html"]
        assert {r.state: r.grace_ends_on for r in await dept.rows()} == {
            HoldState.ENDED: date(2026, 2, 7),
            HoldState.WARNED: date(2026, 3, 7),
        }
        assert await dept.run(date(2026, 2, 2)) == 0

    async def test_a_later_date_nobody_was_told_of_cannot_be_confirmed(self, dept):
        march, _april = await _two_bills(dept)
        await dept.configure(dues={"enabled": True, "warn_days": 7, "grace_days": 5})
        await dept.run(date(2026, 3, 1))
        await dept.run(date(2026, 4, 20))
        [row] = await dept.rows()
        assert row.state is HoldState.PROPOSED
        march.status, march.amount_paid = DuesStatus.PAID, march.amount_due
        await dept.db.commit()
        org = await dept.db.get(Organization, dept.org_id)
        assert await clearance_watch.confirm_refusal(dept.db, org, row)
        await dept.run(date(2026, 4, 21))
        row = next(r for r in await dept.rows() if r.state is not HoldState.ENDED)
        assert (row.state, row.grace_ends_on) == (HoldState.WARNED, date(2026, 5, 5))

    async def test_the_last_month_of_a_period_counts_where_it_is_graded_late(
        self, dept
    ):
        """A requirement that leaves the current month out is graded as of the
        month before, which must not drop December from last year."""
        await _hours(dept, RequirementFrequency.ANNUAL, include_current_month=False)
        await dept.run(date(2025, 12, 10))
        await dept.run(date(2026, 2, 1))
        assert (await dept.rows())[0].state is HoldState.PROPOSED
        await _class(dept, date(2025, 12, 20))
        await dept.run(date(2026, 2, 2))
        assert (await dept.rows())[0].state is HoldState.ENDED

    @pytest.mark.parametrize("deleted", [True, False])
    async def test_a_requirement_that_is_gone_was_not_met(self, dept, deleted):
        requirement = await dept.cpr_confirmed()
        await dept.configure(**_cert(requirement), automatic_return=True)
        if deleted:
            await dept.db.delete(requirement)
        else:
            requirement.active = False
        await dept.db.commit()
        await dept.run(EXPIRES + timedelta(days=5))
        [row] = await dept.rows()
        assert (row.state, row.fixed_at) == (HoldState.IN_EFFECT, None)

    async def test_a_requirement_no_longer_asked_of_them_was_not_met(self, dept):
        """It is still the department's, and still picked, for other members."""
        requirement = await dept.cpr_confirmed()
        await dept.configure(**_cert(requirement), automatic_return=True)
        requirement.applies_to_all = False
        requirement.required_membership_types = ["life"]
        await dept.db.commit()
        await dept.run(EXPIRES + timedelta(days=5))
        [row] = await dept.rows()
        assert (row.state, row.fixed_at) == (HoldState.IN_EFFECT, None)

    async def test_nobody_is_confirmed_for_what_is_no_longer_asked_of_them(self, dept):
        requirement = await dept.cpr()
        await dept.configure(**_cert(requirement))
        await dept.run(EXPIRES - timedelta(days=30))
        await dept.run(EXPIRES + timedelta(days=1))
        [row] = await dept.rows()
        assert row.state is HoldState.PROPOSED
        org = await dept.db.get(Organization, dept.org_id)
        assert await clearance_watch.confirm_refusal(dept.db, org, row) is None
        requirement.applies_to_all = False
        requirement.required_membership_types = ["life"]
        await dept.db.commit()
        refusal = await clearance_watch.confirm_refusal(dept.db, org, row)
        assert "no longer counts this" in (refusal or "")
        await dept.run(EXPIRES + timedelta(days=2))
        assert (await dept.rows())[0].state is HoldState.ENDED

    async def test_a_physical_waits_out_its_own_grace(self, dept):
        requirement = ScreeningRequirement(
            organization_id=dept.org_id,
            name="Annual physical",
            screening_type=ScreeningType.PHYSICAL_EXAM,
            frequency_months=12,
            grace_period_days=20,
            required_for_duty=True,
        )
        dept.db.add(requirement)
        await dept.db.flush()
        for name in dept.ids:
            dept.db.add(
                ScreeningRecord(
                    organization_id=dept.org_id,
                    user_id=dept.ids[name],
                    requirement_id=requirement.id,
                    screening_type=ScreeningType.PHYSICAL_EXAM,
                    status=ScreeningStatus.PASSED,
                    completed_date=date(2025, 3, 10),
                    expiration_date=(
                        date(2026, 3, 10) if name == "alice" else date(2027, 3, 10)
                    ),
                )
            )
        await dept.db.commit()
        await dept.configure(physical={"enabled": True, "warn_days": 30})
        assert await dept.run(date(2026, 2, 1)) == 0
        await dept.run(date(2026, 2, 10))
        assert "Annual physical" in dept.mail("alice")[0]["html"]
        # Which screening it is stays unreadable in the database (MS-18).
        stored = (
            await dept.db.execute(
                text("SELECT * FROM staffing_holds WHERE user_id = :id"),
                {"id": dept.ids["alice"]},
            )
        ).one()
        assert str(requirement.id) not in repr(stored)
        assert "physical" not in repr(stored).lower()
        # Its own grace period beginning is not a new physical falling due.
        await dept.run(date(2026, 3, 30))
        [row] = await dept.rows()
        assert (row.state, row.lapses_on) == (HoldState.WARNED, date(2026, 3, 10))
        assert len(dept.mail("alice")) == 1
        await dept.run(date(2026, 3, 31))
        assert (await dept.rows())[0].state is HoldState.PROPOSED
        assert "physical" not in dept.mail("chief")[0]["html"].lower()

    async def test_a_visit_waiting_on_the_doctor_holds_until_the_hard_limit(self, dept):
        requirement = ScreeningRequirement(
            organization_id=dept.org_id,
            name="Annual physical",
            screening_type=ScreeningType.PHYSICAL_EXAM,
            frequency_months=12,
            hard_limit_months=15,
            required_for_duty=True,
        )
        dept.db.add(requirement)
        await dept.db.flush()

        async def visit(day, status, name="alice"):
            dept.db.add(
                ScreeningRecord(
                    organization_id=dept.org_id,
                    user_id=dept.ids[name],
                    requirement_id=requirement.id,
                    screening_type=ScreeningType.PHYSICAL_EXAM,
                    status=status,
                    completed_date=day,
                )
            )
            await dept.db.commit()

        await visit(date(2025, 3, 10), ScreeningStatus.PASSED)
        for name in ("chief", "deputy", "bob"):
            await visit(date(2026, 1, 10), ScreeningStatus.PASSED, name)
        await dept.configure(physical={"enabled": True, "warn_days": 30})
        await dept.run(date(2026, 2, 20))
        assert len(dept.mail("alice")) == 1

        # They went on time, so nothing is about to lapse while they wait.
        await visit(date(2026, 3, 5), ScreeningStatus.PENDING_REVIEW)
        await dept.run(date(2026, 3, 12))
        assert [r.state for r in await dept.rows()] == [HoldState.ENDED]

        # Fifteen months after the last clearance, waiting no longer counts.
        assert await dept.run(date(2026, 5, 10)) == 0
        await dept.run(date(2026, 5, 20))
        assert "June 10, 2026" in dept.mail("alice")[1]["html"]
        await dept.run(date(2026, 6, 10))
        assert {r.state for r in await dept.rows()} == {
            HoldState.ENDED,
            HoldState.WARNED,
        }
        await dept.run(date(2026, 6, 11))
        assert {r.state for r in await dept.rows()} == {
            HoldState.ENDED,
            HoldState.PROPOSED,
        }

    async def test_dues_are_one_lapse_however_many_bills(self, dept):
        await _two_bills(dept)
        await dept.configure(dues={"enabled": True, "warn_days": 7, "grace_days": 60})
        assert await dept.run(date(2026, 2, 21)) == 0
        assert await dept.run(date(2026, 2, 22)) == 1
        await dept.run(date(2026, 4, 30))
        assert (await dept.rows())[0].state is HoldState.WARNED
        await dept.run(date(2026, 5, 1))
        [row] = await dept.rows()
        assert row.state is HoldState.PROPOSED

    async def test_paying_the_oldest_bill_takes_a_proposal_back(self, dept):
        """The newer bill is overdue too, but its own time has not run out."""
        march, april = await _two_bills(dept)
        await dept.configure(dues={"enabled": True, "warn_days": 7, "grace_days": 60})
        await dept.run(date(2026, 3, 1))
        await dept.run(date(2026, 5, 1))
        [row] = await dept.rows()
        assert row.state is HoldState.PROPOSED
        march.status, march.amount_paid = DuesStatus.PAID, march.amount_due
        await dept.db.commit()
        org = await dept.db.get(Organization, dept.org_id)
        refusal = await clearance_watch.confirm_refusal(dept.db, org, row)
        assert "still inside the time" in (refusal or "")

        dept.sent.clear()
        await dept.run(date(2026, 5, 2))
        states = {r.state: r for r in await dept.rows()}
        assert set(states) == {HoldState.ENDED, HoldState.WARNED}
        row = states[HoldState.WARNED]
        assert (row.state, row.grace_ends_on) == (HoldState.WARNED, date(2026, 5, 31))
        assert "good through April 01, 2026" in dept.mail("alice")[0]["html"]
        await dept.run(date(2026, 6, 1))
        row = next(r for r in await dept.rows() if r.state is not HoldState.ENDED)
        assert row.state is HoldState.PROPOSED
        assert await clearance_watch.confirm_refusal(dept.db, org, row) is None

    async def test_meetings_warn_near_the_limit_and_date_it_when_it_is_passed(
        self, dept, monkeypatch
    ):
        from app.services.membership_tier_service import MembershipTierService

        pct = {"alice": 58.0}

        async def attendance(self, user_id, *args, **kwargs):
            return pct["alice"] if user_id == dept.ids["alice"] else 100.0

        monkeypatch.setattr(
            MembershipTierService, "get_meeting_attendance_pct", attendance
        )
        await dept.configure(
            meetings={"enabled": True, "min_pct": 50, "months": 12, "grace_days": 30}
        )
        start = date(2026, 3, 1)
        assert await dept.run(start) == 1
        assert "You are close to that limit" in dept.mail("alice")[0]["html"]
        assert await dept.run(start + timedelta(days=90)) == 0

        pct["alice"] = 45.0
        below = start + timedelta(days=100)
        assert await dept.run(below) == 1
        assert "an officer can mark you" in dept.mail("alice")[1]["html"]
        await dept.run(below + timedelta(days=30))
        assert (await dept.rows())[0].state is HoldState.WARNED
        await dept.run(below + timedelta(days=31))
        assert (await dept.rows())[0].state is HoldState.PROPOSED

        # Nothing dates low attendance but the day they were told.
        await dept.configure(
            meetings={"enabled": True, "min_pct": 50, "months": 12, "grace_days": 60}
        )
        await dept.run(below + timedelta(days=32))
        assert (await dept.rows())[0].state is HoldState.WARNED
        await dept.run(below + timedelta(days=61))
        assert (await dept.rows())[0].state is HoldState.PROPOSED

    async def test_attendance_that_recovers_ends_a_dismissal(self, dept, monkeypatch):
        from app.services.membership_tier_service import MembershipTierService

        pct = {"alice": 45.0}

        async def attendance(self, user_id, *args, **kwargs):
            return pct["alice"] if user_id == dept.ids["alice"] else 100.0

        monkeypatch.setattr(
            MembershipTierService, "get_meeting_attendance_pct", attendance
        )
        await dept.configure(
            meetings={"enabled": True, "min_pct": 50, "months": 12, "grace_days": 30}
        )
        start = date(2026, 3, 1)
        await dept.run(start)
        await dept.run(start + timedelta(days=31))
        [row] = await dept.rows()
        assert row.state is HoldState.PROPOSED
        chief = await dept.db.get(User, dept.ids["chief"])
        await StaffingClearanceService(dept.db).dismiss_proposal(
            dept.org_id, dept.ids["alice"], row.id, "Let this one go", chief
        )
        await dept.db.commit()
        dept.sent.clear()
        # Still under the limit: it stays let go.
        assert await dept.run(start + timedelta(days=32)) == 0

        # Meets it again, though only just, so they hear they are close.
        pct["alice"] = 55.0
        await dept.run(start + timedelta(days=60))
        assert "You are close to that limit" in dept.mail("alice")[0]["html"]
        # A near miss that an officer lets go is not raised again every day.
        row = next(r for r in await dept.rows() if r.state is HoldState.WARNED)
        await StaffingClearanceService(dept.db).dismiss_proposal(
            dept.org_id, dept.ids["alice"], row.id, "Known", chief
        )
        await dept.db.commit()
        assert await dept.run(start + timedelta(days=61)) == 0
        pct["alice"] = 65.0
        await dept.run(start + timedelta(days=62))
        pct["alice"] = 45.0
        assert await dept.run(start + timedelta(days=90)) == 1
        assert "an officer can mark you" in dept.mail("alice")[1]["html"]

    async def _expiring(self, dept, requirement_type, frequency, **more):
        """A requirement Alice met on January 3 with a record that expires."""
        requirement = TrainingRequirement(
            organization_id=dept.org_id,
            name="Driving evaluation",
            requirement_type=requirement_type,
            frequency=frequency,
            due_date_type=DueDateType.CALENDAR_PERIOD,
            applies_to_all=True,
            active=True,
            **more,
        )
        dept.db.add(requirement)
        dept.db.add(
            TrainingRecord(
                organization_id=dept.org_id,
                user_id=dept.ids["alice"],
                course_name="Driving evaluation",
                training_type=TrainingType.SKILLS_PRACTICE,
                status=TrainingStatus.COMPLETED,
                completion_date=date(2026, 1, 3),
                expiration_date=EXPIRES,
                hours_completed=12,
            )
        )
        await dept.db.commit()
        await dept.configure(
            training={
                "enabled": True,
                "warn_days": 30,
                "grace_days": 0,
                "requirement_ids": [str(requirement.id)],
            }
        )

    @pytest.mark.parametrize(
        ("requirement_type", "frequency", "more"),
        [
            (
                RequirementType.SKILLS_EVALUATION,
                RequirementFrequency.ANNUAL,
                {"training_type": TrainingType.SKILLS_PRACTICE},
            ),
            (
                RequirementType.HOURS,
                RequirementFrequency.BIANNUAL,
                {"required_hours": 10},
            ),
        ],
    )
    async def test_a_record_that_expires_is_warned_about_in_time(
        self, dept, requirement_type, frequency, more
    ):
        await self._expiring(dept, requirement_type, frequency, **more)
        await dept.run(EXPIRES - timedelta(days=31))
        assert await dept.rows() == []
        await dept.run(EXPIRES - timedelta(days=30))
        [row] = await dept.rows()
        assert (row.state, row.lapses_on) == (HoldState.WARNED, EXPIRES)
        assert len(dept.mail("alice")) == 1
        await dept.run(EXPIRES + timedelta(days=1))
        assert (await dept.rows())[0].state is HoldState.PROPOSED

    async def test_a_yearly_card_never_held_is_still_missing_next_year(self, dept):
        requirement = TrainingRequirement(
            organization_id=dept.org_id,
            name="CPR card",
            requirement_type=RequirementType.CERTIFICATION,
            frequency=RequirementFrequency.ANNUAL,
            due_date_type=DueDateType.CALENDAR_PERIOD,
            training_type=TrainingType.CERTIFICATION,
            applies_to_all=True,
            active=True,
        )
        dept.db.add(requirement)
        await dept.db.commit()
        await dept.configure(**_cert(requirement))
        await dept.run(date(2026, 12, 1))
        [row] = await dept.rows()
        assert (row.state, row.lapses_on) == (HoldState.WARNED, date(2026, 12, 31))
        await dept.run(date(2027, 1, 1))
        [row] = await dept.rows()
        assert (row.state, row.lapses_on) == (HoldState.PROPOSED, date(2026, 12, 31))
        # Getting one settles it.
        await dept.renew(date(2028, 6, 30))
        await dept.run(date(2027, 1, 2))
        assert (await dept.rows())[0].state is HoldState.ENDED

    async def test_a_missed_catch_up_date_is_not_put_off_to_the_year_end(self, dept):
        deadline = date(2026, 6, 30)
        await _hours(
            dept,
            RequirementFrequency.ANNUAL,
            new_member_cutoff_date=date(2026, 1, 1),
            existing_member_deadline=deadline,
        )
        await dept.run(deadline - timedelta(days=10))
        await dept.run(deadline + timedelta(days=1))
        [row] = await dept.rows()
        assert (row.state, row.lapses_on) == (HoldState.WARNED, deadline)
        await dept.run(deadline + timedelta(days=8))
        assert (await dept.rows())[0].state is HoldState.PROPOSED
        # Doing the hours late still settles it.
        await _class(dept, deadline + timedelta(days=8))
        await dept.run(deadline + timedelta(days=9))
        assert (await dept.rows())[0].state is HoldState.ENDED

    async def test_a_date_that_ends_nothing_is_not_warned_about(self, dept):
        # Yearly hours still count after the class's own date has passed.
        await self._expiring(
            dept,
            RequirementType.HOURS,
            RequirementFrequency.ANNUAL,
            required_hours=10,
        )
        await dept.run(EXPIRES - timedelta(days=5))
        await dept.run(EXPIRES + timedelta(days=5))
        assert await dept.rows() == []

    async def test_a_lapse_is_ignored_while_its_module_is_off(self, dept):
        await dept.configure(**_cert(await dept.cpr()))
        org = await dept.db.get(Organization, dept.org_id)
        org.settings = {
            **org.settings,
            "modules": {"training": False, "scheduling": True},
        }
        await dept.db.commit()
        assert await dept.run(EXPIRES + timedelta(days=1)) == 0


@pytest.mark.unit
def test_the_task_is_registered_daily():
    from app.services.scheduled_tasks import (
        SCHEDULE,
        TASK_INTERVALS_SECONDS,
        TASK_RUNNERS,
        run_clearance_watch,
    )

    assert TASK_RUNNERS["clearance_watch"] is run_clearance_watch
    assert TASK_INTERVALS_SECONDS["clearance_watch"] == 86400
    assert SCHEDULE["clearance_watch"]["frequency"] == "daily"
    # A restart after 13:40 catches everything up in this order, whatever the
    # set times say, so the warning has to come before what it stands in for.
    order = list(TASK_INTERVALS_SECONDS)
    for reminder in (
        "cert_expiration_alerts",
        "medical_screening_expiry_reminders",
        "compliance_member_notices",
    ):
        assert order.index("clearance_watch") < order.index(reminder)


@pytest.mark.integration
class TestOneEmailAboutOneThing:
    """A clearance warning stands in for the older reminder that would have
    gone out the same day. These senders read the real clock."""

    @pytest.fixture
    async def upcoming(self, dept):
        """Alice's card and physical are both good for 80 more days."""
        good_through = datetime.now(timezone.utc).date() + timedelta(days=80)
        requirement = await dept.cpr(good_through)
        physical = ScreeningRequirement(
            organization_id=dept.org_id,
            name="Annual physical",
            screening_type=ScreeningType.PHYSICAL_EXAM,
            frequency_months=12,
            required_for_duty=True,
        )
        dept.db.add(physical)
        await dept.db.flush()
        dept.db.add(
            ScreeningRecord(
                organization_id=dept.org_id,
                user_id=dept.ids["alice"],
                requirement_id=physical.id,
                screening_type=ScreeningType.PHYSICAL_EXAM,
                status=ScreeningStatus.PASSED,
                completed_date=good_through - timedelta(days=365),
                expiration_date=good_through,
            )
        )
        await dept.db.commit()
        return requirement

    async def _older_reminders(self, dept) -> int:
        from app.services.cert_alert_service import CertAlertService
        from app.services.screening_reminder_service import ScreeningReminderService

        org = await dept.db.get(Organization, dept.org_id)
        org.settings = {**org.settings, "cert_alert_config": {"enabled": True}}
        await dept.db.commit()
        dept.sent.clear()
        await CertAlertService(dept.db).process_alerts(dept.org_id)
        await ScreeningReminderService(dept.db).process_reminders(dept.org_id)
        return len(dept.mail("alice"))

    async def test_another_card_with_the_same_date_is_still_reminded(
        self, dept, upcoming
    ):
        """The clearance warning named the CPR card. The EMT card is not it."""
        good_through = datetime.now(timezone.utc).date() + timedelta(days=80)
        upcoming.training_type = None
        upcoming.registry_code = "C-1"
        dept.db.add(
            TrainingRecord(
                organization_id=dept.org_id,
                user_id=dept.ids["alice"],
                course_name="EMT card",
                certification_number="E-9",
                training_type=TrainingType.CERTIFICATION,
                status=TrainingStatus.COMPLETED,
                completion_date=date(2026, 1, 3),
                expiration_date=good_through,
                hours_completed=0,
            )
        )
        await dept.db.commit()
        await dept.configure(
            **_cert(upcoming), physical={"enabled": True, "warn_days": 90}
        )
        org = await dept.db.get(Organization, dept.org_id)
        await watch_lapses(dept.db, org)
        assert len(dept.mail("alice")) == 1
        assert await self._older_reminders(dept) == 1
        assert "EMT card" in dept.mail("alice")[0]["html"]

    async def test_without_a_warning_both_reminders_go(self, dept, upcoming):
        await dept.configure()
        assert await self._older_reminders(dept) == 2

    async def test_the_warning_replaces_both_for_good(self, dept, upcoming):
        await dept.configure(
            **_cert(upcoming), physical={"enabled": True, "warn_days": 90}
        )
        org = await dept.db.get(Organization, dept.org_id)
        await watch_lapses(dept.db, org)
        assert len(dept.mail("alice")) == 1
        assert await self._older_reminders(dept) == 0
        # Tomorrow the warning is no longer today's, and they still count as
        # sent.
        for row in await dept.rows():
            row.warned_at = row.warned_at - timedelta(days=1)
        await dept.db.commit()
        assert await self._older_reminders(dept) == 0

    async def test_a_card_already_expired_is_one_email_too(self, dept):
        """Officers still get theirs: the warning went only to the member."""
        today = datetime.now(timezone.utc).date()
        requirement = await dept.cpr(today - timedelta(days=5))
        officer = Position(
            organization_id=dept.org_id,
            name="Training Officer",
            slug="training_officer",
            permissions=[],
        )
        bob = await dept.db.get(User, dept.ids["bob"])
        await dept.db.refresh(bob, ["positions"])
        bob.positions.append(officer)
        await dept.db.commit()
        await dept.configure(**_cert(requirement))
        org = await dept.db.get(Organization, dept.org_id)
        await watch_lapses(dept.db, org)
        assert len(dept.mail("alice")) == 1
        assert await self._older_reminders(dept) == 0
        assert ["EXPIRED" in m["subject"] for m in dept.mail("bob")] == [True]

    async def test_an_expired_card_nobody_warned_about_is_still_sent(self, dept):
        today = datetime.now(timezone.utc).date()
        await dept.cpr(today - timedelta(days=5))
        await dept.configure()
        assert await self._older_reminders(dept) == 1

    async def test_the_warning_replaces_a_not_met_notice_too(self, dept):
        """The card ran out before the department turned this on."""
        from app.models.compliance_config import ComplianceConfig
        from app.services.compliance_member_notices import (
            send_member_compliance_notices,
        )

        today = datetime.now(timezone.utc).date()
        requirement = await dept.cpr(today - timedelta(days=20))
        dept.db.add(
            ComplianceConfig(
                organization_id=dept.org_id, notify_non_compliant_members=True
            )
        )
        await dept.db.commit()
        await dept.configure(**_cert(requirement))
        org = await dept.db.get(Organization, dept.org_id)
        await watch_lapses(dept.db, org)
        assert len(dept.mail("alice")) == 1
        await send_member_compliance_notices(dept.db, org)
        assert len(dept.mail("alice")) == 1

        for row in await dept.rows():
            row.warned_at = row.warned_at - timedelta(days=1)
        await dept.db.commit()
        await send_member_compliance_notices(dept.db, org)
        assert len(dept.mail("alice")) == 1

        # Something else unmet is still told, without repeating the card today.
        dept.db.add(
            TrainingRequirement(
                organization_id=dept.org_id,
                name="Ladder hours",
                requirement_type=RequirementType.HOURS,
                required_hours=10,
                frequency=RequirementFrequency.ANNUAL,
                applies_to_all=True,
                active=True,
            )
        )
        await dept.db.commit()
        await send_member_compliance_notices(dept.db, org)
        assert "Ladder hours" in dept.mail("alice")[-1]["html"]
