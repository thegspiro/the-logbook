"""Reimbursement requests on the budget: the line an approved request holds.

Owner decisions of 2026-12-16 and 2026-12-18 (thread "Add pre-approved
reimbursement requests to finance"): a request comes out of a budget line in
its type's category, in the year it is filed for. Approval in an active or
closing year holds its total on that line, as an approved purchase request
does; approval in a draft year holds nothing yet, shows the request as a
planned cost on that line, and holds it when the year starts. Cancelling an
approved request gives the hold back.
"""

import importlib.util
from decimal import Decimal
from pathlib import Path

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import select

from app.models.finance import (
    Budget,
    BudgetCategory,
    BudgetPlanningStage,
    ChargeAccess,
    FiscalYear,
    FiscalYearStatus,
)
from app.models.reimbursement_request import ReimbursementRequest
from app.services.finance_service import FinanceService
from tests.test_finance_budget_owners import _org, _position, _user, _year
from tests.test_reimbursement_requests import (
    RR,
    _client,
    _file,
    _get,
    _submit,
    _type,
)

pytestmark = pytest.mark.integration


@pytest.fixture
async def dept(db_session):
    """test_reimbursement_requests' department: a member, two officers who
    approve, a Treasurer, an active FY2026 and a Training category."""
    org_id = await _org(db_session, "rr-budget")
    member = await _position(db_session, org_id, "Member", ["finance.request"])
    officer = await _position(
        db_session,
        org_id,
        "Officer",
        ["finance.request", "finance.view", "finance.approve"],
    )
    treasurer = await _position(
        db_session, org_id, "Treasurer", ["finance.request", "finance.manage"]
    )
    people = {
        "alice": await _user(db_session, org_id, "alice", [member]),
        "chief": await _user(db_session, org_id, "chief", [officer]),
        "treasurer": await _user(db_session, org_id, "treasurer", [treasurer]),
    }
    year = _year(org_id, "FY2026", FiscalYearStatus.ACTIVE, people["chief"].id, 2026)
    training = BudgetCategory(organization_id=org_id, name="Training")
    db_session.add_all([year, training])
    await db_session.flush()
    return {"org_id": org_id, "fy_id": year.id, "category_id": training.id, **people}


async def _line(db, dept, amount, *, fy_id=None, category_id=None) -> Budget:
    line = Budget(
        organization_id=dept["org_id"],
        fiscal_year_id=fy_id or dept["fy_id"],
        category_id=category_id or dept["category_id"],
        amount_budgeted=Decimal(amount),
        created_by=dept["treasurer"].id,
    )
    db.add(line)
    await db.flush()
    return line


async def _reread(db, model, row_id):
    return (
        await db.execute(
            select(model)
            .where(model.id == row_id)
            .execution_options(populate_existing=True)
        )
    ).scalar_one()


async def _approve(db, dept, request_id):
    async with _client(db, dept["chief"]) as client:
        return await client.post(
            f"/finance/approvals/manual/{RR.value}/{request_id}/approve", json={}
        )


async def _approved(db, dept, amount="1200.00", **body):
    request_type = await _type(db, dept)
    filed = await _file(db, dept, request_type["id"], amount=amount, **body)
    submitted = await _submit(db, dept["alice"], filed["id"])
    assert submitted.status_code == 200, submitted.text
    resp = await _approve(db, dept, filed["id"])
    return filed, resp


async def _draft_year(db, dept, name="FY2027") -> FiscalYear:
    year = _year(dept["org_id"], name, FiscalYearStatus.DRAFT, dept["chief"].id, 2026)
    year.planning_stage = BudgetPlanningStage.ADOPTED
    db.add(year)
    await db.flush()
    return year


