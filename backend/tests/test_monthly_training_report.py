"""Grading a training month for the monthly emails, and dating each lapse.

Every figure comes from the shared grader (pitfall #29), graded as of the
period's last day whatever a requirement's ``include_current_month`` says. A
lapse is dated by what the data holds — an expiry date, a rolling last-met
date, a passed catch-up deadline — and otherwise by the first month-end it
was seen. A periodic window ending unmet on the as-of date is reported once as
missed (owner decision 2026-12-07).
"""

import uuid
from datetime import date
from types import SimpleNamespace

import pytest
from sqlalchemy import select

from app.services import monthly_training_report as report
from app.services.training_compliance import RequirementEvaluation

AS_OF = date(2026, 11, 30)


def _ev(status, *, window_start=None, window_end=None, expiry=None):
    return RequirementEvaluation(
        status=status,
        window_start=window_start.isoformat() if window_start else None,
        window_end=window_end.isoformat() if window_end else None,
        expiry_date=expiry.isoformat() if expiry else None,
    )


def _req(*, rolling=False, cutoff=None, deadline=None):
    return SimpleNamespace(
        id=str(uuid.uuid4()),
        name="Requirement",
        due_date_type="rolling" if rolling else "calendar_period",
        rolling_period_months=12 if rolling else None,
        new_member_cutoff_date=cutoff,
        existing_member_deadline=deadline,
    )


def _member(joined=date(2015, 6, 1)):
    return SimpleNamespace(id="m1", hire_date=joined, created_at=None)


@pytest.mark.unit
class TestThePeriod:
    @pytest.mark.parametrize(
        ("today", "expected"),
        [
            (date(2026, 12, 1), ("2026-11", date(2026, 11, 30), date(2026, 12, 31))),
            (date(2027, 1, 3), ("2026-12", date(2026, 12, 31), date(2027, 1, 31))),
            (date(2027, 3, 1), ("2027-02", date(2027, 2, 28), date(2027, 3, 31))),
            (date(2028, 3, 7), ("2028-02", date(2028, 2, 29), date(2028, 3, 31))),
        ],
    )
    def test_period_for(self, today, expected):
        assert report.period_for(today) == expected


@pytest.mark.unit
class TestTheLapseDate:
    def test_expired_cert_since_the_day_after_expiry(self):
        ev = _ev("expired", expiry=date(2026, 9, 14))
        since = report.lapse_since(
            _req(), ev, _member(), as_of=AS_OF, last_met=None, unmet_since=None
        )
        # Good through the 14th, so the 15th is the first day out.
        assert since == date(2026, 9, 15)

    def test_rolling_since_day_after_last_met(self):
        since = report.lapse_since(
            _req(rolling=True),
            _ev("in_progress", window_end=AS_OF),
            _member(),
            as_of=AS_OF,
            last_met=date(2026, 10, 2),
            unmet_since=date(2026, 11, 30),
        )
        assert since == date(2026, 10, 3)

    def test_a_last_met_date_after_the_as_of_date_is_ignored(self):
        # The daily notice task saw it met on the 1st; as of the 30th it was not.
        since = report.lapse_since(
            _req(rolling=True),
            _ev("in_progress", window_end=AS_OF),
            _member(),
            as_of=AS_OF,
            last_met=date(2026, 12, 1),
            unmet_since=None,
        )
        assert since is None

    def test_a_stamp_from_an_excluded_month_is_read_as_last_month_end(self):
        req = _req(rolling=True)
        req.include_current_month = None
        assert report._graded_last_met(
            req, date(2026, 12, 31), org_flag=False, count_flag=False
        ) == date(2026, 11, 30)

    def test_a_stamp_stands_when_the_department_counts_that_month(self):
        # Met on Dec 31 with December's own hours (Devin review on #5335):
        # met through the 31st, so a lapse can start no earlier than Jan 1.
        req = _req(rolling=True)
        req.include_current_month = None
        assert report._graded_last_met(
            req, date(2026, 12, 31), org_flag=False, count_flag=True
        ) == date(2026, 12, 31)

    def test_passed_catch_up_since_the_day_after_the_deadline(self):
        req = _req(cutoff=date(2026, 1, 1), deadline=date(2026, 7, 1))
        since = report.lapse_since(
            req,
            _ev("not_started"),
            _member(joined=date(2019, 1, 1)),
            as_of=AS_OF,
            last_met=None,
            unmet_since=None,
        )
        assert since == date(2026, 7, 2)

    def test_a_new_members_unmet_requirement_has_no_catch_up_date(self):
        req = _req(cutoff=date(2026, 1, 1), deadline=date(2026, 7, 1))
        since = report.lapse_since(
            req,
            _ev("not_started"),
            _member(joined=date(2026, 3, 1)),
            as_of=AS_OF,
            last_met=None,
            unmet_since=date(2026, 10, 31),
        )
        assert since == date(2026, 10, 31)

    def test_dateless_unmet_uses_stored_row(self):
        since = report.lapse_since(
            _req(),
            _ev("not_started"),
            _member(),
            as_of=AS_OF,
            last_met=None,
            unmet_since=date(2026, 8, 31),
        )
        assert since == date(2026, 8, 31)


