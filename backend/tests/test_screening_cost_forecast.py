"""The medical screening cost forecast and its budget category (2026-12-16/17).

Owner decisions: finance learns only that a screening will happen and what it
costs; the forecast counts booked screenings and every current member's
renewal; a visit is priced by the member's positions, the highest price
winning, else the cost per visit; payments land in the month the clinic bills;
the finance office chooses the budget category.
"""

import json
import uuid
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from types import SimpleNamespace

import pytest
from dateutil.relativedelta import relativedelta
from fastapi import HTTPException
from sqlalchemy import select, text

from app.api.v1.endpoints import finance as finance_ep
from app.models.finance import Budget, BudgetCategory, FiscalYear, FiscalYearStatus
from app.models.medical_screening import (
    ScreeningBillingCadence,
    ScreeningRecord,
    ScreeningRequirement,
    ScreeningStatus,
    ScreeningType,
)
from app.models.user import Organization, Position
from app.services.medical_screening_service import (
    MedicalScreeningService,
    visit_cost,
)
from app.services.screening_cost_forecast import (
    billing_date,
    chosen_category,
    screening_cost_forecast,
    set_chosen_category,
)
from app.utils.csv_export import UTF8_BOM
from app.utils.finance_settings import screening_cost_category_in


def _uid() -> str:
    return str(uuid.uuid4())


def _today() -> date:
    # The test departments keep UTC; read as each test runs (pitfall #40).
    return datetime.now(timezone.utc).date()


def _requirement_stub(standard=None, position_costs=None):
    return SimpleNamespace(standard_cost=standard, position_costs=position_costs)


@pytest.mark.unit
class TestVisitCost:
    def test_an_unpriced_requirement_costs_nothing_known(self):
        assert visit_cost(_requirement_stub(), {"p-ems"}) is None

    def test_the_cost_per_visit_applies_without_a_position_price(self):
        requirement = _requirement_stub(
            Decimal("150"),
            [{"position_id": "p-drv", "position": "Driver", "cost": "90.00"}],
        )

        assert visit_cost(requirement, {"p-ems"}) == Decimal("150.00")
        assert visit_cost(requirement, None) == Decimal("150.00")

    def test_the_highest_of_the_members_position_prices_applies(self):
        requirement = _requirement_stub(
            Decimal("150"),
            [
                {"position_id": "p-ems", "position": "EMS", "cost": "80.00"},
                {"position_id": "p-ff", "position": "Interior FF", "cost": "425.50"},
            ],
        )

        assert visit_cost(requirement, {"p-ems", "p-ff"}) == Decimal("425.50")
        assert visit_cost(requirement, {"p-ems"}) == Decimal("80.00")

    def test_a_price_follows_its_position_id_not_its_name(self):
        # The stored name is from when the price was saved; a member holding
        # a different position that took that name since is not priced by it.
        requirement = _requirement_stub(
            Decimal("150"),
            [{"position_id": "p-old", "position": "EMS", "cost": "80.00"}],
        )

        assert visit_cost(requirement, {"p-new"}) == Decimal("150.00")
        assert visit_cost(requirement, {"p-old"}) == Decimal("80.00")

    def test_an_applicant_pays_the_cost_per_visit(self):
        requirement = _requirement_stub(
            None, [{"position_id": "p-ems", "position": "EMS", "cost": "80"}]
        )

        assert visit_cost(requirement, None) is None


@pytest.mark.unit
class TestBillingDate:
    @pytest.mark.parametrize(
        ("visit", "cadence", "billed"),
        [
            (date(2027, 3, 14), "per_visit", date(2027, 3, 14)),
            (date(2027, 3, 14), "monthly", date(2027, 4, 1)),
            (date(2027, 12, 31), "monthly", date(2028, 1, 1)),
            (date(2027, 1, 2), "quarterly", date(2027, 4, 1)),
            (date(2027, 3, 31), "quarterly", date(2027, 4, 1)),
            (date(2027, 11, 5), "quarterly", date(2028, 1, 1)),
            (date(2027, 11, 5), ScreeningBillingCadence.QUARTERLY, date(2028, 1, 1)),
        ],
    )
    def test_the_bill_lands_on_the_day_the_cadence_puts_it(
        self, visit, cadence, billed
    ):
        assert billing_date(visit, cadence) == billed


