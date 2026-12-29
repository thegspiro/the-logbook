"""Grant overrun cover: the owner's decision on using a line to cover a request."""

import io
from decimal import Decimal

import pytest
from fastapi import HTTPException, UploadFile
from sqlalchemy import select

from app.api.v1.endpoints.finance import (
    download_check_request_receipt,
    download_purchase_request_receipt,
    upload_check_request_receipt,
    upload_purchase_request_receipt,
)
from app.models.finance import (
    ApprovalChain,
    ApprovalChainStep,
    ApprovalEntityType,
    ApprovalStepRecord,
    ApprovalStepType,
    ApproverType,
    Budget,
    CheckRequest,
    CoverApprovalStatus,
    GrantCoverApproval,
    PurchaseRequest,
    PurchaseRequestStatus,
)
from app.models.user import Position
from app.services import file_storage_service
from app.services.finance_approver_matching import ApproverMismatchError
from app.services.finance_service import (
    CoverReasonRequiredError,
    FinanceService,
    ManualApprovalConflictError,
)
from tests import test_grant_overrun_cover_charging as cover_charging
from tests.test_finance_budget_owners import _client, _position, _user
from tests.test_grant_overrun_cover_charging import _draft

# The fixture is shared, not copied: both files describe the same department.
env = cover_charging.env

DECIDED = "This cover has already been decided."

PR = ApprovalEntityType.PURCHASE_REQUEST
CR = ApprovalEntityType.CHECK_REQUEST


@pytest.fixture
async def people(db_session, env):
    """The owner of the ``owned`` line, and an approvals administrator."""
    db = db_session
    owner_pos = (await db.get(Budget, env["owned"])).owner_position_id
    # Every member holds the baseline member position, which carries
    # finance.request; the owner position adds the line.
    member_pos = env["member"].positions[0].id
    owner = await _user(db, env["org_id"], "chiefowner", [owner_pos, member_pos])
    admin_pos = await _position(
        db,
        env["org_id"],
        "Approvals Admin",
        ["finance.approve", "finance.configure_approvals", "finance.request"],
    )
    admin = await _user(db, env["org_id"], "approvals-admin", [admin_pos])
    bystander_pos = await _position(db, env["org_id"], "Bystander", ["finance.request"])
    bystander = await _user(db, env["org_id"], "bystander", [bystander_pos])
    return {"owner": owner, "admin": admin, "bystander": bystander}


async def _chain(db, env, entity_type):
    chain = ApprovalChain(
        organization_id=env["org_id"],
        name="Standard",
        applies_to=entity_type,
        created_by=env["treasurer"].id,
    )
    db.add(chain)
    await db.flush()
    db.add(
        ApprovalChainStep(
            chain_id=chain.id,
            step_order=1,
            name="Treasurer",
            step_type=ApprovalStepType.APPROVAL,
            approver_type=ApproverType.PERMISSION,
            approver_value="finance.approve",
        )
    )
    await db.flush()


async def _submit(db, env, model=PurchaseRequest):
    row = await _draft(db, env, model, cover_budget_id=env["owned"])
    service = FinanceService(db)
    if model is PurchaseRequest:
        return await service.submit_purchase_request(
            row.id, env["org_id"], env["member"].id
        )
    return await service.submit_check_request(row.id, env["org_id"], env["member"].id)


async def _approval(db, row, entity_type=PR):
    return (
        await db.execute(
            select(GrantCoverApproval).where(
                GrantCoverApproval.entity_type == entity_type,
                GrantCoverApproval.entity_id == row.id,
            )
        )
    ).scalar_one()


async def _steps(db, row):
    return list(
        (
            await db.execute(
                select(ApprovalStepRecord).where(ApprovalStepRecord.entity_id == row.id)
            )
        ).scalars()
    )


