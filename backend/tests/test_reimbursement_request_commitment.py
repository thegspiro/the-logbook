"""A service commitment on a reimbursement request type.

Owner decision of 2026-12-16 (thread "Add pre-approved reimbursement
requests to finance"): a type may ask the member to stay a number of months
once the request is settled. The member agrees to the type's words when they
submit, and the request keeps those words. The months count from the last
payout by default, or the course end date, or a certification date answered
on the completion claim (accepted default, same day).
"""

import importlib.util
from datetime import date, datetime, timezone
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock
from zoneinfo import ZoneInfo

import pytest
from pydantic import ValidationError

from app.models.reimbursement_request import (
    CompletionState,
    ReimbursementRequest,
    ReimbursementRequestStatus,
)
from app.schemas.reimbursement_request import ServiceCommitmentDefinition
from app.services.reimbursement_request_commitment import (
    check_commitment_question,
    commitment_ends_on,
    commitment_starts_on,
)
from tests.test_reimbursement_request_payouts import _reread
from tests.test_reimbursement_request_payouts import dept as payouts_dept
from tests.test_reimbursement_requests import RR, _client, _file, _get, _type

dept = payouts_dept

NEW_YORK = ZoneInfo("America/New_York")
TEXT = (
    "I will stay a member for 24 months after the department pays for this "
    "course, or repay part of it."
)
TERMS = {"months": 24, "startsFrom": "last_payout", "text": TEXT}


def _request(terms, status=ReimbursementRequestStatus.PAID, **fields):
    defaults = {
        "commitment": terms,
        "status": status,
        "end_date": None,
        "completion_state": None,
        "completion_answers": [],
        "payouts": [],
    }
    return SimpleNamespace(**{**defaults, **fields})


def _stored(**overrides):
    return {
        "months": 24,
        "starts_from": "last_payout",
        "start_question": None,
        "text": TEXT,
        "repayment": "full",
        "tiers": None,
        **overrides,
    }


@pytest.mark.unit
class TestTheTerms:
    def test_a_certification_start_names_its_question(self):
        with pytest.raises(ValidationError, match="Choose the date question"):
            ServiceCommitmentDefinition(
                months=12, starts_from="certification", text=TEXT
            )

    def test_another_start_drops_a_question_left_behind(self):
        terms = ServiceCommitmentDefinition(
            months=12,
            starts_from="course_end",
            start_question="Certified on",
            text=TEXT,
        )
        assert terms.start_question is None

    def test_the_words_cannot_be_blank(self):
        with pytest.raises(ValidationError, match="Enter the commitment"):
            ServiceCommitmentDefinition(months=12, text="   ")

    @pytest.mark.parametrize("months", [0, 121])
    def test_the_months_are_bounded(self, months):
        with pytest.raises(ValidationError):
            ServiceCommitmentDefinition(months=months, text=TEXT)

    def test_the_question_must_be_a_date_the_type_asks(self):
        terms = _stored(starts_from="certification", start_question="Certified on")
        with pytest.raises(ValueError, match="does not ask"):
            check_commitment_question(terms, [])
        with pytest.raises(ValueError, match="answered with a date"):
            check_commitment_question(
                terms, [{"label": "Certified on", "kind": "yes_no"}]
            )
        check_commitment_question(terms, [{"label": "certified on", "kind": "date"}])


