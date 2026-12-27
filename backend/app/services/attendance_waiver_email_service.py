"""
Email for attendance waiver requests (owner decisions 2026-11-10).

One notice per entry in a request's decision log, each an editable template
(``email_templates_attendance_waivers``):

- **Submitted** → *requested*, to everyone the request is routed to: the
  policy's approver-position holders, falling back to the Chief and then to
  training managers, never the requester (``AttendanceWaiverService.recipients``
  is the one definition).
- **Approved, denied, Chief override** → *decided*, to the member.
- **Withdrawn** → *withdrawn*, to the approvers the request email actually
  reached, since only they have something to stop doing.

Each goes to one recipient per message, after the caller's commit, and never
fails the request: the member's request stands whether or not mail went out,
and the in-app prompt reaches every approver either way. Email is the channel
of record and no text is sent (CLAUDE.md pitfall #18).

**Preferences.** An approver's email is ``EmailKind.TRAINING_DUTIES``, which an
officer may switch off; the decision is the member's
``EmailKind.TRAINING_RECORD_CHANGES``, always sent, because it changes how
their attendance is graded.

**The decider's note** never goes in an email: the member's says where to
read it (``NOTE_BEHIND_SIGN_IN``), as the in-app notice does.

**Copies.** The template's default CC, CC positions and BCC each get a separate
message: no buttons, no category, no decider's note, and a sentence saying it
is a copy. Never a CC on the approver's own message.

**A second run is a no-op (pitfall #36).** Every send claims an
``AttendanceWaiverEmailSend`` row keyed by ``(action_id, recipient_key)``,
which is unique, before the email goes out; a retry, or a second worker,
finds the claim and sends nothing. A send that fails releases its claim, so a
retry can try it again. ``send_for_action`` takes only the log row's id, so
it can be re-run at any time.
"""

import calendar
import html as _html
from dataclasses import dataclass
from datetime import date, datetime, timezone
from typing import Dict, List, Optional, Sequence, Tuple

from loguru import logger
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.security import email_fingerprint
from app.core.utils import generate_uuid
from app.models.attendance_waiver import (
    AttendanceWaiverAction,
    AttendanceWaiverEmailSend,
    AttendanceWaiverRequest,
    AttendanceWaiverRequestAction,
    AttendanceWaiverWorkflow,
)
from app.models.email_template import EmailTemplateType
from app.models.user import Organization, User
from app.services.email_policy import (
    EmailKind,
    department_required_kinds,
    member_receives_email,
)
from app.services.email_service import EmailService
from app.services.email_template_service import EmailTemplateService

# Each workflow's request page, before the request id: the decision page
# reads only its own workflow's requests, so a meeting request opened at the
# training path is a 404. The engine's ``WorkflowSpec.decider_path`` reads
# this table too, so the in-app prompts and the emails cannot disagree.
# ``?action=`` only preselects the choice: opening the link decides nothing
# (see email_templates_attendance_waivers).
REQUEST_PATHS: Dict[AttendanceWaiverWorkflow, str] = {
    AttendanceWaiverWorkflow.TRAINING_SESSION: "/attendance-waivers",
    AttendanceWaiverWorkflow.BUSINESS_MEETING: "/meetings/waiver-requests",
}

# Shown in a copy where a value is left out on purpose.
NOT_IN_COPY = "Not included in this copy"
# What the member's decision email says in the note's place (owner decision
# 2026-11-30). A decider's note can be medical, so it stays behind sign-in,
# as the in-app notice already kept it. Filled into {{decision_note}} rather
# than taken out of the template, so a template a department edited stops
# carrying the note too.
NOTE_BEHIND_SIGN_IN = "Shown on the request page after you sign in"

APPROVER_KIND = EmailKind.TRAINING_DUTIES
MEMBER_KIND = EmailKind.TRAINING_RECORD_CHANGES

# (approvers, member) preference kinds per workflow. A meeting request is the
# secretary's and the President's event business, so its approvers are
# emailed under the event duties kind. The member's decision email, a denial
# above all, can end in a charged absence on the minutes, so it goes under the
# required record-changes kind, as training's does and as the meeting's
# question, reschedule and expiry notices already did (owner decisions
# 2026-11-23 and 2026-11-30): a member who turned event changes off was told
# a question had been asked but not that the request was denied.
_KINDS: Dict[AttendanceWaiverWorkflow, Tuple[EmailKind, EmailKind]] = {
    AttendanceWaiverWorkflow.TRAINING_SESSION: (APPROVER_KIND, MEMBER_KIND),
    AttendanceWaiverWorkflow.BUSINESS_MEETING: (EmailKind.EVENT_DUTIES, MEMBER_KIND),
}