@pytest.mark.integration
class TestSubmitHoldsForTheOwner:
    @pytest.mark.parametrize(
        ("model", "kind"), [(PurchaseRequest, PR), (CheckRequest, CR)]
    )
    async def test_submit_makes_one_pending_approval_and_no_steps(
        self, db_session, env, model, kind
    ):
        await _chain(db_session, env, kind)
        row = await _submit(db_session, env, model)
        approval = await _approval(db_session, row, kind)
        assert approval.status == CoverApprovalStatus.PENDING
        assert approval.cover_budget_id == env["owned"]
        assert row.status.value == "pending_approval"
        assert await _steps(db_session, row) == []

    async def test_a_submit_without_a_cover_routes_as_before(self, db_session, env):
        await _chain(db_session, env, PR)
        row = await _draft(db_session, env, PurchaseRequest)
        await FinanceService(db_session).submit_purchase_request(
            row.id, env["org_id"], env["member"].id
        )
        assert len(await _steps(db_session, row)) == 1
        assert (
            await db_session.execute(
                select(GrantCoverApproval).where(GrantCoverApproval.entity_id == row.id)
            )
        ).first() is None


@pytest.mark.integration
class TestApproveCover:
    @pytest.mark.parametrize(
        ("model", "kind"), [(PurchaseRequest, PR), (CheckRequest, CR)]
    )
    async def test_the_owner_approves_and_the_chain_starts(
        self, db_session, env, people, model, kind
    ):
        await _chain(db_session, env, kind)
        row = await _submit(db_session, env, model)
        approval = await _approval(db_session, row, kind)
        done = await FinanceService(db_session).approve_cover(
            approval.id, env["org_id"], people["owner"]
        )
        assert done.status == CoverApprovalStatus.APPROVED
        assert done.acted_by == people["owner"].id
        assert done.acted_at is not None
        assert done.overridden is False
        assert len(await _steps(db_session, row)) == 1
        assert row.status.value == "pending_approval"

    async def test_with_no_chain_it_waits_for_a_manual_approval(
        self, db_session, env, people
    ):
        row = await _submit(db_session, env)
        approval = await _approval(db_session, row)
        await FinanceService(db_session).approve_cover(
            approval.id, env["org_id"], people["owner"]
        )
        assert row.status == PurchaseRequestStatus.PENDING_APPROVAL
        assert await _steps(db_session, row) == []
        # Now nothing holds it: the unrouted path takes it.
        await FinanceService(db_session).manual_approve(
            PR, row.id, env["treasurer"].id, org_id=env["org_id"]
        )
        assert row.status == PurchaseRequestStatus.APPROVED

    async def test_manual_approve_refused_while_cover_pending(self, db_session, env):
        row = await _submit(db_session, env)
        with pytest.raises(ManualApprovalConflictError):
            await FinanceService(db_session).manual_approve(
                PR, row.id, env["treasurer"].id, org_id=env["org_id"]
            )
        assert row.status == PurchaseRequestStatus.PENDING_APPROVAL

    async def test_a_pending_cover_is_not_offered_as_unrouted(self, db_session, env):
        row = await _submit(db_session, env)
        listed = await FinanceService(db_session).get_unrouted_approvals(env["org_id"])
        assert row.id not in {item["entity_id"] for item in listed}

    async def test_a_non_holder_is_refused(self, db_session, env, people):
        row = await _submit(db_session, env)
        approval = await _approval(db_session, row)
        with pytest.raises(ApproverMismatchError):
            await FinanceService(db_session).approve_cover(
                approval.id, env["org_id"], people["bystander"]
            )
        await db_session.refresh(approval)
        assert approval.status == CoverApprovalStatus.PENDING

    async def test_the_requester_is_refused_even_holding_the_owner_position(
        self, db_session, env, people
    ):
        row = await _submit(db_session, env)
        approval = await _approval(db_session, row)
        owner_pos = (await db_session.get(Budget, env["owned"])).owner_position_id
        # The requester comes to hold the owner position after submitting.
        from sqlalchemy import text

        await db_session.execute(
            text("INSERT INTO user_positions (user_id, position_id) VALUES (:u, :p)"),
            {"u": env["member"].id, "p": owner_pos},
        )
        await db_session.refresh(env["member"], ["positions"])
        with pytest.raises(ApproverMismatchError):
            await FinanceService(db_session).approve_cover(
                approval.id, env["org_id"], env["member"]
            )
        with pytest.raises(ApproverMismatchError):
            await FinanceService(db_session).deny_cover(
                approval.id, env["org_id"], env["member"], "no"
            )

    async def test_a_requester_with_override_is_still_refused(
        self, db_session, env, people
    ):
        row = await _draft(
            db_session, env, PurchaseRequest, cover_budget_id=env["owned"]
        )
        row.requested_by = people["admin"].id
        await db_session.flush()
        await FinanceService(db_session).submit_purchase_request(
            row.id, env["org_id"], people["admin"].id
        )
        approval = await _approval(db_session, row)
        with pytest.raises(ApproverMismatchError):
            await FinanceService(db_session).approve_cover(
                approval.id, env["org_id"], people["admin"], "I am sure"
            )

    async def test_override_needs_a_reason_and_is_stamped(
        self, db_session, env, people
    ):
        row = await _submit(db_session, env)
        approval = await _approval(db_session, row)
        service = FinanceService(db_session)
        for blank in (None, "", "   "):
            with pytest.raises(CoverReasonRequiredError):
                await service.approve_cover(
                    approval.id, env["org_id"], people["admin"], blank
                )
        done = await service.approve_cover(
            approval.id, env["org_id"], people["admin"], " Chief is away "
        )
        assert done.overridden is True
        assert done.reason == "Chief is away"
        assert done.status == CoverApprovalStatus.APPROVED

    async def test_a_line_that_lost_its_owner_is_decided_only_by_override(
        self, db_session, env, people
    ):
        row = await _submit(db_session, env)
        approval = await _approval(db_session, row)
        (await db_session.get(Budget, env["owned"])).owner_position_id = None
        await db_session.flush()
        service = FinanceService(db_session)
        with pytest.raises(ApproverMismatchError):
            await service.approve_cover(approval.id, env["org_id"], people["owner"])
        done = await service.approve_cover(
            approval.id, env["org_id"], people["admin"], "Owner removed"
        )
        assert done.overridden is True

    async def test_deciding_twice_is_an_error(self, db_session, env, people):
        row = await _submit(db_session, env)
        approval = await _approval(db_session, row)
        service = FinanceService(db_session)
        await service.approve_cover(approval.id, env["org_id"], people["owner"])
        with pytest.raises(ManualApprovalConflictError, match=DECIDED):
            await service.approve_cover(approval.id, env["org_id"], people["owner"])
        with pytest.raises(ManualApprovalConflictError, match=DECIDED):
            await service.deny_cover(approval.id, env["org_id"], people["owner"], "x")

    async def test_another_org_cannot_find_it(self, db_session, env, people):
        row = await _submit(db_session, env)
        approval = await _approval(db_session, row)
        from app.services.finance_service import FinanceEntityNotFoundError

        with pytest.raises(FinanceEntityNotFoundError):
            await FinanceService(db_session).approve_cover(
                approval.id, "some-other-org", people["owner"]
            )


