"""Grant overrun cover: exports, QuickBooks Online and reports.

A covered payment is two charges: the grant line takes its portion, the cover
line the rest, and every ledger that follows the money has to say so. The
short grant line has 400 left and the request is for 1,000, so approval fixes
400 / 600 unless a test says otherwise. Payments are dated in March 2026
(``PAID``) so nothing here reads the clock.
"""

import csv
import io
from datetime import date
from decimal import Decimal

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

import tests.test_quickbooks_online_sync as qbo_tests
from app.core.config import settings
from app.models.finance import (
    Budget,
    BudgetCategory,
    CheckRequest,
    CheckRequestStatus,
    ExpenseReportStatus,
    ExportMapping,
    ExportMappingType,
    FunctionalClass,
    PurchaseRequest,
)
from app.models.grant import GrantBudgetItem
from app.services.finance_report_service import FinanceReportService
from app.services.finance_service import FinanceService, charge_parts
from tests import test_grant_cover_money_cr as money_cr
from tests import test_grant_cover_money_pr as money_pr
from tests import test_grant_overrun_cover_charging as cover_charging
from tests.test_finance_quickbooks_export import PAID, RANGE, make_books
from tests.test_quickbooks_online_sync import FakeIntuit, _bodies, _connect, _run

D = Decimal

env = cover_charging.env
money = money_pr.money


@pytest.fixture
async def accounts(db_session, env):
    """Accounts for both lines: the grant line's own, the cover line's from its
    category and a mapping for its paid-from side."""
    db = db_session
    line = await db.get(GrantBudgetItem, env["short_line"])
    line.qb_account_name = "Grant Equipment"
    line.qb_offset_account_name = "Grant Checking"
    cover = await db.get(Budget, env["owned"])
    category = await db.get(BudgetCategory, cover.category_id)
    category.qb_account_name = "Gear Expense"
    mapping = ExportMapping(
        organization_id=env["org_id"],
        internal_category="Gear",
        qb_account_name="Unused, the category names its own",
        qb_offset_account_name="Operating Checking",
        mapping_type=ExportMappingType.EXPENSE,
    )
    db.add(mapping)
    await db.flush()
    return {"grant": line, "category": category, "mapping": mapping}


async def _export(db: AsyncSession, org_id: str, user_id: str) -> list[list[str]]:
    stream = await FinanceService(db).generate_export(org_id, user_id, *RANGE)
    content = "".join([chunk async for chunk in stream])
    return list(csv.reader(io.StringIO(content)))


def _rows_for(rows: list[list[str]], number: str) -> list[list[str]]:
    return [row for row in rows if row[0] == number]


async def _paid_request(db, env, money, paid="1000") -> PurchaseRequest:
    pr = await money_pr._approved(db, env, money)
    pr = await money_pr._pay(db, env, pr, paid)
    pr.paid_at = PAID
    await db.flush()
    return pr


async def _issued_check(db, env, money):
    cr = await money_cr._approved(db, env, money)
    cr = await money_cr._issue(db, env, cr)
    cr.check_date = PAID
    await db.flush()
    return cr


@pytest.mark.unit
class TestChargeParts:
    def _doc(self, **fields):
        return PurchaseRequest(**fields)

    def test_an_uncovered_document_is_one_part(self):
        doc = self._doc(budget_id="b1", grant_budget_item_id=None)
        assert charge_parts(doc, D("50")) == [("b1", None, D("50"))]

    def test_a_covered_document_is_its_two_parts_summing_to_the_payment(self):
        doc = self._doc(
            grant_budget_item_id="g1",
            cover_budget_id="c1",
            grant_portion=D("400"),
            cover_portion=D("600"),
        )
        assert charge_parts(doc, D("1000")) == [
            (None, "g1", D("400")),
            ("c1", None, D("600")),
        ]

    def test_a_payment_below_the_grant_portion_never_touches_the_cover(self):
        doc = self._doc(
            grant_budget_item_id="g1",
            cover_budget_id="c1",
            grant_portion=D("400"),
            cover_portion=D("600"),
        )
        assert charge_parts(doc, D("300")) == [(None, "g1", D("300"))]

    def test_an_excess_goes_to_the_grant_line(self):
        doc = self._doc(
            grant_budget_item_id="g1",
            cover_budget_id="c1",
            grant_portion=D("400"),
            cover_portion=D("600"),
        )
        assert charge_parts(doc, D("1100")) == [
            (None, "g1", D("500")),
            ("c1", None, D("600")),
        ]


