"""The daily medical clearance digest (owner decision, 2026-12-14).

Each morning everyone who holds ``medical_screening.view`` is emailed the
members seated in medical-gated seats over the next 14 days who will not be
cleared on the day of their shift, so the department can bring a screening up
to date, or move the member, before the shift rather than on the day.

What decides who is listed, and what each piece reuses:

* **Which seats** — the department's seat gate
  (``load_medical_clearance_rule``): the seats marked as needing clearance,
  when the gate is set to warn or block. Off, there is nothing to list.
* **Who holds one** — every live assignment, by the statuses the seat gate
  counts (``SchedulingService.INACTIVE_ASSIGNMENT_STATUSES``), of a current
  member (pitfall #32).
* **Whether they will be cleared** — ``MedicalScreeningService.duty_clearance``
  graded on the shift's own date, the same answer the seat gate and the roster
  badges give (pitfall #29). A member who is not cleared today is listed as
  well as one whose clearance lapses before the shift: either way they will
  not be cleared on the day.
* **Whether the department has it** — the Medical Screening module must be on
  and the ``medical_clearance_digest`` notification rule must not be switched
  off. With no rule it is on (pitfall #19).
* **Who receives it** — current members holding ``medical_screening.view``,
  the audience that already sees the roster badges, who have not muted
  ``EmailKind.SCHEDULING_DUTIES``.

What it says: the member's name, the shift date and the seat. Never the
requirement, a result or a date the screening lapses — the recipients can open
Medical Screening for that. The subject names nobody, since subjects reach
mail previews and logs, and the email is never copied to anyone
(``RECIPIENT_ONLY_TYPES``). Email only (pitfall #18): a bell entry is stored
in ``notification_logs`` in plaintext.

Run twice, it sends once (pitfall #36). The key is ``(organization_id,
recipient_id, digest_date)``, unique on ``medical_clearance_digest_sends``. A
run inserts that row, sends, and commits, one recipient at a time. A second run
the same day finds the row and skips; two runs at once collide on the unique
index, and the one that loses skips. A crash between the send and the commit
rolls the row back and that recipient is sent the digest again on the next
run: at least once, which is right for a reminder, where a duplicate is a
nuisance and a missed one is an uncleared member on a shift.
"""

import html
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from typing import Dict, List, Optional, Tuple
from uuid import UUID

from loguru import logger
from sqlalchemy import or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.dependencies import user_has_permission
from app.core.config import settings
from app.models.email_template import EmailTemplateType
from app.models.medical_screening import MedicalClearanceDigestSend
from app.models.notification import NotificationTrigger
from app.models.training import Shift, ShiftAssignment
from app.models.user import ACTIVE_ACCOUNT_STATUSES, Organization, User
from app.services.branding_service import email_logo_src
from app.services.email_policy import (
    EmailKind,
    department_required_kinds,
    member_receives_email,
)
from app.services.email_service import EmailService
from app.services.email_template_service import (
    EmailTemplateService,
    protected_template_link_problems,
)
from app.services.email_theme import fact, facts
from app.services.medical_screening_service import (
    DUTY_NOT_CLEARED,
    MedicalScreeningService,
)
from app.services.notification_rules import NotificationRuleResolver
from app.services.organization_service import OrganizationService
from app.services.scheduling_module_config_service import (
    department_seat_labels,
    load_medical_clearance_rule,
)
from app.services.scheduling_service import SchedulingService
from app.utils.org_timezone import org_today
from app.utils.positions import position_label

#: How far ahead the digest looks, counting today (owner decision 2026-12-14).
WINDOW_DAYS = 14
VIEW_PERMISSION = "medical_screening.view"
TEMPLATE = EmailTemplateType.MEDICAL_CLEARANCE_DIGEST
SCREENING_PATH = "/medical-screening?tab=compliance"


@dataclass(frozen=True)
class Uncleared:
    """One member, in one gated seat, who will not be cleared on the day."""

    shift_date: date
    member_name: str
    seat: str
    # Two members can share a name, so the count of members goes by id.
    member_id: str = field(default="", compare=False)


@dataclass(frozen=True)
class _Recipient:
    """What one send needs, copied off the row before the loop.

    Each send commits or rolls back on its own, and a rollback expires every
    loaded row; reading a column off one afterwards would lazy-load outside
    the async context.
    """

    user_id: str
    email: str
    name: str


def _seat_key(position) -> str:
    return str(getattr(position, "value", position) or "").strip().casefold()


