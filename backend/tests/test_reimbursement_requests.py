"""Reimbursement requests: a member asks to be paid back before they spend.

Owner decisions of 2026-12-16 (thread "Add pre-approved reimbursement
requests to finance"): the department defines its own request types, each
with its cost lines, preferred vendors, documents and eligibility gates; a
request is approved through the department's approval chains, like the other
Finance requests; and a reviewer sees the member's other requests in the same
budget year beside the one they are deciding.

Covered here, per the first of the five planned changes:

* the rules a type stores are validated into one shape;
* a member files and submits their own request, and cannot read anyone
  else's;
* submission refuses a request that is missing a required cost line or a
  document, or fails a ``block`` gate, and records a ``warn`` gate for its
  approvers;
* the per-year limits count the member's other open requests of the type;
* the request is approved by a chain, by a finance approver when no chain
  applies, or denied, and a cancelled request leaves the approvals queue;
* a type with requests filed under it cannot be deleted.
"""

from datetime import date, timedelta
from decimal import Decimal

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from pydantic import ValidationError
from sqlalchemy import event, select

from app.api.dependencies import get_current_user
from app.api.v1.endpoints import finance as finance_endpoints
from app.api.v1.endpoints import reimbursement_requests as reimbursement_endpoints
from app.core.database import get_db
from app.models.document import Document
from app.models.finance import (
    ApprovalChainStep,
    ApprovalEntityType,
    ApprovalStepRecord,
    ApprovalStepStatus,
    ApprovalStepType,
    ApproverType,
    BudgetCategory,
    FiscalYear,
    FiscalYearStatus,
)
from app.models.reimbursement_request import (
    ReimbursementRequest,
    ReimbursementRequestStatus,
    ReimbursementRequestType,
)
from app.models.user import Organization, Position, UserStatus
from app.schemas.reimbursement_request import (
    ReimbursementRequestCreate,
    ReimbursementTypeCreate,
)
from app.services.documents_service import DocumentsService
from app.services.finance_service import FinanceService
from app.services.reimbursement_request_gates import whole_months
from app.services.reimbursement_request_service import (
    ReimbursementRequestService,
    is_preferred,
    missing_cost_lines,
    missing_documents,
    total_of,
)
from tests.test_finance_budget_owners import _org, _position, _user, _year

RR = ApprovalEntityType.REIMBURSEMENT_REQUEST


# ============================================
# Rules and arithmetic, no database
# ============================================


@pytest.mark.unit
class TestTypeRules:
    def test_gates_are_stored_snake_case_with_amounts_as_strings(self):
        payload = ReimbursementTypeCreate.model_validate(
            {
                "name": "EMT school",
                "gates": {
                    "allowedStatuses": {
                        "value": ["Active", "probationary"],
                        "mode": "block",
                    },
                    "maxPerRequest": {"value": "1500.00", "mode": "warn"},
                    "maxRequestsPerYear": None,
                },
            }
        )
        assert payload.gates is not None
        assert payload.gates.stored() == {
            "allowed_statuses": {"value": ["active", "probationary"], "mode": "block"},
            "max_per_request": {"value": "1500.00", "mode": "warn"},
        }

    @pytest.mark.parametrize("status", ["retired", "archived", "dropped_voluntary"])
    def test_a_status_that_cannot_sign_in_is_not_a_gate_value(self, status):
        with pytest.raises(ValidationError, match="Unknown membership status"):
            ReimbursementTypeCreate.model_validate(
                {
                    "name": "EMT school",
                    "gates": {"allowedStatuses": {"value": [status], "mode": "block"}},
                }
            )

    def test_a_gate_mode_is_block_or_warn(self):
        with pytest.raises(ValidationError):
            ReimbursementTypeCreate.model_validate(
                {
                    "name": "EMT school",
                    "gates": {"maxPerRequest": {"value": "10", "mode": "ask"}},
                }
            )

    @pytest.mark.parametrize("field", ["costLines", "documents"])
    def test_a_label_listed_twice_is_refused(self, field):
        with pytest.raises(ValidationError, match="listed twice"):
            ReimbursementTypeCreate.model_validate(
                {"name": "EMT school", field: [{"label": "Books"}, {"label": "books"}]}
            )

    def test_an_unknown_field_is_refused(self):
        with pytest.raises(ValidationError):
            ReimbursementTypeCreate.model_validate({"name": "X", "payoutTo": "school"})

    def test_a_request_needs_a_cost_line(self):
        with pytest.raises(ValidationError):
            ReimbursementRequestCreate.model_validate(
                {
                    "requestTypeId": "t",
                    "fiscalYearId": "y",
                    "title": "EMT-B",
                    "costLines": [],
                }
            )

    def test_a_request_cannot_end_before_it_starts(self):
        with pytest.raises(ValidationError, match="end date"):
            ReimbursementRequestCreate.model_validate(
                {
                    "requestTypeId": "t",
                    "fiscalYearId": "y",
                    "title": "EMT-B",
                    "costLines": [{"label": "Tuition", "amount": "10"}],
                    "startDate": "2027-02-01",
                    "endDate": "2027-01-01",
                }
            )