@pytest.mark.integration
class TestCsvExport:
    async def test_a_paid_split_request_posts_each_line_to_its_own_accounts(
        self, db_session, env, money, accounts
    ):
        pr = await _paid_request(db_session, env, money, "1000")

        rows = await _export(db_session, env["org_id"], env["treasurer"].id)

        entry = _rows_for(rows, pr.request_number)
        assert [r[3:6] for r in entry] == [
            ["Grant Equipment", "400.00", ""],
            ["Grant Checking", "", "400.00"],
            ["Gear Expense", "600.00", ""],
            ["Operating Checking", "", "600.00"],
        ]
        debits = sum(D(r[4] or "0") for r in entry)
        credits = sum(D(r[5] or "0") for r in entry)
        assert debits == credits == D("1000")

    async def test_the_two_lines_sum_to_a_paid_amount_that_differs_from_the_estimate(
        self, db_session, env, money, accounts
    ):
        pr = await _paid_request(db_session, env, money, "1100")

        entry = _rows_for(
            await _export(db_session, env["org_id"], env["treasurer"].id),
            pr.request_number,
        )

        # The grant takes the excess; the cover line never goes past its share.
        assert [r[3:6] for r in entry if r[4]] == [
            ["Grant Equipment", "500.00", ""],
            ["Gear Expense", "600.00", ""],
        ]

    async def test_a_payment_within_the_grant_portion_posts_only_the_grant(
        self, db_session, env, money, accounts
    ):
        pr = await _paid_request(db_session, env, money, "300")

        entry = _rows_for(
            await _export(db_session, env["org_id"], env["treasurer"].id),
            pr.request_number,
        )

        assert [r[3:6] for r in entry] == [
            ["Grant Equipment", "300.00", ""],
            ["Grant Checking", "", "300.00"],
        ]

    async def test_a_cover_line_with_no_account_refuses_the_export(
        self, db_session, env, money, accounts
    ):
        await _paid_request(db_session, env, money, "1000")
        accounts["mapping"].qb_offset_account_name = None
        await db_session.flush()

        with pytest.raises(ValueError, match="Gear"):
            await _export(db_session, env["org_id"], env["treasurer"].id)

    async def test_an_issued_split_check_posts_two_lines_and_a_void_reverses_both(
        self, db_session, env, money, accounts
    ):
        cr = await _issued_check(db_session, env, money)

        rows = await _export(db_session, env["org_id"], env["treasurer"].id)
        entry = _rows_for(rows, cr.request_number)
        assert [r[3:6] for r in entry] == [
            ["Grant Equipment", "400.00", ""],
            ["Grant Checking", "", "400.00"],
            ["Gear Expense", "600.00", ""],
            ["Operating Checking", "", "600.00"],
        ]
        # Two lines cannot be stored as one pair, so none is stored and the
        # split is worked out again from the portions.
        await db_session.refresh(cr)
        assert cr.qb_exported_at is not None
        assert (cr.qb_export_account, cr.qb_export_offset_account) == (None, None)

        await FinanceService(db_session).void_check(cr.id, env["org_id"])
        cr.voided_at = PAID
        await db_session.flush()
        voids = _rows_for(
            await _export(db_session, env["org_id"], env["treasurer"].id),
            f"{cr.request_number}-V",
        )
        assert [r[3:6] for r in voids] == [
            ["Grant Checking", "400.00", ""],
            ["Grant Equipment", "", "400.00"],
            ["Operating Checking", "600.00", ""],
            ["Gear Expense", "", "600.00"],
        ]

    async def test_a_report_claiming_a_split_request_exports_its_two_lines(
        self, db_session, env, money, accounts
    ):
        pr = await money_pr._approved(db_session, env, money)
        service = FinanceService(db_session)
        report = await service.create_reimbursement_report(
            pr.id, env["org_id"], env["member"].id, requester_scope=None
        )
        report.status = ExpenseReportStatus.APPROVED
        await db_session.flush()
        await service.mark_expense_paid(
            report.id, env["org_id"], "check", acted_by=env["treasurer"].id
        )
        report.paid_at = PAID
        await db_session.flush()

        entry = _rows_for(
            await _export(db_session, env["org_id"], env["treasurer"].id),
            report.report_number,
        )

        assert sorted(r[3:6] for r in entry if r[4]) == [
            ["Gear Expense", "600.00", ""],
            ["Grant Equipment", "400.00", ""],
        ]

    async def test_an_uncovered_purchase_exports_exactly_as_before(self, db_session):
        books = await make_books(db_session)

        rows = await _export(db_session, books["org_id"], books["user_id"])

        assert _rows_for(rows, "PR-2026-0001") == [
            [
                "PR-2026-0001",
                "03/10/2026",
                "CPR instructor",
                "Training Expense",
                "240.50",
                "",
                "Red Cross",
            ],
            [
                "PR-2026-0001",
                "03/10/2026",
                "CPR instructor",
                "Operating Checking",
                "",
                "240.50",
                "Red Cross",
            ],
        ]