def render_members(rows: List[Uncleared]) -> Tuple[str, str]:
    """The listed members as an HTML block and as plain text.

    Every value is escaped here, which is why ``members_html`` may be listed
    in ``RAW_HTML_VARIABLES``.
    """
    lines = [
        (row.member_name, f"{row.shift_date.strftime('%B %d, %Y')}", row.seat)
        for row in rows
    ]
    members_html = facts(
        [
            [
                fact(
                    html.escape(name),
                    f"{html.escape(day)} &middot; {html.escape(seat)}",
                )
            ]
            for name, day, seat in lines
        ]
    )
    members_text = "\n".join(f"- {name}, {day}, {seat}" for name, day, seat in lines)
    return members_html, members_text


class MedicalClearanceDigestService:
    """Sends one organization's daily medical clearance digest."""

    def __init__(self, db: AsyncSession):
        self.db = db

    async def _enabled(self, organization_id: str) -> bool:
        modules = await OrganizationService(self.db).get_enabled_modules(
            organization_id
        )
        if "medical_screening" not in modules.enabled_modules:
            return False
        return await NotificationRuleResolver(self.db).is_enabled(
            organization_id, NotificationTrigger.MEDICAL_CLEARANCE_DIGEST
        )

    async def uncleared_members(
        self, organization_id: str, today: date, now: Optional[datetime] = None
    ) -> List[Uncleared]:
        """Members in gated seats from ``today`` for ``WINDOW_DAYS`` days who
        will not be cleared on their shift's date, by date then name.

        A shift of ``today`` that ended before ``now`` is left out: there is
        nothing left to clear the member for.
        """
        now = now or datetime.now(timezone.utc)
        enforcement, gated = await load_medical_clearance_rule(self.db, organization_id)
        if enforcement == "off" or not gated:
            return []
        last_day = today + timedelta(days=WINDOW_DAYS - 1)
        rows = await self.db.execute(
            select(Shift.shift_date, ShiftAssignment.position, User)
            .join(Shift, Shift.id == ShiftAssignment.shift_id)
            .join(User, User.id == ShiftAssignment.user_id)
            .where(
                ShiftAssignment.organization_id == organization_id,
                Shift.organization_id == organization_id,
                User.organization_id == organization_id,
                Shift.shift_date >= today,
                Shift.shift_date <= last_day,
                or_(Shift.end_time.is_(None), Shift.end_time > now),
                ShiftAssignment.assignment_status.notin_(
                    SchedulingService.INACTIVE_ASSIGNMENT_STATUSES
                ),
                User.status.in_(ACTIVE_ACCOUNT_STATUSES),
                User.deleted_at.is_(None),
            )
        )
        by_date: Dict[date, List[Tuple[str, User]]] = defaultdict(list)
        for shift_date, position, member in rows.all():
            if _seat_key(position) in gated:
                by_date[shift_date].append(
                    (str(getattr(position, "value", position)).strip(), member)
                )
        if not by_date:
            return []

        labels = await department_seat_labels(self.db, organization_id)
        screening = MedicalScreeningService(self.db)
        # Keyed on the member's id, not the row shown: one member in two
        # shifts of a day is listed once, two members sharing a name twice.
        listed: Dict[Tuple[str, date, str], Uncleared] = {}
        for shift_date, held in by_date.items():
            states = await screening.duty_clearance(
                organization_id,
                sorted({str(member.id) for _, member in held}),
                as_of=shift_date,
            )
            for seat, member in held:
                if states.get(str(member.id)) == DUTY_NOT_CLEARED:
                    label = position_label(seat, labels)
                    listed[(str(member.id), shift_date, label)] = Uncleared(
                        shift_date=shift_date,
                        member_name=member.display_name or member.username,
                        seat=label,
                        member_id=str(member.id),
                    )
        return sorted(
            listed.values(), key=lambda u: (u.shift_date, u.member_name, u.seat)
        )

    async def _recipients(self, org: Organization) -> List[_Recipient]:
        members = (
            (
                await self.db.execute(
                    select(User)
                    .options(selectinload(User.positions))
                    .where(User.organization_id == str(org.id), User.is_active)
                )
            )
            .scalars()
            .all()
        )
        department_required = department_required_kinds(org)
        return [
            _Recipient(
                user_id=str(user.id),
                email=user.email,
                name=user.display_name or user.username or "there",
            )
            for user in members
            if user.email
            and user_has_permission(user, VIEW_PERMISSION)
            and member_receives_email(
                getattr(user, "notification_preferences", None),
                EmailKind.SCHEDULING_DUTIES,
                department_required,
            )
        ]

    async def _claim(self, organization_id: str, recipient_id: str, day: date) -> bool:
        """Insert the send row; False if another run has it."""
        try:
            async with self.db.begin_nested():
                self.db.add(
                    MedicalClearanceDigestSend(
                        organization_id=organization_id,
                        recipient_id=recipient_id,
                        digest_date=day,
                    )
                )
                await self.db.flush()
        except IntegrityError:
            return False
        return True

    async def _release(self, org: Organization) -> None:
        """Roll back one send's claim, keeping ``org`` usable.

        The rollback expires every loaded row, the organization the email is
        built from included.
        """
        await self.db.rollback()
        await self.db.refresh(org)

    async def send_digest(
        self, organization_id: UUID | str, today: Optional[date] = None
    ) -> Dict[str, int]:
        """Send this organization's digest for ``today`` (its own date).

        Returns ``{"digests_sent", "members_listed", "errors"}``.
        """
        org_id = str(organization_id)
        counts = {"digests_sent": 0, "members_listed": 0, "errors": 0}
        org: Optional[Organization] = await self.db.get(Organization, org_id)
        if org is None or not await self._enabled(org_id):
            return counts
        day = today or org_today(org)

        listed = await self.uncleared_members(org_id, day)
        member_count = len({entry.member_id for entry in listed})
        counts["members_listed"] = member_count
        if not listed:
            return counts
        template_service = EmailTemplateService(self.db)
        if await template_service.is_switched_off(org_id, TEMPLATE):
            return counts

        members_html, members_text = render_members(listed)
        already = set(
            (
                await self.db.execute(
                    select(MedicalClearanceDigestSend.recipient_id).where(
                        MedicalClearanceDigestSend.organization_id == org_id,
                        MedicalClearanceDigestSend.digest_date == day,
                    )
                )
            )
            .scalars()
            .all()
        )
        recipients = [
            r for r in await self._recipients(org) if r.user_id not in already
        ]
        email_service = EmailService(org)
        # An uploaded logo is stored as a data URI; the built-in logo markup
        # links to the hosted copy instead. A template that writes
        # {{organization_logo}} into its own image tag gets that same address,
        # which is also the one outside link the send check below allows.
        logo = email_logo_src(getattr(org, "logo", None))

        for recipient in recipients:
            if not await self._claim(org_id, recipient.user_id, day):
                continue
            try:
                context = {
                    "recipient_name": recipient.name,
                    "member_count": str(member_count),
                    "window_days": str(WINDOW_DAYS),
                    "members_html": members_html,
                    "members_text": members_text,
                    "screening_url": f"{settings.FRONTEND_URL}{SCREENING_PATH}",
                    "organization_logo": logo,
                }
                _subject, html_body, text_body = (
                    await template_service.render_stored_or_default(
                        org, TEMPLATE, context
                    )
                )
                # The subject is rendered again without the list: send_email
                # logs it, and the editor's refusal (digest_subject_problems)
                # does not reach a template saved some other way.
                subject, _html, _text = await template_service.render_stored_or_default(
                    org,
                    TEMPLATE,
                    {**context, "members_html": "", "members_text": ""},
                )
                # The saved template was checked as written; this checks what
                # it became. A department's logo address is the one link
                # outside this system the email may carry, and it holds no
                # member's data.
                if any(
                    link != logo for link in protected_template_link_problems(html_body)
                ):
                    logger.warning(
                        "Medical clearance digest not sent for org {}: the "
                        "rendered template links outside this system",
                        org_id,
                    )
                    await self._release(org)
                    counts["errors"] += 1
                    continue
                # No db=: the message-history row keeps the subject
                # unencrypted, and a department may reword the subject with
                # the list of uncleared members. Without it no template copies
                # are looked up either, on top of RECIPIENT_ONLY_TYPES
                # refusing them.
                accepted, _failed = await email_service.send_email(
                    to_emails=[recipient.email],
                    subject=subject,
                    html_body=html_body,
                    text_body=text_body or None,
                )
                if accepted > 0:
                    await self.db.commit()
                    counts["digests_sent"] += 1
                else:
                    # Not sent: release the claim so the next run tries again.
                    await self._release(org)
                    counts["errors"] += 1
            except Exception as exc:
                # The type, not the text: a refused recipient's exception text
                # is the address (pitfall #33).
                logger.error(
                    "Medical clearance digest failed for recipient {}: {}",
                    recipient.user_id,
                    type(exc).__name__,
                )
                await self._release(org)
                counts["errors"] += 1

        logger.info(
            "Medical clearance digest | org={} listed={} sent={} errors={}",
            org_id,
            counts["members_listed"],
            counts["digests_sent"],
            counts["errors"],
        )
        return counts
