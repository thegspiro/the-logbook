"""Tell the IT Manager about a critical security alert when it is raised.

Alerts were shown on the Security Alerts screen and counted in the weekly
report, so a stolen sign-in could wait a week to be noticed. Owner decision
2026-12-22: email a CRITICAL one right away.

It runs as a task every minute rather than from the detector, because the
detectors run inside sign-ins and other requests that must not wait on a mail
server or fail with it. What has been sent is stamped on the alert itself.
"""

import copy
import html
from datetime import datetime, timedelta, timezone
from typing import Any, List, Optional

from loguru import logger
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings as app_settings
from app.models.security_alert import AlertType, SecurityAlertRecord, ThreatLevel
from app.models.user import Organization, User
from app.services.email_service import EmailService, wrap_email_body
from app.services.email_theme import ACCENT_RED, action
from app.services.officer_alert_copies import add_in_app_copies
from app.services.security_weekly_report import resolve_recipients
from app.utils.org_timezone import reporting_timezone

ALERTS_PATH = "/admin/security-alerts"
NOTICE_CATEGORY = "critical_security_alert"
# Keys on SecurityAlertRecord.details.
NOTIFIED_AT = "notified_at"
ATTEMPTS = "notice_attempts"
LAST_ATTEMPT = "notice_attempted_at"

# An attack that keeps raising new alerts sends one message per this long, not
# one a minute; the alerts in between are listed together in the next.
MIN_GAP = timedelta(minutes=15)
# A mail server that is down is tried again after 2, 4, 8... minutes, about
# four hours in all. The bell entry is there from the first try.
MAX_ATTEMPTS = 8
MAX_LISTED = 20

# Said without the member's name or an address: email leaves the installation,
# and both are on the screen the message links to.
_WHAT_HAPPENED = {
    AlertType.SESSION_HIJACK: "Someone else may be using a member's sign-in.",
    AlertType.LOG_TAMPERING: "The audit log failed its integrity check.",
    AlertType.PRIVILEGE_ESCALATION: (
        "A member keeps trying to grant or change access above their own."
    ),
    AlertType.DATA_EXFILTRATION: "A member has exported an unusual amount of data.",
}
_ANYTHING_ELSE = "A critical security alert was raised."


def _what_happened(alert: SecurityAlertRecord) -> str:
    return _WHAT_HAPPENED.get(AlertType(alert.alert_type), _ANYTHING_ELSE)


def _utc(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=timezone.utc)


def _stamp(alert: SecurityAlertRecord, key: str) -> Optional[datetime]:
    try:
        return _utc(datetime.fromisoformat((alert.details or {})[key]))
    except (KeyError, TypeError, ValueError):
        return None


def _due(alert: SecurityAlertRecord, now: datetime) -> bool:
    details = alert.details or {}
    # Alerts filed before incidents were grouped carry no key. Upgrading must
    # not email about every old one still open.
    if not details.get("incident_key") or details.get(NOTIFIED_AT):
        return False
    attempts = int(details.get(ATTEMPTS) or 0)
    if attempts >= MAX_ATTEMPTS:
        return False
    last = _stamp(alert, LAST_ATTEMPT)
    return last is None or now - last >= timedelta(minutes=2**attempts)


async def _sent_recently(db: AsyncSession, org_id: str, now: datetime) -> bool:
    """Whether this department was sent a message within ``MIN_GAP``."""
    # Every stamp is written by this module as a UTC isoformat string with
    # microseconds, so they sort as text in the order they happened.
    since = (now - MIN_GAP).isoformat(timespec="microseconds")
    found = await db.execute(
        select(SecurityAlertRecord.id)
        .where(
            SecurityAlertRecord.organization_id == org_id,
            SecurityAlertRecord.threat_level == ThreatLevel.CRITICAL,
            SecurityAlertRecord.details[NOTIFIED_AT].as_string() > since,
        )
        .limit(1)
    )
    return found.scalar_one_or_none() is not None