@pytest.fixture
def _qbo_accounts(monkeypatch):
    monkeypatch.setattr(settings, "QBO_CLIENT_ID", "client-abc")
    monkeypatch.setattr(settings, "QBO_CLIENT_SECRET", "secret-xyz")
    monkeypatch.setattr(
        settings,
        "QBO_REDIRECT_URI",
        "https://app.example.org/api/v1/finance/quickbooks/oauth/callback",
    )
    monkeypatch.setattr(settings, "QBO_ENVIRONMENT", "sandbox")
    monkeypatch.setattr(
        qbo_tests,
        "ACCOUNTS",
        [
            *qbo_tests.ACCOUNTS,
            {"Id": "70", "Name": "Grant Equipment", "AccountType": "Expense"},
            {"Id": "71", "Name": "Gear Expense", "AccountType": "Expense"},
        ],
    )


@pytest.mark.integration
@pytest.mark.usefixtures("_qbo_accounts")
class TestQuickBooksOnline:
    async def test_a_split_request_posts_one_line_per_charge(
        self, db_session, env, money, accounts
    ):
        # A QuickBooks purchase is paid from one account, so both lines share it.
        accounts["grant"].qb_offset_account_name = "Operating Checking"
        pr = await _paid_request(db_session, env, money, "1000")
        pr.vendor = "Red Cross"
        await db_session.flush()
        await _connect(db_session, env["org_id"])
        intuit = FakeIntuit()

        counts = await _run(db_session, env["org_id"], intuit)

        assert counts["posted"] == 1, counts
        purchase = _bodies(intuit)[pr.request_number]
        lines = purchase["Line"]
        assert [
            (
                line["AccountBasedExpenseLineDetail"]["AccountRef"]["value"],
                Decimal(str(line["Amount"])),
            )
            for line in lines
        ] == [("70", D("400")), ("71", D("600"))]
        assert sum(Decimal(str(line["Amount"])) for line in lines) == D("1000")


@pytest.mark.integration
class TestVoidUsesTheAccountsExportedWith:
    async def test_a_mapping_changed_after_export_does_not_move_the_reversal(
        self, db_session, env, money, accounts
    ):
        cr = await _issued_check(db_session, env, money)
        await _export(db_session, env["org_id"], env["treasurer"].id)

        # The department re-maps both lines before the void goes out.
        accounts["category"].qb_account_name = "Renamed Expense"
        accounts["mapping"].qb_offset_account_name = "Renamed Checking"
        accounts["grant"].qb_account_name = "Renamed Grant"
        accounts["grant"].qb_offset_account_name = "Renamed Grant Checking"
        await db_session.flush()
        await FinanceService(db_session).void_check(cr.id, env["org_id"])
        cr.voided_at = PAID
        await db_session.flush()

        voids = _rows_for(
            await _export(db_session, env["org_id"], env["treasurer"].id),
            f"{cr.request_number}-V",
        )

        assert [r[3:6] for r in voids] == [
            ["Grant Checking", "400.00", ""],
            ["Grant Equipment", "", "400.00"],
            ["Operating Checking", "600.00", ""],
            ["Gear Expense", "", "600.00"],
        ]


