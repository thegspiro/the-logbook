"""Email notices for a reimbursement request's completion claim.

Two notices, both **email only**, in the manner of
``finance_approval_notifications``:

=====================  =============================================  ==================
Notice                 Recipients                                     Email kind
=====================  =============================================  ==================
Claim sent             active members holding ``finance.manage``,     ``FINANCE_DUTIES``
                       the member who claimed aside
Claim verified or      the member who claimed                         ``FINANCE_REQUESTS``
sent back
=====================  =============================================  ==================

``finance.manage`` holders are the people who may verify a claim (the
default the owner accepted on 2026-12-16), so the email reaches exactly them.
Never SMS: neither notice is in ``SmsAlert`` (CLAUDE.md pitfall #18).

Sent only after the transaction that changed the claim commits, so none
announces a change a later failure rolled back; a crash between the commit
and the send loses the email, and the request's page still shows the claim
(pitfall #36). A retried claim, verification or return is refused before it
reaches the send, since each moves the claim out of the state it requires.
"""

from __future__ import annotations

import html
from typing import Optional

from loguru import logger
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import user_has_permission
from app.models.finance import ApprovalEntityType
from app.models.reimbursement_request import ReimbursementRequest
from app.models.user import Organization, User
from app.services.email_policy import EmailKind
from app.services.email_theme import ACCENT_AMBER, ACCENT_BLUE, ACCENT_GREEN, action
from app.services.finance_approval_notifications import (
    money_text,
    notice_facts,
    request_link,
    send_notice,
    who_receive,
)
from app.services.finance_approver_matching import ApproverDirectory
from app.services.reimbursement_request_completion import may_review_claim

CLAIMED = "claimed"
VERIFIED = "verified"
RETURNED = "returned"

ENTITY = ApprovalEntityType.REIMBURSEMENT_REQUEST


def _subject(request: ReimbursementRequest, requester_name: Optional[str]) -> dict:
    return {
        "title": request.title,
        "amount": request.total_amount,
        "requester_name": requester_name,
    }


async def _notify_claimed(
    db: AsyncSession,
    org: Optional[Organization],
    request: ReimbursementRequest,
    requester_name: Optional[str],
) -> int:
    members = await ApproverDirectory(db, str(request.organization_id)).active_members()
    # Only people who may decide the claim are asked to check it.
    managers = [
        m
        for m in members
        if may_review_claim(request, str(m.id))
        and user_has_permission(m, "finance.manage")
    ]
    recipients = who_receive(managers, EmailKind.FINANCE_DUTIES, org)
    if not recipients:
        return 0
    link = request_link(ENTITY, request.id)
    body = (
        "<p>A member says the course their reimbursement request covers is "
        "done. Check their answers and proof, then verify the claim or send "
        "it back.</p>"
        + notice_facts(_subject(request, requester_name))
        + action(html.escape(link), "Review the claim")
    )
    text = (
        "A member says the course their reimbursement request covers is done. "
        "Check their answers and proof, then verify the claim or send it back."
        f"\n\nRequest: {request.title}\nAmount: {money_text(request.total_amount)}\n"
        + (f"Requested by: {requester_name}\n" if requester_name else "")
        + f"\nReview the claim: {link}\n"
    )
    return await send_notice(
        org,
        recipients,
        db=db,
        subject=f"Completion claim to check: {request.title}",
        title="Completion claim to check",
        body_html=body,
        text_body=text,
        chip="Reimbursement request",
        accent=ACCENT_AMBER,
        template_type="finance_reimbursement_completion_claimed",
    )


async def _notify_member(
    db: AsyncSession,
    org: Optional[Organization],
    request: ReimbursementRequest,
    outcome: str,
) -> int:
    member = (
        await db.execute(
            select(User).where(
                User.id == str(request.requested_by),
                User.organization_id == str(request.organization_id),
                User.is_active,
            )
        )
    ).scalar_one_or_none()
    if member is None:
        return 0
    recipients = who_receive([member], EmailKind.FINANCE_REQUESTS, org)
    if not recipients:
        return 0
    verified = outcome == VERIFIED
    link = request_link(ENTITY, request.id)
    reason = (request.completion_return_reason or "").strip()
    if verified:
        lead = "Your completion claim was verified."
    else:
        lead = "Your completion claim was sent back. Fix what it asks and claim again."
    body = (
        f"<p>{html.escape(lead)}</p>"
        + notice_facts(_subject(request, None))
        + (
            "<p><strong>Reason</strong></p>"
            f'<p style="white-space:pre-line;">{html.escape(reason)}</p>'
            if reason and not verified
            else ""
        )
        + action(html.escape(link), "Open the reimbursement request")
    )
    text = (
        f"{lead}\n\nRequest: {request.title}\n"
        f"Amount: {money_text(request.total_amount)}\n"
        + (f"\nReason:\n{reason}\n" if reason and not verified else "")
        + f"\nOpen the reimbursement request: {link}\n"
    )
    heading = "Completion claim verified" if verified else "Completion claim sent back"
    return await send_notice(
        org,
        recipients,
        db=db,
        subject=f"{heading}: {request.title}",
        title=heading,
        body_html=body,
        text_body=text,
        chip="Reimbursement request",
        accent=ACCENT_GREEN if verified else ACCENT_BLUE,
        template_type=f"finance_reimbursement_completion_{outcome}",
    )


async def send_completion_notice(
    db: AsyncSession,
    request: ReimbursementRequest,
    outcome: str,
    requester_name: Optional[str] = None,
) -> int:
    """Send one notice; never raises. Call after the change has committed."""
    try:
        org = await db.get(Organization, str(request.organization_id))
        if outcome == CLAIMED:
            return await _notify_claimed(db, org, request, requester_name)
        return await _notify_member(db, org, request, outcome)
    except Exception as exc:
        logger.warning(
            "Completion notice {} for reimbursement request {} failed: {}",
            outcome,
            request.id,
            exc,
        )
        return 0