@pytest.mark.unit
class TestMissedAndOpenPeriods:
    def test_window_ending_on_as_of_is_missed_period(self):
        ev = _ev("in_progress", window_end=AS_OF)
        assert report.is_missed_period(_req(), ev, AS_OF) is True
        assert report.is_missed_period(
            _req(), _ev("not_started", window_end=AS_OF), AS_OF
        )

    def test_a_rolling_window_always_ends_on_as_of_and_is_never_missed(self):
        ev = _ev("in_progress", window_end=AS_OF)
        assert report.is_missed_period(_req(rolling=True), ev, AS_OF) is False

    def test_window_ending_later_is_not_a_lapse(self):
        ev = _ev("in_progress", window_end=date(2026, 12, 31))
        assert report.is_missed_period(_req(), ev, AS_OF) is False
        assert report.is_open_period(_req(), ev, AS_OF) is True

    def test_a_window_ending_mid_month_in_the_period_is_missed(self):
        ev = _ev("in_progress", window_end=date(2026, 11, 15))
        assert report.is_missed_period(_req(), ev, AS_OF) is True
        assert report.is_earlier_period(_req(), ev, AS_OF) is False

    def test_a_window_that_closed_before_the_period_is_neither(self):
        # Reported as missed in the month it closed; not a lapse afterwards.
        ev = _ev("in_progress", window_end=date(2026, 10, 15))
        assert report.is_missed_period(_req(), ev, AS_OF) is False
        assert report.is_earlier_period(_req(), ev, AS_OF) is True

    def test_an_expired_certificate_is_not_an_open_period(self):
        ev = _ev("expired", window_end=date(2026, 12, 31), expiry=date(2026, 9, 1))
        assert report.is_open_period(_req(), ev, AS_OF) is False


# ---------------------------------------------------------------------------
# Against the database, with the real grader.
# ---------------------------------------------------------------------------


async def _department(db, *, org_include_current_month=True):
    from app.models.compliance_config import ComplianceConfig
    from app.models.user import Organization, User, UserStatus

    org = Organization(
        id=str(uuid.uuid4()),
        name="Monthly Department",
        slug=f"monthly-{uuid.uuid4().hex[:8]}",
        timezone="UTC",
    )
    db.add(org)
    await db.flush()
    handle = uuid.uuid4().hex[:8]
    member = User(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        username=f"m-{handle}",
        email=f"{handle}@monthly.test",
        first_name="Sam",
        last_name="Ortiz",
        password_hash="x",
        status=UserStatus.ACTIVE,
        hire_date=date(2015, 1, 1),
    )
    db.add(member)
    db.add(
        ComplianceConfig(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            include_current_month=org_include_current_month,
        )
    )
    await db.flush()
    return org, member


async def _requirement(db, org, **fields):
    from app.models.training import (
        DueDateType,
        RequirementFrequency,
        RequirementType,
        TrainingRequirement,
    )

    values = {
        "name": "Annual Hours",
        "requirement_type": RequirementType.HOURS,
        "required_hours": 4.0,
        "frequency": RequirementFrequency.ANNUAL,
        "due_date_type": DueDateType.CALENDAR_PERIOD,
        "applies_to_all": True,
        "active": True,
    }
    values.update(fields)
    req = TrainingRequirement(id=str(uuid.uuid4()), organization_id=org.id, **values)
    db.add(req)
    await db.flush()
    return req


