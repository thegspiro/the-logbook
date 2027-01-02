"""
Who received each automated message, by message and by position.

Read from the two delivery logs rather than from the senders' recipient rules.
Each sender chooses its recipients in its own code (a hardcoded office group, a
module setting, a permission, the member themself), so a catalogue of those
rules would be a second copy that can disagree with what is sent. The logs
cannot: ``message_history`` records every email and ``notification_logs``
every in-app notification. The cost is that a message which was not sent in
the period is not listed, and that the logs say who received a message, not
why.

Owner decisions of 2026-12-11 this module implements:

- **View only.** Nothing here changes who receives a message.
- **Sensitive messages are counted, not attributed.** Performance evaluation,
  medical screening, leave, waiver and staffing clearance messages appear in the
  by-message list with their totals, but name no member and are left out of the
  by-position view.
- **Outside addresses are one count.** An address that belongs to no member
  (an applicant, a vendor, a static CC) is counted and never listed.
- **A position is credited by term history.** An email counts under a position
  only if the member held it when the email was sent
  (``member_position_terms``), not because they hold it today.
"""

import re
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Any, Iterable, Literal, Optional

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import email_fingerprint, email_fingerprints
from app.models.email_template import (
    EmailTemplate,
    MessageHistory,
    MessageHistoryStatus,
)
from app.models.event import Event
from app.models.member_position_term import MemberPositionTerm
from app.models.notification import (
    DepartmentMessage,
    MessageTargetType,
    NotificationChannel,
    NotificationLog,
)
from app.models.user import Organization, User
from app.services.retention_service import RetentionService
from app.utils.member_names import format_display_name

ReportChannel = Literal["email", "in_app"]

DEFAULT_REPORT_DAYS = 30
# The in-app log is kept forever unless a department sets a retention period,
# so the report needs a ceiling of its own.
MAX_REPORT_DAYS = 365

# A send with no template type (a one-off written in the app) and an in-app
# notification with no category still reached somebody, so each gets a row.
UNTYPED_KEY = "other"
_UNTYPED_LABELS: dict[str, str] = {
    "email": "Other emails (no template)",
    "in_app": "Other notifications (no category)",
}

# Matches both an email template type ("evaluation_overdue",
# "screening_scheduled", "leave_request_denied") and an in-app category
# ("leave_request", "medical_screening"). A waiver's in-app subject names the
# member and the session they asked to be excused from, so every waiver
# message is hidden too (owner decision, 2026-12-18).
_SENSITIVE_WORDS: frozenset[str] = frozenset(
    {"evaluation", "screening", "medical", "leave", "waiver"}
)

# Matched whole, because no one word of theirs is telling: "history_clearance"
# is about a record. Being sent a clearance message says the member was not
# cleared to staff, and roughly when, which this report's viewer may not be
# allowed to see.
_SENSITIVE_KEYS: frozenset[str] = frozenset({"staffing_clearance"})

# A template test goes to the admin who pressed the button, not to the
# message's recipients, and its history row carries the live template type.
# No column marks a test, so it is recognised by all three things
# ``send_test_email`` does: its subject, one address, and the admin recorded
# as sender. An automated send or a department message records no sender, so
# an announcement titled "[TEST] Pump testing" still counts.
TEST_SUBJECT_PREFIX = "[TEST] "
TEST_EMAIL_SUBJECT = "Test Email from The Logbook"

# In-app subject lines listed under one category. A subject that carries a
# name or a date makes a row of its own, so the list is cut off rather than
# allowed to run to hundreds.
MAX_SUBJECTS_PER_MESSAGE = 15


def is_sensitive_message(key: str) -> bool:
    """Whether a message's recipients must not be named."""
    # By word, not by prefix: "open_ended_leave_digest" and
    # "shift_evaluation_preceptor_link" do not start with theirs.
    return key in _SENSITIVE_KEYS or not _SENSITIVE_WORDS.isdisjoint(key.split("_"))


