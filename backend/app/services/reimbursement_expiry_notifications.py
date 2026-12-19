"""Email notices for a reimbursement request's completion deadline.

Both go to the member the request pays, as ``EmailKind.FINANCE_REQUESTS``,
**email only**: neither is in ``SmsAlert`` (CLAUDE.md pitfall #18).

* **Reminder** -- from 14 days before the deadline, once per deadline
  (``reimbursement_request_expiry.run_for_org``).
* **Lapsed** -- the request passed its deadline and was closed.

Neither raises: a failed email is logged, and the request's page still
shows the deadline and the status.
"""

from __future__ import annotations

import html
from typing import Optional

from loguru import logger
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.finance import ApprovalEntityType
from app.models.reimbursement_request import ReimbursementRequest
from app.models.user import Organization, User
from app.services.email_policy import EmailKind
from app.services.email_theme import ACCENT_AMBER, ACCENT_BLUE, action
from app.services.finance_approval_notifications import (
    money_text,
    notice_facts,
    request_link,
    send_notice,
    who_receive,
)

ENTITY = ApprovalEntityType.REIMBURSEMENT_REQUEST


def _due_text(request: ReimbursementRequest) -> str:
    due = request.completion_due_on
    # A date with no time of day: the department's calendar date, the same
    # for every reader, so it is written out rather than localized.
    return f"{due:%B} {due.day}, {due.year}" if due else ""


async def _member(db: AsyncSession, request: ReimbursementRequest) -> Optional[User]:
    return (
        await db.execute(
            select(User).where(
                User.id == str(request.requested_by),
                User.organization_id == str(request.organization_id),
                User.is_active,
            )
        )
    ).scalar_one_or_none()


async def _send(
    db: AsyncSession,
    request: ReimbursementRequest,
    *,
    heading: str,
    lead: str,
    accent: str,
    template_type: str,
) -> int:
    org = await db.get(Organization, str(request.organization_id))
    member = await _member(db, request)
    if member is None:
        return 0
    recipients = who_receive([member], EmailKind.FINANCE_REQUESTS, org)
    if not recipients:
        return 0
    link = request_link(ENTITY, request.id)
    body = (
        f"<p>{html.escape(lead)}</p>"
        + notice_facts(
            {
                "title": request.title,
                "amount": request.total_amount,
                "requester_name": None,
            }
        )
        + action(html.escape(link), "Open the reimbursement request")
    )
    text = (
        f"{lead}\n\nRequest: {request.title}\n"
        f"Amount: {money_text(request.total_amount)}\n"
        f"\nOpen the reimbursement request: {link}\n"
    )
    return await send_notice(
        org,
        recipients,
        db=db,
        subject=f"{heading}: {request.title}",
        title=heading,
        body_html=body,
        text_body=text,
        chip="Reimbursement request",
        accent=accent,
        template_type=template_type,
    )


async def send_reminder(db: AsyncSession, request: ReimbursementRequest) -> int:
    try:
        return await _send(
            db,
            request,
            heading="Completion claim due soon",
            lead=(
                "Send your completion claim, with its documents, by "
                f"{_due_text(request)}. After that date the approval lapses "
                "and the request can no longer be paid."
            ),
            accent=ACCENT_AMBER,
            template_type="finance_reimbursement_completion_due",
        )
    except Exception as exc:
        logger.warning(
            "Deadline reminder for reimbursement request {} failed: {}",
            request.id,
            exc,
        )
        return 0


async def send_expired_notice(db: AsyncSession, request: ReimbursementRequest) -> int:
    try:
        return await _send(
            db,
            request,
            heading="Reimbursement approval lapsed",
            lead=(
                "No completion claim was sent by "
                f"{_due_text(request)}, so this approval has lapsed and what "
                "was set aside for it is released. Anything already paid "
                "stays paid. Ask the finance office if you need to file again."
            ),
            accent=ACCENT_BLUE,
            template_type="finance_reimbursement_expired",
        )
    except Exception as exc:
        logger.warning(
            "Lapse notice for reimbursement request {} failed: {}",
            request.id,
            exc,
        )
        return 0


__all__ = ["send_expired_notice", "send_reminder"]