async def _record(db, org, member, day, hours, name="Company Drill"):
    from app.models.training import TrainingRecord, TrainingStatus, TrainingType

    db.add(
        TrainingRecord(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            user_id=member.id,
            course_name=name,
            training_type=TrainingType.CONTINUING_EDUCATION,
            status=TrainingStatus.COMPLETED,
            completion_date=day,
            hours_completed=hours,
        )
    )
    await db.flush()


def _status(month, req):
    return next(ev.status for r, ev in month.graded.evaluations if r.id == req.id)


@pytest.mark.integration
class TestTheReport:
    async def test_flag_off_requirement_graded_through_last_day(self, db_session):
        # A monthly requirement met in October only. Graded with the 30th, a
        # flag-off requirement is judged on October (met); the email must
        # judge it on November, where nothing was logged.
        from app.models.training import RequirementFrequency

        org, member = await _department(db_session)
        req = await _requirement(
            db_session,
            org,
            frequency=RequirementFrequency.MONTHLY,
            include_current_month=False,
        )
        await _record(db_session, org, member, date(2026, 10, 20), 4.0)

        built = await report.build_monthly_report(
            db_session, org, date(2026, 12, 1), expiring_within_days=90
        )

        assert (built.period, built.as_of) == ("2026-11", date(2026, 11, 30))
        (month,) = built.members
        ev = next(ev for r, ev in month.graded.evaluations if r.id == req.id)
        assert ev.as_of == "2026-11-30"
        assert ev.status != "completed"
        assert month.graded.standing == "non_compliant"
        (lapse,) = month.lapses
        assert lapse.missed_period is True

    async def test_flag_off_requirement_met_on_the_last_day_reads_met(self, db_session):
        from app.models.training import RequirementFrequency

        org, member = await _department(db_session)
        req = await _requirement(
            db_session,
            org,
            frequency=RequirementFrequency.MONTHLY,
            include_current_month=False,
        )
        await _record(db_session, org, member, date(2026, 11, 30), 4.0)

        built = await report.build_monthly_report(
            db_session, org, date(2026, 12, 1), expiring_within_days=90
        )
        (month,) = built.members
        assert _status(month, req) == "completed"
        assert month.graded.standing == "compliant"

    async def test_org_wide_flag_off_is_graded_through_last_day_too(self, db_session):
        from app.models.training import RequirementFrequency

        org, member = await _department(db_session, org_include_current_month=False)
        req = await _requirement(
            db_session, org, frequency=RequirementFrequency.MONTHLY
        )
        await _record(db_session, org, member, date(2026, 10, 20), 4.0)

        built = await report.build_monthly_report(
            db_session, org, date(2026, 12, 1), expiring_within_days=90
        )
        (month,) = built.members
        assert _status(month, req) != "completed"

    async def test_certificate_in_force_on_the_report_date_is_not_a_lapse(
        self, db_session
    ):
        # The flag-off grading runs with the next day (Dec 1) so the cut-off
        # lands on Nov 30. Expiry is read against the real day (owner decision
        # 2026-12-14), and in a month-end report the real day is the report's
        # own date: a card valid through Nov 30 was in force for all of
        # November and must not read as lapsed in the November email.
        from app.models.training import (
            RequirementFrequency,
            RequirementType,
            TrainingRecord,
            TrainingStatus,
            TrainingType,
        )

        org, member = await _department(db_session)
        req = await _requirement(
            db_session,
            org,
            name="CPR",
            requirement_type=RequirementType.CERTIFICATION,
            required_hours=None,
            training_type=TrainingType.CERTIFICATION,
            frequency=RequirementFrequency.ONE_TIME,
            include_current_month=False,
        )
        db_session.add(
            TrainingRecord(
                id=str(uuid.uuid4()),
                organization_id=org.id,
                user_id=member.id,
                course_name="CPR",
                training_type=TrainingType.CERTIFICATION,
                status=TrainingStatus.COMPLETED,
                completion_date=date(2024, 11, 30),
                expiration_date=AS_OF,
                hours_completed=4.0,
            )
        )
        await db_session.flush()

        built = await report.build_monthly_report(
            db_session, org, date(2026, 12, 1), expiring_within_days=90
        )
        (month,) = built.members
        assert _status(month, req) == "completed"
        assert month.lapses == ()

    async def test_unmet_since_written_once_and_cleared_when_met(self, db_session):
        from app.models.training import DueDateType, TrainingUnmetSince

        org, member = await _department(db_session)
        req = await _requirement(
            db_session,
            org,
            name="Rolling CE",
            required_hours=12.0,
            due_date_type=DueDateType.ROLLING,
            rolling_period_months=12,
        )

        async def rows():
            return (
                (
                    await db_session.execute(
                        select(TrainingUnmetSince).where(
                            TrainingUnmetSince.organization_id == org.id
                        )
                    )
                )
                .scalars()
                .all()
            )

        first = await report.build_monthly_report(
            db_session, org, date(2026, 12, 1), expiring_within_days=90
        )
        await report.build_monthly_report(
            db_session, org, date(2026, 12, 1), expiring_within_days=90
        )
        stored = await rows()
        assert [(r.user_id, r.requirement_id, r.unmet_since) for r in stored] == [
            (member.id, req.id, date(2026, 11, 30))
        ]
        (lapse,) = first.members[0].lapses
        assert (lapse.since, lapse.missed_period) == (date(2026, 11, 30), False)

        later = await report.build_monthly_report(
            db_session, org, date(2027, 1, 1), expiring_within_days=90
        )
        assert later.members[0].lapses[0].since == date(2026, 11, 30)

        await _record(db_session, org, member, date(2026, 12, 15), 12.0)
        await report.build_monthly_report(
            db_session, org, date(2027, 1, 1), expiring_within_days=90
        )
        assert await rows() == []

    async def test_a_lapse_date_does_not_survive_a_gap_where_it_stopped_applying(
        self, db_session
    ):
        """A lapse that stops being reported is over, whether or not the
        member met it: a requirement switched off for December and back on for
        January starts a new lapse on January 31, not the November 30 one."""
        from app.models.training import DueDateType, TrainingUnmetSince

        org, member = await _department(db_session)
        req = await _requirement(
            db_session,
            org,
            name="Rolling CE",
            required_hours=12.0,
            due_date_type=DueDateType.ROLLING,
            rolling_period_months=12,
        )

        async def rows():
            result = await db_session.execute(
                select(TrainingUnmetSince.unmet_since).where(
                    TrainingUnmetSince.organization_id == org.id
                )
            )
            return result.scalars().all()

        await report.build_monthly_report(
            db_session, org, date(2026, 12, 1), expiring_within_days=90
        )
        assert await rows() == [date(2026, 11, 30)]

        req.active = False
        await db_session.flush()
        await report.build_monthly_report(
            db_session, org, date(2027, 1, 1), expiring_within_days=90, persist=False
        )
        assert await rows() == [date(2026, 11, 30)], "a preview clears nothing"
        await report.build_monthly_report(
            db_session, org, date(2027, 1, 1), expiring_within_days=90
        )
        assert await rows() == []

        req.active = True
        await db_session.flush()
        back = await report.build_monthly_report(
            db_session, org, date(2027, 2, 1), expiring_within_days=90
        )
        (lapse,) = back.members[0].lapses
        assert lapse.since == date(2027, 1, 31)
        assert member.id == back.members[0].graded.member.id

    async def test_a_retry_in_the_same_period_keeps_a_reported_lapse_date(
        self, db_session
    ):
        """The send rebuilds the month's report each day of its window. A
        requirement switched off on the 2nd, after the 1st reported its lapse,
        did not stop applying at that month end: the retry keeps the date, and
        the lapse is still dated from it once switched back on."""
        from app.models.training import DueDateType, TrainingUnmetSince

        org, _member = await _department(db_session)
        req = await _requirement(
            db_session,
            org,
            name="Rolling CE",
            required_hours=12.0,
            due_date_type=DueDateType.ROLLING,
            rolling_period_months=12,
        )
        await report.build_monthly_report(
            db_session, org, date(2026, 12, 1), expiring_within_days=90
        )
        req.active = False
        await db_session.flush()
        await report.build_monthly_report(
            db_session, org, date(2026, 12, 2), expiring_within_days=90
        )
        stored = await db_session.execute(
            select(TrainingUnmetSince.unmet_since).where(
                TrainingUnmetSince.organization_id == org.id
            )
        )
        assert stored.scalars().all() == [date(2026, 11, 30)]

        req.active = True
        await db_session.flush()
        later = await report.build_monthly_report(
            db_session, org, date(2027, 1, 1), expiring_within_days=90
        )
        assert later.members[0].lapses[0].since == date(2026, 11, 30)

    async def test_a_retry_that_regrades_the_lapse_away_clears_its_date(
        self, db_session
    ):
        """Only a requirement left out of the retry keeps its reported date.
        One the retry still grades, but no longer as a lapse (here a catch-up
        period granted on the 2nd), is over: kept, the old date would make a
        later lapse look overdue from November."""
        from app.models.training import DueDateType, TrainingUnmetSince

        org, _member = await _department(db_session)
        req = await _requirement(
            db_session,
            org,
            name="Rolling CE",
            required_hours=12.0,
            due_date_type=DueDateType.ROLLING,
            rolling_period_months=12,
        )
        await report.build_monthly_report(
            db_session, org, date(2026, 12, 1), expiring_within_days=90
        )
        req.new_member_cutoff_date = date(2026, 1, 1)
        req.existing_member_deadline = date(2026, 12, 15)
        await db_session.flush()
        await report.build_monthly_report(
            db_session, org, date(2026, 12, 2), expiring_within_days=90
        )
        stored = await db_session.execute(
            select(TrainingUnmetSince.unmet_since).where(
                TrainingUnmetSince.organization_id == org.id
            )
        )
        assert stored.scalars().all() == []

        later = await report.build_monthly_report(
            db_session, org, date(2027, 1, 1), expiring_within_days=90
        )
        assert later.members[0].lapses[0].since != date(2026, 11, 30)

    async def test_a_preview_writes_no_row(self, db_session):
        from app.models.training import DueDateType, TrainingUnmetSince

        org, _member = await _department(db_session)
        await _requirement(
            db_session,
            org,
            name="Rolling CE",
            required_hours=12.0,
            due_date_type=DueDateType.ROLLING,
            rolling_period_months=12,
        )
        built = await report.build_monthly_report(
            db_session, org, date(2026, 12, 1), expiring_within_days=90, persist=False
        )
        assert built.members[0].lapses[0].since == date(2026, 11, 30)
        stored = await db_session.execute(
            select(TrainingUnmetSince).where(
                TrainingUnmetSince.organization_id == org.id
            )
        )
        assert stored.scalars().all() == []

    async def test_an_annual_window_ending_on_the_as_of_date_is_missed(
        self, db_session
    ):
        org, member = await _department(db_session)
        await _requirement(db_session, org, required_hours=48.0)
        await _record(db_session, org, member, date(2026, 6, 1), 38.5)

        built = await report.build_monthly_report(
            db_session, org, date(2027, 1, 1), expiring_within_days=90
        )
        (lapse,) = built.members[0].lapses
        assert lapse.missed_period is True
        assert lapse.since is None
        assert lapse.evaluation.progress_current == 38.5

        mid_year = await report.build_monthly_report(
            db_session, org, date(2026, 12, 1), expiring_within_days=90
        )
        assert mid_year.members[0].lapses == ()

    async def test_hours_logged_counts_only_the_period(self, db_session):
        org, member = await _department(db_session)
        await _requirement(db_session, org)
        await _record(db_session, org, member, date(2026, 10, 31), 2.0, "October drill")
        await _record(db_session, org, member, date(2026, 11, 1), 3.0, "Pump ops")
        await _record(db_session, org, member, date(2026, 11, 30), 4.0, "Ladders")
        await _record(db_session, org, member, date(2026, 12, 1), 5.0, "December drill")

        built = await report.build_monthly_report(
            db_session, org, date(2026, 12, 1), expiring_within_days=90
        )
        (month,) = built.members
        assert month.hours_logged == 7.0
        assert month.sessions_logged == ("Pump ops", "Ladders")

    async def test_hours_logged_are_on_the_quarter(self, db_session):
        """Owner decision 2026-12-15: the email shows recorded time on the
        quarter hour, as every screen does."""
        org, member = await _department(db_session)
        await _requirement(db_session, org)
        await _record(db_session, org, member, date(2026, 11, 3), 1.1, "Pump ops")
        await _record(db_session, org, member, date(2026, 11, 4), 1.1, "Ladders")

        built = await report.build_monthly_report(
            db_session, org, date(2026, 12, 1), expiring_within_days=90
        )
        assert built.members[0].hours_logged == 2.25

    async def test_a_custom_window_ending_mid_month_is_missed_once(self, db_session):
        org, member = await _department(db_session)
        await _requirement(
            db_session,
            org,
            required_hours=40.0,
            period_start_month=1,
            period_start_day=1,
            period_end_month=11,
            period_end_day=15,
        )
        await _record(db_session, org, member, date(2026, 6, 1), 30.0)

        november = await report.build_monthly_report(
            db_session, org, date(2026, 12, 1), expiring_within_days=90
        )
        (lapse,) = november.members[0].lapses
        assert (lapse.missed_period, lapse.since) == (True, None)

        december = await report.build_monthly_report(
            db_session, org, date(2027, 1, 1), expiring_within_days=90
        )
        assert december.members[0].lapses == ()

    async def test_flag_off_rolling_lapse_dates_from_the_graded_day(self, db_session):
        # The daily notice task stamps the day it ran; with the flag off that
        # run graded the end of the month before. A stamp of November 30
        # therefore proves the requirement met through October 31 only.
        from app.models.training import DueDateType, RollingRequirementLastMet

        org, member = await _department(db_session)
        req = await _requirement(
            db_session,
            org,
            name="Rolling CE",
            required_hours=12.0,
            due_date_type=DueDateType.ROLLING,
            rolling_period_months=12,
            include_current_month=False,
        )
        db_session.add(
            RollingRequirementLastMet(
                organization_id=org.id,
                user_id=member.id,
                requirement_id=req.id,
                last_met_on=date(2026, 11, 30),
            )
        )
        await db_session.flush()

        built = await report.build_monthly_report(
            db_session, org, date(2026, 12, 1), expiring_within_days=90
        )
        (lapse,) = built.members[0].lapses
        assert lapse.since == date(2026, 11, 1)

    async def test_a_catch_up_deadline_on_the_as_of_date_still_protects(
        self, db_session
    ):
        from app.models.training import RequirementFrequency

        org, member = await _department(db_session)
        req = await _requirement(
            db_session,
            org,
            frequency=RequirementFrequency.MONTHLY,
            include_current_month=False,
            new_member_cutoff_date=date(2026, 1, 1),
            existing_member_deadline=date(2026, 11, 30),
        )

        built = await report.build_monthly_report(
            db_session, org, date(2026, 12, 1), expiring_within_days=90
        )
        (month,) = built.members
        assert _status(month, req) == "catch_up"
        assert month.lapses == ()

    async def test_a_window_closed_under_catch_up_escalates_after_the_deadline(
        self, db_session
    ):
        # The window closes November 15 while the member is still in catch-up
        # (deadline December 10), so November reports no miss. December must
        # date the lapse from the deadline instead of treating the window as
        # already reported.
        org, member = await _department(db_session)
        req = await _requirement(
            db_session,
            org,
            required_hours=40.0,
            period_start_month=1,
            period_start_day=1,
            period_end_month=11,
            period_end_day=15,
            new_member_cutoff_date=date(2026, 1, 1),
            existing_member_deadline=date(2026, 12, 10),
        )
        await _record(db_session, org, member, date(2026, 6, 1), 30.0)

        november = await report.build_monthly_report(
            db_session, org, date(2026, 12, 1), expiring_within_days=90
        )
        assert _status(november.members[0], req) == "catch_up"
        assert november.members[0].lapses == ()

        december = await report.build_monthly_report(
            db_session, org, date(2027, 1, 1), expiring_within_days=90
        )
        (lapse,) = december.members[0].lapses
        assert (lapse.missed_period, lapse.since) == (False, date(2026, 12, 11))

    @pytest.mark.parametrize(
        ("limit", "year", "past", "warned"),
        [
            # December 10 + 15 days falls before the December 31 report.
            (15, None, True, False),
            # December 10 + 30 = January 9. The window resets January 1, so
            # the breach this would predict never happens.
            (30, None, False, False),
            # Pinned to 2026, the window never resets: a fair warning.
            (30, 2026, False, True),
        ],
    )
    async def test_a_warning_is_not_given_past_a_window_reset(
        self, db_session, limit, year, past, warned
    ):
        from app.services.email_templates_monthly_training import escalation_for

        org, member = await _department(db_session)
        await _requirement(
            db_session,
            org,
            required_hours=40.0,
            period_start_month=1,
            period_start_day=1,
            period_end_month=11,
            period_end_day=15,
            new_member_cutoff_date=date(2026, 1, 1),
            existing_member_deadline=date(2026, 12, 10),
            escalate_after_days=limit,
            year=year,
        )
        december = await report.build_monthly_report(
            db_session, org, date(2027, 1, 1), expiring_within_days=90
        )
        esc = escalation_for(december)
        assert (bool(esc.past_limit), bool(esc.will_pass)) == (past, warned)

    async def test_an_expired_certificate_is_warned_across_a_year_end(self, db_session):
        # A certificate is graded on its expiry date, not the frequency
        # window, so January 1 does not end the lapse: the warning stands.
        from app.models.training import (
            RequirementType,
            TrainingRecord,
            TrainingStatus,
            TrainingType,
        )
        from app.services.email_templates_monthly_training import escalation_for

        org, member = await _department(db_session)
        await _requirement(
            db_session,
            org,
            name="EMT certification",
            requirement_type=RequirementType.CERTIFICATION,
            training_type=TrainingType.CERTIFICATION,
            required_hours=None,
            escalate_after_days=30,
        )
        db_session.add(
            TrainingRecord(
                id=str(uuid.uuid4()),
                organization_id=org.id,
                user_id=member.id,
                course_name="EMT certification",
                training_type=TrainingType.CERTIFICATION,
                status=TrainingStatus.COMPLETED,
                completion_date=date(2024, 12, 20),
                expiration_date=date(2026, 12, 20),
                hours_completed=0.0,
            )
        )
        await db_session.flush()

        december = await report.build_monthly_report(
            db_session, org, date(2027, 1, 1), expiring_within_days=90
        )
        (lapse,) = december.members[0].lapses
        assert lapse.since == date(2026, 12, 21)
        (row,) = escalation_for(december).will_pass
        assert row.crosses_on == date(2027, 1, 20)

    @pytest.mark.parametrize(
        ("completed_on", "warned"),
        [
            # Logged in 2025: the 2026-27 window that opens January 1 no
            # longer counts it, so January shows an open period, not a breach.
            (date(2025, 1, 15), False),
            # Logged in 2026: still counted in 2026-27, still expired.
            (date(2026, 1, 15), True),
        ],
    )
    async def test_a_biannual_expiry_is_warned_only_while_its_record_counts(
        self, db_session, completed_on, warned
    ):
        from app.models.training import (
            RequirementFrequency,
            TrainingRecord,
            TrainingStatus,
            TrainingType,
        )
        from app.services.email_templates_monthly_training import escalation_for

        org, member = await _department(db_session)
        await _requirement(
            db_session,
            org,
            name="Recert hours",
            frequency=RequirementFrequency.BIANNUAL,
            required_hours=4.0,
            escalate_after_days=30,
        )
        db_session.add(
            TrainingRecord(
                id=str(uuid.uuid4()),
                organization_id=org.id,
                user_id=member.id,
                course_name="Recert class",
                training_type=TrainingType.CONTINUING_EDUCATION,
                status=TrainingStatus.COMPLETED,
                completion_date=completed_on,
                expiration_date=date(2026, 12, 20),
                hours_completed=4.0,
            )
        )
        await db_session.flush()

        december = await report.build_monthly_report(
            db_session, org, date(2027, 1, 1), expiring_within_days=90
        )
        (lapse,) = december.members[0].lapses
        assert (lapse.evaluation.status, lapse.since) == (
            "expired",
            date(2026, 12, 21),
        )
        assert bool(escalation_for(december).will_pass) is warned

    async def test_a_new_window_missed_before_the_crossing_is_not_the_old_lapse(
        self, db_session
    ):
        # January 1-15 window, missed in 2026 under catch-up until December 10:
        # the lapse dates from December 10 and would cross 40 days later, on
        # January 19. By then the 2027 window has opened and closed unmet, a
        # new miss for January's report, not this lapse reaching its limit.
        from app.services.email_templates_monthly_training import escalation_for

        org, member = await _department(db_session)
        await _requirement(
            db_session,
            org,
            required_hours=4.0,
            period_start_month=1,
            period_start_day=1,
            period_end_month=1,
            period_end_day=15,
            new_member_cutoff_date=date(2026, 1, 1),
            existing_member_deadline=date(2026, 12, 10),
            escalate_after_days=40,
        )
        december = await report.build_monthly_report(
            db_session, org, date(2027, 1, 1), expiring_within_days=90
        )
        (lapse,) = december.members[0].lapses
        assert lapse.since == date(2026, 12, 11)
        assert escalation_for(december).will_pass == ()