@pytest.mark.unit
class TestTheStoredSetting:
    @pytest.mark.parametrize(
        "settings",
        [
            None,
            {},
            {"finance": "x"},
            {"finance": {}},
            {"finance": {"screening_cost_budget_category_id": 7}},
            {"finance": {"screening_cost_budget_category_id": "  "}},
        ],
    )
    def test_an_absent_or_unreadable_value_is_no_choice(self, settings):
        assert screening_cost_category_in(settings) is None

    def test_reads_the_stored_id(self):
        settings = {"finance": {"screening_cost_budget_category_id": "abc"}}

        assert screening_cost_category_in(settings) == "abc"


# --- Integration ---


async def _org(db) -> str:
    org_id = _uid()
    await db.execute(
        text(
            "INSERT INTO organizations "
            "(id, name, organization_type, slug, timezone, settings) "
            "VALUES (:id, 'Dept', 'fire_department', :slug, 'UTC', :settings)"
        ),
        {"id": org_id, "slug": f"fc-{org_id[:8]}", "settings": json.dumps({})},
    )
    return org_id


async def _member(db, org_id, status="active") -> str:
    member_id = _uid()
    await db.execute(
        text(
            "INSERT INTO users (id, organization_id, username, first_name, "
            "last_name, email, password_hash, status) "
            "VALUES (:id, :org, :un, 'Jordan', 'Avery', :em, 'x', :status)"
        ),
        {
            "id": member_id,
            "org": org_id,
            "un": f"m-{member_id[:8]}",
            "em": f"m-{member_id[:8]}@test.com",
            "status": status,
        },
    )
    return member_id


async def _give_position(db, org_id, member_id, name) -> str:
    position = Position(
        id=_uid(),
        organization_id=org_id,
        name=name,
        slug=name.lower().replace(" ", "_"),
        permissions=[],
        created_at=datetime.now(timezone.utc),
    )
    db.add(position)
    await db.flush()
    await db.execute(
        text("INSERT INTO user_positions (user_id, position_id) VALUES (:u, :p)"),
        {"u": member_id, "p": position.id},
    )
    return position.id


async def _requirement(db, org_id, **fields) -> ScreeningRequirement:
    values = {
        "name": "Annual physical",
        "screening_type": ScreeningType.PHYSICAL_EXAM,
        "frequency_months": 12,
        "standard_cost": Decimal("150.00"),
        "billing_cadence": ScreeningBillingCadence.PER_VISIT,
        **fields,
    }
    requirement = ScreeningRequirement(id=_uid(), organization_id=org_id, **values)
    db.add(requirement)
    await db.flush()
    return requirement


async def _record(db, org_id, requirement, **fields) -> ScreeningRecord:
    record = ScreeningRecord(
        id=_uid(),
        organization_id=org_id,
        requirement_id=requirement.id if requirement else None,
        screening_type=ScreeningType.PHYSICAL_EXAM,
        **fields,
    )
    db.add(record)
    await db.flush()
    await db.refresh(record)
    return record


async def _year(db, org_id, start: date, days=364) -> FiscalYear:
    creator = await _member(db, org_id, status="deceased")
    year = FiscalYear(
        organization_id=org_id,
        name="FY",
        start_date=datetime.combine(start, datetime.min.time(), timezone.utc),
        end_date=datetime.combine(
            start + timedelta(days=days), datetime.min.time(), timezone.utc
        ),
        status=FiscalYearStatus.ACTIVE,
        created_by=creator,
    )
    db.add(year)
    await db.flush()
    return year


def _month(day: date) -> str:
    return day.strftime("%Y-%m")


def _next_month(day: date) -> str:
    return _month(day.replace(day=1) + relativedelta(months=1))


