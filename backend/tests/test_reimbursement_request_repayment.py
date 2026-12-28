"""What a member owes back for leaving a service commitment early.

Owner decisions (thread "Add pre-approved reimbursement requests to
finance"): of 2026-12-16, a type's repayment rule is full, pro-rated by
whole months left, or tiers; leaving is a status change to dropped, retired
or archived; the Treasurer is emailed, and records repayments or waives the
rest with a reason. Of 2026-12-24, a member who leaves before the months
start owes everything paid so far, and unpaid stages are cancelled with
their hold released.
"""

import importlib.util
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch
from zoneinfo import ZoneInfo

import pytest
from pydantic import ValidationError
from sqlalchemy import select, update

from app.models.finance import CheckRequest, ExpenseReport, ExpenseReportStatus
from app.models.reimbursement_request import (
    ReimbursementRequest,
    ReimbursementRequestStatus,
    RepaymentKind,
)
from app.models.user import Organization, User, UserStatus
from app.schemas.reimbursement_request import (
    RepaymentRecord,
    ServiceCommitmentDefinition,
)
from app.services.finance_service import FinanceService
from app.services.reimbursement_request_repayment import (
    amount_owed,
    record_repayment,
    repayment_outstanding,
    run_for_org,
)
from app.utils.org_timezone import org_today
from tests.test_reimbursement_request_expiry import (
    MEMBER_DEPOSIT,
    _member_deposit_by_check,
)
from tests.test_reimbursement_request_payouts import (
    _line,
    _reread,
    _vendor_check,
    _verified,
)
from tests.test_reimbursement_request_payouts import dept as payouts_dept
from tests.test_reimbursement_requests import RR, _client, _file, _get, _type

dept = payouts_dept

NEW_YORK = ZoneInfo("America/New_York")
SEND = "app.services.reimbursement_repayment_notifications.send_notice"
TEXT = "I will stay a member for 12 months after the course, or repay part of it."
VENDOR_IN_FULL = [
    {"label": "Tuition", "share": "100", "after": "approval", "payee": "vendor"}
]
VENDOR_DEPOSIT = [
    {"label": "Deposit", "share": "40", "after": "approval", "payee": "vendor"},
    {"label": "Balance", "share": "60", "after": "completion", "payee": "member"},
]


def _terms(**overrides):
    return {
        "months": 12,
        "starts_from": "course_end",
        "start_question": None,
        "text": TEXT,
        "repayment": "full",
        "tiers": None,
        **overrides,
    }


def _request(terms, *, end_date, paid=("400.00",), status=None):
    return SimpleNamespace(
        commitment=terms,
        status=status or ReimbursementRequestStatus.APPROVED,
        end_date=end_date,
        completion_state=None,
        completion_answers=[],
        payouts=[
            SimpleNamespace(
                amount=Decimal(a), paid_at=datetime(2026, 1, 2, tzinfo=timezone.utc)
            )
            for a in paid
        ],
    )


START = date(2026, 1, 15)


@pytest.mark.unit
class TestWhatIsOwed:
    def test_leaving_before_the_months_start_owes_everything_paid(self):
        request = _request(_terms(repayment="prorated"), end_date=START)
        assert amount_owed(request, date(2026, 1, 14), NEW_YORK) == Decimal("400.00")

    def test_the_full_rule_owes_everything_paid_during_the_months(self):
        request = _request(_terms(), end_date=START)
        assert amount_owed(request, date(2026, 11, 30), NEW_YORK) == Decimal("400.00")

    def test_pro_rated_by_whole_months_left(self):
        request = _request(_terms(repayment="prorated"), end_date=START)
        # Three whole months served (15 January to 14 May), nine left.
        assert amount_owed(request, date(2026, 5, 14), NEW_YORK) == Decimal("300.00")
        # The fourth whole month ends on 15 May.
        assert amount_owed(request, date(2026, 5, 15), NEW_YORK) == Decimal("266.67")

    def test_tiers_owe_the_percent_of_the_tier_left_in(self):
        tiers = [
            {"through_month": 6, "percent": "100"},
            {"through_month": 12, "percent": "50"},
        ]
        request = _request(_terms(repayment="tiers", tiers=tiers), end_date=START)
        assert amount_owed(request, date(2026, 7, 14), NEW_YORK) == Decimal("400.00")
        assert amount_owed(request, date(2026, 7, 15), NEW_YORK) == Decimal("200.00")

    def test_months_after_the_last_tier_owe_nothing(self):
        tiers = [{"through_month": 6, "percent": "100"}]
        request = _request(_terms(repayment="tiers", tiers=tiers), end_date=START)
        assert amount_owed(request, date(2026, 8, 1), NEW_YORK) == Decimal("0.00")

    def test_nothing_once_the_months_end(self):
        request = _request(_terms(), end_date=START)
        assert amount_owed(request, date(2027, 1, 15), NEW_YORK) == Decimal("0.00")

    def test_nothing_when_nothing_was_paid(self):
        request = _request(_terms(), end_date=START, paid=())
        assert amount_owed(request, date(2026, 3, 1), NEW_YORK) == Decimal("0.00")

    def test_only_paid_stages_count(self):
        request = _request(_terms(), end_date=START, paid=("400.00",))
        request.payouts.append(SimpleNamespace(amount=Decimal("600.00"), paid_at=None))
        assert amount_owed(request, date(2026, 3, 1), NEW_YORK) == Decimal("400.00")


