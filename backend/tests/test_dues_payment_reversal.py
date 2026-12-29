"""Taking a dues payment back off a member's dues (owner decision 2026-12-26).

A returned check or a refund is reversed with a reason: the payment stays in
the ledger, counts in no total, and the balance is owed again. QuickBooks gets
a reversing entry only for a payment it had already received.
"""

import asyncio
import uuid
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from types import SimpleNamespace

import pytest
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import database_manager
from app.models.audit import AuditLog
from app.models.finance import DuesPayment, DuesStatus, MemberDues
from app.services.dashboard_widget_service import DashboardWidgetService
from app.services.finance_service import (
    FinanceEntityNotFoundError,
    FinanceService,
    ReimportConfirmationRequired,
)
from app.services.my_dues import list_my_dues
from app.services.separation_of_duties import SeparationOfDutiesError
from tests.test_finance_approver_enforcement import _client, _make_member, _make_org
from tests.test_finance_quickbooks_dues import _defaults, _dues_rows
from tests.test_finance_quickbooks_dues import books as _books_fixture
from tests.test_finance_quickbooks_export import RANGE, _export

pytestmark = pytest.mark.integration

books = _books_fixture

APRIL = (
    datetime(2026, 4, 1, tzinfo=timezone.utc),
    datetime(2026, 4, 30, 23, 59, tzinfo=timezone.utc),
)


@pytest.fixture
async def dept(db_session: AsyncSession):
    org_id = await _make_org(db_session)
    treasurer = await _make_member(
        db_session, org_id, "finance.view", "finance.manage", first_name="Tess"
    )
    member = await _make_member(db_session, org_id, "finance.request")
    service = FinanceService(db_session)
    schedule = await service.create_dues_schedule(
        org_id,
        treasurer.id,
        name="Annual dues",
        amount=Decimal("100.00"),
        frequency="annual",
        due_date=datetime.now(timezone.utc) + timedelta(days=30),
    )
    dues = MemberDues(
        organization_id=org_id,
        dues_schedule_id=schedule.id,
        billing_period="2027",
        user_id=member.id,
        amount_due=Decimal("100.00"),
        amount_paid=Decimal("0"),
        status=DuesStatus.PENDING,
        due_date=schedule.due_date,
    )
    db_session.add(dues)
    await db_session.flush()

    async def pay(amount: str, reference: str | None = None, **extra) -> DuesPayment:
        before = {p.id for p in await service.list_dues_payments(dues.id, org_id)}
        await service.record_dues_payment(
            dues.id,
            org_id,
            recorded_by=treasurer.id,
            amount_paid=Decimal(amount),
            payment_method="check",
            transaction_reference=reference,
            **extra,
        )
        [payment] = [
            p
            for p in await service.list_dues_payments(dues.id, org_id)
            if p.id not in before
        ]
        return payment

    async def reverse(payment, by=None, reason="Check returned"):
        return await service.reverse_dues_payment(
            dues.id,
            payment.id,
            org_id,
            reversed_by=by or treasurer.id,
            reason=reason,
        )

    return SimpleNamespace(
        db=db_session,
        org_id=org_id,
        treasurer=treasurer,
        member=member,
        service=service,
        dues=dues,
        pay=pay,
        reverse=reverse,
    )