@pytest.mark.unit
class TestArithmetic:
    def test_the_total_is_the_sum_of_the_lines_to_the_cent(self):
        lines = [{"amount": "1200.10"}, {"amount": "85.005"}, {"amount": None}]
        assert total_of(lines) == Decimal("1285.10")

    @pytest.mark.parametrize(
        ("start", "today", "months"),
        [
            (date(2026, 1, 15), date(2026, 1, 31), 0),
            (date(2026, 1, 15), date(2026, 2, 14), 0),
            (date(2026, 1, 15), date(2026, 2, 15), 1),
            (date(2025, 6, 30), date(2026, 6, 29), 11),
            (date(2026, 3, 1), date(2026, 2, 1), 0),
        ],
    )
    def test_whole_months(self, start, today, months):
        assert whole_months(start, today) == months

    def test_a_vendor_matches_the_preferred_list_ignoring_case_and_spaces(self):
        assert is_preferred(" county college ", ["County College"])
        assert not is_preferred("County Colleges", ["County College"])
        assert not is_preferred(None, ["County College"])

    def test_a_document_for_other_vendors_is_asked_for_only_off_the_list(self):
        request_type = ReimbursementRequestType(
            documents=[
                {
                    "label": "Course syllabus",
                    "required": True,
                    "non_preferred_only": False,
                },
                {
                    "label": "Price comparison",
                    "required": True,
                    "non_preferred_only": True,
                },
                {"label": "Letter", "required": False, "non_preferred_only": False},
            ]
        )
        preferred = ReimbursementRequest(vendor_is_preferred=True, attachments=[])
        other = ReimbursementRequest(vendor_is_preferred=False, attachments=[])
        assert missing_documents(request_type, preferred) == ["Course syllabus"]
        assert missing_documents(request_type, other) == [
            "Course syllabus",
            "Price comparison",
        ]

    def test_a_required_line_at_zero_is_missing(self):
        request_type = ReimbursementRequestType(
            cost_lines=[
                {"label": "Tuition", "required": True},
                {"label": "Books", "required": False},
            ]
        )
        assert missing_cost_lines(
            request_type, [{"label": "Tuition", "amount": "0"}]
        ) == ["Tuition"]
        assert (
            missing_cost_lines(request_type, [{"label": "tuition", "amount": "5"}])
            == []
        )


# ============================================
# Fixtures
# ============================================


def _client(db, user) -> AsyncClient:
    app = FastAPI()
    app.include_router(reimbursement_endpoints.router, prefix="/finance")
    app.include_router(finance_endpoints.router, prefix="/finance")
    app.dependency_overrides[get_current_user] = lambda: user
    app.dependency_overrides[get_db] = lambda: db
    return AsyncClient(transport=ASGITransport(app=app), base_url="http://test")


@pytest.fixture
async def dept(db_session):
    org_id = await _org(db_session, "reimburse")
    member_pos = await _position(db_session, org_id, "Member", ["finance.request"])
    officer_pos = await _position(
        db_session,
        org_id,
        "Officer",
        ["finance.request", "finance.view", "finance.approve"],
    )
    treasurer_pos = await _position(
        db_session, org_id, "Treasurer", ["finance.request", "finance.manage"]
    )
    people = {
        "alice": await _user(db_session, org_id, "alice", [member_pos]),
        "bob": await _user(db_session, org_id, "bob", [member_pos]),
        "chief": await _user(db_session, org_id, "chief", [officer_pos]),
        "captain": await _user(db_session, org_id, "captain", [officer_pos]),
        "treasurer": await _user(db_session, org_id, "treasurer", [treasurer_pos]),
    }
    year = _year(org_id, "FY2026", FiscalYearStatus.ACTIVE, people["chief"].id, 2026)
    training = BudgetCategory(organization_id=org_id, name="Training")
    db_session.add_all([year, training])
    await db_session.flush()
    return {
        "org_id": org_id,
        "fy_id": year.id,
        "category_id": training.id,
        **people,
    }


async def _type(db, dept, **body):
    body = {"name": "EMT school", "budgetCategoryId": dept["category_id"], **body}
    async with _client(db, dept["treasurer"]) as client:
        resp = await client.post("/finance/reimbursement-types", json=body)
    assert resp.status_code == 201, resp.text
    return resp.json()


async def _file(db, dept, type_id, user=None, amount="1200.00", **body):
    body = {
        "requestTypeId": type_id,
        "fiscalYearId": dept["fy_id"],
        "title": "EMT-Basic course",
        "costLines": [{"label": "Tuition", "amount": amount}],
        **body,
    }
    async with _client(db, user or dept["alice"]) as client:
        resp = await client.post("/finance/reimbursement-requests", json=body)
    assert resp.status_code == 201, resp.text
    return resp.json()


async def _submit(db, user, request_id):
    async with _client(db, user) as client:
        return await client.post(f"/finance/reimbursement-requests/{request_id}/submit")


async def _get(db, user, request_id):
    async with _client(db, user) as client:
        return await client.get(f"/finance/reimbursement-requests/{request_id}")


async def _chain(db, dept, steps: int):
    return await FinanceService(db).create_approval_chain(
        org_id=dept["org_id"],
        created_by=dept["chief"].id,
        name="Officer then chief",
        applies_to=RR,
        min_amount=0,
        is_default=True,
        steps=[
            {
                "step_order": n,
                "name": f"Review {n}",
                "step_type": ApprovalStepType.APPROVAL,
                "approver_type": ApproverType.PERMISSION,
                "approver_value": "finance.approve",
            }
            for n in range(1, steps + 1)
        ],
    )


async def _pending_step(db, request_id):
    result = await db.execute(
        select(ApprovalStepRecord)
        .join(ApprovalChainStep, ApprovalChainStep.id == ApprovalStepRecord.step_id)
        .where(
            ApprovalStepRecord.entity_id == request_id,
            ApprovalStepRecord.status == ApprovalStepStatus.PENDING,
        )
        # Chain position: one request's records are created in the same
        # instant, so their timestamps say nothing of order.
        .order_by(ApprovalChainStep.step_order)
        .execution_options(populate_existing=True)
    )
    return result.scalars().first()


async def _status(db, request_id):
    return (
        await db.execute(
            select(ReimbursementRequest.status)
            .where(ReimbursementRequest.id == request_id)
            .execution_options(populate_existing=True)
        )
    ).scalar_one()


# ============================================
# Request types
# ============================================


