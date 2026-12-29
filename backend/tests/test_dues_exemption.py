"""Marking a member's dues exempt (owner decision 2026-12-23).

A treasurer sets one member's dues to Exempt with a reason, for a life member
for example. The member then owes nothing and gets no reminders, and the
department no longer counts the unpaid part as money it expects.
"""

from datetime import datetime, timedelta, timezone
from decimal import Decimal

import pytest

from app.models.finance import DuesStatus
from app.services.admin_hub_service import MetricContext, _finance_overdue_dues
from app.services.dashboard_widget_service import DashboardWidgetService
from app.services.dues_terms import apply_late_fees
from app.services.finance_report_service import FinanceReportService
from app.services.finance_service import FinanceService
from app.utils.org_timezone import local_date, resolve_scheduling_timezone
from tests.test_dues_terms_and_reminders import (  # noqa: F401 (dept is a fixture)
    _legacy_schedule,
    _owed,
    dept,
)
from tests.test_finance_approver_enforcement import _client
from tests.test_finance_pass6_integration import _schedule_with_two_members

pytestmark = [pytest.mark.integration]


async def test_exempt_dues_leave_what_the_department_expects(db_session):
    org, treasurer, schedule, (partly, unpaid) = await _schedule_with_two_members(
        db_session
    )
    svc = FinanceService(db_session)
    await svc.record_dues_payment(
        partly.id, org, recorded_by=treasurer, amount_paid=Decimal("40.00")
    )

    exempt = await svc.exempt_dues(partly.id, org, treasurer, "Life member")

    assert exempt.status == DuesStatus.EXEMPT
    assert exempt.waived_by == treasurer
    assert exempt.waived_at is not None
    assert exempt.waive_reason == "Life member"
    summary = await svc.get_dues_summary(org, schedule.id)
    # The $40 already paid stays collected; the other $60 was never owed.
    assert summary["total_expected"] == Decimal("140.00")
    assert summary["total_collected"] == Decimal("40.00")
    assert summary["total_waived"] == Decimal("0.00")
    assert summary["total_outstanding"] == Decimal("100.00")
    assert summary["members_waived"] == 0

    report = await FinanceReportService(db_session).dues_delinquency(
        org, schedule.due_date.date(), schedule.due_date.date() + timedelta(days=1)
    )
    assert report["expected"] == Decimal("140.00")
    assert report["outstanding"] == Decimal("100.00")


async def test_exempt_dues_are_not_in_the_dashboard_total(db_session, dept):  # noqa
    schedule = await _legacy_schedule(db_session, dept)
    now = datetime.now(timezone.utc)
    dues = await _owed(db_session, dept, schedule, dept.life, due_date=now)
    await _owed(db_session, dept, schedule, dept.regular, due_date=now)
    tiles = DashboardWidgetService(db_session)
    assert (await tiles.finance(dept.org_id, "month"))["dues_due"] == 200

    await dept.service.exempt_dues(dues.id, dept.org_id, dept.treasurer.id, "Life")

    assert (await tiles.finance(dept.org_id, "month"))["dues_due"] == 100


async def test_exempt_dues_are_charged_no_late_fee_and_take_no_payment(
    db_session, dept  # noqa: F811
):
    now = datetime.now(timezone.utc)
    schedule = await _legacy_schedule(
        db_session,
        dept,
        late_fee_amount=Decimal("15.00"),
        grace_period_days=0,
        terms_effective_at=now - timedelta(days=60),
    )
    dues = await _owed(
        db_session, dept, schedule, dept.life, due_date=now - timedelta(days=10)
    )
    await dept.service.exempt_dues(dues.id, dept.org_id, dept.treasurer.id, "Life")

    assert await apply_late_fees(db_session, now) == 0
    with pytest.raises(ValueError, match="exempt"):
        await dept.service.record_dues_payment(
            dues.id,
            dept.org_id,
            recorded_by=dept.treasurer.id,
            amount_paid=Decimal("10"),
        )


