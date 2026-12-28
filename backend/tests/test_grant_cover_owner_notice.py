"""Grant overrun cover: the cover line's owner is emailed when a request needs
their line (owner decision of 2026-12-21).

The notice follows the finance approval notices (``finance_approval_notifications``):
email only, ``FINANCE_DUTIES``, queued while the request is submitted and sent
after the commit. It goes to the members holding the cover line's owner
position, never to the requester, and carries no amount (owner decision of
2026-12-28): neither the request's own nor the grant/cover split.
"""

import pytest

from app.models.finance import (
    ApprovalEntityType,
    Budget,
    CheckRequest,
    PurchaseRequest,
)
from app.models.user import user_positions
from app.services.finance_approval_notifications import (
    COVER_REQUESTED,
    notice_facts,
    send_approval_notices,
)
from app.services.finance_service import FinanceService
from tests import test_finance_named_approver_notices as named_notices
from tests import test_grant_cover_approval as cover_approval
from tests import test_grant_overrun_cover_charging as cover_charging
from tests.test_finance_budget_owners import _user
from tests.test_grant_cover_approval import _approval, _chain
from tests.test_grant_overrun_cover_charging import _draft

# Shared fixtures, as test_grant_cover_approval shares ``env``.
env = cover_charging.env
people = cover_approval.people
mailer = named_notices.mailer

PR = ApprovalEntityType.PURCHASE_REQUEST
CR = ApprovalEntityType.CHECK_REQUEST
TEMPLATE = "finance_cover_requested"


async def _submit(db, env, model):
    row = await _draft(db, env, model, cover_budget_id=env["owned"])
    service = FinanceService(db)
    if model is PurchaseRequest:
        row = await service.submit_purchase_request(
            row.id, env["org_id"], env["member"].id
        )
    else:
        row = await service.submit_check_request(
            row.id, env["org_id"], env["member"].id
        )
    return row, service.take_approval_notices()


@pytest.mark.integration
class TestTheOwnerIsToldTheirLineIsAsked:
    @pytest.mark.parametrize(
        ("model", "kind"), [(PurchaseRequest, PR), (CheckRequest, CR)]
    )
    async def test_submit_emails_the_owner_once(
        self, db_session, env, people, mailer, model, kind
    ):
        await _chain(db_session, env, kind)
        row, notices = await _submit(db_session, env, model)

        assert [n.kind for n in notices] == [COVER_REQUESTED]
        await send_approval_notices(db_session, notices)

        assert mailer.to(TEMPLATE) == [people["owner"].email]
        assert env["member"].email not in mailer.to(TEMPLATE)
        assert people["admin"].email not in mailer.to(TEMPLATE)

    async def test_the_email_names_the_line_and_never_the_split(
        self, db_session, env, people, mailer
    ):
        await _chain(db_session, env, PR)
        row, notices = await _submit(db_session, env, PurchaseRequest)
        await send_approval_notices(db_session, notices)

        (send,) = [s for s in mailer.sends if s["template_type"] == TEMPLATE]
        budget = await db_session.get(Budget, env["owned"])
        label = (
            await FinanceService(db_session).budget_line_labels(
                env["org_id"], budget.fiscal_year_id, [budget.id]
            )
        )[budget.id]
        for body in (send["html"], send["text"]):
            assert label in body
            assert row.title in body
            assert "/finance/approvals" in body
            assert "Grant" not in body
            # No amount at all (owner decision of 2026-12-28): their line
            # later shows the cover share, and the amount less it is what
            # the grant had left.
            assert f"{row.estimated_amount:,.2f}" not in body
            assert "Amount" not in body

    async def test_a_decided_cover_sends_nothing(self, db_session, env, people, mailer):
        await _chain(db_session, env, PR)
        row, notices = await _submit(db_session, env, PurchaseRequest)
        await FinanceService(db_session).approve_cover(
            (await _approval(db_session, row)).id, env["org_id"], people["owner"]
        )

        await send_approval_notices(db_session, notices)

        assert mailer.to(TEMPLATE) == []

    async def test_a_requester_who_since_holds_the_line_is_not_emailed(
        self, db_session, env, people, mailer
    ):
        # A member cannot name a line they answer for to cover their own
        # request; one appointed to it after submitting cannot decide their
        # own cover either, so the email would send them to nothing to do.
        await _chain(db_session, env, PR)
        row, notices = await _submit(db_session, env, PurchaseRequest)
        owner_pos = (await db_session.get(Budget, env["owned"])).owner_position_id
        await db_session.execute(
            user_positions.insert().values(
                user_id=env["member"].id, position_id=owner_pos
            )
        )
        await db_session.flush()

        await send_approval_notices(db_session, notices)

        assert mailer.to(TEMPLATE) == [people["owner"].email]

    async def test_an_owner_without_finance_access_is_not_emailed(
        self, db_session, env, people, mailer
    ):
        # SEC (owner decision of 2026-12-21): the email reaches the owners who
        # can open the cover queue it links to (finance.request or
        # finance.approve), not every holder of the position.
        owner_pos = (await db_session.get(Budget, env["owned"])).owner_position_id
        outsider = await _user(db_session, env["org_id"], "nofinance", [owner_pos])
        await _chain(db_session, env, PR)
        _, notices = await _submit(db_session, env, PurchaseRequest)

        await send_approval_notices(db_session, notices)

        assert outsider.email not in mailer.to(TEMPLATE)
        assert mailer.to(TEMPLATE) == [people["owner"].email]


@pytest.mark.unit
class TestTheFactsWithoutAnAmount:
    """The cover email leaves the amount out, so a requester whose name is
    not found (a soft-deleted member) leaves the second row empty, and the
    renderer refuses an empty row."""

    def test_no_amount_and_no_requester_still_renders(self):
        html_out = notice_facts({"title": "Hose couplings"}, with_amount=False)
        assert "Hose couplings" in html_out
        assert "Amount" not in html_out
        assert "Requested by" not in html_out