@pytest.mark.integration
class TestDenyAndCancel:
    @pytest.mark.parametrize(
        ("model", "kind"), [(PurchaseRequest, PR), (CheckRequest, CR)]
    )
    async def test_denial_denies_the_document_with_the_reason(
        self, db_session, env, people, model, kind
    ):
        row = await _submit(db_session, env, model)
        approval = await _approval(db_session, row, kind)
        service = FinanceService(db_session)
        with pytest.raises(ValueError, match="reason"):
            await service.deny_cover(approval.id, env["org_id"], people["owner"], " ")
        done = await service.deny_cover(
            approval.id, env["org_id"], people["owner"], "Not from that line"
        )
        assert done.status == CoverApprovalStatus.DENIED
        assert done.reason == "Not from that line"
        assert row.status.value == "denied"
        assert row.denial_reason == "Not from that line"
        assert row.approved_by == people["owner"].id

    @pytest.mark.parametrize(
        ("model", "kind"), [(PurchaseRequest, PR), (CheckRequest, CR)]
    )
    async def test_cancelling_the_document_cancels_the_cover(
        self, db_session, env, model, kind
    ):
        row = await _submit(db_session, env, model)
        approval = await _approval(db_session, row, kind)
        service = FinanceService(db_session)
        if model is PurchaseRequest:
            await service.cancel_purchase_request(row.id, env["org_id"])
        else:
            await service.cancel_check_request(row.id, env["org_id"])
        await db_session.refresh(approval)
        assert approval.status == CoverApprovalStatus.CANCELLED

    async def test_a_manual_denial_cancels_the_cover(self, db_session, env):
        row = await _submit(db_session, env)
        approval = await _approval(db_session, row)
        await FinanceService(db_session).manual_deny(
            PR, row.id, env["treasurer"].id, "No", org_id=env["org_id"]
        )
        await db_session.refresh(approval)
        assert approval.status == CoverApprovalStatus.CANCELLED


