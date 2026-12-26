"""One schedule bills each member once per period (owner decision 2026-12-23)."""

from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from types import SimpleNamespace
from zoneinfo import ZoneInfo

import pytest
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError

from app.models.finance import DuesFrequency, DuesStatus, MemberDues
from app.models.user import Organization
from app.services.dues_periods import (
    months_after,
    offered_periods,
    period_key,
    period_label,
    suggested_period,
)
from tests.test_dues_terms_and_reminders import (  # noqa: F401 (dept is a fixture)
    _legacy_schedule,
    _owed,
    dept,
)
from tests.test_finance_approver_enforcement import _client

NY = ZoneInfo("America/New_York")


def _quarterly(due=datetime(2027, 1, 31, 5, 0), frequency="quarterly"):
    # Naive, as MySQL hands it back: midnight on 31 January in New York.
    return SimpleNamespace(due_date=due, frequency=frequency)


def _keys(periods):
    return [p.key for p in periods]


@pytest.mark.unit
class TestPeriods:
    @pytest.mark.parametrize(
        ("frequency", "key", "label"),
        [
            ("annual", "2027", "2027"),
            ("semi_annual", "2027-H2", "Second half of 2027"),
            ("quarterly", "2027-Q3", "Quarter 3 of 2027"),
            ("monthly", "2027-07", "July 2027"),
        ],
    )
    def test_a_period_is_named_by_where_its_due_day_falls(self, frequency, key, label):
        assert period_key(date(2027, 7, 1), frequency) == key
        assert period_label(date(2027, 7, 1), frequency) == label

    def test_a_month_end_due_day_returns_after_a_short_month(self):
        assert months_after(date(2027, 1, 31), 1) == date(2027, 2, 28)
        assert months_after(date(2027, 1, 31), 2) == date(2027, 3, 31)
        assert months_after(date(2027, 11, 30), 3) == date(2028, 2, 29)

    def test_each_period_falls_due_on_the_departments_midnight(self):
        periods = offered_periods(_quarterly(), {"2027-Q1"}, date(2027, 1, 5), NY)
        # 30 April in New York is on daylight time, an hour off January's.
        assert periods[1].due_date == datetime(2027, 4, 30, 4, 0, tzinfo=timezone.utc)

    def test_only_the_first_period_is_offered_before_any_billing(self):
        assert _keys(offered_periods(_quarterly(), [], date(2027, 1, 5), NY)) == [
            "2027-Q1"
        ]

    def test_the_period_after_the_last_billed_is_offered(self):
        periods = offered_periods(_quarterly(), {"2027-Q1"}, date(2027, 1, 5), NY)
        assert _keys(periods) == ["2027-Q1", "2027-Q2"]

    def test_a_missed_quarter_can_still_be_billed_or_passed_over(self):
        periods = offered_periods(_quarterly(), {"2027-Q1"}, date(2027, 9, 1), NY)
        assert _keys(periods) == ["2027-Q1", "2027-Q2", "2027-Q3", "2027-Q4"]

    def test_the_suggestion_is_the_period_being_collected(self):
        def suggest(billed, today):
            periods = offered_periods(_quarterly(), billed, today, NY)
            return suggested_period(periods, billed, today, NY).key

        # Nobody billed: the first, even when it is already past.
        assert suggest(set(), date(2027, 1, 5)) == "2027-Q1"
        assert suggest(set(), date(2027, 9, 1)) == "2027-Q1"
        # Billed and still open: the same one, for members who joined since.
        assert suggest({"2027-Q1"}, date(2027, 1, 31)) == "2027-Q1"
        assert suggest({"2027-Q1"}, date(2027, 2, 1)) == "2027-Q2"

    def test_a_date_in_the_wrong_century_does_not_run_away(self):
        schedule = _quarterly(datetime(1027, 1, 31, 5, 0), "monthly")
        assert len(offered_periods(schedule, [], date(2027, 1, 1), NY)) == 240


async def _billed(db, schedule_id):
    rows = (
        await db.scalars(
            select(MemberDues)
            .where(MemberDues.dues_schedule_id == schedule_id)
            .order_by(MemberDues.due_date)
        )
    ).all()
    return [(str(d.user_id), d.billing_period) for d in rows]