@pytest.mark.integration
class TestRequestTypes:
    async def test_a_member_cannot_set_up_a_type(self, db_session, dept):
        async with _client(db_session, dept["alice"]) as client:
            resp = await client.post(
                "/finance/reimbursement-types", json={"name": "EMT school"}
            )
        assert resp.status_code == 403

    async def test_a_category_from_another_department_is_refused(
        self, db_session, dept
    ):
        other_org = await _org(db_session, "elsewhere")
        theirs = BudgetCategory(organization_id=other_org, name="Theirs")
        db_session.add(theirs)
        await db_session.flush()
        async with _client(db_session, dept["treasurer"]) as client:
            resp = await client.post(
                "/finance/reimbursement-types",
                json={"name": "EMT school", "budgetCategoryId": theirs.id},
            )
        assert resp.status_code in (400, 404), resp.text

    async def test_a_name_is_used_once(self, db_session, dept):
        await _type(db_session, dept)
        async with _client(db_session, dept["treasurer"]) as client:
            resp = await client.post(
                "/finance/reimbursement-types", json={"name": "emt school "}
            )
        assert resp.status_code == 400

    async def test_a_type_in_use_is_turned_off_not_deleted(self, db_session, dept):
        request_type = await _type(db_session, dept)
        await _file(db_session, dept, request_type["id"])
        async with _client(db_session, dept["treasurer"]) as client:
            deleted = await client.delete(
                f"/finance/reimbursement-types/{request_type['id']}"
            )
            off = await client.put(
                f"/finance/reimbursement-types/{request_type['id']}",
                json={"isActive": False},
            )
        assert deleted.status_code == 409
        assert off.status_code == 200
        assert off.json()["isActive"] is False
        async with _client(db_session, dept["alice"]) as client:
            listed = await client.get("/finance/reimbursement-types")
        assert request_type["id"] not in {t["id"] for t in listed.json()}

    async def test_an_unused_type_can_be_deleted(self, db_session, dept):
        request_type = await _type(db_session, dept)
        async with _client(db_session, dept["treasurer"]) as client:
            resp = await client.delete(
                f"/finance/reimbursement-types/{request_type['id']}"
            )
        assert resp.status_code == 204


# ============================================
# Filing and submitting
# ============================================