@pytest.mark.integration
class TestReports:
    async def test_a_purchase_paid_at_zero_counts_nothing_not_its_estimate(
        self, db_session
    ):
        books = await make_books(db_session)
        service = FinanceReportService(db_session)

        async def total() -> D:
            report = await service.functional_expenses(
                books["org_id"], date(2026, 3, 1), date(2026, 3, 31)
            )
            return sum((c["total"] for c in report["classes"]), D("0"))

        before = await total()
        books["purchase"].actual_amount = D("0.00")
        await db_session.flush()

        assert await total() == before - D("240.50")

    async def test_budget_vs_actual_counts_only_the_cover_part_on_the_cover_line(
        self, db_session, env, money, accounts
    ):
        await _paid_request(db_session, env, money, "1000")

        report = await FinanceReportService(db_session).budget_vs_actual(
            env["org_id"], env["year"], date(2026, 3, 31)
        )

        by_id = {row["budget_id"]: row for row in report["rows"]}
        assert by_id[env["owned"]]["spent"] == D("600.00")

    async def test_a_voided_split_check_comes_off_the_cover_line_from_its_date(
        self, db_session, env, money, accounts
    ):
        cr = await _issued_check(db_session, env, money)
        service = FinanceReportService(db_session)

        issued = await service.budget_vs_actual(
            env["org_id"], env["year"], date(2026, 3, 31)
        )
        assert {r["budget_id"]: r for r in issued["rows"]}[env["owned"]]["spent"] == D(
            "600.00"
        )

        await FinanceService(db_session).void_check(cr.id, env["org_id"])
        cr.voided_at = PAID.replace(month=4)
        await db_session.flush()
        after = await service.budget_vs_actual(
            env["org_id"], env["year"], date(2026, 4, 30)
        )
        assert {r["budget_id"]: r for r in after["rows"]}[env["owned"]]["spent"] == D(
            "0.00"
        )

    async def test_the_cover_lines_transactions_list_the_cover_amount(
        self, db_session, env, money, accounts
    ):
        pr = await money_pr._approved(db_session, env, money)
        service = FinanceService(db_session)

        held = await service.list_budget_transactions(
            env["owned"], env["org_id"], 50, 0
        )
        assert [(i["entity_id"], i["amount"], i["effect"]) for i in held["items"]] == [
            (pr.id, D("600"), "encumbered")
        ]

        await money_pr._pay(db_session, env, pr, "1000")
        paid = await service.list_budget_transactions(
            env["owned"], env["org_id"], 50, 0
        )
        assert [(i["entity_id"], i["amount"], i["effect"]) for i in paid["items"]] == [
            (pr.id, D("600"), "spent")
        ]

    async def test_a_payment_within_the_grant_portion_is_not_on_the_cover_line(
        self, db_session, env, money, accounts
    ):
        # One request paid within its grant portion, one paid in full: only the
        # second moved the cover line, and by its cover part alone.
        await _paid_request(db_session, env, money, "300")
        spent = await money_pr._approved(db_session, env, money)
        await money_pr._pay(db_session, env, spent, "1000")

        listed = await FinanceService(db_session).list_budget_transactions(
            env["owned"], env["org_id"], 50, 0
        )

        # The first took 300 of the grant's 400, so the second's cover is 900.
        assert [(i["entity_id"], i["amount"]) for i in listed["items"]] == [
            (spent.id, D("900"))
        ]

    async def test_a_split_check_is_listed_on_the_cover_line_with_its_cover_amount(
        self, db_session, env, money, accounts
    ):
        cr = await _issued_check(db_session, env, money)

        listed = await FinanceService(db_session).list_budget_transactions(
            env["owned"], env["org_id"], 50, 0
        )

        assert [
            (i["entity_id"], i["amount"], i["effect"]) for i in listed["items"]
        ] == [(cr.id, D("600"), "spent")]
        assert cr.status == CheckRequestStatus.ISSUED

    async def test_functional_expenses_split_a_payment_by_each_lines_class(
        self, db_session, env, money, accounts
    ):
        accounts["grant"].functional_class = FunctionalClass.FUNDRAISING
        accounts["category"].functional_class = FunctionalClass.PROGRAM
        await db_session.flush()
        await _paid_request(db_session, env, money, "1000")

        report = await FinanceReportService(db_session).functional_expenses(
            env["org_id"], date(2026, 3, 1), date(2026, 3, 31)
        )

        by_class = {c["functional_class"]: c["total"] for c in report["classes"]}
        assert by_class["fundraising"] == D("400.00")
        assert by_class["program"] == D("600.00")