_REQUESTED = "requested"
_DECIDED = "decided"
_WITHDRAWN = "withdrawn"

# Which template each notice uses, per workflow.
_TEMPLATES: Dict[AttendanceWaiverWorkflow, Dict[str, EmailTemplateType]] = {
    AttendanceWaiverWorkflow.TRAINING_SESSION: {
        _REQUESTED: EmailTemplateType.SESSION_WAIVER_REQUESTED,
        _DECIDED: EmailTemplateType.SESSION_WAIVER_DECIDED,
        _WITHDRAWN: EmailTemplateType.SESSION_WAIVER_WITHDRAWN,
    },
    AttendanceWaiverWorkflow.BUSINESS_MEETING: {
        _REQUESTED: EmailTemplateType.MEETING_WAIVER_REQUESTED,
        _DECIDED: EmailTemplateType.MEETING_WAIVER_DECIDED,
        _WITHDRAWN: EmailTemplateType.MEETING_WAIVER_WITHDRAWN,
    },
}

_NOTICE_FOR_ACTION = {
    AttendanceWaiverAction.SUBMITTED: _REQUESTED,
    AttendanceWaiverAction.APPROVED: _DECIDED,
    AttendanceWaiverAction.DENIED: _DECIDED,
    AttendanceWaiverAction.CHIEF_OVERRIDE: _DECIDED,
    AttendanceWaiverAction.WITHDRAWN: _WITHDRAWN,
}

_OUTCOMES = {
    AttendanceWaiverAction.APPROVED: ("Approved", "approved", "was approved"),
    AttendanceWaiverAction.DENIED: ("Denied", "denied", "was denied"),
    AttendanceWaiverAction.CHIEF_OVERRIDE: (
        "Approved on the Chief's override",
        "approved",
        "was approved by the Chief on review of a denial",
    ),
}


def user_key(user_id: str) -> str:
    return f"user:{user_id}"


def address_key(address: str) -> str:
    return f"addr:{email_fingerprint(address) or address.strip().casefold()}"


def request_url(
    workflow: AttendanceWaiverWorkflow,
    request_id: str,
    action: Optional[str] = None,
) -> str:
    base = (getattr(settings, "FRONTEND_URL", "") or "").rstrip("/")
    url = f"{base}{REQUEST_PATHS[workflow]}/{request_id}"
    return f"{url}?action={action}" if action else url


def queue_url(workflow: AttendanceWaiverWorkflow) -> str:
    """The workflow's list of waiver requests: the request page's path with no
    request id, which is where a series notice leads."""
    base = (getattr(settings, "FRONTEND_URL", "") or "").rstrip("/")
    return f"{base}{REQUEST_PATHS[workflow]}"


def _button(url: str, label: str, colour: str) -> str:
    """One call-to-action button. Colours are literal because the value is
    inserted after the template's colourway tokens are filled."""
    href = _html.escape(url, quote=True)
    return (
        '<table class="cta" role="presentation" cellpadding="0" '
        f'cellspacing="0"><tr><td class="cta-cell" bgcolor="{colour}" '
        f'style="background-color: {colour};"><a href="{href}" '
        f'class="cta-link" style="border: 1px solid {colour};">{label}</a>'
        "</td></tr></table>"
    )


def series_review_html(workflow: AttendanceWaiverWorkflow) -> str:
    """A series notice's one button, to the queue, as markup safe to insert
    unescaped. No Approve or Deny: one click must not preselect a choice for
    several requests, each of which is decided on its own."""
    return _button(queue_url(workflow), "Review requests", "#1d4ed8") + (
        '<p class="action-link">Each request is approved or denied on its own '
        "in the Logbook.</p>"
    )


def series_dates(days: Sequence[date]) -> str:
    """'November 20, November 27 and December 4, 2026': the dates in order,
    the year once when they share it, as ``_day_label`` writes one date."""
    ordered = sorted(days)
    one_year = len({d.year for d in ordered}) == 1
    labels = [
        f"{calendar.month_name[d.month]} {d.day}" + ("" if one_year else f", {d.year}")
        for d in ordered
    ]
    joined = (
        labels[0] if len(labels) == 1 else f"{', '.join(labels[:-1])} and {labels[-1]}"
    )
    return f"{joined}, {ordered[0].year}" if one_year and ordered else joined


