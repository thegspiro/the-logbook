"""Email the members the Impact Planner asks for their sizes.

The bell entry is written with the request itself
(``InventoryService.request_member_sizes``); this is the email beside it,
because email is the channel every notice goes out on (CLAUDE.md pitfall #18).
Never SMS: a missing size waits for business hours.
"""

import html
from typing import Sequence

from loguru import logger
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.models.user import Organization, User
from app.services.email_policy import (
    EmailKind,
    department_required_kinds,
    member_receives_email,
)

SIZES_PATH = "/inventory/my-equipment"


async def send_size_request_emails(
    organization_id: str, user_ids: Sequence[str], subject: str, message: str
) -> None:
    """Background task: email each of *user_ids* the request they were sent.

    Runs on its own session after the response has gone, so a mail failure
    cannot fail the planner's action; it never raises.
    """
    from app.core.database import database_manager

    if not user_ids:
        return
    try:
        async for session in database_manager.get_session():
            await deliver(session, organization_id, user_ids, subject, message)
    except Exception as exc:  # pragma: no cover - defensive
        logger.warning("Size request emails failed: {}", exc)


async def deliver(
    db: AsyncSession,
    organization_id: str,
    user_ids: Sequence[str],
    subject: str,
    message: str,
) -> int:
    """Send the emails; returns how many were handed to the mail server."""
    from app.services.email_service import EmailService, wrap_email_body

    org = await db.get(Organization, str(organization_id))
    required = department_required_kinds(org)
    members = (
        (
            await db.execute(
                select(User)
                .where(
                    User.organization_id == str(organization_id),
                    User.id.in_([str(i) for i in user_ids]),
                )
                .order_by(User.id)
            )
        )
        .scalars()
        .all()
    )
    url = f"{settings.FRONTEND_URL.rstrip('/')}{SIZES_PATH}"
    html_body = wrap_email_body(
        org,
        subject,
        f"<p>{html.escape(message)}</p>"
        f'<p style="text-align: center;"><a href="{html.escape(url)}" '
        'class="button" role="link">Add my sizes</a></p>',
    )
    text_body = f"{message}\n\nAdd my sizes: {url}"

    sent = 0
    for member in members:
        if not member.email or not member_receives_email(
            member.notification_preferences, EmailKind.INVENTORY_UPDATES, required
        ):
            continue
        try:
            # One message each: a shared To line would show members one
            # another's addresses.
            delivered, _failed = await EmailService(organization=org).send_email(
                to_emails=[member.email],
                subject=subject,
                html_body=html_body,
                text_body=text_body,
                db=db,
                template_type="inventory_size_request",
            )
            sent += delivered
        except Exception as exc:
            logger.warning("Size request email to {} failed: {}", member.id, exc)
    return sent
