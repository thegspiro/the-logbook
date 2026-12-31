"""The completion claim on an approved reimbursement request.

Owner decisions of 2026-12-16 (thread "Add pre-approved reimbursement
requests to finance"): a request type asks completion questions (passed,
certified, attendance), each optionally needing proof; the member answers
them once the course is done, and anyone with ``finance.manage`` verifies the
claim or sends it back. The request stays approved, so its hold stands.
"""

from unittest.mock import AsyncMock, patch

import pytest
from sqlalchemy import select

from app.models.document import Document
from app.models.finance import BudgetCategory, FiscalYearStatus
from app.models.reimbursement_request import (
    CompletionState,
    ReimbursementRequest,
    ReimbursementRequestDocument,
)
from app.models.user import UserStatus
from app.services.documents_service import DocumentsService
from app.services.reimbursement_request_service import ReimbursementRequestService
from tests.test_finance_budget_owners import _org, _position, _user, _year
from tests.test_reimbursement_requests import RR, _client, _file, _get, _submit, _type

pytestmark = pytest.mark.integration

NOTICES = "app.services.reimbursement_completion_notifications.send_notice"

QUESTIONS = [
    {"label": "Passed the course", "kind": "yes_no", "required": True},
    {
        "label": "NREMT certified",
        "kind": "date",
        "required": True,
        "proofRequired": True,
    },
    {"label": "Attendance %", "kind": "number", "required": False},
]


@pytest.fixture
async def dept(db_session):
    """A member, an officer who approves, two Treasurers (one to verify the
    other's claim), an active FY2026 and a Training category."""
    org_id = await _org(db_session, "rr-completion")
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
        "deputy": await _user(db_session, org_id, "deputy", [treasurer]),
    }
    year = _year(org_id, "FY2026", FiscalYearStatus.ACTIVE, people["chief"].id, 2026)
    training = BudgetCategory(organization_id=org_id, name="Training")
    db_session.add_all([year, training])
    await db_session.flush()
    return {"org_id": org_id, "fy_id": year.id, "category_id": training.id, **people}


async def _approved(db, dept, *, user=None, questions=None):
    request_type = await _type(
        db, dept, completionQuestions=QUESTIONS if questions is None else questions
    )
    filed = await _file(db, dept, request_type["id"], user=user)
    submitted = await _submit(db, user or dept["alice"], filed["id"])
    assert submitted.status_code == 200, submitted.text
    async with _client(db, dept["chief"]) as client:
        resp = await client.post(
            f"/finance/approvals/manual/{RR.value}/{filed['id']}/approve", json={}
        )
    assert resp.status_code == 204, resp.text
    return filed


async def _proof(db, dept, request_id, label):
    """A file attached the way the upload endpoint attaches one."""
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
    request = await service.get_request(request_id, dept["org_id"], for_update=True)
    assert request is not None
    return await service.attach(request, document.id, label, dept["alice"].id)


ANSWERS = [
    {"label": "Passed the course", "value": "Yes"},
    {"label": "NREMT certified", "value": "2026-05-14"},
    {"label": "Attendance %", "value": "96.50"},
]


async def _claim(db, user, request_id, answers=None):
    async with _client(db, user) as client:
        return await client.post(
            f"/finance/reimbursement-requests/{request_id}/completion",
            json={"answers": ANSWERS if answers is None else answers},
        )


async def _current_claim(db, request_id) -> int:
    """The claim number a reviewer's page shows after loading the request."""
    return (await _row(db, request_id)).completion_claim_number


async def _verify(db, user, request_id, claim_number=None):
    if claim_number is None:
        claim_number = await _current_claim(db, request_id)
    async with _client(db, user) as client:
        return await client.post(
            f"/finance/reimbursement-requests/{request_id}/completion/verify",
            json={"claimNumber": claim_number},
        )


async def _return(
    db,
    user,
    request_id,
    reason="The certificate is unreadable",
    claim_number=None,
):
    if claim_number is None:
        claim_number = await _current_claim(db, request_id)
    async with _client(db, user) as client:
        return await client.post(
            f"/finance/reimbursement-requests/{request_id}/completion/return",
            json={"reason": reason, "claimNumber": claim_number},
        )


async def _row(db, request_id) -> ReimbursementRequest:
    return (
        await db.execute(
            select(ReimbursementRequest)
            .where(ReimbursementRequest.id == request_id)
            .execution_options(populate_existing=True)
        )
    ).scalar_one()