class TestTheBalance:
    async def test_the_balance_is_owed_again(self, dept):
        payment = await dept.pay("100.00", "2041")
        assert dept.dues.status == DuesStatus.PAID

        dues = await dept.reverse(payment)

        assert (dues.amount_paid, dues.status) == (Decimal("0.00"), DuesStatus.PENDING)
        assert dues.paid_date is None
        assert dues.transaction_reference is None
        assert payment.reversed_by == dept.treasurer.id
        assert payment.reversal_reason == "Check returned"
        # Still in the ledger, at what was given.
        [row] = await dept.service.list_dues_payments(dept.dues.id, dept.org_id)
        assert row.amount == Decimal("100.00")

    async def test_other_payments_still_count(self, dept):
        first = await dept.pay("40.00", "2041")
        second = await dept.pay("60.00", "2042")

        dues = await dept.reverse(second)

        assert (dues.amount_paid, dues.status) == (Decimal("40.00"), DuesStatus.PARTIAL)
        assert dues.transaction_reference == first.transaction_reference

    async def test_past_the_due_date_it_is_overdue(self, dept):
        payment = await dept.pay("100.00")
        dept.dues.due_date = datetime.now(timezone.utc) - timedelta(days=5)
        await dept.db.flush()
        assert (await dept.reverse(payment)).status == DuesStatus.OVERDUE

    async def test_waived_dues_stay_waived(self, dept):
        payment = await dept.pay("40.00")
        await dept.service.waive_dues(
            dept.dues.id, dept.org_id, dept.treasurer.id, "Hardship"
        )
        dues = await dept.reverse(payment)
        assert (dues.amount_paid, dues.status) == (Decimal("0.00"), DuesStatus.WAIVED)
        summary = await dept.service.get_dues_summary(dept.org_id)
        assert summary["total_waived"] == Decimal("100.00")
        # Taking the waiver off afterwards does not bring the payment back.
        dues = await dept.service.unwaive_dues(dept.dues.id, dept.org_id, "Mistake")
        assert (dues.amount_paid, dues.status) == (Decimal("0.00"), DuesStatus.PENDING)

    async def test_it_leaves_the_money_received_this_month(self, dept):
        payment = await dept.pay("100.00")
        widgets = DashboardWidgetService(dept.db)
        before = await widgets.finance(dept.org_id, "month")
        await dept.reverse(payment)
        after = await widgets.finance(dept.org_id, "month")
        changed = {key for key in before if before[key] != after[key]}
        assert changed
        assert not any(
            Decimal(str(after[key])) == Decimal("100.00")
            for key in changed
            if isinstance(after[key], (int, float, Decimal))
        )


class TestWhatIsRefused:
    async def test_a_second_reversal(self, dept):
        first = await dept.pay("60.00", "2041")
        await dept.pay("40.00", "2042")
        await dept.reverse(first)
        with pytest.raises(ValueError, match="already been reversed"):
            await dept.reverse(first)
        assert dept.dues.amount_paid == Decimal("40.00")

    async def test_your_own_dues(self, dept):
        payment = await dept.pay("100.00")
        with pytest.raises(SeparationOfDutiesError):
            await dept.reverse(payment, by=dept.member.id)
        assert dept.dues.status == DuesStatus.PAID

    async def test_no_reason(self, dept):
        payment = await dept.pay("100.00")
        with pytest.raises(ValueError, match="why"):
            await dept.reverse(payment, reason="   ")

    async def test_another_departments_payment(self, dept):
        payment = await dept.pay("100.00")
        other_org = await _make_org(dept.db)
        with pytest.raises(FinanceEntityNotFoundError):
            await dept.service.reverse_dues_payment(
                dept.dues.id,
                payment.id,
                other_org,
                reversed_by=dept.treasurer.id,
                reason="x",
            )

    async def test_the_reversed_reference_is_neither_credited_nor_ignored(self, dept):
        payment = await dept.pay("100.00", "2041")
        await dept.reverse(payment)
        with pytest.raises(ValueError, match="was reversed"):
            await dept.service.record_dues_payment(
                dept.dues.id,
                dept.org_id,
                recorded_by=dept.treasurer.id,
                amount_paid=Decimal("100.00"),
                transaction_reference="2041",
            )
        await dept.pay("100.00", "2041 paid again")
        assert dept.dues.status == DuesStatus.PAID