@pytest.mark.integration
class TestFiling:
    async def test_a_member_files_and_reads_their_own_but_not_another(
        self, db_session, dept
    ):
        request_type = await _type(db_session, dept)
        filed = await _file(db_session, dept, request_type["id"], amount="850.50")
        assert filed["status"] == "draft"
        assert filed["requestNumber"].startswith("RR")
        assert Decimal(filed["totalAmount"]) == Decimal("850.50")

        mine = await _get(db_session, dept["alice"], filed["id"])
        theirs = await _get(db_session, dept["bob"], filed["id"])
        assert mine.status_code == 200
        assert mine.json()["canSubmit"] is True
        assert theirs.status_code == 404

    async def test_a_line_the_type_does_not_list_is_refused(self, db_session, dept):
        request_type = await _type(
            db_session, dept, costLines=[{"label": "Tuition", "required": True}]
        )
        async with _client(db_session, dept["alice"]) as client:
            resp = await client.post(
                "/finance/reimbursement-requests",
                json={
                    "requestTypeId": request_type["id"],
                    "fiscalYearId": dept["fy_id"],
                    "title": "EMT-B",
                    "costLines": [{"label": "Pizza", "amount": "20"}],
                },
            )
        assert resp.status_code == 400
        assert "Pizza" in resp.json()["detail"]

    async def test_a_required_line_must_have_an_amount(self, db_session, dept):
        request_type = await _type(
            db_session,
            dept,
            costLines=[
                {"label": "Tuition", "required": True},
                {"label": "Books", "required": True},
            ],
        )
        filed = await _file(db_session, dept, request_type["id"])
        detail = (await _get(db_session, dept["alice"], filed["id"])).json()
        assert detail["missingCostLines"] == ["Books"]
        resp = await _submit(db_session, dept["alice"], filed["id"])
        assert resp.status_code == 400
        assert "Books" in resp.json()["detail"]

    async def test_a_required_document_must_be_attached(self, db_session, dept):
        request_type = await _type(
            db_session,
            dept,
            preferredVendors=["County College"],
            documents=[
                {
                    "label": "Price comparison",
                    "required": True,
                    "nonPreferredOnly": True,
                }
            ],
        )
        off_list = await _file(
            db_session, dept, request_type["id"], vendor="Private Academy"
        )
        on_list = await _file(
            db_session, dept, request_type["id"], vendor="county college"
        )
        assert off_list["vendorIsPreferred"] is False
        assert on_list["vendorIsPreferred"] is True

        refused = await _submit(db_session, dept["alice"], off_list["id"])
        accepted = await _submit(db_session, dept["alice"], on_list["id"])
        assert refused.status_code == 400
        assert "Price comparison" in refused.json()["detail"]
        assert accepted.status_code == 200, accepted.text

    async def test_a_draft_follows_the_preferred_list_as_it_stands(
        self, db_session, dept
    ):
        request_type = await _type(
            db_session,
            dept,
            preferredVendors=["County College"],
            documents=[
                {
                    "label": "Price comparison",
                    "required": True,
                    "nonPreferredOnly": True,
                }
            ],
        )
        was_preferred = await _file(
            db_session, dept, request_type["id"], vendor="County College"
        )
        now_preferred = await _file(
            db_session, dept, request_type["id"], vendor="Private Academy"
        )
        async with _client(db_session, dept["treasurer"]) as client:
            resp = await client.put(
                f"/finance/reimbursement-types/{request_type['id']}",
                json={"preferredVendors": ["Private Academy"]},
            )
        assert resp.status_code == 200, resp.text

        dropped = (await _get(db_session, dept["alice"], was_preferred["id"])).json()
        assert dropped["vendorIsPreferred"] is False
        assert dropped["missingDocuments"] == ["Price comparison"]
        refused = await _submit(db_session, dept["alice"], was_preferred["id"])
        assert refused.status_code == 400
        assert "Price comparison" in refused.json()["detail"]

        added = (await _get(db_session, dept["alice"], now_preferred["id"])).json()
        assert added["missingDocuments"] == []
        accepted = await _submit(db_session, dept["alice"], now_preferred["id"])
        assert accepted.status_code == 200, accepted.text
        assert accepted.json()["vendorIsPreferred"] is True

    async def test_a_cost_line_the_type_dropped_is_refused_at_submit(
        self, db_session, dept
    ):
        request_type = await _type(
            db_session,
            dept,
            costLines=[
                {"label": "Tuition", "required": True},
                {"label": "Books", "required": False},
            ],
        )
        filed = await _file(
            db_session,
            dept,
            request_type["id"],
            costLines=[
                {"label": "Tuition", "amount": "1200.00"},
                {"label": "Books", "amount": "85.00"},
            ],
        )
        async with _client(db_session, dept["treasurer"]) as client:
            resp = await client.put(
                f"/finance/reimbursement-types/{request_type['id']}",
                json={"costLines": [{"label": "Tuition", "required": True}]},
            )
        assert resp.status_code == 200, resp.text

        detail = (await _get(db_session, dept["alice"], filed["id"])).json()
        assert detail["retiredCostLines"] == ["Books"]
        assert detail["missingCostLines"] == []
        refused = await _submit(db_session, dept["alice"], filed["id"])
        assert refused.status_code == 400
        assert "Books" in refused.json()["detail"]
        assert (
            await _status(db_session, filed["id"]) == ReimbursementRequestStatus.DRAFT
        )

    async def test_a_locked_read_reads_the_row_and_its_files_current(
        self, db_session, dept
    ):
        # Under REPEATABLE READ only a locking read sees what another
        # transaction committed after this one's first read, so the reads
        # submission checks -- the request's amount and its files -- must
        # themselves be the locking ones.
        request_type = await _type(db_session, dept)
        filed = await _file(db_session, dept, request_type["id"])
        statements: list[str] = []

        def record(conn, cursor, statement, *args):
            statements.append(" ".join(statement.split()).lower())

        engine = db_session.bind.sync_engine
        event.listen(engine, "before_cursor_execute", record)
        try:
            await ReimbursementRequestService(db_session).get_request(
                filed["id"], dept["org_id"], for_update=True
            )
        finally:
            event.remove(engine, "before_cursor_execute", record)

        locking = [s for s in statements if s.endswith("for update")]
        assert any(
            "reimbursement_requests.total_amount" in s
            and "from reimbursement_requests" in s
            for s in locking
        ), statements
        assert any(
            "from reimbursement_request_documents" in s for s in locking
        ), statements

    async def test_a_submitted_request_can_no_longer_be_edited(self, db_session, dept):
        request_type = await _type(db_session, dept)
        filed = await _file(db_session, dept, request_type["id"])
        assert (
            await _submit(db_session, dept["alice"], filed["id"])
        ).status_code == 200
        async with _client(db_session, dept["alice"]) as client:
            resp = await client.put(
                f"/finance/reimbursement-requests/{filed['id']}",
                json={"title": "Paramedic course"},
            )
        assert resp.status_code == 400

    async def test_a_draft_in_a_locked_year_cannot_be_edited(self, db_session, dept):
        """An edit that leaves the year as it is still answers to that year:
        a locked year takes no new or edited requests, as the other request
        editors already refuse."""
        request_type = await _type(db_session, dept)
        filed = await _file(db_session, dept, request_type["id"])
        year = await db_session.get(FiscalYear, dept["fy_id"])
        year.is_locked = True
        await db_session.flush()

        async with _client(db_session, dept["alice"]) as client:
            resp = await client.put(
                f"/finance/reimbursement-requests/{filed['id']}",
                json={"title": "Paramedic course"},
            )
        assert resp.status_code == 400, resp.text
        assert (await _get(db_session, dept["alice"], filed["id"])).json()[
            "title"
        ] == filed["title"]

    async def test_a_closing_year_still_takes_a_late_request(self, db_session, dept):
        """Owner decision 2026-12-18: a request filed while the year closes is
        edited and submitted as usual, and draws on the budget only once it
        is approved."""
        request_type = await _type(db_session, dept)
        filed = await _file(db_session, dept, request_type["id"])
        year = await db_session.get(FiscalYear, dept["fy_id"])
        year.status = FiscalYearStatus.CLOSED
        await db_session.flush()

        async with _client(db_session, dept["alice"]) as client:
            edited = await client.put(
                f"/finance/reimbursement-requests/{filed['id']}",
                json={"title": "Paramedic course"},
            )
        assert edited.status_code == 200, edited.text
        assert edited.json()["title"] == "Paramedic course"
        submitted = await _submit(db_session, dept["alice"], filed["id"])
        assert submitted.status_code == 200, submitted.text

    async def test_a_request_awaiting_a_decision_holds_the_lock_back(
        self, db_session, dept
    ):
        """Locking would leave the decision owed against a year that no longer
        changes; once it is decided (here, withdrawn) the year locks."""
        request_type = await _type(db_session, dept)
        filed = await _file(db_session, dept, request_type["id"])
        await _submit(db_session, dept["alice"], filed["id"])
        year = await db_session.get(FiscalYear, dept["fy_id"])
        year.status = FiscalYearStatus.CLOSED
        await db_session.flush()
        finance = FinanceService(db_session)

        with pytest.raises(ValueError, match=filed["requestNumber"]):
            await finance.lock_fiscal_year(
                dept["fy_id"], dept["org_id"], locked_by=dept["alice"].id, notes="Done"
            )

        async with _client(db_session, dept["alice"]) as client:
            cancelled = await client.post(
                f"/finance/reimbursement-requests/{filed['id']}/cancel"
            )
        assert cancelled.status_code == 200, cancelled.text
        locked = await finance.lock_fiscal_year(
            dept["fy_id"], dept["org_id"], locked_by=dept["alice"].id, notes="Done"
        )
        assert locked.is_locked is True

    async def test_an_update_clears_an_optional_field_with_null(self, db_session, dept):
        request_type = await _type(db_session, dept)
        filed = await _file(db_session, dept, request_type["id"], vendor="Academy")
        async with _client(db_session, dept["alice"]) as client:
            resp = await client.put(
                f"/finance/reimbursement-requests/{filed['id']}",
                json={"vendor": None},
            )
        assert resp.status_code == 200, resp.text
        assert resp.json()["vendor"] is None


