"""The daily email to the IT Manager about records that differ between the other
application and The Logbook.

Sent only while something waits for a decision, at most once a day, and never
for a department whose connection is off. The bell carries the same notice.
"""

import html
from datetime import datetime, timezone
from typing import Any

from loguru import logger
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings as app_settings
from app.models.integration import Integration
from app.models.outside_database import (
    OutsideConflict,
    OutsideConflictReason,
    OutsideDatabasePull,
    OutsideEventLink,
    OutsideEventLinkStatus,
    OutsidePullKind,
)
from app.models.user import Organization
from app.services.email_policy import (
    EmailKind,
    department_required_kinds,
    recipients_for,
)
from app.services.email_service import EmailService, wrap_email_body
from app.services.email_theme import ACCENT_AMBER, action
from app.services.integration_services.outside_database import MYSQL_DATABASE_TYPE
from app.services.officer_alert_copies import add_in_app_copies
from app.services.outside_conflict_service import OPEN, OutsideConflictService
from app.services.outside_hours_mapping import DESCRIPTION
from app.services.outside_hours_service import OutsideHoursService
from app.services.security_weekly_report import it_managers
from app.utils.org_timezone import org_today

PAGE = "/integrations/mysql-database"
ROWS_SHOWN = 50


def _counted(count: int, noun: str) -> str:
    return f"{count} {noun}{'' if count == 1 else 's'}"


def _values(values: dict[str, str]) -> str:
    """A description is free text that may name a patient, so it is left for
    the page."""
    return html.escape(
        ", ".join(
            "another description" if k == DESCRIPTION else f"{k}: {v or 'blank'}"
            for k, v in values.items()
        )
    )


def _row(item: dict[str, Any]) -> str:
    on = f", {item['on_date']:%b} {item['on_date'].day}" if item["on_date"] else ""
    what = f"<strong>{html.escape(item['person'])}</strong>, {html.escape(item['title'])}{on}"
    ours = _values(item["ours"])
    if item["reason"] == OutsideConflictReason.GONE.value:
        return f"<li>{what}<br>No longer there. The Logbook has {ours}.</li>"
    return f"<li>{what}<br>There: {_values(item['theirs'])}. Here: {ours}.</li>"


async def _connected(db: AsyncSession, org_id: str) -> bool:
    found = await db.execute(
        select(Integration.id).where(
            Integration.organization_id == org_id,
            Integration.integration_type == MYSQL_DATABASE_TYPE,
            Integration.enabled.is_(True),
            Integration.status == "connected",
        )
    )
    return found.first() is not None


async def _also_waiting(db: AsyncSession, org_id: str) -> list[str]:
    """Other decisions on the same page, worth a line while writing anyway."""
    lines = []
    undecided = (
        await db.execute(
            select(func.count(OutsideEventLink.id)).where(
                OutsideEventLink.organization_id == org_id,
                OutsideEventLink.status == OutsideEventLinkStatus.UNDECIDED.value,
                OutsideEventLink.starts_at > datetime.now(timezone.utc),
            )
        )
    ).scalar() or 0
    if undecided:
        lines.append(f"{_counted(undecided, 'upcoming event')} without a clear match")
    hours = OutsideHoursService(db)
    pull = await hours.get(org_id)
    waiting = (await hours.view(pull))["waiting"] if pull else 0
    if waiting:
        lines.append(f"{_counted(waiting, 'row')} of hours to review")
    return lines


async def _sources(db: AsyncSession, org_id: str) -> str:
    names = (
        await db.execute(
            select(OutsideDatabasePull.source_system)
            .where(
                OutsideDatabasePull.organization_id == org_id,
                OutsideDatabasePull.kind.in_([k.value for k in OutsidePullKind]),
            )
            .distinct()
            .order_by(OutsideDatabasePull.source_system)
        )
    ).scalars()
    return " and ".join(names)


async def send_outside_conflict_email(
    db: AsyncSession, organization: Organization
) -> int:
    """Returns the number of emails sent. The day is recorded after sending, so
    a run that stops in between sends again rather than never."""
    org_id = str(organization.id)
    today = org_today(organization)
    told_today = await db.execute(
        select(OutsideConflict.id)
        .where(
            OutsideConflict.organization_id == org_id,
            OutsideConflict.emailed_on == today,
        )
        .limit(1)
    )
    if told_today.first() is not None or not await _connected(db, org_id):
        return 0
    total, items = await OutsideConflictService(db).open_ones(org_id, ROWS_SHOWN)
    if not total:
        return 0
    source = await _sources(db, org_id)
    also = await _also_waiting(db, org_id)
    managers = await it_managers(db, organization)
    subject = (
        f"{_counted(total, 'record')} differ{'s' if total == 1 else ''} from {source}"
    )
    await add_in_app_copies(
        db,
        organization_id=org_id,
        recipient_ids=[str(m.id) for m in managers],
        category="outside_database",
        subject=subject,
        message="The Logbook's records stay as they are until you decide.",
        action_url=PAGE,
        replace_unread=True,
        dedupe_key="outside_database_conflicts",
    )
    await db.commit()
    recipients = [
        member
        for member in recipients_for(
            managers,
            EmailKind.MEMBERSHIP_ADMIN,
            department_required_kinds(organization),
        )
        if member.email
    ]
    more = total - len(items)
    body = wrap_email_body(
        organization,
        "Records to decide on",
        f"<p>{html.escape(subject)}. The Logbook's stay as they are until you "
        "decide.</p>"
        f"<ul>{''.join(_row(item) for item in items)}</ul>"
        + (f"<p>And {more} more.</p>" if more > 0 else "")
        + (f"<p>Also waiting for you: {', '.join(also)}.</p>" if also else "")
        + action(
            html.escape(f"{app_settings.FRONTEND_URL.rstrip('/')}{PAGE}"), "Decide"
        ),
        header_color=ACCENT_AMBER,
        chip="MySQL Database",
    )
    sent_total = 0
    for member in recipients:
        try:
            sent, _failed = await EmailService(organization).send_email(
                to_emails=[member.email],
                subject=subject,
                html_body=body,
                db=db,
                template_type="outside_database_conflicts",
            )
            sent_total += sent
        except Exception as exc:
            logger.warning(
                "Outside database conflict email to member {} failed: {}",
                member.id,
                type(exc).__name__,
            )
    if sent_total:
        await db.execute(
            update(OutsideConflict)
            .where(
                OutsideConflict.organization_id == org_id,
                OutsideConflict.status == OPEN,
            )
            .values(emailed_on=today)
        )
        await db.commit()
    return sent_total
