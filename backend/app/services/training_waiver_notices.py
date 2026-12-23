"""Tell a member an officer granted, changed or ended their training waiver.

Owner decision, 2026-11-30: a waiver excuses months or sessions from the
member's training requirements, so it changes their standing the way an edit
to their record does, and they are told in the app and by email. The email
goes under ``EmailKind.TRAINING_RECORD_CHANGES``, which is required: it
changes the member's official training record (CLAUDE.md pitfall #18).

**Never the reason or the waiver's type.** The reason is often medical and is
encrypted at rest; the type ("medical", "military") can say as much. The
notice carries the dates and which requirements, as the leave notice carries
the leave's dates and not its reason or type.

**Safe to run twice (pitfall #36).** The endpoint decides the notice from the
waiver before and after each request, so a repeated PATCH that changes
nothing, or a second DELETE of a waiver already ended, sends nothing.

A waiver a leave of absence created is not edited here (it follows its leave,
and the leave sends its own notice), and an officer acting on their own waiver
is not told about it, as with leave and training records.
"""

from datetime import date
from typing import Any, Dict, List, Mapping, Optional, Sequence

from loguru import logger
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.utils import generate_uuid
from app.models.notification import NotificationChannel, NotificationLog
from app.models.training import TrainingRequirement, TrainingWaiver
from app.models.user import User
from app.services.email_policy import EmailKind

GRANTED = "granted"
CHANGED = "changed"
ENDED = "ended"

NOTICE_CATEGORY = "training_waiver_update"
MY_TRAINING_PATH = "/training/my-training"

# The fields whose change the member is told about. The reason is not one:
# it may be medical, and a change to it alone is not a change to what is
# excused.
NOTICE_FIELDS = ("start_date", "end_date", "requirement_ids", "active")


def snapshot(waiver: TrainingWaiver) -> Dict[str, Any]:
    """The values of *waiver* a notice is decided on, to compare after an edit."""
    ids = waiver.requirement_ids
    return {
        "start_date": waiver.start_date,
        "end_date": waiver.end_date,
        "requirement_ids": None if ids is None else sorted(str(i) for i in ids),
        "active": bool(waiver.active),
    }


def notice_kind(
    before: Optional[Mapping[str, Any]], after: Mapping[str, Any]
) -> Optional[str]:
    """Which notice a change from *before* to *after* calls for, if any.

    ``before`` is ``None`` for a waiver just created. A waiver that was and
    stays inactive excuses nothing, so editing it says nothing.
    """
    if before is None:
        return GRANTED if after.get("active") else None
    was_active, is_active = bool(before.get("active")), bool(after.get("active"))
    if was_active and not is_active:
        return ENDED
    if not was_active:
        return GRANTED if is_active else None
    if any(before.get(f) != after.get(f) for f in NOTICE_FIELDS):
        return CHANGED
    return None


def _date(value: date) -> str:
    # The format every other email date uses.
    return f"{value:%B} {value.day}, {value.year}"


def notice_sentences(
    kind: str,
    officer_name: str,
    start: date,
    end: Optional[date],
    requirement_names: Optional[Sequence[str]],
) -> List[str]:
    """The notice's plain words, the same in the app and the email."""
    action = {
        GRANTED: "granted you a training waiver",
        CHANGED: "changed your training waiver",
        ENDED: "ended your training waiver",
    }
    if kind not in action:
        raise ValueError(f"Unknown training waiver notice: {kind}")
    if requirement_names is None:
        covers = "all of your training requirements"
    elif requirement_names:
        covers = ", ".join(requirement_names)
    else:
        # Every requirement it named has since been deleted: say so rather
        # than leave a blank where the names go.
        covers = "training requirements that have since been removed"
    span = (
        f"from {_date(start)} to {_date(end)}"
        if end
        else f"from {_date(start)}, with no end date"
    )
    if kind == ENDED:
        return [
            f"{officer_name} {action[kind]}.",
            f"It covered {covers}, {span}. Those requirements now apply in "
            "full for the time it covered.",
        ]
    return [
        f"{officer_name} {action[kind]}.",
        f"It covers {covers}, {span}. Your training requirements are reduced "
        "for that time; training you complete still counts.",
    ]


