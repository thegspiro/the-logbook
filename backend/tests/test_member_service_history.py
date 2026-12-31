"""
Length of service from recorded stints (member_service_history_service.py).

The pure arithmetic is unit-tested without a database; the lifecycle hooks,
the officer's full-list replacement and the endpoints run against MySQL,
because what they guarantee -- one open stint, no overlaps, nothing written
when a check fails, nothing visible across organizations -- is a property of
the rows, not of the Python.
"""

import uuid
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock
from zoneinfo import ZoneInfo

import pytest
from fastapi import BackgroundTasks, HTTPException
from fastapi.exceptions import RequestValidationError
from sqlalchemy import event, select

from app.models.audit import AuditLog
from app.models.user import MemberServicePeriod, Organization, User, UserStatus
from app.schemas.member_service import (
    RejoinServiceOptions,
    ServiceHistoryReplace,
    ServicePeriodItem,
)
from app.schemas.organization import RejoinServiceCredit
from app.services.member_service_history_service import (
    STALE_HISTORY_MESSAGE,
    MemberServiceHistoryService,
    effective_separation_at,
    history_revision,
    is_separated,
    resolve_rejoin_credit,
    summarize,
    whole_years,
)
from app.services.membership_tier_service import MembershipTierService
from app.utils.org_timezone import org_today
from tests.fake_request import fake_request

TODAY = date(2026, 9, 24)


def _member(**kw):
    return SimpleNamespace(
        id=kw.get("id", "m-1"),
        organization_id=kw.get("organization_id", "org-1"),
        hire_date=kw.get("hire_date"),
        status=kw.get("status", UserStatus.ACTIVE),
        status_changed_at=kw.get("status_changed_at"),
    )


def _stint(start, end=None, counts=True, sep=None, pid=None):
    return MemberServicePeriod(
        id=pid,
        start_date=start,
        end_date=end,
        counts_toward_service=counts,
        separation_status=sep,
    )


# ----------------------------------------------------------------------
# Arithmetic -- no database
# ----------------------------------------------------------------------


@pytest.mark.unit
class TestSummarize:
    def test_no_stints_is_one_unbroken_stint_from_hire(self):
        hire = date(2016, 3, 15)
        summary = summarize(_member(hire_date=hire), [], TODAY, tz=timezone.utc)

        assert summary.effective_service_start == hire
        assert summary.credited_years == 10
        assert summary.credited_days == (TODAY - hire).days
        assert summary.prior_days == 0
        assert (summary.is_recorded, summary.is_estimated) == (False, False)

    @pytest.mark.parametrize("years_ago", [0, 1, 9, 10, 20, 31])
    def test_unrecorded_member_matches_the_old_hire_date_calculation(self, years_ago):
        # Existing installations have no stints; tier advancement must give
        # every one of their members exactly the years it always did,
        # including on and the day before an anniversary.
        today = date.today()
        for hire in (
            today.replace(year=today.year - years_ago),
            today.replace(year=today.year - years_ago) + timedelta(days=1),
        ):
            if hire > today:
                continue
            summary = summarize(_member(hire_date=hire), [], today, tz=timezone.utc)
            assert summary.credited_years == MembershipTierService.years_of_service(
                hire, today
            )

    def test_no_hire_date_and_no_stints_is_zero(self):
        summary = summarize(_member(), [], TODAY, tz=timezone.utc)
        assert (summary.credited_days, summary.credited_years) == (0, 0)
        assert summary.effective_service_start is None
        assert summary.periods == []

    def test_separated_member_without_stints_stops_at_last_status_change(self):
        hire = date(2015, 1, 1)
        left = datetime(2020, 1, 1, 12, tzinfo=timezone.utc)
        summary = summarize(
            _member(
                hire_date=hire,
                status=UserStatus.ARCHIVED,
                status_changed_at=left,
            ),
            [],
            TODAY,
            tz=timezone.utc,
        )
        assert summary.periods[0].end == date(2020, 1, 1)
        assert summary.credited_days == (date(2020, 1, 1) - hire).days + 1
        assert summary.is_estimated is True

    def test_time_away_is_not_counted(self):
        # Five years, a four-year gap, then back for two.
        stints = [
            _stint(date(2015, 9, 24), date(2020, 9, 24), sep="dropped_voluntary"),
            _stint(date(2024, 9, 24)),
        ]
        summary = summarize(
            _member(hire_date=date(2015, 9, 24)), stints, TODAY, tz=timezone.utc
        )

        assert summary.credited_days == (
            (date(2020, 9, 24) - date(2015, 9, 24)).days
            + 1
            + (TODAY - date(2024, 9, 24)).days
        )
        assert summary.credited_years == 7
        assert summary.prior_days == 0

    def test_restarted_member_counts_only_the_new_stint_and_notes_the_rest(self):
        stints = [
            _stint(date(2015, 9, 24), date(2020, 9, 24), counts=False),
            _stint(date(2024, 9, 24)),
        ]
        summary = summarize(
            _member(hire_date=date(2015, 9, 24)), stints, TODAY, tz=timezone.utc
        )

        assert summary.credited_years == 2
        assert summary.effective_service_start == date(2024, 9, 24)
        assert summary.prior_days == (date(2020, 9, 24) - date(2015, 9, 24)).days + 1

    def test_a_closed_stints_end_date_is_a_day_served(self):
        # The end date is entered as the member's last day of service, so a
        # stint from 1 January 2000 to 31 December 2019 is twenty full years,
        # not nineteen years and 364 days (Gabriel, 2026-12-15).
        stints = [
            _stint(date(2000, 1, 1), date(2019, 12, 31), sep="deceased"),
        ]
        summary = summarize(
            _member(hire_date=date(2000, 1, 1), status=UserStatus.DECEASED),
            stints,
            TODAY,
            tz=timezone.utc,
        )

        assert summary.periods[0].days == 7305
        assert summary.credited_years == 20

    def test_a_one_day_stint_counts_one_day(self):
        stints = [_stint(date(2020, 1, 1), date(2020, 1, 1), sep="deceased")]
        summary = summarize(
            _member(status=UserStatus.DECEASED), stints, TODAY, tz=timezone.utc
        )
        assert summary.credited_days == 1

    def test_an_open_stint_counts_through_yesterday(self):
        # Unchanged: an open stint is measured to today, so a member hired a
        # year ago today has exactly one year -- what the hire-date rule and
        # tier advancement always gave them.
        summary = summarize(
            _member(), [_stint(date(2025, 9, 24))], TODAY, tz=timezone.utc
        )
        assert summary.credited_days == (TODAY - date(2025, 9, 24)).days
        assert summary.credited_years == 1

    def test_a_hire_linked_stint_follows_the_hire_date(self):
        stints = [_stint(None, date(2020, 1, 1)), _stint(date(2022, 1, 1))]
        summary = summarize(
            _member(hire_date=date(2010, 1, 1)), stints, TODAY, tz=timezone.utc
        )

        first = summary.periods[0]
        assert (first.start, first.start_is_hire_date) == (date(2010, 1, 1), True)
        assert first.days == (date(2020, 1, 1) - date(2010, 1, 1)).days + 1


