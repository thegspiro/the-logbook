"""Finance defects found by the line-by-line review of 2026-12-23.

* Paying an expense report by check submitted the check into its approval
  chain without emailing the approvers it now waited on.
* Money moving into approval, or out of it by a cancellation, and changes to
  budgets, categories, dues schedules and export mappings left no audit event
  while their siblings did.
* Repointing an expense line at a closed budget line was accepted, then
  refused at submission.
"""

from decimal import Decimal

import pytest
from sqlalchemy import select

from app.api.v1.endpoints import finance as finance_endpoints
from app.models.audit import AuditLog
from app.models.finance import (
    ApprovalChain,
    ApprovalChainStep,
    ApprovalEntityType,
    ApprovalStepType,
    ApproverType,
)
from app.services.finance_approval_notifications import STEP_REACHED
from app.services.finance_service import FinanceService
from tests.test_finance_reimbursement_flow import (  # noqa: F401 (dept: fixture)
    _approved_report,
    _claim,
    _client_as,
    dept,
)

pytestmark = pytest.mark.integration


async def _events(db, org_id: str) -> list[str]:
    rows = await db.execute(
        select(AuditLog.event_type)
        .where(
            AuditLog.organization_id == org_id,
            AuditLog.event_type.like("finance.%"),
        )
        .order_by(AuditLog.id)
    )
    return list(rows.scalars().all())


async def _audit_data(db, org_id: str, event_type: str) -> dict:
    row = (
        await db.execute(
            select(AuditLog).where(
                AuditLog.organization_id == org_id, AuditLog.event_type == event_type
            )
        )
    ).scalar_one()
    return row.event_data


class TestPayingAReportByCheck:
    async def test_the_checks_approvers_are_emailed(
        self, db_session, dept, monkeypatch  # noqa: F811
    ):
        er = await _approved_report(db_session, dept)
        chain = ApprovalChain(
            organization_id=dept["org_id"],
            name="Checks",
            applies_to=ApprovalEntityType.CHECK_REQUEST,
            is_active=True,
            created_by=dept["user_id"],
        )
        db_session.add(chain)
        await db_session.flush()
        db_session.add(
            ApprovalChainStep(
                chain_id=chain.id,
                step_order=0,
                name="Treasurer",
                step_type=ApprovalStepType.APPROVAL,
                approver_type=ApproverType.PERMISSION,
                approver_value="finance.approve",
            )
        )
        await db_session.flush()
        sent = []

        async def record(_db, notices):
            sent.extend(notices)

        monkeypatch.setattr(finance_endpoints, "send_approval_notices", record)
        async with await _client_as(
            db_session, dept["org_id"], dept["user_id"], ["finance.manage"]
        ) as client:
            response = await client.post(
                f"/finance/expense-reports/{er.id}/reimbursement-check", json={}
            )

        assert response.status_code == 201, response.text
        assert [(n.kind, n.entity_id) for n in sent] == [
            (STEP_REACHED, response.json()["id"])
        ]


class TestRepointingAnExpenseLine:
    async def test_a_closed_budget_line_is_refused_when_chosen(
        self, db_session, dept  # noqa: F811
    ):
        service = FinanceService(db_session)
        er = await _claim(db_session, dept, "180.00")
        item = er.line_items[0]
        item.budget_id = None
        dept["training"].is_active = False
        await db_session.flush()

        with pytest.raises(ValueError, match="inactive"):
            await service.update_expense_line_item(
                er.id, item.id, dept["org_id"], budget_id=dept["line"].id
            )

    async def test_a_line_already_on_it_can_still_be_edited(
        self, db_session, dept  # noqa: F811
    ):
        service = FinanceService(db_session)
        er = await _claim(db_session, dept, "180.00")
        item = er.line_items[0]
        dept["training"].is_active = False
        await db_session.flush()

        edited = await service.update_expense_line_item(
            er.id,
            item.id,
            dept["org_id"],
            budget_id=item.budget_id,
            description="Nozzles",
        )
        assert edited.description == "Nozzles"