class TestHeldOnApproval:
    async def test_approval_in_an_active_year_holds_the_total(self, db_session, dept):
        line = await _line(db_session, dept, "5000.00")
        filed, resp = await _approved(db_session, dept)
        assert resp.status_code == 204, resp.text

        assert (await _reread(db_session, Budget, line.id)).amount_encumbered == (
            Decimal("1200.00")
        )
        detail = (await _get(db_session, dept["alice"], filed["id"])).json()
        assert detail["budgetId"] == line.id
        assert detail["budgetName"] == "Training"
        assert detail["budgetHold"] == "held"
        activity = await FinanceService(db_session).list_budget_transactions(
            line.id, dept["org_id"], 25, 0
        )
        assert [
            (row["kind"], row["amount"], row["effect"]) for row in activity["items"]
        ] == [("reimbursement_request", Decimal("1200.00"), "encumbered")]

    async def test_a_line_without_room_refuses_the_approval(self, db_session, dept):
        line = await _line(db_session, dept, "1000.00")
        filed, resp = await _approved(db_session, dept, amount="1200.00")
        assert resp.status_code == 409, resp.text

        assert (await _reread(db_session, Budget, line.id)).amount_encumbered == 0
        request = await _reread(db_session, ReimbursementRequest, filed["id"])
        assert request.status.value == "pending_approval"
        assert request.budget_held_at is None

    async def test_cancelling_after_approval_gives_the_hold_back(
        self, db_session, dept
    ):
        line = await _line(db_session, dept, "5000.00")
        filed, resp = await _approved(db_session, dept)
        assert resp.status_code == 204, resp.text
        async with _client(db_session, dept["alice"]) as client:
            cancelled = await client.post(
                f"/finance/reimbursement-requests/{filed['id']}/cancel"
            )
        assert cancelled.status_code == 200, cancelled.text

        assert (await _reread(db_session, Budget, line.id)).amount_encumbered == 0
        activity = await FinanceService(db_session).list_budget_transactions(
            line.id, dept["org_id"], 25, 0
        )
        assert activity["items"] == []

    async def test_a_year_with_no_line_holds_nothing(self, db_session, dept):
        filed, resp = await _approved(db_session, dept)
        assert resp.status_code == 204, resp.text
        detail = (await _get(db_session, dept["alice"], filed["id"])).json()
        assert detail["status"] == "approved"
        assert detail["budgetId"] is None
        assert detail["budgetHold"] is None


