"""The monthly training emails, sent by the daily scheduled task.

On each of the first :data:`SEND_WINDOW_DAYS` days of the department's month,
the month before is graded once (``build_monthly_report``) and three emails go
out, each only if the department has turned it on: a summary to every graded
member, the training officer's report to the holders of the configured
positions, and the chief's escalation to the holders of its positions — the
last only in a month with something to escalate. Email only (pitfall #18).

**At most once per recipient, kind and period** (pitfall #36). Each email is
claimed by inserting and committing its ``monthly_training_email_sends`` row
*before* it is sent; a rerun, a second worker, or tomorrow's run finds the row
and sends nothing. A send the mailer reports as failed releases its claim, so
the next day's run tries again — that is why the window is a week rather
than the 1st alone. A crash between the claim and the send loses that one
email rather than risking a second copy of a monthly report to the whole
roster: a duplicate here does more harm than a gap a member can close by
opening their training record.

The officer report also leaves a department-level snapshot of who was out of
compliance, which next month's report reads for "back in compliance".
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Iterable, Optional

from loguru import logger
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.models.compliance_config import ComplianceConfig, MonthlyTrainingEmailSend
from app.models.user import Organization, User
from app.services.email_policy import (
    EmailKind,
    department_required_kinds,
    member_receives_email,
)
from app.services.email_templates_monthly_training import (
    RenderedEmail,
    escalation_for,
    officer_sections,
    render_chief_escalation,
    render_member_summary,
    render_officer_report,
)
from app.services.monthly_training_report import build_monthly_report, period_for
from app.services.monthly_training_settings import (
    MONTHLY_EMAIL_KEYS,
    normalize_monthly_emails,
)
from app.services.position_recipients import current_holder_ids
from app.utils.org_timezone import org_today

SEND_WINDOW_DAYS = 7

KIND_MEMBER = "member_summary"
KIND_OFFICER = "officer_report"
KIND_CHIEF = "chief_escalation"
KIND_OFFICER_SNAPSHOT = "officer_snapshot"

ORG_RECIPIENT = "org"
_NON_COMPLIANT = "non_compliant"


@dataclass(frozen=True)
class _Outgoing:
    """One email, fully rendered, ready to claim and send.

    Built before any claim is committed: a claim that loses a race is rolled
    back, which expires every ORM row the session holds, so nothing after the
    first claim may read one.
    """

    kind: str
    recipient_id: str
    email: str
    rendered: RenderedEmail
    template_type: str


async def _load_config(db: AsyncSession, org_id: str) -> Optional[ComplianceConfig]:
    result = await db.execute(
        select(ComplianceConfig).where(ComplianceConfig.organization_id == org_id)
    )
    return result.scalars().first()


async def _position_holders(
    db: AsyncSession, org_id: str, positions: Iterable[str], kind: str
) -> list[User]:
    """Current members holding any of *positions*, once each, with an email.

    None is logged: the email then reaches nobody, which is a setting to fix
    rather than a quiet month, and nothing else would say so.
    """
    positions = list(positions)
    ids = await current_holder_ids(db, org_id, positions)
    holders: list[User] = []
    if ids:
        result = await db.execute(
            select(User)
            .where(User.organization_id == org_id, User.id.in_(sorted(ids)))
            .order_by(User.last_name, User.first_name, User.id)
        )
        holders = [user for user in result.scalars().all() if user.email]
    if not holders:
        logger.warning(
            "monthly_training_emails: {} for org {} has no current holder "
            "with an email in positions {}",
            kind,
            org_id,
            sorted(positions),
        )
    return holders


async def _already_claimed(db: AsyncSession, org_id: str, period: str) -> set:
    result = await db.execute(
        select(
            MonthlyTrainingEmailSend.kind, MonthlyTrainingEmailSend.recipient_key
        ).where(
            MonthlyTrainingEmailSend.organization_id == org_id,
            MonthlyTrainingEmailSend.period == period,
        )
    )
    return {(row[0], row[1]) for row in result.all()}


async def _previous_out_ids(db: AsyncSession, org_id: str, period: str) -> frozenset:
    result = await db.execute(
        select(MonthlyTrainingEmailSend.summary).where(
            MonthlyTrainingEmailSend.organization_id == org_id,
            MonthlyTrainingEmailSend.kind == KIND_OFFICER_SNAPSHOT,
            MonthlyTrainingEmailSend.period == period,
            MonthlyTrainingEmailSend.recipient_key == ORG_RECIPIENT,
        )
    )
    summary = result.scalars().first()
    ids = summary.get("out_ids") if isinstance(summary, dict) else None
    if not isinstance(ids, list):
        return frozenset()
    return frozenset(str(i) for i in ids if isinstance(i, str))


def _previous_period(period: str) -> str:
    year, month = (int(part) for part in period.split("-"))
    year, month = (year - 1, 12) if month == 1 else (year, month - 1)
    return f"{year:04d}-{month:02d}"


async def _claim(
    db: AsyncSession, org_id: str, kind: str, period: str, key: str
) -> Optional[MonthlyTrainingEmailSend]:
    """Insert and commit the claim, or ``None`` if another run holds it.

    The insert runs in a savepoint so a lost race rolls back only the
    savepoint. A session rollback would expire every row the session holds,
    including the other departments ``_for_each_org`` has yet to reach,
    which then fail on their first attribute read.
    """
    claim = MonthlyTrainingEmailSend(
        organization_id=org_id, kind=kind, period=period, recipient_key=key
    )
    try:
        async with db.begin_nested():
            db.add(claim)
    except IntegrityError:
        return None
    await db.commit()
    return claim


async def _deliver(
    db: AsyncSession, org: Organization, html_body: str, item: _Outgoing
) -> bool:
    from app.services.email_service import EmailService

    try:
        sent, _failed = await EmailService(organization=org).send_email(
            to_emails=[item.email],
            subject=item.rendered.subject,
            html_body=html_body,
            text_body=item.rendered.text,
            db=db,
            template_type=item.template_type,
        )
    except Exception as exc:
        logger.warning(
            "monthly_training_emails: {} to member {} raised {}",
            item.kind,
            item.recipient_id,
            type(exc).__name__,
        )
        return False
    return bool(sent)


async def send_monthly_training_emails(db: AsyncSession, org: Organization) -> int:
    """Send this department's monthly training emails due today; the count sent."""
    from app.services.email_service import wrap_email_body

    org_id = str(org.id)
    config = await _load_config(db, org_id)
    stored = normalize_monthly_emails(config.monthly_emails if config else None)
    enabled = {key for key in MONTHLY_EMAIL_KEYS if stored[key]["enabled"]}

    today = org_today(org)
    period, _as_of, _next = period_for(today)
    if today.day > SEND_WINDOW_DAYS:
        logger.info(
            "monthly_training_emails: org {} is past the send window for {}",
            org_id,
            period,
        )
        return 0

    # Graded even with every email off: the month end is when a dateless
    # lapse is first stamped, and the spec starts that clock at deployment.
    # A department that turns the chief's email on later must see the days
    # a member has really been out, not a clock started the month it was
    # switched on.
    report = await build_monthly_report(
        db,
        org,
        today,
        expiring_within_days=stored[KIND_MEMBER]["expiring_within_days"],
    )
    if not enabled:
        await db.commit()
        return 0
    required = department_required_kinds(org)
    link_base = settings.FRONTEND_URL
    claimed = await _already_claimed(db, org_id, period)
    outgoing: list[_Outgoing] = []

    if KIND_MEMBER in enabled:
        for month in report.members:
            member = month.graded.member
            if not member.email or (KIND_MEMBER, str(member.id)) in claimed:
                continue
            if not member_receives_email(
                member.notification_preferences,
                EmailKind.MONTHLY_TRAINING_SUMMARY,
                required,
            ):
                continue
            outgoing.append(
                _Outgoing(
                    KIND_MEMBER,
                    str(member.id),
                    member.email,
                    render_member_summary(org, month, report, link_base),
                    EmailKind.MONTHLY_TRAINING_SUMMARY.value,
                )
            )

    out_ids: list[str] = []
    if KIND_OFFICER in enabled:
        previous = await _previous_out_ids(db, org_id, _previous_period(period))
        sections = officer_sections(report, previous)
        out_ids = sorted(str(row.member.id) for row in sections.out_of_compliance)
        rendered = render_officer_report(org, sections, report, link_base)
        for user in await _position_holders(
            db, org_id, stored[KIND_OFFICER]["positions"], KIND_OFFICER
        ):
            if (KIND_OFFICER, str(user.id)) in claimed:
                continue
            if member_receives_email(
                user.notification_preferences,
                EmailKind.TRAINING_OFFICER_MONTHLY_REPORT,
                required,
            ):
                outgoing.append(
                    _Outgoing(
                        KIND_OFFICER,
                        str(user.id),
                        user.email,
                        rendered,
                        EmailKind.TRAINING_OFFICER_MONTHLY_REPORT.value,
                    )
                )

    if KIND_CHIEF in enabled:
        chief_email = render_chief_escalation(
            org, escalation_for(report), report, link_base
        )
        if chief_email is not None:
            for user in await _position_holders(
                db, org_id, stored[KIND_CHIEF]["positions"], KIND_CHIEF
            ):
                if (KIND_CHIEF, str(user.id)) in claimed:
                    continue
                if member_receives_email(
                    user.notification_preferences,
                    EmailKind.CHIEF_TRAINING_ESCALATION,
                    required,
                ):
                    outgoing.append(
                        _Outgoing(
                            KIND_CHIEF,
                            str(user.id),
                            user.email,
                            chief_email,
                            EmailKind.CHIEF_TRAINING_ESCALATION.value,
                        )
                    )

    # Wrapped before the first claim, for the reason _Outgoing gives.
    wrapped = {
        id(item.rendered): wrap_email_body(
            org,
            item.rendered.title,
            item.rendered.body_html,
            header_color=item.rendered.accent,
            chip=item.rendered.chip,
            subtitle=item.rendered.subtitle,
        )
        for item in outgoing
    }
    # The first commit also keeps the report's training_unmet_since writes.
    await db.commit()

    sent_count = 0
    for item in outgoing:
        claim = await _claim(db, org_id, item.kind, period, item.recipient_id)
        if claim is None:
            continue
        if await _deliver(db, org, wrapped[id(item.rendered)], item):
            claim.status = "sent"
            claim.sent_at = datetime.now(timezone.utc)
            await db.commit()
            sent_count += 1
        else:
            await db.delete(claim)
            await db.commit()

    if (
        KIND_OFFICER in enabled
        and (KIND_OFFICER_SNAPSHOT, ORG_RECIPIENT) not in claimed
    ):
        snapshot = MonthlyTrainingEmailSend(
            organization_id=org_id,
            kind=KIND_OFFICER_SNAPSHOT,
            period=period,
            recipient_key=ORG_RECIPIENT,
            status="sent",
            sent_at=datetime.now(timezone.utc),
            summary={"out_ids": out_ids},
        )
        try:
            async with db.begin_nested():
                db.add(snapshot)
        except IntegrityError:
            pass  # another run wrote this period's snapshot first
        await db.commit()

    return sent_count


