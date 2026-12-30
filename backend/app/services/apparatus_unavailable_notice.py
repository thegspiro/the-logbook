"""Tell the schedulers when a rig with upcoming shifts goes out of service."""

import html
from datetime import datetime, timedelta, timezone
from typing import Optional

from sqlalchemy import or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.config import settings
from app.models.apparatus import Apparatus, ApparatusStatus
from app.models.training import Shift
from app.models.user import ACTIVE_ACCOUNT_STATUSES, Organization, User
from app.services.email_policy import (
    EmailKind,
    department_required_kinds,
    member_receives_email,
)
from app.services.officer_alert_copies import add_in_app_copies
from app.utils.org_timezone import format_in_org_timezone

NOTICE_WINDOW = timedelta(days=14)
# After one notice about a rig, the next waits this long, so flipping its status
# back and forth cannot flood the schedulers. The last they heard is that the
# rig is down, which is what the held-back notice would have said.
NOTICE_COOLDOWN = timedelta(minutes=30)
# Shifts listed in one message; the rest is summarised as a count.
SHIFT_LIST_LIMIT = 20
_CATEGORY = "apparatus_unavailable"


def went_unavailable(previous: Optional[ApparatusStatus], new: ApparatusStatus) -> bool:
    """Whether this change is the one that took the rig out of service.

    A move between two unavailable statuses, and saving the same one again,
    are not: the schedulers were told when it first went down.
    """
    return new.is_available is False and (previous is None or previous.is_available)


async def _claim_notice(
    db: AsyncSession, organization_id: str, apparatus_id: str, now: datetime
) -> bool:
    """Start the rig's cool-down, or report that one is still running.

    One conditional UPDATE rather than a read and a write: two status changes
    can have their notices running at once, and only one may send. A claim that
    is refused leaves the stored time alone, so the wait is measured from the
    last notice sent and not from the last attempt.
    """
    result = await db.execute(
        update(Apparatus)
        .where(
            Apparatus.id == str(apparatus_id),
            Apparatus.organization_id == str(organization_id),
            or_(
                Apparatus.unavailable_notice_sent_at.is_(None),
                Apparatus.unavailable_notice_sent_at <= now - NOTICE_COOLDOWN,
            ),
        )
        .values(unavailable_notice_sent_at=now)
        .execution_options(synchronize_session=False)
    )
    # An UPDATE answers with a CursorResult; the rows it changed decide.
    return bool(getattr(result, "rowcount", 0))


async def notify_schedulers_rig_unavailable(
    db: AsyncSession,
    organization_id: str,
    apparatus: Apparatus,
    status: ApparatusStatus,
) -> int:
    """Send the notice for a rig that has just gone unavailable.

    Returns the number of schedulers notified, 0 when the rig has no shift in
    the window or schedulers were told about it within NOTICE_COOLDOWN. Commits, so call it only after the status change is committed.
    Email only, with an in-app copy; no SMS (Pitfall #18).
    """
    # Imported here: app.api.dependencies imports services of its own.
    from app.api.dependencies import duty_holders
    from app.services.email_service import EmailService, wrap_email_body

    now = datetime.now(timezone.utc)
    shifts = (
        await db.execute(
            select(Shift.id, Shift.start_time)
            .where(Shift.organization_id == str(organization_id))
            .where(Shift.apparatus_id == str(apparatus.id))
            .where(Shift.start_time >= now)
            .where(Shift.start_time < now + NOTICE_WINDOW)
            .where(Shift.cancelled_at.is_(None))
            .order_by(Shift.start_time, Shift.id)
        )
    ).all()
    if not shifts:
        return 0

    org = await db.get(Organization, str(organization_id))
    if org is None:
        return 0
    users = (
        await db.execute(
            select(User)
            .where(User.organization_id == str(organization_id))
            .where(User.status.in_(ACTIVE_ACCOUNT_STATUSES))
            .where(User.deleted_at.is_(None))
            .options(selectinload(User.roles))
        )
    ).scalars()
    schedulers = duty_holders(users, "scheduling.manage")
    if not schedulers:
        return 0
    # Claimed in the transaction that writes the bell entries, so a notice that
    # fails before it is recorded does not hold back the next one.
    if not await _claim_notice(db, organization_id, apparatus.id, now):
        await db.commit()
        return 0

    count = len(shifts)
    subject = (
        f"{apparatus.unit_number} is {status.name}: {count} "
        f"shift{'s' if count != 1 else ''} in the next 14 days"
    )
    summary = (
        f"{apparatus.unit_number} is now {status.name} and cannot respond to "
        "calls. These shifts are scheduled on it:"
    )
    shown = [
        (
            format_in_org_timezone(start, org, "%b %d, %Y at %I:%M %p"),
            f"/scheduling?shift={shift_id}",
        )
        for shift_id, start in shifts[:SHIFT_LIST_LIMIT]
    ]
    more = count - len(shown)
    lines = "\n".join(f"{when}: {settings.FRONTEND_URL}{path}" for when, path in shown)
    if more:
        lines += f"\n…and {more} more"

    await add_in_app_copies(
        db,
        organization_id=str(organization_id),
        recipient_ids=[str(u.id) for u in schedulers],
        category=_CATEGORY,
        subject=subject,
        message=summary + "\n\n" + "\n".join(when for when, _ in shown)
        # A bell entry holds one link, so it opens the soonest shift.
        + (f"\n…and {more} more" if more else ""),
        action_url=shown[0][1],
    )
    # Committed before sending: a failed send leaves the bell entry, and
    # nothing resends, because the rig is already unavailable.
    await db.commit()

    required = department_required_kinds(org)
    emails = [
        u.email
        for u in schedulers
        if u.email
        and member_receives_email(
            u.notification_preferences, EmailKind.SCHEDULING_DUTIES, required
        )
    ]
    if emails:
        items = "".join(
            f'<li><a href="{html.escape(settings.FRONTEND_URL + path)}">'
            f"{html.escape(when)}</a></li>"
            for when, path in shown
        )
        more_html = f"<p>…and {more} more.</p>" if more else ""
        html_body = wrap_email_body(
            org,
            "Apparatus out of service",
            f"<p>{html.escape(summary)}</p><ul>{items}</ul>{more_html}",
        )
        text_body = f"{summary}\n\n{lines}\n"
        email_service = EmailService(organization=org)
        # One message per scheduler: a shared To line would show every
        # scheduler's address to the others.
        for address in emails:
            await email_service.send_email(
                to_emails=[address],
                subject=subject,
                html_body=html_body,
                text_body=text_body,
                db=db,
                template_type=_CATEGORY,
            )
        # The message-history rows the sends above wrote.
        await db.commit()
    return len(schedulers)