@pytest.mark.unit
class TestHelpers:
    def test_whole_years_counts_completed_anniversaries(self):
        assert whole_years(date(2016, 9, 24), TODAY) == 10
        assert whole_years(date(2016, 9, 25), TODAY) == 9
        assert whole_years(None, TODAY) == 0

    @pytest.mark.parametrize(
        ("status", "expected"),
        [
            (UserStatus.DROPPED_VOLUNTARY, True),
            (UserStatus.DROPPED_INVOLUNTARY, True),
            (UserStatus.DECEASED, True),
            (UserStatus.ARCHIVED, True),
            (UserStatus.ACTIVE, False),
            (UserStatus.SUSPENDED, False),
            (UserStatus.PROBATIONARY, False),
            ("not-a-status", False),
        ],
    )
    def test_only_leaving_the_department_is_time_away(self, status, expected):
        assert is_separated(status) is expected

    @pytest.mark.parametrize(
        ("settings", "expected"),
        [
            (None, RejoinServiceCredit.CONTINUE),
            ({}, RejoinServiceCredit.CONTINUE),
            ({"membership_tiers": {}}, RejoinServiceCredit.CONTINUE),
            ({"membership_tiers": "garbage"}, RejoinServiceCredit.CONTINUE),
            (
                {"membership_tiers": {"rejoin_service_credit": "bogus"}},
                RejoinServiceCredit.CONTINUE,
            ),
            (
                {"membership_tiers": {"rejoin_service_credit": "restart"}},
                RejoinServiceCredit.RESTART,
            ),
        ],
    )
    def test_the_department_default_degrades_to_continue(self, settings, expected):
        assert resolve_rejoin_credit(settings) is expected


@pytest.mark.unit
class TestEffectiveSeparationAt:
    """The moment the undo-drop window and property reminders count from."""

    RECORDED = datetime(2026, 9, 24, 15, 30, tzinfo=timezone.utc)
    UTC = ZoneInfo("UTC")

    def _at(self, periods, status=UserStatus.DROPPED_VOLUNTARY, tz=UTC):
        return effective_separation_at(self.RECORDED, periods, status, tz)

    def test_a_drop_not_back_dated_is_its_recording(self):
        closed = _stint(None, date(2026, 9, 24), sep="dropped_voluntary")
        assert self._at([closed]) == self.RECORDED

    def test_a_back_dated_drop_moves_back_by_whole_days(self):
        closed = _stint(None, date(2026, 9, 3), sep="dropped_voluntary")
        assert self._at([closed]) == self.RECORDED - timedelta(days=21)

    def test_a_later_end_never_moves_it_forward(self):
        closed = _stint(None, date(2026, 10, 1), sep="dropped_voluntary")
        assert self._at([closed]) == self.RECORDED

    def test_without_a_stint_closed_by_this_status_it_is_the_recording(self):
        retired = _stint(None, date(2026, 9, 1), sep="deceased")
        assert self._at([retired]) == self.RECORDED
        assert self._at([]) == self.RECORDED

    def test_an_open_stint_means_there_is_no_separation_to_date(self):
        closed = _stint(None, date(2026, 9, 1), sep="dropped_voluntary")
        current = _stint(date(2026, 9, 10))
        assert self._at([closed, current]) == self.RECORDED

    def test_the_recording_is_read_on_the_departments_calendar(self):
        # 02:00 UTC on the 24th is the evening of the 23rd in New York, so a
        # drop dated the 23rd there is not back-dated at all.
        recorded = datetime(2026, 9, 24, 2, tzinfo=timezone.utc)
        closed = _stint(None, date(2026, 9, 23), sep="dropped_voluntary")
        assert (
            effective_separation_at(
                recorded,
                [closed],
                UserStatus.DROPPED_VOLUNTARY,
                ZoneInfo("America/New_York"),
            )
            == recorded
        )

    def test_a_naive_recording_is_read_as_utc(self):
        closed = _stint(None, date(2026, 9, 23), sep="dropped_voluntary")
        naive = self.RECORDED.replace(tzinfo=None)
        assert effective_separation_at(
            naive, [closed], UserStatus.DROPPED_VOLUNTARY, self.UTC
        ) == self.RECORDED - timedelta(days=1)


@pytest.mark.unit
class TestValidate:
    def _check(self, periods, **member_kw):
        member = _member(hire_date=date(2010, 1, 1), **member_kw)
        MemberServiceHistoryService._validate(member, periods, TODAY)

    def test_accepts_a_clean_history(self):
        self._check([_stint(None, date(2015, 1, 1)), _stint(date(2018, 1, 1))])

    @pytest.mark.parametrize(
        ("periods", "message"),
        [
            (
                [_stint(date(2011, 1, 1), date(2016, 1, 1)), _stint(date(2015, 1, 1))],
                "cannot overlap",
            ),
            (
                [_stint(date(2011, 1, 1), date(2015, 1, 1)), _stint(date(2015, 1, 1))],
                "cannot overlap",
            ),
            ([_stint(date(2011, 1, 1)), _stint(date(2015, 1, 1))], "only one stint"),
            ([_stint(date(2027, 1, 1))], "start in the future"),
            ([_stint(date(2011, 1, 1), date(2010, 1, 1))], "end before it starts"),
            ([_stint(date(2011, 1, 1), date(2015, 1, 1))], "must have no end date"),
            (
                [_stint(date(2011, 1, 1), sep="dropped_voluntary")],
                "Only a stint with an end date",
            ),
            (
                [_stint(None, date(2011, 1, 1)), _stint(None)],
                "Only one service stint can start on the hire date",
            ),
        ],
    )
    def test_refuses(self, periods, message):
        with pytest.raises(ValueError, match=message):
            self._check(periods)

    def test_a_separated_member_may_not_have_an_open_stint(self):
        with pytest.raises(ValueError, match="not currently serving"):
            self._check([_stint(date(2011, 1, 1))], status=UserStatus.DECEASED)

    def test_hire_linked_stint_needs_a_hire_date(self):
        with pytest.raises(ValueError, match="no hire date"):
            MemberServiceHistoryService._validate(_member(), [_stint(None)], TODAY)


# ----------------------------------------------------------------------
# Rows -- MySQL
# ----------------------------------------------------------------------


async def _org(db, settings=None):
    org = Organization(
        id=str(uuid.uuid4()),
        name="Service History Test Department",
        slug=f"svc-hist-{uuid.uuid4().hex[:8]}",
        settings=settings or {},
        # UTC, so "today" on the department's calendar is the date.today() the
        # fixtures below are built from, at any hour the suite runs.
        timezone="UTC",
    )
    db.add(org)
    await db.flush()
    return org