@pytest.mark.integration
class TestPendingList:
    async def test_the_owner_sees_theirs_and_a_bystander_none(
        self, db_session, env, people
    ):
        row = await _submit(db_session, env)
        other = await _draft(
            db_session, env, PurchaseRequest, cover_budget_id=env["qm_owned"]
        )
        await FinanceService(db_session).submit_purchase_request(
            other.id, env["org_id"], env["member"].id
        )
        service = FinanceService(db_session)
        mine = await service.pending_cover_approvals(env["org_id"], people["owner"])
        assert [a.entity_id for a in mine] == [row.id]
        assert (
            await service.pending_cover_approvals(env["org_id"], people["bystander"])
            == []
        )
        everything = await service.pending_cover_approvals(
            env["org_id"], people["admin"]
        )
        assert {a.entity_id for a in everything} == {row.id, other.id}

    async def test_the_requester_is_not_asked_to_cover_their_own(
        self, db_session, env, people
    ):
        row = await _submit(db_session, env)
        service = FinanceService(db_session)
        row.requested_by = people["owner"].id
        await db_session.flush()
        assert (
            await service.pending_cover_approvals(env["org_id"], people["owner"]) == []
        )
        # Somebody else still has it to decide.
        others = await service.pending_cover_approvals(env["org_id"], people["admin"])
        assert [a.entity_id for a in others] == [row.id]

    async def test_whoever_raised_the_advance_is_not_asked_to_cover_it(
        self, db_session, env, people
    ):
        row = await _submit(db_session, env, CheckRequest)
        service = FinanceService(db_session)
        row.raised_by = people["owner"].id
        await db_session.flush()
        assert (
            await service.pending_cover_approvals(env["org_id"], people["owner"]) == []
        )
        others = await service.pending_cover_approvals(env["org_id"], people["admin"])
        assert [a.entity_id for a in others] == [row.id]

    async def test_decided_ones_and_other_orgs_are_left_out(
        self, db_session, env, people
    ):
        row = await _submit(db_session, env)
        approval = await _approval(db_session, row)
        service = FinanceService(db_session)
        await service.approve_cover(approval.id, env["org_id"], people["owner"])
        assert (
            await service.pending_cover_approvals(env["org_id"], people["admin"]) == []
        )
        assert (
            await service.pending_cover_approvals("some-other-org", people["admin"])
            == []
        )


@pytest.mark.integration
class TestEndpoints:
    async def test_approve_over_http_and_the_audit_event(self, db_session, env, people):
        row = await _submit(db_session, env)
        approval = await _approval(db_session, row)
        async with _client(db_session, people["owner"]) as client:
            listed = await client.get("/finance/cover-approvals/pending")
            assert listed.status_code == 200
            assert [i["id"] for i in listed.json()] == [approval.id]
            body = {"reason": None}
            ok = await client.post(
                f"/finance/cover-approvals/{approval.id}/approve", json=body
            )
            assert ok.status_code == 200, ok.text
            assert ok.json()["status"] == "approved"
            again = await client.post(
                f"/finance/cover-approvals/{approval.id}/approve", json=body
            )
            assert again.status_code == 409
        from app.models.audit import AuditLog

        events = (
            (
                await db_session.execute(
                    select(AuditLog.event_type).where(
                        AuditLog.event_type == "finance_cover_approved"
                    )
                )
            )
            .scalars()
            .all()
        )
        assert events

    async def test_a_bystander_gets_403_and_deny_works_for_the_owner(
        self, db_session, env, people
    ):
        row = await _submit(db_session, env)
        approval = await _approval(db_session, row)
        url = f"/finance/cover-approvals/{approval.id}"
        async with _client(db_session, people["bystander"]) as client:
            assert (await client.post(url + "/approve", json={})).status_code == 403
            assert (
                await client.post(url + "/deny", json={"reason": "no"})
            ).status_code == 403
        async with _client(db_session, people["owner"]) as client:
            assert (await client.post(url + "/deny", json={})).status_code == 422
            denied = await client.post(url + "/deny", json={"reason": "No"})
            assert denied.status_code == 200, denied.text
            assert denied.json()["status"] == "denied"
            missing = await client.post(
                "/finance/cover-approvals/nope/approve", json={}
            )
            assert missing.status_code == 404


