"""The day-before reminder for a scheduled medical screening (owner, 2026-12-05).

Each day, a member whose screening is scheduled for tomorrow — tomorrow in
the department's own timezone — is emailed the date, the office from the
physicals information page and a link to that page. An applicant is too
(owner, 2026-12-07), with their private physicals link in place of the
members' page, which needs a sign-in they do not have.

Who is reminded:

* the record's status is *scheduled* and its scheduled date is tomorrow. The
  status is ciphertext (MS-18), so the database narrows by date and the
  status is compared after decryption;
* for a member's record (``user_id``, including one carried across from an
  applicant), the member is current, has an address, and has not muted
  ``EmailKind.TRAINING_REMINDERS`` — the choice every screening email
  honours;
* for an applicant's record, the applicant is in this department and still in
  the pipeline (``OPEN_PROSPECT_STATUSES``), the same test that decides
  whether their private link still opens. They are emailed at the address on
  their application; an applicant has no notification preferences to honour;
* the confirmation for that date did not go out in the last 24 hours. An
  appointment booked this afternoon for tomorrow has just been confirmed, and
  a second email about it the same evening says nothing new.

What it may say: the requirement's name and the date, nothing about a result,
and a subject that names neither. It is never copied
(``RECIPIENT_ONLY_TYPES``) and is sent without a ``db``, so no plaintext copy
lands in message history. The department switches it on or off with its email
template; switched off, nothing is claimed, since the reminder only ever looks
one day ahead and so has no backlog to send when switched back on.

Run twice, it sends once (pitfall #36): ``(screening_record_id,
scheduled_date)`` is unique on ``screening_appointment_reminder_sends``. A run
claims, sends and commits one reminder at a time; a crash between the send and
the commit sends again on the next run that same day — at least once, which is
right for a reminder.
"""

from dataclasses import dataclass
from datetime import date, datetime, time, timedelta, timezone
from typing import Dict, List, Optional, Set
from uuid import UUID

from loguru import logger
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.models.email_template import EmailTemplateType
from app.models.medical_screening import (
    ScreeningAppointmentReminderSend,
    ScreeningRecord,
    ScreeningScheduleNotice,
    ScreeningStatus,
)
from app.models.membership_pipeline import ProspectiveMember
from app.models.user import ACTIVE_ACCOUNT_STATUSES, Organization, User
from app.services import email_templates_medical_screening as templates
from app.services import screening_info_links as info_links
from app.services.email_policy import (
    EmailKind,
    department_required_kinds,
    member_receives_email,
)
from app.services.email_service import EmailService
from app.services.email_template_service import EmailTemplateService
from app.services.organization_service import OrganizationService
from app.services.screening_info_page_service import ScreeningInfoPageService
from app.services.screening_schedule_notice_service import screening_display_name
from app.utils.org_timezone import org_today

TEMPLATE = EmailTemplateType.SCREENING_APPOINTMENT_REMINDER
INFO_PAGE_PATH = "/medical-screening/info"

#: A confirmation this recent makes the reminder redundant.
RECENT_CONFIRMATION = timedelta(hours=24)


@dataclass(frozen=True)
class _Due:
    """What one reminder needs, copied off the rows before the loop.

    A failed send rolls back, and a rollback expires every loaded row;
    reading a column off one afterwards would lazy-load outside the async
    context.
    """

    record_id: str
    screening_name: str
    member_email: Optional[str]
    member_name: str
    receives_email: bool
    info_url: str
    scheduled_time: Optional[time] = None


