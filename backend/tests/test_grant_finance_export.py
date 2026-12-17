"""Grant-charged payments in the accounting export and the functional report.

A payment charged to a grant line (``grant_budget_item_id``) has no budget
line, so it takes its QuickBooks accounts and its functional class from the
grant line itself: the CSV export, live QuickBooks Online posting and the
functional expenses report all read them from there. The treasurer sets them
from Finance (``GET /finance/grant-accounts``,
``PUT /finance/grant-lines/{id}/posting``) with ``finance.manage`` alone,
since a treasurer may hold no fundraising permission (owner decision
2026-12-16).

Payments are dated in March 2026 by the QuickBooks export tests' ``PAID``, a
fixed date, so nothing here reads the clock.
"""

import csv
import io
import uuid
from datetime import date
from decimal import Decimal

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

import tests.test_quickbooks_online_sync as qbo_tests
from app.core.config import settings
from app.models.finance import (
    CheckRequest,
    CheckRequestStatus,
    FunctionalClass,
    PurchaseRequest,
    PurchaseRequestStatus,
)
from app.models.grant import (
    ApplicationStatus,
    BudgetItemCategory,
    GrantApplication,
    GrantBudgetItem,
)
from app.services.finance_report_service import FinanceReportService
from app.services.finance_service import FinanceService, grant_line_key
from app.services.functional_expenses import FunctionalClassifier, _Category
from tests.test_finance_quickbooks_export import (
    PAID,
    RANGE,
    _client_with,
    _org,
    make_books,
)
from tests.test_quickbooks_online_sync import (
    FakeIntuit,
    _bodies,
    _connect,
    _postings,
    _run,
)

FC = FunctionalClass


# ============================================
# The resolver, no database
# ============================================


@pytest.mark.unit
class TestGrantLineClass:
    @property
    def classifier(self) -> FunctionalClassifier:
        return FunctionalClassifier(
            {"ops": _Category("Operations", FC.PROGRAM, None)},
            {"line-ops": "ops"},
            {"grant-line": FC.FUNDRAISING, "grant-unclassed": None},
        )

    def test_grant_line_key_is_namespaced(self):
        assert grant_line_key("abc") == "grant:abc"

    def test_functional_class_falls_back_to_the_grant_line(self):
        assert self.classifier.resolve(None, None, "grant-line") == FC.FUNDRAISING
        # The override still wins over the grant line.
        assert (
            self.classifier.resolve(FC.MANAGEMENT_GENERAL, None, "grant-line")
            == FC.MANAGEMENT_GENERAL
        )
        # A grant line with no class is unclassified, not guessed.
        assert self.classifier.resolve(None, None, "grant-unclassed") is None
        # Callers that pass no grant line keep the category's class.
        assert self.classifier.resolve(None, "line-ops") == FC.PROGRAM


# ============================================
# Fixtures
# ============================================


async def _grant_line(
    db: AsyncSession,
    org_id: str,
    *,
    status: ApplicationStatus = ApplicationStatus.ACTIVE,
    name: str = "Turnout Gear Grant",
    description: str = "Gloves",
    account: str | None = "Grant Equipment",
    offset: str | None = "Operating Checking",
    functional_class: FunctionalClass | None = None,
) -> GrantBudgetItem:
    application = GrantApplication(
        id=str(uuid.uuid4()),
        organization_id=org_id,
        grant_program_name=name,
        application_status=status,
        amount_awarded=Decimal("1000"),
    )
    db.add(application)
    await db.flush()
    line = GrantBudgetItem(
        id=str(uuid.uuid4()),
        application_id=application.id,
        category=BudgetItemCategory.EQUIPMENT,
        description=description,
        amount_budgeted=Decimal("600"),
        amount_spent=Decimal("0"),
        amount_committed=Decimal("0"),
        amount_remaining=Decimal("600"),
        qb_account_name=account,
        qb_offset_account_name=offset,
        functional_class=functional_class,
    )
    db.add(line)
    await db.flush()
    return line