async def _paid_claim(db, env, money):
    """A report claiming back the covered request in full, paid in March."""
    pr = await money_pr._approved(db, env, money)
    service = FinanceService(db)
    report = await service.create_reimbursement_report(
        pr.id, env["org_id"], env["member"].id, requester_scope=None
    )
    report.status = ExpenseReportStatus.APPROVED
    await db.flush()
    await service.mark_expense_paid(
        report.id, env["org_id"], "check", acted_by=env["treasurer"].id
    )
    report.paid_at = PAID
    await db.flush()
    return pr, report


@pytest.mark.integration
class TestAClaimOnACoveredRequestInTheLedgers:
    """The report names only the grant line; every ledger divides its claim
    by the request's portions, as paying it did."""

    async def test_budget_vs_actual_puts_the_cover_part_on_the_cover_line(
        self, db_session, env, money, accounts
    ):
        await _paid_claim(db_session, env, money)

        report = await FinanceReportService(db_session).budget_vs_actual(
            env["org_id"], env["year"], date(2026, 3, 31)
        )

        by_id = {row["budget_id"]: row for row in report["rows"]}
        assert by_id[env["owned"]]["spent"] == D("600.00")

    async def test_the_cover_lines_transactions_list_the_claims_cover_part(
        self, db_session, env, money, accounts
    ):
        _, report = await _paid_claim(db_session, env, money)

        listed = await FinanceService(db_session).list_budget_transactions(
            env["owned"], env["org_id"], 50, 0
        )

        assert [
            (i["entity_id"], i["amount"], i["effect"]) for i in listed["items"]
        ] == [(report.id, D("600"), "spent")]

    async def test_functional_expenses_divide_the_claim(
        self, db_session, env, money, accounts
    ):
        accounts["grant"].functional_class = FunctionalClass.FUNDRAISING
        accounts["category"].functional_class = FunctionalClass.PROGRAM
        await db_session.flush()
        await _paid_claim(db_session, env, money)

        report = await FinanceReportService(db_session).functional_expenses(
            env["org_id"], date(2026, 3, 1), date(2026, 3, 31)
        )

        by_class = {c["functional_class"]: c["total"] for c in report["classes"]}
        assert by_class["fundraising"] == D("400.00")
        assert by_class["program"] == D("600.00")


@pytest.mark.integration
@pytest.mark.usefixtures("_qbo_accounts")
class TestAClaimOnACoveredRequestInQuickBooksOnline:
    async def test_the_claims_one_line_posts_as_the_two_parts(
        self, db_session, env, money, accounts
    ):
        accounts["grant"].qb_offset_account_name = "Operating Checking"
        _, report = await _paid_claim(db_session, env, money)
        await _connect(db_session, env["org_id"])
        intuit = FakeIntuit()

        counts = await _run(db_session, env["org_id"], intuit)

        assert counts["posted"] >= 1, counts
        lines = _bodies(intuit)[report.report_number]["Line"]
        assert [
            (
                line["AccountBasedExpenseLineDetail"]["AccountRef"]["value"],
                Decimal(str(line["Amount"])),
            )
            for line in lines
        ] == [("70", D("400")), ("71", D("600"))]


@pytest.mark.integration
class TestAClaimOnACoveredRequestInTheCsvExport:
    async def test_a_reimbursement_check_posts_the_claim_as_its_two_parts(
        self, db_session, env, money, accounts
    ):
        pr = await money_pr._approved(db_session, env, money)
        service = FinanceService(db_session)
        report = await service.create_reimbursement_report(
            pr.id, env["org_id"], env["member"].id, requester_scope=None
        )
        report.status = ExpenseReportStatus.APPROVED
        await db_session.flush()
        check = CheckRequest(
            organization_id=env["org_id"],
            fiscal_year_id=env["year"],
            request_number="CK-CLAIM",
            requested_by=env["member"].id,
            payee_name="Member",
            amount=D("1000"),
            expense_report_id=report.id,
            status=CheckRequestStatus.APPROVED,
        )
        db_session.add(check)
        await db_session.flush()
        await service.issue_check(
            check.id, env["org_id"], "1001", acted_by=env["treasurer"].id
        )
        check.check_date = PAID
        await db_session.flush()

        rows = await _export(db_session, env["org_id"], env["treasurer"].id)

        assert sorted(r[3:6] for r in _rows_for(rows, "CK-CLAIM") if r[4]) == [
            ["Gear Expense", "600.00", ""],
            ["Grant Equipment", "400.00", ""],
        ]


