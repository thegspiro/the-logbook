"""
Message History & Test Email Endpoints

Provides:
- GET /message-history — paginated list of all emails sent by the application
- GET /message-history/recipients — who received each message, by message and
  by position
- POST /message-history/test-email — send a test email to verify configuration
"""

import html
import json
from datetime import datetime
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from loguru import logger
from sqlalchemy import false, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import may_see_clearance_history, require_permission
from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.security import email_fingerprints
from app.models.email_template import (
    EmailTemplate,
    MessageHistory,
    MessageHistoryStatus,
)
from app.models.user import Organization, User
from app.schemas.email_template import (
    MessageHistoryListResponse,
    MessageHistoryResponse,
    RecipientReportResponse,
    SendTestEmailRequest,
)
from app.services.email_service import (
    EmailService,
    _redact_email,
    wrap_email_body,
)
from app.services.email_theme import ACCENT_GREEN
from app.services.officer_service import OfficerService
from app.services.recipient_report_service import (
    DEFAULT_REPORT_DAYS,
    MAX_REPORT_DAYS,
    TEST_EMAIL_SUBJECT,
    TEST_SUBJECT_PREFIX,
    RecipientReportService,
)
from app.services.staffing_clearance_notices import not_a_clearance_message
from app.utils.email_attachments import confined_template_attachments
from app.utils.sql_search import LIKE_ESCAPE_CHAR, like_pattern

router = APIRouter()


@router.get("", response_model=MessageHistoryListResponse)
async def list_message_history(
    skip: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
    status_filter: str | None = Query(None),
    search: str | None = Query(None),
    sent_after: datetime | None = Query(
        None, description="Filter: only records sent at or after this UTC datetime"
    ),
    sent_before: datetime | None = Query(
        None, description="Filter: only records sent at or before this UTC datetime"
    ),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("settings.manage", "organization.update_settings")
    ),
):
    """
    List all emails sent by the application for the current organization.

    Supports pagination, status filtering, date-range filtering, and search
    by subject or recipient. Staffing clearance messages are listed only for
    those who may confirm clearance or manage members.
    """
    q = select(MessageHistory).where(
        MessageHistory.organization_id == current_user.organization_id
    )
    if not may_see_clearance_history(current_user):
        q = q.where(not_a_clearance_message(MessageHistory.template_type))

    if status_filter:
        try:
            s = MessageHistoryStatus(status_filter)
        except ValueError:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Invalid status filter: {status_filter}",
            )
        q = q.where(MessageHistory.status == s)

    if search:
        pattern = like_pattern(search)
        q = q.where(
            (MessageHistory.subject.ilike(pattern, escape=LIKE_ESCAPE_CHAR))
            # Recipients are encrypted at rest; a complete address matches
            # through the per-recipient fingerprints stored with the message.
            | or_(
                false(),
                *(
                    func.json_contains(
                        MessageHistory.recipient_fingerprints, json.dumps(fp)
                    )
                    == 1
                    for fp in email_fingerprints(search)
                ),
            )
        )

    if sent_after:
        q = q.where(MessageHistory.sent_at >= sent_after)
    if sent_before:
        q = q.where(MessageHistory.sent_at <= sent_before)

    # Total count
    count_q = select(func.count()).select_from(q.subquery())
    total_result = await db.execute(count_q)
    total = total_result.scalar() or 0

    # Fetch page
    q = q.order_by(MessageHistory.sent_at.desc()).offset(skip).limit(limit)
    result = await db.execute(q)
    items = list(result.scalars().all())

    return MessageHistoryListResponse(
        items=[MessageHistoryResponse.model_validate(item) for item in items],
        total=total,
        skip=skip,
        limit=limit,
    )


@router.get("/recipients", response_model=RecipientReportResponse)
async def get_recipient_report(
    channel: Literal["email", "in_app"] = Query("email"),
    days: int = Query(DEFAULT_REPORT_DAYS, ge=1, le=MAX_REPORT_DAYS),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("settings.manage")),
):
    """
    Who received each email or in-app notification in the last ``days`` days,
    grouped by message and by position.

    Read from the delivery logs, so a message not sent in the period is not
    listed. A period longer than the log is kept is shortened to it, and the
    response reports the period used. Evaluation, medical screening, leave and
    waiver messages are counted but name no recipient. Template tests are left out.

    In-app subject lines are included for every caller of this report (owner
    decision, 2026-12-14), though the notification Send Log shows them
    department-wide only with notifications.manage.

    Requires: settings.manage permission.
    """
    report = await RecipientReportService(db).build(
        str(current_user.organization_id), channel, days
    )
    await log_audit_event(
        db=db,
        event_type="recipient_report_viewed",
        event_category="data_access",
        severity="info",
        event_data={"channel": channel, "days": report["days"]},
        user_id=str(current_user.id),
        username=current_user.username,
        organization_id=str(current_user.organization_id),
    )
    await db.commit()
    return report