class TestChoosingTheLine:
    async def test_the_one_line_of_the_category_is_used(self, db_session, dept):
        line = await _line(db_session, dept, "5000.00")
        # A line in another category is not a candidate.
        other = BudgetCategory(organization_id=dept["org_id"], name="Apparatus")
        db_session.add(other)
        await db_session.flush()
        await _line(db_session, dept, "5000.00", category_id=other.id)

        request_type = await _type(db_session, dept)
        filed = await _file(db_session, dept, request_type["id"])
        submitted = await _submit(db_session, dept["alice"], filed["id"])
        assert submitted.status_code == 200, submitted.text
        assert submitted.json()["budgetId"] == line.id

    async def test_a_line_below_the_category_counts(self, db_session, dept):
        sub = BudgetCategory(
            organization_id=dept["org_id"],
            name="EMT courses",
            parent_category_id=dept["category_id"],
        )
        db_session.add(sub)
        await db_session.flush()
        line = await _line(db_session, dept, "5000.00", category_id=sub.id)

        request_type = await _type(db_session, dept)
        filed = await _file(db_session, dept, request_type["id"])
        submitted = await _submit(db_session, dept["alice"], filed["id"])
        assert submitted.status_code == 200, submitted.text
        assert submitted.json()["budgetId"] == line.id

    async def test_several_lines_ask_the_member_to_choose(self, db_session, dept):
        await _line(db_session, dept, "5000.00")
        chosen = await _line(db_session, dept, "5000.00")
        request_type = await _type(db_session, dept)
        filed = await _file(db_session, dept, request_type["id"])

        refused = await _submit(db_session, dept["alice"], filed["id"])
        assert refused.status_code == 400
        assert "Choose which budget line" in refused.json()["detail"]

        async with _client(db_session, dept["alice"]) as client:
            saved = await client.put(
                f"/finance/reimbursement-requests/{filed['id']}",
                json={"budgetId": chosen.id},
            )
        assert saved.status_code == 200, saved.text
        submitted = await _submit(db_session, dept["alice"], filed["id"])
        assert submitted.status_code == 200, submitted.text
        assert submitted.json()["budgetId"] == chosen.id

    async def test_a_line_of_another_category_is_refused(self, db_session, dept):
        other = BudgetCategory(organization_id=dept["org_id"], name="Apparatus")
        db_session.add(other)
        await db_session.flush()
        wrong = await _line(db_session, dept, "5000.00", category_id=other.id)
        request_type = await _type(db_session, dept)
        async with _client(db_session, dept["alice"]) as client:
            resp = await client.post(
                "/finance/reimbursement-requests",
                json={
                    "requestTypeId": request_type["id"],
                    "fiscalYearId": dept["fy_id"],
                    "title": "EMT-Basic course",
                    "budgetId": wrong.id,
                    "costLines": [{"label": "Tuition", "amount": "100.00"}],
                },
            )
        assert resp.status_code == 400
        assert "own budget category" in resp.json()["detail"]

    async def test_a_line_of_another_year_is_refused(self, db_session, dept):
        draft = await _draft_year(db_session, dept)
        elsewhere = await _line(db_session, dept, "5000.00", fy_id=draft.id)
        request_type = await _type(db_session, dept)
        async with _client(db_session, dept["alice"]) as client:
            resp = await client.post(
                "/finance/reimbursement-requests",
                json={
                    "requestTypeId": request_type["id"],
                    "fiscalYearId": dept["fy_id"],
                    "title": "EMT-Basic course",
                    "budgetId": elsewhere.id,
                    "costLines": [{"label": "Tuition", "amount": "100.00"}],
                },
            )
        assert resp.status_code == 400
        assert "not in this request's fiscal year" in resp.json()["detail"]

    async def test_moving_to_another_year_leaves_the_old_line(self, db_session, dept):
        line = await _line(db_session, dept, "5000.00")
        draft = await _draft_year(db_session, dept)
        request_type = await _type(db_session, dept)
        filed = await _file(db_session, dept, request_type["id"], budgetId=line.id)
        assert filed["budgetId"] == line.id
        async with _client(db_session, dept["alice"]) as client:
            moved = await client.put(
                f"/finance/reimbursement-requests/{filed['id']}",
                json={"fiscalYearId": draft.id},
            )
        assert moved.status_code == 200, moved.text
        assert moved.json()["budgetId"] is None

    async def _sub(self, db, dept, name, **fields) -> BudgetCategory:
        sub = BudgetCategory(
            organization_id=dept["org_id"],
            name=name,
            parent_category_id=dept["category_id"],
            **fields,
        )
        db.add(sub)
        await db.flush()
        return sub

    async def test_a_line_in_an_inactive_category_is_not_counted(
        self, db_session, dept
    ):
        line = await _line(db_session, dept, "5000.00")
        retired = await self._sub(db_session, dept, "Old courses", is_active=False)
        await _line(db_session, dept, "5000.00", category_id=retired.id)

        request_type = await _type(db_session, dept)
        filed = await _file(db_session, dept, request_type["id"])
        submitted = await _submit(db_session, dept["alice"], filed["id"])
        assert submitted.status_code == 200, submitted.text
        assert submitted.json()["budgetId"] == line.id

    async def test_a_line_the_member_may_not_charge_is_not_chosen_for_them(
        self, db_session, dept
    ):
        kept = await self._sub(
            db_session, dept, "Officer courses", charge_access=ChargeAccess.RESTRICTED
        )
        await _line(db_session, dept, "5000.00", category_id=kept.id)

        request_type = await _type(db_session, dept)
        filed = await _file(db_session, dept, request_type["id"])
        submitted = await _submit(db_session, dept["alice"], filed["id"])
        assert submitted.status_code == 200, submitted.text
        assert submitted.json()["budgetId"] is None

    async def test_a_finance_manager_may_file_on_a_restricted_line(
        self, db_session, dept
    ):
        kept = await self._sub(
            db_session, dept, "Officer courses", charge_access=ChargeAccess.RESTRICTED
        )
        line = await _line(db_session, dept, "5000.00", category_id=kept.id)
        request_type = await _type(db_session, dept)
        filed = await _file(
            db_session,
            dept,
            request_type["id"],
            user=dept["treasurer"],
            budgetId=line.id,
        )
        assert filed["budgetId"] == line.id

    async def test_the_picker_offers_only_the_types_lines(self, db_session, dept):
        line = await _line(db_session, dept, "5000.00")
        other = BudgetCategory(organization_id=dept["org_id"], name="Apparatus")
        db_session.add(other)
        await db_session.flush()
        await _line(db_session, dept, "5000.00", category_id=other.id)
        request_type = await _type(db_session, dept)
        async with _client(db_session, dept["alice"]) as client:
            resp = await client.get(
                "/finance/budgets/options",
                params={
                    "fiscal_year_id": dept["fy_id"],
                    "reimbursement_type_id": request_type["id"],
                },
            )
        assert resp.status_code == 200, resp.text
        assert [row["id"] for row in resp.json()] == [line.id]

    async def test_a_drafts_line_kept_when_its_category_closes(self, db_session, dept):
        """The picker still lists a draft's own line after its category is
        made inactive, flagged, so an unrelated save does not clear it and
        submitting does not quietly move the request to another line."""
        closing = await self._sub(db_session, dept, "North courses")
        north = await _line(db_session, dept, "5000.00", category_id=closing.id)
        south = await _line(db_session, dept, "5000.00")
        request_type = await _type(db_session, dept)
        filed = await _file(db_session, dept, request_type["id"], budgetId=north.id)
        closing.is_active = False
        await db_session.flush()

        async with _client(db_session, dept["alice"]) as client:
            resp = await client.get(
                "/finance/budgets/options",
                params={
                    "fiscal_year_id": dept["fy_id"],
                    "reimbursement_type_id": request_type["id"],
                },
            )
        assert resp.status_code == 200, resp.text
        flags = {row["id"]: row["categoryActive"] for row in resp.json()}
        assert flags == {north.id: False, south.id: True}

        submitted = await _submit(db_session, dept["alice"], filed["id"])
        assert submitted.status_code == 400, submitted.text
        assert (
            await _reread(db_session, ReimbursementRequest, filed["id"])
        ).budget_id == north.id


