"""Tell the quartermaster a member asked for gear, or is returning some.

A request used to wait on the inventory Overview until somebody looked, and
the button a member presses to "Notify quartermaster of return" notified
nobody.

Each notice goes out as a bell entry and an email, to the same people stock
alerts reach. Never SMS: a gear request is an administrative notice (CLAUDE.md
pitfall #18). The whole notice is behind the ``inventory_request_submitted``
notification rule, which is on unless a department switches it off.
"""

import html
from typing import Any, Dict, List, Optional, Tuple, Type, Union

from loguru import logger
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.models.inventory import EquipmentRequest, RequestPriority, ReturnRequest
from app.models.notification import NotificationTrigger
from app.models.user import Organization, User
from app.services.email_policy import (
    EmailKind,
    department_required_kinds,
    member_receives_email,
)
from app.services.email_theme import fact, facts
from app.services.inventory_service import _size_label
from app.services.notification_rules import NotificationRuleResolver
from app.services.officer_alert_copies import add_in_app_copies

GEAR_REQUESTS_PATH = "/inventory/admin/requests"
RETURN_REQUESTS_PATH = "/inventory/admin/returns"

# The words the member chose from on the request form.
_DURATION_LABELS = {"temporary": "Temporary use", "ongoing": "Ongoing use"}

InventoryRequest = Union[EquipmentRequest, ReturnRequest]


def _one_line(text: str) -> str:
    # A subject is a header; a line break in an item name would end it early.
    return " ".join((text or "").split())


def _display_name(user: User) -> str:
    return user.display_name or user.username or ""


def _value(member: Any) -> str:
    return str(getattr(member, "value", member) or "")


def _notice(
    *,
    label: str,
    member_name: str,
    item_name: str,
    message: str,
    next_step: str,
    rows: List[Tuple[str, str]],
    path: str,
) -> Dict[str, Any]:
    return {
        "subject": f"New {label} from {_one_line(member_name)}: {_one_line(item_name)}",
        "message": message,
        "path": path,
        "email_context": {
            "member_name": _one_line(member_name),
            "request_label": label,
            "item_name": _one_line(item_name),
            "request_message": message,
            "next_step": next_step,
            # Inserted raw by the template, so every value is escaped here.
            "details_html": (
                facts([[fact(html.escape(k), html.escape(v))] for k, v in rows])
                if rows
                else ""
            ),
            "details_text": "\n".join(f"{k}: {v}" for k, v in rows),
            "requests_url": f"{settings.FRONTEND_URL.rstrip('/')}{path}",
        },
    }


def build_gear_request_notice(
    req: EquipmentRequest, member_name: str
) -> Dict[str, Any]:
    """What the bell and the email say about a new gear request.

    A reason is mentioned but never quoted: it is free text a member may use
    to explain an injury or a medical need, and an email leaves the system.
    """
    rows: List[Tuple[str, str]] = []
    if req.requested_size:
        rows.append(("Size", _size_label(req.requested_size)))
    if (req.quantity or 1) > 1:
        rows.append(("Quantity", str(req.quantity)))
    if req.requested_duration in _DURATION_LABELS:
        rows.append(("Needed for", _DURATION_LABELS[req.requested_duration]))
    priority = _value(req.priority)
    if priority and priority != RequestPriority.NORMAL.value:
        rows.append(("Priority", priority.capitalize()))

    message = f"{member_name} asked for {req.item_name}."
    if (req.reason or "").strip():
        message += " They gave a reason, which is on the request."
    return _notice(
        label="gear request",
        member_name=member_name,
        item_name=req.item_name,
        message=message,
        next_step="Approve or deny it under Gear Requests.",
        rows=rows,
        path=GEAR_REQUESTS_PATH,
    )


def build_return_notice(req: ReturnRequest, member_name: str) -> Dict[str, Any]:
    """What the bell and the email say about a new return notice.

    The member's note is mentioned but not quoted, for the same reason.
    """
    rows: List[Tuple[str, str]] = []
    if (req.quantity_returning or 1) > 1:
        rows.append(("Quantity", str(req.quantity_returning)))
    condition = _value(req.reported_condition)
    if condition:
        rows.append(
            ("Condition the member reported", condition.replace("_", " ").capitalize())
        )

    message = f"{member_name} is bringing back {req.item_name}."
    if (req.member_notes or "").strip():
        message += " They left a note, which is on the return."
    return _notice(
        label="return notice",
        member_name=member_name,
        item_name=req.item_name,
        message=message,
        next_step="Record it under Return Requests once you have the item.",
        rows=rows,
        path=RETURN_REQUESTS_PATH,
    )