class TestTheTypesQuestions:
    async def test_the_questions_are_stored_in_one_shape(self, db_session, dept):
        request_type = await _type(db_session, dept, completionQuestions=QUESTIONS)
        assert request_type["completionQuestions"] == [
            {
                "label": "Passed the course",
                "kind": "yes_no",
                "required": True,
                "proof_required": False,
            },
            {
                "label": "NREMT certified",
                "kind": "date",
                "required": True,
                "proof_required": True,
            },
            {
                "label": "Attendance %",
                "kind": "number",
                "required": False,
                "proof_required": False,
            },
        ]

    async def test_a_question_asked_twice_is_refused(self, db_session, dept):
        async with _client(db_session, dept["treasurer"]) as client:
            resp = await client.post(
                "/finance/reimbursement-types",
                json={
                    "name": "EMT school",
                    "completionQuestions": [
                        {"label": "Passed", "kind": "yes_no"},
                        {"label": "passed", "kind": "yes_no"},
                    ],
                },
            )
        assert resp.status_code == 422, resp.text


class TestClaiming:
    async def test_the_member_claims_with_answers_and_proof(self, db_session, dept):
        filed = await _approved(db_session, dept)
        before = (await _get(db_session, dept["alice"], filed["id"])).json()
        assert before["canClaim"] is True
        assert before["missingProof"] == ["NREMT certified"]

        await _proof(db_session, dept, filed["id"], "NREMT certified")
        with patch(NOTICES, AsyncMock(return_value=1)):
            resp = await _claim(db_session, dept["alice"], filed["id"])

        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert body["status"] == "approved"
        assert body["completionState"] == "claimed"
        assert body["completionAnswers"] == [
            {"label": "Passed the course", "kind": "yes_no", "value": "yes"},
            {"label": "NREMT certified", "kind": "date", "value": "2026-05-14"},
            {"label": "Attendance %", "kind": "number", "value": "96.5"},
        ]
        assert body["canClaim"] is False

    async def test_an_optional_question_may_be_left_blank(self, db_session, dept):
        filed = await _approved(db_session, dept)
        await _proof(db_session, dept, filed["id"], "NREMT certified")
        with patch(NOTICES, AsyncMock(return_value=1)):
            resp = await _claim(db_session, dept["alice"], filed["id"], ANSWERS[:2])
        assert resp.status_code == 200, resp.text
        assert resp.json()["completionAnswers"][2]["value"] is None

    async def test_a_request_not_yet_approved_cannot_be_claimed(self, db_session, dept):
        request_type = await _type(db_session, dept, completionQuestions=[])
        filed = await _file(db_session, dept, request_type["id"])
        resp = await _claim(db_session, dept["alice"], filed["id"], [])
        assert resp.status_code == 400, resp.text
        assert "approved" in resp.json()["detail"]

    @pytest.mark.parametrize(
        ("answers", "message"),
        [
            (ANSWERS[1:], "Answer 'Passed the course'"),
            (
                [{"label": "Passed the course", "value": "maybe"}, *ANSWERS[1:]],
                "with yes or no",
            ),
            (
                [*ANSWERS[:1], {"label": "NREMT certified", "value": "May 14"}],
                "with a date",
            ),
            (
                [*ANSWERS[:2], {"label": "Attendance %", "value": "ninety"}],
                "with a number",
            ),
            ([*ANSWERS, {"label": "Favourite truck", "value": "E1"}], "not one of"),
        ],
    )
    async def test_a_wrong_answer_is_refused(self, db_session, dept, answers, message):
        filed = await _approved(db_session, dept)
        await _proof(db_session, dept, filed["id"], "NREMT certified")
        resp = await _claim(db_session, dept["alice"], filed["id"], answers)
        assert resp.status_code == 400, resp.text
        assert message in resp.json()["detail"]
        assert (await _row(db_session, filed["id"])).completion_state is None

    async def test_missing_proof_is_refused(self, db_session, dept):
        filed = await _approved(db_session, dept)
        resp = await _claim(db_session, dept["alice"], filed["id"])
        assert resp.status_code == 400, resp.text
        assert "Attach proof for NREMT certified" in resp.json()["detail"]

    async def test_a_filing_document_is_not_proof(self, db_session, dept):
        """A file of the same name attached at filing does not count: it was
        sent before the course, so it cannot show the course was passed."""
        request_type = await _type(db_session, dept, completionQuestions=QUESTIONS)
        filed = await _file(db_session, dept, request_type["id"])
        await _proof(db_session, dept, filed["id"], "NREMT certified")
        await _submit(db_session, dept["alice"], filed["id"])
        async with _client(db_session, dept["chief"]) as client:
            await client.post(
                f"/finance/approvals/manual/{RR.value}/{filed['id']}/approve",
                json={},
            )
        resp = await _claim(db_session, dept["alice"], filed["id"])
        assert resp.status_code == 400, resp.text
        assert "Attach proof" in resp.json()["detail"]

    async def test_another_member_cannot_claim_it(self, db_session, dept):
        filed = await _approved(db_session, dept)
        resp = await _claim(db_session, dept["chief"], filed["id"])
        assert resp.status_code == 404, resp.text

    async def test_a_claim_waiting_cannot_be_made_again(self, db_session, dept):
        filed = await _approved(db_session, dept, questions=[])
        with patch(NOTICES, AsyncMock(return_value=1)):
            assert (
                await _claim(db_session, dept["alice"], filed["id"], [])
            ).status_code == 200
        resp = await _claim(db_session, dept["alice"], filed["id"], [])
        assert resp.status_code == 400, resp.text