def _display_name(user: Optional[User], fallback: str) -> str:
    if user is None:
        return fallback
    return user.display_name or user.username or fallback


async def _requirement_names(
    session: AsyncSession, organization_id: str, ids: Optional[Sequence[str]]
) -> Optional[List[str]]:
    """The names of the waiver's requirements, None for "every requirement".

    A requirement since deleted is left out rather than named by its id.
    """
    if ids is None:
        return None
    rows = (
        await session.execute(
            select(TrainingRequirement.id, TrainingRequirement.name).where(
                TrainingRequirement.organization_id == organization_id,
                TrainingRequirement.id.in_([str(i) for i in ids]),
            )
        )
    ).all()
    names = {str(rid): name for rid, name in rows}
    return [names[str(i)] for i in ids if str(i) in names]


async def send_training_waiver_notice(
    organization_id: str, waiver_id: str, officer_id: str, kind: str
) -> None:
    """Background task: tell the waiver's member what an officer did to it.

    Runs on its own session after the response has gone, so nothing here can
    fail or slow the officer's action; it never raises. The waiver is re-read
    so the notice reflects what was committed.
    """
    from app.core.database import database_manager

    try:
        async for session in database_manager.get_session():
            await deliver_training_waiver_notice(
                session, str(organization_id), str(waiver_id), str(officer_id), kind
            )
    except Exception:  # pragma: no cover - defensive
        # Ids only (pitfall #33); the traceback names what failed.
        logger.exception(
            "Training waiver notice failed: waiver {} ({}), org {}, officer {}",
            waiver_id,
            kind,
            organization_id,
            officer_id,
        )


async def deliver_training_waiver_notice(
    session: AsyncSession,
    organization_id: str,
    waiver_id: str,
    officer_id: str,
    kind: str,
) -> bool:
    """Write the in-app notice and send the email. Returns whether the member
    was told (``False`` for an officer's own waiver or a departed member).
    Commits the in-app row itself, before the email, so a failed send cannot
    take the notice back with it."""
    waiver = (
        await session.execute(
            select(TrainingWaiver).where(
                TrainingWaiver.id == waiver_id,
                TrainingWaiver.organization_id == organization_id,
            )
        )
    ).scalar_one_or_none()
    if waiver is None or str(waiver.user_id) == str(officer_id):
        return False
    member = (
        await session.execute(
            select(User).where(
                User.id == str(waiver.user_id),
                User.organization_id == organization_id,
                User.is_active,
            )
        )
    ).scalar_one_or_none()
    if member is None:
        return False
    officer = (
        await session.execute(
            select(User).where(
                User.id == str(officer_id), User.organization_id == organization_id
            )
        )
    ).scalar_one_or_none()
    sentences = notice_sentences(
        kind,
        _display_name(officer, "A department officer"),
        waiver.start_date,
        waiver.end_date,
        await _requirement_names(session, organization_id, waiver.requirement_ids),
    )
    subject = f"Training waiver {kind}"
    session.add(
        NotificationLog(
            id=generate_uuid(),
            organization_id=organization_id,
            recipient_id=str(member.id),
            channel=NotificationChannel.IN_APP,
            category=NOTICE_CATEGORY,
            subject=subject,
            message=" ".join(sentences),
            action_url=MY_TRAINING_PATH,
            notification_metadata={"training_waiver_id": str(waiver.id)},
            delivered=True,
        )
    )
    await session.commit()
    try:
        from app.services.attendance_waiver_service import send_waiver_email

        await send_waiver_email(
            session,
            organization_id,
            [member],
            EmailKind.TRAINING_RECORD_CHANGES,
            subject,
            sentences,
            MY_TRAINING_PATH,
            "View My Training",
            heading="Training Waiver",
        )
    except Exception:
        logger.exception(
            "Training waiver notice email failed: waiver {} ({}), member {}",
            waiver_id,
            kind,
            member.id,
        )
    return True