@pytest.mark.unit
class TestWhenTheMonthsRun:
    def test_from_the_last_payout_on_the_departments_calendar(self):
        # 02:30 UTC on 1 March is still 28 February in New York.
        request = _request(
            _stored(),
            payouts=[
                SimpleNamespace(paid_at=datetime(2026, 1, 10, 15, tzinfo=timezone.utc)),
                SimpleNamespace(paid_at=datetime(2026, 3, 1, 2, 30)),
            ],
        )
        assert commitment_starts_on(request, NEW_YORK) == date(2026, 2, 28)
        assert commitment_ends_on(request, NEW_YORK) == date(2028, 2, 28)

    def test_not_while_a_stage_is_unpaid(self):
        request = _request(
            _stored(),
            status=ReimbursementRequestStatus.APPROVED,
            payouts=[
                SimpleNamespace(paid_at=datetime(2026, 1, 10, tzinfo=timezone.utc)),
                SimpleNamespace(paid_at=None),
            ],
        )
        assert commitment_starts_on(request, NEW_YORK) is None
        assert commitment_ends_on(request, NEW_YORK) is None

    def test_from_the_course_end_date(self):
        request = _request(
            _stored(starts_from="course_end", months=1),
            status=ReimbursementRequestStatus.APPROVED,
            end_date=date(2026, 1, 31),
        )
        assert commitment_starts_on(request, NEW_YORK) == date(2026, 1, 31)
        assert commitment_ends_on(request, NEW_YORK) == date(2026, 2, 28)

    def test_from_a_verified_certification_date(self):
        terms = _stored(starts_from="certification", start_question="Certified on")
        answers = [{"label": "Certified on", "kind": "date", "value": "2026-05-04"}]
        claimed = _request(
            terms,
            status=ReimbursementRequestStatus.APPROVED,
            completion_state=CompletionState.CLAIMED,
            completion_answers=answers,
        )
        assert commitment_starts_on(claimed, NEW_YORK) is None
        verified = _request(
            terms,
            status=ReimbursementRequestStatus.APPROVED,
            completion_state=CompletionState.VERIFIED,
            completion_answers=answers,
        )
        assert commitment_starts_on(verified, NEW_YORK) == date(2026, 5, 4)

    @pytest.mark.parametrize(
        "status",
        [ReimbursementRequestStatus.CANCELLED, ReimbursementRequestStatus.EXPIRED],
    )
    def test_not_for_a_request_that_closed_unpaid(self, status):
        request = _request(
            _stored(starts_from="course_end"), status=status, end_date=date(2026, 1, 1)
        )
        assert commitment_starts_on(request, NEW_YORK) is None

    def test_not_without_a_commitment(self):
        assert commitment_starts_on(_request(None), NEW_YORK) is None


async def _submit_with(db, user, request_id, accepted=None):
    body = None if accepted is None else {"acceptedCommitment": accepted}
    async with _client(db, user) as client:
        return await client.post(
            f"/finance/reimbursement-requests/{request_id}/submit", json=body
        )


@pytest.mark.integration
class TestTheType:
    async def test_it_keeps_the_terms(self, db_session, dept):
        created = await _type(db_session, dept, serviceCommitment=TERMS)
        assert created["serviceCommitment"] == _stored()

    async def test_a_question_the_commitment_counts_from_cannot_be_removed(
        self, db_session, dept
    ):
        created = await _type(
            db_session,
            dept,
            completionQuestions=[{"label": "Certified on", "kind": "date"}],
            serviceCommitment={
                **TERMS,
                "startsFrom": "certification",
                "startQuestion": "Certified on",
            },
        )
        async with _client(db_session, dept["treasurer"]) as client:
            resp = await client.put(
                f"/finance/reimbursement-types/{created['id']}",
                json={"completionQuestions": []},
            )
        assert resp.status_code == 400, resp.text
        assert "does not ask" in resp.json()["detail"]