async def _user(db, org, *, hire_date=None, status=UserStatus.ACTIVE, **kw):
    name = kw.get("username", f"u{uuid.uuid4().hex[:8]}")
    user = User(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        username=name,
        email=f"{name}@svc-hist.test",
        first_name="Test",
        last_name=name.title(),
        password_hash="x",
        status=status,
        hire_date=hire_date,
        status_changed_at=kw.get("status_changed_at"),
        **{k: kw[k] for k in ("member_class", "member_status") if k in kw},
    )
    db.add(user)
    await db.flush()
    return user


async def _stints(db, user):
    return await MemberServiceHistoryService(db).list_periods(
        user.organization_id, user.id
    )


@pytest.mark.integration
class TestLifecycleHooks:
    async def test_first_separation_writes_the_stint_from_hire(self, db_session):
        org = await _org(db_session)
        member = await _user(db_session, org, hire_date=date(2015, 4, 1))
        svc = MemberServiceHistoryService(db_session)

        await svc.record_separation(
            member, UserStatus.DROPPED_VOLUNTARY, date(2020, 4, 1), None
        )
        await db_session.flush()

        [stint] = await _stints(db_session, member)
        assert stint.start_date is None  # linked to hire_date
        assert stint.end_date == date(2020, 4, 1)
        assert stint.separation_status == "dropped_voluntary"

    async def test_separation_closes_the_open_stint(self, db_session):
        org = await _org(db_session)
        member = await _user(db_session, org, hire_date=date(2015, 4, 1))
        db_session.add(
            MemberServicePeriod(
                organization_id=org.id, user_id=member.id, start_date=date(2022, 1, 1)
            )
        )
        await db_session.flush()

        await MemberServiceHistoryService(db_session).record_separation(
            member, UserStatus.DECEASED, date(2026, 1, 1), None
        )
        await db_session.flush()

        [stint] = await _stints(db_session, member)
        assert (stint.end_date, stint.separation_status) == (
            date(2026, 1, 1),
            "deceased",
        )

    async def test_an_officer_dated_separation_before_the_stint_is_refused(
        self, db_session
    ):
        org = await _org(db_session)
        member = await _user(db_session, org, hire_date=date(2015, 4, 1))
        db_session.add(
            MemberServicePeriod(
                organization_id=org.id, user_id=member.id, start_date=date(2022, 1, 1)
            )
        )
        await db_session.flush()
        svc = MemberServiceHistoryService(db_session)

        with pytest.raises(ValueError, match="current service began"):
            await svc.record_separation(
                member,
                UserStatus.DECEASED,
                date(2021, 12, 31),
                None,
                officer_dated=True,
            )
        [stint] = await _stints(db_session, member)
        assert stint.end_date is None

    async def test_an_officer_dated_separation_before_hire_is_refused(self, db_session):
        org = await _org(db_session)
        member = await _user(db_session, org, hire_date=date(2015, 4, 1))

        with pytest.raises(ValueError, match="hire date"):
            await MemberServiceHistoryService(db_session).record_separation(
                member,
                UserStatus.DROPPED_VOLUNTARY,
                date(2015, 3, 31),
                None,
                officer_dated=True,
            )
        assert await _stints(db_session, member) == []

    async def test_a_default_date_before_the_stint_is_still_clamped(self, db_session):
        org = await _org(db_session)
        member = await _user(db_session, org, hire_date=date(2015, 4, 1))
        db_session.add(
            MemberServicePeriod(
                organization_id=org.id, user_id=member.id, start_date=date(2022, 1, 1)
            )
        )
        await db_session.flush()

        await MemberServiceHistoryService(db_session).record_separation(
            member, UserStatus.DECEASED, date(2021, 12, 31), None
        )
        await db_session.flush()

        [stint] = await _stints(db_session, member)
        assert stint.end_date == date(2022, 1, 1)

    async def test_rejoin_continuing_keeps_earlier_service(self, db_session):
        org = await _org(db_session)
        member = await _user(
            db_session,
            org,
            hire_date=date(2015, 9, 24),
            status=UserStatus.ARCHIVED,
            status_changed_at=datetime(2021, 1, 1, tzinfo=timezone.utc),
        )
        svc = MemberServiceHistoryService(db_session)

        await svc.record_rejoin(
            member,
            date(2024, 9, 24),
            RejoinServiceCredit.CONTINUE,
            None,
            previous_service_end=date(2020, 9, 24),
            today=TODAY,
        )
        await db_session.flush()

        prior, current = await _stints(db_session, member)
        assert (prior.start_date, prior.end_date) == (None, date(2020, 9, 24))
        assert prior.counts_toward_service is True
        assert (current.start_date, current.end_date) == (date(2024, 9, 24), None)
        summary = summarize(member, [prior, current], TODAY, tz=timezone.utc)
        assert summary.credited_years == 7

    async def test_rejoin_reads_the_stints_as_they_stand_now(
        self, db_session, monkeypatch
    ):
        # The "no open stint" check decides whether to write one, so it must
        # not answer from a snapshot taken before another return committed.
        member = await _user(db_session, await _org(db_session))
        svc = MemberServiceHistoryService(db_session)
        locked = []
        read = svc.list_periods

        async def spy(organization_id, user_id, *, for_update=False):
            locked.append(for_update)
            return await read(organization_id, user_id, for_update=for_update)

        monkeypatch.setattr(svc, "list_periods", spy)
        await svc.record_rejoin(
            member, date(2024, 1, 1), RejoinServiceCredit.CONTINUE, None, today=TODAY
        )
        assert locked == [True]

    async def test_rejoin_restarting_keeps_earlier_service_as_prior(self, db_session):
        org = await _org(db_session)
        member = await _user(
            db_session,
            org,
            hire_date=date(2015, 9, 24),
            status=UserStatus.DROPPED_VOLUNTARY,
            status_changed_at=datetime(2020, 9, 24, tzinfo=timezone.utc),
        )

        await MemberServiceHistoryService(db_session).record_rejoin(
            member, date(2024, 9, 24), RejoinServiceCredit.RESTART, None, today=TODAY
        )
        await db_session.flush()

        prior, current = await _stints(db_session, member)
        assert prior.counts_toward_service is False
        assert prior.separation_status == "dropped_voluntary"
        summary = summarize(member, [prior, current], TODAY, tz=timezone.utc)
        assert summary.credited_years == 2
        assert summary.prior_days == (date(2020, 9, 24) - date(2015, 9, 24)).days + 1

    @pytest.mark.parametrize(
        ("standing", "credit", "returning_as", "expected"),
        [
            ("life", "restart", UserStatus.ACTIVE, "regular"),
            ("life", "restart", UserStatus.PROBATIONARY, "probationary"),
            ("life", "continue", UserStatus.ACTIVE, "life"),
            # A department's own tier that counts as Life is Life here too.
            ("golden", "restart", UserStatus.ACTIVE, "regular"),
            ("senior", "restart", UserStatus.ACTIVE, "senior"),
        ],
    )
    async def test_restarting_at_zero_removes_life(
        self, db_session, standing, credit, returning_as, expected
    ):
        org = await _org(
            db_session,
            {
                "membership_tiers": {
                    "tiers": [
                        {"id": "senior", "name": "Senior", "ranks_as": "regular"},
                        {"id": "golden", "name": "Golden", "ranks_as": "life"},
                    ]
                }
            },
        )
        member = await _user(
            db_session,
            org,
            hire_date=date(1995, 9, 24),
            status=UserStatus.DROPPED_VOLUNTARY,
            status_changed_at=datetime(2020, 9, 24, tzinfo=timezone.utc),
            member_class="administrative",
            member_status=standing,
        )

        await MemberServiceHistoryService(db_session).record_rejoin(
            member,
            date(2024, 9, 24),
            RejoinServiceCredit(credit),
            None,
            today=TODAY,
            returning_as=returning_as,
        )
        member.status = returning_as
        await db_session.flush()

        await db_session.refresh(member)
        assert member.member_status == expected
        assert member.member_class == "administrative"
        # The flush must not turn a probationary return into an active one.
        assert member.status == returning_as

    async def test_restarting_does_not_guess_an_unset_class(self, db_session):
        org = await _org(
            db_session,
            {
                "membership_tiers": {
                    "tiers": [{"id": "golden", "name": "Golden", "ranks_as": "life"}]
                }
            },
        )
        member = await _user(
            db_session,
            org,
            hire_date=date(1995, 9, 24),
            status=UserStatus.DECEASED,
            status_changed_at=datetime(2020, 9, 24, tzinfo=timezone.utc),
        )
        await db_session.execute(
            User.__table__.update()
            .where(User.id == member.id)
            .values(member_class=None, member_status="golden", membership_type="golden")
        )
        await db_session.refresh(member)

        with pytest.raises(ValueError, match="member class has not been set"):
            await MemberServiceHistoryService(db_session).record_rejoin(
                member,
                date(2024, 9, 24),
                RejoinServiceCredit.RESTART,
                None,
                today=TODAY,
            )

    async def test_rejoin_uses_the_department_default(self, db_session):
        org = await _org(
            db_session, {"membership_tiers": {"rejoin_service_credit": "restart"}}
        )
        member = await _user(
            db_session,
            org,
            hire_date=date(2015, 1, 1),
            status=UserStatus.DECEASED,
            status_changed_at=datetime(2020, 1, 1, tzinfo=timezone.utc),
        )

        await MemberServiceHistoryService(db_session).record_rejoin(
            member, date(2024, 1, 1), None, None, today=TODAY
        )
        await db_session.flush()

        prior, _current = await _stints(db_session, member)
        assert prior.counts_toward_service is False

    @pytest.mark.parametrize(
        ("rejoin", "previous_end", "message"),
        [
            (date(2019, 1, 1), None, "must be after"),
            (date(2020, 1, 1), None, "must be after"),
            (TODAY + timedelta(days=1), None, "cannot be in the future"),
            (date(2024, 1, 1), date(2014, 1, 1), "before the member's hire date"),
        ],
    )
    async def test_rejoin_refuses_an_impossible_date(
        self, db_session, rejoin, previous_end, message
    ):
        org = await _org(db_session)
        member = await _user(
            db_session,
            org,
            hire_date=date(2015, 1, 1),
            status=UserStatus.DECEASED,
            status_changed_at=datetime(2020, 1, 1, tzinfo=timezone.utc),
        )
        with pytest.raises(ValueError, match=message):
            await MemberServiceHistoryService(db_session).record_rejoin(
                member,
                rejoin,
                RejoinServiceCredit.CONTINUE,
                None,
                previous_service_end=previous_end,
                today=TODAY,
            )

    async def test_a_rejoin_with_nothing_on_file_sets_the_hire_date(self, db_session):
        org = await _org(db_session)
        member = await _user(
            db_session, org, hire_date=None, status=UserStatus.DECEASED
        )

        await MemberServiceHistoryService(db_session).record_rejoin(
            member, date(2024, 9, 24), RejoinServiceCredit.CONTINUE, None, today=TODAY
        )
        await db_session.flush()

        assert member.hire_date == date(2024, 9, 24)
        [stint] = await _stints(db_session, member)
        assert (stint.start_date, stint.end_date) == (None, None)

    async def test_rejoin_refuses_while_a_stint_is_still_open(self, db_session):
        org = await _org(db_session)
        member = await _user(
            db_session, org, hire_date=date(2015, 1, 1), status=UserStatus.DECEASED
        )
        db_session.add(
            MemberServicePeriod(
                organization_id=org.id, user_id=member.id, start_date=date(2015, 1, 1)
            )
        )
        await db_session.flush()

        with pytest.raises(ValueError, match="no end date"):
            await MemberServiceHistoryService(db_session).record_rejoin(
                member, date(2024, 1, 1), RejoinServiceCredit.CONTINUE, None
            )

    async def test_another_organizations_stints_are_invisible(self, db_session):
        org = await _org(db_session)
        other = await _org(db_session)
        member = await _user(db_session, org, hire_date=date(2015, 1, 1))
        db_session.add(
            MemberServicePeriod(
                organization_id=other.id,
                user_id=member.id,
                start_date=date(2015, 1, 1),
            )
        )
        await db_session.flush()

        svc = MemberServiceHistoryService(db_session)
        assert await svc.list_periods(org.id, member.id) == []
        assert await svc.periods_by_user(org.id, [member.id]) == {}