class TestAuditTrail:
    async def test_a_purchase_is_audited_as_it_moves(
        self, db_session, dept  # noqa: F811
    ):
        path = f"/finance/purchase-requests/{dept['pr'].id}"
        async with await _client_as(
            db_session, dept["org_id"], dept["user_id"], ["finance.manage"]
        ) as client:
            for step in ("mark-ordered", "mark-received", "cancel"):
                response = await client.post(f"{path}/{step}")
                assert response.status_code == 200, response.text

        assert await _events(db_session, dept["org_id"]) == [
            "finance.purchase_request_ordered",
            "finance.purchase_request_received",
            "finance.purchase_request_cancelled",
        ]
        assert await _audit_data(
            db_session, dept["org_id"], "finance.purchase_request_cancelled"
        ) == {"request_number": "PR-2026-0100"}

    async def test_submitting_a_report_and_a_check_is_audited(
        self, db_session, dept  # noqa: F811
    ):
        er = await _claim(db_session, dept, "180.00")
        cr = await FinanceService(db_session).create_check_request(
            dept["org_id"],
            dept["member_id"],
            fiscal_year_id=dept["fy_id"],
            payee_name="Supply Co",
            amount=Decimal("80.00"),
        )
        async with await _client_as(
            db_session, dept["org_id"], dept["member_id"], ["finance.request"]
        ) as client:
            report = await client.post(f"/finance/expense-reports/{er.id}/submit")
            check = await client.post(f"/finance/check-requests/{cr.id}/submit")
        assert (report.status_code, check.status_code) == (200, 200)

        assert await _events(db_session, dept["org_id"]) == [
            "finance.expense_report_submitted",
            "finance.check_request_submitted",
        ]

    async def test_changes_to_the_books_setup_are_audited(
        self, db_session, dept  # noqa: F811
    ):
        async with await _client_as(
            db_session, dept["org_id"], dept["user_id"], ["finance.manage"]
        ) as client:
            category = await client.post(
                "/finance/budget-categories", json={"name": "Hoses"}
            )
            category_id = category.json()["id"]
            await client.put(
                f"/finance/budget-categories/{category_id}", json={"name": "Hose"}
            )
            budget = await client.post(
                "/finance/budgets",
                json={
                    "fiscalYearId": dept["fy_id"],
                    "categoryId": category_id,
                    "amountBudgeted": "0.00",
                },
            )
            assert budget.status_code == 201, budget.text
            await client.put(
                f"/finance/budgets/{budget.json()['id']}", json={"notes": "New"}
            )
            await client.delete(f"/finance/budget-categories/{category_id}")
            mapping = await client.post(
                "/finance/export/mappings",
                json={
                    "mappingType": "expense",
                    "internalCategory": "Hose",
                    "qbAccountName": "Hoses",
                },
            )
            assert mapping.status_code == 201, mapping.text
            mapping_id = mapping.json()["id"]
            await client.put(
                f"/finance/export/mappings/{mapping_id}", json={"qbAccountName": "H"}
            )
            await client.delete(f"/finance/export/mappings/{mapping_id}")
            schedule = await client.post(
                "/finance/dues-schedules",
                json={
                    "name": "2026 dues",
                    "amount": "50.00",
                    "frequency": "annual",
                    "dueDate": "2026-06-30T12:00:00Z",
                },
            )
            assert schedule.status_code == 201, schedule.text
            schedule_id = schedule.json()["id"]
            await client.put(
                f"/finance/dues-schedules/{schedule_id}", json={"notes": "x"}
            )
            generated = await client.post(
                f"/finance/dues-schedules/{schedule_id}/generate"
            )
            assert generated.status_code == 200, generated.text

        assert await _events(db_session, dept["org_id"]) == [
            "finance.budget_category_created",
            "finance.budget_category_updated",
            "finance.budget_created",
            "finance.budget_updated",
            "finance.budget_category_deactivated",
            "finance.export_mapping_created",
            "finance.export_mapping_updated",
            "finance.export_mapping_deleted",
            "finance.dues_schedule_created",
            "finance.dues_schedule_updated",
            "finance.dues_generated",
        ]
        assert await _audit_data(
            db_session, dept["org_id"], "finance.budget_updated"
        ) == {"budget_id": budget.json()["id"], "fields": ["notes"]}