@pytest.mark.integration
class TestTheForecast:
    async def test_a_member_never_screened_is_due_now(self, db_session):
        org = await _org(db_session)
        await _member(db_session, org)
        await _requirement(db_session, org)
        year = await _year(db_session, org, _today())

        report = await screening_cost_forecast(db_session, org, year.id)

        assert report["window_start"] == _today()
        assert report["months"] == [
            {
                "month": _month(_today()),
                "after_year_end": False,
                "booked_count": 0,
                "booked_amount": Decimal("0.00"),
                "due_count": 1,
                "due_amount": Decimal("150.00"),
                "total": Decimal("150.00"),
            }
        ]
        assert report["total"] == Decimal("150.00")
        assert report["requirements"][0]["visits"] == 1

    async def test_a_renewal_is_due_when_the_last_physical_expires(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)
        requirement = await _requirement(
            db_session, org, billing_cadence=ScreeningBillingCadence.MONTHLY
        )
        expires = _today() + timedelta(days=40)
        await _record(
            db_session,
            org,
            requirement,
            user_id=member,
            status=ScreeningStatus.PASSED,
            completed_date=_today() - timedelta(days=300),
            expiration_date=expires,
        )
        year = await _year(db_session, org, _today())

        report = await screening_cost_forecast(db_session, org, year.id)

        # Billed monthly: the month after the visit.
        assert [(m["month"], m["due_count"]) for m in report["months"]] == [
            (_next_month(expires), 1)
        ]

    async def test_a_booked_physical_stands_in_for_the_due_one(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)
        requirement = await _requirement(db_session, org)
        booked_on = _today() + timedelta(days=10)
        await _record(
            db_session,
            org,
            requirement,
            user_id=member,
            status=ScreeningStatus.SCHEDULED,
            scheduled_date=booked_on,
        )
        year = await _year(db_session, org, _today())

        report = await screening_cost_forecast(db_session, org, year.id)

        assert report["booked_total"] == Decimal("150.00")
        assert report["due_total"] == Decimal("0.00")
        assert [(m["month"], m["booked_count"]) for m in report["months"]] == [
            (_month(booked_on), 1)
        ]

    async def test_a_members_position_price_is_used(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)
        ff = await _give_position(db_session, org, member, "Interior Firefighter")
        await _requirement(
            db_session,
            org,
            position_costs=[
                {
                    "position_id": ff,
                    "position": "Interior Firefighter",
                    "cost": "425.50",
                }
            ],
        )
        year = await _year(db_session, org, _today())

        report = await screening_cost_forecast(db_session, org, year.id)

        assert report["total"] == Decimal("425.50")

    async def test_a_requirement_for_another_position_costs_nothing(self, db_session):
        org = await _org(db_session)
        await _member(db_session, org)
        await _requirement(db_session, org, applies_to_roles=["Hazmat"])
        year = await _year(db_session, org, _today())

        report = await screening_cost_forecast(db_session, org, year.id)

        assert report["months"] == []
        assert report["total"] == Decimal("0.00")

    async def test_a_former_member_is_left_out(self, db_session):
        org = await _org(db_session)
        await _member(db_session, org, status="deceased")
        await _requirement(db_session, org)
        year = await _year(db_session, org, _today())

        report = await screening_cost_forecast(db_session, org, year.id)

        assert report["months"] == []

    async def test_an_inactive_requirement_is_left_out(self, db_session):
        org = await _org(db_session)
        await _member(db_session, org)
        await _requirement(db_session, org, is_active=False)
        year = await _year(db_session, org, _today())

        report = await screening_cost_forecast(db_session, org, year.id)

        assert report["months"] == []

    async def test_an_unpriced_visit_is_counted_not_costed(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)
        await _requirement(db_session, org, standard_cost=None)
        await _record(
            db_session,
            org,
            None,
            user_id=member,
            status=ScreeningStatus.SCHEDULED,
            scheduled_date=_today() + timedelta(days=3),
        )
        year = await _year(db_session, org, _today())

        report = await screening_cost_forecast(db_session, org, year.id)

        assert report["unpriced_visits"] == 2
        assert report["total"] == Decimal("0.00")

    async def test_a_one_time_requirement_already_met_costs_nothing(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)
        requirement = await _requirement(db_session, org, frequency_months=None)
        await _record(
            db_session,
            org,
            requirement,
            user_id=member,
            status=ScreeningStatus.PASSED,
            completed_date=_today() - timedelta(days=30),
        )
        year = await _year(db_session, org, _today())

        report = await screening_cost_forecast(db_session, org, year.id)

        assert report["months"] == []

    async def test_a_quarterly_bill_after_the_year_ends_is_marked(self, db_session):
        org = await _org(db_session)
        await _member(db_session, org)
        await _requirement(
            db_session, org, billing_cadence=ScreeningBillingCadence.QUARTERLY
        )
        # A short year: whatever quarter today is in, its bill falls after it.
        year = await _year(db_session, org, _today(), days=0)

        report = await screening_cost_forecast(db_session, org, year.id)

        assert [m["after_year_end"] for m in report["months"]] == [True]

    async def test_a_booking_before_the_year_that_bills_in_it_is_counted(
        self, db_session
    ):
        # Planning next year: a physical booked now, billed monthly, is paid
        # in the new year's first month and stands in for the member's due one.
        org = await _org(db_session)
        member = await _member(db_session, org)
        requirement = await _requirement(
            db_session, org, billing_cadence=ScreeningBillingCadence.MONTHLY
        )
        await _record(
            db_session,
            org,
            requirement,
            user_id=member,
            status=ScreeningStatus.SCHEDULED,
            scheduled_date=_today(),
        )
        starts = _today().replace(day=1) + relativedelta(months=1)
        year = await _year(db_session, org, starts, days=200)

        report = await screening_cost_forecast(db_session, org, year.id)

        assert report["window_start"] == starts
        assert [
            (m["month"], m["booked_count"], m["due_count"]) for m in report["months"]
        ] == [(_month(starts), 1, 0)]
        assert report["total"] == Decimal("150.00")

    async def test_a_year_split_mid_month_counts_a_per_visit_bill_once(
        self, db_session
    ):
        # Two years split on the 15th: a per-visit bill on the 10th is the
        # earlier year's, not the later one's because it shares the month.
        org = await _org(db_session)
        member = await _member(db_session, org)
        requirement = await _requirement(db_session, org)
        next_month = _today().replace(day=1) + relativedelta(months=1)
        booked_on = next_month.replace(day=10)
        await _record(
            db_session,
            org,
            requirement,
            user_id=member,
            status=ScreeningStatus.SCHEDULED,
            scheduled_date=booked_on,
        )
        earlier = await _year(
            db_session, org, _today(), days=(next_month.replace(day=14) - _today()).days
        )
        later = await _year(db_session, org, next_month.replace(day=15), days=30)

        before = await screening_cost_forecast(db_session, org, earlier.id)
        after = await screening_cost_forecast(db_session, org, later.id)

        assert [(m["month"], m["booked_count"]) for m in before["months"]] == [
            (_month(booked_on), 1)
        ]
        assert before["total"] == Decimal("150.00")
        assert after["months"] == []
        assert after["total"] == Decimal("0.00")

    async def test_a_visit_held_but_not_yet_billed_is_counted(self, db_session):
        # Seen last month, billed monthly: the bill is this month's.
        org = await _org(db_session)
        member = await _member(db_session, org)
        requirement = await _requirement(
            db_session, org, billing_cadence=ScreeningBillingCadence.MONTHLY
        )
        held_on = _today().replace(day=1) - timedelta(days=1)
        await _record(
            db_session,
            org,
            requirement,
            user_id=member,
            status=ScreeningStatus.PASSED,
            completed_date=held_on,
            expiration_date=held_on + relativedelta(years=1),
        )
        starts = _today().replace(day=1)
        year = await _year(db_session, org, starts, days=200)

        report = await screening_cost_forecast(db_session, org, year.id)

        assert [
            (m["month"], m["booked_count"], m["due_count"]) for m in report["months"]
        ] == [(_month(starts), 1, 0)]

    async def test_a_visit_held_today_is_counted(self, db_session):
        # Marked passed today: its renewal moves a year on, so only the visit
        # itself carries today's cost.
        org = await _org(db_session)
        member = await _member(db_session, org)
        requirement = await _requirement(
            db_session, org, billing_cadence=ScreeningBillingCadence.MONTHLY
        )
        await _record(
            db_session,
            org,
            requirement,
            user_id=member,
            status=ScreeningStatus.PASSED,
            completed_date=_today(),
            expiration_date=_today() + relativedelta(years=1),
        )
        year = await _year(db_session, org, _today(), days=200)

        report = await screening_cost_forecast(db_session, org, year.id)

        assert [
            (m["month"], m["booked_count"], m["due_count"]) for m in report["months"]
        ] == [(_next_month(_today()), 1, 0)]

    async def test_a_visit_held_before_the_member_left_is_still_billed(
        self, db_session
    ):
        # Leaving does not cancel the clinic's bill for a visit already held.
        org = await _org(db_session)
        former = await _member(db_session, org, status="deceased")
        requirement = await _requirement(
            db_session, org, billing_cadence=ScreeningBillingCadence.MONTHLY
        )
        await _record(
            db_session,
            org,
            requirement,
            user_id=former,
            status=ScreeningStatus.PASSED,
            completed_date=_today(),
        )
        year = await _year(db_session, org, _today(), days=200)

        report = await screening_cost_forecast(db_session, org, year.id)

        assert [(m["booked_count"], m["due_count"]) for m in report["months"]] == [
            (1, 0)
        ]

    async def test_a_visit_awaiting_review_stands_in_for_the_due_one(self, db_session):
        # Seen today, result pending: one visit to pay for, not a second one.
        org = await _org(db_session)
        member = await _member(db_session, org)
        requirement = await _requirement(
            db_session, org, billing_cadence=ScreeningBillingCadence.MONTHLY
        )
        await _record(
            db_session,
            org,
            requirement,
            user_id=member,
            status=ScreeningStatus.PENDING_REVIEW,
            completed_date=_today(),
        )
        year = await _year(db_session, org, _today(), days=200)

        report = await screening_cost_forecast(db_session, org, year.id)

        assert report["booked_total"] == Decimal("150.00")
        assert report["due_total"] == Decimal("0.00")

    async def test_a_renewal_after_an_old_unreviewed_visit_is_due_now(self, db_session):
        # Seen fourteen months ago and never reviewed: the annual renewal is
        # overdue, so it is due today, not in a month already past.
        org = await _org(db_session)
        member = await _member(db_session, org)
        requirement = await _requirement(db_session, org)
        await _record(
            db_session,
            org,
            requirement,
            user_id=member,
            status=ScreeningStatus.PENDING_REVIEW,
            completed_date=_today() - relativedelta(months=14),
        )
        year = await _year(db_session, org, _today(), days=200)

        report = await screening_cost_forecast(db_session, org, year.id)

        assert [(m["month"], m["due_count"]) for m in report["months"]] == [
            (_month(_today()), 1)
        ]

    async def test_a_future_dated_visit_awaiting_review_hides_nothing(self, db_session):
        # A pending record dated ahead has not happened: the member is still
        # due now.
        org = await _org(db_session)
        member = await _member(db_session, org)
        requirement = await _requirement(db_session, org)
        await _record(
            db_session,
            org,
            requirement,
            user_id=member,
            status=ScreeningStatus.PENDING_REVIEW,
            completed_date=_today() + timedelta(days=20),
        )
        year = await _year(db_session, org, _today(), days=10)

        report = await screening_cost_forecast(db_session, org, year.id)

        assert [(m["month"], m["due_count"]) for m in report["months"]] == [
            (_month(_today()), 1)
        ]

    async def test_a_renewal_counts_from_a_newer_visit_awaiting_review(
        self, db_session
    ):
        # The pass on file runs well past the year, but a newer visit awaiting
        # review puts the annual renewal inside it.
        org = await _org(db_session)
        member = await _member(db_session, org)
        requirement = await _requirement(db_session, org)
        await _record(
            db_session,
            org,
            requirement,
            user_id=member,
            status=ScreeningStatus.PASSED,
            completed_date=_today() - relativedelta(months=11),
            expiration_date=_today() + relativedelta(months=18),
        )
        seen = _today() - relativedelta(months=10)
        await _record(
            db_session,
            org,
            requirement,
            user_id=member,
            status=ScreeningStatus.PENDING_REVIEW,
            completed_date=seen,
        )
        year = await _year(db_session, org, _today(), days=200)

        report = await screening_cost_forecast(db_session, org, year.id)

        renewal = seen + relativedelta(months=12)
        assert [(m["month"], m["due_count"]) for m in report["months"]] == [
            (_month(renewal), 1)
        ]

    async def test_a_same_day_repeat_awaiting_review_stands_in(self, db_session):
        # Failed this morning, repeated this afternoon and awaiting review:
        # two visits to pay for, and no third one due.
        org = await _org(db_session)
        member = await _member(db_session, org)
        requirement = await _requirement(db_session, org)
        now = datetime.now(timezone.utc)
        await _record(
            db_session,
            org,
            requirement,
            user_id=member,
            status=ScreeningStatus.FAILED,
            completed_date=_today(),
            created_at=now - timedelta(hours=1),
        )
        await _record(
            db_session,
            org,
            requirement,
            user_id=member,
            status=ScreeningStatus.PENDING_REVIEW,
            completed_date=_today(),
            created_at=now,
        )
        year = await _year(db_session, org, _today(), days=200)

        report = await screening_cost_forecast(db_session, org, year.id)

        assert report["booked_total"] == Decimal("300.00")
        assert report["due_total"] == Decimal("0.00")

    async def test_an_early_booking_sets_the_renewal_after_it(self, db_session):
        # The result on file runs past the year, but the member is booked
        # early: the six-month renewal after that booking falls inside it.
        org = await _org(db_session)
        member = await _member(db_session, org)
        requirement = await _requirement(db_session, org, frequency_months=6)
        await _record(
            db_session,
            org,
            requirement,
            user_id=member,
            status=ScreeningStatus.PASSED,
            completed_date=_today() - relativedelta(months=1),
            expiration_date=_today() + relativedelta(months=13),
        )
        booked_on = _today() + timedelta(days=10)
        await _record(
            db_session,
            org,
            requirement,
            user_id=member,
            status=ScreeningStatus.SCHEDULED,
            scheduled_date=booked_on,
        )
        year = await _year(db_session, org, _today(), days=250)

        report = await screening_cost_forecast(db_session, org, year.id)

        renewal = booked_on + relativedelta(months=6)
        assert [
            (m["month"], m["booked_count"], m["due_count"]) for m in report["months"]
        ] == sorted([(_month(booked_on), 1, 0), (_month(renewal), 0, 1)])

    async def test_a_visit_billed_in_a_past_month_is_not_counted(self, db_session):
        # Seen and billed last month: paid already.
        org = await _org(db_session)
        member = await _member(db_session, org)
        requirement = await _requirement(db_session, org)
        held_on = _today().replace(day=1) - timedelta(days=1)
        await _record(
            db_session,
            org,
            requirement,
            user_id=member,
            status=ScreeningStatus.PASSED,
            completed_date=held_on,
            expiration_date=held_on + relativedelta(years=1),
        )
        year = await _year(db_session, org, _today().replace(day=1), days=200)

        report = await screening_cost_forecast(db_session, org, year.id)

        assert report["months"] == []

    async def test_a_booking_after_the_year_replaces_the_due_visit(self, db_session):
        # Due now, but booked for after the year ends: the department pays
        # for it then, from next year, and nothing is due this year.
        org = await _org(db_session)
        member = await _member(db_session, org)
        requirement = await _requirement(db_session, org)
        year = await _year(db_session, org, _today(), days=30)
        await _record(
            db_session,
            org,
            requirement,
            user_id=member,
            status=ScreeningStatus.SCHEDULED,
            scheduled_date=_today() + timedelta(days=45),
        )

        report = await screening_cost_forecast(db_session, org, year.id)

        assert report["months"] == []

    async def test_a_visit_billed_before_the_year_starts_is_left_to_that_year(
        self, db_session
    ):
        # Due now and billed now: paid from this year's budget, not the next.
        org = await _org(db_session)
        await _member(db_session, org)
        await _requirement(db_session, org)
        starts = _today().replace(day=1) + relativedelta(months=2)
        year = await _year(db_session, org, starts, days=30)

        report = await screening_cost_forecast(db_session, org, year.id)

        assert report["months"] == []
        assert report["total"] == Decimal("0.00")

    async def test_a_bill_after_the_year_ends_is_not_in_its_total(self, db_session):
        org = await _org(db_session)
        await _member(db_session, org)
        await _requirement(
            db_session, org, billing_cadence=ScreeningBillingCadence.QUARTERLY
        )
        year = await _year(db_session, org, _today(), days=0)

        report = await screening_cost_forecast(db_session, org, year.id)

        # Shown for planning, but paid from next year's budget.
        assert [m["total"] for m in report["months"]] == [Decimal("150.00")]
        assert report["total"] == Decimal("0.00")
        assert report["due_total"] == Decimal("0.00")
        assert report["after_year_end_total"] == Decimal("150.00")
        assert report["requirements"] == []

    async def test_the_csv_totals_a_bill_after_the_year_ends_apart(self, db_session):
        org = await _org(db_session)
        await _member(db_session, org)
        await _requirement(
            db_session, org, billing_cadence=ScreeningBillingCadence.QUARTERLY
        )
        year = await _year(db_session, org, _today(), days=0)
        caller = SimpleNamespace(id=_uid(), organization_id=org, username="t")

        response = await finance_ep.screening_cost_report(
            fiscal_year_id=year.id, format="csv", db=db_session, current_user=caller
        )

        lines = response.body.decode().splitlines()
        assert lines[-2] == "Total,,,0.00,,0.00,0.00"
        assert lines[-1] == "Billed after year end,,,,,,150.00"

    async def test_nothing_identifies_a_member(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)
        await _requirement(db_session, org)
        year = await _year(db_session, org, _today())

        report = await screening_cost_forecast(db_session, org, year.id)

        flat = json.dumps(report, default=str)
        assert member not in flat
        assert "Jordan" not in flat
        assert "Avery" not in flat

    async def test_a_year_ending_too_far_ahead_is_refused(self, db_session):
        # Every renewal to the year's end is projected, so an end date years
        # away would tie up the server; a fiscal year never needs it.
        org = await _org(db_session)
        await _member(db_session, org)
        await _requirement(db_session, org, frequency_months=1)
        year = await _year(db_session, org, _today(), days=4 * 366)
        caller = SimpleNamespace(id=_uid(), organization_id=org, username="t")

        with pytest.raises(HTTPException) as exc:
            await finance_ep.screening_cost_report(
                fiscal_year_id=year.id,
                format="json",
                db=db_session,
                current_user=caller,
            )

        assert exc.value.status_code == 400
        assert "three years" in exc.value.detail

    async def test_another_departments_year_is_not_found(self, db_session):
        org = await _org(db_session)
        other = await _org(db_session)
        year = await _year(db_session, other, _today())
        caller = SimpleNamespace(id=_uid(), organization_id=org, username="t")

        with pytest.raises(HTTPException) as exc:
            await finance_ep.screening_cost_report(
                fiscal_year_id=year.id,
                format="json",
                db=db_session,
                current_user=caller,
            )

        assert exc.value.status_code == 404

    async def test_the_csv_carries_the_months_and_totals(self, db_session):
        org = await _org(db_session)
        await _member(db_session, org)
        await _requirement(db_session, org)
        year = await _year(db_session, org, _today())
        caller = SimpleNamespace(id=_uid(), organization_id=org, username="t")

        response = await finance_ep.screening_cost_report(
            fiscal_year_id=year.id, format="csv", db=db_session, current_user=caller
        )

        lines = response.body.decode().splitlines()
        assert lines[0].startswith(f"{UTF8_BOM}Month,After year end")
        assert lines[1] == f"{_month(_today())},No,0,0.00,1,150.00,150.00"
        assert lines[-1] == "Total,,,0.00,,150.00,150.00"