# In-app categories whose subject is fixed wording, a count, a date, or the
# name of something the whole department can already see (a stock item, a
# fiscal year, a training requirement). Only these list their subject lines:
# a subject is free text written by whichever service sent it, and many carry
# a member's name or a record's own words, which this report's viewer may not
# be allowed to read where they are kept. A category in neither set, and any
# added later, is hidden until somebody reads its subjects and decides
# (owner decision, 2026-12-18). tests/test_recipient_subject_categories.py
# fails on a category the code writes that is in neither.
SUBJECT_SAFE_CATEGORIES: frozenset[str] = frozenset(
    {
        "apparatus_unavailable",
        "budget_request_reminder",
        "budget_request_window",
        "campaign_public_names_waiting",
        "compliance_deadline_reminder",
        "compliance_noncompliant_notice",
        "critical_security_alert",
        "directory_accounts",
        "equipment_check",
        "external_shift_approval",
        "inventory_low_stock",
        "inventory_overdue_checkout",
        "inventory_ppe_retirement",
        "inventory_reorder",
        "inventory_shelf_audit",
        "inventory_supply_expiration",
        "open_shift_swap",
        "outside_database",
        "prospect_auto_purge",
        "prospect_hold_expiry",
        "shift_assignment",
        "shift_cancelled",
        "shift_checkout_reminder",
        "shift_confirmation",
        "shift_decline",
        "shift_finalized",
        "shift_generation_skips",
        "shift_reminder",
        "shift_report_followup",
        "shift_summary",
        "shift_swap",
        "shift_swap_cancelled",
        "shift_validation",
        "storefront_admin",
        "weather_alert",
    }
)

# Categories whose subject carries an event's title. Somebody typed it, so it
# is not fixed wording; the owner chose to show these (2026-12-22), except
# for a restricted event, whose title only its audience, organizers and
# event managers may read. Each row is therefore checked against its event,
# and one whose event cannot be found, or is restricted, lists no subject.
EVENT_TITLE_CATEGORIES: frozenset[str] = frozenset(
    {
        # The decision on one member's attendance request, with the event's
        # title. Shown by owner decision (2026-12-26); the report then says
        # whose request was approved or not.
        "attendance_request_update",
        # The notice asking an organizer to review a request. Its subject
        # names the member who asked as well as the event; shown by the same
        # owner decision.
        "attendance_request",
        "event_headcount",
        "event_reminder",
        "event_transfer",
        "event_unfilled_roles",
        "event_validation",
        "events",
        "series_end_reminder",
    }
)

# The same for a department message's title: listed when the message went to
# the whole department, not when it was addressed to chosen roles, statuses
# or members.
DEPARTMENT_MESSAGE_CATEGORY = "department_message"

SUBJECT_SAFE_CATEGORIES = (
    SUBJECT_SAFE_CATEGORIES | EVENT_TITLE_CATEGORIES | {DEPARTMENT_MESSAGE_CATEGORY}
)

# Every writer of an event notification links its row to "/events/<id>"; some
# also record the id in the row's metadata, which is read first.
_EVENT_URL = re.compile(r"/events/([0-9a-fA-F-]{36})(?:[/?#]|$)")


def event_id_of(action_url: Optional[str], metadata: Any) -> Optional[str]:
    """The event an in-app notification is about, if its row says."""
    if isinstance(metadata, dict):
        recorded = metadata.get("event_id")
        if isinstance(recorded, str) and recorded:
            return recorded
    match = _EVENT_URL.search(action_url or "")
    return match.group(1) if match else None


# Read and found to carry a name, a title or a record's text, or built where
# the wording could not be followed to one fixed form. Listing a category here
# changes nothing at run time (anything not safe is hidden); it records that
# the decision was made.
SUBJECT_HIDDEN_CATEGORIES: frozenset[str] = frozenset(
    {
        # The first 80 characters of the item, which may be from a closed
        # session.
        "action_items",
        # A member's, applicant's, donor's or outside contact's name.
        "member_archived",
        "outreach_feedback",
        "pledge_reminder",
        "prospect_inactivity",
        "prospect_withdrawn",
        "shift_swap_answered",
        "training",
        "training_submission",
        # Sent to one member about their own record: the subject says how it
        # was decided.
        "election_nomination",
        "time_off",
        "training_record_update",
        "training_submission_update",
        # A title somebody typed for a grant task, or a budget line with its
        # amount.
        "budget_amendment_pending",
        "budget_request_leadership_change",
        "grant_task_reminder",
        # The subject is passed in from several callers.
        "fiscal_year_close_due",
        "fiscal_year_start_due",
        "history",
        "inventory",
        "property_return",
        "security",
        "shift_swap_expired",
        "suggestions",
    }
)


def shows_subjects(key: str) -> bool:
    """Whether an in-app category's subject lines may be listed."""
    return key in SUBJECT_SAFE_CATEGORIES