@router.post("/test-email", response_model=MessageHistoryResponse)
async def send_test_email(
    body: SendTestEmailRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("settings.manage", "organization.update_settings")
    ),
):
    """
    Send a test email to verify that the email configuration is working.

    Sends a simple test message (or a rendered template preview) to the
    specified address and logs the result in message history.
    """
    # Load organization for org-specific SMTP settings
    org_result = await db.execute(
        select(Organization).where(Organization.id == current_user.organization_id)
    )
    organization = org_result.scalar_one_or_none()

    # "Send Test Email to Me" has no address field, so it posts a blank one.
    # Without this the send went to "" — SMTP rejected it, the endpoint still
    # returned 200, and the UI reported success for an email nobody received.
    own_address = (current_user.email or "").strip()
    to_email = body.to_email or own_address
    if not to_email:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No recipient address: your account has no email on file.",
        )
    # Any other address may be outside the department, so a test sent there
    # carries sample data only: no real event or shift, officer or attachment.
    to_self = to_email.strip().casefold() == own_address.casefold()
    if to_self:
        # Case folding is looser than a mail server's reading ("ß" folds to
        # "ss"), so real records go to the address on file, not the typed one.
        to_email = own_address

    subject = TEST_EMAIL_SUBJECT
    template_type = None
    attachment_paths: list[tuple[str, str]] = []
    html_body = _build_test_html(organization)
    text_body: str | None = (
        "This is a test email from The Logbook. If you received this, your email configuration is working correctly."
    )

    # If a template_id was provided, render that template instead
    if body.template_id:
        from sqlalchemy.orm import selectinload

        from app.services.email_template_service import (
            SAMPLE_OFFICE_CONTEXT,
            EmailTemplateService,
            live_sample_context,
        )
        from app.services.email_test_records import real_record_context

        tmpl_result = await db.execute(
            select(EmailTemplate)
            .where(
                EmailTemplate.id == body.template_id,
                EmailTemplate.organization_id == current_user.organization_id,
            )
            .options(selectinload(EmailTemplate.attachments))
        )
        template = tmpl_result.scalar_one_or_none()
        if not template:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Email template not found",
            )

        svc = EmailTemplateService(db)
        ttype_key = (
            template.template_type.value
            if hasattr(template.template_type, "value")
            else str(template.template_type)
        )
        # Live links, the department's real details, today's dates, and the
        # admin receiving the test as its recipient; only what no test can
        # have (an event, a token, other people) stays sample data.
        context = live_sample_context(
            ttype_key, organization, recipient=current_user if to_self else None
        )
        if to_self:
            # The department's own next event or shift, when it has one.
            context.update(await real_record_context(db, ttype_key, organization))
            await OfficerService(db).overlay_preview_context(
                current_user.organization_id, context
            )
        else:
            context.update(SAMPLE_OFFICE_CONTEXT)
        subject, html_body, text_body = svc.render(
            template, context, organization=organization
        )
        subject = f"{TEST_SUBJECT_PREFIX}{subject}"
        template_type = ttype_key
        # The same files the real send attaches (EmailService.send_welcome_email
        # uses this rule), so a test shows whether they arrive and fit.
        if to_self and template.allow_attachments and template.attachments:
            attachment_paths = confined_template_attachments(
                template.attachments, current_user.organization_id
            )

    # Send the email (also logs to message_history automatically)
    email_svc = EmailService(organization=organization)
    # With email switched off the send is skipped and writes no history row,
    # which used to fall through to a 500 claiming "Email sent but failed to
    # log history" — the opposite of what happened. Say so instead.
    if not email_svc.can_send:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                "Email is not set up on this server, so no test email can be "
                "sent. Ask whoever runs the server to configure email."
            ),
        )
    success_count, failure_count = await email_svc.send_email(
        to_emails=[to_email],
        subject=subject,
        html_body=html_body,
        text_body=text_body,
        attachment_paths=attachment_paths or None,
        db=db,
        template_type=template_type,
        sent_by=current_user.id,
        # A test goes to the admin who asked for it, never to the
        # template's CC list.
        apply_template_copies=False,
    )
    await db.commit()

    is_success = success_count > 0
    if not is_success:
        logger.warning(f"Test email to {_redact_email(to_email)} failed")
    else:
        logger.info(
            f"Test email sent to {_redact_email(to_email)} by {current_user.id}"
        )

    # Return the exact history record this send created. Fetching by the
    # id captured during the send avoids the race where "the latest row for
    # the org" belongs to a different concurrent send.
    history = None
    if email_svc.last_message_history_id:
        result = await db.execute(
            select(MessageHistory).where(
                MessageHistory.id == email_svc.last_message_history_id
            )
        )
        history = result.scalar_one_or_none()
    if not history:
        # Fallback: construct a response without a persisted record
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Email sent but failed to log history",
        )

    return history


def _build_test_html(organization: Organization | None) -> str:
    """Build the "Send Test Email to Me" body.

    Through ``wrap_email_body``, so it renders into the same shell as every
    real notice. A test send that builds its own chrome tests the SMTP
    credentials and nothing else — it will happily report success while the
    mail an actual member receives is broken, which is the opposite of what
    the button is for.
    """
    # Escape the org name — it is interpolated into HTML below. Mirrors the
    # escaping the department-message email path already applies.
    org_name = html.escape(organization.name if organization else "The Logbook")
    body = (
        "<p>This is a test email sent from <strong>"
        f"{org_name}</strong>. If you are reading this message, your email "
        "configuration is working correctly.</p>"
        '<div class="alert" style="background-color: #f0fdf4; '
        'border-color: #bbf7d0; border-left-color: #047857;">'
        '<p style="color: #065f46;">Email delivery is working.</p></div>'
        '<p class="fineprint">This email was sent as a configuration test '
        "and requires no action.</p>"
    )
    return wrap_email_body(
        organization,
        "Test Email",
        body,
        header_color=ACCENT_GREEN,
        chip="Test",
    )