class TestVerifying:
    async def test_the_treasurer_verifies_the_claim(self, db_session, dept):
        filed = await _approved(db_session, dept, questions=[])
        with patch(NOTICES, AsyncMock(return_value=1)):
            await _claim(db_session, dept["alice"], filed["id"], [])
            seen = (await _get(db_session, dept["treasurer"], filed["id"])).json()
            assert seen["canVerify"] is True
            resp = await _verify(db_session, dept["treasurer"], filed["id"])

        assert resp.status_code == 200, resp.text
        assert resp.json()["completionState"] == "verified"
        row = await _row(db_session, filed["id"])
        assert row.completion_verified_by == dept["treasurer"].id
        assert row.completion_verified_at is not None

    async def test_a_member_cannot_verify(self, db_session, dept):
        filed = await _approved(db_session, dept, questions=[])
        with patch(NOTICES, AsyncMock(return_value=1)):
            await _claim(db_session, dept["alice"], filed["id"], [])
        resp = await _verify(db_session, dept["chief"], filed["id"])
        assert resp.status_code == 403, resp.text

    async def test_nobody_verifies_their_own_claim(self, db_session, dept):
        filed = await _approved(db_session, dept, user=dept["treasurer"], questions=[])
        with patch(NOTICES, AsyncMock(return_value=1)):
            await _claim(db_session, dept["treasurer"], filed["id"], [])
            own = (await _get(db_session, dept["treasurer"], filed["id"])).json()
            assert own["canVerify"] is False
            refused = await _verify(db_session, dept["treasurer"], filed["id"])
            assert refused.status_code == 400, refused.text
            assert "Someone else" in refused.json()["detail"]
            refused = await _return(db_session, dept["treasurer"], filed["id"])
            assert refused.status_code == 400, refused.text

            resp = await _verify(db_session, dept["deputy"], filed["id"])
        assert resp.status_code == 200, resp.text

    async def test_there_must_be_a_claim_to_verify(self, db_session, dept):
        filed = await _approved(db_session, dept, questions=[])
        resp = await _verify(db_session, dept["treasurer"], filed["id"], 1)
        assert resp.status_code == 400, resp.text

    async def test_a_claim_made_for_the_member_is_checked_by_someone_else(
        self, db_session, dept
    ):
        filed = await _approved(db_session, dept, questions=[])
        send = AsyncMock(return_value=1)
        with patch(NOTICES, send):
            claimed = await _claim(db_session, dept["treasurer"], filed["id"], [])
            assert claimed.status_code == 200, claimed.text
            assert claimed.json()["completionClaimedBy"] == dept["treasurer"].id
            assert {u.id for u in send.await_args.args[1]} == {dept["deputy"].id}

            own = (await _get(db_session, dept["treasurer"], filed["id"])).json()
            assert own["canVerify"] is False
            refused = await _verify(db_session, dept["treasurer"], filed["id"])
            assert refused.status_code == 400, refused.text
            assert "Someone else" in refused.json()["detail"]
            refused = await _return(db_session, dept["treasurer"], filed["id"])
            assert refused.status_code == 400, refused.text

            seen = (await _get(db_session, dept["deputy"], filed["id"])).json()
            assert seen["canVerify"] is True
            resp = await _verify(db_session, dept["deputy"], filed["id"])
        assert resp.status_code == 200, resp.text
        assert (await _row(db_session, filed["id"])).completion_claimed_by == (
            dept["treasurer"].id
        )

    async def test_the_only_finance_manager_cannot_claim_for_a_member(
        self, db_session, dept
    ):
        dept["deputy"].status = UserStatus.DECEASED
        await db_session.flush()
        filed = await _approved(db_session, dept, questions=[])
        seen = (await _get(db_session, dept["treasurer"], filed["id"])).json()
        assert seen["canClaim"] is False
        seen = (await _get(db_session, dept["alice"], filed["id"])).json()
        assert seen["canClaim"] is True
        with patch(NOTICES, AsyncMock(return_value=1)):
            refused = await _claim(db_session, dept["treasurer"], filed["id"], [])
            assert refused.status_code == 400, refused.text
            assert "No other finance manager" in refused.json()["detail"]
            assert (await _row(db_session, filed["id"])).completion_state is None

            own = await _claim(db_session, dept["alice"], filed["id"], [])
            assert own.status_code == 200, own.text
            resp = await _verify(db_session, dept["treasurer"], filed["id"])
        assert resp.status_code == 200, resp.text

    async def test_a_decision_on_an_earlier_claim_is_refused(self, db_session, dept):
        filed = await _approved(db_session, dept, questions=[])
        with patch(NOTICES, AsyncMock(return_value=1)):
            first = await _claim(db_session, dept["alice"], filed["id"], [])
            assert first.json()["completionClaimNumber"] == 1
            await _return(db_session, dept["deputy"], filed["id"])
            again = await _claim(db_session, dept["alice"], filed["id"], [])
            assert again.json()["completionClaimNumber"] == 2

            stale = await _verify(db_session, dept["treasurer"], filed["id"], 1)
            assert stale.status_code == 400, stale.text
            assert "sent again" in stale.json()["detail"]
            stale = await _return(
                db_session, dept["treasurer"], filed["id"], claim_number=1
            )
            assert stale.status_code == 400, stale.text
            assert (await _row(db_session, filed["id"])).completion_state == (
                CompletionState.CLAIMED
            )

            resp = await _verify(db_session, dept["treasurer"], filed["id"], 2)
        assert resp.status_code == 200, resp.text