def humanize_key(key: str) -> str:
    return key.replace("_", " ").strip().capitalize() or key


@dataclass(frozen=True)
class Delivery:
    """One message reaching one recipient. ``user_id`` None: not a member."""

    key: str
    user_id: Optional[str]
    sent_at: datetime
    subject: Optional[str] = None
    # True where the category lists its subjects but this row's was left
    # out: its event is restricted, or its message was not for everyone.
    subject_withheld: bool = False


@dataclass(frozen=True)
class Term:
    """One stretch during which a member held a position."""

    user_id: str
    position_key: str
    position_id: Optional[str]
    position_name: str
    started_at: datetime
    ended_at: Optional[datetime]

    def covers(self, moment: datetime) -> bool:
        if moment < self.started_at:
            return False
        return self.ended_at is None or moment < self.ended_at


@dataclass
class _Tally:
    count: int = 0
    last_sent_at: Optional[datetime] = None

    def add(self, sent_at: datetime) -> None:
        self.count += 1
        if self.last_sent_at is None or sent_at > self.last_sent_at:
            self.last_sent_at = sent_at


@dataclass
class _MessageAcc:
    total: _Tally = field(default_factory=_Tally)
    non_member_count: int = 0
    members: dict[str, _Tally] = field(default_factory=lambda: defaultdict(_Tally))
    positions: dict[str, int] = field(default_factory=lambda: defaultdict(int))
    subjects: dict[str, int] = field(default_factory=lambda: defaultdict(int))
    withheld_subjects: int = 0


@dataclass
class _PositionAcc:
    total: int = 0
    messages: dict[str, _Tally] = field(default_factory=lambda: defaultdict(_Tally))
    members: dict[str, int] = field(default_factory=lambda: defaultdict(int))


def _utc(value: datetime) -> datetime:
    """MySQL returns naive datetimes; every stored one is UTC."""
    return value if value.tzinfo else value.replace(tzinfo=timezone.utc)


def _ranked(
    rows: Iterable[dict[str, Any]], count: str = "count", name: str = "name"
) -> list[dict[str, Any]]:
    """Busiest first, then by name so equal counts keep a stable order."""
    return sorted(rows, key=lambda row: (-row[count], row[name]))