@pytest.mark.integration
class TestReplacePeriods:
    async def test_corrects_the_implicit_stint_and_adds_earlier_service(
        self, db_session
    ):
        # The case per-row edits could not handle: a member who never had a
        # recorded stint, whose hire date covers time they were away.
        org = await _org(db_session)
        member = await _user(db_session, org, hire_date=date(2010, 1, 1))
        svc = MemberServiceHistoryService(db_session)

        await svc.replace_periods(
            member,
            [
                {
                    "start_date": None,
                    "end_date": date(2015, 1, 1),
                    "separation_status": "dropped_voluntary",
                },
                {"start_date": date(2020, 1, 1), "end_date": None},
            ],
            None,
            today=TODAY,
        )
        await db_session.flush()

        stints = await _stints(db_session, member)
        assert [(s.start_date, s.end_date) for s in stints] == [
            (None, date(2015, 1, 1)),
            (date(2020, 1, 1), None),
        ]

    async def test_updates_by_id_and_deletes_what_is_left_out(self, db_session):
        org = await _org(db_session)
        member = await _user(db_session, org, hire_date=date(2010, 1, 1))
        keep = MemberServicePeriod(
            organization_id=org.id, user_id=member.id, start_date=date(2018, 1, 1)
        )
        drop = MemberServicePeriod(
            organization_id=org.id,
            user_id=member.id,
            start_date=date(2011, 1, 1),
            end_date=date(2012, 1, 1),
        )
        db_session.add_all([keep, drop])
        await db_session.flush()

        await MemberServiceHistoryService(db_session).replace_periods(
            member,
            [{"id": keep.id, "start_date": date(2017, 6, 1), "notes": "Corrected"}],
            None,
            today=TODAY,
        )
        await db_session.flush()

        [stint] = await _stints(db_session, member)
        # The one stint left is the first, so its start is the hire date.
        assert (stint.id, stint.start_date, stint.notes) == (
            keep.id,
            None,
            "Corrected",
        )
        assert member.hire_date == date(2017, 6, 1)

    async def test_earlier_service_moves_the_hire_date_back(self, db_session):
        # The stint that began on the old hire date keeps that date rather
        # than following the hire date to the new first stint.
        org = await _org(db_session)
        member = await _user(db_session, org, hire_date=date(2010, 1, 1))

        await MemberServiceHistoryService(db_session).replace_periods(
            member,
            [
                {"start_date": None, "end_date": None},
                {"start_date": date(1998, 5, 1), "end_date": date(2004, 5, 1)},
            ],
            None,
            today=TODAY,
        )
        await db_session.flush()

        assert member.hire_date == date(1998, 5, 1)
        assert [
            (s.start_date, s.end_date) for s in await _stints(db_session, member)
        ] == [(None, date(2004, 5, 1)), (date(2010, 1, 1), None)]

    async def test_a_first_stint_sets_a_missing_hire_date(self, db_session):
        org = await _org(db_session)
        member = await _user(db_session, org, hire_date=None)

        await MemberServiceHistoryService(db_session).replace_periods(
            member, [{"start_date": date(2012, 3, 4)}], None, today=TODAY
        )
        await db_session.flush()

        assert member.hire_date == date(2012, 3, 4)
        [stint] = await _stints(db_session, member)
        assert stint.start_date is None

    async def test_an_empty_list_keeps_the_hire_date(self, db_session):
        org = await _org(db_session)
        member = await _user(db_session, org, hire_date=date(2010, 1, 1))

        await MemberServiceHistoryService(db_session).replace_periods(
            member, [], None, today=TODAY
        )

        assert member.hire_date == date(2010, 1, 1)

    async def test_an_invalid_list_changes_nothing(self, db_session):
        org = await _org(db_session)
        member = await _user(db_session, org, hire_date=date(2010, 1, 1))
        await db_session.flush()

        with pytest.raises(ValueError, match="overlap"):
            await MemberServiceHistoryService(db_session).replace_periods(
                member,
                [
                    {"start_date": date(2011, 1, 1), "end_date": date(2016, 1, 1)},
                    {"start_date": date(2015, 1, 1)},
                ],
                None,
                today=TODAY,
            )
        await db_session.flush()
        assert await _stints(db_session, member) == []

    async def test_refuses_an_id_from_another_member(self, db_session):
        org = await _org(db_session)
        member = await _user(db_session, org, hire_date=date(2010, 1, 1))
        someone_else = await _user(db_session, org, hire_date=date(2010, 1, 1))
        theirs = MemberServicePeriod(
            organization_id=org.id, user_id=someone_else.id, start_date=date(2012, 1, 1)
        )
        db_session.add(theirs)
        await db_session.flush()

        with pytest.raises(ValueError, match="does not exist"):
            await MemberServiceHistoryService(db_session).replace_periods(
                member, [{"id": theirs.id, "start_date": date(2013, 1, 1)}], None
            )

    async def test_a_list_loaded_before_earlier_service_was_added_is_refused(
        self, db_session
    ):
        """The stint it calls the first no longer is, and starting it on the
        hire date would credit the years between the two."""
        org = await _org(db_session)
        member = await _user(db_session, org, hire_date=date(2010, 1, 1))
        svc = MemberServiceHistoryService(db_session)
        [only] = await svc.replace_periods(member, [{}], None, today=TODAY)
        await db_session.flush()
        await svc.replace_periods(
            member,
            [
                {"start_date": date(2000, 1, 1), "end_date": date(2003, 1, 1)},
                {"id": only.id, "start_date": date(2010, 1, 1)},
            ],
            None,
            today=TODAY,
        )
        await db_session.flush()

        for stale in ({"id": only.id, "notes": "x"}, {"notes": "x"}):
            with pytest.raises(ValueError, match="changed after you opened it"):
                await svc.replace_periods(member, [stale], None, today=TODAY)

    async def test_a_second_correction_of_the_first_start_is_refused(self, db_session):
        """The start is the member's hire date, which the revision leaves out,
        so the second officer's date replaced the first's without a word."""
        org = await _org(db_session)
        member = await _user(db_session, org, hire_date=date(2010, 1, 1))
        svc = MemberServiceHistoryService(db_session)
        [only] = await svc.replace_periods(member, [{}], None, today=TODAY)
        await db_session.flush()
        read = {
            "revision": history_revision([only]),
            "hire_date_read": date(2010, 1, 1),
            "today": TODAY,
        }

        await svc.replace_periods(
            member, [{"id": only.id, "start_date": date(2010, 2, 1)}], None, **read
        )
        await db_session.flush()
        with pytest.raises(ValueError, match="changed after you opened it"):
            await svc.replace_periods(
                member, [{"id": only.id, "start_date": date(2010, 3, 1)}], None, **read
            )

    async def test_an_untouched_first_start_follows_a_corrected_hire_date(
        self, db_session
    ):
        org = await _org(db_session)
        member = await _user(db_session, org, hire_date=date(2010, 1, 1))
        svc = MemberServiceHistoryService(db_session)
        [only] = await svc.replace_periods(member, [{}], None, today=TODAY)
        await db_session.flush()
        member.hire_date = date(2010, 2, 1)

        await svc.replace_periods(
            member,
            [{"id": only.id, "notes": "Joined as a cadet"}],
            None,
            today=TODAY,
            revision=history_revision([only]),
            hire_date_read=date(2010, 1, 1),
        )

        assert (member.hire_date, only.notes) == (
            date(2010, 2, 1),
            "Joined as a cadet",
        )