@pytest.mark.parametrize(
    ("status", "paid", "message"),
    [
        (DuesStatus.EXEMPT, "0", "already exempt"),
        (DuesStatus.WAIVED, "0", "waived. Reverse the waiver first"),
        (DuesStatus.PAID, "100", "paid in full"),
    ],
)
async def test_only_dues_still_owed_can_be_made_exempt(
    db_session, dept, status, paid, message  # noqa: F811
):
    schedule = await _legacy_schedule(db_session, dept)
    dues = await _owed(
        db_session,
        dept,
        schedule,
        dept.life,
        due_date=datetime.now(timezone.utc),
        status=status,
        paid=paid,
    )

    with pytest.raises(ValueError, match=message):
        await dept.service.exempt_dues(dues.id, dept.org_id, dept.treasurer.id, "x")
    assert dues.status == status


async def test_removing_the_exemption_restores_what_the_ledger_says(db_session):
    org, treasurer, _, (dues, _other) = await _schedule_with_two_members(db_session)
    svc = FinanceService(db_session)
    await svc.record_dues_payment(
        dues.id, org, recorded_by=treasurer, amount_paid=Decimal("40.00")
    )
    await svc.exempt_dues(dues.id, org, treasurer, "Life member")

    with pytest.raises(ValueError, match="not waived"):
        await svc.unwaive_dues(dues.id, org, "wrong button")
    restored = await svc.unexempt_dues(dues.id, org)

    assert restored.status == DuesStatus.PARTIAL
    assert (restored.waived_by, restored.waived_at, restored.waive_reason) == (
        None,
        None,
        None,
    )
    with pytest.raises(ValueError, match="not exempt"):
        await svc.unexempt_dues(dues.id, org)


async def test_the_exemption_endpoints_and_what_the_member_reads(
    db_session, dept  # noqa: F811
):
    schedule = await _legacy_schedule(db_session, dept)
    due = datetime.now(timezone.utc) + timedelta(days=3)
    theirs = await _owed(db_session, dept, schedule, dept.life, due_date=due)
    own = await _owed(db_session, dept, schedule, dept.treasurer, due_date=due)

    async with _client(db_session, dept.treasurer) as client:
        blank = await client.post(
            f"/finance/dues/{theirs.id}/exempt", json={"reason": "   "}
        )
        assert blank.status_code == 422
        response = await client.post(
            f"/finance/dues/{theirs.id}/exempt", json={"reason": "Life member"}
        )
        assert response.status_code == 200, response.text
        assert response.json()["status"] == "exempt"
        refused = await client.post(
            f"/finance/dues/{own.id}/exempt", json={"reason": "Me"}
        )
        assert refused.status_code in (400, 403)
        assert own.status == DuesStatus.PENDING

    async with _client(db_session, dept.life) as client:
        [row] = (await client.get("/finance/my-dues")).json()
        assert row["status"] == "exempt"
        assert Decimal(row["balance"]) == 0
        assert row["waiveReason"] == "Life member"
        denied = await client.post(
            f"/finance/dues/{theirs.id}/unexempt", json={"reason": "x"}
        )
        assert denied.status_code == 403

    async with _client(db_session, dept.treasurer) as client:
        response = await client.post(
            f"/finance/dues/{theirs.id}/unexempt", json={"reason": "Mistake"}
        )
        assert response.json()["status"] == "pending"


async def test_the_hub_does_not_call_dues_overdue_on_their_due_day(
    db_session, dept  # noqa: F811
):
    # FIN2-6: a member may pay on the due day itself, so the hub must agree
    # with the dues screen that nothing is overdue until it has ended.
    now = datetime.now(timezone.utc)
    tz = await resolve_scheduling_timezone(db_session, dept.org_id)
    today = local_date(now, tz)
    schedule = await _legacy_schedule(db_session, dept)
    midnight = datetime(today.year, today.month, today.day, tzinfo=tz)
    await _owed(
        db_session,
        dept,
        schedule,
        dept.life,
        due_date=midnight.astimezone(timezone.utc),
    )
    ctx = MetricContext(
        db=db_session,
        organization_id=dept.org_id,
        user=dept.treasurer,
        today=today,
        timezone_name=str(tz),
        local_midnight=midnight.astimezone(timezone.utc),
        enabled_modules={"finance"},
    )

    assert await _finance_overdue_dues(ctx) == (0, Decimal("0.00"))