async def _export_limited(db, env, max_rows):
    stream = await FinanceService(db).generate_export(
        env["org_id"], env["treasurer"].id, *RANGE, max_rows=max_rows
    )
    return list(csv.reader(io.StringIO("".join([chunk async for chunk in stream]))))


@pytest.mark.integration
class TestTheImportLimitCountsEachPart:
    """A split payment is two journal pairs: the header and four rows."""

    async def test_a_split_request_one_row_over_the_limit_is_refused(
        self, db_session, env, money, accounts
    ):
        await _paid_request(db_session, env, money, "1000")

        with pytest.raises(ValueError, match="would produce 5"):
            await _export_limited(db_session, env, 4)

    async def test_a_split_request_at_the_limit_is_sent(
        self, db_session, env, money, accounts
    ):
        await _paid_request(db_session, env, money, "1000")

        assert len(await _export_limited(db_session, env, 5)) == 5

    @pytest.mark.parametrize("make", [_issued_check, _paid_claim])
    async def test_a_split_check_or_claim_counts_its_parts(
        self, db_session, env, money, accounts, make
    ):
        await make(db_session, env, money)

        with pytest.raises(ValueError, match="would produce 5"):
            await _export_limited(db_session, env, 4)
        assert len(await _export_limited(db_session, env, 5)) == 5


@pytest.mark.integration
class TestOnlyTheLinesAPaymentReachesNeedAccounts:
    async def test_a_fully_covered_request_needs_no_grant_accounts(
        self, db_session, env, money, accounts
    ):
        # The grant line has nothing left, so the cover pays it all.
        line = await db_session.get(GrantBudgetItem, env["short_line"])
        line.amount_remaining = D("0")
        await db_session.flush()
        pr = await _paid_request(db_session, env, money, "1000")
        assert (pr.grant_portion, pr.cover_portion) == (D("0"), D("1000"))
        accounts["grant"].qb_account_name = None
        accounts["grant"].qb_offset_account_name = None
        await db_session.flush()

        entry = _rows_for(
            await _export(db_session, env["org_id"], env["treasurer"].id),
            pr.request_number,
        )

        assert [r[3:6] for r in entry] == [
            ["Gear Expense", "1000.00", ""],
            ["Operating Checking", "", "1000.00"],
        ]

    async def test_a_request_the_grant_paid_whole_needs_no_cover_accounts(
        self, db_session, env, money, accounts
    ):
        # Within the grant's 400, so the cover portion is nothing; paid over
        # the estimate, the excess still goes to the grant line.
        pr = await money_pr._approved(db_session, env, money, "300")
        assert pr.cover_portion == D("0")
        pr = await money_pr._pay(db_session, env, pr, "330")
        pr.paid_at = PAID
        accounts["category"].qb_account_name = None
        await db_session.delete(accounts["mapping"])
        await db_session.flush()

        entry = _rows_for(
            await _export(db_session, env["org_id"], env["treasurer"].id),
            pr.request_number,
        )

        assert [r[3:6] for r in entry] == [
            ["Grant Equipment", "330.00", ""],
            ["Grant Checking", "", "330.00"],
        ]