def _caller(org, user_id=None, username="officer"):
    # An administrator, with positions and a rank as the loaded current user
    # has them: status changes check the caller holds every permission the
    # member does.
    return SimpleNamespace(
        id=user_id or str(uuid.uuid4()),
        organization_id=org.id,
        username=username,
        rank=None,
        positions=[SimpleNamespace(permissions=["*"])],
    )


@pytest.mark.integration
class TestEndpoints:
    async def test_a_member_reads_their_own_history(self, db_session, monkeypatch):
        from app.api.v1.endpoints import member_service_history as ep

        org = await _org(db_session)
        member = await _user(db_session, org, hire_date=date(2016, 1, 1))
        monkeypatch.setattr(ep, "user_has_permission", lambda *_: False)

        result = await ep.get_service_history(
            member.id, db=db_session, current_user=_caller(org, member.id)
        )

        assert result.hire_date == date(2016, 1, 1)
        assert result.is_recorded is False
        assert result.default_rejoin_credit == RejoinServiceCredit.CONTINUE
        assert result.periods[0].start_is_hire_date is True

    async def test_a_colleague_without_members_manage_is_refused(
        self, db_session, monkeypatch
    ):
        from app.api.v1.endpoints import member_service_history as ep

        org = await _org(db_session)
        member = await _user(db_session, org, hire_date=date(2016, 1, 1))
        monkeypatch.setattr(ep, "user_has_permission", lambda *_: False)

        with pytest.raises(HTTPException) as exc:
            await ep.get_service_history(
                member.id, db=db_session, current_user=_caller(org)
            )
        assert exc.value.status_code == 403

    async def test_another_organizations_member_is_not_found(
        self, db_session, monkeypatch
    ):
        from app.api.v1.endpoints import member_service_history as ep

        org = await _org(db_session)
        other = await _org(db_session)
        outsider = await _user(db_session, other, hire_date=date(2016, 1, 1))
        monkeypatch.setattr(ep, "user_has_permission", lambda *_: True)

        with pytest.raises(HTTPException) as exc:
            await ep.get_service_history(
                outsider.id, db=db_session, current_user=_caller(org)
            )
        assert exc.value.status_code == 404
        with pytest.raises(HTTPException) as exc:
            await ep.replace_service_periods(
                outsider.id,
                ServiceHistoryReplace(periods=[], revision="", hire_date=None),
                db=db_session,
                current_user=_caller(org),
            )
        assert exc.value.status_code == 404

    async def test_replace_saves_and_reports_the_new_totals(self, db_session):
        from app.api.v1.endpoints import member_service_history as ep

        org = await _org(db_session)
        member = await _user(db_session, org, hire_date=date(2010, 1, 1))
        officer = await _user(db_session, org, hire_date=date(2000, 1, 1))

        result = await ep.replace_service_periods(
            member.id,
            ServiceHistoryReplace(
                periods=[
                    ServicePeriodItem(
                        start_date=None,
                        end_date=date(2015, 1, 1),
                        separation_status="deceased",
                        counts_toward_service=False,
                        notes="  ",
                    ),
                    ServicePeriodItem(start_date=date(2020, 1, 1)),
                ],
                revision=history_revision([]),
                hire_date=date(2010, 1, 1),
            ),
            db=db_session,
            current_user=_caller(org, officer.id),
        )

        assert result.is_recorded is True
        assert result.prior_days == (date(2015, 1, 1) - date(2010, 1, 1)).days + 1
        assert result.periods[0].separation_status == "deceased"
        assert result.periods[0].notes is None

    async def test_replace_reports_a_bad_list_as_400(self, db_session):
        from app.api.v1.endpoints import member_service_history as ep

        org = await _org(db_session)
        member = await _user(db_session, org, hire_date=date(2010, 1, 1))

        with pytest.raises(HTTPException) as exc:
            await ep.replace_service_periods(
                member.id,
                ServiceHistoryReplace(
                    periods=[ServicePeriodItem(start_date=date(2011, 1, 1))] * 2,
                    revision=history_revision([]),
                    hire_date=date(2010, 1, 1),
                ),
                db=db_session,
                current_user=_caller(org),
            )
        assert exc.value.status_code == 400

    async def test_a_history_changed_since_it_was_read_is_not_replaced(
        self, db_session
    ):
        """The first officer moves the start of the one stint they were shown;
        a second has recorded an earlier stint meanwhile."""
        from app.api.v1.endpoints import member_service_history as ep

        org = await _org(db_session)
        member = await _user(db_session, org, hire_date=date(2010, 1, 1))
        account = await _user(db_session, org, hire_date=date(2000, 1, 1))
        officer = _caller(org, account.id)

        async def save(revision, *periods):
            return await ep.replace_service_periods(
                member.id,
                ServiceHistoryReplace(
                    periods=list(periods),
                    revision=revision,
                    hire_date=date(2010, 1, 1),
                ),
                db=db_session,
                current_user=officer,
            )

        first = await save(
            history_revision([]), ServicePeriodItem(start_date=date(2010, 1, 1))
        )
        stint = first.periods[0].id
        await save(
            first.revision,
            ServicePeriodItem(start_date=date(2000, 1, 1), end_date=date(2003, 1, 1)),
            ServicePeriodItem(id=stint, start_date=date(2010, 1, 1)),
        )
        with pytest.raises(HTTPException) as exc:
            await save(
                first.revision,
                ServicePeriodItem(id=stint, start_date=date(2011, 1, 1)),
            )
        assert exc.value.detail == STALE_HISTORY_MESSAGE
        assert member.hire_date == date(2000, 1, 1)