class ScreeningAppointmentReminderService:
    """Sends one organization's day-before screening reminders."""

    def __init__(self, db: AsyncSession):
        self.db = db

    async def _module_on(self, organization_id: str) -> bool:
        modules = await OrganizationService(self.db).get_enabled_modules(
            organization_id
        )
        return "medical_screening" in modules.enabled_modules

    async def _scheduled_for(
        self, organization_id: str, on: date
    ) -> List[ScreeningRecord]:
        rows = await self.db.execute(
            select(ScreeningRecord).where(
                ScreeningRecord.organization_id == organization_id,
                ScreeningRecord.scheduled_date == on,
            )
        )
        scheduled = ScreeningStatus.SCHEDULED.value
        return [
            record
            for record in rows.scalars().all()
            if str(getattr(record.status, "value", record.status)) == scheduled
        ]

    async def _already_reminded(
        self, organization_id: str, record_ids: List[str], on: date
    ) -> Set[str]:
        rows = await self.db.execute(
            select(ScreeningAppointmentReminderSend.screening_record_id).where(
                ScreeningAppointmentReminderSend.organization_id == organization_id,
                ScreeningAppointmentReminderSend.screening_record_id.in_(record_ids),
                ScreeningAppointmentReminderSend.scheduled_date == on,
            )
        )
        return {str(record_id) for (record_id,) in rows.all()}

    async def _recently_confirmed(
        self, organization_id: str, record_ids: List[str], on: date
    ) -> Set[str]:
        since = datetime.now(timezone.utc) - RECENT_CONFIRMATION
        rows = await self.db.execute(
            select(ScreeningScheduleNotice.screening_record_id).where(
                ScreeningScheduleNotice.organization_id == organization_id,
                ScreeningScheduleNotice.screening_record_id.in_(record_ids),
                ScreeningScheduleNotice.scheduled_date == on,
                ScreeningScheduleNotice.sent_at >= since,
            )
        )
        return {str(record_id) for (record_id,) in rows.all()}

    async def _current_members(
        self, organization_id: str, user_ids: Set[str]
    ) -> Dict[str, User]:
        rows = await self.db.execute(
            select(User).where(
                User.organization_id == organization_id,
                User.id.in_(user_ids),
                User.status.in_(ACTIVE_ACCOUNT_STATUSES),
                User.deleted_at.is_(None),
            )
        )
        return {str(user.id): user for user in rows.scalars().all()}

    async def _open_applicants(
        self, organization_id: str, prospect_ids: Set[str]
    ) -> Dict[str, ProspectiveMember]:
        """The applicants still in the pipeline, in this department."""
        if not prospect_ids:
            return {}
        rows = await self.db.execute(
            select(ProspectiveMember).where(
                ProspectiveMember.organization_id == organization_id,
                ProspectiveMember.id.in_(prospect_ids),
            )
        )
        return {
            str(applicant.id): applicant
            for applicant in rows.scalars().all()
            if str(getattr(applicant.status, "value", applicant.status))
            in info_links.OPEN_PROSPECT_STATUSES
        }

    async def _claim(self, organization_id: str, record_id: str, on: date) -> bool:
        """Insert the send row; False if another run already has it."""
        try:
            async with self.db.begin_nested():
                self.db.add(
                    ScreeningAppointmentReminderSend(
                        organization_id=organization_id,
                        screening_record_id=record_id,
                        scheduled_date=on,
                    )
                )
                await self.db.flush()
        except IntegrityError:
            return False
        return True

    async def _release(self, org: Organization) -> None:
        """Roll back one reminder's claim, keeping ``org`` usable."""
        await self.db.rollback()
        await self.db.refresh(org)

    def _context(
        self, item: _Due, on: date, office: Dict[str, Optional[str]]
    ) -> Dict[str, str]:
        details_html, details_text = templates.office_details(office)
        return {
            # A member with no name on file is greeted "Hello there,".
            "recipient_name": item.member_name or "there",
            "screening_name": item.screening_name,
            "scheduled_date": templates.appointment_when(on, item.scheduled_time),
            "scheduled_time": templates.time_label(item.scheduled_time),
            **templates.office_variables(office),
            "office_details_html": details_html,
            "office_details_text": details_text,
            "info_url": item.info_url,
        }

    async def _items(
        self, org: Organization, records: List[ScreeningRecord]
    ) -> List[_Due]:
        org_id = str(org.id)
        # A record carried across to membership keeps its prospect id beside
        # the new user id; the member is who is reminded then, as with the
        # confirmation.
        members = await self._current_members(
            org_id, {str(record.user_id) for record in records if record.user_id}
        )
        applicants = await self._open_applicants(
            org_id,
            {
                str(record.prospect_id)
                for record in records
                if not record.user_id and record.prospect_id
            },
        )
        department_required = department_required_kinds(org)
        members_page = f"{settings.FRONTEND_URL}{INFO_PAGE_PATH}"
        items: List[_Due] = []
        for record in records:
            if record.user_id:
                member = members.get(str(record.user_id))
                if member is None:
                    continue
                email = member.email
                name = member.preferred_name or member.first_name or ""
                info_url = members_page
                receives = member_receives_email(
                    getattr(member, "notification_preferences", None),
                    EmailKind.TRAINING_REMINDERS,
                    department_required,
                )
            else:
                applicant = applicants.get(str(record.prospect_id))
                if applicant is None:
                    continue
                email = applicant.email
                name = applicant.first_name or ""
                info_url = info_links.page_url(org_id, str(applicant.id))
                receives = True
            items.append(
                _Due(
                    record_id=str(record.id),
                    screening_name=await screening_display_name(self.db, record),
                    member_email=email,
                    member_name=name,
                    scheduled_time=record.scheduled_time,
                    info_url=info_url,
                    receives_email=receives,
                )
            )
        return items

    async def process_reminders(self, organization_id: UUID | str) -> Dict[str, int]:
        """Send this organization's reminders for tomorrow's appointments.

        Returns ``{"reminders_sent", "skipped_opted_out",
        "skipped_recently_confirmed", "errors"}``.
        """
        org_id = str(organization_id)
        counts = {
            "reminders_sent": 0,
            "skipped_opted_out": 0,
            "skipped_recently_confirmed": 0,
            "errors": 0,
        }
        org: Optional[Organization] = await self.db.get(Organization, org_id)
        if org is None or not await self._module_on(org_id):
            return counts
        template_service = EmailTemplateService(self.db)
        if await template_service.is_switched_off(org_id, TEMPLATE):
            return counts

        tomorrow = org_today(org) + timedelta(days=1)
        records = await self._scheduled_for(org_id, tomorrow)
        if not records:
            return counts
        record_ids = [str(record.id) for record in records]
        reminded = await self._already_reminded(org_id, record_ids, tomorrow)
        confirmed = await self._recently_confirmed(org_id, record_ids, tomorrow)
        pending = [r for r in records if str(r.id) not in reminded]
        counts["skipped_recently_confirmed"] = sum(
            1 for r in pending if str(r.id) in confirmed
        )
        pending = [r for r in pending if str(r.id) not in confirmed]
        items = await self._items(org, pending)
        # Read once: the page is the department's, the same for every member.
        office = await ScreeningInfoPageService(self.db).office_fields(org_id)
        email_service = EmailService(org)

        for item in items:
            if not item.member_email or not item.receives_email:
                counts["skipped_opted_out"] += 1
                continue
            if not await self._claim(org_id, item.record_id, tomorrow):
                continue
            try:
                subject, html_body, text_body = (
                    await template_service.render_stored_or_default(
                        org, TEMPLATE, self._context(item, tomorrow, office)
                    )
                )
                # No db=: the message-history copy would keep the body, and
                # with it the member's screening, in plaintext.
                accepted, _failed = await email_service.send_email(
                    to_emails=[item.member_email],
                    subject=subject,
                    html_body=html_body,
                    text_body=text_body or None,
                )
                if accepted > 0:
                    await self.db.commit()
                    counts["reminders_sent"] += 1
                else:
                    # Not sent: release the claim so a later run today retries.
                    await self._release(org)
                    counts["errors"] += 1
            except Exception as exc:
                logger.error(
                    "Screening appointment reminder failed for record {}: {}",
                    item.record_id,
                    exc,
                )
                await self._release(org)
                counts["errors"] += 1

        logger.info(
            "Screening appointment reminders | org={} sent={} opted_out={} "
            "recently_confirmed={} errors={}",
            org_id,
            counts["reminders_sent"],
            counts["skipped_opted_out"],
            counts["skipped_recently_confirmed"],
            counts["errors"],
        )
        return counts