@pytest.mark.integration
class TestSuspendedMember:
    """Owner decision 2026-12-18: a suspended member still sees the finance
    requests they submitted, and only theirs. Filing is refused for them in
    get_current_user, which these tests bypass (test_suspension_policy holds
    that no finance change is open to a suspended member)."""

    async def test_a_suspended_member_reads_their_own_requests_and_no_one_elses(
        self, db_session, dept
    ):
        request_type = await _type(db_session, dept)
        mine = await _file(db_session, dept, request_type["id"])
        await _submit(db_session, dept["alice"], mine["id"])
        theirs = await _file(db_session, dept, request_type["id"], user=dept["bob"])
        purchase = await FinanceService(db_session).create_purchase_request(
            dept["org_id"],
            dept["alice"].id,
            fiscal_year_id=dept["fy_id"],
            title="Boots",
            estimated_amount=Decimal("120.00"),
        )
        dept["alice"].status = UserStatus.SUSPENDED
        await db_session.flush()

        async with _client(db_session, dept["alice"]) as client:
            listed = await client.get("/finance/reimbursement-requests")
            detail = await client.get(f"/finance/reimbursement-requests/{mine['id']}")
            other = await client.get(f"/finance/reimbursement-requests/{theirs['id']}")
            purchases = await client.get("/finance/purchase-requests")
            purchase_detail = await client.get(
                f"/finance/purchase-requests/{purchase.id}"
            )
        assert listed.status_code == 200, listed.text
        assert [r["id"] for r in listed.json()] == [mine["id"]]
        assert detail.status_code == 200, detail.text
        assert other.status_code == 404
        assert purchases.status_code == 200, purchases.text
        assert [p["id"] for p in purchases.json()] == [str(purchase.id)]
        assert purchase_detail.status_code == 200, purchase_detail.text

    async def test_a_suspended_member_is_offered_no_change_to_their_draft(
        self, db_session, dept
    ):
        request_type = await _type(db_session, dept)
        draft = await _file(db_session, dept, request_type["id"])
        dept["alice"].status = UserStatus.SUSPENDED
        await db_session.flush()

        resp = await _get(db_session, dept["alice"], draft["id"])
        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert (body["canEdit"], body["canSubmit"], body["canCancel"]) == (
            False,
            False,
            False,
        )


# ============================================
# Eligibility gates
# ============================================


@pytest.mark.integration
class TestGates:
    async def test_a_block_gate_refuses_and_a_warn_gate_is_recorded(
        self, db_session, dept
    ):
        blocking = await _type(
            db_session,
            dept,
            name="Conference",
            gates={"maxPerRequest": {"value": "1000.00", "mode": "block"}},
        )
        warning = await _type(
            db_session,
            dept,
            gates={"maxPerRequest": {"value": "1000.00", "mode": "warn"}},
        )
        held = await _file(db_session, dept, blocking["id"])
        warned = await _file(db_session, dept, warning["id"])

        draft = (await _get(db_session, dept["alice"], held["id"])).json()
        assert [g["gate"] for g in draft["gateResults"]] == ["max_per_request"]

        refused = await _submit(db_session, dept["alice"], held["id"])
        assert refused.status_code == 400
        assert "$1,000.00" in refused.json()["detail"]
        assert await _status(db_session, held["id"]) == ReimbursementRequestStatus.DRAFT

        accepted = await _submit(db_session, dept["alice"], warned["id"])
        assert accepted.status_code == 200, accepted.text
        assert [w["gate"] for w in accepted.json()["gateWarnings"]] == [
            "max_per_request"
        ]

    async def test_the_yearly_limits_count_the_members_other_open_requests(
        self, db_session, dept
    ):
        request_type = await _type(
            db_session,
            dept,
            gates={
                "maxPerMemberPerYear": {"value": "2000.00", "mode": "block"},
                "maxRequestsPerYear": {"value": 2, "mode": "block"},
            },
        )
        first = await _file(db_session, dept, request_type["id"], amount="1500.00")
        assert (
            await _submit(db_session, dept["alice"], first["id"])
        ).status_code == 200

        over = await _file(db_session, dept, request_type["id"], amount="600.00")
        refused = await _submit(db_session, dept["alice"], over["id"])
        assert refused.status_code == 400
        assert "$1,500.00" in refused.json()["detail"]

        # Bob's requests are his own; Alice's draft asks for nothing yet.
        bobs = await _file(
            db_session, dept, request_type["id"], user=dept["bob"], amount="1900.00"
        )
        assert (await _submit(db_session, dept["bob"], bobs["id"])).status_code == 200

        # A cancelled request frees what it asked for.
        async with _client(db_session, dept["alice"]) as client:
            cancelled = await client.post(
                f"/finance/reimbursement-requests/{first['id']}/cancel"
            )
        assert cancelled.status_code == 200, cancelled.text
        assert (await _submit(db_session, dept["alice"], over["id"])).status_code == 200

    async def test_the_count_limit(self, db_session, dept):
        request_type = await _type(
            db_session,
            dept,
            gates={"maxRequestsPerYear": {"value": 1, "mode": "block"}},
        )
        first = await _file(db_session, dept, request_type["id"], amount="10.00")
        second = await _file(db_session, dept, request_type["id"], amount="10.00")
        assert (
            await _submit(db_session, dept["alice"], first["id"])
        ).status_code == 200
        refused = await _submit(db_session, dept["alice"], second["id"])
        assert refused.status_code == 400
        assert "1 request" in refused.json()["detail"]

    async def test_membership_length_and_status(self, db_session, dept):
        request_type = await _type(
            db_session,
            dept,
            gates={
                "minMembershipMonths": {"value": 12, "mode": "block"},
                "allowedStatuses": {"value": ["active"], "mode": "warn"},
            },
        )
        no_start = await _file(db_session, dept, request_type["id"])
        refused = await _submit(db_session, dept["alice"], no_start["id"])
        assert refused.status_code == 400
        assert "no start date" in refused.json()["detail"]

        dept["alice"].hire_date = date.today() - timedelta(days=60)
        await db_session.flush()
        refused = await _submit(db_session, dept["alice"], no_start["id"])
        assert refused.status_code == 400
        assert "needs 12 months" in refused.json()["detail"]

        dept["alice"].hire_date = date.today() - timedelta(days=800)
        dept["alice"].status = "probationary"
        await db_session.flush()
        accepted = await _submit(db_session, dept["alice"], no_start["id"])
        assert accepted.status_code == 200, accepted.text
        assert [w["gate"] for w in accepted.json()["gateWarnings"]] == [
            "allowed_statuses"
        ]