@pytest.mark.integration
class TestAgreeing:
    async def test_the_member_must_agree(self, db_session, dept):
        request_type = await _type(db_session, dept, serviceCommitment=TERMS)
        filed = await _file(db_session, dept, request_type["id"], vendor="County EMS")

        resp = await _submit_with(db_session, dept["alice"], filed["id"])

        assert resp.status_code == 400, resp.text
        assert "Agree to the service commitment" in resp.json()["detail"]
        request = await _reread(db_session, ReimbursementRequest, filed["id"])
        assert request.status == ReimbursementRequestStatus.DRAFT
        assert request.commitment_accepted_at is None

    async def test_words_that_have_changed_are_refused(self, db_session, dept):
        request_type = await _type(db_session, dept, serviceCommitment=TERMS)
        filed = await _file(db_session, dept, request_type["id"], vendor="County EMS")

        resp = await _submit_with(
            db_session, dept["alice"], filed["id"], "I will stay 12 months."
        )

        assert resp.status_code == 400, resp.text
        assert "has changed" in resp.json()["detail"]

    async def test_the_request_keeps_what_was_agreed(self, db_session, dept):
        request_type = await _type(db_session, dept, serviceCommitment=TERMS)
        filed = await _file(db_session, dept, request_type["id"], vendor="County EMS")
        draft = (await _get(db_session, dept["alice"], filed["id"])).json()
        assert draft["serviceCommitment"]["text"] == TEXT
        assert draft["canSubmit"] is True

        resp = await _submit_with(db_session, dept["alice"], filed["id"], TEXT)
        assert resp.status_code == 200, resp.text
        async with _client(db_session, dept["treasurer"]) as client:
            edited = await client.put(
                f"/finance/reimbursement-types/{request_type['id']}",
                json={"serviceCommitment": {**TERMS, "months": 36, "text": "New."}},
            )
        assert edited.status_code == 200, edited.text

        request = await _reread(db_session, ReimbursementRequest, filed["id"])
        assert request.commitment == _stored()
        assert request.commitment_accepted_by == dept["alice"].id
        assert request.commitment_accepted_at is not None
        shown = (await _get(db_session, dept["alice"], filed["id"])).json()
        assert shown["commitment"]["months"] == 24
        assert shown["commitmentStartsOn"] is None

    async def test_a_finance_manager_cannot_agree_for_the_member(
        self, db_session, dept
    ):
        request_type = await _type(db_session, dept, serviceCommitment=TERMS)
        filed = await _file(db_session, dept, request_type["id"], vendor="County EMS")
        draft = (await _get(db_session, dept["treasurer"], filed["id"])).json()
        assert draft["canEdit"] is True
        assert draft["canSubmit"] is False

        resp = await _submit_with(db_session, dept["treasurer"], filed["id"], TEXT)

        assert resp.status_code == 400, resp.text
        assert "only the member can submit it" in resp.json()["detail"]

    async def test_a_type_with_no_commitment_needs_no_agreement(self, db_session, dept):
        request_type = await _type(db_session, dept)
        filed = await _file(db_session, dept, request_type["id"], vendor="County EMS")

        resp = await _submit_with(db_session, dept["treasurer"], filed["id"])

        assert resp.status_code == 200, resp.text
        assert resp.json()["commitment"] is None

    async def test_the_page_shows_when_the_months_end(self, db_session, dept):
        request_type = await _type(
            db_session,
            dept,
            serviceCommitment={**TERMS, "startsFrom": "course_end", "months": 12},
        )
        filed = await _file(
            db_session,
            dept,
            request_type["id"],
            vendor="County EMS",
            startDate="2026-01-05",
            endDate="2026-04-30",
        )
        resp = await _submit_with(db_session, dept["alice"], filed["id"], TEXT)
        assert resp.status_code == 200, resp.text
        async with _client(db_session, dept["chief"]) as client:
            approved = await client.post(
                f"/finance/approvals/manual/{RR.value}/{filed['id']}/approve", json={}
            )
        assert approved.status_code == 204, approved.text

        shown = (await _get(db_session, dept["alice"], filed["id"])).json()

        assert shown["commitmentStartsOn"] == "2026-04-30"
        assert shown["commitmentEndsOn"] == "2027-04-30"


def _migration():
    path = (
        Path(__file__).parents[1] / "alembic/versions/"
        "20261223_1014_dc096694675f_reimbursement_request_service_commitment.py"
    )
    spec = importlib.util.spec_from_file_location("rr_commitment_migration", path)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.mark.unit
class TestDowngrade:
    def test_it_refuses_once_a_member_has_agreed(self, monkeypatch):
        migration = _migration()
        bind = MagicMock()
        bind.scalar.return_value = 2
        monkeypatch.setattr(migration.op, "get_bind", lambda: bind, raising=False)

        with pytest.raises(RuntimeError, match="Restore the database backup"):
            migration._refuse_accepted()

    def test_it_goes_ahead_while_nobody_has(self, monkeypatch):
        migration = _migration()
        bind = MagicMock()
        bind.scalar.return_value = 0
        monkeypatch.setattr(migration.op, "get_bind", lambda: bind, raising=False)

        migration._refuse_accepted()