@pytest.mark.unit
class TestTheRule:
    def test_tiers_need_at_least_one(self):
        with pytest.raises(ValidationError, match="at least one repayment tier"):
            ServiceCommitmentDefinition(months=12, text=TEXT, repayment="tiers")

    def test_tiers_must_end_in_order(self):
        with pytest.raises(ValidationError, match="must end later"):
            ServiceCommitmentDefinition(
                months=12,
                text=TEXT,
                repayment="tiers",
                tiers=[
                    {"through_month": 6, "percent": "100"},
                    {"through_month": 6, "percent": "50"},
                ],
            )

    def test_the_last_tier_ends_within_the_months(self):
        with pytest.raises(ValidationError, match="cannot end after"):
            ServiceCommitmentDefinition(
                months=12,
                text=TEXT,
                repayment="tiers",
                tiers=[{"through_month": 13, "percent": "100"}],
            )

    def test_another_rule_drops_tiers_left_behind(self):
        terms = ServiceCommitmentDefinition(
            months=12,
            text=TEXT,
            repayment="prorated",
            tiers=[{"through_month": 6, "percent": "100"}],
        )
        assert terms.tiers is None

    def test_the_rule_defaults_to_full(self):
        assert ServiceCommitmentDefinition(months=12, text=TEXT).repayment == "full"


@pytest.mark.unit
class TestTheEntry:
    def test_a_repayment_needs_an_amount_and_a_day(self):
        with pytest.raises(ValidationError, match="amount repaid"):
            RepaymentRecord(kind="repaid", expected_outstanding="400.00")
        with pytest.raises(ValidationError, match="day the repayment came in"):
            RepaymentRecord(kind="repaid", amount="100", expected_outstanding="400")

    def test_a_waiver_needs_a_reason_and_takes_no_amount(self):
        with pytest.raises(ValidationError, match="why the rest is waived"):
            RepaymentRecord(kind="waived", note="  ", expected_outstanding="400")
        waiver = RepaymentRecord(
            kind="waived",
            amount="10",
            received_on=date(2026, 1, 1),
            note="Moved for work",
            expected_outstanding="400",
        )
        assert waiver.amount is None
        assert waiver.received_on is None


def _owing(due="400.00", requested_by="alice"):
    return SimpleNamespace(
        id="r1",
        organization_id="org",
        requested_by=requested_by,
        repayment_due=Decimal(due),
        repayments=[],
        repayment_settled_at=None,
    )


def _repay(request, *, kind="repaid", amount="100.00", expected="400.00", by="tr"):
    return record_repayment(
        request,
        kind=kind,
        amount=Decimal(amount) if amount else None,
        received_on=date(2026, 3, 1) if kind == "repaid" else None,
        method="Check",
        reference="1201",
        note="Moved away" if kind == "waived" else None,
        expected_outstanding=Decimal(expected),
        recorded_by=by,
    )