async def _detail(db, user, row, kind=PR):
    path = "purchase-requests" if kind == PR else "check-requests"
    async with _client(db, user) as client:
        got = await client.get(f"/finance/{path}/{row.id}")
    assert got.status_code == 200, got.text
    return got.json()


@pytest.mark.integration
class TestDetailCarriesTheCover:
    """The detail response names the cover line and the owner's decision, so
    the requester can see what their request waits on and why it was
    refused."""

    @pytest.mark.parametrize(
        ("model", "kind"), [(PurchaseRequest, PR), (CheckRequest, CR)]
    )
    async def test_pending_names_the_line_and_the_wait(
        self, db_session, env, model, kind
    ):
        row = await _submit(db_session, env, model)
        body = await _detail(db_session, env["member"], row, kind)
        assert body["coverBudgetId"] == env["owned"]
        assert body["coverBudgetName"].startswith("Gear")
        assert body["coverApproval"]["status"] == "pending"
        assert body["coverApproval"]["actedAt"] is None

    async def test_approved_carries_the_decision(self, db_session, env, people):
        row = await _submit(db_session, env)
        approval = await _approval(db_session, row)
        await FinanceService(db_session).approve_cover(
            approval.id, env["org_id"], people["owner"]
        )
        body = await _detail(db_session, env["member"], row)
        assert body["coverBudgetName"].startswith("Gear")
        assert body["coverApproval"]["status"] == "approved"
        assert body["coverApproval"]["actedAt"] is not None

    @pytest.mark.parametrize(
        ("model", "kind"), [(PurchaseRequest, PR), (CheckRequest, CR)]
    )
    async def test_denied_carries_the_reason(
        self, db_session, env, people, model, kind
    ):
        row = await _submit(db_session, env, model)
        approval = await _approval(db_session, row, kind)
        await FinanceService(db_session).deny_cover(
            approval.id, env["org_id"], people["owner"], "Not from that line"
        )
        body = await _detail(db_session, env["member"], row, kind)
        assert body["coverApproval"]["status"] == "denied"
        assert body["coverApproval"]["reason"] == "Not from that line"
        assert body["coverApproval"]["actedAt"] is not None

    async def test_an_uncovered_request_carries_neither(self, db_session, env):
        row = await _draft(db_session, env, PurchaseRequest)
        body = await _detail(db_session, env["member"], row)
        assert body["coverBudgetName"] is None
        assert body["coverApproval"] is None