async def _grant_purchase(db: AsyncSession, books, line_id: str) -> PurchaseRequest:
    purchase = PurchaseRequest(
        organization_id=books["org_id"],
        request_number="PR-2026-0002",
        fiscal_year_id=books["purchase"].fiscal_year_id,
        grant_budget_item_id=line_id,
        requested_by=books["user_id"],
        title="Structural gloves",
        vendor="Gear Co",
        estimated_amount=Decimal("120"),
        actual_amount=Decimal("110.00"),
        status=PurchaseRequestStatus.PAID,
        paid_at=PAID,
    )
    db.add(purchase)
    await db.flush()
    return purchase


async def _grant_check(db: AsyncSession, books, line_id: str) -> CheckRequest:
    check = CheckRequest(
        organization_id=books["org_id"],
        request_number="CR-2026-0002",
        requested_by=books["user_id"],
        fiscal_year_id=books["purchase"].fiscal_year_id,
        grant_budget_item_id=line_id,
        payee_name="Glove Supply",
        amount=Decimal("40.00"),
        purpose="Liners",
        check_number="1043",
        status=CheckRequestStatus.ISSUED,
        check_date=PAID,
    )
    db.add(check)
    await db.flush()
    return check


async def _export(db: AsyncSession, books) -> list[list[str]]:
    stream = await FinanceService(db).generate_export(
        books["org_id"], books["user_id"], *RANGE
    )
    content = "".join([chunk async for chunk in stream])
    return list(csv.reader(io.StringIO(content)))


def _rows_for(rows: list[list[str]], number: str) -> list[list[str]]:
    return [row for row in rows if row[0] == number]


# ============================================
# CSV export
# ============================================


@pytest.mark.integration
class TestExport:
    async def test_export_posts_a_grant_payment_to_its_line_accounts(self, db_session):
        books = await make_books(db_session)
        line = await _grant_line(db_session, books["org_id"], offset="Grant Checking")
        await _grant_purchase(db_session, books, line.id)
        await _grant_check(db_session, books, line.id)

        rows = await _export(db_session, books)

        day = "03/10/2026"
        assert _rows_for(rows, "PR-2026-0002") == [
            [
                "PR-2026-0002",
                day,
                "Structural gloves",
                "Grant Equipment",
                "110.00",
                "",
                "Gear Co",
            ],
            [
                "PR-2026-0002",
                day,
                "Structural gloves",
                "Grant Checking",
                "",
                "110.00",
                "Gear Co",
            ],
        ]
        assert [r[3:6] for r in _rows_for(rows, "CR-2026-0002")] == [
            ["Grant Equipment", "40.00", ""],
            ["Grant Checking", "", "40.00"],
        ]
        # The budgeted payments beside them still post to their categories.
        assert _rows_for(rows, "PR-2026-0001")[0][3] == "Training Expense"

    async def test_export_refuses_a_grant_line_with_no_offset_naming_grant_and_line(
        self, db_session
    ):
        books = await make_books(db_session)
        line = await _grant_line(db_session, books["org_id"], offset=None)
        await _grant_purchase(db_session, books, line.id)

        with pytest.raises(
            ValueError,
            match="grant 'Turnout Gear Grant' line 'Gloves' has no offset account",
        ) as refused:
            await _export(db_session, books)

        message = str(refused.value)
        # A grant-charged payment is not one with no budget line.
        assert "no budget line" not in message
        # And the treasurer is told where grant line accounts are set.
        assert message.endswith(
            "Set grant line accounts under Grant accounts in Finance's QuickBooks "
            "settings"
        )

    async def test_export_refuses_a_grant_line_with_no_account(self, db_session):
        books = await make_books(db_session)
        line = await _grant_line(db_session, books["org_id"], account=None)
        await _grant_purchase(db_session, books, line.id)

        with pytest.raises(
            ValueError, match="grant 'Turnout Gear Grant' line 'Gloves' has no account"
        ):
            await _export(db_session, books)

    async def test_export_refuses_a_formula_like_grant_account(self, db_session):
        books = await make_books(db_session)
        line = await _grant_line(db_session, books["org_id"], account="=SUM(A1)")
        await _grant_purchase(db_session, books, line.id)

        with pytest.raises(
            ValueError,
            match="grant 'Turnout Gear Grant' line 'Gloves' has an account "
            "starting with =, \\+, - or @",
        ):
            await _export(db_session, books)

    async def test_another_orgs_grant_line_is_not_resolved(self, db_session):
        books = await make_books(db_session)
        other_org = await _org(db_session)
        foreign = await _grant_line(db_session, other_org)
        await _grant_purchase(db_session, books, foreign.id)

        with pytest.raises(ValueError, match="1 transactions with no budget line"):
            await _export(db_session, books)


