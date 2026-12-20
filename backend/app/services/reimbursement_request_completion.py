"""The completion claim on an approved reimbursement request.

After approval the member does the course, then claims it is done: they
answer the questions their request type asks (passed the course, NREMT
certified, attendance) and attach the proof a question wants. The finance
office then verifies the claim, or sends it back with a reason for the
member to fix and claim again (owner decisions, 2026-12-16; the default the
owner accepted is that anyone with ``finance.manage`` verifies).

The request stays ``approved`` through all of this, so its budget hold is
untouched; ``ReimbursementRequest.completion_state`` carries the claim.

This module is the one definition of how an answer is read and of which
proof is still missing: the claim, the detail page and its form all use it
(CLAUDE.md pitfall #29).
"""

from datetime import date
from decimal import Decimal, InvalidOperation
from typing import Optional

from app.models.reimbursement_request import (
    CompletionState,
    ReimbursementRequest,
    ReimbursementRequestStatus,
    ReimbursementRequestType,
)
from app.schemas.reimbursement_request import CompletionAnswer

YES_NO = {"yes": "yes", "no": "no", "true": "yes", "false": "no"}
# An attendance percentage, a score or a count of hours: generous, but a
# bound, so a typo of a few extra digits is refused rather than stored.
MAX_NUMBER = Decimal("1000000")


def _questions(request_type: Optional[ReimbursementRequestType]) -> list[dict]:
    return list((request_type.completion_questions if request_type else None) or [])


def _read_value(question: dict, raw: str) -> str:
    """The stored text of one answer, or ValueError naming the question."""
    label = question["label"]
    kind = question["kind"]
    if kind == "yes_no":
        value = YES_NO.get(raw.casefold())
        if value is None:
            raise ValueError(f"Answer '{label}' with yes or no")
        return value
    if kind == "number":
        try:
            number = Decimal(raw)
        except InvalidOperation:
            raise ValueError(f"Answer '{label}' with a number") from None
        if not number.is_finite() or abs(number) > MAX_NUMBER:
            raise ValueError(f"Answer '{label}' with a number")
        exponent = number.as_tuple().exponent
        if isinstance(exponent, int) and exponent < -4:
            raise ValueError(f"Answer '{label}' with at most four decimal places")
        return format(number.normalize(), "f")
    try:
        return date.fromisoformat(raw).isoformat()
    except ValueError:
        raise ValueError(f"Answer '{label}' with a date") from None


def read_answers(
    request_type: Optional[ReimbursementRequestType], answers: list[CompletionAnswer]
) -> list[dict]:
    """The answers as stored: one entry per question the type asks, in its
    order, with the question's label and kind beside the value. Refuses an
    answer to a question the type does not ask, a question answered twice,
    a required question left blank and a value of the wrong kind."""
    questions = _questions(request_type)
    by_label = {q["label"].casefold(): q for q in questions}
    given: dict[str, str] = {}
    for answer in answers:
        key = answer.label.casefold()
        if key not in by_label:
            raise ValueError(f"'{answer.label}' is not one of this type's questions")
        if key in given:
            raise ValueError(f"'{answer.label}' is answered twice")
        if answer.value is not None:
            given[key] = _read_value(by_label[key], answer.value)
    stored = []
    for question in questions:
        value = given.get(question["label"].casefold())
        if value is None and question.get("required", True):
            raise ValueError(f"Answer '{question['label']}' before you send the claim")
        stored.append(
            {"label": question["label"], "kind": question["kind"], "value": value}
        )
    return stored


def missing_proof(
    request_type: Optional[ReimbursementRequestType], request: ReimbursementRequest
) -> list[str]:
    """The questions that want a file and have none attached as proof."""
    attached = {
        (a.label or "").casefold() for a in request.attachments if a.for_completion
    }
    return [
        q["label"]
        for q in _questions(request_type)
        if q.get("proof_required") and q["label"].casefold() not in attached
    ]


def open_to_claim(request: ReimbursementRequest) -> bool:
    """An approved request with no claim waiting or verified."""
    return (
        request.status == ReimbursementRequestStatus.APPROVED
        and request.completion_state is None
    )


def awaiting_verification(request: ReimbursementRequest) -> bool:
    return (
        request.status == ReimbursementRequestStatus.APPROVED
        and request.completion_state == CompletionState.CLAIMED
    )


def may_review_claim(request: ReimbursementRequest, reviewer_id: str) -> bool:
    """Whether this person may verify or send back the claim: not the
    member it pays, and not whoever sent it, who may be a finance manager
    claiming for the member. The detail's ``can_verify`` reads this too."""
    reviewer = str(reviewer_id)
    return reviewer != str(request.requested_by) and reviewer != str(
        request.completion_claimed_by
    )


__all__ = [
    "awaiting_verification",
    "may_review_claim",
    "missing_proof",
    "open_to_claim",
    "read_answers",
]
