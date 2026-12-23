"""Service commitments on reimbursement requests.

A request type may ask the member to stay a number of months once the
request is settled (owner decision, 2026-12-16). The member agrees to the
type's words when they submit, and the request keeps a copy of those words
so a later edit to the type changes nothing they agreed to.

The months count from one of three events, chosen per type (accepted
default, 2026-12-16: the last payout):

* ``last_payout`` -- the day the last stage of the payout was paid, on the
  department's calendar;
* ``course_end`` -- the course end date the member gave;
* ``certification`` -- the date the member answered to a named date
  question on the completion claim, once the claim is verified.

The start and end are derived from the request each time they are read,
never stored, so a voided payment or a claim sent back moves them with it.
"""

from datetime import date, datetime, timezone
from typing import Optional
from zoneinfo import ZoneInfo

from dateutil.relativedelta import relativedelta

from app.models.reimbursement_request import (
    CompletionState,
    ReimbursementRequest,
    ReimbursementRequestStatus,
    ReimbursementRequestType,
)
from app.utils.org_timezone import local_date

LAST_PAYOUT = "last_payout"
COURSE_END = "course_end"
CERTIFICATION = "certification"

# A commitment runs only for a request whose money is out or committed: an
# approved request, or one whose payout is complete.
_RUNNING = (ReimbursementRequestStatus.APPROVED, ReimbursementRequestStatus.PAID)


def check_commitment_question(
    commitment: Optional[dict], questions: list[dict]
) -> None:
    """A commitment that counts from a certification date must name a date
    question the type asks. Checked against the questions as they will be
    saved, so removing or retyping the question is refused too."""
    if not commitment or commitment.get("starts_from") != CERTIFICATION:
        return
    label = (commitment.get("start_question") or "").casefold()
    for question in questions:
        if str(question.get("label", "")).casefold() == label:
            if question.get("kind") != "date":
                raise ValueError(
                    "The question the commitment counts from must be answered "
                    "with a date"
                )
            return
    raise ValueError(
        "The commitment counts from a completion question this type does not ask"
    )


def accept_commitment(
    request: ReimbursementRequest,
    request_type: ReimbursementRequestType,
    *,
    submitted_by: str,
    accepted_text: Optional[str],
) -> None:
    """Record the member's agreement to the type's commitment, or refuse the
    submission. Only the member can agree to stay, so a finance manager
    cannot submit such a request on their behalf; and the words agreed to
    must be the type's words as they stand, or the member read something
    else."""
    terms = request_type.service_commitment
    if not terms:
        request.commitment = None
        request.commitment_accepted_at = None
        request.commitment_accepted_by = None
        return
    if str(submitted_by) != str(request.requested_by):
        raise ValueError(
            "This request type asks the member to agree to a service "
            "commitment, so only the member can submit it"
        )
    if accepted_text is None or not accepted_text.strip():
        raise ValueError("Agree to the service commitment before submitting")
    if accepted_text.strip() != str(terms.get("text", "")).strip():
        raise ValueError(
            "The service commitment has changed since you opened this request; "
            "read it again and agree to it before submitting"
        )
    request.commitment = dict(terms)
    request.commitment_accepted_at = datetime.now(timezone.utc)
    request.commitment_accepted_by = str(submitted_by)


def _answered_date(request: ReimbursementRequest, label: str) -> Optional[date]:
    for answer in request.completion_answers or []:
        if str(answer.get("label", "")).casefold() == label.casefold():
            try:
                return date.fromisoformat(str(answer.get("value") or ""))
            except ValueError:
                return None
    return None


def commitment_starts_on(request: ReimbursementRequest, tz: ZoneInfo) -> Optional[date]:
    """The day the commitment's months began, or None while the event they
    count from has not happened (or the request asked for none)."""
    terms = request.commitment
    if not terms or request.status not in _RUNNING:
        return None
    starts_from = terms.get("starts_from")
    if starts_from == COURSE_END:
        return request.end_date
    if starts_from == CERTIFICATION:
        if request.completion_state != CompletionState.VERIFIED:
            return None
        return _answered_date(request, str(terms.get("start_question") or ""))
    # last_payout: every stage paid. A request is PAID only then, but a
    # stage voided afterwards returns it to approved, and the months stop.
    if request.status != ReimbursementRequestStatus.PAID:
        return None
    paid = [p.paid_at for p in request.payouts if p.paid_at is not None]
    if not paid:
        return None
    return max(local_date(at, tz) for at in paid)


def commitment_ends_on(request: ReimbursementRequest, tz: ZoneInfo) -> Optional[date]:
    """The last day of the commitment: its start plus the months, on the
    same day of the month (the month's last day when it is shorter)."""
    start = commitment_starts_on(request, tz)
    if start is None or not request.commitment:
        return None
    return start + relativedelta(months=int(request.commitment["months"]))