# ============================================
# Functional expenses
# ============================================


@pytest.mark.integration
class TestFunctionalReport:
    async def test_functional_expenses_classify_a_grant_payment_by_its_line(
        self, db_session
    ):
        books = await make_books(db_session)
        line = await _grant_line(
            db_session, books["org_id"], functional_class=FC.FUNDRAISING
        )
        await _grant_purchase(db_session, books, line.id)

        report = await FinanceReportService(db_session).functional_expenses(
            books["org_id"], date(2026, 3, 1), date(2026, 3, 31)
        )

        by_class = {c["functional_class"]: c["total"] for c in report["classes"]}
        assert by_class["fundraising"] == Decimal("110.00")


# ============================================
# Finance endpoints for grant line accounts
# ============================================


@pytest.mark.integration
class TestGrantAccountEndpoints:
    async def test_posting_endpoint_needs_finance_manage(self, db_session):
        books = await make_books(db_session)
        line = await _grant_line(db_session, books["org_id"])
        async with await _client_with(
            db_session, books["org_id"], ["fundraising.manage", "fundraising.view"]
        ) as client:
            put = await client.put(
                f"/finance/grant-lines/{line.id}/posting",
                json={"qbAccountName": "Other"},
            )
            listed = await client.get("/finance/grant-accounts")

        assert put.status_code == 403
        assert listed.status_code == 403
        assert line.qb_account_name == "Grant Equipment"

    async def test_grant_accounts_list_serves_a_finance_only_treasurer(
        self, db_session
    ):
        books = await make_books(db_session)
        line = await _grant_line(
            db_session, books["org_id"], functional_class=FC.PROGRAM
        )
        closed = await _grant_line(
            db_session,
            books["org_id"],
            status=ApplicationStatus.CLOSED,
            name="Old Grant",
        )
        await _grant_line(
            db_session,
            books["org_id"],
            status=ApplicationStatus.DENIED,
            name="Denied Grant",
        )
        async with await _client_with(
            db_session, books["org_id"], ["finance.manage"]
        ) as client:
            response = await client.get("/finance/grant-accounts")

        assert response.status_code == 200
        body = response.json()
        assert [g["grantTitle"] for g in body] == ["Old Grant", "Turnout Gear Grant"]
        grant = body[1]
        assert set(grant) == {"grantId", "grantTitle", "status", "lines"}
        assert grant["grantId"] == line.application_id
        assert grant["status"] == "active"
        assert grant["lines"] == [
            {
                "id": line.id,
                "name": "Gloves",
                "category": "equipment",
                "qbAccountName": "Grant Equipment",
                "qbOffsetAccountName": "Operating Checking",
                "functionalClass": "program",
            }
        ]
        assert body[0]["lines"][0]["id"] == closed.id

    async def test_posting_endpoint_sets_and_clears_with_update_semantics(
        self, db_session
    ):
        books = await make_books(db_session)
        line = await _grant_line(db_session, books["org_id"])
        async with await _client_with(
            db_session, books["org_id"], ["finance.manage"]
        ) as client:
            response = await client.put(
                f"/finance/grant-lines/{line.id}/posting",
                json={
                    "qbAccountName": "  Grant Supplies  ",
                    "qbOffsetAccountName": None,
                    "functionalClass": "management_general",
                },
            )

        assert response.status_code == 200, response.text
        body = response.json()
        assert body["qbAccountName"] == "Grant Supplies"
        assert body["qbOffsetAccountName"] is None
        assert body["functionalClass"] == "management_general"
        # A treasurer may hold no fundraising permission: no amounts, notes or
        # funder come back, only what the grant-accounts list shows.
        assert set(body) == {
            "id",
            "name",
            "category",
            "qbAccountName",
            "qbOffsetAccountName",
            "functionalClass",
        }
        assert body["name"] == "Gloves"
        assert line.qb_account_name == "Grant Supplies"
        assert line.qb_offset_account_name is None
        assert line.functional_class == FC.MANAGEMENT_GENERAL

        async with await _client_with(
            db_session, books["org_id"], ["finance.manage"]
        ) as client:
            response = await client.put(
                f"/finance/grant-lines/{line.id}/posting",
                json={"functionalClass": None},
            )

        assert response.status_code == 200, response.text
        # Omitted keys are left alone; the explicit null clears.
        assert line.qb_account_name == "Grant Supplies"
        assert line.functional_class is None

    async def test_posting_endpoint_refuses_a_formula_account_name(self, db_session):
        books = await make_books(db_session)
        line = await _grant_line(db_session, books["org_id"])
        async with await _client_with(
            db_session, books["org_id"], ["finance.manage"]
        ) as client:
            response = await client.put(
                f"/finance/grant-lines/{line.id}/posting",
                json={"qbOffsetAccountName": " @Checking"},
            )

        assert response.status_code == 422
        assert line.qb_offset_account_name == "Operating Checking"

    async def test_posting_endpoint_refuses_another_orgs_line(self, db_session):
        books = await make_books(db_session)
        other_org = await _org(db_session)
        foreign = await _grant_line(db_session, other_org)
        async with await _client_with(
            db_session, books["org_id"], ["finance.manage"]
        ) as client:
            response = await client.put(
                f"/finance/grant-lines/{foreign.id}/posting",
                json={"qbAccountName": "Mine now"},
            )

        assert response.status_code == 404
        assert foreign.qb_account_name == "Grant Equipment"


