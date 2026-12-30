"""Telling a member that their clearance to staff changed, and why.

Owner decision 2026-12-27: a member is never silently marked not cleared. So
this email is required (``EmailKind.STAFFING_CLEARANCE``), and it is written
here rather than as an editable email template, because a template can be
switched off.

The officer's note goes in the email and nowhere else: not in the subject,
which the message log keeps, not in the bell notice, and not in a log line. It
often holds medical detail.
"""

import html
from datetime import date
from typing import Any, List, Optional, Sequence

from loguru import logger
from sqlalchemy import ColumnElement, or_
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.models.notification import NotificationChannel, NotificationLog
from app.models.user import Organization, User
from app.services.clearance_policy import ClearanceActivity
from app.services.email_policy import (
    EmailKind,
    department_required_kinds,
    member_receives_email,
)
from app.services.staffing_clearance_service import Clearance, ClearanceReason

CATEGORY = "staffing_clearance"


def not_a_clearance_message(category: Any) -> ColumnElement[bool]:
    """The rows of a delivery log that are not clearance messages, given its
    category column. For a viewer who may not read a member's clearance
    history: being sent one says they were not cleared, and when."""
    return or_(category.is_(None), category != CATEGORY)


REASON_LABELS = {
    ClearanceReason.IN_TRAINING: "Still in training",
    ClearanceReason.ON_LEAVE: "On a leave of absence",
    ClearanceReason.OUT_OF_COMPLIANCE: "Out of compliance",
    ClearanceReason.OFFICER_DECISION: "An officer's decision",
}

_STOPPED_LABELS = {
    ClearanceActivity.EVENTS: "attend events other than training",
    ClearanceActivity.REIMBURSEMENTS: "ask for a reimbursement",
    ClearanceActivity.STORE_ORDERS: "place a store order",
}


def _means(stopped: Sequence[ClearanceActivity]) -> str:
    """What the member can and cannot do for now, as their department chose."""
    seats = ClearanceActivity.TRAINING_SEATS in stopped
    text = (
        "You can still sign in and sign up for classes. You cannot take a "
        "seat on a shift until an officer confirms you are cleared again."
        if seats
        else "You can still sign in, sign up for classes and ride in a "
        "training seat. You cannot take any other seat on a shift until an "
        "officer confirms you are cleared."
    )
    others = [
        label for activity, label in _STOPPED_LABELS.items() if activity in stopped
    ]
    if others:
        listed = (
            others[0]
            if len(others) == 1
            else f"{', '.join(others[:-1])} or {others[-1]}"
        )
        text += f" Until then you also cannot {listed}."
    return text


def _day(value: date) -> str:
    return value.strftime("%B %d, %Y")


def _paragraph(text: str) -> str:
    return f"<p>{html.escape(text)}</p>"


def _quoted(label: str, note: str) -> str:
    lines = "<br>".join(html.escape(line) for line in note.splitlines())
    return f"<p><strong>{html.escape(label)}</strong><br>{lines}</p>"


def still_held_sentences(
    clearance: Clearance, leave_end: Optional[date] = None
) -> List[str]:
    """What still stops the member, one line for each reason."""
    lines = []
    for reason in clearance.reasons:
        label = REASON_LABELS[reason]
        if reason is ClearanceReason.ON_LEAVE and leave_end:
            label = f"{label} until {_day(leave_end)}"
        lines.append(label)
    return lines


async def send_not_cleared(
    db: AsyncSession,
    member: User,
    officer_name: str,
    reason: ClearanceReason,
    note: str,
    released: Sequence[date],
    stopped: Sequence[ClearanceActivity],
) -> bool:
    """Tell the member they are not cleared. Returns whether the email went.

    ``stopped`` is what every reason an officer has to clear stops: another can
    stop the training seats this one alone would leave open. A leave is not
    among them, since it ends by itself.
    """
    parts = [
        _paragraph(f"{officer_name} marked you as not cleared to staff."),
        _quoted("Reason", REASON_LABELS[reason]),
        _quoted(f"What {officer_name} wrote", note),
        _paragraph(_means(stopped)),
    ]
    if released:
        days = ", ".join(_day(day) for day in released)
        parts.append(_paragraph(f"You were taken off your shifts on: {days}."))
    parts.append(
        _paragraph("If you think this is wrong, or need help fixing it, talk to them.")
    )
    return await _send(
        db,
        member,
        "You are not cleared to staff",
        "".join(parts),
        bell=(
            "An officer marked you as not cleared to staff. Your profile says "
            "why and what it means."
        ),
    )