@pytest.mark.integration
class TestGeneration:
    async def _quarterly(self, db, dept, **kw):  # noqa: F811
        await db.execute(
            update(Organization)
            .where(Organization.id == dept.org_id)
            .values(timezone="America/New_York")
        )
        return await _legacy_schedule(
            db,
            dept,
            frequency=DuesFrequency.QUARTERLY,
            due_date=datetime(2027, 2, 1, 5, 0, tzinfo=timezone.utc),
            **kw,
        )

    async def test_a_schedule_bills_again_for_the_next_period(
        self, db_session, dept  # noqa: F811
    ):
        schedule = await self._quarterly(db_session, dept)
        generate = dept.service.generate_member_dues

        assert await generate(schedule.id, dept.org_id) == 3
        assert await generate(schedule.id, dept.org_id, "2027-Q2") == 3
        assert await generate(schedule.id, dept.org_id, "2027-Q2") == 0
        # With no period named it never moves on by itself.
        assert await generate(schedule.id, dept.org_id) == 0

        billed = await _billed(db_session, schedule.id)
        assert (
            sorted(period for _, period in billed) == ["2027-Q1"] * 3 + ["2027-Q2"] * 3
        )
        second = await db_session.scalar(
            select(MemberDues).where(MemberDues.billing_period == "2027-Q2").limit(1)
        )
        assert second.due_date.replace(tzinfo=timezone.utc) == datetime(
            2027, 5, 1, 4, 0, tzinfo=timezone.utc
        )

    async def test_a_period_far_ahead_is_refused(self, db_session, dept):  # noqa: F811
        schedule = await self._quarterly(db_session, dept)
        with pytest.raises(ValueError, match="not a period this schedule can bill"):
            await dept.service.generate_member_dues(schedule.id, dept.org_id, "2029-Q1")
        assert await _billed(db_session, schedule.id) == []

    async def test_moving_the_due_date_does_not_bill_the_period_again(
        self, db_session, dept  # noqa: F811
    ):
        schedule = await self._quarterly(db_session, dept)
        await dept.service.generate_member_dues(schedule.id, dept.org_id)
        await dept.service.update_dues_schedule(
            schedule.id,
            dept.org_id,
            due_date=datetime(2027, 3, 1, 5, 0, tzinfo=timezone.utc),
        )

        assert await dept.service.generate_member_dues(schedule.id, dept.org_id) == 0

    async def test_the_frequency_is_fixed_once_members_are_billed(
        self, db_session, dept  # noqa: F811
    ):
        # "2027" and "2027-Q1" are different periods, so a change would let
        # the same months be billed twice.
        schedule = await self._quarterly(db_session, dept)
        save = dept.service.update_dues_schedule
        await save(schedule.id, dept.org_id, frequency=DuesFrequency.MONTHLY)
        await save(schedule.id, dept.org_id, frequency=DuesFrequency.QUARTERLY)
        await dept.service.generate_member_dues(schedule.id, dept.org_id)

        with pytest.raises(ValueError, match="frequency cannot change"):
            await save(schedule.id, dept.org_id, frequency=DuesFrequency.ANNUAL)
        await save(
            schedule.id, dept.org_id, frequency=DuesFrequency.QUARTERLY, name="Same"
        )

    async def test_a_fiscal_year_ends_the_periods_offered(
        self, db_session, dept  # noqa: F811
    ):
        year = await dept.service.create_fiscal_year(
            dept.org_id,
            dept.treasurer.id,
            name="FY2027",
            start_date=datetime(2027, 1, 1, tzinfo=timezone.utc),
            end_date=datetime(2027, 6, 30, tzinfo=timezone.utc),
        )
        schedule = await self._quarterly(
            db_session,
            dept,
            fiscal_year_id=year.id,
            terms_effective_at=datetime.now(timezone.utc),
        )
        await dept.service.generate_member_dues(schedule.id, dept.org_id)
        await dept.service.generate_member_dues(schedule.id, dept.org_id, "2027-Q2")

        periods = await dept.service.dues_periods(schedule.id, dept.org_id)

        assert [p["key"] for p in periods] == ["2027-Q1", "2027-Q2"]
        with pytest.raises(ValueError, match="not a period"):
            await dept.service.generate_member_dues(schedule.id, dept.org_id, "2027-Q3")

    async def test_an_exemption_carries_into_the_next_period(
        self, db_session, dept  # noqa: F811
    ):
        schedule = await self._quarterly(db_session, dept)
        await dept.service.generate_member_dues(schedule.id, dept.org_id)
        first = await db_session.scalar(
            select(MemberDues).where(MemberDues.user_id == dept.life.id)
        )
        await dept.service.exempt_dues(
            first.id, dept.org_id, dept.treasurer.id, "Life member"
        )

        await dept.service.generate_member_dues(schedule.id, dept.org_id, "2027-Q2")
        assert dept.service.dues_generated_exempt == 1

        rows = {
            str(d.user_id): d
            for d in await db_session.scalars(
                select(MemberDues).where(MemberDues.billing_period == "2027-Q2")
            )
        }
        carried = rows[str(dept.life.id)]
        assert carried.status == DuesStatus.EXEMPT
        assert carried.waive_reason == "Life member"
        assert carried.waived_by == dept.treasurer.id
        assert carried.waived_at is not None
        assert rows[str(dept.regular.id)].status == DuesStatus.PENDING

        # Removed: the next period is owed again.
        await dept.service.unexempt_dues(carried.id, dept.org_id)
        await dept.service.generate_member_dues(schedule.id, dept.org_id, "2027-Q3")
        third = await db_session.scalar(
            select(MemberDues).where(
                MemberDues.user_id == dept.life.id,
                MemberDues.billing_period == "2027-Q3",
            )
        )
        assert third.status == DuesStatus.PENDING

    async def test_a_tier_with_no_dues_is_exempt_for_as_long_as_it_is_held(
        self, db_session, dept  # noqa: F811
    ):
        async def ladder(dues_exempt):
            await db_session.execute(
                update(Organization)
                .where(Organization.id == dept.org_id)
                .values(
                    settings={
                        "membership_tiers": {
                            "tiers": [
                                {"id": "active", "name": "Active"},
                                {
                                    "id": "life",
                                    "name": "Life Member",
                                    "benefits": {"dues_exempt": dues_exempt},
                                },
                            ]
                        }
                    }
                )
            )

        async def period(key):
            await dept.service.generate_member_dues(schedule.id, dept.org_id, key)
            rows = await db_session.scalars(
                select(MemberDues).where(MemberDues.billing_period == key)
            )
            return {str(d.user_id): d for d in rows}

        # Its terms are not in effect: the right is the member's, not the
        # schedule's.
        schedule = await self._quarterly(db_session, dept)
        await ladder(True)
        first = await period("2027-Q1")
        excused = first[str(dept.life.id)]
        assert excused.status == DuesStatus.EXEMPT
        assert excused.waive_reason == "No dues for the Life Member tier"
        assert excused.waived_by is None
        assert first[str(dept.regular.id)].status == DuesStatus.PENDING
        assert dept.service.dues_generated_exempt == 1

        # An exemption the tier gave does not outlast the tier's right.
        await ladder(False)
        second = await period("2027-Q2")
        assert second[str(dept.life.id)].status == DuesStatus.PENDING
        assert second[str(dept.life.id)].waive_reason is None

    async def test_an_officers_exemption_outlasts_a_tier_that_also_excused_them(
        self, db_session, dept  # noqa: F811
    ):
        async def life_pays_no_dues(value):
            tiers = [
                {"id": "active", "name": "Active"},
                {"id": "life", "name": "Life", "benefits": {"dues_exempt": value}},
            ]
            await db_session.execute(
                update(Organization)
                .where(Organization.id == dept.org_id)
                .values(settings={"membership_tiers": {"tiers": tiers}})
            )

        async def lifes_dues(key):
            await dept.service.generate_member_dues(schedule.id, dept.org_id, key)
            return await db_session.scalar(
                select(MemberDues).where(
                    MemberDues.billing_period == key,
                    MemberDues.user_id == dept.life.id,
                )
            )

        schedule = await self._quarterly(db_session, dept)
        first = await lifes_dues("2027-Q1")
        await dept.service.exempt_dues(
            first.id, dept.org_id, dept.treasurer.id, "Hardship"
        )
        await life_pays_no_dues(True)
        await lifes_dues("2027-Q2")
        await life_pays_no_dues(False)
        third = await lifes_dues("2027-Q3")

        assert third.status == DuesStatus.EXEMPT
        assert (third.waive_reason, third.waived_by) == ("Hardship", dept.treasurer.id)

    async def test_the_database_refuses_a_second_bill_for_a_period(
        self, db_session, dept  # noqa: F811
    ):
        schedule = await self._quarterly(db_session, dept)
        due = datetime.now(timezone.utc) + timedelta(days=5)
        await _owed(db_session, dept, schedule, dept.life, due_date=due)
        with pytest.raises(IntegrityError):
            await _owed(db_session, dept, schedule, dept.life, due_date=due)

    async def test_the_endpoints(self, db_session, dept):  # noqa: F811
        schedule = await self._quarterly(db_session, dept)
        path = f"/finance/dues-schedules/{schedule.id}"
        async with _client(db_session, dept.treasurer) as client:
            [only] = (await client.get(f"{path}/periods")).json()
            assert only == {
                "key": "2027-Q1",
                "label": "Quarter 1 of 2027",
                "dueDate": only["dueDate"],
                "membersBilled": 0,
                "suggested": True,
            }
            body = {"period": "2027-Q1"}
            response = await client.post(f"{path}/generate", json=body)
            assert response.json() == {"generated": 3, "exempt": 0}
            periods = (await client.get(f"{path}/periods")).json()
            assert [(p["key"], p["membersBilled"]) for p in periods] == [
                ("2027-Q1", 3),
                ("2027-Q2", 0),
            ]
            far = await client.post(f"{path}/generate", json={"period": "2030-Q1"})
            assert far.status_code == 400
            rows = (await client.get("/finance/dues")).json()
            assert {r["billingPeriod"] for r in rows} == {"2027-Q1"}
            assert {Decimal(r["amountDue"]) for r in rows} == {Decimal("100.00")}
        async with _client(db_session, dept.regular) as client:
            assert (await client.get(f"{path}/periods")).status_code == 403
