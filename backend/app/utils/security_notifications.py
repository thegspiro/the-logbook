"""Account-security notifications.

Sends the affected member an in-app notification (and a best-effort email) when
a security-sensitive change happens to their account — currently MFA enable /
disable / admin reset / recovery-code regeneration.

In a request, both go to FastAPI ``BackgroundTasks`` and run after the response
is returned, each on a database session of its own. Both are fire-and-forget: a
notification failure must never block the security action itself.

Neither may be written on the request's session. Background tasks run before
``get_db`` commits, so a notice added there stays uncommitted for as long as
the email takes, and its foreign key holds a share lock on the
``organizations`` row. The email's Message History row needs that lock too: a
settings save queued for the row in between left all three waiting on each
other until the save timed out.
"""

from html import escape as html_escape
from typing import Any, Optional

from fastapi import BackgroundTasks
from loguru import logger
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.utils import generate_uuid
from app.models.notification import NotificationLog
from app.models.user import Organization, User

# Free-form category string used on NotificationLog (matches how other features
# tag their notifications, e.g. "scheduling").
SECURITY_CATEGORY = "security"


def _record_in_app(
    db: AsyncSession,
    organization_id: str,
    recipient_id: str,
    *,
    subject: str,
    message: str,
    action_url: str,
) -> None:
    """Add the in-app NotificationLog row to ``db``, which the caller commits."""
    notif = NotificationLog(
        id=generate_uuid(),
        organization_id=organization_id,
        recipient_id=recipient_id,
        channel="in_app",
        category=SECURITY_CATEGORY,
        subject=subject,
        message=message,
        action_url=action_url,
        delivered=True,
    )
    db.add(notif)


async def _send_security_email(
    organization_id: str,
    to_email: str,
    subject: str,
    message: str,
) -> None:
    """Send the security email on a fresh DB session.

    Runs after the response, while the request's session is still open and
    uncommitted, so it uses a session of its own. Only primitive values are
    taken (no ORM objects bound to the request's session). Never raises.
    """
    from app.core.database import database_manager
    from app.services.email_service import EmailService, wrap_email_body

    try:
        async for session in database_manager.get_session():
            org_result = await session.execute(
                select(Organization).where(Organization.id == str(organization_id))
            )
            org = org_result.scalar_one_or_none()
            html = wrap_email_body(org, subject, f"<p>{html_escape(message)}</p>")
            email_svc = EmailService(organization=org)
            await email_svc.send_email(
                to_emails=[to_email],
                subject=subject,
                html_body=html,
                db=session,
                template_type=SECURITY_CATEGORY,
            )
    except Exception as e:
        logger.warning("Security notification email failed: {}", e)


async def deliver_security_notice(
    organization_id: str,
    recipient_id: str,
    to_email: Optional[str],
    subject: str,
    message: str,
    action_url: str,
) -> None:
    """Record a security notice in-app and email it, each on a fresh session.

    The in-app row is committed before the email starts, so no lock is held
    while the email sends and the member has the notice even if the email
    never goes. Only primitive values are taken. Never raises.
    """
    from app.core.database import database_manager

    try:
        async for session in database_manager.get_session():
            _record_in_app(
                session,
                organization_id,
                recipient_id,
                subject=subject,
                message=message,
                action_url=action_url,
            )
    except Exception as e:
        logger.warning(
            "Security in-app notice for user {} failed: {}",
            recipient_id,
            type(e).__name__,
        )

    if to_email:
        await _send_security_email(organization_id, to_email, subject, message)


async def notify_security_event(
    db: AsyncSession,
    user: User,
    *,
    subject: str,
    message: str,
    action_url: str = "",
    background_tasks: Optional[BackgroundTasks] = None,
    send_email: bool = True,
    org: Optional[Any] = None,
    to_email: Optional[str] = None,
) -> None:
    """Notify ``user`` of a security event, in-app and by email.

    When ``background_tasks`` is provided both are queued to run after the
    response, off the request's session, and ``db`` is not touched. FastAPI
    drops the queue if the request fails, so no notice goes out for an action
    that did not happen. Without it (callers with no request context) both are
    written on ``db``, which the caller commits. Never raises — all failures
    are logged and swallowed.

    ``to_email`` overrides the recipient address. An email change passes the
    *previous* address: the account's current one is the address that was just
    put there, which is the last place a hijacked account's owner would look.
    """
    organization_id = str(user.organization_id)
    if send_email:
        to_email = to_email or getattr(user, "email", None)
    else:
        to_email = None

    if background_tasks is not None:
        background_tasks.add_task(
            deliver_security_notice,
            organization_id,
            str(user.id),
            to_email,
            subject,
            message,
            action_url,
        )
        return

    try:
        _record_in_app(
            db,
            organization_id,
            str(user.id),
            subject=subject,
            message=message,
            action_url=action_url,
        )
        await db.flush()
    except Exception as e:  # pragma: no cover - defensive
        logger.warning("Security in-app notification failed: {}", e)

    if not to_email:
        return

    try:
        if org is None:
            org_result = await db.execute(
                select(Organization).where(Organization.id == organization_id)
            )
            org = org_result.scalar_one_or_none()

        from app.services.email_service import EmailService, wrap_email_body

        html = wrap_email_body(org, subject, f"<p>{html_escape(message)}</p>")
        email_svc = EmailService(organization=org)
        await email_svc.send_email(
            to_emails=[to_email],
            subject=subject,
            html_body=html,
            db=db,
            template_type=SECURITY_CATEGORY,
        )
    except Exception as e:
        logger.warning("Security notification email failed: {}", e)