async def _record(
    db: AsyncSession, org_id: str, alert_ids: List[str], now: datetime, *, sent: bool
) -> None:
    """Stamp the alerts, on a fresh locked copy.

    The monitor counts repeats in the same JSON, so writing back the copy read
    before the email went out would undo a count made since.
    """
    rows = (
        await db.execute(
            select(SecurityAlertRecord)
            .where(
                SecurityAlertRecord.id.in_(alert_ids),
                SecurityAlertRecord.organization_id == org_id,
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalars()
    stamp = now.isoformat(timespec="microseconds")
    for row in rows:
        details: dict[str, Any] = copy.deepcopy(row.details or {})
        details[LAST_ATTEMPT] = stamp
        details[ATTEMPTS] = int(details.get(ATTEMPTS) or 0) + 1
        if sent:
            details[NOTIFIED_AT] = stamp
        elif details[ATTEMPTS] >= MAX_ATTEMPTS:
            logger.warning(
                "Critical security alert {} could not be emailed after {} tries",
                row.id,
                MAX_ATTEMPTS,
            )
        row.details = details


def _message(
    organization: Organization, alerts: List[SecurityAlertRecord]
) -> tuple[str, str, str]:
    """The subject, HTML body and plain text."""
    tz = reporting_timezone(organization)
    subject = (
        "Critical security alert"
        if len(alerts) == 1
        else f"{len(alerts)} critical security alerts"
    )
    lines = [
        f"{_utc(a.timestamp).astimezone(tz).strftime('%b %d, %Y %H:%M')}: "
        f"{_what_happened(a)}"
        for a in alerts[:MAX_LISTED]
    ]
    if len(alerts) > MAX_LISTED:
        lines.append(f"And {len(alerts) - MAX_LISTED} more.")
    url = f"{app_settings.FRONTEND_URL.rstrip('/')}{ALERTS_PATH}"
    closing = (
        "The member, address and other details are on the Security Alerts "
        "screen. You are told once about each alert; if it continues, it is "
        "counted there."
    )
    body = (
        "<ul>"
        + "".join(f"<li>{html.escape(line)}</li>" for line in lines)
        + f"</ul><p>{html.escape(closing)}</p>"
        + action(html.escape(url), "Open Security Alerts")
    )
    html_body = wrap_email_body(
        organization, subject, body, header_color=ACCENT_RED, chip="Security"
    )
    return subject, html_body, "\n".join([*lines, "", closing, url])


async def _email(
    db: AsyncSession,
    organization: Organization,
    recipients: List[User],
    alerts: List[SecurityAlertRecord],
) -> bool:
    """Email each recipient on their own; whether anybody was reached."""
    subject, html_body, text_body = _message(organization, alerts)
    mailer = EmailService(organization=organization)
    reached = False
    for member in recipients:
        try:
            sent, _failed = await mailer.send_email(
                to_emails=[member.email],
                subject=subject,
                html_body=html_body,
                text_body=text_body,
                db=db,
                template_type="critical_security_alert",
            )
        except Exception as exc:
            logger.warning(
                "Critical alert email to member {} failed: {}", member.id, exc
            )
            sent = 0
        reached = reached or bool(sent)
    return reached


async def send_critical_alert_notices(
    db: AsyncSession, organization: Organization, now: Optional[datetime] = None
) -> int:
    """Email this department's untold critical alerts. Returns alerts told.

    Sent and then stamped, so a crash in between repeats the message rather
    than losing it. An alert somebody has acknowledged or resolved has been
    seen, and is not emailed.
    """
    moment = now or datetime.now(timezone.utc)
    org_id = str(organization.id)
    open_alerts = (
        await db.execute(
            select(SecurityAlertRecord)
            .where(
                SecurityAlertRecord.organization_id == org_id,
                SecurityAlertRecord.threat_level == ThreatLevel.CRITICAL,
                SecurityAlertRecord.resolved.is_(False),
                SecurityAlertRecord.acknowledged.is_(False),
            )
            .order_by(SecurityAlertRecord.timestamp)
        )
    ).scalars()
    alerts = [alert for alert in open_alerts if _due(alert, moment)]
    if not alerts or await _sent_recently(db, org_id, moment):
        return 0

    recipients, _fallback = await resolve_recipients(db, organization)
    if not recipients:
        logger.warning(
            "Critical security alert in organization {} has nobody to email (no "
            "IT Manager, no administrator)",
            org_id,
        )
    alert_ids = [str(alert.id) for alert in alerts]
    untold = [a for a in alerts if not (a.details or {}).get(ATTEMPTS)]
    if untold:
        await add_in_app_copies(
            db,
            organization_id=org_id,
            recipient_ids=[str(member.id) for member in recipients],
            category=NOTICE_CATEGORY,
            subject="Critical security alert",
            message=(
                _what_happened(untold[0])
                if len(untold) == 1
                else f"{len(untold)} critical alerts need attention."
            ),
            action_url=ALERTS_PATH,
        )
        # Kept whatever the mail server does next.
        await db.commit()
    reached = await _email(db, organization, recipients, alerts)
    await _record(db, org_id, alert_ids, moment, sent=reached)
    await db.commit()
    return len(alerts) if reached else 0
