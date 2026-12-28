"""Email notice for a member who left during a service commitment.

=====================  =============================================  ==================
Notice                 Recipients                                     Email kind
=====================  =============================================  ==================
Member left during     active members holding ``finance.manage``,     ``FINANCE_DUTIES``
the commitment         the member who left aside
=====================  =============================================  ==================

The plan the owner approved on 2026-12-16 has the Treasurer emailed; the
people who record repayments and waivers are the ``finance.manage``
holders, so the email reaches exactly them. Email only: the notice is not in
``SmsAlert`` (CLAUDE.md pitfall #18). Sent after the departure commits
(``reimbursement_request_repayment.run_for_org``), so it never announces a
change that was rolled back; a crash between the two loses the email, and
the request's page still shows what is owed.
"""

from __future__ import annotations

import html
from decimal import Decimal
from typing import Optional

from loguru import logger
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import user_has_permission
from app.models.finance import ApprovalEntityType
from app.models.reimbursement_request import ReimbursementRequest
from app.models.user import Organization, User
from app.services.email_policy import EmailKind
from app.services.email_theme import ACCENT_AMBER, action
from app.services.finance_approval_notifications import (
    money_text,
    notice_facts,
    request_link,
    send_notice,
    who_receive,
)
from app.services.finance_approver_matching import ApproverDirectory

ENTITY = ApprovalEntityType.REIMBURSEMENT_REQUEST


async def _member_name(
    db: AsyncSession, request: ReimbursementRequest
) -> Optional[str]:
    from app.services.reimbursement_request_service import ReimbursementRequestService

    member = (
        await db.execute(
            select(User).where(
                User.id == str(request.requested_by),
                User.organization_id == str(request.organization_id),
            )
        )
    ).scalar_one_or_none()
    return ReimbursementRequestService.requester_name(member)


def _lead(owed: Decimal, paid: bool) -> str:
    if owed > 0:
        return (
            "A member left before finishing the service commitment on their "
            f"reimbursement request, and owes {money_text(owed)} back. Record "
            "what they repay, or waive the rest with a reason."
        )
    why = (
        "Under its repayment rule they owe nothing back on what was paid"
        if paid
        else "Nothing had been paid, so nothing is owed"
    )
    return (
        "A member left before finishing the service commitment on their "
        f"reimbursement request. {why}; "
        "its unpaid stages are cancelled and what was set aside is released."
    )


async def _send(db: AsyncSession, request: ReimbursementRequest, owed: Decimal) -> int:
    org_id = str(request.organization_id)
    org = await db.get(Organization, org_id)
    members = await ApproverDirectory(db, org_id).active_members()
    managers = [
        m
        for m in members
        if str(m.id) != str(request.requested_by)
        and user_has_permission(m, "finance.manage")
    ]
    recipients = who_receive(managers, EmailKind.FINANCE_DUTIES, org)
    if not recipients:
        return 0
    name = await _member_name(db, request)
    lead = _lead(owed, any(p.paid_at is not None for p in request.payouts))
    link = request_link(ENTITY, request.id)
    body = (
        f"<p>{html.escape(lead)}</p>"
        + notice_facts(
            {
                "title": request.title,
                "amount": request.total_amount,
                "requester_name": name,
            }
        )
        + action(html.escape(link), "Open the reimbursement request")
    )
    text = (
        f"{lead}\n\nRequest: {request.title}\n"
        f"Amount: {money_text(request.total_amount)}\n"
        + (f"Requested by: {name}\n" if name else "")
        + f"\nOpen the reimbursement request: {link}\n"
    )
    heading = "Repayment due" if owed > 0 else "Member left during commitment"
    return await send_notice(
        org,
        recipients,
        db=db,
        subject=f"{heading}: {request.title}",
        title=heading,
        body_html=body,
        text_body=text,
        chip="Reimbursement request",
        accent=ACCENT_AMBER,
        template_type="finance_reimbursement_repayment_due",
    )


async def send_departure_notice(
    db: AsyncSession, request: ReimbursementRequest, owed: Decimal
) -> int:
    try:
        return await _send(db, request, owed)
    except Exception as exc:
        logger.warning(
            "Departure notice for reimbursement request {} failed: {}",
            request.id,
            exc,
        )
        return 0


__all__ = ["send_departure_notice"]