def build_recipient_report(
    *,
    channel: ReportChannel,
    days: int,
    max_days: int,
    since: datetime,
    until: datetime,
    deliveries: Iterable[Delivery],
    member_names: dict[str, str],
    terms: Iterable[Term],
    labels: dict[str, str],
) -> dict[str, Any]:
    """Fold deliveries into the by-message and by-position views.

    Pure, so the counting rules can be tested without a database. Both views
    come from this one pass so that they cannot disagree about a total.
    """
    terms_by_user: dict[str, list[Term]] = defaultdict(list)
    position_names: dict[str, str] = {}
    position_ids: dict[str, Optional[str]] = {}
    current_holders: dict[str, set[str]] = defaultdict(set)
    for term in terms:
        terms_by_user[term.user_id].append(term)
        position_names[term.position_key] = term.position_name
        position_ids[term.position_key] = term.position_id
        if term.ended_at is None and term.position_id is not None:
            current_holders[term.position_key].add(term.user_id)

    messages: dict[str, _MessageAcc] = defaultdict(_MessageAcc)
    positions: dict[str, _PositionAcc] = defaultdict(_PositionAcc)
    total = 0
    non_member_total = 0
    hidden_total = 0
    members_reached: set[str] = set()

    for delivery in deliveries:
        total += 1
        acc = messages[delivery.key]
        acc.total.add(delivery.sent_at)
        sensitive = is_sensitive_message(delivery.key)
        if delivery.user_id is None:
            acc.non_member_count += 1
            non_member_total += 1
            continue
        members_reached.add(delivery.user_id)
        if sensitive:
            hidden_total += 1
            continue
        if delivery.subject_withheld:
            acc.withheld_subjects += 1
        elif delivery.subject and shows_subjects(delivery.key):
            acc.subjects[delivery.subject] += 1
        acc.members[delivery.user_id].add(delivery.sent_at)
        for term in terms_by_user.get(delivery.user_id, ()):
            if not term.covers(delivery.sent_at):
                continue
            acc.positions[term.position_key] += 1
            position = positions[term.position_key]
            position.total += 1
            position.messages[delivery.key].add(delivery.sent_at)
            position.members[delivery.user_id] += 1

    def label_for(key: str) -> str:
        if key == UNTYPED_KEY:
            return _UNTYPED_LABELS[channel]
        return labels.get(key) or humanize_key(key)

    def name_of(user_id: str) -> str:
        return member_names.get(user_id) or "Former member"

    def current_position_names(user_id: str) -> list[str]:
        return sorted(
            {
                term.position_name
                for term in terms_by_user.get(user_id, ())
                if term.ended_at is None
            }
        )

    message_rows: list[dict[str, Any]] = []
    for key, acc in messages.items():
        sensitive = is_sensitive_message(key)
        message_rows.append(
            {
                "key": key,
                "label": label_for(key),
                "sensitive": sensitive,
                # The email view lists no subject lines, so it holds none back.
                "subjects_hidden": channel == "in_app"
                and not sensitive
                and not shows_subjects(key),
                "withheld_subject_count": acc.withheld_subjects,
                "total": acc.total.count,
                "member_count": len(acc.members),
                "non_member_count": acc.non_member_count,
                "last_sent_at": acc.total.last_sent_at,
                "recipients": _ranked(
                    (
                        {
                            "user_id": user_id,
                            "name": name_of(user_id),
                            "positions": current_position_names(user_id),
                            "count": tally.count,
                            "last_sent_at": tally.last_sent_at,
                        }
                        for user_id, tally in acc.members.items()
                    ),
                ),
                "positions": _ranked(
                    (
                        {
                            "position_id": position_ids[position_key],
                            "name": position_names[position_key],
                            "count": count,
                        }
                        for position_key, count in acc.positions.items()
                    ),
                ),
                "subjects": [
                    {"subject": subject, "count": count}
                    for subject, count in sorted(
                        acc.subjects.items(), key=lambda item: (-item[1], item[0])
                    )[:MAX_SUBJECTS_PER_MESSAGE]
                ],
            }
        )
    message_rows = _ranked(message_rows, count="total", name="label")

    # A position somebody holds today is listed even with nothing received,
    # so "the Chief got none" reads as an answer rather than a missing row.
    position_rows: list[dict[str, Any]] = []
    for position_key in set(positions) | set(current_holders):
        position_acc = positions.get(position_key, _PositionAcc())
        holders = current_holders.get(position_key, set())
        position_rows.append(
            {
                "position_id": position_ids[position_key],
                "name": position_names[position_key],
                "holders": sorted(
                    ({"user_id": u, "name": name_of(u)} for u in holders),
                    key=lambda row: row["name"],
                ),
                "total": position_acc.total,
                "messages": _ranked(
                    (
                        {
                            "key": key,
                            "label": label_for(key),
                            "count": tally.count,
                            "last_sent_at": tally.last_sent_at,
                        }
                        for key, tally in position_acc.messages.items()
                    ),
                    name="label",
                ),
                "members": _ranked(
                    (
                        {
                            "user_id": user_id,
                            "name": name_of(user_id),
                            "count": count,
                            "current": user_id in holders,
                        }
                        for user_id, count in position_acc.members.items()
                    ),
                ),
            }
        )
    position_rows = _ranked(position_rows, count="total")

    return {
        "channel": channel,
        "days": days,
        "max_days": max_days,
        "since": since,
        "until": until,
        "total": total,
        "member_count": len(members_reached),
        "non_member_count": non_member_total,
        "hidden_count": hidden_total,
        "messages": message_rows,
        "positions": position_rows,
    }