async def send_resolved_meanwhile(
    db: AsyncSession,
    member: User,
    officer_name: str,
    reason: ClearanceReason,
    note: str,
    released: Sequence[date],
    clearance: Clearance,
    leave_end: Optional[date],
) -> bool:
    """Tell the member about a reason another officer resolved while their
    shifts were being given back. Their "You are cleared" email has gone, so
    this one, sent after it, must not say they are held. It still goes: some
    shifts may already be lost, and no change is silent. Returns whether the
    email went."""
    if not clearance.stops_crew_seat:
        outcome = "You can take shifts again."
    elif clearance.outside_leave.cleared:
        ends = f" on {_day(leave_end)}" if leave_end else ""
        outcome = f"You can take shifts again once your leave of absence ends{ends}."
    else:
        outcome = "Something else still holds you. Your profile says what."
    parts = [
        _paragraph(
            f"{officer_name} marked you as not cleared to staff, and it has "
            f"already been resolved. {outcome}"
        ),
        _quoted("Reason", REASON_LABELS[reason]),
        _quoted(f"What {officer_name} wrote", note),
    ]
    if released:
        days = ", ".join(_day(day) for day in released)
        parts.append(
            _paragraph(
                f"You were taken off your shifts on: {days}. They are not put "
                "back, so check the schedule."
            )
        )
    return await _send(
        db,
        member,
        "A reason you were not cleared to staff is resolved",
        "".join(parts),
        bell=(
            "An officer marked you as not cleared to staff, and it has already "
            f"been resolved. {outcome}"
        ),
    )


async def send_reason_ended(
    db: AsyncSession,
    member: User,
    officer_name: str,
    reason: ClearanceReason,
    note: Optional[str],
    clearance: Clearance,
    leave_end: Optional[date],
) -> bool:
    """Tell the member one reason has ended, and what still holds them if
    anything does. Returns whether the email went."""
    parts = []
    if clearance.cleared:
        subject = "You are cleared to staff"
        bell = "An officer confirmed that you are cleared to staff again."
        parts.append(
            _paragraph(
                f"{officer_name} confirmed that you are cleared to staff. You "
                "can sign up for shifts again. Shifts you were taken off are "
                "not put back, so check the schedule."
            )
        )
    else:
        subject = "You are still not cleared to staff"
        bell = (
            "An officer resolved one reason you are not cleared to staff, but "
            "something else still holds you. Your profile says what."
        )
        held = "".join(
            f"<li>{html.escape(line)}</li>"
            for line in still_held_sentences(clearance, leave_end)
        )
        parts.append(
            _paragraph(
                f"{officer_name} resolved this reason: {REASON_LABELS[reason]}. "
                "You are still not cleared to staff because of:"
            )
            + f"<ul>{held}</ul>"
        )
    if note:
        parts.append(_quoted(f"What {officer_name} wrote", note))
    return await _send(db, member, subject, "".join(parts), bell=bell)


async def _send(
    db: AsyncSession, member: User, subject: str, body: str, *, bell: str
) -> bool:
    """The bell notice, then the email. Never raises: the change is saved."""
    org_id = str(member.organization_id)
    member_id = str(member.id)
    to_email = member.email
    preferences = member.notification_preferences
    path = f"/members/{member_id}"
    try:
        db.add(
            NotificationLog(
                organization_id=org_id,
                recipient_id=member_id,
                channel=NotificationChannel.IN_APP,
                category=CATEGORY,
                subject=subject,
                message=bell,
                action_url=path,
                delivered=True,
            )
        )
        await db.commit()
    except Exception as exc:
        # The email still carries the news; a failed bell must not stop it.
        await db.rollback()
        logger.warning("Clearance bell notice failed for {}: {}", member_id, exc)

    if not to_email:
        return False
    try:
        from app.services.email_service import EmailService, wrap_email_body

        org = await db.get(Organization, org_id)
        if not member_receives_email(
            preferences, EmailKind.STAFFING_CLEARANCE, department_required_kinds(org)
        ):
            return False
        url = html.escape(f"{settings.FRONTEND_URL.rstrip('/')}{path}", quote=True)
        content = f'{body}<p><a href="{url}">Open your profile</a></p>'
        sent, _ = await EmailService(organization=org).send_email(
            to_emails=[to_email],
            subject=subject,
            html_body=wrap_email_body(org, subject, content),
            db=db,
            template_type=CATEGORY,
        )
        return sent > 0
    except Exception as exc:
        # The type only: a delivery error can quote the message it refused.
        logger.warning(
            "Clearance email failed for {}: {}", member_id, type(exc).__name__
        )
        return False