class TestTheEndpoint:
    async def test_reverses_and_shows_it_to_both(self, dept):
        payment = await dept.pay("100.00", "2041")
        path = f"/finance/dues/{dept.dues.id}/payments"
        async with _client(dept.db, dept.treasurer) as client:
            response = await client.post(
                f"{path}/{payment.id}/reverse", json={"reason": " Check returned "}
            )
            assert response.status_code == 200, response.text
            assert response.json()["status"] == "pending"
            again = await client.post(
                f"{path}/{payment.id}/reverse", json={"reason": "x"}
            )
            assert again.status_code == 400
            blank = await client.post(
                f"{path}/{payment.id}/reverse", json={"reason": "  "}
            )
            assert blank.status_code == 422
            missing = await client.post(
                f"{path}/{uuid.uuid4()}/reverse", json={"reason": "x"}
            )
            assert missing.status_code == 404
            [row] = (await client.get(path)).json()
        assert row["reversedByName"] == "Tess Member"
        assert row["reversalReason"] == "Check returned"
        assert row["reversedAt"]

        [mine] = await list_my_dues(dept.db, dept.org_id, dept.member.id)
        assert mine["balance"] == Decimal("100.00")
        assert mine["payments"][0]["reversal_reason"] == "Check returned"

        [event] = (
            await dept.db.scalars(
                select(AuditLog).where(
                    AuditLog.event_type == "finance.dues_payment_reversed",
                    AuditLog.user_id == str(dept.treasurer.id),
                )
            )
        ).all()
        assert payment.id in str(event.event_data)
        assert "Check returned" not in str(event.event_data)

    async def test_needs_the_treasurers_permission(self, dept):
        payment = await dept.pay("100.00")
        viewer = await _make_member(dept.db, dept.org_id, "finance.view")
        async with _client(dept.db, viewer) as client:
            response = await client.post(
                f"/finance/dues/{dept.dues.id}/payments/{payment.id}/reverse",
                json={"reason": "x"},
            )
        assert response.status_code == 403


class TestQuickBooks:
    async def _reversed(self, db, payment, when):
        payment.reversed_at = when
        payment.reversal_reason = "Check returned"
        await db.flush()

    async def test_never_sent_goes_in_neither_file(self, db_session, books):
        await _defaults(db_session, books["org_id"])
        await self._reversed(
            db_session,
            books["check_payment"],
            datetime(2026, 3, 20, 15, tzinfo=timezone.utc),
        )
        rows = _dues_rows(await _export(db_session, books))
        assert {r[0] for r in rows} == {f"DUES-{books['cash_payment'].id[:8]}"}

    async def test_already_sent_is_reversed_once_on_the_accounts_it_went_to(
        self, db_session, books
    ):
        await _defaults(db_session, books["org_id"])
        await _export(db_session, books)
        # The department's accounts change between the two.
        await _defaults(db_session, books["org_id"], "Other Income", "Savings")
        await self._reversed(
            db_session,
            books["check_payment"],
            datetime(2026, 4, 3, 15, tzinfo=timezone.utc),
        )

        async def april(**kwargs):
            stream = await FinanceService(db_session).generate_export(
                books["org_id"], books["user_id"], *APRIL, **kwargs
            )
            return "".join([chunk async for chunk in stream])

        number = f"DUES-{books['check_payment'].id[:8]}-V"
        lines = [line for line in (await april()).splitlines() if number in line]
        assert len(lines) == 2
        debit, credit = lines
        assert "04/03/2026" in debit
        assert "Dues Income,100.00" in debit.replace('"', "")
        assert "Operating Checking,,100.00" in credit.replace('"', "")

        assert number not in await april()
        assert (await april(include_exported=True)).count(number) == 2

        # Sending March again reproduces what was sent for it.
        stream = await FinanceService(db_session).generate_export(
            books["org_id"], books["user_id"], *RANGE, include_exported=True
        )
        content = "".join([chunk async for chunk in stream])
        assert content.count(f"DUES-{books['check_payment'].id[:8]}") == 2
        assert "Other Income" not in content

    async def test_the_reversal_goes_out_after_dues_leave_the_export(
        self, db_session, books
    ):
        """QuickBooks holds the payment, whatever the settings say now."""
        await _defaults(db_session, books["org_id"])
        await _export(db_session, books)
        await _defaults(db_session, books["org_id"], None, None)
        await self._reversed(
            db_session,
            books["check_payment"],
            datetime(2026, 4, 3, 15, tzinfo=timezone.utc),
        )

        async def april(**kwargs):
            stream = await FinanceService(db_session).generate_export(
                books["org_id"], books["user_id"], *APRIL, **kwargs
            )
            return "".join([chunk async for chunk in stream])

        number = f"DUES-{books['check_payment'].id[:8]}-V"
        assert (await april()).count(number) == 2

        log_id = await db_session.scalar(
            select(DuesPayment.qb_reversal_export_log_id).where(
                DuesPayment.id == books["check_payment"].id
            )
        )
        await FinanceService(db_session).confirm_export_imported(
            books["org_id"], log_id, books["user_id"]
        )
        with pytest.raises(ReimportConfirmationRequired):
            await april(include_exported=True)