@pytest.mark.integration
class TestACancelledPurchaseKeepsItsPaidClaimsSplit:
    """A reimbursement check paid a claim on a covered purchase in March and
    was voided in April; the report and then the purchase were cancelled.
    March's reports still show the money as it was paid: its cover part on
    the cover line, not all of it on the grant."""

    async def _paid_voided_and_cancelled(self, db, env, money):
        pr = await money_pr._approved(db, env, money)
        service = FinanceService(db)
        report = await service.create_reimbursement_report(
            pr.id, env["org_id"], env["member"].id, requester_scope=None
        )
        report.status = ExpenseReportStatus.APPROVED
        await db.flush()
        check = CheckRequest(
            organization_id=env["org_id"],
            fiscal_year_id=env["year"],
            request_number="CK-VOIDED-CLAIM",
            requested_by=env["member"].id,
            payee_name="Member",
            amount=D("1000"),
            expense_report_id=report.id,
            status=CheckRequestStatus.APPROVED,
        )
        db.add(check)
        await db.flush()
        await service.issue_check(
            check.id, env["org_id"], "1001", acted_by=env["treasurer"].id
        )
        check.check_date = PAID
        await db.flush()
        await service.void_check(check.id, env["org_id"])
        check.voided_at = PAID.replace(month=4)
        await db.flush()
        await service.cancel_expense_report(report.id, env["org_id"])
        await service.cancel_purchase_request(pr.id, env["org_id"])
        return pr

    async def test_budget_vs_actual_keeps_the_cover_part_before_the_void(
        self, db_session, env, money, accounts
    ):
        await self._paid_voided_and_cancelled(db_session, env, money)

        report = await FinanceReportService(db_session).budget_vs_actual(
            env["org_id"], env["year"], date(2026, 3, 31)
        )

        by_id = {row["budget_id"]: row for row in report["rows"]}
        assert by_id[env["owned"]]["spent"] == D("600.00")

    async def test_functional_expenses_keep_dividing_the_claim(
        self, db_session, env, money, accounts
    ):
        accounts["grant"].functional_class = FunctionalClass.FUNDRAISING
        accounts["category"].functional_class = FunctionalClass.PROGRAM
        await db_session.flush()
        await self._paid_voided_and_cancelled(db_session, env, money)

        report = await FinanceReportService(db_session).functional_expenses(
            env["org_id"], date(2026, 3, 1), date(2026, 3, 31)
        )

        by_class = {c["functional_class"]: c["total"] for c in report["classes"]}
        assert by_class["fundraising"] == D("400.00")
        assert by_class["program"] == D("600.00")


@pytest.mark.integration
class TestThePaymentsRegisterNamesAClaimsCoverLine:
    """A claim on a covered purchase stores one line on the grant line; the
    register names the budget line its cover part was paid from."""

    async def _register_rows(self, db, env, number):
        service = FinanceReportService(db)
        register = await service.payments_register(
            env["org_id"], date(2026, 3, 1), date(2026, 3, 31)
        )
        labels = await service._line_labels(env["org_id"])
        return [r for r in register["rows"] if r["number"] == number], labels

    async def test_a_paid_claim_names_its_cover_line(
        self, db_session, env, money, accounts
    ):
        _, report = await _paid_claim(db_session, env, money)

        rows, labels = await self._register_rows(db_session, env, report.report_number)

        assert [r["budget_line"] for r in rows] == [labels[env["owned"]]]

    async def test_a_claim_paid_by_check_names_its_cover_line(
        self, db_session, env, money, accounts
    ):
        pr = await money_pr._approved(db_session, env, money)
        service = FinanceService(db_session)
        report = await service.create_reimbursement_report(
            pr.id, env["org_id"], env["member"].id, requester_scope=None
        )
        report.status = ExpenseReportStatus.APPROVED
        await db_session.flush()
        check = CheckRequest(
            organization_id=env["org_id"],
            fiscal_year_id=env["year"],
            request_number="CK-REGISTER",
            requested_by=env["member"].id,
            payee_name="Member",
            amount=D("1000"),
            expense_report_id=report.id,
            status=CheckRequestStatus.APPROVED,
        )
        db_session.add(check)
        await db_session.flush()
        await service.issue_check(
            check.id, env["org_id"], "1001", acted_by=env["treasurer"].id
        )
        check.check_date = PAID
        await db_session.flush()

        rows, labels = await self._register_rows(db_session, env, report.report_number)

        assert [r["budget_line"] for r in rows] == [labels[env["owned"]]]

    async def test_a_claim_the_grant_paid_whole_names_no_cover_line(
        self, db_session, env, money, accounts
    ):
        pr = await money_pr._approved(db_session, env, money, "300")
        service = FinanceService(db_session)
        report = await service.create_reimbursement_report(
            pr.id, env["org_id"], env["member"].id, requester_scope=None
        )
        report.status = ExpenseReportStatus.APPROVED
        await db_session.flush()
        await service.mark_expense_paid(
            report.id, env["org_id"], "check", acted_by=env["treasurer"].id
        )
        report.paid_at = PAID
        await db_session.flush()

        rows, _ = await self._register_rows(db_session, env, report.report_number)

        assert [r["budget_line"] for r in rows] == [None]