@pytest.mark.unit
class TestRecording:
    def test_a_repayment_lowers_what_is_owed(self):
        request = _owing()
        _repay(request)
        assert repayment_outstanding(request) == Decimal("300.00")
        assert request.repayment_settled_at is None

    def test_the_same_entry_twice_is_refused(self):
        request = _owing()
        _repay(request)
        with pytest.raises(ValueError, match="has changed"):
            _repay(request)
        assert repayment_outstanding(request) == Decimal("300.00")

    def test_more_than_is_owed_is_refused(self):
        with pytest.raises(ValueError, match="Only 400.00 is owed"):
            _repay(_owing(), amount="400.01")

    def test_a_waiver_covers_the_rest_and_settles_it(self):
        request = _owing()
        _repay(request)
        waiver = _repay(request, kind="waived", amount=None, expected="300.00")
        assert waiver.kind == RepaymentKind.WAIVED
        assert waiver.amount == Decimal("300.00")
        assert waiver.method is None
        assert repayment_outstanding(request) == Decimal("0.00")
        assert request.repayment_settled_at is not None
        with pytest.raises(ValueError, match="Nothing is owed"):
            _repay(request, expected="0.00")

    def test_a_full_repayment_settles_it(self):
        request = _owing()
        _repay(request, amount="400.00")
        assert request.repayment_settled_at is not None

    def test_nobody_records_on_their_own_request(self):
        with pytest.raises(ValueError, match="Someone else must"):
            _repay(_owing(requested_by="tr"))

    def test_nothing_to_record_where_nothing_was_owed(self):
        request = _owing()
        request.repayment_due = None
        assert repayment_outstanding(request) is None
        with pytest.raises(ValueError, match="Nothing is owed"):
            _repay(request)


# ----------------------------------------------------------------------
# The daily check, against the database
# ----------------------------------------------------------------------


async def _today(db, dept) -> date:
    return org_today(await db.get(Organization, dept["org_id"]))


async def _committed(
    db, dept, *, ends_in_days, months=12, repayment="full", tiers=None, stages=None
):
    """A $1,000 request for a course ending ``ends_in_days`` from today,
    with a vendor deposit and a member balance, whose commitment counts
    from the course end; agreed to by the member and approved."""
    commitment = {
        "months": months,
        "startsFrom": "course_end",
        "text": TEXT,
        "repayment": repayment,
    }
    if tiers is not None:
        commitment["tiers"] = tiers
    request_type = await _type(
        db,
        dept,
        payoutStages=stages or VENDOR_DEPOSIT,
        serviceCommitment=commitment,
    )
    end = await _today(db, dept) + timedelta(days=ends_in_days)
    filed = await _file(
        db,
        dept,
        request_type["id"],
        amount="1000.00",
        vendor="County EMS",
        startDate=(end - timedelta(days=60)).isoformat(),
        endDate=end.isoformat(),
    )
    async with _client(db, dept["alice"]) as client:
        submitted = await client.post(
            f"/finance/reimbursement-requests/{filed['id']}/submit",
            json={"acceptedCommitment": TEXT},
        )
    assert submitted.status_code == 200, submitted.text
    async with _client(db, dept["chief"]) as client:
        resp = await client.post(
            f"/finance/approvals/manual/{RR.value}/{filed['id']}/approve", json={}
        )
    assert resp.status_code == 204, resp.text
    return filed


async def _deposit_paid(db, dept, request_id):
    check_id = await _vendor_check(db, dept, request_id, 1)
    await FinanceService(db).issue_check(
        check_id, dept["org_id"], "1001", acted_by=dept["deputy"].id
    )


async def _leaves(db, dept, status=UserStatus.DROPPED_VOLUNTARY):
    # A bulk update, so the member's loaded row keeps the positions their
    # own requests in a test authenticate with.
    await db.execute(
        update(User)
        .where(User.id == dept["alice"].id)
        .values(status=status, status_changed_at=datetime.now(timezone.utc))
        .execution_options(synchronize_session=False)
    )


async def _run(db, dept) -> tuple[int, AsyncMock]:
    sent = AsyncMock(return_value=1)
    with patch(SEND, sent):
        changed = await run_for_org(db, await db.get(Organization, dept["org_id"]))
    return changed, sent


def _subjects(sent: AsyncMock) -> list[str]:
    return [call.kwargs["subject"] for call in sent.await_args_list]