@pytest.mark.usefixtures("_initialize_database")
async def test_a_payment_recorded_during_a_reversal_is_not_lost():
    """Real connections: the second change waits on the first's lock, and must
    then add up the ledger as the first left it, not as its own snapshot has it."""
    org_id, member_id, treasurer_id = (str(uuid.uuid4()) for _ in range(3))
    async with database_manager.engine.connect() as conn:
        session = AsyncSession(bind=conn, expire_on_commit=False)
        await session.execute(
            text(
                "INSERT INTO organizations (id, name, organization_type, slug, "
                "timezone, active) VALUES (:id, 'Reversal Race', "
                "'fire_department', :slug, 'UTC', 1)"
            ),
            {"id": org_id, "slug": f"reversal-race-{org_id[:8]}"},
        )
        for user_id in (member_id, treasurer_id):
            await session.execute(
                text(
                    "INSERT INTO users (id, organization_id, username, first_name, "
                    "last_name, email, password_hash, status) VALUES (:id, :org, "
                    ":name, 'Race', 'Member', :email, 'x', 'active')"
                ),
                {
                    "id": user_id,
                    "org": org_id,
                    "name": f"race-{user_id[:8]}",
                    "email": f"race-{user_id[:8]}@test.com",
                },
            )
        service = FinanceService(session)
        schedule = await service.create_dues_schedule(
            org_id,
            treasurer_id,
            name="Race dues",
            amount=Decimal("100.00"),
            frequency="annual",
            due_date=datetime.now(timezone.utc) + timedelta(days=30),
        )
        dues = MemberDues(
            organization_id=org_id,
            dues_schedule_id=schedule.id,
            billing_period="2027",
            user_id=member_id,
            amount_due=Decimal("100.00"),
            amount_paid=Decimal("0"),
            due_date=schedule.due_date,
        )
        session.add(dues)
        await session.flush()
        await service.record_dues_payment(
            dues.id, org_id, recorded_by=treasurer_id, amount_paid=Decimal("60.00")
        )
        [payment] = await service.list_dues_payments(dues.id, org_id)
        await session.commit()
        await session.close()

    recorded, snapshot_taken = asyncio.Event(), asyncio.Event()

    async def record():
        async with database_manager.engine.connect() as conn:
            session = AsyncSession(bind=conn, expire_on_commit=False)
            await snapshot_taken.wait()
            await FinanceService(session).record_dues_payment(
                dues.id, org_id, recorded_by=treasurer_id, amount_paid=Decimal("25.00")
            )
            recorded.set()
            await asyncio.sleep(0.3)
            await session.commit()
            await session.close()

    async def reverse():
        async with database_manager.engine.connect() as conn:
            session = AsyncSession(bind=conn, expire_on_commit=False)
            # What signing the request in does: a read that fixes the snapshot.
            await session.execute(select(DuesPayment.id))
            snapshot_taken.set()
            await recorded.wait()
            await FinanceService(session).reverse_dues_payment(
                dues.id,
                payment.id,
                org_id,
                reversed_by=treasurer_id,
                reason="Check returned",
            )
            await session.commit()
            await session.close()

    try:
        await asyncio.gather(record(), reverse())
        async with database_manager.engine.connect() as conn:
            paid = await conn.scalar(
                select(MemberDues.amount_paid).where(MemberDues.id == dues.id)
            )
    finally:
        async with database_manager.engine.connect() as conn:
            async with conn.begin():
                for table in (
                    "dues_payments",
                    "member_dues",
                    "dues_schedules",
                    "users",
                ):
                    await conn.execute(
                        text(f"DELETE FROM {table} WHERE organization_id = :o"),
                        {"o": org_id},
                    )
                await conn.execute(
                    text("DELETE FROM organizations WHERE id = :o"), {"o": org_id}
                )
    assert paid == Decimal("25.00")