@pytest.mark.integration
class TestTheOwnerSeesWhatTheyFund:
    """The cover line's owner often holds finance.request alone; they are
    asked to fund the request, so they may read it, and the pending list says
    what it is."""

    @pytest.mark.parametrize(
        ("model", "kind"), [(PurchaseRequest, PR), (CheckRequest, CR)]
    )
    async def test_the_owner_reads_the_detail_and_a_bystander_does_not(
        self, db_session, env, people, model, kind
    ):
        row = await _submit(db_session, env, model)
        path = "purchase-requests" if kind == PR else "check-requests"
        async with _client(db_session, people["owner"]) as client:
            got = await client.get(f"/finance/{path}/{row.id}")
            assert got.status_code == 200, got.text
            # Still no grant figures for a viewer without the grant grant.
            assert got.json()["grantPortion"] is None
        async with _client(db_session, people["bystander"]) as client:
            assert (await client.get(f"/finance/{path}/{row.id}")).status_code == 404

    async def test_the_owner_still_reads_it_once_the_chain_runs(
        self, db_session, env, people
    ):
        await _chain(db_session, env, PR)
        row = await _submit(db_session, env)
        approval = await _approval(db_session, row)
        await FinanceService(db_session).approve_cover(
            approval.id, env["org_id"], people["owner"]
        )
        assert await _steps(db_session, row)
        async with _client(db_session, people["owner"]) as client:
            got = await client.get(f"/finance/purchase-requests/{row.id}")
            assert got.status_code == 200, got.text

    @pytest.mark.parametrize(
        ("model", "kind"), [(PurchaseRequest, PR), (CheckRequest, CR)]
    )
    async def test_the_pending_list_says_what_is_asked(
        self, db_session, env, people, model, kind
    ):
        row = await _submit(db_session, env, model)
        async with _client(db_session, people["owner"]) as client:
            listed = (await client.get("/finance/cover-approvals/pending")).json()
        (item,) = listed
        expected_title = row.title if kind == PR else f"Check to {row.payee_name}"
        expected_amount = row.estimated_amount if kind == PR else row.amount
        assert item["entityTitle"] == expected_title
        assert item["entityNumber"] == row.request_number
        assert item["requesterName"]
        assert item["requesterName"] != "Unknown"
        # The amount less the cover share their line later shows is what
        # the grant had left (owner decision of 2026-12-28).
        assert item["entityAmount"] is None
        # The split would reveal what the grant has left.
        assert "grantPortion" not in item
        assert "coverPortion" not in item
        async with _client(db_session, people["admin"]) as client:
            (shown,) = (await client.get("/finance/cover-approvals/pending")).json()
        assert Decimal(str(shown["entityAmount"])) == expected_amount


@pytest.mark.integration
class TestOverrideReasonRefusal:
    """A missing override reason is told apart from every other 400, so the
    page asks for a reason only when that is what is missing."""

    async def test_a_missing_reason_is_marked(self, db_session, env, people):
        row = await _submit(db_session, env)
        approval = await _approval(db_session, row)
        async with _client(db_session, people["admin"]) as client:
            got = await client.post(
                f"/finance/cover-approvals/{approval.id}/approve", json={}
            )
        assert got.status_code == 400, got.text
        detail = got.json()["detail"]
        assert detail["error_type"] == "cover_reason_required"
        assert "giving a reason" in detail["message"]

    async def test_another_refusal_is_not(self, db_session, env, people):
        row = await _submit(db_session, env)
        approval = await _approval(db_session, row)
        # The fiscal year closes while the cover waits.
        from app.models.finance import FiscalYear, FiscalYearStatus

        (await db_session.get(FiscalYear, env["year"])).status = FiscalYearStatus.CLOSED
        await db_session.flush()
        async with _client(db_session, people["owner"]) as client:
            got = await client.post(
                f"/finance/cover-approvals/{approval.id}/approve", json={}
            )
        assert got.status_code == 400, got.text
        assert isinstance(got.json()["detail"], str)


@pytest.mark.integration
class TestAnApproverWithoutRequest:
    async def test_an_approvals_admin_without_finance_request_can_override(
        self, db_session, env
    ):
        """The routes open to finance.request or finance.approve, as the
        Approvals page does."""
        row = await _submit(db_session, env)
        approval = await _approval(db_session, row)
        pos = await _position(
            db_session,
            env["org_id"],
            "Approver Only",
            ["finance.approve", "finance.configure_approvals"],
        )
        admin = await _user(db_session, env["org_id"], "approver-only", [pos])
        async with _client(db_session, admin) as client:
            listed = await client.get("/finance/cover-approvals/pending")
            assert listed.status_code == 200, listed.text
            assert [i["id"] for i in listed.json()] == [approval.id]
            done = await client.post(
                f"/finance/cover-approvals/{approval.id}/approve",
                json={"reason": "Chief is away"},
            )
            assert done.status_code == 200, done.text
            assert done.json()["overridden"] is True


@pytest.fixture
def uploads(tmp_path, monkeypatch):
    monkeypatch.setattr(file_storage_service, "UPLOADS_ROOT", str(tmp_path))
    return tmp_path