# How long a series' session listing may run, in characters. The in-app
# notice stores it in a TEXT column (65,535 bytes); at four bytes a character
# this stays well inside it, and a decider reads a summary, not a ledger.
SERIES_LISTING_MAX_CHARS = 8000


def series_listing(sessions: Sequence[Tuple[str, date]]) -> str:
    """'"Drill": November 20 and December 4, 2026; "Night Drill": November 27,
    2026': each title once, in the order it first appears, with its dates.

    A series is usually one title, but a single occurrence can be renamed.
    Past ``SERIES_LISTING_MAX_CHARS`` the rest is counted, not listed: the
    queue the notice links to shows every request.
    """
    groups: Dict[str, List[date]] = {}
    for title, day in sessions:
        groups.setdefault(title, []).append(day)
    parts: List[str] = []
    used = shown = 0
    for title, days in groups.items():
        gap = 2 if parts else 0
        take = len(days)
        while take and used + gap + len(f'"{title}": {series_dates(days[:take])}') > (
            SERIES_LISTING_MAX_CHARS
        ):
            take -= 1
        if not take:
            break
        parts.append(f'"{title}": {series_dates(days[:take])}')
        used += gap + len(parts[-1])
        shown += take
        if take < len(days):
            break
    text = "; ".join(parts)
    rest = len(sessions) - shown
    if rest:
        more = f"and {rest} more session{'' if rest == 1 else 's'}"
        text = f"{text}; {more}" if text else more
    return text


def series_what(sessions: Sequence[Tuple[str, date]]) -> str:
    """What a series notice says the member asked to be excused from:
    '3 sessions of "Drill": November 20, November 27 and December 4, 2026',
    '2 sessions: "Drill": ...; "Night Drill": ...', or, for one session, as a
    single request's notice puts it: '"Drill" on November 20, 2026'."""
    if len(sessions) == 1:
        title, day = sessions[0]
        return f'"{title}" on {series_dates([day])}'
    one_title = len({title for title, _ in sessions}) == 1
    return (
        f"{len(sessions)} sessions{' of' if one_title else ':'} "
        f"{series_listing(sessions)}"
    )


SEVERAL_SESSIONS = "Several sessions, listed above"


def series_title(titles: Sequence[str]) -> str:
    """The Session line of a series notice's facts table, which prints beside
    the Date line: the series' title when every session shares it, otherwise
    a pointer to the summary, which pairs each title with its own dates.
    Naming the first title there would file the others' dates under it."""
    distinct = set(titles)
    if len(distinct) == 1:
        return next(iter(distinct))
    return SEVERAL_SESSIONS


def review_buttons_html(workflow: AttendanceWaiverWorkflow, request_id: str) -> str:
    """The Approve and Deny buttons, as markup safe to insert unescaped.

    Built from fixed text and the escaped URLs only.
    """
    approve = request_url(workflow, request_id, "approve")
    deny = request_url(workflow, request_id, "deny")
    return (
        _button(approve, "Approve", "#047857")
        + _button(deny, "Deny", "#b91c1c")
        + '<p class="action-link">Each button opens the request in the Logbook, '
        "where you confirm your decision.</p>"
    )


def own_review_html(workflow: AttendanceWaiverWorkflow, request_id: str) -> str:
    """The one button for an officer whose own request has nobody else to
    decide it, as markup safe to insert unescaped. No Deny: they approve it or
    withdraw it."""
    return _button(request_url(workflow, request_id), "Open request", "#1d4ed8") + (
        '<p class="action-link">Nobody else can decide this request. You can '
        "approve or withdraw it in the Logbook.</p>"
    )


def _day(value: date) -> str:
    # The format every other notice prints a date in (email_template_service
    # _DATE), which is also what a test send of these templates fills in.
    return value.strftime("%B %d, %Y")


@dataclass
class _Recipient:
    key: str
    email: str
    name: str
    is_copy: bool