# ============================================
# Approval
# ============================================


@pytest.mark.integration
class TestApproval:
    async def test_a_two_step_chain_approves_it(self, db_session, dept):
        await _chain(db_session, dept, steps=2)
        request_type = await _type(db_session, dept)
        filed = await _file(db_session, dept, request_type["id"])
        submitted = await _submit(db_session, dept["alice"], filed["id"])
        assert submitted.status_code == 200, submitted.text
        assert submitted.json()["status"] == "pending_approval"
        assert len(submitted.json()["approvalSteps"]) == 2

        async with _client(db_session, dept["chief"]) as client:
            queue = (await client.get("/finance/approvals/pending")).json()
        assert filed["id"] in {row["entityId"] for row in queue}

        for approver in (dept["chief"], dept["captain"]):
            record = await _pending_step(db_session, filed["id"])
            assert record is not None
            async with _client(db_session, approver) as client:
                resp = await client.post(
                    f"/finance/approvals/{record.id}/approve", json={}
                )
            assert resp.status_code == 200, resp.text
        assert (
            await _status(db_session, filed["id"])
            == ReimbursementRequestStatus.APPROVED
        )

    async def test_the_requester_cannot_approve_their_own(self, db_session, dept):
        await _chain(db_session, dept, steps=1)
        request_type = await _type(db_session, dept)
        filed = await _file(db_session, dept, request_type["id"], user=dept["chief"])
        assert (
            await _submit(db_session, dept["chief"], filed["id"])
        ).status_code == 200
        record = await _pending_step(db_session, filed["id"])
        async with _client(db_session, dept["chief"]) as client:
            resp = await client.post(f"/finance/approvals/{record.id}/approve", json={})
        assert resp.status_code in (400, 403)
        assert (
            await _status(db_session, filed["id"])
            == ReimbursementRequestStatus.PENDING_APPROVAL
        )

    async def test_a_denial_closes_it_with_the_reason(self, db_session, dept):
        await _chain(db_session, dept, steps=1)
        request_type = await _type(db_session, dept)
        filed = await _file(db_session, dept, request_type["id"])
        await _submit(db_session, dept["alice"], filed["id"])
        record = await _pending_step(db_session, filed["id"])
        async with _client(db_session, dept["chief"]) as client:
            resp = await client.post(
                f"/finance/approvals/{record.id}/deny",
                json={"notes": "Not in this year's plan"},
            )
        assert resp.status_code == 200, resp.text
        assert (
            await _status(db_session, filed["id"]) == ReimbursementRequestStatus.DENIED
        )

    async def test_without_a_chain_a_finance_approver_decides(self, db_session, dept):
        request_type = await _type(db_session, dept)
        filed = await _file(db_session, dept, request_type["id"])
        await _submit(db_session, dept["alice"], filed["id"])
        async with _client(db_session, dept["chief"]) as client:
            unrouted = (await client.get("/finance/approvals/unrouted")).json()
            assert filed["id"] in {row["entityId"] for row in unrouted}
            resp = await client.post(
                f"/finance/approvals/manual/{RR.value}/{filed['id']}/approve",
                json={},
            )
        assert resp.status_code == 204, resp.text
        assert (
            await _status(db_session, filed["id"])
            == ReimbursementRequestStatus.APPROVED
        )

    async def test_the_queues_date_it_by_its_submission(self, db_session, dept):
        # A request drafted days before it is submitted: the approvals card
        # must read the date its own page calls Submitted, not the draft's.
        request_type = await _type(db_session, dept)
        filed = await _file(db_session, dept, request_type["id"])
        row = await db_session.get(ReimbursementRequest, filed["id"])
        row.created_at = row.created_at - timedelta(days=5)
        await db_session.flush()
        await _submit(db_session, dept["alice"], filed["id"])
        submitted_on = (await _get(db_session, dept["alice"], filed["id"])).json()[
            "submittedAt"
        ][:10]

        async with _client(db_session, dept["chief"]) as client:
            unrouted = (await client.get("/finance/approvals/unrouted")).json()
        assert [
            r["submittedAt"][:10] for r in unrouted if r["entityId"] == filed["id"]
        ] == [submitted_on]

        await _chain(db_session, dept, steps=1)
        second = await _file(db_session, dept, request_type["id"])
        row = await db_session.get(ReimbursementRequest, second["id"])
        row.created_at = row.created_at - timedelta(days=5)
        await db_session.flush()
        await _submit(db_session, dept["alice"], second["id"])
        submitted_on = (await _get(db_session, dept["alice"], second["id"])).json()[
            "submittedAt"
        ][:10]
        async with _client(db_session, dept["chief"]) as client:
            queue = (await client.get("/finance/approvals/pending")).json()
        assert [
            r["submittedAt"][:10] for r in queue if r["entityId"] == second["id"]
        ] == [submitted_on]

    async def test_the_dashboard_counts_one_waiting(self, db_session, dept):
        request_type = await _type(db_session, dept)
        filed = await _file(db_session, dept, request_type["id"])
        await _file(db_session, dept, request_type["id"])
        await _submit(db_session, dept["alice"], filed["id"])
        dashboard = await FinanceService(db_session).get_dashboard(dept["org_id"])
        assert dashboard["pending_reimbursement_requests"] == 1
        assert dashboard["pending_approvals_count"] == 1

    async def test_a_cancelled_request_leaves_the_queue(self, db_session, dept):
        await _chain(db_session, dept, steps=1)
        request_type = await _type(db_session, dept)
        filed = await _file(db_session, dept, request_type["id"])
        await _submit(db_session, dept["alice"], filed["id"])
        async with _client(db_session, dept["alice"]) as client:
            resp = await client.post(
                f"/finance/reimbursement-requests/{filed['id']}/cancel"
            )
        assert resp.status_code == 200, resp.text
        assert await _pending_step(db_session, filed["id"]) is None
        async with _client(db_session, dept["chief"]) as client:
            queue = (await client.get("/finance/approvals/pending")).json()
        assert filed["id"] not in {row["entityId"] for row in queue}

    async def test_a_second_approver_off_the_chain_reads_and_decides_it(
        self, db_session, dept
    ):
        await FinanceService(db_session).create_approval_chain(
            org_id=dept["org_id"],
            created_by=dept["chief"].id,
            name="Chief only",
            applies_to=RR,
            min_amount=0,
            is_default=True,
            steps=[
                {
                    "step_order": 1,
                    "name": "Chief",
                    "step_type": ApprovalStepType.APPROVAL,
                    "approver_type": ApproverType.SPECIFIC_USER,
                    "approver_value": str(dept["chief"].id),
                }
            ],
        )
        org = await db_session.get(Organization, dept["org_id"])
        org.settings = {"finance": {"dual_approval_threshold": 1000}}
        approver_pos = await _position(
            db_session, dept["org_id"], "Trustee", ["finance.approve"]
        )
        trustee = await _user(db_session, dept["org_id"], "trustee", [approver_pos])
        await db_session.flush()
        request_type = await _type(db_session, dept)
        filed = await _file(db_session, dept, request_type["id"])
        await _submit(db_session, dept["alice"], filed["id"])

        # Not on the chain, so not yet the trustee's to read.
        assert (await _get(db_session, trustee, filed["id"])).status_code == 404

        record = await _pending_step(db_session, filed["id"])
        async with _client(db_session, dept["chief"]) as client:
            resp = await client.post(f"/finance/approvals/{record.id}/approve", json={})
        assert resp.status_code == 200, resp.text
        assert (
            await _status(db_session, filed["id"])
            == ReimbursementRequestStatus.PENDING_APPROVAL
        )

        held = await _get(db_session, trustee, filed["id"])
        assert held.status_code == 200, held.text
        assert held.json()["awaitingSecondApproval"] is True
        async with _client(db_session, trustee) as client:
            resp = await client.post(
                f"/finance/approvals/manual/{RR.value}/{filed['id']}/approve",
                json={},
            )
        assert resp.status_code == 204, resp.text
        assert (
            await _status(db_session, filed["id"])
            == ReimbursementRequestStatus.APPROVED
        )

    async def test_a_named_office_limits_who_reads_a_held_request(
        self, db_session, dept
    ):
        await FinanceService(db_session).create_approval_chain(
            org_id=dept["org_id"],
            created_by=dept["chief"].id,
            name="Chief only",
            applies_to=RR,
            min_amount=0,
            is_default=True,
            steps=[
                {
                    "step_order": 1,
                    "name": "Chief",
                    "step_type": ApprovalStepType.APPROVAL,
                    "approver_type": ApproverType.SPECIFIC_USER,
                    "approver_value": str(dept["chief"].id),
                }
            ],
        )
        trustee_pos = await _position(
            db_session, dept["org_id"], "Trustee", ["finance.approve"]
        )
        other_pos = await _position(
            db_session, dept["org_id"], "Auditor", ["finance.approve"]
        )
        trustee = await _user(db_session, dept["org_id"], "trustee", [trustee_pos])
        auditor = await _user(db_session, dept["org_id"], "auditor", [other_pos])
        office = (
            await db_session.execute(
                select(Position.slug).where(Position.id == trustee_pos)
            )
        ).scalar_one()
        org = await db_session.get(Organization, dept["org_id"])
        org.settings = {
            "finance": {
                "dual_approval_threshold": 1000,
                "second_approver_position": office,
            }
        }
        await db_session.flush()
        request_type = await _type(db_session, dept)
        filed = await _file(db_session, dept, request_type["id"])
        await _submit(db_session, dept["alice"], filed["id"])
        record = await _pending_step(db_session, filed["id"])
        async with _client(db_session, dept["chief"]) as client:
            resp = await client.post(f"/finance/approvals/{record.id}/approve", json={})
        assert resp.status_code == 200, resp.text

        assert (await _get(db_session, auditor, filed["id"])).status_code == 404
        held = await _get(db_session, trustee, filed["id"])
        assert held.status_code == 200, held.text

    async def test_a_suspended_past_approver_no_longer_reads_it(self, db_session, dept):
        """Having acted on a step is no standing grant: a department that lets
        suspended members sign in reopens their own records, not requests they
        once decided, nor the files on them."""
        await _chain(db_session, dept, steps=2)
        request_type = await _type(db_session, dept)
        filed = await _file(db_session, dept, request_type["id"])
        await _submit(db_session, dept["alice"], filed["id"])
        document = await _attach(db_session, dept, filed["id"], "Quote")
        record = await _pending_step(db_session, filed["id"])
        async with _client(db_session, dept["chief"]) as client:
            resp = await client.post(f"/finance/approvals/{record.id}/approve", json={})
        assert resp.status_code == 200, resp.text
        assert (await _get(db_session, dept["chief"], filed["id"])).status_code == 200

        dept["chief"].status = UserStatus.SUSPENDED
        await db_session.flush()

        assert (await _get(db_session, dept["chief"], filed["id"])).status_code == 404
        detail = await _get(db_session, dept["alice"], filed["id"])
        attachment_id = next(
            a["id"]
            for a in detail.json()["attachments"]
            if a["documentId"] == str(document.id)
        )
        async with _client(db_session, dept["chief"]) as client:
            download = await client.get(
                f"/finance/reimbursement-requests/{filed['id']}"
                f"/documents/{attachment_id}"
            )
        assert download.status_code == 404

    async def test_an_approver_reads_it_with_the_members_other_requests(
        self, db_session, dept
    ):
        await _chain(db_session, dept, steps=1)
        emt = await _type(db_session, dept)
        books = await _type(db_session, dept, name="Textbooks")
        earlier = await _file(db_session, dept, books["id"], amount="90.00")
        await _submit(db_session, dept["alice"], earlier["id"])
        draft = await _file(db_session, dept, books["id"], amount="15.00")
        filed = await _file(db_session, dept, emt["id"])
        await _submit(db_session, dept["alice"], filed["id"])

        resp = await _get(db_session, dept["chief"], filed["id"])
        assert resp.status_code == 200, resp.text
        others = resp.json()["otherRequestsThisYear"]
        assert [o["id"] for o in others] == [earlier["id"]]
        assert draft["id"] not in {o["id"] for o in others}
        assert others[0]["requestTypeName"] == "Textbooks"

    # ============================================
    # Attached files
    # ============================================

    async def test_a_cancelled_draft_is_not_found_by_an_approver(
        self, db_session, dept
    ):
        """Only a submitted request has approvers. The read asked whether it
        was still a draft, so a draft cancelled before submitting was open to
        every finance.approve holder; it now asks whether it was submitted."""
        approver_pos = await _position(
            db_session, dept["org_id"], "Trustee", ["finance.approve"]
        )
        trustee = await _user(db_session, dept["org_id"], "trustee", [approver_pos])
        request_type = await _type(db_session, dept)
        filed = await _file(db_session, dept, request_type["id"])
        async with _client(db_session, dept["alice"]) as client:
            cancelled = await client.post(
                f"/finance/reimbursement-requests/{filed['id']}/cancel"
            )
        assert cancelled.status_code == 200, cancelled.text

        assert (await _get(db_session, trustee, filed["id"])).status_code == 404
        assert (await _get(db_session, dept["alice"], filed["id"])).status_code == 200

    async def test_a_cancelled_draft_is_not_listed_beside_another_request(
        self, db_session, dept
    ):
        """The reviewer's list of the member's other requests this year left
        out drafts only, so a draft cancelled before submitting still showed
        its title and amount to an approver who cannot open it."""
        request_type = await _type(db_session, dept)
        abandoned = await _file(db_session, dept, request_type["id"], title="Books")
        async with _client(db_session, dept["alice"]) as client:
            cancelled = await client.post(
                f"/finance/reimbursement-requests/{abandoned['id']}/cancel"
            )
        assert cancelled.status_code == 200, cancelled.text
        withdrawn = await _file(db_session, dept, request_type["id"], title="Boots")
        await _submit(db_session, dept["alice"], withdrawn["id"])
        async with _client(db_session, dept["alice"]) as client:
            resp = await client.post(
                f"/finance/reimbursement-requests/{withdrawn['id']}/cancel"
            )
        assert resp.status_code == 200, resp.text
        filed = await _file(db_session, dept, request_type["id"])
        await _submit(db_session, dept["alice"], filed["id"])

        shown = await _get(db_session, dept["chief"], filed["id"])

        assert shown.status_code == 200, shown.text
        assert [o["id"] for o in shown.json()["otherRequestsThisYear"]] == [
            withdrawn["id"]
        ]


