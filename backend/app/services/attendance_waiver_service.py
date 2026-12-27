"""
Attendance waiver requests: the request engine, and its two workflows.

A member asks to be excused from one session that counts against them; an
approver decides (owner decisions, 2026-11-10). There is one engine and two
policies: ``WorkflowSpec`` says what differs between the training workflow
and the business-meeting one (where the policy is stored, which events can be
asked about, who the routing falls back to), and everything else below is
written once for both (CLAUDE.md pitfall #29). The rules:

- **Off until an officer saves a policy.** The training policy lives in
  ``organizations.settings["training"]["session_waiver_policy"]`` and the
  meeting one in ``organizations.settings["meetings"]["waiver_policy"]``; both
  are read through ``policy_from_settings``, so a missing or malformed value
  is the disabled default (CLAUDE.md pitfall #19).
- **Only a session that counts against the member.** For training, a
  TRAINING event, not cancelled, whose training session is linked to a
  SESSION_ATTENDANCE requirement that grades this member
  (``ComplianceGrading.for_member``); a member exempt from compliance has
  nothing to excuse. For meetings, a BUSINESS_MEETING event, not cancelled,
  that no leave of absence already excuses and the Secretary has not already
  waived. Either way a member who checked in has nothing to excuse.
- **One live request per member and session**, enforced by the unique
  ``live_key``. Withdrawing frees it; a denial does not.
- **A deadline the department chooses**, compared in UTC.
- **An optional cap**, per calendar year or any rolling 12 months, counting
  approved requests by session date. Pending requests do not count, so the cap
  is enforced when a request is approved, under a lock (pitfall #27). A
  Chief's override is not blocked by it, but counts toward it.
- **Routing**: the holders of the chosen positions; failing them, the
  workflow's fallback office (the Chief for training, the Secretary for
  meetings); failing that, the holders of the workflow's manage permission.
  A Chief or a President may always decide. Never the requester, but for the
  office that may excuse itself (next).
  ``_route_ids`` is the one definition, read by both the recipients and
  ``may_decide``.
- **The Chief's and the President's own requests** (owner decision,
  2026-11-13) skip that chain: each is decided by the holders of the other
  office, and when that office is vacant by the member the policy names as
  ``chief_alternate_user_id``. With neither, the request cannot be submitted
  (``_officer_route``), because nobody could decide it.
- **One office per workflow may decide its own request** (owner decision,
  2026-12-26): the President a business meeting's, the Chief a training
  session's, since most bylaws give that office the authority to approve them
  (``WorkflowSpec.self_excusing_slugs``). It is still sent to the other office,
  which may decide it too, and is logged under the officer's own name. The
  Chief on a meeting, the President on a training session, and every other
  approver still never decide their own.
- **The first decision is final**, except that a Chief may override a denial,
  with a reason, and never on their own request.
- **CC positions are informed, never asked.** After a final decision the
  holders of the policy's ``cc_position_ids`` get the outcome, without the
  reason, category or note (``_copy_decision``); they cannot open the request.

**Lock order.** Every write locks the requester's ``users`` row before the
request row. Submitting has to take the member's row first (there is no request
row yet), so the decisions do the same; taking them in the other order would
let an approval and a submission by the same member deadlock. Where a write
also needs the event, it takes it between the two, shared: submitting (so a
cancellation cannot slip between the check and the insert) and approving a
meeting request (so ``MeetingsService.create_from_event``, which holds the
event exclusively while it builds the minutes record, either sees the approval
or is seen by it). The writers that lock the event exclusively (cancelling,
deleting, building the minutes record) never take a ``users`` row, so the
order cannot cycle.

**No gap lock another member's write needs.** The member's row serializes only
that member's writes, so any range a write locks must be that member's alone:
a gap shared with another member is held by both and blocks both inserts, and
InnoDB kills one with a 1213. Submitting therefore takes no locking read of the
requests at all (``_assess``), and the approval's cap count is pinned to the
member's own index range (``_approved_dates``).

Approved training requests reach grading through the waiver loaders as
``SOURCE_SESSION_EXCUSAL`` (``training_waiver_service``); nothing here touches
a grader. An approved meeting request is written onto the minutes record as
the ``MeetingAttendee`` waiver the Secretary grants by hand
(``grant_meeting_waiver``), with a standard text rather than the member's
words, and carried onto a minutes record created later by
``MeetingsService.create_from_event``.
"""

import calendar
import copy
import html
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from datetime import timezone as dt_timezone
from typing import (
    Any,
    Dict,
    Iterable,
    List,
    Literal,
    Mapping,
    Optional,
    Sequence,
    Set,
    Tuple,
)
from zoneinfo import ZoneInfo

from loguru import logger
from sqlalchemy import and_, false, func
from sqlalchemy import inspect as sa_inspect
from sqlalchemy import or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.dependencies import user_has_permission
from app.core.audit import log_audit_event
from app.core.config import settings as app_settings
from app.core.constants import (
    CHIEF_POSITION_SLUGS,
    PRESIDENT_POSITION_SLUGS,
    SECRETARY_POSITION_SLUGS,
)
from app.core.database import async_session_factory
from app.core.event_audience import INCLUDE_RESTRICTED
from app.core.utils import generate_uuid
from app.models.attendance_waiver import (
    AttendanceWaiverAction,
    AttendanceWaiverAttachment,
    AttendanceWaiverEmailSend,
    AttendanceWaiverRequest,
    AttendanceWaiverRequestAction,
    AttendanceWaiverStatus,
    AttendanceWaiverWorkflow,
    live_key_for,
)
from app.models.event import Event, EventRSVP, EventType
from app.models.meeting import AttendanceRecordedVia, Meeting, MeetingAttendee
from app.models.notification import NotificationChannel, NotificationLog
from app.models.training import (
    TrainingRecord,
    TrainingRequirement,
    TrainingSession,
    TrainingSessionRequirement,
    TrainingStatus,
    TrainingWaiver,
)
from app.models.user import (
    MemberLeaveOfAbsence,
    Organization,
    Position,
    User,
)
from app.schemas.attendance_waiver import (
    MAX_ATTACHMENTS,
    MAX_SERIES_REQUESTS,
    MAX_TEXT_LENGTH,
    MEETING_POLICY_KEY,
    MEETING_POLICY_SECTION,
    POLICY_KEY,
    POLICY_SECTION,
    AttendanceWaiverPolicy,
    CapPeriod,
    QueueState,
    policy_from_settings,
)
from app.services.attendance_waiver_email_service import (
    REQUEST_PATHS,
    AttendanceWaiverEmails,
    series_what,
    user_key,
)
from app.services.email_policy import (
    EmailKind,
    department_required_kinds,
    member_receives_email,
)
from app.services.event_audience_service import EventAudienceService
from app.services.file_storage_service import StoredFile
from app.services.notifications_service import NotificationsService
from app.services.requirement_override_service import holds_chief_position
from app.services.training_compliance import (
    is_session_attendance,
    load_compliance_grading,
    member_join_date,
    session_counts_for,
)
from app.utils.held_positions import member_holds_position
from app.utils.org_scoping import assert_all_in_org
from app.utils.org_timezone import (
    local_date,
    local_day_start_utc,
    resolve_scheduling_timezone,
    to_local,
)

TRAINING_WORKFLOW = AttendanceWaiverWorkflow.TRAINING_SESSION
MEETING_WORKFLOW = AttendanceWaiverWorkflow.BUSINESS_MEETING
# The (organization, member, date) index; the cap's locking read is pinned to
# it (see _approved_dates).
MEMBER_INDEX = "ix_attendance_waiver_requests_org_user_date"
# The last step of each routing chain.
TRAINING_MANAGE = "training.manage"
MEETINGS_MANAGE = "meetings.manage"

# What an approved meeting request writes into ``meeting_attendees``. Never
# the member's own words: that column is plain text and is shown on the
# voting and ballot screens, while the member's reason stays encrypted on the
# request.
MEETING_WAIVER_TEXT = "Excused: approved request"

# In-app categories. Metadata carries waiver_request_id so every decider's
# prompt can be archived once any one of them decides.
REVIEW_PROMPT_CATEGORY = "attendance_waiver_request"
MEMBER_UPDATE_CATEGORY = "attendance_waiver_update"
# A final decision copied to the holders of the policy's CC positions. Not
# archived with the prompts: it is a record of the outcome, not a task.
CC_NOTICE_CATEGORY = "attendance_waiver_cc"
PROMPT_METADATA_KEY = "waiver_request_id"
# A series submission's one prompt per decider carries this instead, naming
# the series; it is archived once nothing in the series is left to decide.
SERIES_PROMPT_METADATA_KEY = "waiver_series_batch_id"

_DEADLINE_OFFSETS = {
    "24h_after_end": timedelta(hours=24),
    "7d_after_end": timedelta(days=7),
}


# Where each action falls in a request's life, to order a log whose times tie.
# The evaluation figures order a request's log by it too.
WAIVER_ACTION_ORDER = {
    AttendanceWaiverAction.SUBMITTED: 0,
    AttendanceWaiverAction.WITHDRAWN: 1,
    AttendanceWaiverAction.APPROVED: 1,
    AttendanceWaiverAction.DENIED: 1,
    AttendanceWaiverAction.CHIEF_OVERRIDE: 2,
    AttendanceWaiverAction.VOIDED: 3,
    AttendanceWaiverAction.INFO_REQUESTED: 1,
    AttendanceWaiverAction.MEMBER_RESPONDED: 1,
    AttendanceWaiverAction.RESCHEDULED: 1,
    AttendanceWaiverAction.MEMBER_CONFIRMED: 1,
    AttendanceWaiverAction.EXPIRED: 3,
}


class AttendanceWaiverNotFound(LookupError):
    """The event or request does not exist for this caller in their organization."""


@dataclass
class SeriesApproval:
    """What one "Approve all" did: the requests it approved, earliest first,
    and those it left pending, each with the reason it could not approve it."""

    approved: List["AttendanceWaiverRequest"]
    left: List[Tuple["AttendanceWaiverRequest", str]]


@dataclass(frozen=True)
class WorkflowSpec:
    """What differs between the two workflows; everything else is shared."""

    workflow: AttendanceWaiverWorkflow
    # Where the policy is stored: settings[policy_section][policy_key].
    policy_section: str
    policy_key: str
    # The only kind of event a request can be about.
    event_type: EventType
    # The routing chain's step after the chosen positions, and its last step.
    fallback_slugs: Tuple[str, ...]
    manage_permission: str
    # The office whose holders may decide their own request (owner decision,
    # 2026-12-26); the Secretary's direct grant on a meeting reads it too.
    self_excusing_slugs: Tuple[str, ...]
    audit_category: str
    # Words for the refusals and notices.
    session_noun: str
    default_title: str
    # Where a decider's prompt leads, before the request id.
    decider_path: str
    # Where the member's notice leads once the event is gone.
    member_fallback_url: str
    # The email-preference kinds a decider's and a member's notices are sent
    # under (CLAUDE.md pitfall #18: the email goes with the in-app row).
    decider_email_kind: EmailKind
    member_email_kind: EmailKind
    # The kind for a member's notice that changes how their attendance is
    # graded: the expiry (the session now counts as missed), a moved start
    # (the approval is cleared and, unanswered, expires as a miss) and a
    # decider's question (unanswered, it expires as a miss). For both
    # workflows this is the required record-changes kind (for training the one
    # the decision email already uses), so a member who turned reminders or
    # event changes off is still told (CLAUDE.md pitfall #18; owner, 2026-11-23
    # for meetings). A void is not one: its session is not held.
    member_record_email_kind: EmailKind
    # The reminder to a member who declined a session that counts and has
    # not asked to be excused (attendance_waiver_decline_reminders). A
    # reminder the member may turn off (owner decision 2026-11-30), unless
    # the department made the kind required.
    decline_reminder_email_kind: EmailKind
    # Whether a request may carry documents. Only training has the upload
    # routes and the retention sweep; a meeting policy cannot ask for them.
    takes_documents: bool


TRAINING_SPEC = WorkflowSpec(
    workflow=TRAINING_WORKFLOW,
    policy_section=POLICY_SECTION,
    policy_key=POLICY_KEY,
    event_type=EventType.TRAINING,
    fallback_slugs=tuple(CHIEF_POSITION_SLUGS),
    manage_permission=TRAINING_MANAGE,
    self_excusing_slugs=tuple(CHIEF_POSITION_SLUGS),
    audit_category="training",
    session_noun="training session",
    default_title="Training session",
    decider_path=REQUEST_PATHS[TRAINING_WORKFLOW],
    member_fallback_url="/training/my-training",
    decider_email_kind=EmailKind.TRAINING_DUTIES,
    member_email_kind=EmailKind.TRAINING_REMINDERS,
    member_record_email_kind=EmailKind.TRAINING_RECORD_CHANGES,
    decline_reminder_email_kind=EmailKind.TRAINING_REMINDERS,
    takes_documents=True,
)

MEETING_SPEC = WorkflowSpec(
    workflow=MEETING_WORKFLOW,
    policy_section=MEETING_POLICY_SECTION,
    policy_key=MEETING_POLICY_KEY,
    event_type=EventType.BUSINESS_MEETING,
    fallback_slugs=tuple(SECRETARY_POSITION_SLUGS),
    manage_permission=MEETINGS_MANAGE,
    self_excusing_slugs=tuple(PRESIDENT_POSITION_SLUGS),
    audit_category="meetings",
    session_noun="business meeting",
    default_title="Business meeting",
    decider_path=REQUEST_PATHS[MEETING_WORKFLOW],
    member_fallback_url="/events",
    decider_email_kind=EmailKind.EVENT_DUTIES,
    member_email_kind=EmailKind.EVENT_CHANGES,
    # Owner decision 2026-11-23: required, as for training, because each of
    # these notices can end in a charged absence on the minutes.
    member_record_email_kind=EmailKind.TRAINING_RECORD_CHANGES,
    decline_reminder_email_kind=EmailKind.EVENT_REMINDERS,
    takes_documents=False,
)

SPECS: Dict[AttendanceWaiverWorkflow, WorkflowSpec] = {
    TRAINING_WORKFLOW: TRAINING_SPEC,
    MEETING_WORKFLOW: MEETING_SPEC,
}


def meeting_waiver_text(category: Optional[str]) -> str:
    """The waiver reason an approved meeting request writes: standard words
    and the department's own category label, never the member's reason."""
    return f"{MEETING_WAIVER_TEXT} ({category})" if category else MEETING_WAIVER_TEXT


def _now() -> datetime:
    """The current time; a seam the deadline tests patch."""
    return datetime.now(dt_timezone.utc)


def _utc(value: datetime) -> datetime:
    """A stored time read as UTC; MySQL hands DATETIME back naive."""
    return value.replace(tzinfo=dt_timezone.utc) if value.tzinfo is None else value


def _clean(text: Optional[str]) -> Optional[str]:
    """Trimmed free text; empty becomes None."""
    return (text or "").strip() or None


# ---------------------------------------------------------------------------
# The cap, as pure functions
# ---------------------------------------------------------------------------


def add_months(day: date, months: int) -> date:
    """``day`` moved by whole months, clamped to the end of a shorter month."""
    index = day.month - 1 + months
    year, month = day.year + index // 12, index % 12 + 1
    return date(year, month, min(day.day, calendar.monthrange(year, month)[1]))


def rolling_window_end(start: date) -> date:
    """The last day of the 12-month span that begins on ``start``."""
    return add_months(start, 12) - timedelta(days=1)


def calendar_year_used(dates: Iterable[date], day: date) -> int:
    """Approved waivers in ``day``'s calendar year.

    ``dates`` are session dates, which are already the department's local
    dates, so this is the department's calendar year.
    """
    return sum(1 for d in dates if d.year == day.year)


def rolling_used(dates: Iterable[date], day: date) -> int:
    """The most approved waivers in any 12-month span that contains ``day``.

    The rolling rule is that no 12-month span may hold more approved waivers
    than the cap, so approving one dated ``day`` is safe exactly when every
    span containing ``day`` has room. Only spans starting on ``day`` or on one
    of the ``dates`` need checking: sliding any other span's start forward to
    the next of those loses nothing from its front and can only gain at its
    end. Future dates count: a request may be approved before its session.
    """
    ordered = sorted(dates)
    starts = {day} | {d for d in ordered if d <= day <= rolling_window_end(d)}
    best = 0
    for start in starts:
        end = rolling_window_end(start)
        best = max(best, sum(1 for d in ordered if start <= d <= end))
    return best


def cap_used(period: CapPeriod, dates: Iterable[date], day: date) -> int:
    """What ``day``'s session would be counted against under ``period``."""
    if period == "rolling_12_months":
        return rolling_used(dates, day)
    return calendar_year_used(dates, day)


def remaining(cap: Optional[int], used: Optional[int]) -> Optional[int]:
    """Waivers left; None when there is no cap."""
    if cap is None:
        return None
    return max(cap - (used or 0), 0)


def deadline_for(preset: str, event: Event) -> datetime:
    """The last moment a request for ``event`` is accepted, in UTC.

    A request must arrive strictly before it.
    """
    return deadline_from(preset, event.start_datetime, event.end_datetime)


def deadline_from(preset: str, start: datetime, end: datetime) -> datetime:
    """``deadline_for`` for a session known by its times alone."""
    if preset in _DEADLINE_OFFSETS:
        return _utc(end) + _DEADLINE_OFFSETS[preset]
    return _utc(start)


# An undecided request closes on its own (owner decision, 2026-11-13): "seven
# days from the day of the event".
EXPIRY_DAYS = 7
# The latest deadline a department can choose; expiry never comes before it.
EXPIRY_DEADLINE_PRESET = "7d_after_end"


def expires_at_for(
    session_date: date,
    tz: ZoneInfo,
    event: Optional[Event],
    reconfirm_requested_at: Optional[datetime] = None,
) -> datetime:
    """The instant a still-pending request for this session expires, in UTC.

    The one definition, read by the expiry sweep and by every response
    (``expires_at``), so no screen works it out for itself (pitfall #29). It
    is the later of the end of the seventh day after the session on the
    department's calendar (the next local midnight, so a DST day is bounded by
    the calendar, not by arithmetic) and the moment a ``7d_after_end``
    deadline would close for the event, while the event exists: the second
    term means a request can never expire while it could still be submitted,
    which matters for a session that runs past its own start date.

    A request waiting on the member to confirm a moved start
    (``reconfirm_requested_at``) also stays open for ``EXPIRY_DAYS`` after it
    was asked. A start corrected weeks after the session is still a move (owner
    decision, 2026-11-13), and measured from the session alone that request
    would already be overdue, so the next sweep would charge the member before
    they could answer.
    """
    candidates = [
        local_day_start_utc(session_date + timedelta(days=EXPIRY_DAYS + 1), tz)
    ]
    if event is not None:
        candidates.append(deadline_for(EXPIRY_DEADLINE_PRESET, event))
    if reconfirm_requested_at is not None:
        candidates.append(_utc(reconfirm_requested_at) + timedelta(days=EXPIRY_DAYS))
    return max(candidates)


#: What already covers a training session for a member on leave
#: (``_training_leave_covers``): a leave of absence, or a training waiver.
LeaveCover = Literal["leave", "waiver"]


def _cap_period_label(period: CapPeriod, day: date, noun: str = "session") -> str:
    """Where the cap is counted for a session on ``day``, for a sentence."""
    if period == "rolling_12_months":
        return f"in a 12-month span that includes this {noun}"
    return f"in {day.year}"


# ---------------------------------------------------------------------------
# Results
# ---------------------------------------------------------------------------


@dataclass
class Eligibility:
    """Whether a member may ask, and the terms the request form needs."""

    event_id: str
    allowed: bool
    policy: AttendanceWaiverPolicy
    refusal_code: Optional[str] = None
    refusal: Optional[str] = None
    deadline: Optional[datetime] = None
    session_date: Optional[date] = None
    cap_used: Optional[int] = None
    cap_remaining: Optional[int] = None
    existing: Optional[AttendanceWaiverRequest] = None
    # Training only: a leave of absence or a training waiver already covers
    # the session. The member may still ask (owner decision, 2026-11-30), so
    # this is a warning, not a refusal; a declined RSVP then needs no note and
    # opens no request, and no decline reminder is sent.
    on_leave: bool = False
    leave_notice: Optional[str] = None
    # Series answer only: approving this and every earlier allowed occurrence
    # of the series would take the member past their limit.
    beyond_cap: bool = False

    def as_response(self) -> dict:
        return {
            "event_id": self.event_id,
            "allowed": self.allowed,
            "refusal_code": self.refusal_code,
            "refusal": self.refusal,
            "deadline": self.deadline,
            "deadline_preset": self.policy.deadline,
            "session_date": self.session_date,
            "cap": self.policy.cap,
            "cap_period": self.policy.cap_period,
            "cap_used": self.cap_used,
            "on_leave": self.on_leave,
            "leave_notice": self.leave_notice,
            "cap_remaining": self.cap_remaining,
            "categories": list(self.policy.categories),
            "category_required": self.policy.category_required,
            "reason_text": self.policy.reason_text,
            "attachment": self.policy.attachment,
            "existing_request_id": str(self.existing.id) if self.existing else None,
            "existing_request_status": (
                self.existing.status.value if self.existing else None
            ),
            "beyond_cap": self.beyond_cap,
        }