PREVIEW_PREFIX = "[Preview] "
NOTHING_TO_ESCALATE = "Nobody would be on this month's escalation."


async def send_preview(
    db: AsyncSession, org: Organization, user: User, key: str
) -> tuple[bool, str]:
    """Send *user* this month's email of kind *key*, marked as a preview.

    Graded exactly as the real send would grade it, but nothing is written:
    no lapse dates (``persist=False``) and no send record, so a preview never
    stops the real email nor dates anyone's lapse. It goes to the caller
    whatever positions they hold; the member summary is the caller's own.
    """
    from app.services.email_service import EmailService, wrap_email_body

    if key not in MONTHLY_EMAIL_KEYS:
        raise ValueError("Not a monthly training email")
    if not user.email:
        return False, "Your account has no email address to send the preview to."

    org_id = str(org.id)
    config = await _load_config(db, org_id)
    stored = normalize_monthly_emails(config.monthly_emails if config else None)
    today = org_today(org)
    period, _as_of, _next = period_for(today)
    report = await build_monthly_report(
        db,
        org,
        today,
        expiring_within_days=stored[KIND_MEMBER]["expiring_within_days"],
        persist=False,
    )
    link_base = settings.FRONTEND_URL

    rendered: Optional[RenderedEmail]
    if key == KIND_MEMBER:
        month = next(
            (m for m in report.members if str(m.graded.member.id) == str(user.id)),
            None,
        )
        if month is None:
            return False, "You are not graded on any training requirements."
        rendered = render_member_summary(org, month, report, link_base)
        template_type = EmailKind.MONTHLY_TRAINING_SUMMARY.value
    elif key == KIND_OFFICER:
        previous = await _previous_out_ids(db, org_id, _previous_period(period))
        rendered = render_officer_report(
            org, officer_sections(report, previous), report, link_base
        )
        template_type = EmailKind.TRAINING_OFFICER_MONTHLY_REPORT.value
    else:
        rendered = render_chief_escalation(
            org, escalation_for(report), report, link_base
        )
        template_type = EmailKind.CHIEF_TRAINING_ESCALATION.value
    if rendered is None:
        return False, NOTHING_TO_ESCALATE

    html_body = wrap_email_body(
        org,
        rendered.title,
        rendered.body_html,
        header_color=rendered.accent,
        chip=rendered.chip,
        subtitle=rendered.subtitle,
    )
    sent, _failed = await EmailService(organization=org).send_email(
        to_emails=[user.email],
        subject=PREVIEW_PREFIX + rendered.subject,
        html_body=html_body,
        text_body=rendered.text,
        db=db,
        template_type=template_type,
    )
    if not sent:
        return False, "The preview could not be sent. Check the email settings."
    return True, f"Preview sent to {user.email}."