class TestLockedYear:
    async def test_a_held_request_in_a_locked_year_cannot_be_cancelled(
        self, db_session, dept
    ):
        line = await _line(db_session, dept, "5000.00")
        filed, resp = await _approved(db_session, dept)
        assert resp.status_code == 204, resp.text
        year = await db_session.get(FiscalYear, dept["fy_id"])
        year.status = FiscalYearStatus.CLOSED
        year.is_locked = True
        await db_session.flush()

        detail = (await _get(db_session, dept["alice"], filed["id"])).json()
        assert detail["canCancel"] is False
        async with _client(db_session, dept["alice"]) as client:
            refused = await client.post(
                f"/finance/reimbursement-requests/{filed['id']}/cancel"
            )
        assert refused.status_code == 400
        assert "locked" in refused.json()["detail"]
        assert (await _reread(db_session, Budget, line.id)).amount_encumbered == (
            Decimal("1200.00")
        )


class TestPlannedInADraftYear:
    async def test_approval_in_a_draft_year_is_planned_not_held(self, db_session, dept):
        draft = await _draft_year(db_session, dept)
        line = await _line(db_session, dept, "0.00", fy_id=draft.id)
        filed, resp = await _approved(db_session, dept, fiscalYearId=draft.id)
        assert resp.status_code == 204, resp.text

        assert (await _reread(db_session, Budget, line.id)).amount_encumbered == 0
        detail = (await _get(db_session, dept["alice"], filed["id"])).json()
        assert detail["budgetHold"] == "planned"
        async with _client(db_session, dept["chief"]) as client:
            rows = (
                await client.get(
                    "/finance/budgets", params={"fiscal_year_id": draft.id}
                )
            ).json()
        assert [(row["id"], row["amountPlanned"]) for row in rows] == [
            (line.id, "1200.00")
        ]

    async def test_starting_the_year_holds_what_was_planned(self, db_session, dept):
        await self._end_the_current_year(db_session, dept)
        draft = await _draft_year(db_session, dept)
        line = await _line(db_session, dept, "0.00", fy_id=draft.id)
        filed, resp = await _approved(db_session, dept, fiscalYearId=draft.id)
        assert resp.status_code == 204, resp.text
        line.amount_budgeted = Decimal("3000.00")
        await db_session.flush()

        await FinanceService(db_session).activate_fiscal_year(draft.id, dept["org_id"])

        assert (await _reread(db_session, Budget, line.id)).amount_encumbered == (
            Decimal("1200.00")
        )
        detail = (await _get(db_session, dept["alice"], filed["id"])).json()
        assert detail["budgetHold"] == "held"

    async def test_a_line_too_small_stops_the_year_starting(self, db_session, dept):
        await self._end_the_current_year(db_session, dept)
        draft = await _draft_year(db_session, dept)
        line = await _line(db_session, dept, "1000.00", fy_id=draft.id)
        filed, resp = await _approved(db_session, dept, fiscalYearId=draft.id)
        assert resp.status_code == 204, resp.text
        number = filed["requestNumber"]

        with pytest.raises(ValueError, match="FY2027 cannot start") as refused:
            await FinanceService(db_session).activate_fiscal_year(
                draft.id, dept["org_id"]
            )
        assert f"Training ({number})" in str(refused.value)
        assert (await _reread(db_session, Budget, line.id)).amount_encumbered == 0

    async def test_a_line_added_while_planning_is_used_at_the_start(
        self, db_session, dept
    ):
        await self._end_the_current_year(db_session, dept)
        draft = await _draft_year(db_session, dept)
        filed, resp = await _approved(db_session, dept, fiscalYearId=draft.id)
        assert resp.status_code == 204, resp.text
        line = await _line(db_session, dept, "2000.00", fy_id=draft.id)

        await FinanceService(db_session).activate_fiscal_year(draft.id, dept["org_id"])

        request = await _reread(db_session, ReimbursementRequest, filed["id"])
        assert request.budget_id == line.id
        assert request.budget_held_at is not None
        assert (await _reread(db_session, Budget, line.id)).amount_encumbered == (
            Decimal("1200.00")
        )

    @staticmethod
    async def _end_the_current_year(db, dept):
        # Only one year may be active, so the fixture's FY2026 goes into its
        # year-end close before the draft can start.
        current = await db.get(FiscalYear, dept["fy_id"])
        current.status = FiscalYearStatus.CLOSED
        await db.flush()


