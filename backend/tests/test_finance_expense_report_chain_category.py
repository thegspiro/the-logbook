"""An expense-report chain is never limited to a budget category.

An expense report's lines can each charge a different budget line, so it is
routed on its total alone (FinanceService._request_chain passes no category
for one). A category on an expense-report chain therefore made the chain
skip every report: it was saved, listed and never used. It is refused on
create and on update, so the screen cannot offer a chain that does nothing.
"""

import uuid

import pytest
from sqlalchemy import text

from app.models.finance import ApprovalEntityType, BudgetCategory
from app.models.user import User
from app.services.finance_service import FinanceService

pytestmark = [pytest.mark.integration]

REFUSED = "An expense report chain cannot be limited to a budget category"


@pytest.fixture
async def dept(db_session):
    org_id = str(uuid.uuid4())
    await db_session.execute(
        text(
            "INSERT INTO organizations (id, name, organization_type, slug, timezone) "
            "VALUES (:id, 'Chain Dept', 'fire_department', :slug, 'UTC')"
        ),
        {"id": org_id, "slug": f"erc-{org_id[:8]}"},
    )
    tag = uuid.uuid4().hex[:8]
    admin = User(
        id=str(uuid.uuid4()),
        organization_id=org_id,
        username=f"erc-admin-{tag}",
        email=f"erc-admin-{tag}@dept.test",
        first_name="Chain",
        last_name="Admin",
        password_hash="x",
    )
    db_session.add(admin)
    await db_session.flush()
    return {"org_id": org_id, "admin": admin, "service": FinanceService(db_session)}


async def _category(db_session, org_id) -> BudgetCategory:
    category = BudgetCategory(organization_id=org_id, name="Training")
    db_session.add(category)
    await db_session.flush()
    return category


async def test_a_new_expense_report_chain_with_a_category_is_refused(db_session, dept):
    category = await _category(db_session, dept["org_id"])
    with pytest.raises(ValueError, match=REFUSED):
        await dept["service"].create_approval_chain(
            org_id=dept["org_id"],
            created_by=dept["admin"].id,
            name="Training expenses",
            applies_to=ApprovalEntityType.EXPENSE_REPORT,
            budget_category_id=category.id,
        )


async def test_a_purchase_chain_may_still_be_limited_to_a_category(db_session, dept):
    category = await _category(db_session, dept["org_id"])
    chain = await dept["service"].create_approval_chain(
        org_id=dept["org_id"],
        created_by=dept["admin"].id,
        name="Training purchases",
        applies_to=ApprovalEntityType.PURCHASE_REQUEST,
        budget_category_id=category.id,
    )
    assert chain.budget_category_id == category.id


async def test_moving_a_category_chain_to_expense_reports_is_refused(db_session, dept):
    category = await _category(db_session, dept["org_id"])
    chain = await dept["service"].create_approval_chain(
        org_id=dept["org_id"],
        created_by=dept["admin"].id,
        name="Training purchases",
        applies_to=ApprovalEntityType.PURCHASE_REQUEST,
        budget_category_id=category.id,
    )
    with pytest.raises(ValueError, match=REFUSED):
        await dept["service"].update_approval_chain(
            chain.id, dept["org_id"], applies_to="expense_report"
        )


async def test_adding_a_category_to_an_expense_report_chain_is_refused(
    db_session, dept
):
    category = await _category(db_session, dept["org_id"])
    chain = await dept["service"].create_approval_chain(
        org_id=dept["org_id"],
        created_by=dept["admin"].id,
        name="Expenses",
        applies_to=ApprovalEntityType.EXPENSE_REPORT,
    )
    with pytest.raises(ValueError, match=REFUSED):
        await dept["service"].update_approval_chain(
            chain.id, dept["org_id"], budget_category_id=category.id
        )
