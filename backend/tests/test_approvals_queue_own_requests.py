"""Your own requests are left out of your Approvals queue.

Owner decision 2026-12-26. Nobody approves their own request, and an officer
who raised a cash advance for a member does not approve it either
(``FinanceService._assert_may_approve``), but the queue listed both as if they
could be acted on and the approval was then refused. All three lists on the
Approvals page leave them out: approval steps, requests decided on their own
page, and covers from a budget line. Withdrawing one is still done from the
request's own page.

The one row an officer keeps is theirs to help along rather than to decide: an
approvals administrator's own request waiting on an outside approver's emailed
link, because re-sending that link is offered nowhere else.
"""

from datetime import datetime, timedelta, timezone
from decimal import Decimal
from types import SimpleNamespace

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import PaginationParams
from app.models.finance import (
    ApprovalEntityType,
    CheckRequest,
    CheckRequestStatus,
    PurchaseRequest,
    PurchaseRequestStatus,
)
from app.services.finance_service import FinanceService
from tests.test_finance_approver_enforcement import (
    _approval,
    _client,
    _make_member,
    _make_org,
    _pending_pr,
)

pytestmark = pytest.mark.integration


@pytest.fixture
async def dept(db_session: AsyncSession):
    org_id = await _make_org(db_session)
    officer = await _make_member(db_session, org_id, "finance.view", "finance.approve")
    admin = await _make_member(
        db_session,
        org_id,
        "finance.view",
        "finance.approve",
        "finance.configure_approvals",
    )
    member = await _make_member(db_session, org_id, "finance.request")
    return SimpleNamespace(
        db=db_session,
        org_id=org_id,
        officer=officer,
        admin=admin,
        member=member,
        service=FinanceService(db_session),
    )


async def _advance(dept, *, holder, raiser, routed: bool) -> CheckRequest:
    [year] = await dept.service.list_fiscal_years(
        dept.org_id, PaginationParams(skip=0, limit=1)
    ) or [
        await dept.service.create_fiscal_year(
            org_id=dept.org_id,
            created_by=holder.id,
            name="FY2026",
            start_date=datetime(2026, 1, 1, tzinfo=timezone.utc),
            end_date=datetime(2026, 12, 31, tzinfo=timezone.utc),
        )
    ]
    check = await dept.service.create_check_request(
        dept.org_id,
        holder.id,
        raised_by=raiser.id if raiser else None,
        fiscal_year_id=year.id,
        is_advance=True,
        payee_name="Pat Member",
        amount=Decimal("250.00"),
    )
    check.status = CheckRequestStatus.PENDING_APPROVAL
    if routed:
        chain = await dept.service.create_approval_chain(
            org_id=dept.org_id,
            created_by=holder.id,
            name="Checks",
            applies_to=ApprovalEntityType.CHECK_REQUEST,
            is_default=False,
            steps=[_approval()],
        )
        await dept.service.create_approval_records(
            chain,
            ApprovalEntityType.CHECK_REQUEST,
            check.id,
            Decimal("250.00"),
            holder.id,
        )
    await dept.db.flush()
    return check


async def _unrouted_pr(dept, requester, title: str) -> PurchaseRequest:
    pr, _chain, records = await _pending_pr(
        dept.service, dept.org_id, requester.id, [_approval()], title=title
    )
    for record in records:
        await dept.db.delete(record)
    await dept.db.flush()
    assert pr.status == PurchaseRequestStatus.PENDING_APPROVAL
    return pr


class TestApprovalSteps:
    async def _listed(self, dept, user, **page):
        rows = await dept.service.get_pending_approvals(user, dept.org_id, **page)
        return [row["entity_id"] for row in rows]

    async def test_your_own_request_is_not_in_your_queue(self, dept):
        mine, _c, _r = await _pending_pr(
            dept.service, dept.org_id, dept.officer.id, [_approval()], title="Mine"
        )
        theirs, _c, _r = await _pending_pr(
            dept.service, dept.org_id, dept.member.id, [_approval()], title="Theirs"
        )
        assert await self._listed(dept, dept.officer) == [theirs.id]
        assert set(await self._listed(dept, dept.admin)) == {mine.id, theirs.id}

    async def test_an_administrator_is_not_offered_an_override_on_their_own(self, dept):
        await _pending_pr(
            dept.service,
            dept.org_id,
            dept.admin.id,
            [_approval(approver_type="specific_user", value=dept.officer.id)],
        )
        assert await self._listed(dept, dept.admin) == []
        assert len(await self._listed(dept, dept.officer)) == 1

    async def test_your_own_requests_do_not_shorten_an_administrators_page(self, dept):
        theirs, _c, _r = await _pending_pr(
            dept.service, dept.org_id, dept.member.id, [_approval()], title="Theirs"
        )
        for title in ("Mine 1", "Mine 2"):
            mine, _c, _r = await _pending_pr(
                dept.service, dept.org_id, dept.admin.id, [_approval()], title=title
            )
            # Newest first, so both would fill the page ahead of theirs.
            mine.created_at = theirs.created_at + timedelta(minutes=5)
        await dept.db.flush()
        assert await self._listed(dept, dept.admin, limit=1) == [theirs.id]

    async def test_an_advance_you_raised_for_a_member_is_left_out(self, dept):
        check = await _advance(
            dept, holder=dept.member, raiser=dept.officer, routed=True
        )
        assert await self._listed(dept, dept.officer) == []
        assert await self._listed(dept, dept.admin) == [check.id]

    async def test_an_administrator_keeps_their_own_emailed_step_to_resend_it(
        self, dept
    ):
        await _pending_pr(
            dept.service,
            dept.org_id,
            dept.admin.id,
            [_approval(approver_type="email", value="cpa@example.com")],
        )
        async with _client(dept.db, dept.admin) as client:
            response = await client.get("/finance/approvals/pending")
        assert response.status_code == 200, response.text
        [row] = response.json()
        assert row["isOwnRequest"] is True
        assert row["canResendEmail"] is True
        assert row["canAct"] is False
        assert row["requiresOverride"] is False


class TestRequestsDecidedOnTheirOwnPage:
    async def test_yours_and_an_advance_you_raised_are_left_out(self, dept):
        mine = await _unrouted_pr(dept, dept.officer, "Mine")
        theirs = await _unrouted_pr(dept, dept.member, "Theirs")
        raised = await _advance(
            dept, holder=dept.member, raiser=dept.officer, routed=False
        )

        async def listed(user):
            async with _client(dept.db, user) as client:
                response = await client.get("/finance/approvals/unrouted")
            assert response.status_code == 200, response.text
            return {row["entityId"] for row in response.json()}

        assert await listed(dept.officer) == {theirs.id}
        assert await listed(dept.admin) == {mine.id, theirs.id, raised.id}