async def _record(db, user, request_id, **body):
    async with _client(db, user) as client:
        return await client.post(
            f"/finance/reimbursement-requests/{request_id}/repayments", json=body
        )


@pytest.mark.integration
class TestTheDailyCheck:
    async def test_leaving_before_the_course_ends_owes_what_was_paid(
        self, db_session, dept
    ):
        filed = await _committed(db_session, dept, ends_in_days=30)
        await _deposit_paid(db_session, dept, filed["id"])
        assert (await _line(db_session, dept)).amount_encumbered == Decimal("600.00")
        await _leaves(db_session, dept)

        changed, sent = await _run(db_session, dept)

        assert changed == 1
        request = await _reread(db_session, ReimbursementRequest, filed["id"])
        assert request.status == ReimbursementRequestStatus.MEMBER_LEFT
        assert request.member_left_on == await _today(db_session, dept)
        assert request.repayment_due == Decimal("400.00")
        line = await _line(db_session, dept)
        assert line.amount_encumbered == Decimal("0.00")
        assert line.amount_spent == Decimal("400.00")
        assert _subjects(sent) == ["Repayment due: EMT-Basic course"]
        recipients = {u.id for u in sent.await_args.args[1]}
        assert recipients == {dept["treasurer"].id, dept["deputy"].id}
        detail = (await _get(db_session, dept["treasurer"], filed["id"])).json()
        assert detail["status"] == "member_left"
        assert detail["repaymentOutstanding"] == "400.00"
        assert detail["canRecordRepayment"] is True
        assert [p["state"] for p in detail["payouts"]] == ["paid", "closed"]

    async def test_a_second_run_changes_nothing(self, db_session, dept):
        filed = await _committed(db_session, dept, ends_in_days=30)
        await _deposit_paid(db_session, dept, filed["id"])
        await _leaves(db_session, dept)
        await _run(db_session, dept)

        changed, sent = await _run(db_session, dept)

        assert changed == 0
        assert sent.await_count == 0
        request = await _reread(db_session, ReimbursementRequest, filed["id"])
        assert request.repayment_due == Decimal("400.00")
        assert (await _line(db_session, dept)).amount_encumbered == Decimal("0.00")

    async def test_during_the_months_a_pro_rated_share_is_owed(self, db_session, dept):
        # The course ended 100 days ago: three whole months of twelve served.
        filed = await _committed(
            db_session, dept, ends_in_days=-100, repayment="prorated"
        )
        await _deposit_paid(db_session, dept, filed["id"])
        await _leaves(db_session, dept, UserStatus.RETIRED)

        await _run(db_session, dept)

        request = await _reread(db_session, ReimbursementRequest, filed["id"])
        assert request.repayment_due == Decimal("300.00")

    async def test_after_the_months_end_nothing_is_owed(self, db_session, dept):
        filed = await _committed(db_session, dept, ends_in_days=-400)
        await _deposit_paid(db_session, dept, filed["id"])
        await _leaves(db_session, dept, UserStatus.ARCHIVED)

        changed, sent = await _run(db_session, dept)

        assert changed == 1
        assert sent.await_count == 0
        request = await _reread(db_session, ReimbursementRequest, filed["id"])
        # The months were served, so the stages already earned stay open.
        assert request.status == ReimbursementRequestStatus.APPROVED
        assert request.repayment_due is None
        assert request.member_left_on is not None
        assert (await _line(db_session, dept)).amount_encumbered == Decimal("600.00")

    async def test_leaving_with_nothing_paid_closes_it_and_owes_nothing(
        self, db_session, dept
    ):
        filed = await _committed(db_session, dept, ends_in_days=30)
        await _leaves(db_session, dept, UserStatus.DROPPED_INVOLUNTARY)

        changed, sent = await _run(db_session, dept)

        assert changed == 1
        request = await _reread(db_session, ReimbursementRequest, filed["id"])
        assert request.status == ReimbursementRequestStatus.MEMBER_LEFT
        assert request.repayment_due is None
        assert (await _line(db_session, dept)).amount_encumbered == Decimal("0.00")
        assert _subjects(sent) == ["Member left during commitment: EMT-Basic course"]
        assert "Nothing had been paid" in sent.await_args.kwargs["text_body"]

    async def test_a_payment_the_rule_forgives_is_not_called_unpaid(
        self, db_session, dept
    ):
        filed = await _committed(
            db_session,
            dept,
            ends_in_days=-100,
            repayment="tiers",
            tiers=[{"throughMonth": 12, "percent": "0"}],
        )
        await _deposit_paid(db_session, dept, filed["id"])
        await _leaves(db_session, dept)

        _, sent = await _run(db_session, dept)

        body = sent.await_args.kwargs["text_body"]
        assert "Nothing had been paid" not in body
        assert "they owe nothing back on what was paid" in body

    @pytest.mark.parametrize("status", [UserStatus.LEAVE, UserStatus.SUSPENDED])
    async def test_leave_and_suspension_are_not_leaving(self, db_session, dept, status):
        filed = await _committed(db_session, dept, ends_in_days=30)
        await _leaves(db_session, dept, status)

        changed, _sent = await _run(db_session, dept)

        assert changed == 0
        request = await _reread(db_session, ReimbursementRequest, filed["id"])
        assert request.status == ReimbursementRequestStatus.APPROVED
        assert request.member_left_on is None

    async def test_a_payment_under_way_holds_it_open(self, db_session, dept):
        filed = await _committed(db_session, dept, ends_in_days=30)
        await _vendor_check(db_session, dept, filed["id"], 1)
        await _leaves(db_session, dept)

        changed, _sent = await _run(db_session, dept)

        assert changed == 0
        request = await _reread(db_session, ReimbursementRequest, filed["id"])
        assert request.status == ReimbursementRequestStatus.APPROVED
        assert request.member_left_on is None
        assert (await _line(db_session, dept)).amount_encumbered == Decimal("1000.00")

    async def test_a_request_without_a_commitment_is_left_alone(self, db_session, dept):
        request_type = await _type(db_session, dept, payoutStages=VENDOR_DEPOSIT)
        filed = await _file(
            db_session, dept, request_type["id"], amount="1000.00", vendor="County EMS"
        )
        async with _client(db_session, dept["alice"]) as client:
            submitted = await client.post(
                f"/finance/reimbursement-requests/{filed['id']}/submit"
            )
        assert submitted.status_code == 200, submitted.text
        async with _client(db_session, dept["chief"]) as client:
            await client.post(
                f"/finance/approvals/manual/{RR.value}/{filed['id']}/approve", json={}
            )
        await _leaves(db_session, dept)

        changed, _sent = await _run(db_session, dept)

        assert changed == 0