@dataclass
class _DeciderPool:
    """Who the routing chain can reach in one organization, by member id.

    ``configured``, ``fallback`` (the workflow's fallback office: the Chief
    for training, the Secretary for meetings) and ``chiefs`` are current
    active holders; ``managers`` (holders of the workflow's manage
    permission) is loaded only when the chain falls through to it.
    """

    configured: Set[str]
    fallback: Set[str]
    chiefs: Set[str]
    managers: Optional[Set[str]] = None
    # The routed set per requester, so a page of requests routes each
    # requester once.
    routed: Dict[str, Set[str]] = field(default_factory=dict)
    # Current active holders of the President's office.
    presidents: Set[str] = field(default_factory=set)
    # The policy's named alternate, only while they are a current member.
    alternate: Optional[str] = None
    # Holders of the office that may decide its own request in this workflow:
    # the Chief for training, the President for meetings. Always among
    # ``chiefs`` or ``presidents``.
    self_excusing: Set[str] = field(default_factory=set)


def _officer_route(pool: _DeciderPool, requester_id: str) -> Optional[Set[str]]:
    """Who a request from the Chief or the President goes to; None for anyone else.

    Owner decision, 2026-11-13: the Chief's own request goes to the President,
    the President's to the Chief, and the department's chosen positions and
    fallbacks do not apply. A member holding both offices is decided by any
    other holder of either. When the other office has no holder but the
    requester, the policy's named alternate decides; an empty set means nobody
    can, and submitting is refused (``_no_decider_refusal``).

    The office that may decide its own request (``pool.self_excusing``) is
    routed its own only when nobody else can be, so that someone is prompted;
    it may decide it either way (``_may_decide_in``).
    """
    requester = str(requester_id)
    is_chief = requester in pool.chiefs
    is_president = requester in pool.presidents
    if not (is_chief or is_president):
        return None
    other: Set[str] = set()
    if is_chief:
        other |= pool.presidents
    if is_president:
        other |= pool.chiefs
    other.discard(requester)
    if other:
        return other
    if pool.alternate and pool.alternate != requester:
        return {pool.alternate}
    return {requester} & pool.self_excusing