@pytest.mark.integration
class TestStatusChangeWritesStints:
    """The status endpoint is where stints come from; drive it end to end."""

    async def test_drop_then_reinstate_restarting(self, db_session):
        from app.api.v1.endpoints.member_status import (
            MemberStatusChangeRequest,
            change_member_status,
        )

        org = await _org(db_session)
        officer = await _user(db_session, org, hire_date=date(2000, 1, 1))
        member = await _user(
            db_session, org, hire_date=date(2012, 1, 1), member_status="life"
        )
        caller = _caller(org, officer.id)
        # Drop and rejoin are dated on the department's calendar.
        today = org_today(org)

        await change_member_status(
            member.id,
            MemberStatusChangeRequest(
                new_status="dropped_voluntary", send_property_return_email=False
            ),
            BackgroundTasks(),
            db=db_session,
            current_user=caller,
        )
        [closed] = await _stints(db_session, member)
        assert (closed.end_date, closed.separation_status) == (
            today,
            "dropped_voluntary",
        )

        with pytest.raises(HTTPException) as exc:
            await change_member_status(
                member.id,
                MemberStatusChangeRequest(new_status="active", rejoin_date=today),
                BackgroundTasks(),
                db=db_session,
                current_user=caller,
            )
        assert exc.value.status_code == 400
        assert "must be after" in exc.value.detail
        await db_session.refresh(member)
        assert member.status == UserStatus.DROPPED_VOLUNTARY

        # Back-date the drop so a rejoin today is after it.
        closed.end_date = today - timedelta(days=30)
        await db_session.flush()
        await change_member_status(
            member.id,
            MemberStatusChangeRequest(
                new_status="active", service_credit=RejoinServiceCredit.RESTART
            ),
            BackgroundTasks(),
            db=db_session,
            current_user=caller,
        )

        prior, current = await _stints(db_session, member)
        assert prior.counts_toward_service is False
        assert (current.start_date, current.end_date) == (today, None)
        await db_session.refresh(member)
        assert member.status == UserStatus.ACTIVE
        assert member.member_status == "regular"
        logged = [
            r.event_data
            for r in await db_session.scalars(
                select(AuditLog).where(AuditLog.event_type == "member_status_changed")
            )
            if r.event_data["target_user_id"] == str(member.id)
            and r.event_data["new_status"] == "active"
        ]
        assert [
            (e["previous_membership_status"], e["new_membership_status"])
            for e in logged
        ] == [("life", "regular")]

    async def test_a_back_dated_retirement_closes_the_stint_on_that_date(
        self, db_session
    ):
        from app.api.v1.endpoints.member_status import (
            MemberStatusChangeRequest,
            change_member_status,
        )

        org = await _org(db_session)
        officer = await _user(db_session, org, hire_date=date(2000, 1, 1))
        member = await _user(db_session, org, hire_date=date(2012, 1, 1))
        left_on = org_today(org) - timedelta(days=21)
        before = datetime.now(timezone.utc)

        result = await change_member_status(
            member.id,
            MemberStatusChangeRequest(new_status="deceased", separation_date=left_on),
            BackgroundTasks(),
            db=db_session,
            current_user=_caller(org, officer.id),
        )

        assert result.new_status == "deceased"
        [closed] = await _stints(db_session, member)
        assert (closed.end_date, closed.separation_status) == (left_on, "deceased")
        # The change itself is still dated now, so the undo-drop window and
        # property-return reminders count from when the officer acted.
        await db_session.refresh(member)
        changed = member.status_changed_at
        if changed.tzinfo is None:
            changed = changed.replace(tzinfo=timezone.utc)
        assert changed >= before.replace(microsecond=0)

    async def test_a_back_dated_drop_dates_its_return_letter_from_there(
        self, db_session, monkeypatch
    ):
        from app.api.v1.endpoints.member_status import (
            MemberStatusChangeRequest,
            change_member_status,
        )
        from app.services.departure_clearance_service import (
            DepartureClearanceService,
        )
        from app.services.property_return_service import PropertyReturnService

        letter, clearance = {}, {}

        async def write_letter(_self, **kwargs):
            letter.update(kwargs)
            report = {
                "member_name": "Test",
                "drop_type_display": "Voluntary Separation",
                "item_count": 0,
                "total_value": 0,
                "return_deadline": "",
            }
            return report, "<p></p>"

        async def open_clearance(_self, **kwargs):
            clearance.update(kwargs)
            return None, "not under test"

        # The letter and the clearance are what this is about; the document
        # store and the email are stubbed out of the way.
        monkeypatch.setattr(PropertyReturnService, "generate_report", write_letter)
        monkeypatch.setattr(
            PropertyReturnService, "save_as_document", AsyncMock(return_value=None)
        )
        monkeypatch.setattr(
            DepartureClearanceService, "initiate_clearance", open_clearance
        )
        org = await _org(db_session)
        officer = await _user(db_session, org, hire_date=date(2000, 1, 1))
        member = await _user(db_session, org, hire_date=date(2012, 1, 1))
        left_on = org_today(org) - timedelta(days=21)
        before = datetime.now(timezone.utc)

        await change_member_status(
            member.id,
            MemberStatusChangeRequest(
                new_status="dropped_voluntary",
                separation_date=left_on,
                return_deadline_days=30,
                send_property_return_email=False,
            ),
            BackgroundTasks(),
            db=db_session,
            current_user=_caller(org, officer.id),
        )

        assert letter["effective_date"] == left_on
        assert letter["return_deadline_days"] == 30
        # The clearance's deadline runs from the same day: 21 days back, at
        # the time of the drop (the org is on UTC, so the day is the date).
        counted_from = clearance["counted_from"]
        assert counted_from.date() == left_on
        assert before - timedelta(days=21) <= counted_from
        assert clearance["return_deadline_days"] == 30

    async def test_a_future_effective_date_is_refused(self, db_session):
        from app.api.v1.endpoints.member_status import (
            MemberStatusChangeRequest,
            change_member_status,
        )

        org = await _org(db_session)
        officer = await _user(db_session, org, hire_date=date(2000, 1, 1))
        member = await _user(db_session, org, hire_date=date(2012, 1, 1))

        with pytest.raises(HTTPException) as exc:
            await change_member_status(
                member.id,
                MemberStatusChangeRequest(
                    new_status="deceased",
                    separation_date=org_today(org) + timedelta(days=1),
                ),
                BackgroundTasks(),
                db=db_session,
                current_user=_caller(org, officer.id),
            )
        assert exc.value.status_code == 400
        assert "future" in exc.value.detail
        assert await _stints(db_session, member) == []
        await db_session.refresh(member)
        assert member.status == UserStatus.ACTIVE

    async def test_an_effective_date_before_hire_is_refused(self, db_session):
        from app.api.v1.endpoints.member_status import (
            MemberStatusChangeRequest,
            change_member_status,
        )

        org = await _org(db_session)
        officer = await _user(db_session, org, hire_date=date(2000, 1, 1))
        member = await _user(db_session, org, hire_date=date(2012, 1, 1))

        with pytest.raises(HTTPException) as exc:
            await change_member_status(
                member.id,
                MemberStatusChangeRequest(
                    new_status="deceased", separation_date=date(2011, 12, 31)
                ),
                BackgroundTasks(),
                db=db_session,
                current_user=_caller(org, officer.id),
            )
        assert exc.value.status_code == 400
        assert "hire date" in exc.value.detail
        await db_session.refresh(member)
        assert member.status == UserStatus.ACTIVE

    async def test_an_effective_date_is_ignored_within_membership(self, db_session):
        from app.api.v1.endpoints.member_status import (
            MemberStatusChangeRequest,
            change_member_status,
        )

        org = await _org(db_session)
        officer = await _user(db_session, org, hire_date=date(2000, 1, 1))
        member = await _user(db_session, org, hire_date=date(2012, 1, 1))

        await change_member_status(
            member.id,
            MemberStatusChangeRequest(
                new_status="suspended",
                separation_date=org_today(org) + timedelta(days=5),
            ),
            BackgroundTasks(),
            db=db_session,
            current_user=_caller(org, officer.id),
        )
        assert await _stints(db_session, member) == []

    async def test_a_change_within_membership_writes_nothing(self, db_session):
        from app.api.v1.endpoints.member_status import (
            MemberStatusChangeRequest,
            change_member_status,
        )

        org = await _org(db_session)
        officer = await _user(db_session, org, hire_date=date(2000, 1, 1))
        member = await _user(db_session, org, hire_date=date(2012, 1, 1))

        await change_member_status(
            member.id,
            MemberStatusChangeRequest(new_status="suspended"),
            BackgroundTasks(),
            db=db_session,
            current_user=_caller(org, officer.id),
        )
        assert await _stints(db_session, member) == []