@pytest.mark.integration
class TestAfterTheMemberLeft:
    async def test_a_voided_check_on_a_paid_request_holds_nothing_again(
        self, db_session, dept
    ):
        filed = await _committed(
            db_session, dept, ends_in_days=30, stages=VENDOR_IN_FULL
        )
        await _verified(db_session, filed["id"])
        await _deposit_paid(db_session, dept, filed["id"])
        paid = await _reread(db_session, ReimbursementRequest, filed["id"])
        assert paid.status == ReimbursementRequestStatus.PAID
        await _leaves(db_session, dept)
        await _run(db_session, dept)
        check = (
            await db_session.execute(
                select(CheckRequest).where(
                    CheckRequest.organization_id == dept["org_id"]
                )
            )
        ).scalar_one()

        await FinanceService(db_session).void_check(check.id, dept["org_id"])

        line = await _line(db_session, dept)
        assert line.amount_spent == Decimal("0.00")
        assert line.amount_encumbered == Decimal("0.00")
        request = await _reread(db_session, ReimbursementRequest, filed["id"])
        assert request.status == ReimbursementRequestStatus.MEMBER_LEFT
        assert request.repayment_due == Decimal("1000.00")

    async def test_a_voided_report_check_closes_the_report(self, db_session, dept):
        filed = await _committed(
            db_session, dept, ends_in_days=30, stages=MEMBER_DEPOSIT
        )
        report_id, check_id = await _member_deposit_by_check(
            db_session, dept, filed["id"]
        )
        await _leaves(db_session, dept)
        await _run(db_session, dept)

        await FinanceService(db_session).void_check(check_id, dept["org_id"])

        report = await _reread(db_session, ExpenseReport, report_id)
        assert report.status == ExpenseReportStatus.CANCELLED
        line = await _line(db_session, dept)
        assert line.amount_spent == Decimal("0.00")
        assert line.amount_encumbered == Decimal("0.00")