async def _submitted_with_receipt(db, env, model):
    """A covered draft the requester attaches a receipt to, then submits."""
    row = await _draft(db, env, model, cover_budget_id=env["owned"])
    upload = (
        upload_purchase_request_receipt
        if model is PurchaseRequest
        else upload_check_request_receipt
    )
    key = "pr_id" if model is PurchaseRequest else "cr_id"
    await upload(
        **{key: str(row.id)},
        file=UploadFile(file=io.BytesIO(b"%PDF-1.4 receipt"), filename="r.pdf"),
        db=db,
        current_user=env["member"],
    )
    service = FinanceService(db)
    if model is PurchaseRequest:
        await service.submit_purchase_request(row.id, env["org_id"], env["member"].id)
    else:
        await service.submit_check_request(row.id, env["org_id"], env["member"].id)
    return row


@pytest.mark.integration
@pytest.mark.usefixtures("uploads")
class TestTheCoverOwnerOpensTheReceipt:
    """The receipt is read by whoever may read the request, except the cover
    line's owner reading it only as that: a receipt shows what was paid
    (owner decision of 2026-12-28)."""

    @pytest.mark.parametrize("model", [PurchaseRequest, CheckRequest])
    async def test_the_requester_downloads_it_and_the_owner_does_not(
        self, db_session, env, people, model
    ):
        row = await _submitted_with_receipt(db_session, env, model)
        download = (
            download_purchase_request_receipt
            if model is PurchaseRequest
            else download_check_request_receipt
        )
        key = "pr_id" if model is PurchaseRequest else "cr_id"

        served = await download(
            **{key: str(row.id)}, db=db_session, current_user=env["member"]
        )
        assert served.status_code == 200

        for reader in ("owner", "bystander"):
            with pytest.raises(HTTPException) as refused:
                await download(
                    **{key: str(row.id)},
                    db=db_session,
                    current_user=people[reader],
                )
            assert refused.value.status_code == 404


@pytest.mark.integration
class TestAnApprovalsAdministratorOpensTheDetail:
    """The cover approvals list links an approvals administrator to the
    request, so its detail opens to them without finance.request; whether
    they may read this one is still decided per request."""

    @pytest.mark.parametrize(
        ("model", "path"),
        [(PurchaseRequest, "purchase-requests"), (CheckRequest, "check-requests")],
    )
    async def test_an_approvals_only_user_reads_a_covered_request(
        self, db_session, env, model, path
    ):
        row = await _submit(db_session, env, model)
        pos = await _position(
            db_session,
            env["org_id"],
            "Approver Only",
            ["finance.approve", "finance.configure_approvals"],
        )
        admin = await _user(db_session, env["org_id"], "approver-only", [pos])
        async with _client(db_session, admin) as client:
            got = await client.get(f"/finance/{path}/{row.id}")
        assert got.status_code == 200, got.text

    @pytest.mark.parametrize(
        ("model", "path"),
        [(PurchaseRequest, "purchase-requests"), (CheckRequest, "check-requests")],
    )
    async def test_an_approver_who_reviews_nothing_on_it_gets_a_404(
        self, db_session, env, model, path
    ):
        # A draft has no approvers.
        row = await _draft(db_session, env, model, cover_budget_id=env["owned"])
        pos = await _position(
            db_session, env["org_id"], "Approves Only", ["finance.approve"]
        )
        approver = await _user(db_session, env["org_id"], "approves-only", [pos])
        async with _client(db_session, approver) as client:
            got = await client.get(f"/finance/{path}/{row.id}")
        assert got.status_code == 404, got.text


AMOUNT_KEYS = (
    "estimatedAmount",
    "actualAmount",
    "reapprovalFromAmount",
    "paidDifference",
    "amount",
    "fundShortfall",
    "grantPortion",
    "coverPortion",
    "receiptUrl",
    "receiptDocumentId",
    "receiptFileUrl",
)


def _amount_of(body, kind):
    return body["estimatedAmount"] if kind == PR else body["amount"]