class AttendanceWaiverEmails:
    def __init__(self, db: AsyncSession):
        self.db = db

    async def send_for_action(self, organization_id: str, action_id: str) -> int:
        """Send every email the log row ``action_id`` calls for; the count sent.

        Safe to call again: a recipient already sent to (or being sent to) is
        skipped. Never raises.
        """
        try:
            return await self._send_for_action(str(organization_id), str(action_id))
        except Exception:
            logger.exception(
                "Failed to email about waiver request action {}", action_id
            )
            try:
                await self.db.rollback()
            except Exception:
                logger.exception(
                    "Failed to reset the session after action {}", action_id
                )
            return 0

    async def send_for_series(
        self, organization_id: str, action_ids: Sequence[str]
    ) -> int:
        """The deciders' one email for a series submission; the count sent.

        ``action_ids`` are the SUBMITTED rows of the requests one submission
        made (``AttendanceWaiverService.submit_series``). The email is the
        department's request template, filled with the whole series and a
        button to the queue, and it is claimed against the earliest request's
        row, so a second call sends nothing more. Never raises.
        """
        try:
            return await self._send_for_series(
                str(organization_id), [str(a) for a in action_ids]
            )
        except Exception:
            logger.exception(
                "Failed to email about waiver series starting with action {}",
                action_ids[0] if action_ids else None,
            )
            try:
                await self.db.rollback()
            except Exception:
                logger.exception("Failed to reset the session after a series email")
            return 0

    async def send_for_series_decision(
        self, organization_id: str, action_ids: Sequence[str], member_path: str
    ) -> int:
        """The member's one email for approving several requests of a series
        at once; the count sent.

        ``action_ids`` are the APPROVED rows that one "Approve all" wrote
        (``AttendanceWaiverService.approve_series``). The email is the
        department's decided template, filled with every approved date, and
        it is claimed against the earliest request's row, so a second call
        sends nothing more. ``member_path`` is where the member's list of
        requests lives. Never raises.
        """
        try:
            return await self._send_for_series_decision(
                str(organization_id), [str(a) for a in action_ids], member_path
            )
        except Exception:
            logger.exception(
                "Failed to email about approving a waiver series starting with "
                "action {}",
                action_ids[0] if action_ids else None,
            )
            try:
                await self.db.rollback()
            except Exception:
                logger.exception(
                    "Failed to reset the session after a series decision email"
                )
            return 0

    async def send_for_series_withdrawal(
        self, organization_id: str, action_ids: Sequence[str]
    ) -> int:
        """The officers' one email for a member withdrawing several requests
        of a series at once; the count sent.

        ``action_ids`` are the WITHDRAWN rows one "Withdraw all" wrote
        (``AttendanceWaiverService.withdraw_series``). The email is the
        department's withdrawn template, filled with every session withdrawn
        (owner decision 2026-12-15), sent to the officers the series request
        reached, and claimed against the earliest request's row, so a second
        call sends nothing more. Never raises.
        """
        try:
            return await self._send_for_series_withdrawal(
                str(organization_id), [str(a) for a in action_ids]
            )
        except Exception:
            logger.exception(
                "Failed to email about withdrawing a waiver series starting with "
                "action {}",
                action_ids[0] if action_ids else None,
            )
            try:
                await self.db.rollback()
            except Exception:
                logger.exception(
                    "Failed to reset the session after a series withdrawal email"
                )
            return 0

    async def _series_pairs(
        self, org_id: str, action_ids: List[str], action: AttendanceWaiverAction
    ) -> List[Tuple[AttendanceWaiverRequestAction, AttendanceWaiverRequest]]:
        """The log rows ``action_ids`` of kind ``action`` with their requests,
        earliest session first: the first is the row a series email is
        claimed against."""
        if not action_ids:
            return []
        rows = await self.db.execute(
            select(AttendanceWaiverRequestAction, AttendanceWaiverRequest)
            .join(
                AttendanceWaiverRequest,
                AttendanceWaiverRequest.id == AttendanceWaiverRequestAction.request_id,
            )
            .where(
                AttendanceWaiverRequestAction.id.in_(action_ids),
                AttendanceWaiverRequestAction.organization_id == org_id,
                AttendanceWaiverRequestAction.action == action,
                AttendanceWaiverRequest.organization_id == org_id,
            )
            .order_by(
                AttendanceWaiverRequest.event_start_snapshot,
                AttendanceWaiverRequest.id,
            )
        )
        return [(a, r) for a, r in rows.all()]

    async def _send_for_series_decision(
        self, org_id: str, action_ids: List[str], member_path: str
    ) -> int:
        pairs = await self._series_pairs(
            org_id, action_ids, AttendanceWaiverAction.APPROVED
        )
        if not pairs:
            return 0
        anchor_action, anchor = pairs[0]
        requests = [request for _, request in pairs]
        template_type = _TEMPLATES.get(anchor.workflow, {}).get(_DECIDED)
        organization = await self.db.get(Organization, org_id)
        if template_type is None or organization is None:
            return 0
        primary = await self._primary(
            org_id, organization, anchor, anchor_action, _DECIDED
        )
        copies = await self._copies(org_id, template_type, primary)
        names = await self._names(org_id, [anchor.user_id, anchor_action.actor_id])
        member_name = names.get(str(anchor.user_id), "A member")
        base = (getattr(settings, "FRONTEND_URL", "") or "").rstrip("/")

        service = EmailService(organization)
        sent = 0
        for recipient in primary + copies:
            context = self._series_decided_context(
                requests,
                anchor_action,
                recipient,
                member_name,
                names,
                f"{base}{member_path}",
                any(action.note for action, _ in pairs),
            )
            if await self._send_once(
                service,
                org_id,
                anchor,
                anchor_action,
                recipient,
                template_type,
                context,
            ):
                sent += 1
        return sent

    async def _send_for_series_withdrawal(
        self, org_id: str, action_ids: List[str]
    ) -> int:
        pairs = await self._series_pairs(
            org_id, action_ids, AttendanceWaiverAction.WITHDRAWN
        )
        if not pairs:
            return 0
        anchor_action, anchor = pairs[0]
        requests = [request for _, request in pairs]
        template_type = _TEMPLATES.get(anchor.workflow, {}).get(_WITHDRAWN)
        organization = await self.db.get(Organization, org_id)
        if template_type is None or organization is None:
            return 0
        # The officers the series request reached (``_asked`` counts the
        # series' one request email for each of its requests).
        primary = await self._primary(
            org_id, organization, anchor, anchor_action, _WITHDRAWN
        )
        copies = await self._copies(org_id, template_type, primary)
        names = await self._names(org_id, [anchor.user_id])
        member_name = names.get(str(anchor.user_id), "A member")

        service = EmailService(organization)
        sent = 0
        for recipient in primary + copies:
            context = self._series_withdrawn_context(requests, recipient, member_name)
            if await self._send_once(
                service,
                org_id,
                anchor,
                anchor_action,
                recipient,
                template_type,
                context,
            ):
                sent += 1
        return sent

    async def _send_for_series(self, org_id: str, action_ids: List[str]) -> int:
        pairs = await self._series_pairs(
            org_id, action_ids, AttendanceWaiverAction.SUBMITTED
        )
        if not pairs:
            return 0
        anchor_action, anchor = pairs[0]
        requests = [request for _, request in pairs]
        template_type = _TEMPLATES.get(anchor.workflow, {}).get(_REQUESTED)
        organization = await self.db.get(Organization, org_id)
        if template_type is None or organization is None:
            return 0
        primary = await self._primary(
            org_id, organization, anchor, anchor_action, _REQUESTED
        )
        copies = await self._copies(org_id, template_type, primary)
        names = await self._names(org_id, [anchor.user_id])
        member_name = names.get(str(anchor.user_id), "A member")

        service = EmailService(organization)
        sent = 0
        for recipient in primary + copies:
            context = self._series_context(requests, recipient, member_name)
            if await self._send_once(
                service,
                org_id,
                anchor,
                anchor_action,
                recipient,
                template_type,
                context,
            ):
                sent += 1
        return sent

    async def _send_for_action(self, org_id: str, action_id: str) -> int:
        action = (
            await self.db.execute(
                select(AttendanceWaiverRequestAction).where(
                    AttendanceWaiverRequestAction.id == action_id,
                    AttendanceWaiverRequestAction.organization_id == org_id,
                )
            )
        ).scalar_one_or_none()
        if action is None:
            return 0
        notice = _NOTICE_FOR_ACTION.get(action.action)
        request = (
            await self.db.execute(
                select(AttendanceWaiverRequest).where(
                    AttendanceWaiverRequest.id == action.request_id,
                    AttendanceWaiverRequest.organization_id == org_id,
                )
            )
        ).scalar_one_or_none()
        if notice is None or request is None:
            return 0
        template_type = _TEMPLATES.get(request.workflow, {}).get(notice)
        if template_type is None:
            return 0
        organization = await self.db.get(Organization, org_id)
        if organization is None:
            return 0

        primary = await self._primary(org_id, organization, request, action, notice)
        copies = await self._copies(org_id, template_type, primary)
        names = await self._names(org_id, [request.user_id, action.actor_id])
        member_name = names.get(str(request.user_id), "A member")

        service = EmailService(organization)
        sent = 0
        for recipient in primary + copies:
            context = self._context(
                notice, request, action, recipient, member_name, names
            )
            if await self._send_once(
                service, org_id, request, action, recipient, template_type, context
            ):
                sent += 1
        return sent

    # ------------------------------------------------------------------
    # Who is told
    # ------------------------------------------------------------------

    async def _primary(
        self,
        org_id: str,
        organization: Organization,
        request: AttendanceWaiverRequest,
        action: AttendanceWaiverRequestAction,
        notice: str,
    ) -> List[_Recipient]:
        approver_kind, member_kind = _KINDS[request.workflow]
        if notice == _REQUESTED:
            from app.services.attendance_waiver_service import (
                AttendanceWaiverService,
            )

            # Routed by the request's own workflow's positions and fallbacks.
            waivers = AttendanceWaiverService(self.db, request.workflow)
            policy = await waivers.get_policy(org_id)
            users = await waivers.recipients(org_id, request, policy)
            kind = approver_kind
        elif notice == _DECIDED:
            users = await self._users(org_id, [str(request.user_id)])
            kind = member_kind
        else:
            users = await self._users(org_id, await self._asked(org_id, request))
            kind = approver_kind
        required = department_required_kinds(organization)
        return [
            _Recipient(user_key(str(u.id)), u.email, u.display_name, False)
            for u in users
            if u.email
            and member_receives_email(u.notification_preferences, kind, required)
        ]

    async def _asked(self, org_id: str, request: AttendanceWaiverRequest) -> List[str]:
        """The approvers the request email reached.

        A request made with its series was emailed once for the whole series,
        claimed against the series' earliest request, so the series' sends
        count for each of its requests.
        """
        request_ids = [str(request.id)]
        if request.series_batch_id:
            request_ids = [
                str(i)
                for i in (
                    await self.db.execute(
                        select(AttendanceWaiverRequest.id).where(
                            AttendanceWaiverRequest.organization_id == org_id,
                            AttendanceWaiverRequest.series_batch_id
                            == request.series_batch_id,
                        )
                    )
                )
                .scalars()
                .all()
            ]
        rows = await self.db.execute(
            select(AttendanceWaiverEmailSend.recipient_key)
            .join(
                AttendanceWaiverRequestAction,
                AttendanceWaiverRequestAction.id == AttendanceWaiverEmailSend.action_id,
            )
            .where(
                AttendanceWaiverEmailSend.organization_id == org_id,
                AttendanceWaiverEmailSend.request_id.in_(request_ids),
                AttendanceWaiverEmailSend.is_copy.is_(False),
                AttendanceWaiverEmailSend.sent_at.is_not(None),
                AttendanceWaiverRequestAction.action
                == AttendanceWaiverAction.SUBMITTED,
            )
        )
        return sorted(
            {key.split(":", 1)[1] for (key,) in rows.all() if key.startswith("user:")}
        )

    async def _users(self, org_id: str, ids: Sequence[str]) -> List[User]:
        if not ids:
            return []
        rows = await self.db.execute(
            select(User)
            .where(User.id.in_(list(ids)), User.organization_id == org_id)
            .order_by(User.last_name, User.first_name)
        )
        return [u for u in rows.scalars().all() if u.is_active]

    async def _copies(
        self,
        org_id: str,
        template_type: EmailTemplateType,
        primary: List[_Recipient],
    ) -> List[_Recipient]:
        cc, bcc = await EmailTemplateService(self.db).stored_copy_recipients(
            org_id, template_type
        )
        taken = {r.email.strip().casefold() for r in primary}
        copies: List[_Recipient] = []
        for address in cc + bcc:
            folded = address.strip().casefold()
            if folded in taken:
                continue
            taken.add(folded)
            copies.append(_Recipient(address_key(address), address, "", True))
        return copies

    async def _names(self, org_id: str, ids: Sequence[Optional[str]]) -> Dict[str, str]:
        users = await self._users_any(org_id, [str(i) for i in ids if i])
        return {str(u.id): u.display_name for u in users}

    async def _users_any(self, org_id: str, ids: Sequence[str]) -> List[User]:
        if not ids:
            return []
        rows = await self.db.execute(
            select(User).where(User.id.in_(list(ids)), User.organization_id == org_id)
        )
        return list(rows.scalars().all())

    # ------------------------------------------------------------------
    # What they are told
    # ------------------------------------------------------------------

    @staticmethod
    def _context(
        notice: str,
        request: AttendanceWaiverRequest,
        action: AttendanceWaiverRequestAction,
        recipient: _Recipient,
        member_name: str,
        names: Dict[str, str],
    ) -> Dict[str, str]:
        title = request.event_title_snapshot
        day = _day(request.session_date)

        def link(choice: Optional[str] = None) -> str:
            return request_url(request.workflow, str(request.id), choice)

        copy_note = (
            " You are receiving a copy for the department's records; no action "
            "is needed from you."
        )
        context: Dict[str, str] = {
            "recipient_name": recipient.name or "there",
            "member_name": member_name,
            "session_title": title,
            "session_date": day,
        }
        if notice == _REQUESTED:
            summary = f'{member_name} asked to be excused from "{title}" on {day}.'
            # The office that may decide its own request, with nobody else to ask.
            own = recipient.key == user_key(str(request.user_id))
            context.update(
                {
                    "summary": summary
                    + (
                        copy_note
                        if recipient.is_copy
                        else (
                            " Approve or withdraw it."
                            if own
                            else " Approve or deny it."
                        )
                    ),
                    "reason_provided": "Yes" if request.reason else "No",
                    "category": (
                        NOT_IN_COPY
                        if recipient.is_copy
                        else (request.category or "None given")
                    ),
                    "review_buttons_html": (
                        ""
                        if recipient.is_copy
                        else (own_review_html if own else review_buttons_html)(
                            request.workflow, str(request.id)
                        )
                    ),
                    "review_links_text": (
                        "No action is needed from you."
                        if recipient.is_copy
                        else (
                            f"Approve or withdraw it: {link()}"
                            if own
                            else f"Approve: {link('approve')}\n"
                            f"Deny: {link('deny')}\n"
                            "Each link opens the request in the Logbook, where "
                            "you confirm your decision."
                        )
                    ),
                }
            )
        elif notice == _DECIDED:
            outcome, word, phrase = _OUTCOMES[action.action]
            whose = f"{member_name}'s request" if recipient.is_copy else "Your request"
            context.update(
                {
                    "summary": f'{whose} to be excused from "{title}" on {day} '
                    f"{phrase}." + (copy_note if recipient.is_copy else ""),
                    "outcome": outcome,
                    "outcome_word": word,
                    "decided_by": names.get(str(action.actor_id), "An officer"),
                    "decision_note": (
                        NOT_IN_COPY
                        if recipient.is_copy
                        else (NOTE_BEHIND_SIGN_IN if action.note else "None")
                    ),
                    "request_url": link(),
                }
            )
        else:
            context["summary"] = (
                f'{member_name} withdrew their request to be excused from "{title}" '
                f"on {day}." + (copy_note if recipient.is_copy else "")
            )
        return context

    @staticmethod
    def _series_context(
        requests: Sequence[AttendanceWaiverRequest],
        recipient: _Recipient,
        member_name: str,
    ) -> Dict[str, str]:
        """The request template's values for a whole series: the same keys
        as one request's, so a template a department edited still fills in,
        with every date and one button to the queue."""
        first = requests[0]
        dates = series_dates([r.session_date for r in requests])
        what = series_what([(r.event_title_snapshot, r.session_date) for r in requests])
        copy_note = (
            " You are receiving a copy for the department's records; no action "
            "is needed from you."
        )
        return {
            "recipient_name": recipient.name or "there",
            "member_name": member_name,
            "session_title": series_title([r.event_title_snapshot for r in requests]),
            "session_date": dates,
            "summary": f"{member_name} asked to be excused from {what}."
            + (
                copy_note
                if recipient.is_copy
                else " Each request is approved or denied on its own."
            ),
            # One submission, so one answer for every request in it.
            "reason_provided": "Yes" if first.reason else "No",
            "category": (
                NOT_IN_COPY if recipient.is_copy else (first.category or "None given")
            ),
            "review_buttons_html": (
                "" if recipient.is_copy else series_review_html(first.workflow)
            ),
            "review_links_text": (
                "No action is needed from you."
                if recipient.is_copy
                else (
                    f"Review the requests: {queue_url(first.workflow)}\n"
                    "Each request is approved or denied on its own in the "
                    "Logbook."
                )
            ),
        }

    @staticmethod
    def _series_decided_context(
        requests: Sequence[AttendanceWaiverRequest],
        action: AttendanceWaiverRequestAction,
        recipient: _Recipient,
        member_name: str,
        names: Dict[str, str],
        member_url: str,
        noted: bool,
    ) -> Dict[str, str]:
        """The decided template's values for several approvals at once: the
        same keys as one decision's, so a template a department edited still
        fills in, with every approved date and a link to the member's list."""
        several = len(requests) > 1
        what = series_what([(r.event_title_snapshot, r.session_date) for r in requests])
        noun = "requests" if several else "request"
        whose = f"{member_name}'s {noun}" if recipient.is_copy else f"Your {noun}"
        outcome, word, _ = _OUTCOMES[AttendanceWaiverAction.APPROVED]
        copy_note = (
            " You are receiving a copy for the department's records; no action "
            "is needed from you."
        )
        return {
            "recipient_name": recipient.name or "there",
            "member_name": member_name,
            "session_title": series_title([r.event_title_snapshot for r in requests]),
            "session_date": series_dates([r.session_date for r in requests]),
            "summary": f"{whose} to be excused from {what} "
            f"{'were' if several else 'was'} approved."
            + (copy_note if recipient.is_copy else ""),
            "outcome": outcome,
            "outcome_word": word,
            "decided_by": names.get(str(action.actor_id), "An officer"),
            # One note was given for the whole batch; as for one decision,
            # it stays behind sign-in.
            "decision_note": (
                NOT_IN_COPY
                if recipient.is_copy
                else (NOTE_BEHIND_SIGN_IN if noted else "None")
            ),
            "request_url": member_url,
        }

    @staticmethod
    def _series_withdrawn_context(
        requests: Sequence[AttendanceWaiverRequest],
        recipient: _Recipient,
        member_name: str,
    ) -> Dict[str, str]:
        """The withdrawn template's values for several withdrawals at once:
        the same keys as one withdrawal's, so a template a department edited
        still fills in, naming every session withdrawn."""
        several = len(requests) > 1
        what = series_what([(r.event_title_snapshot, r.session_date) for r in requests])
        copy_note = (
            " You are receiving a copy for the department's records; no action "
            "is needed from you."
        )
        return {
            "recipient_name": recipient.name or "there",
            "member_name": member_name,
            "session_title": series_title([r.event_title_snapshot for r in requests]),
            "session_date": series_dates([r.session_date for r in requests]),
            "summary": f"{member_name} withdrew their "
            f"{'requests' if several else 'request'} to be excused from {what}."
            + (copy_note if recipient.is_copy else ""),
        }

    # ------------------------------------------------------------------
    # Sending once
    # ------------------------------------------------------------------

    async def _send_once(
        self,
        service: EmailService,
        org_id: str,
        request: AttendanceWaiverRequest,
        action: AttendanceWaiverRequestAction,
        recipient: _Recipient,
        template_type: EmailTemplateType,
        context: Dict[str, str],
    ) -> bool:
        """Claim, send, then stamp or release. False when already claimed."""
        claim = AttendanceWaiverEmailSend(
            id=generate_uuid(),
            organization_id=org_id,
            request_id=str(request.id),
            action_id=str(action.id),
            recipient_key=recipient.key,
            is_copy=recipient.is_copy,
        )
        try:
            # The unique (action_id, recipient_key) is what stops a second
            # run: an existing claim, committed or in flight, refuses this one.
            async with self.db.begin_nested():
                self.db.add(claim)
                await self.db.flush()
        except IntegrityError:
            return False
        await self.db.commit()

        try:
            sent = await service.send_attendance_waiver_notice(
                template_type,
                recipient.email,
                context,
                db=self.db,
                organization_id=org_id,
            )
        except Exception:
            logger.exception(
                "Waiver email for action {} to {} raised", action.id, recipient.key
            )
            sent = False

        if sent:
            claim.sent_at = datetime.now(timezone.utc)
        else:
            # Released, so a retry can try this recipient again.
            await self.db.delete(claim)
        await self.db.commit()
        return sent