@pytest.mark.integration
class TestRecordingRepayments:
    async def _owing(self, db, dept):
        filed = await _committed(db, dept, ends_in_days=30)
        await _deposit_paid(db, dept, filed["id"])
        await _leaves(db, dept)
        await _run(db, dept)
        return filed

    async def test_the_finance_office_records_and_then_waives(self, db_session, dept):
        filed = await self._owing(db_session, dept)
        repaid = {
            "kind": "repaid",
            "amount": "150.00",
            "receivedOn": (await _today(db_session, dept)).isoformat(),
            "method": "Check",
            "reference": "4411",
            "expectedOutstanding": "400.00",
        }

        first = await _record(db_session, dept["treasurer"], filed["id"], **repaid)
        assert first.status_code == 200, first.text
        assert first.json()["repaymentOutstanding"] == "250.00"
        # The same tap again finds a different amount owed.
        again = await _record(db_session, dept["treasurer"], filed["id"], **repaid)
        assert again.status_code == 400, again.text
        assert "has changed" in again.json()["detail"]

        waived = await _record(
            db_session,
            dept["deputy"],
            filed["id"],
            kind="waived",
            note="Moved out of state for work",
            expectedOutstanding="250.00",
        )
        assert waived.status_code == 200, waived.text
        body = waived.json()
        assert body["repaymentOutstanding"] == "0.00"
        assert body["repaymentSettledAt"] is not None
        assert body["canRecordRepayment"] is False
        assert [(r["kind"], r["amount"]) for r in body["repayments"]] == [
            ("repaid", "150.00"),
            ("waived", "250.00"),
        ]

    async def test_a_repayment_dated_after_today_is_refused(self, db_session, dept):
        filed = await self._owing(db_session, dept)
        later = (await _today(db_session, dept)) + timedelta(days=1)

        resp = await _record(
            db_session,
            dept["treasurer"],
            filed["id"],
            kind="repaid",
            amount="10.00",
            receivedOn=later.isoformat(),
            expectedOutstanding="400.00",
        )

        assert resp.status_code == 400, resp.text
        assert "after today" in resp.json()["detail"]

    async def test_the_member_cannot_record_one(self, db_session, dept):
        filed = await self._owing(db_session, dept)
        # Rejoined, so they may sign in and try.
        await _leaves(db_session, dept, UserStatus.ACTIVE)

        resp = await _record(
            db_session,
            dept["alice"],
            filed["id"],
            kind="waived",
            note="Please",
            expectedOutstanding="400.00",
        )

        assert resp.status_code == 403, resp.text
        shown = (await _get(db_session, dept["alice"], filed["id"])).json()
        assert shown["canRecordRepayment"] is False
        assert shown["repaymentOutstanding"] == "400.00"


def _migration():
    path = (
        Path(__file__).parents[1] / "alembic/versions/"
        "20261224_0348_1c5c29f79f15_reimbursement_request_repayment.py"
    )
    spec = importlib.util.spec_from_file_location("rr_repayment_migration", path)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.mark.unit
class TestDowngrade:
    @pytest.mark.parametrize("counts", [(1, 0), (0, 2)])
    def test_it_refuses_once_a_departure_or_repayment_is_on_record(
        self, monkeypatch, counts
    ):
        migration = _migration()
        bind = MagicMock()
        bind.scalar.side_effect = list(counts)
        monkeypatch.setattr(migration.op, "get_bind", lambda: bind, raising=False)
        monkeypatch.setattr(migration, "_has_table", lambda name: True)

        with pytest.raises(RuntimeError, match="Restore the database backup"):
            migration._refuse_departures()

    def test_it_goes_ahead_while_there_is_none(self, monkeypatch):
        migration = _migration()
        bind = MagicMock()
        bind.scalar.side_effect = [0, 0]
        monkeypatch.setattr(migration.op, "get_bind", lambda: bind, raising=False)
        monkeypatch.setattr(migration, "_has_table", lambda name: True)

        migration._refuse_departures()