@pytest.mark.integration
class TestTheOwnerSeesNoAmount:
    """SEC (owner decision of 2026-12-28): the cover line's own transactions
    show the cover share once the split is fixed, so a reader who sees the
    request only as that line's owner reads none of its amounts. The request
    amount less the share would be what the grant line had left."""

    @pytest.mark.parametrize(
        ("model", "kind"), [(PurchaseRequest, PR), (CheckRequest, CR)]
    )
    async def test_the_owner_reads_the_request_without_a_figure(
        self, db_session, env, people, model, kind
    ):
        row = await _submit(db_session, env, model)
        path = "purchase-requests" if kind == PR else "check-requests"
        async with _client(db_session, people["owner"]) as client:
            got = await client.get(f"/finance/{path}/{row.id}")
        assert got.status_code == 200, got.text
        body = got.json()
        assert body["amountsWithheld"] is True
        for key in AMOUNT_KEYS:
            assert body.get(key) is None, key
        # What they are asked to fund is still named.
        assert body["requestNumber"] == row.request_number
        assert body["coverApproval"]["status"] == "pending"

    async def test_still_withheld_once_the_split_is_fixed(
        self, db_session, env, people
    ):
        row = await _submit(db_session, env)
        service = FinanceService(db_session)
        approval = await _approval(db_session, row)
        await service.approve_cover(approval.id, env["org_id"], people["owner"])
        await service.manual_approve(
            PR, row.id, env["treasurer"].id, org_id=env["org_id"]
        )
        await db_session.refresh(row)
        assert row.cover_portion is not None
        assert row.cover_portion > 0
        async with _client(db_session, people["owner"]) as client:
            body = (await client.get(f"/finance/purchase-requests/{row.id}")).json()
        assert body["amountsWithheld"] is True
        assert body["estimatedAmount"] is None
        assert body["coverPortion"] is None

    @pytest.mark.parametrize(
        ("model", "kind"), [(PurchaseRequest, PR), (CheckRequest, CR)]
    )
    async def test_the_requester_and_an_administrator_keep_the_amount(
        self, db_session, env, people, model, kind
    ):
        row = await _submit(db_session, env, model)
        path = "purchase-requests" if kind == PR else "check-requests"
        for reader in (env["member"], people["admin"]):
            async with _client(db_session, reader) as client:
                body = (await client.get(f"/finance/{path}/{row.id}")).json()
            assert body["amountsWithheld"] is False
            assert Decimal(str(_amount_of(body, kind))) == Decimal("400")

    async def test_an_owner_who_may_read_grant_figures_keeps_the_amount(
        self, db_session, env, people
    ):
        row = await _submit(db_session, env)
        owner_pos = (await db_session.get(Budget, env["owned"])).owner_position_id
        figures = await _position(
            db_session, env["org_id"], "Grant Reader", ["fundraising.view"]
        )
        member_pos = env["member"].positions[0].id
        reader = await _user(
            db_session,
            env["org_id"],
            "owner-who-reads",
            [owner_pos, figures, member_pos],
        )
        async with _client(db_session, reader) as client:
            body = (await client.get(f"/finance/purchase-requests/{row.id}")).json()
        assert body["amountsWithheld"] is False
        assert Decimal(str(body["estimatedAmount"])) == Decimal("400")

    async def test_an_owner_who_also_approves_a_step_keeps_the_amount(
        self, db_session, env, people
    ):
        # A step naming the owner's position asks them to approve the
        # request itself, which needs its amount.
        owner_pos = (await db_session.get(Budget, env["owned"])).owner_position_id
        chain = ApprovalChain(
            organization_id=env["org_id"],
            name="Owner signs",
            applies_to=PR,
            created_by=env["treasurer"].id,
        )
        db_session.add(chain)
        await db_session.flush()
        db_session.add(
            ApprovalChainStep(
                chain_id=chain.id,
                step_order=1,
                name="Line owner",
                step_type=ApprovalStepType.APPROVAL,
                approver_type=ApproverType.POSITION,
                # A position step names the position by slug.
                approver_value=(await db_session.get(Position, owner_pos)).slug,
            )
        )
        await db_session.flush()
        row = await _submit(db_session, env)
        approval = await _approval(db_session, row)
        await FinanceService(db_session).approve_cover(
            approval.id, env["org_id"], people["owner"]
        )
        assert await _steps(db_session, row)
        async with _client(db_session, people["owner"]) as client:
            body = (await client.get(f"/finance/purchase-requests/{row.id}")).json()
        assert body["amountsWithheld"] is False
        assert Decimal(str(body["estimatedAmount"])) == Decimal("400")