class RecipientReportService:
    def __init__(self, db: AsyncSession):
        self.db = db

    async def build(
        self,
        organization_id: str,
        channel: ReportChannel,
        days: int = DEFAULT_REPORT_DAYS,
        now: Optional[datetime] = None,
    ) -> dict[str, Any]:
        organization_id = str(organization_id)
        max_days = await self._max_days(organization_id, channel)
        days = max(1, min(days, max_days))
        until = now or datetime.now(timezone.utc)
        since = until - timedelta(days=days)

        members = await self._members(organization_id)
        if channel == "email":
            deliveries = await self._email_deliveries(organization_id, since, members)
            labels = await self._template_labels(organization_id)
        else:
            deliveries = await self._in_app_deliveries(
                organization_id, since, {m.id for m in members}
            )
            labels = {}

        return build_recipient_report(
            channel=channel,
            days=days,
            max_days=max_days,
            since=since,
            until=until,
            deliveries=deliveries,
            member_names={
                m.id: format_display_name(m.first_name, m.last_name, m.preferred_name)
                for m in members
            },
            terms=await self._terms(organization_id, since),
            labels=labels,
        )

    async def _max_days(self, organization_id: str, channel: ReportChannel) -> int:
        """The longest period the log can answer for.

        Past the retention period the rows are gone, and a count over a
        period the log no longer covers would read as "fewer were sent".
        """
        org = (
            await self.db.execute(
                select(Organization).where(Organization.id == organization_id)
            )
        ).scalar_one_or_none()
        record_class = "message_history" if channel == "email" else "notification_logs"
        kept: Optional[int] = None
        if org is not None:
            for item in RetentionService(self.db).get_policy(org):
                if item["record_class"] == record_class:
                    kept = item["effective_days"]
        # None is "keep forever". Either way the period stops at the ceiling
        # the endpoint validates against, so no offered period is refused.
        return min(kept or MAX_REPORT_DAYS, MAX_REPORT_DAYS)

    async def _members(self, organization_id: str) -> list[Any]:
        """Every member row of the department, former members included.

        A member who left during the period still received what was sent to
        them before they left, and dropping them would move those emails into
        the "not a member" count.
        """
        result = await self.db.execute(
            select(
                User.id,
                User.first_name,
                User.last_name,
                User.preferred_name,
                User.email,
                User.personal_email,
            ).where(User.organization_id == organization_id)
        )
        return list(result.all())

    async def _terms(self, organization_id: str, since: datetime) -> list[Term]:
        terms = MemberPositionTerm
        result = await self.db.execute(
            select(
                terms.user_id,
                terms.position_id,
                terms.position_name,
                terms.started_at,
                terms.ended_at,
            ).where(
                terms.organization_id == organization_id,
                (terms.ended_at.is_(None)) | (terms.ended_at >= since),
            )
        )
        return [
            Term(
                user_id=row.user_id,
                # A deleted position keeps its terms under the name it had,
                # with no id left to group them by.
                position_key=row.position_id or f"deleted:{row.position_name}",
                position_id=row.position_id,
                position_name=row.position_name,
                started_at=_utc(row.started_at),
                ended_at=_utc(row.ended_at) if row.ended_at else None,
            )
            for row in result.all()
        ]

    async def _template_labels(self, organization_id: str) -> dict[str, str]:
        result = await self.db.execute(
            select(EmailTemplate.template_type, EmailTemplate.name).where(
                EmailTemplate.organization_id == organization_id
            )
        )
        return {
            str(getattr(template_type, "value", template_type)): name
            for template_type, name in result.all()
            if name
        }

    async def _email_deliveries(
        self, organization_id: str, since: datetime, members: list[Any]
    ) -> list[Delivery]:
        # Addresses are encrypted at rest, so a member is matched by the
        # fingerprint the log stores for each To address. A member's personal
        # address counts as theirs: departure notices are sent to it.
        member_by_print: dict[str, str] = {}
        for member in members:
            for address in (member.email, member.personal_email):
                for fingerprint in email_fingerprints(address):
                    member_by_print.setdefault(fingerprint, member.id)

        result = await self.db.execute(
            select(
                MessageHistory.template_type,
                MessageHistory.recipient_fingerprints,
                MessageHistory.cc_emails,
                MessageHistory.bcc_emails,
                MessageHistory.recipient_count,
                MessageHistory.subject,
                MessageHistory.sent_by,
                MessageHistory.sent_at,
            ).where(
                MessageHistory.organization_id == organization_id,
                MessageHistory.sent_at >= since,
                # A failed send reached nobody.
                MessageHistory.status == MessageHistoryStatus.SENT,
            )
        )
        deliveries: list[Delivery] = []
        for row in result.all():
            subject = row.subject or ""
            if (
                row.sent_by is not None
                and (row.recipient_count or 0) <= 1
                and (
                    subject.startswith(TEST_SUBJECT_PREFIX)
                    or subject == TEST_EMAIL_SUBJECT
                )
            ):
                continue
            key = row.template_type or UNTYPED_KEY
            sent_at = _utc(row.sent_at)
            to_prints = list(dict.fromkeys(row.recipient_fingerprints or []))
            copy_prints = {
                copy_print
                for address in [*(row.cc_emails or []), *(row.bcc_emails or [])]
                if (copy_print := email_fingerprint(str(address)))
            }
            # EmailService sends one message per To address and puts the whole
            # CC and BCC list on each, so a copied address receives as many
            # emails as the row has To addresses. A To address that is also
            # copied gets its own message once, and the others' as copies.
            messages_sent = max(row.recipient_count or 0, len(to_prints), 1)
            received: dict[str, int] = defaultdict(int)
            outside = 0
            for fingerprint in dict.fromkeys([*to_prints, *copy_prints]):
                copies = messages_sent if fingerprint in copy_prints else 1
                member_id = member_by_print.get(fingerprint)
                if member_id is None:
                    outside += copies
                else:
                    # Two addresses of one member: the larger count already
                    # includes every message the smaller one saw.
                    received[member_id] = max(received[member_id], copies)
            # A row migrated from before fingerprints were stored may carry
            # fewer of them than it had recipients; the rest cannot be named.
            outside += max(0, (row.recipient_count or 0) - len(to_prints))
            for member_id, copies in received.items():
                deliveries.extend(
                    Delivery(key, member_id, sent_at) for _ in range(copies)
                )
            deliveries.extend(Delivery(key, None, sent_at) for _ in range(outside))
        return deliveries

    async def _in_app_deliveries(
        self, organization_id: str, since: datetime, member_ids: set[str]
    ) -> list[Delivery]:
        result = await self.db.execute(
            select(
                NotificationLog.category,
                NotificationLog.recipient_id,
                NotificationLog.subject,
                NotificationLog.sent_at,
                NotificationLog.action_url,
                NotificationLog.notification_metadata,
                NotificationLog.department_message_id,
            ).where(
                NotificationLog.organization_id == organization_id,
                NotificationLog.channel == NotificationChannel.IN_APP,
                NotificationLog.sent_at >= since,
            )
        )
        rows = result.all()

        event_ids: dict[int, Optional[str]] = {}
        message_ids: set[str] = set()
        for index, row in enumerate(rows):
            if row.category in EVENT_TITLE_CATEGORIES:
                event_ids[index] = event_id_of(
                    row.action_url, row.notification_metadata
                )
            elif row.category == DEPARTMENT_MESSAGE_CATEGORY:
                if row.department_message_id:
                    message_ids.add(row.department_message_id)
        open_events = await self._unrestricted_event_ids(
            organization_id, {eid for eid in event_ids.values() if eid}
        )
        open_messages = await self._department_wide_message_ids(
            organization_id, message_ids
        )

        deliveries: list[Delivery] = []
        for index, row in enumerate(rows):
            # A title is listed only when its record is found and is open to
            # the department: a row that names no event, or a deleted one,
            # is withheld rather than guessed at.
            if row.category in EVENT_TITLE_CATEGORIES:
                withheld = event_ids[index] not in open_events
            elif row.category == DEPARTMENT_MESSAGE_CATEGORY:
                withheld = row.department_message_id not in open_messages
            else:
                withheld = False
            deliveries.append(
                Delivery(
                    key=row.category or UNTYPED_KEY,
                    user_id=(
                        row.recipient_id if row.recipient_id in member_ids else None
                    ),
                    sent_at=_utc(row.sent_at),
                    subject=None if withheld else row.subject,
                    subject_withheld=withheld and bool(row.subject),
                )
            )
        return deliveries

    async def _unrestricted_event_ids(
        self, organization_id: str, event_ids: set[str]
    ) -> set[str]:
        if not event_ids:
            return set()
        result = await self.db.execute(
            select(Event.id).where(
                Event.organization_id == organization_id,
                Event.id.in_(event_ids),
                Event.is_restricted.is_(False),
                # A draft is seen only by event managers. A notice can
                # outlive one: an event may be taken back to a draft.
                Event.is_draft.isnot(True),
            )
        )
        return {str(event_id) for event_id in result.scalars()}

    async def _department_wide_message_ids(
        self, organization_id: str, message_ids: set[str]
    ) -> set[str]:
        if not message_ids:
            return set()
        result = await self.db.execute(
            select(DepartmentMessage.id).where(
                DepartmentMessage.organization_id == organization_id,
                DepartmentMessage.id.in_(message_ids),
                DepartmentMessage.target_type == MessageTargetType.ALL,
                # Deleting a message keeps its row and sets this.
                DepartmentMessage.deleted_at.is_(None),
            )
        )
        return {str(message_id) for message_id in result.scalars()}
