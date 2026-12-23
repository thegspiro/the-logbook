"""The "your screening is scheduled" email (owner decision 2026-12-02).

When an officer records a member's medical screening as scheduled for a date
that has not passed, the member is emailed the date, the office from the
physicals information page, and a link to that page. Rescheduling sends a new
confirmation for the new date.

When it goes out — ``schedule_notice_due``:

* the record is for a member (``user_id``), or for an applicant still in the
  pipeline (``prospect_id``, owner decision 2026-12-05). An applicant cannot
  sign in, so their email links to the page through a private link
  (``screening_info_links``) rather than the members' page;
* its status is *scheduled* and it carries a scheduled date of today or later
  in the department's own zone — recording an appointment after the fact
  confirms nothing;
* and the save made it so: a new record, a status changed to scheduled, or a
  new date or time. Any other save sends nothing while the appointment has a
  notice row, and tries again while it has none (owner decision 2026-12-22):
  the email that should have confirmed it never went.

An officer can also send it again for the same appointment, whatever the row
says (``resend``, owner decision 2026-12-22): an applicant's private link goes
out in no other email.

Who gets it: a current member with an address who has not muted
``EmailKind.TRAINING_REMINDERS`` — the choice the screening expiry reminders
honour, so one preference governs the module's member email — or an applicant
still in the pipeline. Applicants have no email preferences; the department's
template switch is what governs theirs, as for its other applicant email. The
department can switch the template off. Email only (pitfall #18).

What it may say: the requirement's name and the date. No result, status or
note; the subject names neither. It is never copied (``RECIPIENT_ONLY_TYPES``)
and is sent without a ``db`` so no plaintext copy lands in message history,
the same reason the expiry reminder gives.

A calendar invite rides along (``screening_calendar_invite``): a one-hour
event when the record has a time, an all-day one when it does not, titled
generically so a shared calendar does not name the screening.

Run twice, it sends once (pitfall #36): the key is
``(screening_record_id, scheduled_date, scheduled_time_key)``, unique on
``screening_schedule_notices``. The claim is inserted, the email sent, then
the claim committed. A failed send deletes the claim, so the next save of the
record tries again: at least once, which is right for a
confirmation, where a duplicate is a nuisance and a missed one is a missed
appointment.

A save that was told not to email (the notify box unticked, a member's own
booking with the email off) writes a row with no ``sent_at``: the appointment
is settled, and a later edit to the notes must not send what was held back.
The appointment reminder reads ``sent_at``, so it does not take such a row for
an email the member already had.

A record keeps only the row for the appointment it was last confirmed for.
Claiming a new date or time drops the others, and a save that takes the record out of
*scheduled* drops them all; otherwise moving an appointment back to a date it
once had, or rescheduling a cancelled one on its old date, found the old row
and sent nothing, leaving the member holding the date they were told last.
"""

import enum
import os
import shutil
import tempfile
from dataclasses import dataclass
from datetime import date, datetime, time, timezone
from typing import Awaitable, Optional, Tuple

