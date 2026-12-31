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
from dataclasses import dataclass
from datetime import date
from typing import Any, List, Mapping, Optional, Sequence

from loguru import logger
from sqlalchemy import ColumnElement, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.models.notification import NotificationChannel, NotificationLog
from app.models.staffing_hold import StaffingHold
from app.models.training import TrainingProgram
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
        "seat on a shift until you are cleared."
        if seats
        else "You can still sign in, sign up for classes and ride in a "
        "training seat. You cannot take any other seat on a shift until you "
        "are cleared."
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
    lapse: Optional[str] = None,
    *,
    returned: bool = False,
) -> bool:
    """Tell the member they are not cleared. Returns whether the email went.

    ``returned`` is for a member an officer has just brought back from Retired,
    who starts this way.

    ``stopped`` is what every reason an officer has to clear stops: another can
    stop the training seats this one alone would leave open. A leave is not
    among them, since it ends by itself.
    """
    parts = [
        _paragraph(
            f"{officer_name} brought you back from Retired. You start not "
            "cleared to staff."
            if returned
            else f"{officer_name} marked you as not cleared to staff."
        ),
        _quoted("Reason", REASON_LABELS[reason]),
        *([_quoted("What lapsed or is not met", lapse)] if lapse else []),
        *(
            [
                (
                    _paragraph(note)
                    if returned
                    else _quoted(f"What {officer_name} wrote", note)
                )
            ]
            if note
            else []
        ),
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


async def send_retired(
    db: AsyncSession, member: User, officer_name: str, released: Sequence[date]
) -> bool:
    """Tell a Life member they were marked Retired, and what it changes."""
    parts = [
        _paragraph(
            f"{officer_name} marked you as Retired. You are still a Life member "
            "and can still sign in."
        ),
        _paragraph(
            "You will keep getting meeting notices and announcements, and "
            "ballots where your department lets retired members vote. You no "
            "longer take shifts, and you will not get training or compliance "
            "reminders."
        ),
    ]
    if released:
        days = ", ".join(_day(day) for day in released)
        parts.append(_paragraph(f"You were taken off your shifts on: {days}."))
    parts.append(
        _paragraph(
            "If you think this is wrong, or want to come back, talk to an officer."
        )
    )
    return await _send(
        db,
        member,
        "You are now marked as Retired",
        "".join(parts),
        bell="An officer marked you as Retired. You are still a Life member.",
    )


async def send_returned(db: AsyncSession, member: User, officer_name: str) -> bool:
    """Tell a member who does not staff that they are back from Retired."""
    return await _send(
        db,
        member,
        "You are no longer marked as Retired",
        _paragraph(
            f"{officer_name} brought you back from Retired. The department's "
            "training and compliance requirements apply to you again."
        ),
        bell="An officer brought you back from Retired.",
    )


async def send_starts_not_cleared(
    db: AsyncSession, member: User, clearance: Clearance
) -> bool:
    """Tell a new probationary member they start not cleared, and why. Returns
    whether the email went."""
    # A chosen program that was deleted or deactivated stays in the setting,
    # and a new member cannot take it.
    program = await db.scalar(
        select(TrainingProgram.id)
        .where(
            TrainingProgram.organization_id == str(member.organization_id),
            TrainingProgram.id.in_(clearance.policy.clearing_program_ids),
            TrainingProgram.active.is_(True),
        )
        .limit(1)
    )
    finish = (
        "Completing the training program your department chose for this clears "
        "you by itself, and an officer can also clear you."
        if program is not None
        else "An officer clears you when your training is complete."
    )
    return await _send(
        db,
        member,
        "You are not cleared to staff yet",
        _paragraph(
            "New probationary members of your department start not cleared to "
            "staff until their training is complete."
        )
        + _paragraph(_means(clearance.stopped_activities))
        + _paragraph(finish),
        bell=(
            "You are not cleared to staff until your training is complete. "
            "Your profile says what it means."
        ),
    )


async def send_training_finished(
    db: AsyncSession,
    member: User,
    program_name: str,
    clearance: Clearance,
    leave_end: Optional[date],
) -> bool:
    """Tell a member that finishing a program ended "still in training", and
    what still holds them if anything does. Returns whether the email went."""
    done = _paragraph(f"You completed {program_name}, so your training is done.")
    if not clearance.cleared:
        held = "".join(
            f"<li>{html.escape(line)}</li>"
            for line in still_held_sentences(clearance, leave_end)
        )
        return await _send(
            db,
            member,
            "You are still not cleared to staff",
            done
            + _paragraph("You are still not cleared to staff because of:")
            + f"<ul>{held}</ul>",
            bell=(
                "Your training is done, but something else still keeps you from "
                "being cleared to staff. Your profile says what."
            ),
        )
    return await _send(
        db,
        member,
        "You are cleared to staff",
        done
        + _paragraph(
            "You are now cleared to staff and can sign up for shifts in the "
            "positions you are qualified for."
        ),
        bell="Your training is done and you are cleared to staff.",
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
    lapse: Optional[str] = None,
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
        *([_quoted("What lapsed or is not met", lapse)] if lapse else []),
        *([_quoted(f"What {officer_name} wrote", note)] if note else []),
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


@dataclass(frozen=True)
class ToldLapse:
    """One lapse as a warning names it."""

    label: str
    lapsed: bool
    #: The last day it is, or was, good.
    good_through: Optional[date]
    #: The last day before an officer may be asked. None while undated.
    until: Optional[date]


def _lapse_line(lapse: ToldLapse) -> str:
    if lapse.lapsed:
        when = (
            f" (good through {_day(lapse.good_through)})" if lapse.good_through else ""
        )
        text = f"{lapse.label}: this has lapsed or is not met{when}."
    elif lapse.good_through:
        text = f"{lapse.label}: good through {_day(lapse.good_through)}."
    else:
        text = f"{lapse.label}. You are close to that limit."
    if lapse.until:
        text += (
            f" After {_day(lapse.until)} an officer can mark you not cleared "
            "to staff because of it."
        )
    return text


async def send_lapse_warning(
    db: AsyncSession, member: User, lapses: Sequence[ToldLapse]
) -> bool:
    """Warn the member before anything is proposed. Returns whether it went,
    which is what starts their notice."""
    lines = "".join(f"<li>{html.escape(_lapse_line(lapse))}</li>" for lapse in lapses)
    body = (
        _paragraph("Your department needs these to be current for you to staff shifts:")
        + f"<ul>{lines}</ul>"
        + _paragraph(
            "Nothing has changed yet. You are warned now so that you have time "
            "to fix it. Not cleared to staff means you cannot take a crew seat, "
            "and you would be taken off the shifts you already hold."
        )
        + _paragraph(
            "If you have already taken care of this, ask an officer to check "
            "that it was recorded."
        )
    )
    return await _send(
        db,
        member,
        "Something you need to staff shifts is lapsing",
        body,
        bell=(
            "Something you need to staff shifts has lapsed or soon will. Your "
            "email says what and by when."
        ),
        bell_needs_email=True,
    )


async def send_lapse_fixed(
    db: AsyncSession,
    member: User,
    fixed: Sequence[str],
    still: Sequence[StaffingHold],
) -> bool:
    """Tell the member what they fixed was seen, and what still holds them."""
    done = _paragraph("This is now taken care of: " + "; ".join(fixed) + ".")
    if still:
        left = "".join(
            "<li>"
            + html.escape(
                hold.label or REASON_LABELS[ClearanceReason(hold.reason.value)]
            )
            + (
                " (fixed, and waiting for an officer to confirm)"
                if hold.fixed_at is not None
                else ""
            )
            + "</li>"
            for hold in still
        )
        return await _send(
            db,
            member,
            "You are still not cleared to staff",
            done
            + _paragraph("You are still not cleared to staff because of:")
            + f"<ul>{left}</ul>",
            bell=(
                "One reason you are not cleared to staff is taken care of, but "
                "something else still holds you. Your profile says what."
            ),
        )
    return await _send(
        db,
        member,
        "You are cleared to staff",
        done
        + _paragraph(
            "Nothing else holds you, so you are cleared to staff and can sign "
            "up for shifts again. Shifts you were taken off are not put back, "
            "so check the schedule."
        ),
        bell="You are cleared to staff again.",
    )


async def send_waiting_for_officer(
    db: AsyncSession,
    officer: User,
    to_decide: Sequence[str],
    to_clear: Sequence[str],
) -> bool:
    """Tell an officer who is waiting for them. Names only: what lapsed can be
    medical, and an inbox is not where to disclose it."""
    parts = []
    for intro, names in (
        (
            "These members were warned, and their grace period has passed. "
            "Decide whether each should be marked not cleared to staff:",
            to_decide,
        ),
        (
            "These members have fixed everything that held them. Confirm that "
            "each is cleared to staff again:",
            to_clear,
        ),
    ):
        if names:
            items = "".join(f"<li>{html.escape(name)}</li>" for name in names)
            parts.append(_paragraph(intro) + f"<ul>{items}</ul>")
    return await _send(
        db,
        officer,
        "Members waiting for you to confirm their clearance to staff",
        "".join(parts),
        bell="Members are waiting for you to confirm their clearance to staff.",
        kind=EmailKind.MEMBERSHIP_ADMIN,
        path="/members/admin/clearance",
        link="Open the list",
    )


async def _send(
    db: AsyncSession,
    member: User,
    subject: str,
    body: str,
    *,
    bell: str,
    kind: EmailKind = EmailKind.STAFFING_CLEARANCE,
    path: Optional[str] = None,
    link: str = "Open your profile",
    bell_needs_email: bool = False,
) -> bool:
    """The bell notice, then the email. Never raises: the change is saved.

    ``bell_needs_email`` is for a message that is tried again tomorrow when the
    email fails, so the bell is not rung once a day until it gets through.
    """
    path = path or f"/members/{member.id}"
    # Read first: a failed bell rolls back, which expires the member.
    to = _Recipient(
        str(member.organization_id),
        str(member.id),
        member.email,
        member.notification_preferences,
    )
    if bell_needs_email:
        sent = await _email(db, to, subject, body, kind, path, link)
        if sent:
            await _bell(db, to, subject, bell, path)
        return sent
    await _bell(db, to, subject, bell, path)
    return await _email(db, to, subject, body, kind, path, link)


@dataclass(frozen=True)
class _Recipient:
    org_id: str
    member_id: str
    email: Optional[str]
    preferences: Optional[Mapping[str, Any]]


async def _bell(
    db: AsyncSession, to: _Recipient, subject: str, message: str, path: str
) -> None:
    try:
        db.add(
            NotificationLog(
                organization_id=to.org_id,
                recipient_id=to.member_id,
                channel=NotificationChannel.IN_APP,
                category=CATEGORY,
                subject=subject,
                message=message,
                action_url=path,
                delivered=True,
            )
        )
        await db.commit()
    except Exception as exc:
        # The email still carries the news; a failed bell must not stop it.
        await db.rollback()
        logger.warning("Clearance bell notice failed for {}: {}", to.member_id, exc)


async def _email(
    db: AsyncSession,
    to: _Recipient,
    subject: str,
    body: str,
    kind: EmailKind,
    path: str,
    link: str,
) -> bool:
    if not to.email:
        return False
    try:
        from app.services.email_service import EmailService, wrap_email_body

        org = await db.get(Organization, to.org_id)
        if not member_receives_email(
            to.preferences, kind, department_required_kinds(org)
        ):
            return False
        url = html.escape(f"{settings.FRONTEND_URL.rstrip('/')}{path}", quote=True)
        content = f'{body}<p><a href="{url}">{link}</a></p>'
        sent, _ = await EmailService(organization=org).send_email(
            to_emails=[to.email],
            subject=subject,
            html_body=wrap_email_body(org, subject, content),
            db=db,
            template_type=CATEGORY,
        )
        return sent > 0
    except Exception as exc:
        # The type only: a delivery error can quote the message it refused.
        logger.warning(
            "Clearance email failed for {}: {}", to.member_id, type(exc).__name__
        )
        return False