@pytest.mark.integration
class TestHireDateEdit:
    """A stint with a NULL start begins on the hire date, so editing the hire
    date moves it -- and must not be able to move it past its end. Onto its
    end is a one-day stint, since the last day counts as served."""

    async def _edit(self, db, monkeypatch, officer, member, hire_date):
        from app.api.v1.endpoints import users as ep
        from app.schemas.user import UserUpdate

        monkeypatch.setattr(ep, "_has_permission", lambda *_: True)
        return await ep.update_user_profile(
            uuid.UUID(member.id),
            UserUpdate(hire_date=hire_date),
            db=db,
            current_user=officer,
            request=fake_request(),
        )

    async def _setup(self, db):
        org = await _org(db)
        officer = await _user(db, org, hire_date=date(2000, 1, 1))
        member = await _user(db, org, hire_date=date(2010, 1, 1))
        db.add_all(
            [
                MemberServicePeriod(
                    organization_id=org.id,
                    user_id=member.id,
                    start_date=None,
                    end_date=date(2014, 6, 30),
                    separation_status="deceased",
                ),
                MemberServicePeriod(
                    organization_id=org.id,
                    user_id=member.id,
                    start_date=date(2018, 1, 1),
                    end_date=None,
                ),
            ]
        )
        await db.flush()
        return officer, member

    @pytest.mark.parametrize(
        "new_hire", [date(2014, 7, 1), date(2016, 1, 1)], ids=["day-after", "later"]
    )
    async def test_moving_the_hire_date_past_the_first_stint_is_refused(
        self, db_session, monkeypatch, new_hire
    ):
        officer, member = await self._setup(db_session)

        with pytest.raises(RequestValidationError) as exc:
            await self._edit(db_session, monkeypatch, officer, member, new_hire)

        [error] = exc.value.errors()
        assert error["loc"] == ("body", "hire_date")
        assert "2014-06-30" in error["msg"]
        await db_session.refresh(member)
        assert member.hire_date == date(2010, 1, 1)

    async def test_clearing_the_hire_date_is_refused(self, db_session, monkeypatch):
        officer, member = await self._setup(db_session)

        with pytest.raises(RequestValidationError) as exc:
            await self._edit(db_session, monkeypatch, officer, member, None)

        [error] = exc.value.errors()
        assert error["loc"] == ("body", "hire_date")
        assert "cannot be cleared" in error["msg"]

    async def test_a_number_already_taken_is_refused_on_the_field(
        self, db_session, monkeypatch
    ):
        from app.api.v1.endpoints import users as ep
        from app.schemas.user import UserUpdate

        officer, member = await self._setup(db_session)
        officer.membership_number = "117"
        await db_session.flush()
        monkeypatch.setattr(ep, "_has_permission", lambda *_: True)

        with pytest.raises(RequestValidationError) as exc:
            await ep.update_user_profile(
                uuid.UUID(member.id),
                UserUpdate(membership_number="117"),
                db=db_session,
                current_user=officer,
                request=fake_request(),
            )
        [error] = exc.value.errors()
        assert error["loc"] == ("body", "membership_number")

    async def test_a_hire_date_on_the_stints_last_day_is_saved(
        self, db_session, monkeypatch
    ):
        officer, member = await self._setup(db_session)

        await self._edit(db_session, monkeypatch, officer, member, date(2014, 6, 30))

        await db_session.refresh(member)
        assert member.hire_date == date(2014, 6, 30)

    async def test_a_hire_date_inside_the_stint_is_saved(self, db_session, monkeypatch):
        officer, member = await self._setup(db_session)

        await self._edit(db_session, monkeypatch, officer, member, date(2011, 3, 1))

        await db_session.refresh(member)
        assert member.hire_date == date(2011, 3, 1)

    async def test_a_future_hire_date_is_refused_once_a_stint_is_recorded(
        self, db_session, monkeypatch
    ):
        org = await _org(db_session)
        officer = await _user(db_session, org, hire_date=date(2000, 1, 1))
        member = await _user(db_session, org, hire_date=date(2010, 1, 1))
        db_session.add(MemberServicePeriod(organization_id=org.id, user_id=member.id))
        await db_session.flush()
        tomorrow = org_today(org) + timedelta(days=1)

        with pytest.raises(RequestValidationError) as exc:
            await self._edit(db_session, monkeypatch, officer, member, tomorrow)

        [error] = exc.value.errors()
        assert error["loc"] == ("body", "hire_date")
        assert "cannot be in the future" in error["msg"]
        await db_session.refresh(member)
        assert member.hire_date == date(2010, 1, 1)

    async def test_someone_yet_to_join_can_have_a_future_hire_date(
        self, db_session, monkeypatch
    ):
        org = await _org(db_session)
        officer = await _user(db_session, org, hire_date=date(2000, 1, 1))
        member = await _user(db_session, org)
        tomorrow = org_today(org) + timedelta(days=1)

        await self._edit(db_session, monkeypatch, officer, member, tomorrow)

        await db_session.refresh(member)
        assert member.hire_date == tomorrow

    async def test_the_check_reads_stints_saved_while_it_waited(self, db_session):
        """Two connections are needed to race it, so assert the mechanism: a
        plain read answers from before the member's row was locked."""
        _, member = await self._setup(db_session)
        statements: list[str] = []

        def record(_conn, _cursor, statement, *_):
            statements.append(" ".join(statement.split()))

        engine = db_session.bind.sync_engine
        event.listen(engine, "before_cursor_execute", record)
        try:
            await MemberServiceHistoryService(db_session).check_hire_date_change(
                member, date(2011, 3, 1), today=TODAY
            )
        finally:
            event.remove(engine, "before_cursor_execute", record)

        [stint_read] = [s for s in statements if "FROM member_service_periods" in s]
        assert stint_read.endswith("FOR UPDATE")


@pytest.mark.unit
def test_rejoin_options_are_optional():
    assert RejoinServiceOptions().model_dump() == {
        "service_credit": None,
        "rejoin_date": None,
        "previous_service_end": None,
    }


@pytest.mark.unit
class TestRejoinSetting:
    def test_defaults_to_continue_and_stores_as_plain_text(self):
        import json

        from app.schemas.organization import MembershipTierSettings

        dumped = MembershipTierSettings().model_dump()
        assert dumped["rejoin_service_credit"] == "continue"
        # Stored in the organization's JSON settings column.
        assert json.loads(json.dumps(dumped))["rejoin_service_credit"] == "continue"

    def test_rejects_an_unknown_choice(self):
        from pydantic import ValidationError

        from app.schemas.organization import MembershipTierSettings

        with pytest.raises(ValidationError):
            MembershipTierSettings.model_validate({"rejoin_service_credit": "bridge"})