class TestDowngrade:
    async def test_downgrade_gives_back_only_the_reimbursement_holds(
        self, db_session, dept
    ):
        """The previous release has no record of a request's hold, so the
        downgrade releases it rather than strand it on the line; another
        hold on the same line (a purchase request's $500) stays."""
        line = await _line(db_session, dept, "5000.00")
        line.amount_encumbered = Decimal("500.00")
        await db_session.flush()
        filed, resp = await _approved(db_session, dept)
        assert resp.status_code == 204, resp.text
        assert (await _reread(db_session, Budget, line.id)).amount_encumbered == (
            Decimal("1700.00")
        )

        path = next(
            Path(__file__)
            .resolve()
            .parents[1]
            .glob("alembic/versions/*_0a59b9714001_*.py")
        )
        spec = importlib.util.spec_from_file_location("_rr_budget_holds", path)
        assert spec is not None
        assert spec.loader is not None
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)

        def release(sync_conn):
            # Only the data step: the column drops are DDL, which MySQL
            # commits implicitly, and would escape the test's rollback.
            with Operations.context(MigrationContext.configure(sync_conn)):
                module._release_holds()

        connection = await db_session.connection()
        await connection.run_sync(release)

        assert (await _reread(db_session, Budget, line.id)).amount_encumbered == (
            Decimal("500.00")
        )

        # A downgrade stopped after this step, before the columns went, is
        # run again from the start: the release must not take the
        # purchase request's $500 as well.
        await connection.run_sync(release)

        assert (await _reread(db_session, Budget, line.id)).amount_encumbered == (
            Decimal("500.00")
        )