from loguru import logger
from sqlalchemy import delete, null, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.models.email_template import EmailTemplateType
from app.models.medical_screening import (
    ScreeningRecord,
    ScreeningRequirement,
    ScreeningScheduleNotice,
    ScreeningStatus,
    ScreeningType,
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
from app.services.screening_calendar_invite import FILENAME as INVITE_FILENAME
from app.services.screening_calendar_invite import build_invite
from app.services.screening_info_page_service import ScreeningInfoPageService
from app.utils.org_timezone import org_today, scheduling_timezone

TEMPLATE = EmailTemplateType.SCREENING_SCHEDULED
INFO_PAGE_PATH = "/medical-screening/info"

#: What the email calls a screening whose record names no requirement.
_TYPE_NAMES = {
    ScreeningType.PHYSICAL_EXAM: "physical exam",
    ScreeningType.MEDICAL_CLEARANCE: "medical clearance",
    ScreeningType.DRUG_SCREENING: "drug screening",
    ScreeningType.VISION_HEARING: "vision and hearing screening",
    ScreeningType.FITNESS_ASSESSMENT: "fitness assessment",
    ScreeningType.PSYCHOLOGICAL: "psychological evaluation",
}


class NoticeOutcome(str, enum.Enum):
    """What happened to one confirmation; returned for tests and logs."""

    SENT = "sent"
    NOT_DUE = "not_due"
    SWITCHED_OFF = "switched_off"
    NO_MEMBER = "no_member"
    OPTED_OUT = "opted_out"
    ALREADY_SENT = "already_sent"
    FAILED = "failed"


@dataclass(frozen=True)
class ScheduleState:
    """A record's status, date and time as they stood before a save."""

    status: Optional[str]
    scheduled_date: Optional[date]
    scheduled_time: Optional[time] = None

    @classmethod
    def of(cls, record: ScreeningRecord) -> "ScheduleState":
        return cls(
            status=_status(record.status),
            scheduled_date=record.scheduled_date,
            scheduled_time=record.scheduled_time,
        )


def time_key(at: Optional[time]) -> str:
    """The notice key's time part: ``HH:MM``, or ``""`` for no time."""
    return at.strftime("%H:%M") if at is not None else ""


def _status(value: object) -> Optional[str]:
    if value is None:
        return None
    return str(getattr(value, "value", value))


def schedule_notice_due(
    record: ScreeningRecord, before: Optional[ScheduleState], today: date
) -> bool:
    """Whether this save scheduled the record in a way the member should hear.

    ``before`` is None for a new record.
    """
    if not (record.user_id or record.prospect_id) or record.scheduled_date is None:
        return False
    if _status(record.status) != ScreeningStatus.SCHEDULED.value:
        return False
    if record.scheduled_date < today:
        return False
    if before is None:
        return True
    return (
        before.status != ScreeningStatus.SCHEDULED.value
        or before.scheduled_date != record.scheduled_date
        or before.scheduled_time != record.scheduled_time
    )


async def screening_display_name(db: AsyncSession, record: ScreeningRecord) -> str:
    """What a member's email calls the screening ``record`` is for.

    The linked requirement's name when it has one (in the record's own
    organization), else a plain name for the screening type. Shared by every
    email about one appointment, so the confirmation and the day-before
    reminder name it the same way.
    """
    if record.requirement_id:
        result = await db.execute(
            select(ScreeningRequirement.name).where(
                ScreeningRequirement.id == str(record.requirement_id),
                ScreeningRequirement.organization_id == str(record.organization_id),
            )
        )
        name = result.scalar_one_or_none()
        if name:
            return name
    try:
        return _TYPE_NAMES[ScreeningType(_status(record.screening_type))]
    except (KeyError, ValueError):
        return "medical screening"


def awaits_confirmation(record: ScreeningRecord, today: date) -> bool:
    """Whether ``record`` is an appointment still ahead that can be emailed."""
    return schedule_notice_due(record, None, today)


class ScreeningScheduleNotices:
    """Sends the confirmation for one record, when it is due."""

    def __init__(self, db: AsyncSession):
        self.db = db

    async def _screening_name(self, record: ScreeningRecord) -> str:
        return await screening_display_name(self.db, record)

    async def _member(self, organization_id: str, user_id: str) -> Optional[User]:
        result = await self.db.execute(
            select(User).where(
                User.id == str(user_id),
                User.organization_id == organization_id,
                User.status.in_(ACTIVE_ACCOUNT_STATUSES),
                User.deleted_at.is_(None),
            )
        )
        return result.scalar_one_or_none()

    async def _claim(
        self,
        organization_id: str,
        record_id: str,
        on: date,
        at_key: str,
        *,
        emailed: bool = True,
    ) -> bool:
        """Insert the notice row; False if another save already has it."""
        row = ScreeningScheduleNotice(
            organization_id=organization_id,
            screening_record_id=record_id,
            scheduled_date=on,
            scheduled_time_key=at_key,
        )
        if not emailed:
            # An explicit NULL: left unset, the column defaults to now.
            row.sent_at = null()  # type: ignore[assignment]
        try:
            async with self.db.begin_nested():
                self.db.add(row)
                await self.db.flush()
        except IntegrityError:
            return False
        return True

    async def _settled(self, record: ScreeningRecord) -> bool:
        """Whether the record's current appointment already has its row."""
        found = await self.db.scalar(
            select(ScreeningScheduleNotice.id).where(
                ScreeningScheduleNotice.organization_id == str(record.organization_id),
                ScreeningScheduleNotice.screening_record_id == str(record.id),
                ScreeningScheduleNotice.scheduled_date == record.scheduled_date,
                ScreeningScheduleNotice.scheduled_time_key
                == time_key(record.scheduled_time),
            )
        )
        return found is not None

    async def _forget(
        self, record_id: str, keep: Optional[Tuple[date, str]] = None
    ) -> None:
        """Drop the record's notice rows, except the one for ``keep``."""
        statement = delete(ScreeningScheduleNotice).where(
            ScreeningScheduleNotice.screening_record_id == record_id
        )
        if keep is not None:
            on, at_key = keep
            statement = statement.where(
                ~(
                    (ScreeningScheduleNotice.scheduled_date == on)
                    & (ScreeningScheduleNotice.scheduled_time_key == at_key)
                )
            )
        await self.db.execute(statement)

    async def _release(self, record_id: str, on: date, at_key: str) -> None:
        """Remove a claim whose email did not go, so a later save retries.

        A delete and commit rather than a rollback: a rollback expires every
        loaded row, and the endpoint still builds its response from the
        record after this returns.
        """
        await self.db.execute(
            delete(ScreeningScheduleNotice).where(
                ScreeningScheduleNotice.screening_record_id == record_id,
                ScreeningScheduleNotice.scheduled_date == on,
                ScreeningScheduleNotice.scheduled_time_key == at_key,
            )
        )
        await self.db.commit()

    async def _stamp_sent(self, record_id: str, on: date, at_key: str) -> None:
        await self.db.execute(
            update(ScreeningScheduleNotice)
            .where(
                ScreeningScheduleNotice.screening_record_id == record_id,
                ScreeningScheduleNotice.scheduled_date == on,
                ScreeningScheduleNotice.scheduled_time_key == at_key,
            )
            .values(sent_at=datetime.now(timezone.utc))
        )

    async def notify(
        self,
        record: ScreeningRecord,
        before: Optional[ScheduleState] = None,
    ) -> NoticeOutcome:
        """Send the confirmation for ``record`` if it is owed one.

        Called after the record's own commit. Never raises: the record is
        saved whatever happens to its email, and a failure is logged with the
        record's id, never its content.
        """
        return await self._guarded(record, self._notify(record, before))

    async def resend(self, record: ScreeningRecord) -> NoticeOutcome:
        """Send the confirmation again for the appointment as it stands.

        Run twice, it sends twice: the officer asked for another copy each
        time. Never raises, for the reasons ``notify`` gives.
        """
        return await self._guarded(record, self._resend(record))

    async def _guarded(
        self, record: ScreeningRecord, attempt: Awaitable[NoticeOutcome]
    ) -> NoticeOutcome:
        record_id = str(record.id)
        organization_id = str(record.organization_id)
        try:
            return await attempt
        except Exception as exc:
            # The type, not the text: a refused recipient's exception text is
            # the address (pitfall #33).
            logger.error(
                "Screening schedule notice failed for record {}: {}",
                record_id,
                type(exc).__name__,
            )
            # Undo whatever this call left uncommitted. A claim it made was
            # already released where the send failed; one an earlier save
            # committed is not this call's to remove.
            try:
                await self.db.rollback()
                await self.db.refresh(record)
            except Exception as cleanup_exc:
                logger.error(
                    "Could not reset the session after the schedule notice for "
                    "record {} in org {}: {}",
                    record_id,
                    organization_id,
                    type(cleanup_exc).__name__,
                )
            return NoticeOutcome.FAILED

    async def withheld(
        self,
        record: ScreeningRecord,
        before: Optional[ScheduleState] = None,
    ) -> None:
        """Settle the record's appointment after a save that sent no email.

        For a save that skipped ``notify`` (an officer's notify box unticked, a
        member's own booking with the email turned off, a member marking it
        done). A row says "the member was emailed about this appointment";
        once the appointment moves or ends without an email, no row is true,
        and a stale one would make a later move back to that date report
        already-sent (the MS2-23 class). A save that left the appointment as it
        was keeps its row. One still scheduled then gets a row with no
        ``sent_at``, so a later edit does not send what was held back.
        Called after the record's own commit; never raises.
        """
        moved = _status(record.status) != ScreeningStatus.SCHEDULED.value or (
            before is not None
            and (
                before.status != ScreeningStatus.SCHEDULED.value
                or before.scheduled_date != record.scheduled_date
                or before.scheduled_time != record.scheduled_time
            )
        )
        record_id = str(record.id)
        try:
            if moved:
                await self._forget(record_id)
            if (
                _status(record.status) == ScreeningStatus.SCHEDULED.value
                and record.scheduled_date is not None
            ):
                await self._claim(
                    str(record.organization_id),
                    record_id,
                    record.scheduled_date,
                    time_key(record.scheduled_time),
                    emailed=False,
                )
            await self.db.commit()
        except Exception as exc:
            logger.error(
                "Could not settle the schedule notices of record {}: {}",
                record_id,
                type(exc).__name__,
            )
            try:
                await self.db.rollback()
                await self.db.refresh(record)
            except Exception as cleanup_exc:
                logger.error(
                    "Could not reset the session after settling the notices "
                    "of record {}: {}",
                    record_id,
                    type(cleanup_exc).__name__,
                )

    async def _recipient(
        self, org: Organization, record: ScreeningRecord
    ) -> "NoticeOutcome | Tuple[str, str, str]":
        """``(email, name, page link)`` for the record's subject, or why not.

        A record carried across to membership keeps its prospect id beside the
        new user id; the member is who is emailed then.
        """
        organization_id = str(org.id)
        if record.user_id:
            member = await self._member(organization_id, str(record.user_id))
            if member is None:
                return NoticeOutcome.NO_MEMBER
            if not member.email or not member_receives_email(
                getattr(member, "notification_preferences", None),
                EmailKind.TRAINING_REMINDERS,
                department_required_kinds(org),
            ):
                return NoticeOutcome.OPTED_OUT
            return (
                member.email,
                member.preferred_name or member.first_name or "",
                f"{settings.FRONTEND_URL}{INFO_PAGE_PATH}",
            )
        applicant = await self._applicant(organization_id, str(record.prospect_id))
        if applicant is None:
            return NoticeOutcome.NO_MEMBER
        if not applicant.email:
            return NoticeOutcome.OPTED_OUT
        return (
            applicant.email,
            applicant.first_name or "",
            info_links.page_url(organization_id, str(applicant.id)),
        )

    async def _applicant(
        self, organization_id: str, prospect_id: str
    ) -> Optional[ProspectiveMember]:
        """The applicant, while still in the pipeline, in this department."""
        result = await self.db.execute(
            select(ProspectiveMember).where(
                ProspectiveMember.id == prospect_id,
                ProspectiveMember.organization_id == organization_id,
            )
        )
        applicant = result.scalar_one_or_none()
        if applicant is None:
            return None
        status_value = str(getattr(applicant.status, "value", applicant.status))
        if status_value not in info_links.OPEN_PROSPECT_STATUSES:
            return None
        return applicant

    async def _notify(
        self, record: ScreeningRecord, before: Optional[ScheduleState]
    ) -> NoticeOutcome:
        organization_id = str(record.organization_id)
        if (
            before is not None
            and before.status == ScreeningStatus.SCHEDULED.value
            and _status(record.status) != ScreeningStatus.SCHEDULED.value
        ):
            await self._forget(str(record.id))
            await self.db.commit()
            return NoticeOutcome.NOT_DUE
        org: Optional[Organization] = await self.db.get(Organization, organization_id)
        if org is None:
            return NoticeOutcome.NOT_DUE
        today = org_today(org)
        if not schedule_notice_due(record, before, today) and (
            not awaits_confirmation(record, today) or await self._settled(record)
        ):
            return NoticeOutcome.NOT_DUE
        return await self._deliver(org, record)

    async def _resend(self, record: ScreeningRecord) -> NoticeOutcome:
        org: Optional[Organization] = await self.db.get(
            Organization, str(record.organization_id)
        )
        if org is None or not awaits_confirmation(record, org_today(org)):
            return NoticeOutcome.NOT_DUE
        return await self._deliver(org, record, again=True)

    async def _deliver(
        self, org: Organization, record: ScreeningRecord, *, again: bool = False
    ) -> NoticeOutcome:
        """Render and send; ``again`` sends even where a row says it went."""
        organization_id = str(record.organization_id)
        scheduled_on = record.scheduled_date
        if scheduled_on is None:
            return NoticeOutcome.NOT_DUE

        template_service = EmailTemplateService(self.db)
        if await template_service.is_switched_off(organization_id, TEMPLATE):
            return NoticeOutcome.SWITCHED_OFF
        recipient = await self._recipient(org, record)
        if isinstance(recipient, NoticeOutcome):
            return recipient
        member_email, recipient_name, info_url = recipient

        record_id = str(record.id)
        scheduled_at = record.scheduled_time
        at_key = time_key(scheduled_at)
        screening_name = await self._screening_name(record)
        office = await ScreeningInfoPageService(self.db).office_fields(organization_id)
        details_html, details_text = templates.office_details(office)
        context = {
            "recipient_name": recipient_name,
            "screening_name": screening_name,
            "scheduled_date": templates.appointment_when(scheduled_on, scheduled_at),
            "scheduled_time": templates.time_label(scheduled_at),
            **templates.office_variables(office),
            "office_details_html": details_html,
            "office_details_text": details_text,
            "info_url": info_url,
        }
        subject, html_body, text_body = await template_service.render_stored_or_default(
            org, TEMPLATE, context
        )

        invite = build_invite(
            record_id=record_id,
            on=scheduled_on,
            at=scheduled_at,
            zone=scheduling_timezone(org),
            location=", ".join(
                filter(
                    None,
                    [
                        context["office_name"],
                        context["office_address"],
                    ],
                )
            ),
            info_url=context["info_url"],
            sequence=int(datetime.now(timezone.utc).timestamp()),
        )

        await self._forget(record_id, keep=(scheduled_on, at_key))
        claimed = await self._claim(organization_id, record_id, scheduled_on, at_key)
        if not claimed and not again:
            await self.db.commit()
            return NoticeOutcome.ALREADY_SENT
        # No db=: the message-history row keeps the subject unencrypted, and
        # the rendered subject can name the member's screening. Without it no
        # template copies are looked up either, on top of
        # RECIPIENT_ONLY_TYPES refusing them.
        try:
            accepted, _failed = await self._send_with_invite(
                org, member_email, subject, html_body, text_body, invite
            )
        except Exception:
            if claimed:
                await self._release(record_id, scheduled_on, at_key)
            raise
        if accepted > 0:
            if not claimed:
                await self._stamp_sent(record_id, scheduled_on, at_key)
            await self.db.commit()
            logger.info(
                "Screening schedule notice sent | org={} record={}",
                organization_id,
                record_id,
            )
            return NoticeOutcome.SENT
        # A row an earlier save wrote is not this send's to remove.
        if claimed:
            await self._release(record_id, scheduled_on, at_key)
        return NoticeOutcome.FAILED

    @staticmethod
    async def _send_with_invite(
        org: Organization,
        to_email: str,
        subject: str,
        html_body: str,
        text_body: Optional[str],
        invite: str,
    ) -> Tuple[int, int]:
        """Send the confirmation with its ``.ics`` attached.

        ``send_email`` attaches files by path, so the invite is written to a
        private temporary directory for the length of the send and removed
        whatever happens — it names the member's appointment.
        """
        directory = tempfile.mkdtemp(prefix="screening-invite-")
        try:
            path = os.path.join(directory, INVITE_FILENAME)
            with open(path, "w", encoding="utf-8", newline="") as handle:
                handle.write(invite)
            return await EmailService(org).send_email(
                to_emails=[to_email],
                subject=subject,
                html_body=html_body,
                text_body=text_body or None,
                attachment_paths=[path],
            )
        finally:
            shutil.rmtree(directory, ignore_errors=True)