# ============================================
# QuickBooks Online live posting
# ============================================


@pytest.fixture
def _grant_accounts(monkeypatch):
    """A configured QuickBooks app, and Intuit's chart of accounts with the
    grant line's expense account."""
    # As the QuickBooks sync tests' ``configured`` fixture sets it.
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
            {
                "Id": "70",
                "Name": "Grant Equipment",
                "AccountType": "Expense",
                "Active": True,
            },
        ],
    )


async def _grant_charged_books(db: AsyncSession, **line) -> dict:
    """The QuickBooks books with the purchase moved onto a grant line."""
    books = await make_books(db)
    grant_line = await _grant_line(db, books["org_id"], **line)
    books["purchase"].budget_id = None
    books["purchase"].grant_budget_item_id = grant_line.id
    await db.flush()
    await _connect(db, books["org_id"])
    return books


@pytest.mark.integration
@pytest.mark.usefixtures("_grant_accounts")
class TestQuickBooksOnline:
    async def test_quickbooks_online_posts_a_grant_payment_to_its_line_accounts(
        self, db_session
    ):
        books = await _grant_charged_books(db_session)
        intuit = FakeIntuit()

        counts = await _run(db_session, books["org_id"], intuit)

        assert counts["posted"] == 3
        purchase = _bodies(intuit)["PR-2026-0001"]
        assert purchase["AccountRef"] == {"value": "35"}
        assert [
            line["AccountBasedExpenseLineDetail"]["AccountRef"]["value"]
            for line in purchase["Line"]
        ] == ["70"]

    async def test_quickbooks_online_refuses_a_grant_line_with_no_account(
        self, db_session
    ):
        books = await _grant_charged_books(db_session, account=None)
        intuit = FakeIntuit()

        await _run(db_session, books["org_id"], intuit)

        posting = (await _postings(db_session, books["org_id"]))["PR-2026-0001"]
        assert posting.status == "failed"
        assert posting.last_error == (
            "Grant 'Turnout Gear Grant' line 'Gloves' has no QuickBooks account. "
            "Set grant line accounts under Grant accounts in Finance's QuickBooks "
            "settings"
        )
        assert "PR-2026-0001" not in _bodies(intuit)