@pytest.mark.integration
class TestExpectedVisits:
    async def test_renewals_follow_the_booked_day_not_the_due_day(self, db_session):
        # Never screened, so due at the window's start; booked 9 months in
        # instead. The six-month renewal follows the booking, not the start.
        org = await _org(db_session)
        member = await _member(db_session, org)
        requirement = await _requirement(db_session, org, frequency_months=6)
        start = _today()
        booked = start + relativedelta(months=9)
        await _record(
            db_session,
            org,
            requirement,
            user_id=member,
            status=ScreeningStatus.SCHEDULED,
            scheduled_date=booked,
        )

        visits = await MedicalScreeningService(db_session).expected_visits(
            org, start, start + relativedelta(months=24)
        )

        assert [(v.visit_on, v.booked) for v in visits] == [
            (booked, True),
            (booked + relativedelta(months=6), False),
            (booked + relativedelta(months=12), False),
        ]

    async def test_a_booking_keeps_its_price_after_the_requirement_is_retired(
        self, db_session
    ):
        org = await _org(db_session)
        member = await _member(db_session, org)
        requirement = await _requirement(db_session, org, is_active=False)
        await _record(
            db_session,
            org,
            requirement,
            user_id=member,
            status=ScreeningStatus.SCHEDULED,
            scheduled_date=_today() + timedelta(days=5),
        )

        visits = await MedicalScreeningService(db_session).expected_visits(
            org, _today(), _today() + timedelta(days=30)
        )

        assert [(v.requirement, v.cost, v.booked) for v in visits] == [
            (requirement, Decimal("150.00"), True)
        ]