class TestSendingBack:
    async def test_a_claim_sent_back_can_be_claimed_again(self, db_session, dept):
        filed = await _approved(db_session, dept)
        await _proof(db_session, dept, filed["id"], "NREMT certified")
        with patch(NOTICES, AsyncMock(return_value=1)):
            await _claim(db_session, dept["alice"], filed["id"])
            resp = await _return(db_session, dept["treasurer"], filed["id"])
            assert resp.status_code == 200, resp.text
            body = resp.json()
            assert body["completionState"] is None
            assert body["completionReturnReason"] == "The certificate is unreadable"
            assert body["completionAnswers"][0]["value"] == "yes"

            again = await _claim(db_session, dept["alice"], filed["id"])
        assert again.status_code == 200, again.text
        assert again.json()["completionState"] == "claimed"
        assert again.json()["completionReturnReason"] is None

    async def test_a_reason_is_required(self, db_session, dept):
        filed = await _approved(db_session, dept, questions=[])
        with patch(NOTICES, AsyncMock(return_value=1)):
            await _claim(db_session, dept["alice"], filed["id"], [])
        resp = await _return(db_session, dept["treasurer"], filed["id"], "   ")
        assert resp.status_code == 422, resp.text


class TestProofFiles:
    async def _remove(self, db, user, request_id, attachment_id):
        async with _client(db, user) as client:
            return await client.delete(
                f"/finance/reimbursement-requests/{request_id}"
                f"/documents/{attachment_id}"
            )

    async def test_a_file_added_after_approval_is_proof(self, db_session, dept):
        filed = await _approved(db_session, dept)
        attachment = await _proof(db_session, dept, filed["id"], "NREMT certified")
        assert attachment.for_completion is True
        seen = (await _get(db_session, dept["alice"], filed["id"])).json()
        assert [f["forCompletion"] for f in seen["attachments"]] == [True]
        assert [f["canRemove"] for f in seen["attachments"]] == [True]
        assert seen["canAttach"] is True
        assert seen["missingProof"] == []

        with patch(NOTICES, AsyncMock(return_value=1)):
            await _claim(db_session, dept["alice"], filed["id"])
        seen = (await _get(db_session, dept["alice"], filed["id"])).json()
        assert seen["canAttach"] is False
        assert [f["canRemove"] for f in seen["attachments"]] == [False]

    async def test_proof_can_be_removed_until_the_claim_is_sent(self, db_session, dept):
        filed = await _approved(db_session, dept)
        first = await _proof(db_session, dept, filed["id"], "NREMT certified")
        resp = await self._remove(db_session, dept["alice"], filed["id"], first.id)
        assert resp.status_code == 200, resp.text

        second = await _proof(db_session, dept, filed["id"], "NREMT certified")
        with patch(NOTICES, AsyncMock(return_value=1)):
            await _claim(db_session, dept["alice"], filed["id"])
        resp = await self._remove(db_session, dept["alice"], filed["id"], second.id)
        assert resp.status_code == 400, resp.text
        kept = await db_session.get(ReimbursementRequestDocument, second.id)
        assert kept is not None

    async def test_a_filing_document_stays_after_approval(self, db_session, dept):
        request_type = await _type(db_session, dept, completionQuestions=[])
        filed = await _file(db_session, dept, request_type["id"])
        filing = await _proof(db_session, dept, filed["id"], "Quote")
        await _submit(db_session, dept["alice"], filed["id"])
        async with _client(db_session, dept["chief"]) as client:
            await client.post(
                f"/finance/approvals/manual/{RR.value}/{filed['id']}/approve",
                json={},
            )
        resp = await self._remove(db_session, dept["alice"], filed["id"], filing.id)
        assert resp.status_code == 400, resp.text