async def send_gear_request_submitted(organization_id: str, request_id: str) -> None:
    """Background task: tell the quartermaster about a new gear request."""
    await _send(EquipmentRequest, organization_id, request_id)


async def send_return_notice_submitted(organization_id: str, request_id: str) -> None:
    """Background task: tell the quartermaster gear is coming back."""
    await _send(ReturnRequest, organization_id, request_id)


async def _send(
    model: Type[InventoryRequest], organization_id: str, request_id: str
) -> None:
    """Runs on its own session after the response has gone, so nothing here can
    fail or slow the member's request; it never raises."""
    from app.core.database import database_manager

    try:
        async for session in database_manager.get_session():
            await _deliver(session, model, str(organization_id), str(request_id))
    except Exception as exc:
        # The type, not the text: a driver or transport failure's text can
        # carry a recipient's email address (pitfall #33).
        logger.warning(
            "New inventory request notification failed for {}: {}",
            request_id,
            type(exc).__name__,
        )


async def _deliver(
    session: AsyncSession,
    model: Type[InventoryRequest],
    organization_id: str,
    request_id: str,
) -> None:
    # Imported here: scheduled_tasks imports most of the service layer.
    from app.services.scheduled_tasks import _stock_alert_recipients

    if not await NotificationRuleResolver(session).is_enabled(
        organization_id, NotificationTrigger.INVENTORY_REQUEST_SUBMITTED
    ):
        return

    req: Optional[InventoryRequest]
    if model is EquipmentRequest:
        req = await session.scalar(
            select(EquipmentRequest).where(
                EquipmentRequest.id == request_id,
                EquipmentRequest.organization_id == organization_id,
            )
        )
    else:
        req = await session.scalar(
            select(ReturnRequest).where(
                ReturnRequest.id == request_id,
                ReturnRequest.organization_id == organization_id,
            )
        )
    if req is None:
        return
    requester = (
        await session.execute(
            select(User).where(
                User.id == str(req.requester_id),
                User.organization_id == organization_id,
            )
        )
    ).scalar_one_or_none()
    if requester is None:
        return

    member_name = _display_name(requester)
    notice = (
        build_gear_request_notice(req, member_name)
        if isinstance(req, EquipmentRequest)
        else build_return_notice(req, member_name)
    )

    # A quartermaster who files their own request already knows about it.
    recipients = [
        user
        for user in await _stock_alert_recipients(session, organization_id)
        if str(user.id) != str(requester.id)
    ]
    if not recipients:
        return

    org = await session.get(Organization, organization_id)
    required = department_required_kinds(org)
    # Plain values, read before the bell entries are written: a rollback
    # there expires every loaded row.
    recipient_ids = [str(user.id) for user in recipients]
    addressees = [
        (user.email, _display_name(user))
        for user in recipients
        if user.email
        and member_receives_email(
            user.notification_preferences, EmailKind.INVENTORY_DUTIES, required
        )
    ]

    try:
        await add_in_app_copies(
            session,
            organization_id=organization_id,
            recipient_ids=recipient_ids,
            category="inventory",
            subject=notice["subject"],
            message=notice["message"],
            action_url=notice["path"],
        )
        await session.commit()
    except Exception as exc:
        # The email still carries the notice.
        await session.rollback()
        logger.warning(
            "New inventory request bell entries failed for {}: {}",
            request_id,
            type(exc).__name__,
        )
        if org is not None:
            await session.refresh(org)

    for email, name in addressees:
        await _email(session, org, organization_id, email, name, notice)


async def _email(
    session: AsyncSession,
    org: Optional[Organization],
    organization_id: str,
    to_email: str,
    recipient_name: str,
    notice: Dict[str, Any],
) -> None:
    from app.services.email_service import EmailService

    try:
        await EmailService(organization=org).send_inventory_request_submitted_email(
            to_email=to_email,
            context={**notice["email_context"], "recipient_name": recipient_name},
            db=session,
            organization_id=organization_id,
        )
    except Exception as exc:
        # One refused address must not keep the notice from the others. The
        # type, not the text: a transport failure's text can be the address
        # itself (pitfall #33).
        logger.warning(
            "New inventory request email failed for org {}: {}",
            organization_id,
            type(exc).__name__,
        )