class AttendanceWaiverService:
    """The engine, bound to one workflow.

    Every read and write is confined to ``workflow``: a request of the other
    workflow is not found, and the cap counts only this workflow's approvals.
    """

    def __init__(
        self,
        db: AsyncSession,
        workflow: AttendanceWaiverWorkflow = TRAINING_WORKFLOW,
    ):
        self.db = db
        self.spec = SPECS[workflow]
        self.workflow = workflow

    # ------------------------------------------------------------------
    # Policy
    # ------------------------------------------------------------------

    async def get_policy(self, organization_id: str) -> AttendanceWaiverPolicy:
        settings = (
            await self.db.execute(
                select(Organization.settings).where(
                    Organization.id == str(organization_id)
                )
            )
        ).scalar_one_or_none()
        section = (
            settings.get(self.spec.policy_section)
            if isinstance(settings, dict)
            else None
        )
        raw = section.get(self.spec.policy_key) if isinstance(section, dict) else None
        policy = policy_from_settings(raw)
        if not self.spec.takes_documents and policy.attachment != "off":
            # Only a direct API save before 2026-11-21 could have stored one,
            # and it refused every submission (there is nowhere to upload).
            # Read as off rather than rewritten; the next save stores off.
            policy = policy.model_copy(update={"attachment": "off"})
        return policy

    async def save_policy(
        self, organization_id: str, policy: AttendanceWaiverPolicy, actor: User
    ) -> AttendanceWaiverPolicy:
        org_id = str(organization_id)
        if not self.spec.takes_documents and policy.attachment != "off":
            raise ValueError(
                f"{self.spec.default_title} requests do not take documents; "
                "set attachments to off."
            )
        await assert_all_in_org(
            self.db, Position, policy.approver_position_ids, org_id, label="position"
        )
        await assert_all_in_org(
            self.db, Position, policy.cc_position_ids, org_id, label="copy-to position"
        )
        if policy.chief_alternate_user_id and (
            await self._current_member_id(org_id, policy.chief_alternate_user_id)
            is None
        ):
            raise ValueError(
                "The alternate who decides the Chief's or President's own "
                "request must be a current member of the department."
            )
        # Locked so a concurrent settings save cannot write back a copy taken
        # before this one.
        organization = (
            await self.db.execute(
                select(Organization)
                .where(Organization.id == org_id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalar_one_or_none()
        if organization is None:
            raise AttendanceWaiverNotFound("Organization not found")
        # Deep copy: a shallow one shares the nested section with the
        # committed state, and the reassignment would be skipped (#12).
        settings = copy.deepcopy(organization.settings or {})
        section = settings.get(self.spec.policy_section)
        if not isinstance(section, dict):
            section = {}
        section[self.spec.policy_key] = policy.model_dump(mode="json")
        settings[self.spec.policy_section] = section
        organization.settings = settings
        await self._audit(
            "attendance_waiver_policy_updated",
            actor,
            {
                "workflow": self.workflow.value,
                "enabled": policy.enabled,
                "deadline": policy.deadline,
                "cap": policy.cap,
                "cap_period": policy.cap_period,
                "category_count": len(policy.categories),
                "category_required": policy.category_required,
                "reason_text": policy.reason_text,
                "attachment": policy.attachment,
                "attachment_retention_days": policy.attachment_retention_days,
                "approver_position_ids": list(policy.approver_position_ids),
                "cc_position_ids": list(policy.cc_position_ids),
                "chief_alternate_user_id": policy.chief_alternate_user_id,
            },
        )
        await self.db.commit()
        return policy

    async def alternate_options(self, organization_id: str) -> dict:
        """The members the policy may name as the Chief's and President's
        alternate, and the stored alternate with whether they still qualify.

        The stored one is reported even once they are no longer current (and
        so absent from ``members``), so the screen can say who was named and
        warn that nobody stands in for a vacant office.
        """
        org_id = str(organization_id)
        members = (
            (
                await self.db.execute(
                    select(User)
                    .where(User.organization_id == org_id, User.is_active)
                    .order_by(User.last_name, User.first_name, User.id)
                )
            )
            .scalars()
            .all()
        )
        policy = await self.get_policy(org_id)
        stored = None
        if policy.chief_alternate_user_id:
            alternate_id = policy.chief_alternate_user_id
            name = (await self._names(org_id, [alternate_id])).get(alternate_id)
            stored = {
                "id": alternate_id,
                "name": name,
                "current": any(str(m.id) == alternate_id for m in members),
            }
        return {
            "members": [{"id": str(m.id), "name": m.display_name} for m in members],
            "alternate": stored,
        }

    # ------------------------------------------------------------------
    # Eligibility
    # ------------------------------------------------------------------

    async def eligibility(
        self, organization_id: str, member: User, event_id: str
    ) -> Eligibility:
        org_id = str(organization_id)
        policy = await self.get_policy(org_id)
        event = await self._event(org_id, event_id)
        loaded = await self._member(org_id, member.id)
        return await self._assess(org_id, loaded, event, policy)

    async def series_eligibility(
        self, organization_id: str, member: User, event_id: str
    ) -> List[Eligibility]:
        """The answer to ``eligibility`` for each occurrence of a series.

        For the request form's "apply to the series" (owner decision
        2026-12-05): one request per occurrence, each decided on its own. The
        occurrences are the ones the series RSVP answers for
        (``EventService.rsvp_to_series``): the series' parent and children
        that are still to start and not cancelled, found from any occurrence
        of it; drafts are left out, as members cannot see them. An event
        outside a series is a series of one.

        ``beyond_cap`` marks an allowed occurrence that would be past the
        member's limit if every earlier allowed one were approved, so the
        form can warn before sending. It refuses nothing: the limit is
        enforced when a request is approved, as for a single request.
        """
        org_id = str(organization_id)
        policy = await self.get_policy(org_id)
        anchor = await self._event(org_id, event_id)
        loaded = await self._member(org_id, member.id)
        parent_id = str(anchor.recurrence_parent_id or anchor.id)
        occurrences = (
            (
                await self.db.execute(
                    select(Event)
                    .where(
                        Event.organization_id == org_id,
                        Event.is_cancelled.is_(False),
                        Event.is_draft.isnot(True),
                        Event.start_datetime > _now(),
                        or_(
                            Event.id == parent_id,
                            Event.recurrence_parent_id == parent_id,
                        ),
                    )
                    .order_by(Event.start_datetime.asc(), Event.id.asc())
                )
            )
            .scalars()
            .all()
        )
        answers = [
            await self._assess(org_id, loaded, event, policy) for event in occurrences
        ]
        if policy.cap is not None:
            counted = await self._approved_dates(org_id, loaded.id, lock=False)
            for answer in answers:
                if not answer.allowed or answer.session_date is None:
                    continue
                used = cap_used(policy.cap_period, counted, answer.session_date)
                answer.beyond_cap = used >= policy.cap
                counted.append(answer.session_date)
        return answers

    async def _assess(
        self,
        org_id: str,
        member: User,
        event: Event,
        policy: AttendanceWaiverPolicy,
    ) -> Eligibility:
        """Everything that decides whether ``member`` may ask about ``event``.

        Every read here is a plain read, on a submission too. A locking read
        of a ``live_key`` that does not exist yet, or of a range of the
        member's requests, takes a gap lock, and gap locks span other
        members' keys: two members submitting at once each held the gap the
        other's insert needed, and one got a 1213 deadlock and a 500. Neither
        read needs a lock to be right. A stale miss on ``live_key`` reaches
        the insert and is refused there by the unique key (``submit``), and
        the cap is enforced at approval; here it is the member's early answer.
        """
        tz = await resolve_scheduling_timezone(self.db, org_id)
        session_day = local_date(event.start_datetime, tz)
        deadline = deadline_for(policy.deadline, event)
        existing = await self._live_request(org_id, member.id, event.id)
        used: Optional[int] = None
        if policy.cap is not None:
            used = cap_used(
                policy.cap_period,
                await self._approved_dates(org_id, member.id, lock=False),
                session_day,
            )
        result = Eligibility(
            event_id=str(event.id),
            allowed=False,
            policy=policy,
            deadline=deadline,
            session_date=session_day,
            cap_used=used,
            cap_remaining=remaining(policy.cap, used),
            existing=existing,
        )

        def refuse(code: str, message: str) -> Eligibility:
            result.refusal_code = code
            result.refusal = message
            return result

        noun = self.spec.session_noun
        if not policy.enabled:
            return refuse(
                "disabled",
                f"This department does not take requests to be excused from "
                f"{noun}s.",
            )
        if event.event_type != self.spec.event_type:
            code = (
                "not_training"
                if self.workflow == TRAINING_WORKFLOW
                else ("not_meeting")
            )
            return refuse(code, f"Only a {noun} can be excused.")
        if event.is_cancelled:
            return refuse("cancelled", f"This {noun} was cancelled.")
        # Its deciders are the department's officers, not its audience: a
        # request would put the meeting in front of people it is hidden from.
        if event.is_restricted:
            return refuse(
                "restricted",
                f"This {noun} is restricted to an audience and does not take "
                f"requests to be excused.",
            )
        counting: List[TrainingRequirement] = []
        not_counted = await self._not_counted_refusal(
            org_id, member, event, session_day, counting
        )
        if not_counted is not None:
            return refuse(*not_counted)
        if existing is not None:
            return refuse(
                "already_requested",
                f"You have already asked to be excused from this {noun}.",
            )
        if await self._checked_in(org_id, member.id, event.id):
            return refuse(
                "checked_in",
                f"You checked in to this {noun}, so it already counts as attended.",
            )
        if self.workflow == MEETING_WORKFLOW and await self._meeting_waived(
            org_id, member.id, event.id
        ):
            return refuse(
                "already_excused",
                "The Secretary has already excused you from this meeting.",
            )
        if _now() >= deadline:
            return refuse(
                "deadline_passed",
                f"The deadline to ask about this {noun} has passed.",
            )
        if result.cap_remaining == 0:
            return refuse(
                "no_waivers_left",
                f"You have used all {policy.cap} of your waivers "
                f"{_cap_period_label(policy.cap_period, session_day, noun)}.",
            )
        undecidable = await self._no_decider_refusal(org_id, member.id, policy)
        if undecidable is not None:
            return refuse("no_decider", undecidable)
        result.allowed = True
        covered_by = (
            await self._training_leave_covers(org_id, member, session_day, counting)
            if self.workflow == TRAINING_WORKFLOW
            else None
        )
        if covered_by is not None:
            result.on_leave = True
            result.leave_notice = (
                "You are already on an approved leave of absence for this " f"{noun}."
                if covered_by == "leave"
                else f"A training waiver already covers this {noun}."
            ) + (
                " Asking to be excused may count against your limit of "
                f"{policy.cap} waivers "
                f"{_cap_period_label(policy.cap_period, session_day, noun)}."
                if policy.cap is not None
                else ""
            )
        return result

    async def _training_leave_covers(
        self,
        org_id: str,
        member: User,
        session_day: date,
        counting_requirements: Sequence[TrainingRequirement],
    ) -> Optional[LeaveCover]:
        """``"leave"`` when a leave of absence covers the session's day,
        ``"waiver"`` when a training waiver covering every requirement this
        session counts toward does, else None. ``counting_requirements`` are
        the ones ``_assess`` already found, so they are not read again.

        Unlike a meeting, a training session on leave is not refused: the
        grader reduces a period's target by the months on leave rather than
        excluding the session, so whether a request still matters depends on
        the department's month rule. The member is warned instead (owner
        decision, 2026-11-30).
        """
        if await self._on_leave(org_id, member.id, session_day):
            return "leave"
        counting = {str(r.id) for r in counting_requirements}
        if not counting:
            return None
        waivers = (
            (
                await self.db.execute(
                    select(TrainingWaiver.requirement_ids).where(
                        TrainingWaiver.organization_id == org_id,
                        TrainingWaiver.user_id == str(member.id),
                        TrainingWaiver.active.is_(True),
                        TrainingWaiver.start_date <= session_day,
                        or_(
                            TrainingWaiver.end_date.is_(None),
                            TrainingWaiver.end_date >= session_day,
                        ),
                    )
                )
            )
            .scalars()
            .all()
        )
        covered = any(waiver_covers_session(ids, counting) for ids in waivers)
        return "waiver" if covered else None

    async def counting_requirement_ids(
        self, org_id: str, user_id: str, sessions: Mapping[str, date]
    ) -> Dict[str, Set[str]]:
        """For each session (event id and local day), the requirements it
        counts toward for this member, as the card reads them. For the On leave
        badge (``event_leave``), so the badge and the card cannot disagree."""
        member = await self._member(org_id, user_id)
        linked = await self._linked_requirement_ids(org_id, list(sessions))
        graded = await self._graded_attendance_requirements(org_id, member)
        joined = member_join_date(member)
        return {
            event_id: {
                str(req.id)
                for req in _counting_among(
                    graded, linked.get(event_id, set()), day, joined
                )
            }
            for event_id, day in sessions.items()
        }

    async def _not_counted_refusal(
        self,
        org_id: str,
        member: User,
        event: Event,
        session_day: date,
        counting: Optional[List[TrainingRequirement]] = None,
    ) -> Optional[Tuple[str, str]]:
        """Why the session does not count against the member, as (code,
        message), or None.

        Shared by a new request (``_assess``) and a moved session's
        confirmation (``_reconfirm_refusal``), so neither can skip a refusal
        the other makes. ``member.positions`` must be loaded. For training,
        ``counting``, when given, receives the requirements the session counts
        toward, so ``_assess`` need not read them a second time.
        """
        if self.workflow == TRAINING_WORKFLOW:
            if member.compliance_exempt:
                return (
                    "exempt",
                    "You are exempt from training requirements, so this session "
                    "does not count against you.",
                )
            found = await self._counting_requirements(
                org_id, member, event, session_day
            )
            if counting is not None:
                counting.extend(found)
            if not found:
                return (
                    "not_counted",
                    "This session does not count toward an attendance "
                    "requirement that applies to you.",
                )
            return None
        if await self._on_leave(org_id, member.id, session_day):
            return (
                "on_leave",
                "You are on a leave of absence that covers this meeting, so "
                "it does not count against you.",
            )
        return None

    async def _no_decider_refusal(
        self, org_id: str, member_id: str, policy: AttendanceWaiverPolicy
    ) -> Optional[str]:
        """Why nobody could decide the member's request, or None.

        Only the Chief's and the President's own requests can reach nobody
        (``_officer_route``), and only in the workflow where that office may
        not decide its own; anyone else's falls through to the managers.
        """
        pool = await self._pool(org_id, policy)
        route = _officer_route(pool, member_id)
        if route is None or route:
            return None
        requester = str(member_id)
        if requester in pool.chiefs and requester in pool.presidents:
            vacant = "other Chief or President"
        elif requester in pool.chiefs:
            vacant = "President"
        else:
            vacant = "Chief"
        if pool.alternate == requester:
            # The settings accept any current member, the requester included,
            # but this office does not decide its own; saying "no alternate is
            # named" would send the officer to a setting that is already set.
            return (
                f"No one can decide this request: your department has no "
                f"{vacant}, and the alternate named in the waiver settings is "
                "you, who cannot decide your own request. Ask an officer to "
                "name someone else."
            )
        return (
            f"No one can decide this request: your department has no {vacant} "
            "and no alternate is named in the waiver settings. Ask an officer "
            "to name one."
        )

    async def _counting_requirements(
        self, org_id: str, member: User, event: Event, session_day: date
    ) -> List[TrainingRequirement]:
        """The member's attendance requirements this session is linked to
        and would be graded under: inside the requirement's period and not
        before the member joined (``session_counts_for``, the grader's rule).

        ``member.positions`` must be loaded: compliance profiles match on them.
        """
        linked = (await self._linked_requirement_ids(org_id, [str(event.id)])).get(
            str(event.id), set()
        )
        if not linked:
            return []
        return _counting_among(
            await self._graded_attendance_requirements(org_id, member),
            linked,
            session_day,
            member_join_date(member),
        )

    async def _linked_requirement_ids(
        self, org_id: str, event_ids: Sequence[str]
    ) -> Dict[str, Set[str]]:
        """Each event's linked requirement ids, for many events in one read."""
        if not event_ids:
            return {}
        rows = (
            await self.db.execute(
                select(
                    TrainingSession.event_id,
                    TrainingSessionRequirement.requirement_id,
                )
                .join(
                    TrainingSession,
                    TrainingSession.id == TrainingSessionRequirement.session_id,
                )
                .where(
                    TrainingSession.organization_id == org_id,
                    TrainingSession.event_id.in_(list(event_ids)),
                    TrainingSessionRequirement.organization_id == org_id,
                )
            )
        ).all()
        linked: Dict[str, Set[str]] = {}
        for event_id, requirement_id in rows:
            linked.setdefault(str(event_id), set()).add(str(requirement_id))
        return linked

    async def _graded_attendance_requirements(
        self, org_id: str, member: User
    ) -> List[TrainingRequirement]:
        """The active session-attendance requirements the member is graded
        under (their compliance profile), whatever session is asked about."""
        requirements = list(
            (
                await self.db.execute(
                    select(TrainingRequirement).where(
                        TrainingRequirement.organization_id == org_id,
                        TrainingRequirement.active.is_(True),
                    )
                )
            )
            .scalars()
            .all()
        )
        grading = await load_compliance_grading(self.db, org_id)
        return [
            req
            for req in grading.for_member(member, requirements).requirements
            if is_session_attendance(req)
        ]

    async def _checked_in(self, org_id: str, user_id: str, event_id: str) -> bool:
        """A check-in or an officer's attendance override; for training also a
        credited record, for a meeting also being marked present on its
        minutes record."""
        rsvp = (
            await self.db.execute(
                select(EventRSVP.id)
                .where(
                    EventRSVP.organization_id == org_id,
                    EventRSVP.event_id == str(event_id),
                    EventRSVP.user_id == str(user_id),
                    or_(
                        EventRSVP.checked_in.is_(True),
                        EventRSVP.override_check_in_at.is_not(None),
                    ),
                )
                .limit(1)
            )
        ).scalar_one_or_none()
        if rsvp is not None:
            return True
        if self.workflow == MEETING_WORKFLOW:
            present = (
                await self.db.execute(
                    select(MeetingAttendee.id)
                    .join(Meeting, Meeting.id == MeetingAttendee.meeting_id)
                    .where(
                        Meeting.organization_id == org_id,
                        Meeting.event_id == str(event_id),
                        MeetingAttendee.organization_id == org_id,
                        MeetingAttendee.user_id == str(user_id),
                        MeetingAttendee.present.is_(True),
                    )
                    .limit(1)
                )
            ).scalar_one_or_none()
            return present is not None
        record = (
            await self.db.execute(
                select(TrainingRecord.id)
                .where(
                    TrainingRecord.organization_id == org_id,
                    TrainingRecord.user_id == str(user_id),
                    TrainingRecord.source_event_id == str(event_id),
                    TrainingRecord.status == TrainingStatus.COMPLETED,
                )
                .limit(1)
            )
        ).scalar_one_or_none()
        return record is not None

    async def _on_leave(self, org_id: str, user_id: str, day: date) -> bool:
        """Whether an active leave of absence covers ``day``.

        The same rule ``tally_attendance`` excludes a meeting by: such a
        meeting already does not count against the member.
        """
        leave = (
            await self.db.execute(
                select(MemberLeaveOfAbsence.id)
                .where(
                    MemberLeaveOfAbsence.organization_id == org_id,
                    MemberLeaveOfAbsence.user_id == str(user_id),
                    MemberLeaveOfAbsence.active.is_(True),
                    MemberLeaveOfAbsence.start_date <= day,
                    or_(
                        MemberLeaveOfAbsence.end_date.is_(None),
                        MemberLeaveOfAbsence.end_date >= day,
                    ),
                )
                .limit(1)
            )
        ).scalar_one_or_none()
        return leave is not None

    async def _meeting_waived(self, org_id: str, user_id: str, event_id: str) -> bool:
        """Whether the meeting's minutes record already carries a waiver."""
        waived = (
            await self.db.execute(
                select(MeetingAttendee.id)
                .join(Meeting, Meeting.id == MeetingAttendee.meeting_id)
                .where(
                    Meeting.organization_id == org_id,
                    Meeting.event_id == str(event_id),
                    MeetingAttendee.organization_id == org_id,
                    MeetingAttendee.user_id == str(user_id),
                    MeetingAttendee.waiver_reason.is_not(None),
                )
                .limit(1)
            )
        ).scalar_one_or_none()
        return waived is not None

    async def _live_request(
        self, org_id: str, user_id: str, event_id: str
    ) -> Optional[AttendanceWaiverRequest]:
        """The member's live request for the session, by a plain read.

        Never a locking read: see ``_assess``.
        """
        live: Optional[AttendanceWaiverRequest] = (
            await self.db.execute(
                select(AttendanceWaiverRequest).where(
                    AttendanceWaiverRequest.organization_id == org_id,
                    AttendanceWaiverRequest.live_key
                    == live_key_for(self.workflow.value, str(event_id), str(user_id)),
                )
            )
        ).scalar_one_or_none()
        return live

    async def _approved_dates(
        self,
        org_id: str,
        user_id: str,
        *,
        exclude_id: Optional[str] = None,
        lock: bool,
    ) -> List[date]:
        """Session dates of the member's approved requests, the cap's count.

        Approved includes a denial the Chief overrode: it counts toward the
        cap even though the cap could not block it.

        Only an approval that still excuses something counts (owner decision
        2026-11-30): for training, one whose session is still held and still
        graded for this member (``_counting_requirements``, the eligibility
        rule). An officer unlinking the session from its requirement,
        deactivating the requirement, or making the member exempt gives the
        waiver back, as cancelling the session already did.

        ``lock`` is for the approval, which holds the member's ``users`` row:
        under REPEATABLE READ a plain read behind that lock can still answer
        from a snapshot taken before it (pitfall #27), so the count must be a
        locking read. It must also lock only this member's range. Filtering
        on ``status`` in SQL let the optimizer walk (or rowid-filter through)
        the organization-wide status index, whose gap the approval's own
        status UPDATE then inserts into: two deciders approving two members'
        requests at once each held the gap the other needed, a 1213 deadlock.
        So the read is pinned to the (organization, member, date) index, which
        no approval writes, and the rest is filtered here. A member has a
        handful of requests, so reading all of them costs nothing.
        """
        query = select(
            AttendanceWaiverRequest.id,
            AttendanceWaiverRequest.workflow,
            AttendanceWaiverRequest.status,
            AttendanceWaiverRequest.session_date,
            AttendanceWaiverRequest.event_id,
        ).where(
            AttendanceWaiverRequest.organization_id == org_id,
            AttendanceWaiverRequest.user_id == str(user_id),
        )
        if lock:
            query = query.with_hint(
                AttendanceWaiverRequest, f"FORCE INDEX ({MEMBER_INDEX})", "mysql"
            ).with_for_update()
        approved = [
            row
            for row in (await self.db.execute(query)).all()
            if row.workflow == self.workflow
            and row.status == AttendanceWaiverStatus.APPROVED
            and str(row.id) != str(exclude_id)
        ]
        if self.workflow != TRAINING_WORKFLOW or not approved:
            return [row.session_date for row in approved]
        return await self._still_excusing(org_id, user_id, approved)

    async def _still_excusing(
        self, org_id: str, user_id: str, approved: Sequence[Any]
    ) -> List[date]:
        """The session dates of the approved training requests that still
        excuse a session the member is graded on: held, not cancelled, and
        graded for them (``_counting_among``, the eligibility rule).

        A fixed number of plain reads however many approvals there are (the
        events, their links, the member and the requirements once each);
        ``_approved_dates`` has already taken the only lock.
        """
        event_ids = sorted({str(row.event_id) for row in approved if row.event_id})
        if not event_ids:
            return []
        held = {
            str(event_id)
            for event_id in (
                await self.db.execute(
                    select(Event.id).where(
                        Event.organization_id == org_id,
                        Event.id.in_(event_ids),
                        Event.is_cancelled.is_not(True),
                    )
                )
            )
            .scalars()
            .all()
        }
        if not held:
            return []
        member = await self._member(org_id, str(user_id))
        if member.compliance_exempt:
            return []
        linked = await self._linked_requirement_ids(org_id, sorted(held))
        graded = await self._graded_attendance_requirements(org_id, member)
        joined = member_join_date(member)
        return [
            row.session_date
            for row in approved
            if str(row.event_id) in held
            and _counting_among(
                graded, linked.get(str(row.event_id), set()), row.session_date, joined
            )
        ]

    # ------------------------------------------------------------------
    # Member actions
    # ------------------------------------------------------------------

    async def check_submission(
        self,
        organization_id: str,
        member: User,
        event_id: str,
        category: Optional[str],
        reason: Optional[str],
        documents: int,
    ) -> None:
        """Refuse a request ``submit`` would refuse, before any document is
        stored for it.

        Plain reads only: ``submit`` asks again under its locks, and that
        answer is the one that counts. This one spares the scan and the write
        of files for a request that was never going to be filed.
        """
        org_id = str(organization_id)
        policy = await self.get_policy(org_id)
        if documents:
            self.check_attachments(policy, documents)
        event = await self._event(org_id, event_id)
        current = await self._member(org_id, member.id)
        assessment = await self._assess(org_id, current, event, policy)
        if not assessment.allowed:
            raise ValueError(assessment.refusal)
        self._answers(policy, category, reason)
        self.check_attachments(policy, documents, submitting=True)

    async def submit(
        self,
        organization_id: str,
        member: User,
        event_id: str,
        category: Optional[str],
        reason: Optional[str],
        *,
        request_id: Optional[str] = None,
        stored: Sequence[StoredFile] = (),
    ) -> AttendanceWaiverRequest:
        """File the member's request, with any documents already stored.

        ``stored`` are files ``AttendanceWaiverAttachmentService`` has checked
        and written under ``request_id``; their rows are inserted with the
        request, so a request the policy requires a document for is never
        committed without one. The caller removes the files if this raises.
        """
        org_id = str(organization_id)
        policy = await self.get_policy(org_id)
        await self._event(org_id, event_id)
        # Two submissions by one member queue here. The second's plain reads
        # may still miss the first's request (a snapshot from before the
        # lock); the unique live_key then refuses its insert below.
        locked = await self._lock_member(org_id, member.id)
        # Shared, after the member's row (see the lock order): a cancellation
        # holds the event exclusively, so it either lands before this read,
        # which then refuses, or waits for this insert and voids it.
        event = await self._event(org_id, event_id, lock=True)
        assessment = await self._assess(org_id, locked, event, policy)
        if not assessment.allowed:
            raise ValueError(assessment.refusal)
        category, reason = self._answers(policy, category, reason)
        self.check_attachments(policy, len(stored), submitting=True)

        request = self._new_request(
            org_id, member, event, assessment, category, reason, request_id
        )
        try:
            # The durable guard for one live request per member and session.
            # A savepoint, so a lost race on live_key rolls back only this
            # insert and leaves the caller's session usable.
            submitted = self._action(request, AttendanceWaiverAction.SUBMITTED, member)
            # Read now: a failed notice below rolls back, expiring the row.
            submitted_id = str(submitted.id)
            async with self.db.begin_nested():
                self.db.add(request)
                self.db.add(submitted)
                # The request first: the attachments' key points at it.
                await self.db.flush()
                for ordinal, file in enumerate(stored, start=1):
                    self.db.add(attachment_row(request, ordinal, file, str(member.id)))
                await self.db.flush()
        except IntegrityError:
            raise ValueError(
                f"You have already asked to be excused from this "
                f"{self.spec.session_noun}."
            )
        await self._audit(
            "attendance_waiver_request_submitted",
            member,
            {**self._ids(request), "attachment_count": len(stored)},
        )
        await self.db.commit()
        await self.db.refresh(request)
        await self._prompt_deciders(org_id, request, member, policy)
        await self._email(org_id, request, submitted_id)
        await self._escalate_if_closing(org_id, [request])
        return request

    async def check_series(
        self,
        organization_id: str,
        member: User,
        event_ids: Sequence[str],
        category: Optional[str],
        reason: Optional[str],
        documents: int,
    ) -> None:
        """Refuse a series ``submit_series`` would refuse, before any document
        is stored for it.

        A series can run to 365 sessions, and each request gets its own copy
        of up to three 10 MB files: scanning and writing all of them only to
        find one occurrence refused is the work this spares. Plain reads
        only; ``submit_series`` asks again under its locks, and that answer
        is the one that counts.
        """
        org_id = str(organization_id)
        ids = [str(e) for e in event_ids]
        policy = await self.get_policy(org_id)
        if documents:
            self.check_attachments(policy, documents)
        events = await self._series_events(org_id, ids)
        self._answers(policy, category, reason)
        self.check_attachments(policy, documents, submitting=True)
        current = await self._member(org_id, member.id)
        for index in _start_order(events):
            await self._assess_occurrence(org_id, current, events[index], policy)

    async def _series_events(self, org_id: str, ids: List[str]) -> List[Event]:
        """The listed sessions, refused unless they are one series of a size
        a submission takes, each listed once."""
        noun = self.spec.session_noun
        if not ids:
            raise ValueError(f"Choose at least one {noun}.")
        if len(ids) > MAX_SERIES_REQUESTS:
            raise ValueError(
                f"At most {MAX_SERIES_REQUESTS} {noun}s can be asked about at once."
            )
        if len(set(ids)) != len(ids):
            raise ValueError(f"A {noun} is listed more than once.")
        # Plain reads, each org-scoped: a session of another department is
        # not found, here as for one request.
        events = [await self._event(org_id, event_id) for event_id in ids]
        if len({str(e.recurrence_parent_id or e.id) for e in events}) > 1:
            raise ValueError(f"These {noun}s are not one series.")
        return events

    async def _assess_occurrence(
        self,
        org_id: str,
        member: User,
        event: Event,
        policy: AttendanceWaiverPolicy,
    ) -> Eligibility:
        """``_assess``, with a refusal that names the occurrence refused."""
        assessment = await self._assess(org_id, member, event, policy)
        if not assessment.allowed:
            day = assessment.session_date or local_date(
                event.start_datetime,
                await resolve_scheduling_timezone(self.db, org_id),
            )
            title = event.title or self.spec.default_title
            raise ValueError(f'"{title}" on {_day_label(day)}: {assessment.refusal}')
        return assessment

    async def submit_series(
        self,
        organization_id: str,
        member: User,
        event_ids: Sequence[str],
        category: Optional[str],
        reason: Optional[str],
        *,
        request_ids: Optional[Sequence[str]] = None,
        stored: Optional[Sequence[Sequence[StoredFile]]] = None,
    ) -> List[AttendanceWaiverRequest]:
        """File one request for each listed occurrence of a series, or none.

        Owner decision 2026-12-10: the request form's "apply to the series"
        is one submission. Each occurrence still gets its own request,
        decided on its own, and the requests share a ``series_batch_id``.
        Every occurrence is assessed as ``submit`` assesses one, under the
        same locks; if any is refused, nothing is written and the refusal
        names the occurrence. The deciders are then told once, not once per
        occurrence. A list of one is filed as a request made on its own.

        ``request_ids`` and ``stored`` follow ``event_ids``, one entry each:
        the ids the documents in ``stored`` were written under
        (``AttendanceWaiverAttachmentService.submit_series_with_attachments``).
        Requests are returned, and made, in session order.
        """
        org_id = str(organization_id)
        ids = [str(e) for e in event_ids]
        noun = self.spec.session_noun
        events = await self._series_events(org_id, ids)
        policy = await self.get_policy(org_id)
        if (request_ids is not None and len(request_ids) != len(ids)) or (
            stored is not None and len(stored) != len(ids)
        ):
            raise ValueError("Each session needs its own request id and documents.")
        files = list(stored) if stored is not None else [()] * len(ids)
        given = list(request_ids) if request_ids is not None else [None] * len(ids)
        category, reason = self._answers(policy, category, reason)
        for documents in files:
            self.check_attachments(policy, len(documents), submitting=True)

        locked = await self._lock_member(org_id, member.id)
        # The events in start order, the order the requests are listed and
        # emailed in; each locked shared after the member's row, as ``submit``
        # does, so a cancellation of any one either lands first and refuses
        # it here or waits for these inserts and voids them.
        batch_id = generate_uuid() if len(ids) > 1 else None
        planned = []
        for index in _start_order(events):
            event = await self._event(org_id, ids[index], lock=True)
            assessment = await self._assess_occurrence(org_id, locked, event, policy)
            planned.append((event, assessment, given[index], files[index]))

        made: List[Tuple[AttendanceWaiverRequest, AttendanceWaiverRequestAction]] = []
        # One submission, one moment: the queue sorts by it and then by session
        # date, so a series reaches each page earliest first. Stamped one at a
        # time, the last session was the newest and was listed first.
        submitted_at = _now()
        try:
            # One savepoint for every insert, so a lost race on any live_key
            # writes none of them.
            async with self.db.begin_nested():
                for event, assessment, request_id, documents in planned:
                    request = self._new_request(
                        org_id, member, event, assessment, category, reason, request_id
                    )
                    request.series_batch_id = batch_id
                    request.submitted_at = submitted_at
                    submitted = self._action(
                        request, AttendanceWaiverAction.SUBMITTED, member
                    )
                    self.db.add(request)
                    self.db.add(submitted)
                    await self.db.flush()
                    for ordinal, file in enumerate(documents, start=1):
                        self.db.add(
                            attachment_row(request, ordinal, file, str(member.id))
                        )
                    made.append((request, submitted))
                await self.db.flush()
        except IntegrityError:
            raise ValueError(
                f"You have already asked to be excused from one of these {noun}s."
            )
        # Read now: a failed notice below rolls back, expiring the rows.
        action_ids = [str(submitted.id) for _, submitted in made]
        requests = [request for request, _ in made]
        for request, documents in zip(requests, (p[3] for p in planned)):
            await self._audit(
                "attendance_waiver_request_submitted",
                member,
                {
                    **self._ids(request),
                    "attachment_count": len(documents),
                    "series_batch_id": batch_id,
                },
            )
        await self.db.commit()
        for request in requests:
            await self.db.refresh(request)
        if batch_id is None:
            await self._prompt_deciders(org_id, requests[0], member, policy)
            await self._email(org_id, requests[0], action_ids[0])
            await self._escalate_if_closing(org_id, requests)
            return requests
        await self._prompt_deciders_for_series(org_id, requests, member, policy)
        sent = await AttendanceWaiverEmails(self.db).send_for_series(org_id, action_ids)
        logger.info("Waiver series {}: {} email(s) sent", batch_id, sent)
        await self._escalate_if_closing(org_id, requests)
        for request in requests:
            try:
                await self.db.refresh(request)
            except Exception:
                logger.exception("Failed to reload waiver request {}", request.id)
        return requests

    async def _escalate_if_closing(
        self, org_id: str, requests: Sequence[AttendanceWaiverRequest]
    ) -> None:
        """Tell the Chief (and President) now about any request just filed on
        its last day (owner decision 2026-12-16); see
        ``AttendanceWaiverClosingReminders.escalate_new``.

        After the request is committed and its deciders are told, and never
        allowed to fail the filing: on an error the request stands and the
        sweep still escalates it if it runs before the request closes. Nothing
        here touches ``self.db``.
        """
        # Imported here: the sweep module imports this one.
        from app.services.attendance_waiver_closing_reminders import (
            AttendanceWaiverClosingReminders,
        )

        ids = [str(r.id) for r in requests]
        # A session of its own (review of #5392): the escalation commits its
        # claim and rolls back when the sweep claimed it first, and on the
        # caller's session either would expire the request and the signed-in
        # member the endpoint still has to serialize. The requests are
        # committed, so this session sees them.
        #
        # Its connection comes from the request's own pool, so the request
        # gives its connection back first (review of #5392): every filing
        # holding one while it waits for a second stalls them all once the
        # pool is full. What is open here is the reads after the notices
        # (``_email`` refreshes the request); ``get_db`` commits at teardown
        # anyway, and ``expire_on_commit=False`` keeps the loaded rows.
        try:
            await self.db.commit()
        except Exception:
            logger.exception("Failed to end the filing of {} before escalating", ids)
            return
        try:
            async with async_session_factory() as session:
                await AttendanceWaiverClosingReminders(session).escalate_new(
                    org_id, self.workflow, ids
                )
        except Exception:
            logger.exception("Failed to escalate waiver requests {} at filing", ids)

    def _new_request(
        self,
        org_id: str,
        member: User,
        event: Event,
        assessment: Eligibility,
        category: Optional[str],
        reason: Optional[str],
        request_id: Optional[str],
    ) -> AttendanceWaiverRequest:
        """A pending request for ``event``, as an allowed assessment found it."""
        return AttendanceWaiverRequest(
            id=request_id or generate_uuid(),
            organization_id=org_id,
            workflow=self.workflow,
            user_id=str(member.id),
            event_id=str(event.id),
            event_title_snapshot=(event.title or self.spec.default_title)[:255],
            event_start_snapshot=_utc(event.start_datetime),
            session_date=assessment.session_date,
            status=AttendanceWaiverStatus.PENDING,
            live_key=live_key_for(self.workflow.value, str(event.id), member.id),
            category=category,
            reason=reason,
            submitted_at=_now(),
        )

    @staticmethod
    def check_attachments(
        policy: AttendanceWaiverPolicy,
        adding: int,
        *,
        existing: int = 0,
        submitting: bool = False,
    ) -> None:
        """Refuse documents the policy does not take, or too many of them.

        A submission with none is refused only when the policy requires one;
        a later upload is checked against what the request already holds.
        """
        if adding and policy.attachment == "off":
            raise ValueError("This department does not take documents with a request.")
        if existing + adding > MAX_ATTACHMENTS:
            raise ValueError(
                f"At most {MAX_ATTACHMENTS} documents can be filed with a request."
            )
        if submitting and policy.attachment == "required" and not adding:
            raise ValueError("Attach a document to this request.")

    @staticmethod
    def _answers(
        policy: AttendanceWaiverPolicy, category: Optional[str], reason: Optional[str]
    ) -> Tuple[Optional[str], Optional[str]]:
        """The category and reason, checked against what the policy asks for."""
        category, reason = _clean(category), _clean(reason)
        if category is not None:
            if not policy.categories:
                raise ValueError("This department does not use categories.")
            matches = [
                c for c in policy.categories if c.casefold() == category.casefold()
            ]
            if not matches:
                raise ValueError("Choose one of the department's categories.")
            category = matches[0]
        elif policy.category_required:
            raise ValueError("Choose a category.")
        if policy.reason_text == "off" and reason is not None:
            raise ValueError("This department does not take a written reason.")
        if policy.reason_text == "required" and reason is None:
            raise ValueError("Give a reason.")
        return category, reason

    async def withdraw(
        self, organization_id: str, member: User, request_id: str
    ) -> AttendanceWaiverRequest:
        """Take back the member's own pending request.

        The row stays, marked withdrawn, and frees the session: the member may
        ask again before the deadline, as a new request.
        """
        org_id = str(organization_id)
        request = await self._locked_request(org_id, request_id)
        if str(request.user_id) != str(member.id):
            if await self._may_view(org_id, member, request):
                raise PermissionError("Only the member who asked can withdraw it.")
            raise AttendanceWaiverNotFound("Request not found")
        if request.status != AttendanceWaiverStatus.PENDING:
            raise ValueError(self._settled_message(request))
        # Declining a moved session is withdrawing it.
        request.reconfirm_requested_at = None
        request.status = AttendanceWaiverStatus.WITHDRAWN
        request.live_key = None
        # Nothing is left to answer once the request is taken back.
        request.info_requested_at = None
        withdrawn = self._action(request, AttendanceWaiverAction.WITHDRAWN, member)
        withdrawn_id = str(withdrawn.id)
        self.db.add(withdrawn)
        await self._audit(
            "attendance_waiver_request_withdrawn", member, self._ids(request)
        )
        await self.db.commit()
        await self.db.refresh(request)
        await self._archive_prompts(org_id, request)
        await self._email(org_id, request, withdrawn_id)
        return request

    async def withdraw_series(
        self,
        organization_id: str,
        member: User,
        batch_id: str,
        *,
        request_ids: Sequence[str],
    ) -> List[AttendanceWaiverRequest]:
        """Take back the member's own pending requests of one series
        submission (owner decision 2026-12-15); the requests withdrawn,
        earliest session first.

        Each is withdrawn, logged and audited as ``withdraw`` does one. Only
        ``request_ids`` are withdrawn, the requests the member was shown when
        they confirmed; one decided meanwhile is left as it is. The officers
        the series request reached get one email for the batch, naming every
        session withdrawn, instead of one per request.

        A second call finds nothing pending and is refused, so it sends
        nothing more (#36): the email is also claimed against the earliest
        withdrawal's log row.
        """
        org_id = str(organization_id)
        rows = (
            await self.db.execute(
                select(
                    AttendanceWaiverRequest.id,
                    AttendanceWaiverRequest.status,
                    AttendanceWaiverRequest.user_id,
                )
                .where(
                    AttendanceWaiverRequest.organization_id == org_id,
                    AttendanceWaiverRequest.workflow == self.workflow,
                    AttendanceWaiverRequest.series_batch_id == str(batch_id),
                )
                .order_by(
                    AttendanceWaiverRequest.session_date,
                    AttendanceWaiverRequest.event_start_snapshot,
                    AttendanceWaiverRequest.id,
                )
            )
        ).all()
        if not rows:
            raise AttendanceWaiverNotFound("Series not found")
        # A series is one member's: whoever is not that member is told what
        # ``withdraw`` would tell them about any one of its requests.
        if str(rows[0].user_id) != str(member.id):
            first = await self._find(org_id, str(rows[0].id))
            if first is not None and await self._may_view(org_id, member, first):
                raise PermissionError("Only the member who asked can withdraw it.")
            raise AttendanceWaiverNotFound("Series not found")
        reviewed = {str(i) for i in request_ids}
        pending = [
            str(row.id)
            for row in rows
            if row.status == AttendanceWaiverStatus.PENDING and str(row.id) in reviewed
        ]
        if not pending:
            raise ValueError("Nothing in this series is waiting to be withdrawn.")

        withdrawn: List[AttendanceWaiverRequest] = []
        actions: List[str] = []
        try:
            for request_id in pending:
                request = await self._locked_request(org_id, request_id)
                if request.status != AttendanceWaiverStatus.PENDING:
                    # Decided since the list was read.
                    await self._release()
                    continue
                # As ``withdraw``: declining a moved session is withdrawing it.
                request.reconfirm_requested_at = None
                request.status = AttendanceWaiverStatus.WITHDRAWN
                request.live_key = None
                request.info_requested_at = None
                action = self._action(request, AttendanceWaiverAction.WITHDRAWN, member)
                actions.append(str(action.id))
                self.db.add(action)
                await self._audit(
                    "attendance_waiver_request_withdrawn", member, self._ids(request)
                )
                await self.db.commit()
                await self.db.refresh(request)
                await self._archive_prompts(org_id, request)
                withdrawn.append(request)
        finally:
            # Whatever stopped the loop, the officers hear about what was
            # withdrawn.
            if actions:
                sent = await AttendanceWaiverEmails(self.db).send_for_series_withdrawal(
                    org_id, actions
                )
                logger.info(
                    "Waiver series {}: {} withdrawal email(s) sent", batch_id, sent
                )
                # A failed send rolls the session back, expiring the requests
                # and the member the caller still describes.
                await self._reload(member, *withdrawn)
        return withdrawn

    # ------------------------------------------------------------------
    # Decisions
    # ------------------------------------------------------------------

    async def approve(
        self,
        organization_id: str,
        actor: User,
        request_id: str,
        note: Optional[str] = None,
    ) -> AttendanceWaiverRequest:
        org_id = str(organization_id)
        policy = await self.get_policy(org_id)
        request = await self._locked_request(org_id, request_id, grant=True)
        await self._require_decider(org_id, actor, request, policy)
        await self._refuse_approval(org_id, request, policy)
        return await self._decide(
            org_id, actor, request, AttendanceWaiverStatus.APPROVED, note
        )

    async def _refuse_approval(
        self,
        org_id: str,
        request: AttendanceWaiverRequest,
        policy: AttendanceWaiverPolicy,
    ) -> None:
        """Raise ValueError, with the reason, when a locked ``request`` cannot
        be approved now; one decider's approval of it otherwise may proceed.
        The same checks for one request and for each of a series."""
        if request.status != AttendanceWaiverStatus.PENDING:
            raise ValueError(self._settled_message(request))
        await self._refuse_if_overdue(org_id, request)
        self._refuse_while_reconfirming(request)
        if policy.cap is not None:
            # The member's row is already locked (_locked_request), and this
            # is a locking read of that member's range only, so a second
            # approval for the same member waits and then counts this one,
            # while one for another member does not contend at all (#27).
            others = await self._approved_dates(
                org_id, request.user_id, exclude_id=request.id, lock=True
            )
            used = cap_used(policy.cap_period, others, request.session_date)
            if used >= policy.cap:
                where = _cap_period_label(policy.cap_period, request.session_date)
                raise ValueError(
                    f"Approving this would exceed the department's cap: the "
                    f"member has already had {used} of {policy.cap} waivers "
                    f"approved {where}."
                )

    async def approve_series(
        self,
        organization_id: str,
        actor: User,
        batch_id: str,
        note: Optional[str] = None,
        *,
        request_ids: Sequence[str],
    ) -> "SeriesApproval":
        """Approve every pending request of one series submission (owner
        decisions 2026-12-10 and 2026-12-12).

        Earliest session first, each locked and checked exactly as ``approve``
        checks one and each logged and audited on its own, so a cap fills in
        date order. A request that cannot be approved stays pending and is
        returned with the reason; one already settled is neither approved nor
        reported. The member is told once for the batch, in-app and by email,
        and each CC position holder gets one copy, instead of a notice per
        request. Denials stay one request at a time.

        Only ``request_ids`` are approved: the requests the decider was shown
        when they confirmed. The queue pages by request, so a series can run
        past what is on screen, and confirming what was seen must not approve
        what was not. An id outside the series is ignored.

        A second call finds nothing pending and is refused, so it sends
        nothing more (#36): the email is also claimed against the earliest
        approval's log row.
        """
        org_id = str(organization_id)
        policy = await self.get_policy(org_id)
        rows = (
            await self.db.execute(
                select(AttendanceWaiverRequest.id, AttendanceWaiverRequest.status)
                .where(
                    AttendanceWaiverRequest.organization_id == org_id,
                    AttendanceWaiverRequest.workflow == self.workflow,
                    AttendanceWaiverRequest.series_batch_id == str(batch_id),
                )
                .order_by(
                    AttendanceWaiverRequest.session_date,
                    AttendanceWaiverRequest.event_start_snapshot,
                    AttendanceWaiverRequest.id,
                )
            )
        ).all()
        if not rows:
            raise AttendanceWaiverNotFound("Series not found")
        # Every request of a series has one member and so one route: whoever
        # may decide the first may decide them all. Checked before anything
        # else is said about the series.
        first = await self._find(org_id, str(rows[0].id))
        if first is None:
            raise AttendanceWaiverNotFound("Series not found")
        await self._require_decider(org_id, actor, first, policy)
        reviewed = {str(i) for i in request_ids}
        pending = [
            str(row.id)
            for row in rows
            if row.status == AttendanceWaiverStatus.PENDING and str(row.id) in reviewed
        ]
        if not pending:
            raise ValueError("Nothing in this series is waiting for a decision.")

        approved: List[AttendanceWaiverRequest] = []
        decisions: List[str] = []
        left: List[Tuple[AttendanceWaiverRequest, str]] = []
        try:
            for request_id in pending:
                # Read again for each: each approval commits on its own, so a
                # routing or cap change saved mid-batch applies to the rest.
                policy = await self.get_policy(org_id)
                request = await self._locked_request(org_id, request_id, grant=True)
                if request.status != AttendanceWaiverStatus.PENDING:
                    # Settled by someone else since the list was read.
                    await self._release()
                    continue
                try:
                    await self._require_decider(org_id, actor, request, policy)
                    await self._refuse_approval(org_id, request, policy)
                except (ValueError, PermissionError) as refusal:
                    await self._release()
                    left.append((request, str(refusal)))
                    continue
                decisions.append(
                    await self._record_decision(
                        org_id,
                        actor,
                        request,
                        AttendanceWaiverStatus.APPROVED,
                        note,
                        AttendanceWaiverAction.APPROVED,
                    )
                )
                approved.append(request)
        finally:
            # Whatever stopped the loop, what was approved is committed and
            # the member is told about it.
            if approved:
                await self._tell_series_approved(
                    org_id,
                    actor,
                    approved,
                    await self._series_pending(org_id, str(batch_id)),
                    decisions,
                )
                # A failed notice or email rolls the session back, which
                # expires every loaded instance: the officer and the requests
                # left pending as well as those approved. The caller still
                # describes them all, and an expired attribute raises in an
                # async session rather than loading.
                await self._reload(actor, *approved, *(r for r, _ in left))
        return SeriesApproval(approved=approved, left=left)

    async def _reload(self, *instances: Any) -> None:
        for instance in instances:
            try:
                await self.db.refresh(instance)
            except Exception:
                # The identity, not ``instance.id``: reading an attribute of
                # an instance that failed to reload raises again.
                logger.exception(
                    "Failed to reload {} {}",
                    type(instance).__name__,
                    sa_inspect(instance).identity,
                )

    async def _series_pending(self, org_id: str, batch_id: str) -> int:
        """How many of the series are still waiting, whether left by this
        approval, not shown to the decider, or anything else."""
        return int(
            (
                await self.db.execute(
                    select(func.count(AttendanceWaiverRequest.id)).where(
                        AttendanceWaiverRequest.organization_id == org_id,
                        AttendanceWaiverRequest.workflow == self.workflow,
                        AttendanceWaiverRequest.series_batch_id == batch_id,
                        AttendanceWaiverRequest.status
                        == AttendanceWaiverStatus.PENDING,
                    )
                )
            ).scalar_one()
        )

    async def _release(self) -> None:
        """End the transaction that locked a request left unchanged, so the
        next request of a series is not decided under its locks. A commit,
        not a rollback: nothing was written, and a rollback would expire every
        loaded instance, the deciding officer's included."""
        await self.db.commit()

    async def deny(
        self,
        organization_id: str,
        actor: User,
        request_id: str,
        note: Optional[str] = None,
    ) -> AttendanceWaiverRequest:
        """Deny a pending request. It stays live, so the member cannot ask again.

        A note is required (owner decision 2026-11-30): the member learns why,
        and the decision screen already demanded one. Checked last, so a
        request that cannot be denied at all is refused for that reason.
        """
        org_id = str(organization_id)
        policy = await self.get_policy(org_id)
        request = await self._locked_request(org_id, request_id)
        await self._require_decider(org_id, actor, request, policy)
        if request.status != AttendanceWaiverStatus.PENDING:
            raise ValueError(self._settled_message(request))
        if str(request.user_id) == str(actor.id):
            # A denial would only bar them from asking again.
            raise ValueError("Withdraw your own request instead of denying it.")
        await self._refuse_if_overdue(org_id, request)
        self._refuse_while_reconfirming(request)
        reason = self._message(
            note, "Say why the request is denied. The member sees this note."
        )
        return await self._decide(
            org_id, actor, request, AttendanceWaiverStatus.DENIED, reason
        )

    async def chief_override(
        self, organization_id: str, actor: User, request_id: str, note: Optional[str]
    ) -> AttendanceWaiverRequest:
        """Approve a denied request on the Chief's authority.

        Not blocked by the cap ("the Chief can always override"), but it counts
        toward it from then on. The denial stays in the log beside it.
        """
        org_id = str(organization_id)
        request = await self._locked_request(org_id, request_id, grant=True)
        if not await self._may_view(org_id, actor, request):
            raise AttendanceWaiverNotFound("Request not found")
        if not holds_chief_position(actor):
            raise PermissionError("Only the Chief can override a denied request.")
        if str(request.user_id) == str(actor.id):
            raise PermissionError("You cannot override a decision on your own request.")
        if request.status != AttendanceWaiverStatus.DENIED:
            raise ValueError("Only a denied request can be overridden.")
        if not await self._session_still_held(org_id, request):
            raise ValueError(
                "This session was cancelled or deleted, so there is nothing to "
                "excuse and the denial cannot be overridden."
            )
        if _clean(note) is None:
            raise ValueError("Give a reason for the override.")
        request.chief_override = True
        return await self._decide(
            org_id,
            actor,
            request,
            AttendanceWaiverStatus.APPROVED,
            note,
            action=AttendanceWaiverAction.CHIEF_OVERRIDE,
        )

    async def _session_still_held(
        self, org_id: str, request: AttendanceWaiverRequest
    ) -> bool:
        """Whether the request's session is still going to be held: its event
        exists and is not cancelled (owner decision 2026-11-30). Cancelling
        or deleting voids a denied request now, but one denied before that
        rule, or reached between the two, must not be overridden into an
        approval for a session that never happened."""
        if not request.event_id:
            return False
        row = (
            await self.db.execute(
                select(Event.is_cancelled).where(
                    Event.id == str(request.event_id),
                    Event.organization_id == org_id,
                )
            )
        ).first()
        return row is not None and not row.is_cancelled

    async def _decide(
        self,
        org_id: str,
        actor: User,
        request: AttendanceWaiverRequest,
        status: AttendanceWaiverStatus,
        note: Optional[str],
        *,
        action: Optional[AttendanceWaiverAction] = None,
    ) -> AttendanceWaiverRequest:
        chosen = action or (
            AttendanceWaiverAction.APPROVED
            if status == AttendanceWaiverStatus.APPROVED
            else AttendanceWaiverAction.DENIED
        )
        decision_id = await self._record_decision(
            org_id, actor, request, status, note, chosen
        )
        await self._notify_member(org_id, request, chosen)
        await self._copy_decision(org_id, request, actor, chosen)
        await self._email(org_id, request, decision_id)
        return request

    async def _record_decision(
        self,
        org_id: str,
        actor: User,
        request: AttendanceWaiverRequest,
        status: AttendanceWaiverStatus,
        note: Optional[str],
        chosen: AttendanceWaiverAction,
    ) -> str:
        """Settle a locked request, log, audit and commit it, and archive the
        deciders' prompts; the decision's log row id. Telling the member is
        the caller's: one notice per request, or one for a series."""
        request.status = status
        request.decided_at = _now()
        request.decided_by = str(actor.id)
        # A decider may decide without waiting for the answer; the question
        # stays in the log, but nothing waits on the member any more.
        request.info_requested_at = None
        decision = self._action(request, chosen, actor, note)
        decision_id = str(decision.id)
        self.db.add(decision)
        if (
            self.workflow == MEETING_WORKFLOW
            and status == AttendanceWaiverStatus.APPROVED
        ):
            await grant_meeting_waiver(self.db, org_id, request, actor_id=str(actor.id))
        await self._audit(
            f"attendance_waiver_request_{chosen.value}",
            actor,
            self._ids(request),
            severity=(
                "warning" if chosen == AttendanceWaiverAction.CHIEF_OVERRIDE else "info"
            ),
        )
        await self.db.commit()
        await self.db.refresh(request)
        await self._archive_prompts(org_id, request)
        return decision_id

    async def _require_decider(
        self,
        org_id: str,
        actor: User,
        request: AttendanceWaiverRequest,
        policy: AttendanceWaiverPolicy,
    ) -> None:
        if not await self.may_decide(actor, request, policy):
            if str(request.user_id) == str(actor.id):
                raise PermissionError("You cannot decide your own request.")
            if await self._may_view(org_id, actor, request):
                raise PermissionError("You can no longer decide this request.")
            raise AttendanceWaiverNotFound("Request not found")

    @staticmethod
    def _settled_message(request: AttendanceWaiverRequest) -> str:
        if request.status == AttendanceWaiverStatus.WITHDRAWN:
            return "This request was withdrawn."
        if request.status == AttendanceWaiverStatus.VOIDED:
            return "This request was voided."
        if request.status == AttendanceWaiverStatus.EXPIRED:
            return "This request was not decided in time and has closed."
        return f"This request has already been {request.status.value}."

    # ------------------------------------------------------------------
    # Asking the member for more information
    # ------------------------------------------------------------------

    @staticmethod
    def may_ask(request: AttendanceWaiverRequest) -> bool:
        """Whether ``request`` is in a state a decider may put a question to.

        Pending, with no question already open and not waiting on the member
        to reconfirm a moved session: one question at a time, and the member
        has only one thing to answer at once. Who may ask is ``may_decide``.
        """
        return (
            request.status == AttendanceWaiverStatus.PENDING
            and request.info_requested_at is None
            and request.reconfirm_requested_at is None
        )

    async def request_info(
        self,
        organization_id: str,
        actor: User,
        request_id: str,
        question: Optional[str],
    ) -> AttendanceWaiverRequest:
        """A decider asks the member a question; the request stays pending.

        The question is the ``INFO_REQUESTED`` action's note, encrypted like
        every note. The deciders' prompts are archived, since the next move is
        the member's; answering prompts them again (``respond``).
        """
        org_id = str(organization_id)
        policy = await self.get_policy(org_id)
        request = await self._locked_request(org_id, request_id)
        await self._require_decider(org_id, actor, request, policy)
        if str(request.user_id) == str(actor.id):
            raise PermissionError("You cannot ask yourself a question.")
        if request.status != AttendanceWaiverStatus.PENDING:
            raise ValueError(self._settled_message(request))
        await self._refuse_if_overdue(org_id, request)
        if request.reconfirm_requested_at is not None:
            raise ValueError(
                "This request is waiting for the member to confirm the new date."
            )
        if request.info_requested_at is not None:
            raise ValueError("A question is already waiting on the member's answer.")
        text = self._message(question, "Write the question to ask the member.")
        request.info_requested_at = _now()
        self.db.add(
            self._action(request, AttendanceWaiverAction.INFO_REQUESTED, actor, text)
        )
        await self._audit(
            "attendance_waiver_request_info_requested", actor, self._ids(request)
        )
        await self.db.commit()
        await self.db.refresh(request)
        await self._archive_prompts(org_id, request)
        await self._notify_member_asked(org_id, request, actor)
        return request

    async def respond(
        self,
        organization_id: str,
        member: User,
        request_id: str,
        answer: Optional[str],
    ) -> AttendanceWaiverRequest:
        """The member answers the open question, and the deciders are asked
        again."""
        org_id = str(organization_id)
        policy = await self.get_policy(org_id)
        request = await self._locked_request(org_id, request_id)
        if str(request.user_id) != str(member.id):
            if await self._may_view(org_id, member, request):
                raise PermissionError("Only the member who asked can answer.")
            raise AttendanceWaiverNotFound("Request not found")
        if request.status != AttendanceWaiverStatus.PENDING:
            raise ValueError(self._settled_message(request))
        await self._refuse_if_overdue(org_id, request)
        if request.info_requested_at is None:
            raise ValueError("There is no question waiting on your answer.")
        text = self._message(answer, "Write your answer.")
        request.info_requested_at = None
        self.db.add(
            self._action(request, AttendanceWaiverAction.MEMBER_RESPONDED, member, text)
        )
        await self._audit(
            "attendance_waiver_request_member_responded", member, self._ids(request)
        )
        await self.db.commit()
        await self.db.refresh(request)
        await self._prompt_deciders(org_id, request, member, policy, answered=True)
        return request

    @staticmethod
    def _message(text: Optional[str], missing: str) -> str:
        """A required question or answer, trimmed and within the limit."""
        cleaned = _clean(text)
        if cleaned is None:
            raise ValueError(missing)
        if len(cleaned) > MAX_TEXT_LENGTH:
            raise ValueError(f"Keep it to {MAX_TEXT_LENGTH} characters.")
        return cleaned

    # ------------------------------------------------------------------
    # A rescheduled session: the member confirms it still needs a waiver
    # ------------------------------------------------------------------

    async def _refuse_if_overdue(
        self, org_id: str, request: AttendanceWaiverRequest
    ) -> None:
        """Nothing more happens to a request past the moment it closes
        undecided (owner decision, 2026-11-13). The sweep that marks it
        expired runs hourly, so without this a request whose page already
        said it had closed could still be approved, denied or answered for
        up to an hour. ``expires_at_for`` is the one definition of the
        moment, as the sweep and the page read it (pitfall #29)."""
        tz = await resolve_scheduling_timezone(self.db, org_id)
        event = (
            await self.db.get(Event, str(request.event_id))
            if request.event_id
            else None
        )
        if _now() >= expires_at_for(
            request.session_date, tz, event, request.reconfirm_requested_at
        ):
            raise ValueError(
                "This request closed undecided and can no longer be acted on. "
                "The session counts as missed."
            )

    @staticmethod
    def _refuse_while_reconfirming(request: AttendanceWaiverRequest) -> None:
        """No decision while the member has not said the new date still
        needs one (owner decision, 2026-11-13): a decision now would answer a
        question about a date the member may no longer be asking about."""
        if request.reconfirm_requested_at is not None:
            raise ValueError(
                "This session moved. The member has not yet confirmed that "
                "the new date still needs a waiver, so it cannot be decided."
            )

    async def confirm(
        self, organization_id: str, member: User, request_id: str
    ) -> AttendanceWaiverRequest:
        """The member says a moved session still needs a waiver.

        Only the requester, and only while the request waits on them
        (``reconfirm_requested_at``). The request then goes back to its
        deciders for a fresh decision. What the new date may have changed is
        checked again, in the eligibility wording: a member now checked in,
        exempt from training or no longer graded by the session (training),
        or on leave or already excused by the Secretary (a meeting), has
        nothing to excuse and is told to withdraw instead. The deadline and
        the cap are not: the member asked in time, and the cap is enforced
        when the request is approved.
        """
        org_id = str(organization_id)
        policy = await self.get_policy(org_id)
        request = await self._locked_request(org_id, request_id)
        if str(request.user_id) != str(member.id):
            if await self._may_view(org_id, member, request):
                raise PermissionError(
                    "Only the member who asked can confirm the new date."
                )
            raise AttendanceWaiverNotFound("Request not found")
        if request.status != AttendanceWaiverStatus.PENDING:
            raise ValueError(self._settled_message(request))
        await self._refuse_if_overdue(org_id, request)
        if request.reconfirm_requested_at is None:
            raise ValueError("This request is not waiting for you to confirm a date.")
        refusal = await self._reconfirm_refusal(org_id, request)
        if refusal is not None:
            raise ValueError(f"{refusal} Withdraw this request instead.")
        request.reconfirm_requested_at = None
        self.db.add(
            self._action(request, AttendanceWaiverAction.MEMBER_CONFIRMED, member)
        )
        await self._audit(
            "attendance_waiver_request_member_confirmed", member, self._ids(request)
        )
        await self.db.commit()
        await self.db.refresh(request)
        name = (await self._names(org_id, [member.id])).get(str(member.id), "A member")
        title = request.event_title_snapshot
        day = _day_label(request.session_date)
        await self._prompt_deciders_with(
            org_id,
            request,
            policy,
            f"Waiver request — {name}, {title}",
            [
                f'"{title}" moved to {day}, and {name} confirmed they still '
                "need to be excused from it.",
                "Open the request to approve or deny it.",
            ],
        )
        return request

    async def _reconfirm_refusal(
        self, org_id: str, request: AttendanceWaiverRequest
    ) -> Optional[str]:
        """Why the moved session no longer needs a waiver, or None.

        The part of ``_assess`` a new date can change, in its wording, through
        the same ``_not_counted_refusal`` a new request gets: an exemption or
        a requirement link that changed since the request was made refuses
        here too (2026-11-20 review).
        """
        noun = self.spec.session_noun
        event: Optional[Event] = None
        if request.event_id:
            event = (
                await self.db.execute(
                    select(Event).where(
                        Event.id == str(request.event_id),
                        Event.organization_id == org_id,
                    )
                )
            ).scalar_one_or_none()
        if event is None:
            return f"This {noun} no longer exists."
        if event.is_cancelled:
            return f"This {noun} was cancelled."
        member = await self._member(org_id, request.user_id)
        not_counted = await self._not_counted_refusal(
            org_id, member, event, request.session_date
        )
        if not_counted is not None:
            return not_counted[1]
        if await self._checked_in(org_id, request.user_id, event.id):
            return f"You checked in to this {noun}, so it already counts as attended."
        if self.workflow == MEETING_WORKFLOW and await self._meeting_waived(
            org_id, request.user_id, event.id
        ):
            return "The Secretary has already excused you from this meeting."
        return None

    # ------------------------------------------------------------------
    # Routing: who may decide, and who is asked
    # ------------------------------------------------------------------

    async def _pool(self, org_id: str, policy: AttendanceWaiverPolicy) -> _DeciderPool:
        configured: Set[str] = set()
        if policy.approver_position_ids:
            configured = await self._holder_ids(
                org_id, Position.id.in_(list(policy.approver_position_ids))
            )
        chiefs = await self._holder_ids(org_id, Position.slug.in_(CHIEF_POSITION_SLUGS))
        fallback = await self._holder_ids(
            org_id, Position.slug.in_(list(self.spec.fallback_slugs))
        )
        presidents = await self._holder_ids(
            org_id, Position.slug.in_(PRESIDENT_POSITION_SLUGS)
        )
        self_excusing = await self._holder_ids(
            org_id, Position.slug.in_(list(self.spec.self_excusing_slugs))
        )
        alternate = None
        if policy.chief_alternate_user_id:
            alternate = await self._current_member_id(
                org_id, policy.chief_alternate_user_id
            )
        return _DeciderPool(
            configured=configured,
            fallback=fallback,
            chiefs=chiefs,
            presidents=presidents,
            alternate=alternate,
            self_excusing=self_excusing,
        )

    async def _current_member_id(self, org_id: str, user_id: str) -> Optional[str]:
        """``user_id`` when it is a current member of the department, else None.

        Current is ``User.is_active``: an active or probationary account that
        is not deleted (CLAUDE.md pitfall #32).
        """
        found = (
            await self.db.execute(
                select(User.id).where(
                    User.id == str(user_id),
                    User.organization_id == org_id,
                    User.is_active,
                )
            )
        ).scalar_one_or_none()
        return str(found) if found else None

    async def _holder_ids(self, org_id: str, position_filter) -> Set[str]:
        """Current active members holding a position matching ``position_filter``."""
        rows = await self.db.execute(
            select(User.id)
            .join(Position, member_holds_position())
            .where(
                Position.organization_id == org_id,
                position_filter,
                User.organization_id == org_id,
                User.is_active,
            )
        )
        return {str(r[0]) for r in rows.all()}

    async def _managers(self, org_id: str, pool: _DeciderPool) -> Set[str]:
        if pool.managers is None:
            members = (
                await self.db.execute(
                    select(User)
                    .options(selectinload(User.positions))
                    .where(User.organization_id == org_id, User.is_active)
                )
            ).scalars()
            permission = self.spec.manage_permission
            pool.managers = {
                str(u.id) for u in members if user_has_permission(u, permission)
            }
        return pool.managers

    async def _route_ids(
        self, org_id: str, pool: _DeciderPool, requester_id: str
    ) -> Set[str]:
        """Who a request from ``requester_id`` is routed to: the one definition.

        The chosen positions' holders; when that leaves nobody (vacant, no
        positions chosen, or only the requester), the fallback office's (the
        Chief for training, the Secretary for meetings); then every holder of
        the workflow's manage permission. Those steps never route a requester their
        own request, and a request always reaches someone while anyone else holds
        one of those. The Chief's and the President's own requests are routed
        by ``_officer_route`` instead, and may reach nobody. ``recipients`` and
        ``may_decide`` both read this, so who is asked and who may answer
        cannot drift apart.
        """
        requester = str(requester_id)
        officers = _officer_route(pool, requester)
        if officers is not None:
            return officers
        if requester not in pool.routed:
            routed: Set[str] = set()
            for step in (pool.configured, pool.fallback):
                routed = step - {requester}
                if routed:
                    break
            if not routed:
                routed = await self._managers(org_id, pool) - {requester}
            pool.routed[requester] = routed
        return pool.routed[requester]

    async def _may_decide_in(
        self, org_id: str, pool: _DeciderPool, user: User, requester_id: str
    ) -> bool:
        uid = str(user.id)
        if uid == str(requester_id):
            return uid in pool.self_excusing
        officers = _officer_route(pool, requester_id)
        if officers is not None:
            # Exactly the route: neither the chosen positions nor the other
            # standing deciders decide the Chief's or President's own request.
            return uid in officers
        if uid in pool.configured or uid in pool.chiefs or uid in pool.presidents:
            return True
        return uid in await self._route_ids(org_id, pool, requester_id)

    async def may_decide(
        self,
        user: User,
        request: AttendanceWaiverRequest,
        policy: AttendanceWaiverPolicy,
    ) -> bool:
        """Whether ``user`` may approve or deny ``request``.

        Never its requester, except the President on a business meeting and
        the Chief on a training session. Otherwise a current holder of a chosen position,
        a Chief or a President (in either workflow), or anyone the routing
        chain reached because the chosen positions left nobody (see
        ``_route_ids``). A request from the Chief or the President is decided
        only by whom ``_officer_route`` names, and by that officer themselves
        where the exception above applies.
        """
        org_id = str(request.organization_id)
        pool = await self._pool(org_id, policy)
        return await self._may_decide_in(org_id, pool, user, request.user_id)

    async def recipients(
        self,
        organization_id: str,
        request: AttendanceWaiverRequest,
        policy: AttendanceWaiverPolicy,
    ) -> List[User]:
        org_id = str(organization_id)
        pool = await self._pool(org_id, policy)
        ids = await self._route_ids(org_id, pool, request.user_id)
        ids = await self.within_audience(org_id, request, ids)
        if not ids:
            return []
        return list(
            (
                await self.db.execute(
                    select(User)
                    .where(User.id.in_(list(ids)), User.organization_id == org_id)
                    .order_by(User.last_name, User.first_name)
                )
            )
            .scalars()
            .all()
        )

    async def within_audience(
        self, org_id: str, request: AttendanceWaiverRequest, ids: Iterable[str]
    ) -> Set[str]:
        """``ids`` less anyone outside the audience of a request's event that
        was restricted after the request was filed."""
        ids = {str(i) for i in ids}
        if not ids or not request.event_id:
            return ids
        event = (
            await self.db.execute(
                select(Event)
                .where(
                    Event.id == str(request.event_id),
                    Event.organization_id == org_id,
                )
                .execution_options(**{INCLUDE_RESTRICTED: True})
            )
        ).scalar_one_or_none()
        if event is None or not event.is_restricted:
            return ids
        return set(await EventAudienceService(self.db).keep_audience(event, ids))

    async def closing_escalation(
        self, organization_id: str, policy: AttendanceWaiverPolicy
    ) -> Tuple[Set[str], Set[str]]:
        """Who is told on a request's last day while nobody has decided it,
        and whose requests are never escalated.

        Owner decision 2026-12-15: the Chief for training sessions, the
        Chief and the President for business meetings. Either may decide any
        request but their own (``_decidable_requesters``), so the notice
        asks of them something they can do. The Chief's and the President's
        own requests are not escalated: each is already routed to the other
        office (``_officer_route``).
        """
        pool = await self._pool(str(organization_id), policy)
        told = set(pool.chiefs)
        if self.workflow == MEETING_WORKFLOW:
            told |= pool.presidents
        return told, pool.chiefs | pool.presidents

    async def _decidable_requesters(
        self, org_id: str, pool: _DeciderPool, actor: User
    ) -> Optional[Set[str]]:
        """Whose requests ``actor`` may decide: None for everyone but themselves.
        An officer who may decide their own is ``_decidable_officers``' to add.

        The set form of ``_may_decide_in`` over every requester, so the queue
        can be filtered and paged in SQL. A configured holder, a Chief or a
        President decides everyone's but the Chief's and President's own,
        which ``_decidable_officers`` answers for. A fallback holder decides where the chosen
        positions leave nobody: every requester when they are vacant, and
        their one holder's own request. A manager decides where the fallback
        leaves nobody too: every requester when both are vacant, and the one
        member who holds all of them when that member is the requester.
        """
        uid = str(actor.id)
        if uid in pool.configured or uid in pool.chiefs or uid in pool.presidents:
            return None
        requesters: Set[str] = set()
        if uid in pool.fallback:
            if not pool.configured:
                return None
            if len(pool.configured) == 1:
                requesters |= pool.configured
        if uid in await self._managers(org_id, pool):
            upstream = pool.configured | pool.fallback
            if not upstream:
                return None
            if len(upstream) == 1:
                requesters |= upstream
        return requesters - {uid}

    @staticmethod
    def _decidable_officers(
        pool: _DeciderPool, actor: User
    ) -> Tuple[Set[str], Set[str]]:
        """The Chief's and President's requests ``actor`` may decide, and all
        of the Chief's and President's ids.

        Their requests are routed by ``_officer_route`` alone, so the queue
        takes them out of ``_decidable_requesters``' answer and adds back the
        ones routed to ``actor``, and ``actor``'s own where their office may
        decide it.
        """
        officers = pool.chiefs | pool.presidents
        uid = str(actor.id)
        mine = {o for o in officers if uid in (_officer_route(pool, o) or set())}
        mine |= {uid} & pool.self_excusing
        return mine, officers

    async def _decidable(self, org_id: str, pool: _DeciderPool, actor: User):
        """The SQL condition matching the requests ``actor`` may decide, and
        whether it can match anyone's at all.

        The one definition the queue (``list_for_decider``) and the
        navigation's count (``attention``) both filter by, so a member is never
        offered a link to a queue that would list nothing they may decide, or
        denied one to a queue that would (CLAUDE.md pitfall #29).
        """
        requesters = await self._decidable_requesters(org_id, pool, actor)
        their_own, officers = self._decidable_officers(pool, actor)
        if requesters is None:
            decidable = AttendanceWaiverRequest.user_id != str(actor.id)
            if officers:
                decidable = and_(
                    decidable, AttendanceWaiverRequest.user_id.not_in(list(officers))
                )
        elif requesters - officers:
            decidable = AttendanceWaiverRequest.user_id.in_(list(requesters - officers))
        else:
            decidable = false()
        if their_own:
            decidable = or_(
                decidable, AttendanceWaiverRequest.user_id.in_(list(their_own))
            )
        anyone = requesters is None or bool(requesters - officers) or bool(their_own)
        return decidable, anyone

    async def attention(self, organization_id: str, actor: User) -> Dict[str, Any]:
        """Whether ``actor`` decides requests in this workflow, and how many
        wait on them now: for the navigation's link to the queue.

        ``decides`` is true while the policy is on and the routing reaches the
        actor for anyone's request, whether by a chosen position, an office,
        the fallback or as the named alternate, and also whenever a request is
        waiting on them (a policy turned off leaves its pending requests to
        decide). ``pending`` counts pending requests the actor may decide now:
        one waiting on the member to confirm a moved session cannot be
        decided, so it is left out.
        """
        org_id = str(organization_id)
        policy = await self.get_policy(org_id)
        pool = await self._pool(org_id, policy)
        decidable, anyone = await self._decidable(org_id, pool, actor)
        pending = (
            await self.db.execute(
                select(func.count(AttendanceWaiverRequest.id)).where(
                    AttendanceWaiverRequest.organization_id == org_id,
                    AttendanceWaiverRequest.workflow == self.workflow,
                    AttendanceWaiverRequest.status == AttendanceWaiverStatus.PENDING,
                    AttendanceWaiverRequest.reconfirm_requested_at.is_(None),
                    decidable,
                )
            )
        ).scalar_one()
        pending = int(pending or 0)
        return {
            "decides": (policy.enabled and anyone) or pending > 0,
            "pending": pending,
        }

    # ------------------------------------------------------------------
    # Reads
    # ------------------------------------------------------------------

    async def get(
        self, organization_id: str, actor: User, request_id: str
    ) -> AttendanceWaiverRequest:
        """One request, for its member or someone who may decide it."""
        org_id = str(organization_id)
        request = await self._find(org_id, request_id)
        if request is None or not await self._may_view(org_id, actor, request):
            raise AttendanceWaiverNotFound("Request not found")
        return request

    async def list_mine(
        self, organization_id: str, member: User
    ) -> List[AttendanceWaiverRequest]:
        result = await self.db.execute(
            select(AttendanceWaiverRequest)
            .where(
                AttendanceWaiverRequest.organization_id == str(organization_id),
                AttendanceWaiverRequest.user_id == str(member.id),
                AttendanceWaiverRequest.workflow == self.workflow,
            )
            .order_by(
                AttendanceWaiverRequest.submitted_at.desc(),
                AttendanceWaiverRequest.id.desc(),
            )
        )
        return list(result.scalars().all())

    async def list_for_decider(
        self,
        organization_id: str,
        actor: User,
        status: Optional[AttendanceWaiverStatus] = None,
        skip: int = 0,
        limit: int = 50,
        state: Optional[QueueState] = None,
        series_batch_id: Optional[str] = None,
    ) -> Tuple[List[AttendanceWaiverRequest], int]:
        """The requests ``actor`` may decide or has decided, newest first.

        ``state`` "pending" or "decided" (every other status) splits the queue
        here, so each list's ``total`` and pages count only its own rows; a
        client dropping pending rows from an unfiltered page came up short.

        ``series_batch_id`` narrows the list to one series submission, so the
        queue can load a series that runs past its page before "Approve all",
        which approves only the requests the decider was shown.
        """
        org_id = str(organization_id)
        policy = await self.get_policy(org_id)
        pool = await self._pool(org_id, policy)
        decidable, _ = await self._decidable(org_id, pool, actor)
        conditions = [
            AttendanceWaiverRequest.organization_id == org_id,
            AttendanceWaiverRequest.workflow == self.workflow,
            or_(decidable, AttendanceWaiverRequest.decided_by == str(actor.id)),
        ]
        if status is not None:
            conditions.append(AttendanceWaiverRequest.status == status)
        if series_batch_id is not None:
            conditions.append(
                AttendanceWaiverRequest.series_batch_id == series_batch_id
            )
        if state == "pending":
            conditions.append(
                AttendanceWaiverRequest.status == AttendanceWaiverStatus.PENDING
            )
        elif state == "decided":
            conditions.append(
                AttendanceWaiverRequest.status != AttendanceWaiverStatus.PENDING
            )
        total = (
            await self.db.execute(
                select(func.count(AttendanceWaiverRequest.id)).where(*conditions)
            )
        ).scalar_one()
        rows = await self.db.execute(
            select(AttendanceWaiverRequest)
            .where(*conditions)
            .order_by(
                AttendanceWaiverRequest.submitted_at.desc(),
                # A series shares one submitted_at; keep it together and in
                # session order, so a page that splits it shows its earliest
                # sessions and "Approve all" spends the limit on them first.
                AttendanceWaiverRequest.series_batch_id,
                AttendanceWaiverRequest.session_date,
                AttendanceWaiverRequest.event_start_snapshot,
                AttendanceWaiverRequest.id.desc(),
            )
            .offset(skip)
            .limit(limit)
        )
        return list(rows.scalars().all()), int(total or 0)

    async def _may_view(
        self, org_id: str, actor: User, request: AttendanceWaiverRequest
    ) -> bool:
        if str(actor.id) in (str(request.user_id), str(request.decided_by or "")):
            return True
        policy = await self.get_policy(org_id)
        return await self.may_decide(actor, request, policy)

    async def describe(
        self,
        organization_id: str,
        viewer: User,
        requests: Sequence[AttendanceWaiverRequest],
        *,
        with_actions: bool = False,
        with_cap: bool = False,
        log_read: bool = False,
    ) -> List[dict]:
        """Response bodies for ``requests``, as ``viewer`` may act on them.

        ``with_cap`` is for the one-request responses the decision page
        reads: a pending request the viewer may decide carries the member's
        usage of the cap for that session's period, the count ``approve``
        checks, so the page can warn before Approve is pressed. Lists leave
        it out, as it costs a read per member.

        ``log_read`` is for the read endpoints (owner decision 2026-11-30):
        when the viewer is shown someone else's reason and notes, which can
        be medical, one access event names the requests read, never their
        text, as leave reads do (HIPAA §164.312(b)). A member reading their
        own request is not logged, and neither is a decision's response,
        which its own audit event already covers.
        """
        org_id = str(organization_id)
        if not requests:
            return []
        policy = await self.get_policy(org_id)
        pool = await self._pool(org_id, policy)
        is_chief = holds_chief_position(viewer)
        expiries = await self._expiries(org_id, requests)
        # A denial is overridable only while its session will still be held
        # (``_session_still_held``): one query for the page's denied rows.
        denied_events = sorted(
            {
                str(r.event_id)
                for r in requests
                if r.status == AttendanceWaiverStatus.DENIED and r.event_id
            }
        )
        held: Set[str] = set()
        if is_chief and denied_events:
            held = {
                str(e)
                for e in (
                    await self.db.execute(
                        select(Event.id).where(
                            Event.organization_id == org_id,
                            Event.id.in_(denied_events),
                            Event.is_cancelled.is_not(True),
                        )
                    )
                ).scalars()
            }
        actions: Dict[str, List[AttendanceWaiverRequestAction]] = {}
        if with_actions:
            rows = await self.db.execute(
                select(AttendanceWaiverRequestAction)
                .where(
                    AttendanceWaiverRequestAction.organization_id == org_id,
                    AttendanceWaiverRequestAction.request_id.in_(
                        [str(r.id) for r in requests]
                    ),
                )
                .order_by(AttendanceWaiverRequestAction.created_at)
            )
            for row in rows.scalars().all():
                actions.setdefault(str(row.request_id), []).append(row)
            # Times are kept to the microsecond (migration a4b23dbf1108), so
            # entries written in one second keep their order. Rows written
            # before it hold whole seconds and can still tie; the lifecycle's
            # own order breaks those, as it always did.
            for log in actions.values():
                log.sort(
                    key=lambda a: (_utc(a.created_at), WAIVER_ACTION_ORDER[a.action])
                )
        files: Dict[str, List[AttendanceWaiverAttachment]] = {}
        file_rows = await self.db.execute(
            select(AttendanceWaiverAttachment)
            .where(
                AttendanceWaiverAttachment.organization_id == org_id,
                AttendanceWaiverAttachment.request_id.in_(
                    [str(r.id) for r in requests]
                ),
            )
            .order_by(AttendanceWaiverAttachment.ordinal)
        )
        for file in file_rows.scalars().all():
            files.setdefault(str(file.request_id), []).append(file)
        names = await self._names(
            org_id,
            [r.user_id for r in requests]
            + [r.decided_by for r in requests if r.decided_by]
            + [a.actor_id for rows_ in actions.values() for a in rows_ if a.actor_id],
        )
        bodies = []
        read_ids: List[str] = []
        for r in requests:
            own = str(r.user_id) == str(viewer.id)
            decider = await self._may_decide_in(org_id, pool, viewer, r.user_id)
            # The reason, the notes and the filed documents can be medical:
            # only the member and those who may decide read them
            # (TRAINING_WAIVERS.md). Whoever decided a request can still open
            # it (``_may_view``), so their history keeps working, but once
            # they no longer may decide they see the outcome without the
            # protected text, as the attachment download already refuses
            # them. A note they wrote themselves stays theirs to read.
            sees_text = own or decider
            if sees_text and not own:
                read_ids.append(str(r.id))
            # Past its close time a pending request waits only for the sweep
            # to mark it expired: nothing more can be done to it
            # (``_refuse_if_overdue``), so nothing is offered.
            closes = expiries.get(str(r.id))
            open_ = closes is None or _now() < closes
            usage: Dict[str, Any] = dict.fromkeys(
                ("cap", "cap_period", "cap_used", "cap_remaining")
            )
            if (
                with_cap
                and decider
                and policy.cap is not None
                and r.status == AttendanceWaiverStatus.PENDING
            ):
                # Unlocked: this only informs the page. ``approve`` counts
                # again under the member's lock and has the last word.
                others = await self._approved_dates(
                    org_id, r.user_id, exclude_id=r.id, lock=False
                )
                used = cap_used(policy.cap_period, others, r.session_date)
                usage = {
                    "cap": policy.cap,
                    "cap_period": policy.cap_period,
                    "cap_used": used,
                    "cap_remaining": remaining(policy.cap, used),
                }
            bodies.append(
                {
                    "id": str(r.id),
                    "workflow": r.workflow.value,
                    "user_id": str(r.user_id),
                    "member_name": names.get(str(r.user_id)),
                    "event_id": str(r.event_id) if r.event_id else None,
                    "series_batch_id": r.series_batch_id,
                    "event_title": r.event_title_snapshot,
                    "event_start": r.event_start_snapshot,
                    "session_date": r.session_date,
                    "status": r.status.value,
                    "category": r.category,
                    "reason": r.reason if sees_text else None,
                    "submitted_at": r.submitted_at,
                    "decided_at": r.decided_at,
                    "decided_by": str(r.decided_by) if r.decided_by else None,
                    "decided_by_name": (
                        names.get(str(r.decided_by)) if r.decided_by else None
                    ),
                    "chief_override": bool(r.chief_override),
                    "expires_at": expiries.get(str(r.id)),
                    "info_requested_at": r.info_requested_at,
                    "can_withdraw": own and r.status == AttendanceWaiverStatus.PENDING,
                    "can_respond": own
                    and open_
                    and r.status == AttendanceWaiverStatus.PENDING
                    and r.info_requested_at is not None,
                    "can_request_info": decider
                    and not own
                    and open_
                    and self.may_ask(r),
                    "reconfirm_requested_at": r.reconfirm_requested_at,
                    "can_confirm": own
                    and open_
                    and r.status == AttendanceWaiverStatus.PENDING
                    and r.reconfirm_requested_at is not None,
                    "can_decide": decider
                    and open_
                    and r.status == AttendanceWaiverStatus.PENDING
                    and r.reconfirm_requested_at is None,
                    "can_override": is_chief
                    and not own
                    and r.status == AttendanceWaiverStatus.DENIED
                    and str(r.event_id) in held,
                    "can_attach": own
                    and self.spec.takes_documents
                    and r.status == AttendanceWaiverStatus.PENDING
                    and policy.attachment != "off"
                    and len(files.get(str(r.id), [])) < MAX_ATTACHMENTS,
                    # The removal route's own rule (owner decision
                    # 2026-11-23): the member, while pending, and never the
                    # last document a policy requires.
                    "attachments_removed_count": r.attachments_removed_count,
                    "attachments_removed_at": r.attachments_removed_at,
                    "can_remove_attachment": own
                    and r.status == AttendanceWaiverStatus.PENDING
                    and len(files.get(str(r.id), []))
                    > (1 if policy.attachment == "required" else 0),
                    "attachments": [
                        {
                            "id": str(f.id),
                            "ordinal": f.ordinal,
                            "filename": f.download_name,
                            "mime_type": f.mime_type,
                            "file_size": f.file_size,
                            "uploaded_at": f.uploaded_at,
                        }
                        for f in (files.get(str(r.id), []) if sees_text else [])
                    ],
                    "actions": [
                        {
                            "id": str(a.id),
                            "action": a.action.value,
                            "actor_id": str(a.actor_id) if a.actor_id else None,
                            "actor_name": (
                                names.get(str(a.actor_id)) if a.actor_id else None
                            ),
                            "note": (
                                a.note
                                if sees_text or str(a.actor_id) == str(viewer.id)
                                else None
                            ),
                            "created_at": a.created_at,
                        }
                        for a in actions.get(str(r.id), [])
                    ],
                    **usage,
                }
            )
        if log_read and read_ids:
            await self._audit(
                "attendance_waiver_requests_read",
                viewer,
                {
                    "workflow": self.workflow.value,
                    "request_ids": read_ids,
                    "record_count": len(read_ids),
                },
            )
        return bodies

    async def _expiries(
        self, org_id: str, requests: Sequence[AttendanceWaiverRequest]
    ) -> Dict[str, datetime]:
        """When each pending request in ``requests`` expires, by request id.

        Only pending requests expire, so only theirs is given; the events are
        loaded once for the page.
        """
        pending = [r for r in requests if r.status == AttendanceWaiverStatus.PENDING]
        if not pending:
            return {}
        tz = await resolve_scheduling_timezone(self.db, org_id)
        event_ids = sorted({str(r.event_id) for r in pending if r.event_id})
        events: Dict[str, Event] = {}
        if event_ids:
            rows = await self.db.execute(
                select(Event).where(
                    Event.organization_id == org_id, Event.id.in_(event_ids)
                )
            )
            events = {str(e.id): e for e in rows.scalars().all()}
        return {
            str(r.id): expires_at_for(
                r.session_date,
                tz,
                events.get(str(r.event_id)) if r.event_id else None,
                r.reconfirm_requested_at,
            )
            for r in pending
        }

    async def _names(self, org_id: str, user_ids: Iterable[str]) -> Dict[str, str]:
        ids = list({str(u) for u in user_ids if u})
        if not ids:
            return {}
        rows = await self.db.execute(
            select(User).where(User.id.in_(ids), User.organization_id == org_id)
        )
        return {str(u.id): u.display_name for u in rows.scalars().all()}

    # ------------------------------------------------------------------
    # Loading and locking
    # ------------------------------------------------------------------

    async def _event(self, org_id: str, event_id: str, *, lock: bool = False) -> Event:
        query = select(Event).where(
            Event.id == str(event_id), Event.organization_id == org_id
        )
        if lock:
            query = query.with_for_update(read=True).execution_options(
                populate_existing=True
            )
        event: Optional[Event] = (await self.db.execute(query)).scalar_one_or_none()
        # A draft is not shown to members, so it is not there to ask about.
        if event is None or event.is_draft:
            raise AttendanceWaiverNotFound("Session not found")
        return event

    async def _member(self, org_id: str, user_id: str) -> User:
        member: Optional[User] = (
            await self.db.execute(
                select(User)
                .options(selectinload(User.positions))
                .where(User.id == str(user_id), User.organization_id == org_id)
            )
        ).scalar_one_or_none()
        if member is None:
            raise AttendanceWaiverNotFound("Member not found")
        return member

    async def _lock_member(self, org_id: str, user_id: str) -> User:
        """Lock the member's ``users`` row: the parent every write contends for."""
        member: Optional[User] = (
            await self.db.execute(
                select(User)
                .options(selectinload(User.positions))
                .where(User.id == str(user_id), User.organization_id == org_id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalar_one_or_none()
        if member is None:
            raise AttendanceWaiverNotFound("Member not found")
        return member

    async def _find(
        self, org_id: str, request_id: str
    ) -> Optional[AttendanceWaiverRequest]:
        found: Optional[AttendanceWaiverRequest] = (
            await self.db.execute(
                select(AttendanceWaiverRequest).where(
                    AttendanceWaiverRequest.id == str(request_id),
                    AttendanceWaiverRequest.organization_id == org_id,
                    AttendanceWaiverRequest.workflow == self.workflow,
                )
            )
        ).scalar_one_or_none()
        return found

    async def _locked_request(
        self, org_id: str, request_id: str, *, grant: bool = False
    ) -> AttendanceWaiverRequest:
        """The request, locked, after its requester's row (see the lock order).

        ``grant`` is for a decision that may approve: a meeting request's
        event is then locked, shared, between the two, so the approval and a
        minutes record being built from the event cannot miss each other.
        """
        peek = await self._find(org_id, request_id)
        if peek is None:
            raise AttendanceWaiverNotFound("Request not found")
        await self._lock_member(org_id, peek.user_id)
        if grant and self.workflow == MEETING_WORKFLOW and peek.event_id:
            await self.db.execute(
                select(Event.id)
                .where(Event.id == str(peek.event_id), Event.organization_id == org_id)
                .with_for_update(read=True)
            )
        locked: Optional[AttendanceWaiverRequest] = (
            await self.db.execute(
                select(AttendanceWaiverRequest)
                .where(
                    AttendanceWaiverRequest.id == str(request_id),
                    AttendanceWaiverRequest.organization_id == org_id,
                    AttendanceWaiverRequest.workflow == self.workflow,
                )
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalar_one_or_none()
        if locked is None:
            raise AttendanceWaiverNotFound("Request not found")
        return locked

    # ------------------------------------------------------------------
    # Log, audit and notices
    # ------------------------------------------------------------------

    @staticmethod
    def _action(
        request: AttendanceWaiverRequest,
        action: AttendanceWaiverAction,
        actor: Optional[User],
        note: Optional[str] = None,
    ) -> AttendanceWaiverRequestAction:
        return AttendanceWaiverRequestAction(
            id=generate_uuid(),
            organization_id=str(request.organization_id),
            request_id=str(request.id),
            action=action,
            actor_id=str(actor.id) if actor is not None else None,
            note=_clean(note),
            created_at=_now(),
        )

    @staticmethod
    def _ids(request: AttendanceWaiverRequest) -> dict:
        # Ids and the date only: the reason and notes may be medical, and the
        # category can say as much (#33).
        return {
            "request_id": str(request.id),
            "workflow": request.workflow.value,
            "member_id": str(request.user_id),
            "event_id": str(request.event_id) if request.event_id else None,
            "session_date": request.session_date.isoformat(),
        }

    async def _audit(
        self, event_type: str, actor: User, data: dict, severity: str = "info"
    ) -> None:
        await log_audit_event(
            db=self.db,
            event_type=event_type,
            event_category=self.spec.audit_category,
            severity=severity,
            event_data=data,
            user_id=str(actor.id),
            username=actor.username,
        )

    async def _prompt_deciders(
        self,
        org_id: str,
        request: AttendanceWaiverRequest,
        member: User,
        policy: AttendanceWaiverPolicy,
        *,
        answered: bool = False,
    ) -> None:
        """In-app prompts for everyone the request is routed to.

        After the commit, and never allowed to fail the request: the member's
        request stands whether or not the bell could be rung. ``answered``
        words it as the member's answer to a decider's question (the answer
        itself stays on the request page).
        """
        try:
            recipients = await self.recipients(org_id, request, policy)
            if answered:
                recipients = await self._with_asker(org_id, request, policy, recipients)
            if not recipients:
                return
            name = (await self._names(org_id, [member.id])).get(
                str(member.id), "A member"
            )
            title = request.event_title_snapshot
            day = _day_label(request.session_date)
            if answered:
                subject = f"Waiver request answered — {name}, {title}"
                opening = (
                    f"{name} answered your question about their request to be "
                    f'excused from "{title}" on {day}.'
                )
            else:
                subject = f"Waiver request — {name}, {title}"
                opening = f'{name} asked to be excused from "{title}" on {day}.'
            for recipient in recipients:
                self.db.add(
                    NotificationLog(
                        id=generate_uuid(),
                        organization_id=org_id,
                        recipient_id=str(recipient.id),
                        channel=NotificationChannel.IN_APP,
                        category=REVIEW_PROMPT_CATEGORY,
                        subject=subject,
                        # No reason or category: they may be medical, and a
                        # notification is stored in plain text.
                        message=f"{opening} Open the request to approve or "
                        + (
                            "withdraw it."
                            if str(recipient.id) == str(request.user_id)
                            else "deny it."
                        ),
                        action_url=decider_action_url(request),
                        notification_metadata={
                            PROMPT_METADATA_KEY: str(request.id),
                            "event_id": (
                                str(request.event_id) if request.event_id else None
                            ),
                        },
                        delivered=True,
                    )
                )
            await self.db.commit()
        except Exception:
            logger.exception(
                "Failed to prompt deciders for waiver request {}", request.id
            )
            await self._recover(request)
            return
        # The first request is emailed from its SUBMITTED log row by the
        # department's editable template (``AttendanceWaiverEmails``); only the
        # member's answer to a question, which has no template, is sent here.
        if not answered:
            return
        await self._email_notice(
            org_id,
            request,
            recipients,
            self.spec.decider_email_kind,
            subject,
            [opening, "Open the request to approve or deny it."],
            decider_action_url(request),
            "Review Request",
        )

    async def _with_asker(
        self,
        org_id: str,
        request: AttendanceWaiverRequest,
        policy: AttendanceWaiverPolicy,
        recipients: List[User],
    ) -> List[User]:
        """``recipients`` plus whoever asked the question just answered.

        A Chief or a President may ask (they decide outside the chosen
        positions) but is not on the route, so the routed prompt alone left
        the person waiting on the answer unaware of it. They are added only
        while they still may decide, and only once.
        """
        asker_id = (
            await self.db.execute(
                select(AttendanceWaiverRequestAction.actor_id)
                .where(
                    AttendanceWaiverRequestAction.organization_id == org_id,
                    AttendanceWaiverRequestAction.request_id == str(request.id),
                    AttendanceWaiverRequestAction.action
                    == AttendanceWaiverAction.INFO_REQUESTED,
                )
                .order_by(AttendanceWaiverRequestAction.created_at.desc())
                .limit(1)
            )
        ).scalar_one_or_none()
        if asker_id is None or any(str(r.id) == str(asker_id) for r in recipients):
            return recipients
        asker = (
            await self.db.execute(
                select(User)
                .options(selectinload(User.positions))
                .where(User.id == str(asker_id), User.organization_id == org_id)
            )
        ).scalar_one_or_none()
        if asker is None or not await self.may_decide(asker, request, policy):
            return recipients
        return [*recipients, asker]

    async def _prompt_deciders_with(
        self,
        org_id: str,
        request: AttendanceWaiverRequest,
        policy: AttendanceWaiverPolicy,
        subject: str,
        sentences: Sequence[str],
    ) -> None:
        """``_prompt_deciders`` in the caller's words: an in-app prompt for
        everyone the request is routed to, then the same words by email.

        After the commit, and never allowed to fail the action. ``sentences``
        carry no reason, note, question or answer: the row is plain text.
        """
        try:
            recipients = await self.recipients(org_id, request, policy)
            if not recipients:
                return
            for recipient in recipients:
                self.db.add(
                    NotificationLog(
                        id=generate_uuid(),
                        organization_id=org_id,
                        recipient_id=str(recipient.id),
                        channel=NotificationChannel.IN_APP,
                        category=REVIEW_PROMPT_CATEGORY,
                        subject=subject,
                        message=" ".join(sentences),
                        action_url=decider_action_url(request),
                        notification_metadata={
                            PROMPT_METADATA_KEY: str(request.id),
                            "event_id": (
                                str(request.event_id) if request.event_id else None
                            ),
                        },
                        delivered=True,
                    )
                )
            await self.db.commit()
        except Exception:
            logger.exception(
                "Failed to prompt deciders for waiver request {}", request.id
            )
            await self._recover(request)
            return
        await self._email_notice(
            org_id,
            request,
            recipients,
            self.spec.decider_email_kind,
            subject,
            sentences,
            decider_action_url(request),
            "Review Request",
        )

    async def _prompt_deciders_for_series(
        self,
        org_id: str,
        requests: Sequence[AttendanceWaiverRequest],
        member: User,
        policy: AttendanceWaiverPolicy,
    ) -> None:
        """One in-app prompt per decider for a series submission, leading to
        the queue. The requests share a member and so a route, so the first
        one's recipients are everyone's.

        After the commit, and never allowed to fail the requests, as
        ``_prompt_deciders``.
        """
        first = requests[0]
        # Read now: a failed flush expires ``first``, and the handler below
        # must not touch an expired attribute (the async session raises).
        batch_id = first.series_batch_id
        event_id = str(first.event_id) if first.event_id else None
        try:
            recipients = await self.recipients(org_id, first, policy)
            if not recipients:
                return
            name = (await self._names(org_id, [member.id])).get(
                str(member.id), "A member"
            )
            title = first.event_title_snapshot
            count = len(requests)
            what = series_what(
                [(r.event_title_snapshot, r.session_date) for r in requests]
            )
            for recipient in recipients:
                self.db.add(
                    NotificationLog(
                        id=generate_uuid(),
                        organization_id=org_id,
                        recipient_id=str(recipient.id),
                        channel=NotificationChannel.IN_APP,
                        category=REVIEW_PROMPT_CATEGORY,
                        subject=f"Waiver requests — {name}, {title} ({count} sessions)",
                        # No reason or category, as for one request.
                        message=(
                            f"{name} asked to be excused from {what}. Open the "
                            "waiver requests to approve or deny each."
                        ),
                        action_url=self.spec.decider_path,
                        notification_metadata={
                            SERIES_PROMPT_METADATA_KEY: batch_id,
                            "event_id": event_id,
                        },
                        delivered=True,
                    )
                )
            await self.db.commit()
        except Exception:
            logger.exception("Failed to prompt deciders for waiver series {}", batch_id)
            await self._recover(first)

    async def _archive_prompts(
        self, org_id: str, request: AttendanceWaiverRequest
    ) -> None:
        # Nothing is left to decide, so every decider's prompt goes at once.
        await NotificationsService(self.db).archive_related_notifications(
            org_id, REVIEW_PROMPT_CATEGORY, PROMPT_METADATA_KEY, str(request.id)
        )
        await archive_settled_series_prompt(self.db, org_id, request)

    async def _notify_member(
        self,
        org_id: str,
        request: AttendanceWaiverRequest,
        action: AttendanceWaiverAction,
    ) -> None:
        try:
            title = request.event_title_snapshot
            day = _day_label(request.session_date)
            if action == AttendanceWaiverAction.CHIEF_OVERRIDE:
                subject = f"Waiver request approved on review — {title}"
                outcome = "was approved by the Chief on review"
            elif action == AttendanceWaiverAction.APPROVED:
                subject = f"Waiver request approved — {title}"
                outcome = "was approved"
            else:
                subject = f"Waiver request not approved — {title}"
                outcome = "was not approved"
            self.db.add(
                NotificationLog(
                    id=generate_uuid(),
                    organization_id=org_id,
                    recipient_id=str(request.user_id),
                    channel=NotificationChannel.IN_APP,
                    category=MEMBER_UPDATE_CATEGORY,
                    subject=subject,
                    # The decider's note is left to the request page: it is
                    # stored encrypted there, and this row is plain text.
                    message=(
                        f'Your request to be excused from "{title}" on {day} '
                        f"{outcome}."
                    ),
                    action_url=member_action_url(request),
                    notification_metadata={PROMPT_METADATA_KEY: str(request.id)},
                    delivered=True,
                )
            )
            await self.db.commit()
        except Exception:
            logger.exception(
                "Failed to notify the member of waiver request {}", request.id
            )
            await self._recover(request)
        # No email here: the decision is emailed from its log row by the
        # department's editable template (``AttendanceWaiverEmails``).

    async def _tell_series_approved(
        self,
        org_id: str,
        actor: User,
        approved: Sequence[AttendanceWaiverRequest],
        waiting: int,
        decision_ids: Sequence[str],
    ) -> None:
        """One notice for the requests one "Approve all" approved (owner
        decision 2026-12-12): the member's in-app notice, one copy for each CC
        position holder, and the member's email. Each request keeps its own
        log row and audit entry; only the telling is batched. After the
        commits, and never allowed to fail the approvals.
        """
        first = approved[0]
        # Read before anything can fail: a rollback expires every instance.
        batch_id = first.series_batch_id
        member_id = str(first.user_id)
        workflow = first.workflow
        sessions = [(r.event_title_snapshot, r.session_date) for r in approved]
        several = len(approved) > 1
        noun = "requests" if several else "request"
        verb = "were" if several else "was"
        what = series_what(sessions)
        titles = {title for title, _ in sessions}
        title = first.event_title_snapshot if len(titles) == 1 else "several sessions"
        still = (
            f" {waiting} other {'is' if waiting == 1 else 'are'} still waiting "
            "for a decision."
            if waiting
            else ""
        )
        member_path = SPECS[workflow].member_fallback_url
        try:
            self.db.add(
                NotificationLog(
                    id=generate_uuid(),
                    organization_id=org_id,
                    recipient_id=member_id,
                    channel=NotificationChannel.IN_APP,
                    category=MEMBER_UPDATE_CATEGORY,
                    subject=f"Waiver {noun} approved — {title}",
                    # As for one decision, the note stays on the requests.
                    message=(
                        f"Your {noun} to be excused from {what} {verb} approved."
                        f"{still}"
                    ),
                    # The member's list, not one session: it shows every
                    # request of the series and what is still waiting.
                    action_url=member_path,
                    notification_metadata={SERIES_PROMPT_METADATA_KEY: batch_id},
                    delivered=True,
                )
            )
            await self._add_series_copies(
                org_id, actor, member_id, sessions, batch_id, noun, verb
            )
            await self.db.commit()
        except Exception:
            logger.exception(
                "Failed to tell the member of approvals in waiver series {}", batch_id
            )
            await self.db.rollback()
        sent = await AttendanceWaiverEmails(self.db).send_for_series_decision(
            org_id, decision_ids, member_path
        )
        logger.info("Waiver series {}: {} decision email(s) sent", batch_id, sent)

    async def _add_series_copies(
        self,
        org_id: str,
        actor: User,
        member_id: str,
        sessions: Sequence[Tuple[str, date]],
        batch_id: Optional[str],
        noun: str,
        verb: str,
    ) -> None:
        """Stage one copy for each CC position holder of a batch approval, as
        ``_copy_decision`` does for one request and with what it leaves out
        (the member's reason and category, the decider's note)."""
        policy = await self.get_policy(org_id)
        if not policy.cc_position_ids:
            return
        ids = await self._holder_ids(
            org_id, Position.id.in_(list(policy.cc_position_ids))
        ) - {member_id, str(actor.id)}
        if not ids:
            return
        recipients = (
            (
                await self.db.execute(
                    select(User.id).where(
                        User.id.in_(sorted(ids)), User.organization_id == org_id
                    )
                )
            )
            .scalars()
            .all()
        )
        name = (await self._names(org_id, [member_id])).get(member_id, "A member")
        titles = {title for title, _ in sessions}
        title = next(iter(titles)) if len(titles) == 1 else "several sessions"
        for recipient_id in recipients:
            self.db.add(
                NotificationLog(
                    id=generate_uuid(),
                    organization_id=org_id,
                    recipient_id=str(recipient_id),
                    channel=NotificationChannel.IN_APP,
                    category=CC_NOTICE_CATEGORY,
                    subject=f"Waiver {noun} approved — {name}, {title}",
                    message=(
                        f"{name}'s {noun} to be excused from "
                        f"{series_what(sessions)} {verb} approved."
                    ),
                    # The holders cannot open the requests, and a series has
                    # no one session to lead to.
                    action_url=None,
                    notification_metadata={SERIES_PROMPT_METADATA_KEY: batch_id},
                    delivered=True,
                )
            )

    async def _copy_decision(
        self,
        org_id: str,
        request: AttendanceWaiverRequest,
        actor: User,
        action: AttendanceWaiverAction,
    ) -> None:
        """Tell the holders of the policy's CC positions how a request ended.

        Only a final decision reaches here (approve, deny, the Chief's
        override); a withdrawal, an expiry or a void of an undecided request
        is not one and is not copied. An approval that stops standing is
        copied separately, by ``_ReversalCopies``. The holders are informed
        only: they cannot open the request, so the notice carries who, which session, when and the outcome, and
        never the member's reason, category or the decider's note. It leads to
        the session while the event exists, and nowhere once it is gone.
        After the commit, and never allowed to fail the decision.
        """
        try:
            policy = await self.get_policy(org_id)
            if not policy.cc_position_ids:
                return
            # One notice per person, however many CC positions they hold; the
            # member and the decider already have their own notice or the
            # decision in hand.
            ids = await self._holder_ids(
                org_id, Position.id.in_(list(policy.cc_position_ids))
            ) - {str(request.user_id), str(actor.id)}
            if not ids:
                return
            recipients = list(
                (
                    await self.db.execute(
                        select(User).where(
                            User.id.in_(sorted(ids)), User.organization_id == org_id
                        )
                    )
                )
                .scalars()
                .all()
            )
            name = (await self._names(org_id, [request.user_id])).get(
                str(request.user_id), "A member"
            )
            title = request.event_title_snapshot
            day = _day_label(request.session_date)
            if action == AttendanceWaiverAction.CHIEF_OVERRIDE:
                word, outcome = "approved", "was approved by the Chief on review"
            elif action == AttendanceWaiverAction.APPROVED:
                word, outcome = "approved", "was approved"
            else:
                word, outcome = "not approved", "was not approved"
            subject = f"Waiver request {word} — {name}, {title}"
            sentence = (
                f'{name}\'s request to be excused from "{title}" on {day} '
                f"{outcome}."
            )
            path = f"/events/{request.event_id}" if request.event_id else None
            for recipient in recipients:
                self.db.add(
                    NotificationLog(
                        id=generate_uuid(),
                        organization_id=org_id,
                        recipient_id=str(recipient.id),
                        channel=NotificationChannel.IN_APP,
                        category=CC_NOTICE_CATEGORY,
                        subject=subject,
                        message=sentence,
                        action_url=path,
                        notification_metadata={
                            PROMPT_METADATA_KEY: str(request.id),
                            "event_id": (
                                str(request.event_id) if request.event_id else None
                            ),
                        },
                        delivered=True,
                    )
                )
            await self.db.commit()
        except Exception:
            logger.exception(
                "Failed to copy the decision on waiver request {}", request.id
            )
            await self._recover(request)
        # In-app only. Email copies of a decision come from the decided
        # template's own CC addresses and CC positions, so a person named in
        # both places is not emailed twice.

    async def _notify_member_asked(
        self, org_id: str, request: AttendanceWaiverRequest, actor: User
    ) -> None:
        """Tell the member a decider has a question, never what it is: the
        question stays on the request, encrypted, behind sign-in."""
        name = (await self._names(org_id, [actor.id])).get(str(actor.id), "An officer")
        title = request.event_title_snapshot
        day = _day_label(request.session_date)
        subject = f"Question about your waiver request — {title}"
        sentence = (
            f"{name} asked for more information about your request to be "
            f'excused from "{title}" on {day}. Open it to answer.'
        )
        url = member_answer_url(request)
        try:
            self.db.add(
                NotificationLog(
                    id=generate_uuid(),
                    organization_id=org_id,
                    recipient_id=str(request.user_id),
                    channel=NotificationChannel.IN_APP,
                    category=MEMBER_UPDATE_CATEGORY,
                    subject=subject,
                    message=sentence,
                    action_url=url,
                    notification_metadata={PROMPT_METADATA_KEY: str(request.id)},
                    delivered=True,
                )
            )
            await self.db.commit()
        except Exception:
            logger.exception(
                "Failed to tell the member of a question on waiver request {}",
                request.id,
            )
            await self._recover(request)
            return
        member = (
            await self.db.execute(
                select(User).where(
                    User.id == str(request.user_id), User.organization_id == org_id
                )
            )
        ).scalar_one_or_none()
        if member is not None:
            await self._email_notice(
                org_id,
                request,
                [member],
                SPECS[request.workflow].member_record_email_kind,
                subject,
                [sentence],
                url,
                "Answer the Question",
            )

    async def _email_notice(
        self,
        org_id: str,
        request: AttendanceWaiverRequest,
        recipients: Iterable[User],
        kind: EmailKind,
        subject: str,
        sentences: Sequence[str],
        path: Optional[str],
        button: str,
    ) -> Optional[bool]:
        """Email a notice that an in-app row also carries, through
        ``send_waiver_email`` (which states the rules). Called after the commit
        and never allowed to fail the action: a failure is logged by request
        id and swallowed, and reported as False."""
        try:
            return await send_waiver_email(
                self.db, org_id, recipients, kind, subject, sentences, path, button
            )
        except Exception:
            logger.exception("Failed to email about waiver request {}", request.id)
            return False

    async def _email(
        self, org_id: str, request: AttendanceWaiverRequest, action_id: str
    ) -> None:
        """The emails a log row calls for, after the commit (see
        ``AttendanceWaiverEmails``). Never fails the request; a failed send
        rolls the session back, so ``request`` is reloaded for the caller.
        Both workflows send, each from its own templates (``_TEMPLATES`` in
        the email service)."""
        # Read before sending: a rollback there expires the request.
        request_id = str(request.id)
        sent = await AttendanceWaiverEmails(self.db).send_for_action(
            org_id, str(action_id)
        )
        logger.info("Waiver request {}: {} email(s) sent", request_id, sent)
        try:
            await self.db.refresh(request)
        except Exception:
            logger.exception("Failed to reload waiver request {}", request_id)

    async def _recover(self, request: AttendanceWaiverRequest) -> None:
        """Reset the session after a failed notice, keeping ``request`` usable.

        A rollback expires every loaded instance, and the endpoint still has
        to serialize the request; reading an expired attribute in an async
        session raises rather than lazy-loading.
        """
        try:
            await self.db.rollback()
            await self.db.refresh(request)
        except Exception:
            logger.exception("Failed to reload waiver request {}", request.id)


def attachment_row(
    request: AttendanceWaiverRequest, ordinal: int, file: StoredFile, uploader_id: str
) -> AttendanceWaiverAttachment:
    """The row for a document stored under ``request``. The uploader's
    filename is deliberately not copied from ``file`` (see the model)."""
    return AttendanceWaiverAttachment(
        id=generate_uuid(),
        organization_id=str(request.organization_id),
        request_id=str(request.id),
        ordinal=ordinal,
        file_path=file.path,
        mime_type=file.mime_type,
        file_size=file.size,
        sha256=file.sha256,
        uploaded_by=uploader_id,
        uploaded_at=_now(),
    )


def decider_action_url(request: AttendanceWaiverRequest) -> str:
    """Where a decider's prompt leads: the request's own page."""
    return f"{SPECS[request.workflow].decider_path}/{request.id}"


async def archive_settled_series_prompt(
    db: AsyncSession,
    org_id: str,
    request: AttendanceWaiverRequest,
    *,
    commit: bool = True,
) -> None:
    """Archive the series prompt ``request`` was announced by, once nothing in
    its series is pending. A request made on its own has none.

    Call after the change to ``request`` is flushed: the count reads the
    database. ``commit`` as ``archive_related_notifications``.
    """
    batch_id = request.series_batch_id
    if not batch_id:
        return
    pending = (
        await db.execute(
            select(func.count(AttendanceWaiverRequest.id)).where(
                AttendanceWaiverRequest.organization_id == org_id,
                AttendanceWaiverRequest.series_batch_id == batch_id,
                AttendanceWaiverRequest.status == AttendanceWaiverStatus.PENDING,
            )
        )
    ).scalar_one()
    if pending:
        return
    await NotificationsService(db).archive_related_notifications(
        org_id,
        REVIEW_PROMPT_CATEGORY,
        SERIES_PROMPT_METADATA_KEY,
        str(batch_id),
        commit=commit,
    )


async def send_waiver_email(
    db: AsyncSession,
    org_id: str,
    recipients: Iterable[User],
    kind: EmailKind,
    subject: str,
    sentences: Sequence[str],
    path: Optional[str],
    button: str,
    heading: str = "Waiver Request",
) -> Optional[bool]:
    """Email a waiver notice whose in-app row says the same thing.

    The one way waiver email is sent (CLAUDE.md pitfall #18), for a notice
    about a request (``AttendanceWaiverService._email_notice``) and for the
    reminder sent before one exists (``attendance_waiver_decline_reminders``).
    ``sentences`` are the same plain words as the in-app row: never a
    member's reason, a decider's note, or a question or answer, which may be
    medical and stay behind sign-in. Each recipient's email preferences
    decide, under ``kind``. ``path`` None sends no button. Returns True once
    sent, False when the send failed, None when nobody was owed it (no
    address, or every recipient's preferences said no). Raises on anything
    else; each caller logs by the id it has and swallows it.
    """
    org = (
        await db.execute(select(Organization).where(Organization.id == org_id))
    ).scalar_one_or_none()
    required = department_required_kinds(org)
    to_emails = sorted(
        {
            str(user.email)
            for user in recipients
            if user.email
            and member_receives_email(user.notification_preferences, kind, required)
        }
    )
    if not to_emails:
        return None
    from app.services.email_service import EmailService, wrap_email_body

    body = "".join(f"<p>{html.escape(line)}</p>" for line in sentences)
    text_body = "\n\n".join(sentences)
    if path is not None:
        url = f"{app_settings.FRONTEND_URL}{path}"
        body += (
            '<p style="text-align: center;">'
            f'<a href="{html.escape(url)}" class="button" role="link">'
            f"{html.escape(button)}</a></p>"
        )
        text_body += f"\n\n{button}: {url}"
    html_body = wrap_email_body(org, heading, body)
    return bool(
        await EmailService(organization=org).send_email(
            to_emails=to_emails,
            subject=subject,
            html_body=html_body,
            text_body=text_body,
            db=db,
            template_type="attendance_waiver_notice",
        )
    )


def member_action_url(request: AttendanceWaiverRequest) -> str:
    """Where the member's notice leads: the session, or their list once the
    event is gone."""
    if request.event_id:
        return f"/events/{request.event_id}"
    return SPECS[request.workflow].member_fallback_url


def member_answer_url(request: AttendanceWaiverRequest) -> str:
    """Where the member answers a question: My Training's list of their
    requests holds the answer form. The meeting workflow has no such list: its
    member answers on the meeting's event page, where its other notices go."""
    if request.workflow == TRAINING_WORKFLOW:
        return TRAINING_SPEC.member_fallback_url
    return member_action_url(request)


def _start_order(events: Sequence[Event]) -> List[int]:
    """Indexes of ``events`` in start order, the order a series is assessed,
    listed and emailed in."""
    return sorted(
        range(len(events)),
        key=lambda i: (_utc(events[i].start_datetime), str(events[i].id)),
    )


def _day_label(day: date) -> str:
    return f"{calendar.month_name[day.month]} {day.day}, {day.year}"


# ---------------------------------------------------------------------------
# The meeting workflow's grant, and what the event's lifecycle does to requests
# ---------------------------------------------------------------------------


def _apply_meeting_waiver(
    attendee: MeetingAttendee, request: AttendanceWaiverRequest, granted_by
) -> bool:
    """Write ``request``'s waiver onto ``attendee``; False when it has one.

    A waiver already there (the Secretary granted one by hand) is left as it
    is: the member is excused either way, and the Secretary's words are not
    overwritten. ``present`` is never touched: if the member checked in,
    check-in wins (``tally_attendance``).
    """
    if attendee.waiver_reason:
        return False
    attendee.excused = True
    attendee.waiver_reason = meeting_waiver_text(request.category)
    attendee.waiver_granted_by = str(granted_by) if granted_by else None
    attendee.waiver_granted_at = request.decided_at or _now()
    attendee.waiver_request_id = str(request.id)
    return True


def _absent_waived_attendee(
    org_id: str, meeting_id: str, request: AttendanceWaiverRequest, granted_by
) -> MeetingAttendee:
    attendee = MeetingAttendee(
        id=generate_uuid(),
        organization_id=org_id,
        meeting_id=str(meeting_id),
        user_id=str(request.user_id),
        # Explicit: the column defaults to True, which would record a member
        # who asked to be excused as having attended.
        present=False,
        excused=False,
        recorded_by=str(granted_by) if granted_by else None,
        recorded_via=AttendanceRecordedVia.WAIVER_REQUEST,
    )
    _apply_meeting_waiver(attendee, request, granted_by)
    return attendee


async def grant_meeting_waiver(
    db: AsyncSession,
    org_id: str,
    request: AttendanceWaiverRequest,
    *,
    actor_id: Optional[str],
) -> int:
    """Write an approved meeting request onto its event's minutes record.

    Does not commit. Nothing to write when no minutes record exists yet:
    ``MeetingsService.create_from_event`` carries the approval over when it
    builds one. The caller holds the event shared (``_locked_request``), and
    each minutes record is locked here before its attendee is read, the
    parent the Secretary's own grant locks too (pitfall #27), so the unique
    (meeting, member) row is found rather than inserted twice. Returns the
    number of minutes records written to.
    """
    if not request.event_id:
        return 0
    meetings = (
        (
            await db.execute(
                select(Meeting)
                .where(
                    Meeting.organization_id == org_id,
                    Meeting.event_id == str(request.event_id),
                )
                .with_for_update()
            )
        )
        .scalars()
        .all()
    )
    written = 0
    for meeting in meetings:
        attendee = (
            await db.execute(
                select(MeetingAttendee)
                .where(
                    MeetingAttendee.organization_id == org_id,
                    MeetingAttendee.meeting_id == str(meeting.id),
                    MeetingAttendee.user_id == str(request.user_id),
                )
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalar_one_or_none()
        if attendee is None:
            db.add(_absent_waived_attendee(org_id, meeting.id, request, actor_id))
            written += 1
        elif _apply_meeting_waiver(attendee, request, actor_id):
            written += 1
    return written


async def carry_over_meeting_waivers(
    db: AsyncSession,
    org_id: str,
    event_id: str,
    meeting_id: str,
    attendees: Dict[str, MeetingAttendee],
) -> int:
    """Approved meeting requests for ``event_id``, onto a new minutes record.

    For ``MeetingsService.create_from_event``, inside its lock on the event
    and before its commit. ``attendees`` are the rows it is about to insert,
    by member; a member with no row gets one, absent. A locking read: the
    caller's snapshot may predate an approval that committed while it waited
    for the event (pitfall #27). Returns how many were carried over.
    """
    approved = (
        (
            await db.execute(
                select(AttendanceWaiverRequest)
                .where(
                    AttendanceWaiverRequest.organization_id == org_id,
                    AttendanceWaiverRequest.event_id == str(event_id),
                    AttendanceWaiverRequest.workflow == MEETING_WORKFLOW,
                    AttendanceWaiverRequest.status == AttendanceWaiverStatus.APPROVED,
                )
                .with_for_update(read=True)
            )
        )
        .scalars()
        .all()
    )
    carried = 0
    for request in approved:
        attendee = attendees.get(str(request.user_id))
        if attendee is None:
            attendee = _absent_waived_attendee(
                org_id, meeting_id, request, request.decided_by
            )
            attendees[str(request.user_id)] = attendee
            db.add(attendee)
            carried += 1
        elif _apply_meeting_waiver(attendee, request, request.decided_by):
            carried += 1
    return carried


@dataclass(frozen=True)
class MemberNotice:
    """An email owed to a member about their request, once the caller commits.

    ``reconfirm_for_rescheduled_events`` (a session moved) and
    ``void_pending_for_events`` (a session cancelled or deleted) run inside
    the caller's transaction, so they cannot send mail: an email about a
    change the caller then rolls back would tell the member of something that
    never happened. The caller sends these with ``send_member_notices`` once
    it has committed.
    """

    request_id: str
    workflow: AttendanceWaiverWorkflow
    subject: str
    sentences: Tuple[str, ...]
    # A moved start changes grading and goes under the workflow's
    # ``member_record_email_kind``; a void does not (see ``WorkflowSpec``).
    changes_grading: bool = False
    # The log row this notice reports (``RESCHEDULED`` or ``VOIDED``): each
    # send is claimed against it and the member, so a retried send of the
    # same notices emails once (CLAUDE.md pitfall #36).
    action_id: Optional[str] = None


def _same_instant(a: datetime, b: datetime) -> bool:
    """Whether two stored starts are the same moment.

    DATETIME keeps whole seconds and MySQL rounds a fraction, so a start read
    back can differ from the value written by under a second.
    """
    return abs(_utc(a) - _utc(b)) < timedelta(seconds=1)


def _when_label(value: datetime, tz) -> str:
    """A start as the department's wall clock, for a sentence."""
    local = to_local(value, tz)
    clock = local.strftime("%I:%M %p").lstrip("0")
    return f"{_day_label(local.date())} at {clock}"


async def _unapply_meeting_waiver(
    db: AsyncSession, org_id: str, request: AttendanceWaiverRequest
) -> int:
    """Take ``request``'s waiver off the minutes records: the reverse of
    ``_apply_meeting_waiver``.

    Only a row the request wrote (``waiver_request_id``): a waiver the
    Secretary granted, or rewrote in their own words, is theirs and stays.
    ``present`` is never touched. The minutes records are locked before their
    attendees, as ``grant_meeting_waiver`` does. Does not commit; returns how
    many rows were cleared.
    """
    if request.event_id:
        await db.execute(
            select(Meeting.id)
            .where(
                Meeting.organization_id == org_id,
                Meeting.event_id == str(request.event_id),
            )
            .with_for_update()
        )
    attendees = (
        (
            await db.execute(
                select(MeetingAttendee)
                .where(
                    MeetingAttendee.organization_id == org_id,
                    MeetingAttendee.waiver_request_id == str(request.id),
                )
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        )
        .scalars()
        .all()
    )
    for attendee in attendees:
        attendee.excused = False
        attendee.waiver_reason = None
        attendee.waiver_granted_by = None
        attendee.waiver_granted_at = None
        attendee.waiver_request_id = None
    return len(attendees)


def _correction_keeps_decision(
    request: AttendanceWaiverRequest, event: Event, tz: ZoneInfo, now: datetime
) -> bool:
    """Whether a moved start leaves an approval as it is (owner decision,
    2026-11-23): the session had already started when the start was changed,
    so the edit corrects the record of a session that was held, or the new
    start keeps the session's local date. Either way the member's reason for
    missing it still holds. Any other move reopens the request.
    """
    if _utc(request.event_start_snapshot) <= now:
        return True
    return local_date(event.start_datetime, tz) == request.session_date


def waiver_covers_session(named: Optional[Iterable[Any]], counting: Set[str]) -> bool:
    """Whether a training waiver covers a session: a blanket one always does,
    and one naming requirements only when it names every requirement the
    session counts toward (owner decision 2026-12-16)."""
    ids = {str(i) for i in named or []}
    return not ids or (bool(counting) and counting <= ids)


def _counting_among(
    graded: Sequence[TrainingRequirement],
    linked: Set[str],
    session_day: date,
    joined: Optional[date],
) -> List[TrainingRequirement]:
    """Of the member's graded attendance requirements, those a session linked
    to ``linked`` counts toward on ``session_day``. Shared by one session's
    check and the cap's batch, so the two cannot drift."""
    return [
        req
        for req in graded
        if str(req.id) in linked and session_counts_for(req, session_day, joined)
    ]


class _ReversalCopies:
    """Tell the holders of the policy's CC positions that an approval they
    were copied on no longer stands (owner decision 2026-11-30): its session
    was cancelled or deleted, or moved and reopened the request. In-app
    only, like the decision copy (``_copy_decision``), and informed only:
    who, which session and what happened, never the reason, category or
    note. Inside the caller's transaction, which commits it with the change.

    One per void or move. However many approvals it reverses, the policy and
    its holders are read once per workflow and the members' names once.
    """

    def __init__(
        self,
        db: AsyncSession,
        org_id: str,
        requests: Sequence[AttendanceWaiverRequest],
    ):
        self.db = db
        self.org_id = org_id
        self._user_ids = sorted({str(r.user_id) for r in requests})
        self._holders: Dict[str, Set[str]] = {}
        self._names: Optional[Dict[str, str]] = None

    async def _holders_for(self, workflow: Any) -> Set[str]:
        key = str(getattr(workflow, "value", workflow))
        if key not in self._holders:
            service = AttendanceWaiverService(self.db, workflow)
            policy = await service.get_policy(self.org_id)
            self._holders[key] = (
                await service._holder_ids(
                    self.org_id, Position.id.in_(list(policy.cc_position_ids))
                )
                if policy.cc_position_ids
                else set()
            )
        return self._holders[key]

    async def _name(self, workflow: Any, user_id: str) -> str:
        if self._names is None:
            self._names = await AttendanceWaiverService(self.db, workflow)._names(
                self.org_id, self._user_ids
            )
        return self._names.get(str(user_id), "A member")

    async def copy(
        self,
        request: AttendanceWaiverRequest,
        subject_word: str,
        sentence: str,
        path: Optional[str],
    ) -> None:
        ids = await self._holders_for(request.workflow) - {str(request.user_id)}
        if not ids:
            return
        name = await self._name(request.workflow, str(request.user_id))
        subject = (
            f"Waiver approval {subject_word} — {name}, {request.event_title_snapshot}"
        )
        message = f"{name}'s {sentence}"
        for recipient_id in sorted(ids):
            self.db.add(
                NotificationLog(
                    id=generate_uuid(),
                    organization_id=self.org_id,
                    recipient_id=recipient_id,
                    channel=NotificationChannel.IN_APP,
                    category=CC_NOTICE_CATEGORY,
                    subject=subject,
                    message=message,
                    action_url=path,
                    notification_metadata={
                        PROMPT_METADATA_KEY: str(request.id),
                        "event_id": (
                            str(request.event_id) if request.event_id else None
                        ),
                    },
                    delivered=True,
                )
            )


async def _acting_officer(
    db: AsyncSession, org_id: str, actor_id: Optional[str]
) -> Optional[User]:
    """The officer whose cancellation, deletion or move of a session voided or
    reopened its requests, to name on the log entries and audit events those
    changes write (owner decision 2026-12-02). ``None`` when no person acted
    (an automated path) or the id is not one of the department's members.

    A plain read, never ``FOR UPDATE``: the callers hold the events and must
    not take a ``users`` row lock (see ``reconfirm_for_rescheduled_events``).
    """
    if not actor_id:
        return None
    return (
        await db.execute(
            select(User).where(User.id == str(actor_id), User.organization_id == org_id)
        )
    ).scalar_one_or_none()


def _audit_actor(actor: Optional[User]) -> dict:
    """``log_audit_event``'s user fields for an acting officer, if any. The
    department is passed separately, so an entry without an officer still
    lands in its trail."""
    if actor is None:
        return {}
    return {"user_id": str(actor.id), "username": actor.username}


async def _supersede_denial(
    db: AsyncSession,
    org_id: str,
    request: AttendanceWaiverRequest,
    event: Event,
    old_when: str,
    new_when: str,
    actor: Optional[User] = None,
) -> MemberNotice:
    """Close a denial its session's move has overtaken (owner decision
    2026-11-30). The denial answered the old date; voiding frees the
    session's slot, so the member may ask about the new date, and the log
    keeps the denial beside the reason it closed. Part of
    ``reconfirm_for_rescheduled_events``, inside its caller's transaction."""
    spec = SPECS[request.workflow]
    noun = spec.session_noun
    old_date = request.session_date
    # The snapshot keeps the date that was denied: the record shows what was
    # decided, and the log entry below names the new date. A voided request
    # is not selected by a later move, so the next run still writes nothing.
    request.status = AttendanceWaiverStatus.VOIDED
    request.live_key = None
    request.info_requested_at = None
    request.reconfirm_requested_at = None
    logged = AttendanceWaiverService._action(
        request,
        AttendanceWaiverAction.VOIDED,
        actor,
        f"The {noun} moved from {old_when} to {new_when}; the denial was for "
        f"the old date.",
    )
    db.add(logged)
    title = (event.title or spec.default_title)[:255]
    subject = f"Waiver request closed — {title}"
    sentences = (
        f'The {noun} "{title}" moved from {old_when} to {new_when}.',
        "Your request to be excused was denied for the old date, so it is "
        "closed. If you cannot attend on the new date, you may ask again.",
    )
    db.add(
        NotificationLog(
            id=generate_uuid(),
            organization_id=org_id,
            recipient_id=str(request.user_id),
            channel=NotificationChannel.IN_APP,
            category=MEMBER_UPDATE_CATEGORY,
            subject=subject,
            message=" ".join(sentences),
            action_url=member_action_url(request),
            notification_metadata={PROMPT_METADATA_KEY: str(request.id)},
            delivered=True,
        )
    )
    await log_audit_event(
        db=db,
        event_type="attendance_waiver_request_voided",
        event_category=spec.audit_category,
        organization_id=org_id,
        severity="info",
        **_audit_actor(actor),
        event_data={
            **AttendanceWaiverService._ids(request),
            "cause": "moved",
            "previous_session_date": old_date.isoformat(),
            "previous_status": AttendanceWaiverStatus.DENIED.value,
        },
    )
    return MemberNotice(
        request_id=str(request.id),
        workflow=request.workflow,
        subject=subject,
        sentences=sentences,
        # A moved session, like the reopened requests beside it: the member's
        # record changed, so the email is not one they can turn off.
        changes_grading=True,
        action_id=str(logged.id),
    )


async def reconfirm_for_rescheduled_events(
    db: AsyncSession,
    org_id: str,
    event_ids: Sequence[str],
    *,
    postponed: bool = False,
    actor_id: Optional[str] = None,
) -> List[MemberNotice]:
    """Send every pending or approved request for a moved session back to its
    member (owner decision, 2026-11-13), and close every denied one (owner
    decision 2026-11-30, below), except a decision the move does not
    unsettle: a correction to a session already held, or a new start on the
    same local date, keeps it and only updates its snapshot
    (``_correction_keeps_decision``, owner decision 2026-11-23).

    Owner decisions 2026-11-30: a postponement (``postponed``, from
    ``EventService.postpone_event``) is never a correction: the session did
    not happen and its attendance is wiped, so its approvals always reopen,
    even when the old start has passed. A denied request whose session moves
    in a way that unsettles decisions is closed (VOIDED, the denial kept in
    its log): it answered the old date, so the member may ask again about the
    new one, and no Chief's override can approve a date nobody was asked
    about. A move that keeps decisions keeps a denial too, as an approval.

    For every path that changes an event's start, inside the caller's
    transaction (it commits) while it holds the events exclusively; like
    ``void_pending_for_events`` it never takes a ``users`` row, so the lock
    order cannot cycle. A request whose snapshot already has the event's
    start is left alone, so a change that leaves the start where it was (a
    title, a room, the end alone) does nothing, and running this twice for one
    move writes nothing the second time (CLAUDE.md pitfall #36).

    Each moved request takes the new title, start and local date, goes back to
    PENDING with its decision cleared (the log keeps it) and waits on the
    member (``reconfirm_requested_at``); an approved meeting request's waiver
    comes off the minutes record. A denied request is voided instead
    (``_supersede_denial``), as above. The deciders' prompts are archived, and the member gets
    an in-app notice now and an email once the caller commits: the returned
    notices, for ``send_member_notices``.

    A member who never answers is not chased: the expiry task closes a request
    still pending seven days after its (new) session, and never sooner than
    seven days after this notice (``expires_at_for``).

    ``actor_id`` is the officer who moved the session; the log entries and
    audit events name them (owner decision 2026-12-02). An automated move
    passes none, and its entries name nobody.
    """
    ids = [str(e) for e in event_ids if e]
    if not ids:
        return []
    actor = await _acting_officer(db, org_id, actor_id)
    events = {
        str(e.id): e
        for e in (
            await db.execute(
                select(Event).where(Event.organization_id == org_id, Event.id.in_(ids))
            )
        ).scalars()
    }
    live = (
        (
            await db.execute(
                select(AttendanceWaiverRequest)
                .where(
                    AttendanceWaiverRequest.organization_id == org_id,
                    AttendanceWaiverRequest.event_id.in_(ids),
                    AttendanceWaiverRequest.status.in_(
                        [
                            AttendanceWaiverStatus.PENDING,
                            AttendanceWaiverStatus.APPROVED,
                            AttendanceWaiverStatus.DENIED,
                        ]
                    ),
                )
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        )
        .scalars()
        .all()
    )
    moved = [
        r
        for r in live
        if str(r.event_id) in events
        and not _same_instant(
            r.event_start_snapshot, events[str(r.event_id)].start_datetime
        )
    ]
    if not moved:
        return []
    tz = await resolve_scheduling_timezone(db, org_id)
    now = _now()
    notices: List[MemberNotice] = []
    copies = _ReversalCopies(db, org_id, moved)
    for request in moved:
        event = events[str(request.event_id)]
        spec = SPECS[request.workflow]
        noun = spec.session_noun
        was = request.status
        decided = was in (
            AttendanceWaiverStatus.APPROVED,
            AttendanceWaiverStatus.DENIED,
        )
        if (
            decided
            and not postponed
            and _correction_keeps_decision(request, event, tz, now)
        ):
            # Only the snapshot follows the event, so a second run for the
            # same edit finds nothing moved (pitfall #36).
            request.event_title_snapshot = (event.title or spec.default_title)[:255]
            request.event_start_snapshot = _utc(event.start_datetime)
            request.session_date = local_date(event.start_datetime, tz)
            continue
        old_date = request.session_date
        old_when = _when_label(request.event_start_snapshot, tz)
        new_when = _when_label(event.start_datetime, tz)
        if was == AttendanceWaiverStatus.DENIED:
            notices.append(
                await _supersede_denial(
                    db, org_id, request, event, old_when, new_when, actor
                )
            )
            continue
        if was == AttendanceWaiverStatus.APPROVED and (
            request.workflow == MEETING_WORKFLOW
        ):
            await _unapply_meeting_waiver(db, org_id, request)
        if was == AttendanceWaiverStatus.APPROVED:
            await copies.copy(
                request,
                "reopened",
                f'approved request to be excused from "{request.event_title_snapshot}"'
                f" on {_day_label(old_date)} was reopened: the {noun} moved to "
                f"{new_when}, so it will be decided again.",
                f"/events/{request.event_id}",
            )
        request.event_title_snapshot = (event.title or spec.default_title)[:255]
        request.event_start_snapshot = _utc(event.start_datetime)
        request.session_date = local_date(event.start_datetime, tz)
        request.status = AttendanceWaiverStatus.PENDING
        request.decided_at = None
        request.decided_by = None
        # It described the decision being cleared; a fresh one sets its own.
        request.chief_override = False
        request.info_requested_at = None
        request.reconfirm_requested_at = now
        logged = AttendanceWaiverService._action(
            request,
            AttendanceWaiverAction.RESCHEDULED,
            actor,
            f"The {noun} moved from {old_when} to {new_when}.",
        )
        db.add(logged)
        title = request.event_title_snapshot
        sentences = [
            f'The {noun} "{title}" you asked to be excused from moved from '
            f"{old_when} to {new_when}."
        ]
        if was == AttendanceWaiverStatus.APPROVED:
            sentences.append(
                "Its approval was for the old date, so the request will be "
                "decided again."
            )
        sentences.append(
            "Open your request to confirm you still need to be excused, or "
            "withdraw it."
        )
        subject = f"Confirm your waiver request — {title}"
        db.add(
            NotificationLog(
                id=generate_uuid(),
                organization_id=org_id,
                recipient_id=str(request.user_id),
                channel=NotificationChannel.IN_APP,
                category=MEMBER_UPDATE_CATEGORY,
                subject=subject,
                message=" ".join(sentences),
                action_url=member_action_url(request),
                notification_metadata={PROMPT_METADATA_KEY: str(request.id)},
                delivered=True,
            )
        )
        await log_audit_event(
            db=db,
            event_type="attendance_waiver_request_rescheduled",
            event_category=spec.audit_category,
            # The department explicitly: an automated move has no officer,
            # and the audit log otherwise takes it only from a user.
            organization_id=org_id,
            severity="info",
            **_audit_actor(actor),
            event_data={
                **AttendanceWaiverService._ids(request),
                "previous_session_date": old_date.isoformat(),
                "previous_status": was.value,
            },
        )
        notices.append(
            MemberNotice(
                request_id=str(request.id),
                workflow=request.workflow,
                subject=subject,
                sentences=tuple(sentences),
                changes_grading=True,
                action_id=str(logged.id),
            )
        )
    await db.flush()
    archive = NotificationsService(db)
    for request in moved:
        await archive.archive_related_notifications(
            org_id,
            REVIEW_PROMPT_CATEGORY,
            PROMPT_METADATA_KEY,
            str(request.id),
            commit=False,
        )
    return notices


async def send_member_notices(
    db: AsyncSession, org_id: str, notices: Sequence[MemberNotice]
) -> None:
    """Email the members a moved, cancelled or deleted session left a notice
    for (``reconfirm_for_rescheduled_events``, ``void_pending_for_events``).

    After the caller's commit, and never allowed to fail it: the change
    stands whether or not a mail server answered. Safe to call again with
    the same notices: each is claimed against its log row and the member,
    and only a failed or unowed send is released for another try.
    """
    for notice in notices:
        service = AttendanceWaiverService(db, notice.workflow)
        try:
            request = await service._find(str(org_id), notice.request_id)
            member = (
                None
                if request is None
                else (
                    await db.execute(
                        select(User).where(
                            User.id == str(request.user_id),
                            User.organization_id == str(org_id),
                        )
                    )
                ).scalar_one_or_none()
            )
        except Exception:
            logger.exception(
                "Failed to load waiver request {} to email its member",
                notice.request_id,
            )
            continue
        if request is None or member is None:
            continue
        claim = await _claim_member_notice(db, str(org_id), notice, member)
        if notice.action_id is not None and claim is None:
            continue
        sent = await service._email_notice(
            str(org_id),
            request,
            [member],
            (
                service.spec.member_record_email_kind
                if notice.changes_grading
                else service.spec.member_email_kind
            ),
            notice.subject,
            notice.sentences,
            member_action_url(request),
            "View Request",
        )
        if claim is not None:
            await _settle_member_notice(db, claim, sent)


async def _claim_member_notice(
    db: AsyncSession, org_id: str, notice: MemberNotice, member: User
) -> Optional[AttendanceWaiverEmailSend]:
    """Claim the email ``notice`` owes ``member``; None when it is already
    claimed (sent, or in flight elsewhere) or names no log row.

    The unique (action_id, recipient_key) the template emails use is what
    stops a second send, so this is safe however often the caller retries.
    """
    if notice.action_id is None:
        return None
    claim = AttendanceWaiverEmailSend(
        id=generate_uuid(),
        organization_id=org_id,
        request_id=notice.request_id,
        action_id=notice.action_id,
        recipient_key=user_key(str(member.id)),
        is_copy=False,
    )
    try:
        async with db.begin_nested():
            db.add(claim)
            await db.flush()
        await db.commit()
    except IntegrityError:
        return None
    except Exception:
        logger.exception(
            "Failed to claim the email for waiver request {}", notice.request_id
        )
        await db.rollback()
        return None
    return claim


async def _settle_member_notice(
    db: AsyncSession, claim: AttendanceWaiverEmailSend, sent: Optional[bool]
) -> None:
    """Stamp a sent claim; release one that sent nothing, so a retry (or a
    member who later opts in, for an unsent one) is not refused by it."""
    try:
        if sent:
            claim.sent_at = datetime.now(dt_timezone.utc)
        else:
            await db.delete(claim)
        await db.commit()
    except Exception:
        logger.exception(
            "Failed to record the email for waiver request {}", claim.request_id
        )
        await db.rollback()


async def void_pending_for_events(
    db: AsyncSession,
    org_id: str,
    event_ids: Sequence[str],
    cause: str,
    *,
    actor_id: Optional[str] = None,
) -> List[MemberNotice]:
    """Void every pending, approved or denied request, of either workflow, for
    these events.

    For the event's cancellation or deletion, inside the caller's
    transaction (it commits) while it holds the events exclusively. The
    request is about a session that will not now be held, so there is nothing
    left to decide or excuse: it is voided, which frees its slot. An approved
    one also gives the waiver back (owner decision 2026-11-23): it stops
    counting toward the cap, which counts approved requests only, and a
    meeting waiver it wrote comes off the minutes record. Its deciders'
    prompts are archived and the member is told: in the app now, and by email
    once the caller commits, through the returned notices and
    ``send_member_notices`` (CLAUDE.md pitfall #18). A second run finds
    nothing left to void, so it owes no second notice (pitfall #36). A denied
    request is voided too (owner decision 2026-11-30), so no Chief's override
    can later approve a session that was never held; its log keeps the
    denial. ``cause`` is "cancelled" or "deleted", for the log and the
    notice. ``actor_id`` is the officer who cancelled or deleted the session;
    the log entries and audit events name them (owner decision 2026-12-02).
    An import undo or other automated path passes none.
    """
    ids = [str(e) for e in event_ids if e]
    if not ids:
        return []
    pending = list(
        (
            await db.execute(
                select(AttendanceWaiverRequest)
                .where(
                    AttendanceWaiverRequest.organization_id == org_id,
                    AttendanceWaiverRequest.event_id.in_(ids),
                    # Denied too (owner decision 2026-11-30): a denial for a
                    # session that is not held must not stay overridable, or a
                    # Chief's later override approves a session that never
                    # happened and spends a waiver for good.
                    AttendanceWaiverRequest.status.in_(
                        [
                            AttendanceWaiverStatus.PENDING,
                            AttendanceWaiverStatus.APPROVED,
                            AttendanceWaiverStatus.DENIED,
                        ]
                    ),
                )
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        )
        .scalars()
        .all()
    )
    notices: List[MemberNotice] = []
    copies = _ReversalCopies(db, org_id, pending)
    actor = await _acting_officer(db, org_id, actor_id) if pending else None
    for request in pending:
        spec = SPECS[request.workflow]
        was = request.status
        was_approved = was == AttendanceWaiverStatus.APPROVED
        if was_approved and request.workflow == MEETING_WORKFLOW:
            await _unapply_meeting_waiver(db, org_id, request)
        subject = f"Waiver request closed — {request.event_title_snapshot}"
        sentences = [
            f"Your request to be excused from "
            f'"{request.event_title_snapshot}" on '
            f"{_day_label(request.session_date)} was closed: the "
            f"{spec.session_noun} was {cause}."
        ]
        if was_approved:
            sentences.append(
                "It had been approved; since nothing is held, it no longer "
                "counts toward your limit of waivers."
            )
        elif was == AttendanceWaiverStatus.DENIED:
            sentences.append(
                "It had been denied; since nothing is held, the denial no "
                "longer applies."
            )
        sentence = " ".join(sentences)
        if was_approved:
            await copies.copy(
                request,
                "withdrawn",
                f'approved request to be excused from "{request.event_title_snapshot}"'
                f" on {_day_label(request.session_date)} no longer stands: the "
                f"{spec.session_noun} was {cause}.",
                # Not the event: it may be about to be deleted.
                None,
            )
        logged = AttendanceWaiverService._action(
            request,
            AttendanceWaiverAction.VOIDED,
            actor,
            f"The {spec.session_noun} was {cause}.",
        )
        notices.append(
            MemberNotice(
                request_id=str(request.id),
                workflow=request.workflow,
                subject=subject,
                sentences=tuple(sentences),
                action_id=str(logged.id),
            )
        )
        request.status = AttendanceWaiverStatus.VOIDED
        request.live_key = None
        request.info_requested_at = None
        # A voided request waits on nobody; left set, the row still read as
        # "member to confirm" and kept the reconfirm expiry candidate.
        request.reconfirm_requested_at = None
        db.add(logged)
        db.add(
            NotificationLog(
                id=generate_uuid(),
                organization_id=org_id,
                recipient_id=str(request.user_id),
                channel=NotificationChannel.IN_APP,
                category=MEMBER_UPDATE_CATEGORY,
                subject=subject,
                message=sentence,
                # Not the event: it may be about to be deleted.
                action_url=spec.member_fallback_url,
                notification_metadata={PROMPT_METADATA_KEY: str(request.id)},
                delivered=True,
            )
        )
        await log_audit_event(
            db=db,
            event_type="attendance_waiver_request_voided",
            event_category=spec.audit_category,
            # The department explicitly: an automated cancellation has no
            # officer, and the audit log otherwise takes it only from a user.
            organization_id=org_id,
            severity="info",
            **_audit_actor(actor),
            event_data={
                **AttendanceWaiverService._ids(request),
                "cause": cause,
                "previous_status": was.value,
            },
        )
    if pending:
        await db.flush()
        notifications = NotificationsService(db)
        for request in pending:
            await notifications.archive_related_notifications(
                org_id,
                REVIEW_PROMPT_CATEGORY,
                PROMPT_METADATA_KEY,
                str(request.id),
                commit=False,
            )
            await archive_settled_series_prompt(db, org_id, request, commit=False)
    return notices


# A withdrawn or voided request no longer asks anything of anyone, so the
# roster treats the member as not having asked.
_ROSTER_HIDDEN_STATUSES = (
    AttendanceWaiverStatus.WITHDRAWN,
    AttendanceWaiverStatus.VOIDED,
)


async def excuse_request_statuses(
    db: AsyncSession, organization_id: str, event_id: str
) -> Dict[str, str]:
    """Each member's latest request to be excused from one event, by status.

    For the attendance roster (owner decision 2026-12-05): an organizer or
    officer sees beside a Not going reply whether the member asked to be
    excused and where that stands. Only the status is returned; the reason
    stays with the member and the officers who decide requests. Members with
    no request, or only withdrawn or voided ones, are absent from the map.
    """
    rows = (
        await db.execute(
            select(
                AttendanceWaiverRequest.user_id,
                AttendanceWaiverRequest.status,
            )
            .where(
                AttendanceWaiverRequest.organization_id == str(organization_id),
                AttendanceWaiverRequest.event_id == str(event_id),
                AttendanceWaiverRequest.status.not_in(_ROSTER_HIDDEN_STATUSES),
            )
            .order_by(
                AttendanceWaiverRequest.submitted_at,
                AttendanceWaiverRequest.id,
            )
        )
    ).all()
    # Ascending order, so a member's newest request is written last and wins.
    return {str(user_id): status.value for user_id, status in rows}