class TestNotices:
    async def test_the_claim_emails_the_finance_office_not_the_member(
        self, db_session, dept
    ):
        filed = await _approved(db_session, dept, questions=[])
        send = AsyncMock(return_value=1)
        with patch(NOTICES, send):
            await _claim(db_session, dept["alice"], filed["id"], [])
        assert send.await_count == 1
        recipients = {u.id for u in send.await_args.args[1]}
        assert recipients == {dept["treasurer"].id, dept["deputy"].id}
        assert send.await_args.kwargs["subject"] == (
            "Completion claim to check: EMT-Basic course"
        )

    async def test_the_member_is_told_the_outcome(self, db_session, dept):
        filed = await _approved(db_session, dept, questions=[])
        with patch(NOTICES, AsyncMock(return_value=1)):
            await _claim(db_session, dept["alice"], filed["id"], [])
        send = AsyncMock(return_value=1)
        with patch(NOTICES, send):
            await _return(db_session, dept["treasurer"], filed["id"])
        assert [u.id for u in send.await_args.args[1]] == [dept["alice"].id]
        assert "The certificate is unreadable" in send.await_args.kwargs["text_body"]

        with patch(NOTICES, AsyncMock(return_value=1)):
            await _claim(db_session, dept["alice"], filed["id"], [])
        send = AsyncMock(return_value=1)
        with patch(NOTICES, send):
            await _verify(db_session, dept["treasurer"], filed["id"])
        assert [u.id for u in send.await_args.args[1]] == [dept["alice"].id]
        assert send.await_args.kwargs["subject"] == (
            "Completion claim verified: EMT-Basic course"
        )


class TestTheRequestStaysApproved:
    async def test_a_claimed_request_can_still_be_cancelled(self, db_session, dept):
        filed = await _approved(db_session, dept, questions=[])
        with patch(NOTICES, AsyncMock(return_value=1)):
            await _claim(db_session, dept["alice"], filed["id"], [])
        async with _client(db_session, dept["alice"]) as client:
            resp = await client.post(
                f"/finance/reimbursement-requests/{filed['id']}/cancel"
            )
        assert resp.status_code == 200, resp.text
        assert resp.json()["status"] == "cancelled"
        row = await _row(db_session, filed["id"])
        assert row.completion_state == CompletionState.CLAIMED