@pytest.mark.integration
class TestTheBudgetCategory:
    async def _category(self, db, org_id, name="Medical", active=True):
        category = BudgetCategory(organization_id=org_id, name=name, is_active=active)
        db.add(category)
        await db.flush()
        return category

    async def test_the_forecast_sets_the_categorys_budget_beside_it(self, db_session):
        org = await _org(db_session)
        year = await _year(db_session, org, _today())
        category = await self._category(db_session, org)
        creator = year.created_by
        db_session.add_all(
            [
                Budget(
                    organization_id=org,
                    fiscal_year_id=year.id,
                    category_id=category.id,
                    amount_budgeted=Decimal(amount),
                    created_by=creator,
                )
                for amount in ("1000.00", "250.50")
            ]
        )
        await db_session.flush()
        await set_chosen_category(db_session, org, category.id)

        report = await screening_cost_forecast(db_session, org, year.id)

        assert report["budget_category_name"] == "Medical"
        assert report["budgeted"] == Decimal("1250.50")

    async def test_no_category_chosen_reports_no_budget(self, db_session):
        org = await _org(db_session)
        year = await _year(db_session, org, _today())

        report = await screening_cost_forecast(db_session, org, year.id)

        assert report["budget_category_id"] is None
        assert report["budgeted"] is None

    async def test_choosing_and_clearing_are_stored(self, db_session):
        org = await _org(db_session)
        category = await self._category(db_session, org)

        await set_chosen_category(db_session, org, category.id)
        assert (await chosen_category(db_session, org)).id == category.id

        await set_chosen_category(db_session, org, None)
        assert await chosen_category(db_session, org) is None
        settings = (
            await db_session.execute(
                select(Organization.settings).where(Organization.id == org)
            )
        ).scalar_one()
        assert "screening_cost_budget_category_id" not in settings.get("finance", {})

    async def test_another_departments_or_an_inactive_category_is_refused(
        self, db_session
    ):
        org = await _org(db_session)
        other = await _org(db_session)
        theirs = await self._category(db_session, other)
        retired = await self._category(db_session, org, active=False)

        for category in (theirs, retired):
            with pytest.raises(ValueError, match="active budget categories"):
                await set_chosen_category(db_session, org, category.id)
        assert await chosen_category(db_session, org) is None

    async def test_a_category_closed_by_its_parent_is_refused(self, db_session):
        org = await _org(db_session)
        parent = await self._category(db_session, org, name="Equipment", active=False)
        child = await self._category(db_session, org, name="Medical equipment")
        child.parent_category_id = parent.id
        await db_session.flush()

        with pytest.raises(ValueError, match="active budget categories"):
            await set_chosen_category(db_session, org, child.id)
        assert await chosen_category(db_session, org) is None

    async def test_the_endpoint_answers_a_refusal_with_400(self, db_session):
        org = await _org(db_session)
        caller = SimpleNamespace(id=_uid(), organization_id=org, username="t")

        with pytest.raises(HTTPException) as exc:
            await finance_ep.set_screening_cost_settings(
                data=finance_ep.ScreeningCostSettingsUpdate(budget_category_id="nope"),
                db=db_session,
                current_user=caller,
            )

        assert exc.value.status_code == 400