async def _attach(db, dept, request_id, label):
    folder = await DocumentsService(db).ensure_finance_receipts_folder(dept["org_id"])
    document = Document(
        organization_id=dept["org_id"],
        folder_id=folder.id,
        name=label,
        file_name=f"{label}.pdf",
    )
    db.add(document)
    await db.flush()
    service = ReimbursementRequestService(db)
    request = await service.get_request(request_id, dept["org_id"])
    assert request is not None
    await service.attach(request, document.id, label, dept["alice"].id)
    return document


@pytest.mark.integration
class TestAttachments:
    async def test_an_attached_document_satisfies_the_type(self, db_session, dept):
        request_type = await _type(
            db_session,
            dept,
            documents=[{"label": "Course syllabus", "required": True}],
        )
        filed = await _file(db_session, dept, request_type["id"])
        assert (await _get(db_session, dept["alice"], filed["id"])).json()[
            "missingDocuments"
        ] == ["Course syllabus"]

        await _attach(db_session, dept, filed["id"], "course syllabus")
        resp = await _submit(db_session, dept["alice"], filed["id"])
        assert resp.status_code == 200, resp.text
        assert [a["label"] for a in resp.json()["attachments"]] == ["course syllabus"]

    async def test_a_submitted_requests_file_cannot_be_deleted(self, db_session, dept):
        request_type = await _type(db_session, dept)
        draft = await _file(db_session, dept, request_type["id"])
        submitted = await _file(db_session, dept, request_type["id"])
        loose = await _attach(db_session, dept, draft["id"], "Quote")
        held = await _attach(db_session, dept, submitted["id"], "Quote")
        assert (
            await _submit(db_session, dept["alice"], submitted["id"])
        ).status_code == 200

        documents = DocumentsService(db_session)
        with pytest.raises(ValueError, match=submitted["requestNumber"]):
            await documents.delete_document(held.id, dept["org_id"], dept["treasurer"])
        assert await documents.delete_document(
            loose.id, dept["org_id"], dept["treasurer"]
        )
