"""
Event Request API Endpoints

Endpoints for the public outreach event request pipeline.
Includes public submission, admin review, status transitions,
pipeline task completion, assignment, comments, scheduling with
room booking, postponement, public cancellation, and email templates.

The pipeline is intentionally fluid — departments configure their own
checklist tasks via settings and work them in whatever order suits
their workflow.
"""

import copy
import html as _html
from datetime import datetime, timezone
from typing import TYPE_CHECKING, List, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from loguru import logger
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.attendance_lock import attendance_lock_http_error
from app.api.dependencies import (
    PaginationParams,
    get_current_user,
    require_all_permissions,
    require_permission,
    user_has_permission,
)
from app.core.captcha import require_captcha
from app.core.database import get_db
from app.core.public_portal_security import check_ip_rate_limit
from app.core.security_middleware import (
    daily_cap_exceeded,
    get_client_ip,
    public_rate_limit,
)
from app.core.utils import safe_error_detail
from app.models.event_request import (
    EventRequest,
    EventRequestActivity,
    EventRequestEmailTemplate,
    EventRequestSource,
    EventRequestStatus,
)
from app.models.location import Location
from app.models.user import Organization, User
from app.schemas.apparatus_event import AttachCrewRequest
from app.schemas.event_request import (
    EmailTemplateCreate,
    EmailTemplateResponse,
    EmailTemplateUpdate,
    EventRequestAssign,
    EventRequestComment,
    EventRequestCreate,
    EventRequestFeedbackResponse,
    EventRequestListItem,
    EventRequestPostpone,
    EventRequestPublicCancel,
    EventRequestPublicStatus,
    EventRequestResponse,
    EventRequestSchedule,
    EventRequestStaffCreate,
    EventRequestStaffingCreate,
    EventRequestStaffingResponse,
    EventRequestStatusLinkResult,
    EventRequestStatusLinkSend,
    EventRequestStatusUpdate,
    EventRequestVolunteerCall,
    EventRequestVolunteerCallResult,
    FeedbackFollowUpMark,
    FeedbackFollowUpNoteChange,
    FeedbackList,
    PublicFeedbackForm,
    PublicFeedbackSent,
    SendTemplateEmail,
    StaffingRequiredUpdate,
    TaskCompletionUpdate,
)
from app.schemas.forms import FormResponse, FormsListResponse
from app.schemas.membership_pipeline import PublicFollowUpAnswers
from app.services.apparatus_event_service import (
    ApparatusEventService,
    ConflictsNotAcknowledged,
)
from app.services.dashboard_widget_service import STAFFABLE_EVENT_TYPES
from app.services.event_request_service import (
    AUTOMATIC_TASK_HINTS,
    EMAIL_NOT_SENT,
    STATUS_LABELS,
    apply_default_assignee,
    automatic_task_states,
    configured_task_ids,
    effective_task_completions,
    feedback_link,
    format_local_when,
    get_linked_calendar_event,
    get_live_staffing_shift,
    get_outreach_roles,
    get_outreach_types,
    get_pipeline_settings,
    get_staffing_state,
    get_user_name,
    lead_time_error,
    normalize_request_preferences,
    open_staffing_shift,
    outreach_type_label,
    public_daily_limit,
    render_request_template,
    resolve_confirmed_end,
    retry_waitlists_of_moved_sheets,
)
from app.services.event_request_service import (
    send_request_notification as _send_request_notification,
)
from app.services.event_request_service import (
    send_status_link,
    send_volunteer_call,
    set_required_seats,
    short_notice_request_ids,
    staffing_counts_by_request,
    sync_calendar_event_cancelled,
    sync_calendar_event_date,
    sync_staffing_shift_cancelled,
    sync_staffing_shift_date,
    user_names_by_id,
)
from app.services.forms_service import FormsService
from app.services.outreach_feedback_service import (
    FeedbackAlreadySent,
    FeedbackError,
    OutreachFeedbackService,
)
from app.utils.model_updates import apply_updates
from app.utils.org_locks import SIGNUP_MATCHING, lock_organization_scope
from app.utils.org_scoping import assert_in_org
from app.utils.org_timezone import (
    format_in_org_timezone,
    org_today,
    scheduling_timezone,
)
from app.utils.submission_keys import hash_submission_key

if TYPE_CHECKING:
    # Only for the helper's annotation; the handlers import Event where they
    # query it.
    from app.models.event import Event

router = APIRouter(prefix="/event-requests", tags=["event-requests"])


def _as_aware(value: datetime) -> datetime:
    """Read a stored datetime as UTC when it carries no offset.

    MySQL hands back naive datetimes for `DateTime(timezone=True)` columns, so
    comparing one against an aware `now()` raises `TypeError`. Everything in
    this system is stored as UTC (see CLAUDE.md).
    """
    return value if value.tzinfo is not None else value.replace(tzinfo=timezone.utc)


async def _get_location_name(
    db: AsyncSession, location_id: str, organization_id: str
) -> str | None:
    """Look up a location name, scoped to the caller's org.

    EV2-2 (XC-1): the enrichment is org-filtered so a `event_location_id` that
    points at another org's location (however it was stored) resolves to no name
    instead of leaking that org's location name into the response.
    """
    result = await db.execute(
        select(Location.name).where(
            Location.id == location_id,
            Location.organization_id == str(organization_id),
        )
    )
    row = result.first()
    return row[0] if row else None


async def _build_response(
    db: AsyncSession, event_request: EventRequest
) -> EventRequestResponse:
    """Build a full EventRequestResponse from a model instance."""
    assignee_name = None
    if event_request.assigned_to:
        assignee_name = await get_user_name(db, event_request.assigned_to)

    location_name = None
    if event_request.event_location_id:
        location_name = await _get_location_name(
            db, event_request.event_location_id, event_request.organization_id
        )

    staffing = (
        await staffing_counts_by_request(
            db, event_request.organization_id, [event_request]
        )
    ).get(str(event_request.id))
    automatic = automatic_task_states(event_request, staffing)

    activity_items = []
    for entry in event_request.activity_log:
        performer_name = None
        if entry.performed_by:
            performer_name = await get_user_name(db, entry.performed_by)
        activity_items.append(
            {
                "id": entry.id,
                "action": entry.action,
                "old_status": entry.old_status,
                "new_status": entry.new_status,
                "notes": entry.notes,
                "details": entry.details,
                "performed_by": entry.performed_by,
                "performer_name": performer_name,
                "created_at": entry.created_at,
            }
        )

    return EventRequestResponse(
        id=event_request.id,
        organization_id=event_request.organization_id,
        contact_name=event_request.contact_name,
        contact_email=event_request.contact_email,
        contact_phone=event_request.contact_phone,
        organization_name=event_request.organization_name,
        outreach_type=event_request.outreach_type,
        description=event_request.description,
        date_flexibility=event_request.date_flexibility,
        preferred_date_start=event_request.preferred_date_start,
        preferred_date_end=event_request.preferred_date_end,
        preferred_timeframe=event_request.preferred_timeframe,
        preferred_time_of_day=event_request.preferred_time_of_day,
        audience_size=event_request.audience_size,
        age_group=event_request.age_group,
        venue_preference=event_request.venue_preference,
        venue_address=event_request.venue_address,
        special_requests=event_request.special_requests,
        status=event_request.status.value,
        assigned_to=event_request.assigned_to,
        assignee_name=assignee_name,
        reviewer_notes=event_request.reviewer_notes,
        decline_reason=event_request.decline_reason,
        task_completions=effective_task_completions(event_request, staffing),
        automatic_tasks={
            task_id: AUTOMATIC_TASK_HINTS[task_id] for task_id in automatic
        },
        event_id=event_request.event_id,
        event_date=event_request.event_date,
        event_end_date=event_request.event_end_date,
        volunteer_setup_minutes=event_request.volunteer_setup_minutes,
        event_location_id=event_request.event_location_id,
        event_location_name=location_name,
        staffing_shift_id=event_request.staffing_shift_id,
        staffing_roles=event_request.staffing_roles,
        volunteer_call_sent_at=event_request.volunteer_call_sent_at,
        status_token=event_request.status_token,
        status_link_sent_at=event_request.status_link_sent_at,
        source=event_request.source,
        created_at=event_request.created_at,
        updated_at=event_request.updated_at,
        activity_log=activity_items,
    )


# Valid status transitions — kept simple; the real workflow detail is in tasks
VALID_TRANSITIONS = {
    EventRequestStatus.SUBMITTED: [
        EventRequestStatus.IN_PROGRESS,
        EventRequestStatus.DECLINED,
        EventRequestStatus.CANCELLED,
    ],
    EventRequestStatus.IN_PROGRESS: [
        EventRequestStatus.SCHEDULED,
        EventRequestStatus.POSTPONED,
        EventRequestStatus.DECLINED,
        EventRequestStatus.CANCELLED,
    ],
    EventRequestStatus.SCHEDULED: [
        EventRequestStatus.POSTPONED,
        EventRequestStatus.COMPLETED,
        EventRequestStatus.CANCELLED,
    ],
    EventRequestStatus.POSTPONED: [
        EventRequestStatus.IN_PROGRESS,
        EventRequestStatus.SCHEDULED,
        EventRequestStatus.CANCELLED,
    ],
    EventRequestStatus.DECLINED: [],
    EventRequestStatus.CANCELLED: [],
    EventRequestStatus.COMPLETED: [],
}


# ============================================
# Public endpoints (no auth required)
# ============================================


async def _rate_limit_public_request(request: Request) -> None:
    """Per-IP throttle for public event-request submission: 10 per window.

    A **dependency**, not a call in the handler body, and declared ahead of
    ``require_captcha`` on purpose (EV-18). FastAPI resolves every declared
    dependency before it enters the handler, so while this check lived in the
    body it ran *after* the CAPTCHA dependency — and ``require_captcha`` makes
    an outbound provider request for every non-empty token. A single IP could
    therefore burn unlimited provider verifications, connections and warning
    logs without ever reaching a throttle. Dependencies run in declaration
    order, so putting the cheap local check first is what actually enforces
    "rate-limit the public surface before the expensive work". Mirrors
    ``api/public/forms.py``'s ``_rate_limit_submit`` + ``require_captcha``
    pairing, which had this right already.
    """
    client_ip = get_client_ip(request)
    allowed, _count, _limit = await check_ip_rate_limit(client_ip, limit=10)
    if not allowed:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many requests. Please try again later.",
        )


_SUBMITTED_MESSAGE = (
    "Your event request has been submitted. You will receive updates at the "
    "provided email."
)


def _submitted_reply(event_request: EventRequest) -> dict:
    return {
        "message": _SUBMITTED_MESSAGE,
        "status_token": event_request.status_token,
        "request_id": event_request.id,
    }


async def _request_by_key(
    db: AsyncSession, organization_id: str, key_digest: str, lock: bool = False
) -> Optional[EventRequest]:
    """The request already stored in this organization under this key digest.

    *lock* makes it a locking read, which sees (or waits for) a racing copy's
    row where the transaction's REPEATABLE READ snapshot would not.
    """
    query = select(EventRequest).where(
        EventRequest.organization_id == organization_id,
        EventRequest.submission_key == key_digest,
    )
    if lock:
        query = query.with_for_update()
    result = await db.execute(query)
    return result.scalar_one_or_none()


# The request fields stored exactly as the caller sent them. A repeat must
# match on every one: a corrected date or audience resent under the first
# key would otherwise be answered with the first request, and the change
# dropped without a word. The four preference fields that
# `normalize_request_preferences` settles against department settings are
# left out, so an identical retry still matches after a settings change.
_REPEAT_MATCH_FIELDS = (
    "contact_name",
    "contact_email",
    "contact_phone",
    "organization_name",
    "description",
    "preferred_date_start",
    "preferred_date_end",
    "preferred_timeframe",
    "audience_size",
    "age_group",
    "venue_address",
    "special_requests",
)

# Stored as `normalize_request_preferences` settles them, so a repeat is
# compared after the same settling: comparing the raw answer would refuse a
# genuine repeat whose answer was settled to something else on the first write.
_REPEAT_MATCH_SETTLED_FIELDS = (
    "outreach_type",
    "date_flexibility",
    "venue_preference",
    "preferred_time_of_day",
)


def _repeat_reply(prior: EventRequest, data: EventRequestCreate, settled: dict) -> dict:
    """The first request's reply, for a repeat of that same request.

    The reply carries the status token, which can view and cancel the request,
    and a key alone does not prove the caller made it: a JSON client may send a
    guessable key, and only the form page is known to make a random one. A
    genuine repeat resends the same body, so the key answers only when every
    stored field matches: those in `_REPEAT_MATCH_FIELDS` as sent, and those in
    `_REPEAT_MATCH_SETTLED_FIELDS` as settled. Anything else is a different or
    changed request reusing a key, and is refused without the token.
    """
    if any(
        getattr(prior, field) != getattr(data, field) for field in _REPEAT_MATCH_FIELDS
    ) or any(
        getattr(prior, field) != settled[field]
        for field in _REPEAT_MATCH_SETTLED_FIELDS
    ):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This submission key was already used for a different request.",
        )
    return _submitted_reply(prior)


@router.post(
    "/public",
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(_rate_limit_public_request), Depends(require_captcha)],
)
async def submit_public_event_request(
    data: EventRequestCreate,
    request: Request,
    organization_id: str = Query(..., description="Organization ID for the request"),
    db: AsyncSession = Depends(get_db),
):
    """
    Submit a public event request.

    No authentication required, but the organization must have opted in
    (**Events → Request pipeline → accept public requests**), the caller must
    pass the human challenge, and the department's daily ceiling must not be
    spent. Creates an event request that enters the review pipeline and
    auto-assigns the default coordinator if configured.
    """
    # The per-IP rate limit runs ahead of this handler, and ahead of the
    # CAPTCHA dependency, as `_rate_limit_public_request` (see EV-18 there).

    result = await db.execute(
        select(Organization).where(
            Organization.id == organization_id, Organization.active.is_(True)
        )
    )
    org = result.scalar_one_or_none()
    if not org:
        raise HTTPException(status_code=404, detail="Organization not found")

    pipeline = get_pipeline_settings(org)

    # EV-5: public intake is opt-in. Answer exactly as we do for an
    # organization that does not exist — a distinguishable response turns this
    # endpoint into an oracle for "which departments accept public requests",
    # which is the reconnaissance step before the flood this gate exists to
    # stop.
    if not pipeline.get("accept_public_requests", False):
        raise HTTPException(status_code=404, detail="Organization not found")

    # Bot check before any write. Answer like a success so the bot has nothing
    # to tune against, and take no action — same contract as the forms module.
    if data.hp_website:
        return {
            "id": None,
            "status": EventRequestStatus.SUBMITTED.value,
            "message": "Request submitted successfully",
        }

    # Settle the preference fields before anything reads them, so the repeat
    # check compares what was stored and the lead-time gate below measures the
    # same `date_flexibility` that gets stored. The forms path calls the same
    # helper — one canonical shape, settled at the write (CLAUDE.md pitfall
    # #20). A department that retires the requested outreach type between a
    # send and its repeat settles the repeat to "other", which the repeat check
    # refuses as a different request; the requester can send again without
    # the key's reply, which is the safe direction for a token-bearing reply.
    settled = normalize_request_preferences(
        org,
        {
            "outreach_type": data.outreach_type,
            "date_flexibility": data.date_flexibility,
            "venue_preference": data.venue_preference,
            "preferred_time_of_day": data.preferred_time_of_day,
            "preferred_date_start": data.preferred_date_start,
            "preferred_date_end": data.preferred_date_end,
        },
    )

    # A repeat of a submission already received — a double tap, or a retry
    # after a lost reply — gets the first one's answer and does nothing else:
    # no second request, no email, no allowance spent (EV2-64, owner decision
    # 2026-12-12). Ahead of every other check so the repeat is answered the
    # same way even if a setting changed in between.
    # Only the key's digest is stored: the reply carries the status token, so
    # a plain key read out of the table could be replayed to obtain it.
    key_digest = (
        hash_submission_key(data.submission_key) if data.submission_key else None
    )
    if key_digest:
        prior = await _request_by_key(db, organization_id, key_digest)
        if prior is not None:
            return _repeat_reply(prior, data, settled)

    # The department's minimum notice, enforced rather than merely stored.
    #
    # This has to come *before* the daily cap (EV-19). `daily_cap_exceeded` is
    # an atomic Redis INCR — asking the question spends an allowance slot — so
    # any rejection that runs after it lets refused traffic burn the
    # department's quota. Distributed callers posting too-soon dates could
    # exhaust the whole day's ceiling with requests that were never going to be
    # stored, denying the legitimate submitters the cap exists to protect. The
    # contract is that the counter is spent only by a submission that would
    # otherwise be accepted, so every rejection path belongs above it — the
    # same ordering `FormsService.submit_public_form` already keeps.

    lead_error = lead_time_error(
        pipeline,
        settled["date_flexibility"],
        data.preferred_date_start,
        today=org_today(org),
        preferred_date_end=data.preferred_date_end,
    )
    if lead_error:
        raise HTTPException(status_code=400, detail=lead_error)

    # Per-organization daily ceiling, reserved only once the submission has
    # passed authorization, the honeypot and every business-rule rejection.
    if await daily_cap_exceeded(
        f"pub_event_request:{organization_id}",
        public_daily_limit(pipeline),
    ):
        # A copy that missed the lookup above while the first copy took the
        # day's last slot is still a repeat: answer it, don't refuse it.
        if key_digest:
            prior = await _request_by_key(db, organization_id, key_digest, lock=True)
            if prior is not None:
                return _repeat_reply(prior, data, settled)
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="This department is not accepting further requests today.",
        )

    event_request = EventRequest(
        organization_id=organization_id,
        contact_name=data.contact_name,
        contact_email=data.contact_email,
        contact_phone=data.contact_phone,
        organization_name=data.organization_name,
        outreach_type=settled["outreach_type"],
        description=data.description,
        date_flexibility=settled["date_flexibility"],
        preferred_date_start=data.preferred_date_start,
        preferred_date_end=data.preferred_date_end,
        preferred_timeframe=data.preferred_timeframe,
        preferred_time_of_day=settled["preferred_time_of_day"],
        audience_size=data.audience_size,
        age_group=data.age_group,
        venue_preference=settled["venue_preference"],
        venue_address=data.venue_address,
        special_requests=data.special_requests,
        status=EventRequestStatus.SUBMITTED,
        ip_address=get_client_ip(request),
        submission_key=key_digest,
    )
    db.add(event_request)
    try:
        await db.flush()
    except IntegrityError:
        # Two copies of one submission raced past the lookup above; the
        # unique (organization, key) constraint let one in. Answer with it.
        # This copy has already spent a slot of the daily allowance.
        await db.rollback()
        prior = (
            await _request_by_key(db, organization_id, key_digest)
            if key_digest
            else None
        )
        if prior is None:
            raise
        return _repeat_reply(prior, data, settled)

    activity = EventRequestActivity(
        request_id=event_request.id,
        action="submitted",
        new_status=EventRequestStatus.SUBMITTED.value,
        notes="Request submitted via public form",
    )
    db.add(activity)

    await apply_default_assignee(db, event_request, pipeline)

    await db.commit()
    await db.refresh(event_request)

    # Send notification emails (non-blocking)
    await _send_request_notification(db, event_request, "on_submitted", org)

    return _submitted_reply(event_request)


_STATUS_LOOKUPS_PER_MINUTE = 30
# Looks a link up at all: far above what the people behind one address
# reload in a minute, low enough to bound the database work of a guesser.
_STATUS_ADDRESS_CEILING_PER_MINUTE = 300


async def _refuse_if_limited(key: str, max_requests: int) -> None:
    is_limited, _ = await public_rate_limit(
        key=key, max_requests=max_requests, window_seconds=60
    )
    if is_limited:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many requests. Please try again later.",
        )


async def _rate_limit_status_address(request: Request) -> None:
    """300 lookups a minute per address, before the token is looked up.

    Defence in depth (EV2-43): the token is 256 bits and the response is
    ``no-store``, but the page is unauthenticated and the token is the only
    credential. This is the only counter spent before the lookup, and it is
    set ten times the per-link and per-miss limits below: everyone behind
    one NAT, or behind a proxy that ``TRUSTED_PROXY_IPS`` does not name,
    shares an address, so a per-address counter is what lets one guesser
    lock every real link behind it out. Its job is to bound the database
    work a guesser causes, not to answer a guess. The address comes from
    ``get_client_ip``, which honours ``TRUSTED_PROXY_IPS``. No lockout beyond
    the window.
    """
    await _refuse_if_limited(
        f"event_request_status_addr:{get_client_ip(request)}",
        _STATUS_ADDRESS_CEILING_PER_MINUTE,
    )


async def _count_status_hit(token: str) -> None:
    """30 lookups a minute of one link, counted once it has been found.

    Keyed on the link (its hash, so the token never reaches the cache), and
    only for a link that exists: counted before the lookup, every distinct
    guess left a counter of its own behind.
    """
    await _refuse_if_limited(
        f"event_request_status:{EventRequest.hash_status_token(token)}",
        _STATUS_LOOKUPS_PER_MINUTE,
    )


async def _count_status_miss(request: Request) -> None:
    """30 unknown tokens a minute per address, then 429 instead of 404.

    Counted only after the lookup has missed, so a guesser spends this and
    never the allowance of a real link reached from the same address.
    """
    await _refuse_if_limited(
        f"event_request_status_miss:{get_client_ip(request)}",
        _STATUS_LOOKUPS_PER_MINUTE,
    )


@router.get(
    "/status/{token}",
    response_model=EventRequestPublicStatus,
    dependencies=[Depends(_rate_limit_status_address)],
)
async def check_request_status(
    token: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    """
    Check event request status using a status token.

    No authentication required. Returns limited public-facing information.
    Pipeline progress is included if the department has enabled public visibility.
    """
    result = await db.execute(
        select(EventRequest).where(
            EventRequest.status_token_hash == EventRequest.hash_status_token(token)
        )
    )
    event_request = result.scalar_one_or_none()
    if not event_request:
        await _count_status_miss(request)
        raise HTTPException(status_code=404, detail="Request not found")
    await _count_status_hit(token)

    # Check if department wants to show progress publicly
    org_result = await db.execute(
        select(Organization).where(Organization.id == event_request.organization_id)
    )
    org = org_result.scalar_one_or_none()
    pipeline = get_pipeline_settings(org) if org else {}
    show_progress = pipeline.get("public_progress_visible", False)

    task_progress = None
    if show_progress:
        tasks = pipeline.get("tasks", [])
        staffing = (
            await staffing_counts_by_request(
                db, event_request.organization_id, [event_request]
            )
        ).get(str(event_request.id))
        completions = effective_task_completions(event_request, staffing)
        completed_count = sum(
            1 for t in tasks if completions.get(t["id"], {}).get("completed")
        )
        task_progress = {
            "total": len(tasks),
            "completed": completed_count,
            "tasks": [
                {
                    "label": t["label"],
                    "completed": bool(completions.get(t["id"], {}).get("completed")),
                }
                for t in tasks
            ],
        }

    # Determine confirmed event date
    event_date = event_request.event_date
    if not event_date and event_request.event_id:
        from app.models.event import Event

        # A cancelled event is not a confirmed date. Postponing a request to
        # a date TBD clears `event_date` and stands the calendar entry down, so
        # without this filter the public status page answered "your event is
        # still on <the old date>" by reading the very event that was cancelled
        # because it is not.
        event_result = await db.execute(
            select(Event.start_datetime).where(
                Event.id == event_request.event_id,
                Event.is_cancelled.is_(False),
            )
        )
        row = event_result.first()
        if row:
            event_date = row[0]

    feedback_offered, feedback_sent = await OutreachFeedbackService(db).status_flags(
        event_request, org
    )

    # Can cancel if not already in a terminal state
    can_cancel = event_request.status not in (
        EventRequestStatus.CANCELLED,
        EventRequestStatus.DECLINED,
        EventRequestStatus.COMPLETED,
    )

    return EventRequestPublicStatus(
        contact_name=event_request.contact_name,
        outreach_type=event_request.outreach_type,
        outreach_type_label=outreach_type_label(org, event_request.outreach_type),
        email_updates=_emails_requester(pipeline, event_request),
        status=event_request.status.value,
        date_flexibility=event_request.date_flexibility,
        preferred_date_start=event_request.preferred_date_start,
        preferred_date_end=event_request.preferred_date_end,
        preferred_timeframe=event_request.preferred_timeframe,
        created_at=event_request.created_at,
        updated_at=event_request.updated_at,
        event_date=event_date,
        decline_reason=event_request.decline_reason,
        task_progress=task_progress,
        can_cancel=can_cancel,
        feedback_offered=feedback_offered,
        feedback_sent=feedback_sent,
        timezone=scheduling_timezone(org).key if org else None,
    )


def _emails_requester(pipeline: dict, event_request: EventRequest) -> bool:
    """Whether any later change to this request is emailed to the requester."""
    if not event_request.contact_email:
        return False
    triggers = pipeline.get("email_triggers") or {}
    for new_status in EventRequestStatus:
        trigger = triggers.get(f"on_{new_status.value}") or {}
        if (
            new_status != EventRequestStatus.SUBMITTED
            and trigger.get("enabled")
            and trigger.get("notify_requester")
        ):
            return True
    return False


_FEEDBACK_UNAVAILABLE = "Feedback is not open for this request."
_FEEDBACK_ALREADY_SENT = "Feedback for this request has already been sent. Thank you."


def _private(response: Response) -> None:
    """A status-link response is for the one person holding the link."""
    response.headers["Cache-Control"] = "no-store, private"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["X-Robots-Tag"] = "noindex, nofollow, noarchive"


async def _rate_limit_status_link(request: Request) -> None:
    # Per IP, as cancel is: these public endpoints take a token that is the
    # only credential, and the submit writes rows.
    allowed, _count, _limit = await check_ip_rate_limit(
        get_client_ip(request), limit=10
    )
    if not allowed:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many requests. Please try again later.",
        )


@router.get("/status/{token}/feedback", response_model=PublicFeedbackForm)
async def get_request_feedback_form(
    token: str,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
):
    """
    The department's feedback form for a completed request.

    No authentication: the status token is the credential. 404 when feedback
    is not open for the request (not completed, no form set, or the token is
    unknown); 409 once feedback has been sent.
    """
    await _rate_limit_status_link(request)
    _private(response)
    try:
        view = await OutreachFeedbackService(db).public_view(token)
    except FeedbackAlreadySent:
        raise HTTPException(status.HTTP_409_CONFLICT, detail=_FEEDBACK_ALREADY_SENT)
    if view is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail=_FEEDBACK_UNAVAILABLE)
    return view


@router.post("/status/{token}/feedback", response_model=PublicFeedbackSent)
async def send_request_feedback(
    token: str,
    body: PublicFollowUpAnswers,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
):
    """
    Send feedback on a completed request. One response per request, final.

    No authentication: the status token is the credential. 400 names an answer
    to correct; 404 when feedback is not open; 409 when it was already sent.
    """
    await _rate_limit_status_link(request)
    _private(response)
    try:
        submitted_at = await OutreachFeedbackService(db).submit(
            token,
            body.data,
            ip_address=get_client_ip(request),
            user_agent=request.headers.get("user-agent", "")[:500],
        )
    except FeedbackAlreadySent:
        raise HTTPException(status.HTTP_409_CONFLICT, detail=_FEEDBACK_ALREADY_SENT)
    except FeedbackError as e:
        await db.rollback()
        raise HTTPException(status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e))
    if submitted_at is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail=_FEEDBACK_UNAVAILABLE)
    return PublicFeedbackSent(submitted_at=submitted_at)


@router.post("/status/{token}/cancel")
async def public_cancel_request(
    token: str,
    data: EventRequestPublicCancel,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    """
    Allow a requester to cancel their own request via the status token.

    No authentication required. Only works on requests that are not
    in a terminal state (completed, declined, already cancelled).
    """
    # Per-IP rate limit: this public endpoint mutates DB and sends email, so
    # throttle to prevent token-guessing and notification amplification (mirrors
    # the public submit endpoint).
    client_ip = get_client_ip(request)
    allowed, _count, _limit = await check_ip_rate_limit(client_ip, limit=10)
    if not allowed:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many requests. Please try again later.",
        )

    result = await db.execute(
        select(EventRequest).where(
            EventRequest.status_token_hash == EventRequest.hash_status_token(token)
        )
        # A coordinator scheduling the request at this moment holds the same
        # lock. Without it this read misses the calendar event that is being
        # created, which then stands on a cancelled request.
        .with_for_update()
    )
    event_request = result.scalar_one_or_none()
    if not event_request:
        raise HTTPException(status_code=404, detail="Request not found")

    if event_request.status in (
        EventRequestStatus.CANCELLED,
        EventRequestStatus.DECLINED,
        EventRequestStatus.COMPLETED,
    ):
        raise HTTPException(
            status_code=400,
            detail=safe_error_detail(
                ValueError(f"Cannot cancel a {event_request.status.value} request")
            ),
        )

    old_status = event_request.status.value
    event_request.status = EventRequestStatus.CANCELLED

    activity = EventRequestActivity(
        request_id=event_request.id,
        action="cancelled_by_requester",
        old_status=old_status,
        new_status=EventRequestStatus.CANCELLED.value,
        notes=data.reason or "Cancelled by requester",
    )
    db.add(activity)

    # The calendar entry is stood down only if the event has not started.
    #
    # This path is reached with a status token and no session, and
    # `EventService.cancel_event` refuses only an event whose attendance is
    # already finalized. An outreach event that has happened but not yet been
    # closed out is therefore still cancellable from a link — which would take
    # it off members' calendars after the fact, tell anyone who RSVPed it was
    # cancelled, and revoke attendance credit if it had been reopened.
    #
    # Withdrawing before the day is the case this cascade exists for. Afterwards
    # the request is still marked cancelled and the withdrawal still recorded in
    # the activity log, but the record of an event that took place is left
    # alone — correcting that is an officer's decision, made while signed in.
    linked_event = await get_linked_calendar_event(db, event_request)
    event_has_started = (
        linked_event is not None
        and linked_event.start_datetime is not None
        and _as_aware(linked_event.start_datetime) <= datetime.now(timezone.utc)
    )
    told_by_event: list[str] = []
    sheet_reason = "The requester cancelled this outreach event."
    if event_has_started:
        # The sheet's notice says the event is still on the calendar when it
        # is, and here it is only because nobody signed in has reviewed it
        # yet. The reason has to say so, or the two sentences contradict.
        sheet_reason = (
            "The requester withdrew this outreach request after its start "
            "time. The calendar entry is kept only until an officer reviews it."
        )
        db.add(
            EventRequestActivity(
                request_id=event_request.id,
                action="calendar_event_kept",
                notes=(
                    "The requester cancelled after the event start time; the "
                    "calendar entry was left in place for an officer to review."
                ),
                details={"event_id": str(event_request.event_id)},
            )
        )
    else:
        told_by_event = await sync_calendar_event_cancelled(
            db,
            event_request,
            actor_id=None,
            reason="The requester cancelled this outreach event.",
        )
    # The requester withdrawing is exactly when the crew most needs telling.
    # After the calendar entry, so the sheet's notice goes to whoever the
    # event's did not reach: everyone, when the entry was left in place.
    await sync_staffing_shift_cancelled(
        db,
        event_request,
        actor_id=None,
        reason=sheet_reason,
        told_by_event=told_by_event,
    )

    await db.commit()

    # Notify department
    org_result = await db.execute(
        select(Organization).where(Organization.id == event_request.organization_id)
    )
    org = org_result.scalar_one_or_none()
    if org:
        # The coordinator did not make this change, so they are always told.
        await _send_request_notification(
            db, event_request, "on_cancelled", org, tell_assignee=True
        )

    return {"message": "Your request has been cancelled.", "status": "cancelled"}


# ============================================
# Admin endpoints (auth required)
# ============================================


@router.get("", response_model=list[EventRequestListItem])
async def list_event_requests(
    status_filter: EventRequestStatus | None = Query(None, alias="status"),
    outreach_type: str | None = Query(None),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """List event requests for the organization."""
    query = select(EventRequest).where(
        EventRequest.organization_id == current_user.organization_id
    )

    if status_filter:
        query = query.where(EventRequest.status == status_filter)
    if outreach_type:
        query = query.where(EventRequest.outreach_type == outreach_type)

    query = query.order_by(EventRequest.created_at.desc())
    result = await db.execute(query)
    requests = result.scalars().all()

    staffing = await staffing_counts_by_request(
        db, current_user.organization_id, requests
    )
    short_notice = await short_notice_request_ids(db, [r.id for r in requests])
    names = await user_names_by_id(
        db, current_user.organization_id, [r.assigned_to for r in requests]
    )

    items = []
    for req in requests:
        # A request with no live sheet is absent from `staffing`, and reports
        # both counts as null rather than as an empty sheet.
        counts = staffing.get(str(req.id))
        filled: int | None = counts[0] if counts else None
        total: int | None = counts[1] if counts else None
        assignee_name = names.get(str(req.assigned_to)) if req.assigned_to else None

        items.append(
            EventRequestListItem(
                id=req.id,
                contact_name=req.contact_name,
                contact_email=req.contact_email,
                organization_name=req.organization_name,
                outreach_type=req.outreach_type,
                status=req.status.value,
                date_flexibility=req.date_flexibility,
                preferred_date_start=req.preferred_date_start,
                preferred_date_end=req.preferred_date_end,
                preferred_timeframe=req.preferred_timeframe,
                audience_size=req.audience_size,
                assigned_to=req.assigned_to,
                assignee_name=assignee_name,
                task_completions=effective_task_completions(req, counts),
                event_date=req.event_date,
                staffing_shift_id=req.staffing_shift_id,
                short_notice=str(req.id) in short_notice,
                source=req.source,
                staffing_slots_filled=filled,
                staffing_slots_total=total,
                created_at=req.created_at,
            )
        )

    return items


_SOURCE_PHRASES = {
    EventRequestSource.PHONE.value: "from a phone call",
    EventRequestSource.EMAIL.value: "from an email",
    EventRequestSource.IN_PERSON.value: "from an in-person request",
    EventRequestSource.OTHER.value: "on the requester's behalf",
}


@router.post(
    "", status_code=status.HTTP_201_CREATED, response_model=EventRequestResponse
)
async def create_staff_event_request(
    data: EventRequestStaffCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """
    Enter a request that reached the department by phone, email or in person.

    Requires ``events.manage``. The coordinator is not the requester, so none
    of the public gates apply: no CAPTCHA, no per-address or daily limit, and
    it works while public requests are switched off. The minimum lead time is
    flagged for the coordinator rather than refused, as for the department's
    own published form — the person who could pick another date is not the one
    typing. From here the request is worked exactly as a public one is.
    """
    org = await db.scalar(
        select(Organization).where(Organization.id == current_user.organization_id)
    )
    if not org:
        raise HTTPException(status_code=404, detail="Organization not found")
    pipeline = get_pipeline_settings(org)

    preferred_start = data.preferred_date_start
    preferred_end = data.preferred_date_end

    settled = normalize_request_preferences(
        org,
        {
            "outreach_type": data.outreach_type,
            "date_flexibility": data.date_flexibility,
            "venue_preference": data.venue_preference,
            "preferred_time_of_day": data.preferred_time_of_day,
            "preferred_date_start": preferred_start,
            "preferred_date_end": preferred_end,
        },
    )
    lead_warning = lead_time_error(
        pipeline,
        settled["date_flexibility"],
        preferred_start,
        today=org_today(org),
        preferred_date_end=preferred_end,
    )

    # A chosen coordinator is checked as the assign endpoint checks one: in
    # this organization (pitfall #14c) and a current member.
    assignee: Optional[User] = None
    if data.assigned_to:
        assignee = await db.scalar(
            select(User).where(
                User.id == data.assigned_to,
                User.organization_id == current_user.organization_id,
            )
        )
        if not assignee:
            raise HTTPException(status_code=404, detail="User not found")
        if not assignee.is_active:
            raise HTTPException(
                status_code=400,
                detail="Only current members can be chosen as coordinator",
            )

    event_request = EventRequest(
        organization_id=current_user.organization_id,
        source=data.source,
        contact_name=data.contact_name.strip(),
        contact_email=str(data.contact_email) if data.contact_email else None,
        contact_phone=data.contact_phone,
        organization_name=data.organization_name or None,
        outreach_type=settled["outreach_type"],
        description=data.description,
        date_flexibility=settled["date_flexibility"],
        preferred_date_start=preferred_start,
        preferred_date_end=preferred_end,
        preferred_timeframe=data.preferred_timeframe or None,
        preferred_time_of_day=settled["preferred_time_of_day"],
        audience_size=data.audience_size,
        age_group=data.age_group or None,
        venue_preference=settled["venue_preference"],
        venue_address=data.venue_address or None,
        special_requests=data.special_requests or None,
        status=EventRequestStatus.SUBMITTED,
        reviewer_notes=f"Short notice: {lead_warning}" if lead_warning else None,
    )
    db.add(event_request)
    await db.flush()

    entered_by = current_user.display_name
    db.add(
        EventRequestActivity(
            request_id=event_request.id,
            action="submitted",
            new_status=EventRequestStatus.SUBMITTED.value,
            notes=f"Entered by {entered_by} {_SOURCE_PHRASES[data.source]}",
            details={"source": data.source},
            performed_by=current_user.id,
        )
    )
    if lead_warning:
        db.add(
            EventRequestActivity(
                request_id=event_request.id,
                action="lead_time_warning",
                notes=lead_warning,
                details={"min_lead_time_days": pipeline.get("min_lead_time_days")},
            )
        )

    if assignee is not None:
        event_request.assigned_to = assignee.id
        db.add(
            EventRequestActivity(
                request_id=event_request.id,
                action="assigned",
                notes=f"Assigned to {assignee.display_name}",
                details={
                    "assigned_to": assignee.id,
                    "assignee_name": assignee.display_name,
                    "previous_assignee": None,
                },
                performed_by=current_user.id,
            )
        )
    else:
        await apply_default_assignee(db, event_request, pipeline)

    await db.commit()
    # Read before the notification: a failure inside it can roll the session
    # back, which expires every object here, and an expired attribute read
    # outside the async context raises MissingGreenlet.
    request_id = str(event_request.id)
    organization_id = str(current_user.organization_id)
    logger.info(
        "Event request {} entered by user {} (source {})",
        request_id,
        current_user.id,
        data.source,
    )

    await _send_request_notification(
        db,
        event_request,
        "on_submitted",
        org,
        skip_requester=not data.notify_requester,
    )

    result = await db.execute(
        select(EventRequest)
        .options(selectinload(EventRequest.activity_log))
        .where(
            EventRequest.id == request_id,
            EventRequest.organization_id == organization_id,
        )
        .execution_options(populate_existing=True)
    )
    return await _build_response(db, result.scalar_one())


@router.get("/outreach-roles")
async def list_outreach_roles(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """The department's outreach role vocabulary.

    Any signed-in member, not ``events.manage``: this is what the Open Shifts
    signup picker reads to label the seats on an outreach sheet, and the member
    filling one is not an events administrator.

    ``staffable_event_types`` names the event types that can open a signup
    sheet, so the event and template forms offer one for exactly the types the
    server will accept rather than keeping a list of their own (pitfall #29).
    """
    org = await db.scalar(
        select(Organization).where(Organization.id == current_user.organization_id)
    )
    return {
        "roles": get_outreach_roles(org),
        "staffable_event_types": list(STAFFABLE_EVENT_TYPES),
    }


# Declared above the catch-all `/{request_id}` on purpose: FastAPI
# matches in declaration order, so below it `/email-templates` resolved as an id
# and the endpoint was unreachable.
@router.get("/email-templates", response_model=list[EmailTemplateResponse])
async def list_email_templates(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """List all email templates for the organization."""
    result = await db.execute(
        select(EventRequestEmailTemplate)
        .where(
            EventRequestEmailTemplate.organization_id == current_user.organization_id
        )
        .order_by(EventRequestEmailTemplate.name)
    )
    return result.scalars().all()


@router.get("/forms", response_model=FormsListResponse)
async def list_event_request_forms(
    pagination: PaginationParams = Depends(),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """List forms connected to public outreach event requests.

    This event-scoped endpoint lets event administrators see the forms they
    manage without granting access to unrelated forms and submissions.
    """
    from app.models.forms import IntegrationType

    service = FormsService(db)
    forms, total = await service.get_forms(
        organization_id=current_user.organization_id,
        integration_type=IntegrationType.EVENT_REQUEST,
        skip=pagination.skip,
        limit=pagination.limit,
    )
    submission_counts = await service.get_submission_counts(
        [form.id for form in forms], current_user.organization_id
    )
    responses = []
    for form in forms:
        response = FormResponse.model_validate(form)
        response.field_count = len(form.fields) if form.fields else 0
        response.submission_count = submission_counts.get(str(form.id), 0)
        responses.append(response)

    return FormsListResponse(
        forms=responses,
        total=total,
        skip=pagination.skip,
        limit=pagination.limit,
    )


# Declared before "/{request_id}", which would otherwise take "feedback" as an id.
@router.get("/feedback", response_model=FeedbackList)
async def list_request_feedback(
    period: Literal["month", "quarter", "year", "rolling_12", "all"] = Query("all"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """
    Every requester's feedback received in the period, low ratings first.

    Requires ``events.manage``. Only the caller's department's responses are
    listed; the answers themselves stay on each request's page.
    """
    org = await db.get(Organization, current_user.organization_id)
    if org is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Organization not found")
    return FeedbackList(**await OutreachFeedbackService(db).list_responses(org, period))


@router.get("/{request_id}", response_model=EventRequestResponse)
async def get_event_request(
    request_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """Get full details of an event request."""
    result = await db.execute(
        select(EventRequest)
        .options(selectinload(EventRequest.activity_log))
        .where(
            EventRequest.id == request_id,
            EventRequest.organization_id == current_user.organization_id,
        )
    )
    event_request = result.scalar_one_or_none()
    if not event_request:
        raise HTTPException(status_code=404, detail="Event request not found")

    return await _build_response(db, event_request)


@router.get(
    "/{request_id}/feedback", response_model=Optional[EventRequestFeedbackResponse]
)
async def get_event_request_feedback(
    request_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """
    The requester's feedback on this request, question by question, or null
    when none was sent. 404 when the request is not this department's.

    **Requires permission: events.manage**
    """
    exists = await db.scalar(
        select(EventRequest.id).where(
            EventRequest.id == str(request_id),
            EventRequest.organization_id == str(current_user.organization_id),
        )
    )
    if exists is None:
        raise HTTPException(status_code=404, detail="Event request not found")
    return await OutreachFeedbackService(db).for_request(
        str(current_user.organization_id), str(request_id)
    )


@router.put(
    "/{request_id}/feedback/follow-up", response_model=EventRequestFeedbackResponse
)
async def mark_feedback_followed_up(
    request_id: str,
    body: FeedbackFollowUpMark,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """
    Mark this request's low rating as followed up, with an optional note of
    what was done. Marking again replaces the note. 400 when the rating is not
    low; 404 when the request is not this department's or has no feedback.

    **Requires permission: events.manage**
    """
    org = await db.get(Organization, current_user.organization_id)
    if org is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Organization not found")
    service = OutreachFeedbackService(db)
    try:
        marked = await service.mark_followed_up(
            org, str(request_id), str(current_user.id), body.note
        )
    except FeedbackError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    if not marked:
        raise HTTPException(status_code=404, detail="Feedback not found")
    return await service.for_request(str(org.id), str(request_id))


@router.patch(
    "/{request_id}/feedback/follow-up", response_model=EventRequestFeedbackResponse
)
async def change_feedback_follow_up_note(
    request_id: str,
    body: FeedbackFollowUpNoteChange,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """
    Change the note on a low rating already marked as followed up, keeping who
    followed up and when. `note` is required: null or a blank removes it, and
    a body without it is refused with 422 rather than read as a removal. 400
    when the rating has not been marked; 404 when the request is not this department's or has no
    feedback.

    **Requires permission: events.manage**
    """
    org_id = str(current_user.organization_id)
    service = OutreachFeedbackService(db)
    try:
        changed = await service.change_follow_up_note(
            org_id, str(request_id), str(current_user.id), body.note
        )
    except FeedbackError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    if not changed:
        raise HTTPException(status_code=404, detail="Feedback not found")
    return await service.for_request(org_id, str(request_id))


@router.delete(
    "/{request_id}/feedback/follow-up", response_model=EventRequestFeedbackResponse
)
async def clear_feedback_follow_up(
    request_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """
    Clear a follow-up mark made in error, so the low rating reads as open
    again. 404 when the request is not this department's or has no feedback.

    **Requires permission: events.manage**
    """
    org_id = str(current_user.organization_id)
    service = OutreachFeedbackService(db)
    if not await service.clear_follow_up(org_id, str(request_id), str(current_user.id)):
        raise HTTPException(status_code=404, detail="Feedback not found")
    return await service.for_request(org_id, str(request_id))


def _status_words(value: EventRequestStatus) -> str:
    """A status as a coordinator reads it mid-sentence: "in progress"."""
    return STATUS_LABELS.get(value.value, value.value).lower()


@router.patch("/{request_id}/status")
async def update_event_request_status(
    request_id: str,
    update: EventRequestStatusUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """Update the status of an event request.

    The read is locking (CLAUDE.md pitfall #36, same reasoning as
    ``schedule_request``): two submissions of the same transition would
    otherwise both read the pre-transition status and both pass the check
    below before either commits, each writing its own notes/assignee/decline
    reason over the other's. Locking the row serializes them so the second
    re-reads the already-transitioned status and is rejected by the same
    check.
    """
    result = await db.execute(
        select(EventRequest)
        .where(
            EventRequest.id == request_id,
            EventRequest.organization_id == current_user.organization_id,
        )
        .with_for_update()
    )
    event_request = result.scalar_one_or_none()
    if not event_request:
        raise HTTPException(status_code=404, detail="Event request not found")

    try:
        new_status = EventRequestStatus(update.status)
    except ValueError:
        raise HTTPException(
            status_code=400,
            detail=safe_error_detail(ValueError(f"Invalid status: {update.status}")),
        )

    allowed = VALID_TRANSITIONS.get(event_request.status, [])
    if new_status not in allowed:
        raise HTTPException(
            status_code=400,
            detail=safe_error_detail(
                ValueError(
                    f"This request is {_status_words(event_request.status)} and "
                    f"cannot be changed to {_status_words(new_status)}"
                )
            ),
        )

    # An event that has not happened cannot be completed (owner decision,
    # 2026-11-20); the page offers Mark completed only once the date passes,
    # and finalizing the event's attendance completes it on its own.
    if (
        new_status == EventRequestStatus.COMPLETED
        and event_request.event_date is not None
        and _as_aware(event_request.event_date) > datetime.now(timezone.utc)
    ):
        raise HTTPException(
            status_code=400,
            detail=(
                "This event has not happened yet. It can be marked completed "
                "once its date has passed."
            ),
        )

    old_status = event_request.status.value
    event_request.status = new_status

    if update.notes:
        event_request.reviewer_notes = update.notes
    if update.decline_reason:
        event_request.decline_reason = update.decline_reason
    if update.assigned_to:
        # Verify the assignee belongs to the same organization
        assignee_result = await db.execute(
            select(User)
            .where(User.id == update.assigned_to)
            .where(User.organization_id == current_user.organization_id)
        )
        assignee = assignee_result.scalar_one_or_none()
        if assignee is None:
            raise HTTPException(
                status_code=400,
                detail=safe_error_detail(
                    ValueError("Assignee not found in organization")
                ),
            )
        # The rule the assign endpoint applies.
        if not assignee.is_active and str(update.assigned_to) != str(
            event_request.assigned_to
        ):
            raise HTTPException(
                status_code=400,
                detail="Only current members can be chosen as coordinator",
            )
        event_request.assigned_to = update.assigned_to
    if update.event_id:
        # Verify the linked event belongs to the same organization
        from app.models.event import Event

        linked_result = await db.execute(
            select(Event)
            .where(Event.id == update.event_id)
            .where(Event.organization_id == current_user.organization_id)
        )
        if linked_result.scalar_one_or_none() is None:
            raise HTTPException(
                status_code=400,
                detail=safe_error_detail(
                    ValueError("Linked event not found in organization")
                ),
            )
        event_request.event_id = update.event_id

    activity = EventRequestActivity(
        request_id=event_request.id,
        action=f"status_changed_to_{new_status.value}",
        old_status=old_status,
        new_status=new_status.value,
        # The decline dialog sends only the reason, which the history shows.
        notes=update.notes or update.decline_reason,
        performed_by=current_user.id,
    )
    db.add(activity)

    # A called-off request must not leave a signup sheet standing: the shift
    # would keep its original time and keep taking volunteers for an event
    # nobody is running.
    if new_status in (EventRequestStatus.CANCELLED, EventRequestStatus.DECLINED):
        # The calendar entry first: it reports who its cancellation notice
        # told, and the sheet's notice goes to the volunteers it did not.
        told_by_event = await sync_calendar_event_cancelled(
            db,
            event_request,
            actor_id=current_user.id,
            reason=update.decline_reason or update.notes,
        )
        await sync_staffing_shift_cancelled(
            db,
            event_request,
            actor_id=current_user.id,
            reason=update.decline_reason or update.notes,
            told_by_event=told_by_event,
        )

    await db.commit()

    # Send notification
    org_result = await db.execute(
        select(Organization).where(Organization.id == current_user.organization_id)
    )
    org = org_result.scalar_one_or_none()
    if org:
        await _send_request_notification(
            db, event_request, f"on_{new_status.value}", org
        )

    return {
        "message": f"Request status updated to {_status_words(new_status)}",
        "status": new_status.value,
    }


@router.patch("/{request_id}/assign")
async def assign_request(
    request_id: str,
    data: EventRequestAssign,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """
    Assign or reassign a coordinator to an event request.

    The assigned coordinator receives an email notification.
    """
    result = await db.execute(
        select(EventRequest).where(
            EventRequest.id == request_id,
            EventRequest.organization_id == current_user.organization_id,
        )
    )
    event_request = result.scalar_one_or_none()
    if not event_request:
        raise HTTPException(status_code=404, detail="Event request not found")

    # Validate the assignee exists and is in the same org
    assignee_result = await db.execute(
        select(User).where(
            User.id == data.assigned_to,
            User.organization_id == current_user.organization_id,
        )
    )
    assignee = assignee_result.scalar_one_or_none()
    if not assignee:
        raise HTTPException(status_code=404, detail="User not found")
    # Only a current member can be made coordinator. Re-assigning the one the
    # request already has is allowed even after they have left.
    if not assignee.is_active and str(data.assigned_to) != str(
        event_request.assigned_to
    ):
        raise HTTPException(
            status_code=400,
            detail="Only current members can be chosen as coordinator",
        )

    old_assignee = event_request.assigned_to
    event_request.assigned_to = data.assigned_to

    assignee_name = assignee.display_name
    activity = EventRequestActivity(
        request_id=event_request.id,
        action="assigned",
        notes=data.notes or f"Assigned to {assignee_name}",
        details={
            "assigned_to": data.assigned_to,
            "assignee_name": assignee_name,
            "previous_assignee": old_assignee,
        },
        performed_by=current_user.id,
    )
    db.add(activity)
    await db.commit()

    # Notify the new assignee. This fires "on_assigned", not "on_submitted":
    # the submission trigger notifies the *requester* as well, so reassigning a
    # coordinator sent a member of the public a second "we have received your
    # request" email every time an internal hand-off happened.
    org_result = await db.execute(
        select(Organization).where(Organization.id == current_user.organization_id)
    )
    org = org_result.scalar_one_or_none()
    if org:
        await _send_request_notification(db, event_request, "on_assigned", org)

    return {
        "message": f"Request assigned to {assignee_name}",
        "assigned_to": data.assigned_to,
        "assignee_name": assignee_name,
    }


@router.post("/{request_id}/comments")
async def add_comment(
    request_id: str,
    data: EventRequestComment,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """
    Add a comment to the request thread.

    Comments are stored as activity log entries with action='comment'.
    Multiple team members can leave notes over time.
    """
    result = await db.execute(
        select(EventRequest).where(
            EventRequest.id == request_id,
            EventRequest.organization_id == current_user.organization_id,
        )
    )
    event_request = result.scalar_one_or_none()
    if not event_request:
        raise HTTPException(status_code=404, detail="Event request not found")

    activity = EventRequestActivity(
        request_id=event_request.id,
        action="comment",
        notes=data.message,
        performed_by=current_user.id,
    )
    db.add(activity)
    await db.commit()
    await db.refresh(activity)

    performer_name = await get_user_name(db, current_user.id)

    return {
        "id": activity.id,
        "action": "comment",
        "notes": activity.notes,
        "performed_by": current_user.id,
        "performer_name": performer_name,
        "created_at": (
            activity.created_at.isoformat() if activity.created_at else None
        ),
    }


async def _crew_move_conflicts(
    db: AsyncSession,
    event: Optional["Event"],
    start: datetime,
    end: datetime,
    organization_id: str,
    acknowledged: bool,
    *,
    carry_over: bool = False,
) -> List[str]:
    """Refuse to carry an apparatus crew onto a date where its apparatus is
    committed, until the coordinator has seen why.

    A request's crew rides on its calendar event, so moving the request moves
    the crew. Adding the crew checked the apparatus for conflicts; a later
    move did not, and could quietly put the engine on two events at once. The
    same rule as scheduling nights and adding a crew applies: a conflict is a
    warning the coordinator may accept, never a block.

    Raises 409 with the conflicts listed, in the shape adding a crew answers,
    when there are any and they were not acknowledged. Returns the reasons
    that were acknowledged, for the activity log, or an empty list.

    *carry_over* checks the crew of a stood-down (cancelled) event that is
    about to be copied onto a new one, rather than a live event being moved.
    """
    if event is None:
        return []
    service = ApparatusEventService(db)
    check = (
        service.check_carry_over_conflicts
        if carry_over
        else service.check_move_conflicts
    )
    conflicts = await check(str(event.id), start, end, str(organization_id))
    if not conflicts:
        return []
    if not acknowledged:
        raise HTTPException(
            status_code=409,
            detail={
                "message": (
                    "The apparatus crew on this request would conflict on the "
                    "new date. Review the conflicts and confirm to move anyway."
                ),
                "conflicts": [c.model_dump() for c in conflicts],
            },
        )
    return [c.reason for c in conflicts]


def _with_acknowledged_conflicts(notes: str, reasons: List[str]) -> str:
    if not reasons:
        return notes
    return f"{notes}. Apparatus conflict accepted: {' '.join(reasons)}"


@router.patch("/{request_id}/schedule")
async def schedule_request(
    request_id: str,
    data: EventRequestSchedule,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """
    Schedule an event request with a confirmed date and optional room.

    Transitions the request to SCHEDULED status, stores the confirmed date,
    and optionally creates a calendar Event with location/room booking
    (which checks for double-booking via LocationService).

    The initial read is a locking one (CLAUDE.md pitfall #36): the handler
    reads the request's status, decides the transition is legal, and only
    commits once at the end, with real work (creating the calendar event,
    copying an apparatus crew, moving the staffing sheet) in between. Two
    submissions of the same PATCH -- a double-click, or a retry of a request
    that timed out after it was processed -- would otherwise both read the
    pre-transition status, both pass the check, and both create their own
    calendar ``Event``: one commit's `event_id` wins the request's own
    column, and the other's event is never linked to anything, a phantom
    entry on the department's calendar. Locking this row serializes the two
    submissions; the second then re-reads the already-`SCHEDULED` status
    after the first commits and is rejected by the same transition check
    below, rather than creating a second event.
    """
    result = await db.execute(
        select(EventRequest)
        .options(selectinload(EventRequest.activity_log))
        .where(
            EventRequest.id == request_id,
            EventRequest.organization_id == current_user.organization_id,
        )
        .with_for_update()
    )
    event_request = result.scalar_one_or_none()
    if not event_request:
        raise HTTPException(status_code=404, detail="Event request not found")

    # Must be in a state that can transition to scheduled
    allowed = VALID_TRANSITIONS.get(event_request.status, [])
    if EventRequestStatus.SCHEDULED not in allowed:
        raise HTTPException(
            status_code=400,
            detail=safe_error_detail(
                ValueError(
                    f"This request is {_status_words(event_request.status)} and "
                    "cannot be scheduled"
                )
            ),
        )

    old_status = event_request.status.value
    event_request.status = EventRequestStatus.SCHEDULED
    event_request.event_date = data.event_date
    event_request.event_end_date = data.event_end_date
    # Sent, not merely defaulted: a reschedule that does not mention the
    # volunteer setup time keeps the one the request already has.
    setup_sent = "volunteer_setup_minutes" in data.model_fields_set
    if setup_sent:
        event_request.volunteer_setup_minutes = data.volunteer_setup_minutes
    if data.location_id:
        # EV2-2 (XC-1): validate the scheduled location is in the caller's org
        # before storing it. Without this a foreign location_id is persisted on
        # the request (and, when create_calendar_event is False, create_event —
        # which validates — is never reached), then its name leaks back through
        # the response enrichment. schedule_request has no ValueError wrapper, so
        # surface the rejection as a clean 400.
        try:
            await assert_in_org(
                db,
                Location,
                data.location_id,
                current_user.organization_id,
                allow_none=True,
                label="location",
            )
        except ValueError as e:
            raise HTTPException(status_code=400, detail=safe_error_detail(e))
    # Sent, not merely defaulted, as for the setup time: a reschedule that does
    # not mention the room keeps the one the request has, and null clears it.
    location_sent = "location_id" in data.model_fields_set
    if location_sent:
        event_request.event_location_id = data.location_id or None
    location_id = event_request.event_location_id

    location_name = None

    # A request coming back out of POSTPONED may already carry the calendar
    # entry opened the first time round. Re-creating one leaves the first
    # standing at the old date with nothing pointing at it any more — the
    # request's `event_id` is overwritten — so the department's calendar grows a
    # phantom outreach event per reschedule. Move the existing entry instead,
    # and create only when there is none or the previous one was stood down (a
    # postponement to a date TBD cancels it, and a cancelled event refuses
    # further edits by design).
    existing_event = await get_linked_calendar_event(db, event_request)
    # Kept for its apparatus crew: a postponement to a date TBD cancelled this
    # entry with the crew still on it, and the entry created below takes a
    # copy of that crew (owner decisions of 2026-12-10).
    stood_down_event = None
    # Copying a crew puts an apparatus on the calendar, which adding one
    # directly allows only with apparatus_events.manage as well. A request's
    # link can be pointed at any event in the department, so without this the
    # copy would let events.manage alone commit an apparatus.
    may_carry_crew = False
    if existing_event is not None and existing_event.is_cancelled:
        stood_down_event = existing_event
        may_carry_crew = user_has_permission(current_user, "apparatus_events.manage")
        existing_event = None
        # Drop the stored link as well as the local value. A cancelled entry
        # cannot be moved to the new date, and the create branch below writes
        # the replacement's id over this — but when the caller asks for no
        # calendar entry, nothing else clears it, and the request stays
        # scheduled while pointing at an event that is not happening. This
        # call's own response then reports no event while the next
        # request-detail response hands back the cancelled one.
        event_request.event_id = None
    # The id the caller gets back names the entry that is actually on the
    # calendar, so a link to a stood-down event is never handed out.
    event_id = existing_event.id if existing_event is not None else None

    org_result = await db.execute(
        select(Organization).where(Organization.id == current_user.organization_id)
    )
    org = org_result.scalar_one_or_none()

    # Resolve the confirmed end once, here, and store it on the request.
    #
    # An end at or before the start is refused by both EventCreate and
    # EventUpdate, so `data.event_end_date or data.event_date` raised an
    # uncaught ValidationError — a 500 — every time a coordinator scheduled a
    # request without filling in the optional end time. It also meant the room
    # double-booking check below measured a zero-length window, which overlaps
    # nothing and therefore always passed.
    #
    # Storing it is the other half: the staffing helpers fall back to two hours
    # when the request carries no end, so a derived-but-unstored end would put
    # the calendar entry and the signup sheet on different clocks for the same
    # outreach event.
    end_datetime = resolve_confirmed_end(
        data.event_date, data.event_end_date, existing_event, org
    )
    event_request.event_end_date = end_datetime

    # Before anything moves: the calendar entry carries any apparatus crew,
    # so the new window is the crew's too. Nothing is committed yet, so a
    # refusal leaves the request exactly as it was.
    accepted_conflicts = await _crew_move_conflicts(
        db,
        existing_event,
        data.event_date,
        end_datetime,
        str(current_user.organization_id),
        data.acknowledge_conflicts,
    )
    # A stood-down crew comes back only on a new calendar entry; with none
    # asked for there is nothing to put it on, so nothing to check either.
    if stood_down_event is not None and data.create_calendar_event and may_carry_crew:
        accepted_conflicts += await _crew_move_conflicts(
            db,
            stood_down_event,
            data.event_date,
            end_datetime,
            str(current_user.organization_id),
            data.acknowledge_conflicts,
            carry_over=True,
        )

    # Optionally create a calendar event
    if data.create_calendar_event:
        from app.services.event_service import EventService

        event_service = EventService(db)

        # Get outreach type label for event title
        outreach_types = get_outreach_types(org) if org else []
        type_label = event_request.outreach_type.replace("_", " ").title()
        for t in outreach_types:
            if t["value"] == event_request.outreach_type:
                type_label = t["label"]
                break

        title = f"{type_label} — {event_request.contact_name}"
        if event_request.organization_name:
            title = f"{type_label} — {event_request.organization_name}"

        # Check for room double-booking if location specified
        if location_id:
            from app.services.location_service import LocationService

            loc_service = LocationService(db)
            if existing_event is not None:
                # Moving the entry takes this lock and then the room's, which
                # the check below takes first.
                await lock_organization_scope(
                    db, current_user.organization_id, SIGNUP_MATCHING
                )
            overlapping = await loc_service.check_overlapping_events(
                location_id=location_id,
                organization_id=str(current_user.organization_id),
                start_datetime=data.event_date,
                end_datetime=end_datetime,
                # The entry being moved is not a conflict with itself. Without
                # this a reschedule that keeps the same room and overlaps its
                # own old window is refused as double-booked.
                exclude_event_id=(existing_event.id if existing_event else None),
            )
            if overlapping:
                raise HTTPException(
                    status_code=409,
                    detail="This room/location is already booked during this time. Please choose a different time or location.",
                )
            location_name = await _get_location_name(
                db, location_id, current_user.organization_id
            )

        if existing_event is not None:
            from app.schemas.event import EventUpdate

            # The title is deliberately not sent. A coordinator may have
            # renamed the calendar entry, and a reschedule changes when and
            # where the event is, not what it is called — overwriting it with
            # the generated title discards that edit for a field the caller
            # never asked to change. `sync_calendar_event_date` already sends
            # only the clock and the room, so this keeps the two paths saying
            # the same thing. The create branch below still names it, because
            # there is nothing to preserve.
            update_fields: dict = {
                "start_datetime": data.event_date,
                "end_datetime": end_datetime,
            }
            # An omitted key means "leave it alone" on an update payload
            # (CLAUDE.md pitfall #1): a reschedule that names no room must not
            # clear the room the event already had.
            if location_sent:
                update_fields["location_id"] = location_id
            # The calendar entry carries the setup time too, so the event
            # page tells volunteers the same arrival time as the sheet.
            if setup_sent:
                update_fields["volunteer_setup_minutes"] = data.volunteer_setup_minutes
            try:
                await event_service.update_event(
                    event_id=existing_event.id,
                    organization_id=current_user.organization_id,
                    event_data=EventUpdate(**update_fields),
                    updated_by=current_user.id,
                )
            except ValueError as e:
                raise attendance_lock_http_error(e) or HTTPException(
                    status_code=400, detail=safe_error_detail(e)
                )
            event_id = existing_event.id
        else:
            from app.schemas.event import EventCreate

            event_data = EventCreate(
                title=title,
                description=f"Public outreach event request from {event_request.contact_name}.\n\n{event_request.description}",
                event_type="public_education",
                start_datetime=data.event_date,
                end_datetime=end_datetime,
                # getattr: this handler is also driven with plain stand-ins
                # that carry only the fields a test has to hand.
                volunteer_setup_minutes=getattr(
                    event_request, "volunteer_setup_minutes", None
                ),
                location_id=location_id,
                location=event_request.venue_address,
                requires_rsvp=False,
                is_mandatory=False,
                send_reminders=True,
            )
            event = await event_service.create_event(
                event_data=event_data,
                organization_id=current_user.organization_id,
                created_by=current_user.id,
                # One commit for the event, its link and any crew copied onto
                # it, at the end of this handler: committing here saved the
                # request as scheduled with no calendar link whenever a
                # later step failed.
                defer_commit=True,
            )
            event_request.event_id = event.id
            event_id = event.id
            if stood_down_event is not None and not may_carry_crew:
                stranded = await ApparatusEventService(db).get_plan(
                    str(stood_down_event.id), str(current_user.organization_id)
                )
                if stranded is not None:
                    db.add(
                        EventRequestActivity(
                            request_id=event_request.id,
                            action="apparatus_crew_not_carried_over",
                            notes=(
                                "The apparatus crew stayed on the postponed "
                                "date: bringing it over needs Apparatus Events "
                                "management. Someone who has it can add the "
                                "crew from the request."
                            ),
                            details={
                                "from_event_id": str(stood_down_event.id),
                                "event_id": str(event.id),
                            },
                            performed_by=current_user.id,
                        )
                    )
            elif stood_down_event is not None:
                carried = await ApparatusEventService(db).carry_over_plan(
                    str(stood_down_event.id),
                    str(event.id),
                    str(current_user.organization_id),
                )
                if carried is not None:
                    db.add(
                        EventRequestActivity(
                            request_id=event_request.id,
                            action="apparatus_crew_carried_over",
                            notes=(
                                "Brought the apparatus crew over from the "
                                "postponed date, with every seat open"
                            ),
                            details={
                                "from_event_id": str(stood_down_event.id),
                                "event_id": str(event.id),
                            },
                            performed_by=current_user.id,
                        )
                    )
    elif existing_event is not None:
        # No new entry was asked for, but the confirmed date moved and the old
        # entry is still on the calendar. Same reasoning as the staffing sheet
        # below: a stale date on the surface members read is worse than none.
        # A refusal (room conflict, finalized event) is the coordinator's to
        # resolve, and matches the 409 the create branch already returns.
        # The room goes through too. `event_request.event_location_id` was
        # already set above, so without it a coordinator who picks a new room
        # and asks for no calendar entry leaves the request and its activity
        # row naming one room while the entry stays in the old one. Passing it
        # also puts the move through `update_event`'s own double-booking check,
        # which the create branch above performs explicitly and this path
        # otherwise skipped entirely.
        refusal = await sync_calendar_event_date(
            db, event_request, current_user.id, location_id=data.location_id
        )
        if refusal:
            raise attendance_lock_http_error(refusal) or HTTPException(
                status_code=409, detail=safe_error_detail(ValueError(refusal))
            )

    # A request being re-scheduled out of POSTPONED may still carry the sheet
    # opened the first time round; move it rather than stranding the crew on
    # the old date.
    if event_request.staffing_shift_id:
        await sync_staffing_shift_date(db, event_request, org, current_user.id)

    activity = EventRequestActivity(
        request_id=event_request.id,
        action="scheduled",
        old_status=old_status,
        new_status=EventRequestStatus.SCHEDULED.value,
        notes=_with_acknowledged_conflicts(
            data.notes
            # The confirmed date is stored UTC; the activity log is read by
            # people, in the department's time -- it said 11 PM for a 7 PM event.
            or f"Scheduled for {format_in_org_timezone(data.event_date, org)}",
            accepted_conflicts,
        ),
        details={
            "event_date": data.event_date.isoformat(),
            "location_id": data.location_id,
            "location_name": location_name,
            "event_id": event_id,
            "apparatus_conflicts_accepted": accepted_conflicts,
        },
        performed_by=current_user.id,
    )
    db.add(activity)
    await db.commit()
    # The sheet moved with the request, if it had one: try its waiting list.
    await retry_waitlists_of_moved_sheets(db)

    # Send notification
    org_result = await db.execute(
        select(Organization).where(Organization.id == current_user.organization_id)
    )
    org = org_result.scalar_one_or_none()
    if org:
        await _send_request_notification(db, event_request, "on_scheduled", org)

    return {
        "message": "Request scheduled successfully",
        "status": "scheduled",
        "event_date": data.event_date.isoformat(),
        "event_id": event_id,
    }


@router.patch("/{request_id}/postpone")
async def postpone_request(
    request_id: str,
    data: EventRequestPostpone,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """
    Postpone an event request, optionally setting a new date or leaving it open.

    Can transition from in_progress or scheduled to postponed.

    The read is locking (CLAUDE.md pitfall #36, same reasoning as
    ``schedule_request``): without it, two submissions of the same postpone
    could both read the pre-transition status and both pass the check below
    before either commits.
    """
    result = await db.execute(
        select(EventRequest)
        .where(
            EventRequest.id == request_id,
            EventRequest.organization_id == current_user.organization_id,
        )
        .with_for_update()
    )
    event_request = result.scalar_one_or_none()
    if not event_request:
        raise HTTPException(status_code=404, detail="Event request not found")

    allowed = VALID_TRANSITIONS.get(event_request.status, [])
    if EventRequestStatus.POSTPONED not in allowed:
        raise HTTPException(
            status_code=400,
            detail=safe_error_detail(
                ValueError(
                    f"This request is {_status_words(event_request.status)} and "
                    "cannot be postponed"
                )
            ),
        )

    old_status = event_request.status.value
    event_request.status = EventRequestStatus.POSTPONED

    org_result = await db.execute(
        select(Organization).where(Organization.id == current_user.organization_id)
    )
    org = org_result.scalar_one_or_none()

    accepted_conflicts: List[str] = []
    if data.new_event_date:
        event_request.event_date = data.new_event_date
        # Resolved and stored for the same reason `schedule_request` does it: a
        # postponement that names a new date but no new end left the request
        # carrying None, and the two sync helpers below then disagreed —
        # `sync_staffing_shift_date` assuming two hours while
        # `sync_calendar_event_date` preserved the linked entry's own span. Both
        # now read one answer off the request.
        linked_event = await get_linked_calendar_event(db, event_request)
        event_request.event_end_date = resolve_confirmed_end(
            data.new_event_date,
            data.new_event_end_date,
            linked_event,
            org,
        )
        # Same check as schedule_request, before the move: the crew rides on
        # the calendar entry. A cancelled entry is not moved, so it has none.
        accepted_conflicts = await _crew_move_conflicts(
            db,
            linked_event if linked_event and not linked_event.is_cancelled else None,
            data.new_event_date,
            event_request.event_end_date,
            str(current_user.organization_id),
            data.acknowledge_conflicts,
        )
    else:
        # Clear the date — it's TBD
        event_request.event_date = None
        event_request.event_end_date = None

    notes = data.reason or "Request postponed"
    if data.new_event_date:
        notes += (
            " — tentatively rescheduled to "
            f"{format_local_when(data.new_event_date, org)}"
        )
        notes = _with_acknowledged_conflicts(notes, accepted_conflicts)

    activity = EventRequestActivity(
        request_id=event_request.id,
        action="postponed",
        old_status=old_status,
        new_status=EventRequestStatus.POSTPONED.value,
        notes=notes,
        details={
            "reason": data.reason,
            "new_date": (
                data.new_event_date.isoformat() if data.new_event_date else None
            ),
            "apparatus_conflicts_accepted": accepted_conflicts,
        },
        performed_by=current_user.id,
    )
    db.add(activity)

    # Keep the signup sheet honest about the postponement. A new date moves the
    # shift and keeps the crew who already volunteered; no date means there is
    # nothing left to sign up for, so the sheet is cancelled and they are told.
    if data.new_event_date:
        # The calendar entry is asked first, and its refusal stops the whole
        # move. `update_event` rejects a room double-booking and a finalized
        # event by raising, and swallowing that left the request and the signup
        # sheet on the new date while the calendar stayed on the old one — three
        # surfaces disagreeing behind a success response. Nothing has been
        # committed at this point, so raising here leaves the request untouched.
        refusal = await sync_calendar_event_date(db, event_request, current_user.id)
        if refusal:
            raise attendance_lock_http_error(refusal) or HTTPException(
                status_code=409, detail=safe_error_detail(ValueError(refusal))
            )
        await sync_staffing_shift_date(db, event_request, org, current_user.id)
    else:
        # The calendar entry first, as on a cancelled or declined request.
        told_by_event = await sync_calendar_event_cancelled(
            db,
            event_request,
            actor_id=current_user.id,
            reason=data.reason or "This outreach event was postponed to a date TBD.",
        )
        await sync_staffing_shift_cancelled(
            db,
            event_request,
            actor_id=current_user.id,
            reason=data.reason or "This outreach event was postponed to a date TBD.",
            told_by_event=told_by_event,
        )

    await db.commit()
    # A request postponed to a new date carried its sheet there.
    await retry_waitlists_of_moved_sheets(db)

    # Send notification
    if org:
        await _send_request_notification(
            db,
            event_request,
            "on_postponed",
            org,
            extra_context={"message": notes},
        )

    return {"message": notes, "status": "postponed"}


@router.patch("/{request_id}/tasks")
async def update_task_completion(
    request_id: str,
    update: TaskCompletionUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """Toggle a pipeline task on an event request."""
    result = await db.execute(
        select(EventRequest).where(
            EventRequest.id == request_id,
            EventRequest.organization_id == current_user.organization_id,
        )
        # The checklist is one JSON value, read, changed and written back: two
        # coordinators ticking different tasks at once would otherwise keep
        # only the later tick.
        .with_for_update()
    )
    event_request = result.scalar_one_or_none()
    if not event_request:
        raise HTTPException(status_code=404, detail="Event request not found")

    if event_request.status in (
        EventRequestStatus.DECLINED,
        EventRequestStatus.CANCELLED,
        EventRequestStatus.COMPLETED,
    ):
        raise HTTPException(
            status_code=400,
            detail=safe_error_detail(
                ValueError(
                    f"Cannot update tasks on a {event_request.status.value} request"
                )
            ),
        )

    # A task id the department has not configured can never be rendered,
    # completed or reported on — it only accretes in the JSON column and
    # skews nothing visible while looking like progress in the raw record.
    org_result = await db.execute(
        select(Organization).where(Organization.id == current_user.organization_id)
    )
    org = org_result.scalar_one_or_none()
    known_task_ids = configured_task_ids(org)
    if update.completed and update.task_id not in known_task_ids:
        raise HTTPException(
            status_code=400,
            detail=safe_error_detail(
                ValueError(f"Unknown pipeline task: {update.task_id}")
            ),
        )

    staffing = (
        await staffing_counts_by_request(
            db, current_user.organization_id, [event_request]
        )
    ).get(str(event_request.id))
    if update.task_id in automatic_task_states(event_request, staffing):
        raise HTTPException(
            status_code=400,
            detail=safe_error_detail(ValueError(AUTOMATIC_TASK_HINTS[update.task_id])),
        )

    completions = copy.deepcopy(event_request.task_completions or {})

    if update.completed:
        completions[update.task_id] = {
            "completed": True,
            "completed_by": current_user.id,
            "completed_at": datetime.now(timezone.utc).isoformat(),
            "notes": update.notes,
        }
    else:
        completions.pop(update.task_id, None)

    event_request.task_completions = completions

    # Auto-transition to in_progress if first task completed while still submitted
    auto_transitioned = False
    if event_request.status == EventRequestStatus.SUBMITTED and update.completed:
        event_request.status = EventRequestStatus.IN_PROGRESS
        auto_transitioned = True

    action = (
        f"task_{'completed' if update.completed else 'uncompleted'}:{update.task_id}"
    )
    activity = EventRequestActivity(
        request_id=event_request.id,
        action=action,
        notes=update.notes,
        details={"task_id": update.task_id, "completed": update.completed},
        performed_by=current_user.id,
    )
    if auto_transitioned:
        activity.old_status = EventRequestStatus.SUBMITTED.value
        activity.new_status = EventRequestStatus.IN_PROGRESS.value
    db.add(activity)
    await db.commit()

    # Ticking the first task starts work just as "Start working" does, so the
    # requester gets the same email whichever way the coordinator began.
    if auto_transitioned and org:
        await _send_request_notification(db, event_request, "on_in_progress", org)

    return {
        "message": f"Task '{update.task_id}' {'completed' if update.completed else 'uncompleted'}",
        "task_completions": effective_task_completions(event_request, staffing),
        "status": event_request.status.value,
    }


@router.post("/{request_id}/send-email")
async def send_template_email(
    request_id: str,
    data: SendTemplateEmail,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """
    Manually send a template email to the requester.

    Useful for sending pre-written messages like directions, volunteer
    signup instructions, or other standard communications.
    """
    result = await db.execute(
        select(EventRequest).where(
            EventRequest.id == request_id,
            EventRequest.organization_id == current_user.organization_id,
        )
    )
    event_request = result.scalar_one_or_none()
    if not event_request:
        raise HTTPException(status_code=404, detail="Event request not found")

    template_result = await db.execute(
        select(EventRequestEmailTemplate).where(
            EventRequestEmailTemplate.id == data.template_id,
            EventRequestEmailTemplate.organization_id == current_user.organization_id,
        )
    )
    template = template_result.scalar_one_or_none()
    if not template:
        raise HTTPException(status_code=404, detail="Email template not found")
    if not event_request.contact_email:
        raise HTTPException(
            status_code=400,
            detail="This requester gave no email address. Call them instead.",
        )

    org_result = await db.execute(
        select(Organization).where(Organization.id == current_user.organization_id)
    )
    org = org_result.scalar_one_or_none()

    try:
        from app.services.email_service import EmailService

        email_service = EmailService(organization=org)
        subject, body, text_body = render_request_template(
            template,
            event_request,
            org,
            feedback_url=await feedback_link(db, event_request, org),
        )
        # Caller-supplied extras are applied after the shared context so a
        # coordinator can override a value for this one send.
        for key, value in (data.additional_context or {}).items():
            safe_value = "" if value is None else str(value)
            subject = subject.replace(f"{{{{{key}}}}}", safe_value)
            body = body.replace(f"{{{{{key}}}}}", _html.escape(safe_value))
            if text_body:
                text_body = text_body.replace(f"{{{{{key}}}}}", safe_value)

        sent, _failed = await email_service.send_email(
            to_emails=[event_request.contact_email],
            subject=subject,
            html_body=body,
            text_body=text_body,
            db=db,
            template_type="event_request_message",
            sent_by=str(current_user.id),
        )
        if not sent:
            raise ValueError(EMAIL_NOT_SENT)

        # Log the email send
        activity = EventRequestActivity(
            request_id=event_request.id,
            action="email_sent",
            notes=f"Sent template: {template.name}",
            details={"template_id": template.id, "template_name": template.name},
            performed_by=current_user.id,
        )
        db.add(activity)
        await db.commit()

        return {
            "message": f"Email '{template.name}' sent to {event_request.contact_email}"
        }
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


# ============================================
# Volunteer staffing — signups on the shift schedule
# ============================================


async def _load_request_for_staffing(
    db: AsyncSession,
    request_id: str,
    organization_id: str,
    *,
    for_update: bool = False,
) -> EventRequest:
    """Fetch an org-scoped request or 404.

    ``for_update`` locks the row for the caller's transaction. Opening a signup
    sheet reads ``staffing_shift_id``, then creates a shift, then writes the id
    back; two coordinators doing that at once both see NULL, both create a
    shift, and the loser's shift is orphaned on the schedule — still visible,
    still open for signups, attached to nothing.
    """
    query = select(EventRequest).where(
        EventRequest.id == request_id,
        EventRequest.organization_id == organization_id,
    )
    if for_update:
        query = query.with_for_update()
    result = await db.execute(query)
    event_request: EventRequest | None = result.scalar_one_or_none()
    if not event_request:
        raise HTTPException(status_code=404, detail="Event request not found")
    return event_request


@router.get("/{request_id}/staffing", response_model=EventRequestStaffingResponse)
async def get_request_staffing(
    request_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """Who has signed up to cover this request, and how many seats are left."""
    event_request = await _load_request_for_staffing(
        db, request_id, current_user.organization_id
    )
    org = await db.scalar(
        select(Organization).where(Organization.id == current_user.organization_id)
    )
    return EventRequestStaffingResponse(
        **await get_staffing_state(db, event_request, org)
    )


@router.post(
    "/{request_id}/staffing",
    response_model=EventRequestStaffingResponse,
    status_code=status.HTTP_201_CREATED,
)
async def open_request_staffing(
    request_id: str,
    data: EventRequestStaffingCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """
    Open a volunteer signup sheet for a scheduled request.

    Creates an open-to-all shift on the confirmed date so members sign up
    through the ordinary Open Shifts flow, and links it to the request. Only
    a scheduled request has a date to staff.
    """
    event_request = await _load_request_for_staffing(
        db, request_id, current_user.organization_id, for_update=True
    )

    if event_request.status != EventRequestStatus.SCHEDULED:
        raise HTTPException(
            status_code=400,
            detail=safe_error_detail(
                ValueError(
                    "Confirm a date for this request before opening volunteer "
                    "signups."
                )
            ),
        )
    # A link alone is not an open sheet. A postponement to a date TBD cancels
    # the shift and tells the crew but leaves the link set, so refusing on the
    # link left a rescheduled request permanently tied to a sheet members
    # cannot see or join. A cancelled sheet is replaced; a live one is not.
    if await get_live_staffing_shift(db, event_request) is not None:
        raise HTTPException(
            status_code=409,
            detail="Volunteer signups are already open for this request.",
        )

    org_result = await db.execute(
        select(Organization).where(Organization.id == current_user.organization_id)
    )
    org = org_result.scalar_one_or_none()

    shift, error = await open_staffing_shift(
        db,
        event_request,
        org,
        staffing_roles=[role.model_dump() for role in data.roles],
        actor_id=current_user.id,
        notes=data.notes,
    )
    if error or shift is None:
        raise HTTPException(
            status_code=400,
            detail=safe_error_detail(
                ValueError(error or "Unable to open volunteer signups.")
            ),
        )

    await db.commit()
    await db.refresh(event_request)
    return EventRequestStaffingResponse(
        **await get_staffing_state(db, event_request, org)
    )


@router.patch("/{request_id}/staffing", response_model=EventRequestStaffingResponse)
async def change_request_required_seats(
    request_id: str,
    data: StaffingRequiredUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """
    Change how many people a request's open signup sheet requires in each role.

    Seats and the members holding them are left alone; only the number that
    must be filled for the day to count as staffed changes, and 0 makes a role
    optional.

    **Requires permission: events.manage**
    """
    event_request = await _load_request_for_staffing(
        db, request_id, current_user.organization_id, for_update=True
    )
    org = await db.scalar(
        select(Organization).where(Organization.id == current_user.organization_id)
    )
    try:
        roles = await set_required_seats(
            db, event_request, org, {role.role: role.required for role in data.roles}
        )
    except ValueError as e:
        await db.rollback()
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    db.add(
        EventRequestActivity(
            request_id=event_request.id,
            action="staffing_required_changed",
            notes="Changed how many volunteers are required",
            details={"staffing_roles": roles},
            performed_by=current_user.id,
        )
    )
    await db.commit()
    await db.refresh(event_request)
    return EventRequestStaffingResponse(
        **await get_staffing_state(db, event_request, org)
    )


@router.post("/{request_id}/apparatus-crew", status_code=status.HTTP_201_CREATED)
async def attach_request_apparatus_crew(
    request_id: str,
    data: AttachCrewRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_all_permissions("events.manage", "apparatus_events.manage")
    ),
):
    """
    Staff a scheduled request with an apparatus template's crew.

    The crew goes on the request's own calendar event — no second entry — so
    a reschedule moves it and a cancellation stands it down with the event.
    Volunteer signups, if open, are unaffected: a request can have both.
    Unacknowledged apparatus conflicts answer 409 with the conflicts listed.

    **Requires permission: events.manage, apparatus_events.manage**
    """
    event_request = await _load_request_for_staffing(
        db, request_id, current_user.organization_id, for_update=True
    )
    if event_request.status != EventRequestStatus.SCHEDULED:
        raise HTTPException(
            status_code=400,
            detail=safe_error_detail(
                ValueError(
                    "Confirm a date for this request before adding an apparatus "
                    "crew."
                )
            ),
        )
    event = await get_linked_calendar_event(db, event_request)
    if event is None or event.is_cancelled:
        raise HTTPException(
            status_code=400,
            detail=safe_error_detail(
                ValueError(
                    "This request has no calendar event to put a crew on. "
                    "Schedule it with a calendar entry first."
                )
            ),
        )

    service = ApparatusEventService(db)
    try:
        plan = await service.attach_template(
            str(event.id),
            data.template_id,
            str(current_user.organization_id),
            acknowledge_conflicts=data.acknowledge_conflicts,
        )
    except ConflictsNotAcknowledged as exc:
        raise HTTPException(
            status_code=409,
            detail={
                "message": str(exc),
                "conflicts": [c.model_dump() for c in exc.conflicts],
            },
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=safe_error_detail(exc))
    if plan is None:
        raise HTTPException(status_code=404, detail="Template not found")

    template_name = (
        await service.template_names(
            str(current_user.organization_id), [data.template_id]
        )
    ).get(data.template_id, "a template")
    db.add(
        EventRequestActivity(
            request_id=event_request.id,
            action="apparatus_crew_attached",
            notes=f"Added an apparatus crew from {template_name}",
            details={
                "event_id": str(event.id),
                "template_id": data.template_id,
                "conflicts_acknowledged": data.acknowledge_conflicts,
            },
            performed_by=current_user.id,
        )
    )
    await db.commit()
    return {"event_id": str(event.id), "plan_id": str(plan.id)}


@router.post(
    "/{request_id}/volunteer-call", response_model=EventRequestVolunteerCallResult
)
async def send_request_volunteer_call(
    request_id: str,
    data: EventRequestVolunteerCall,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """
    Email the membership asking who can help cover this event.

    Email only — a call for help on a community event is not one of the alerts
    in ``SmsAlert``. Members who have turned off email notifications are
    skipped and counted in the response.
    """
    event_request = await _load_request_for_staffing(
        db, request_id, current_user.organization_id
    )

    org_result = await db.execute(
        select(Organization).where(Organization.id == current_user.organization_id)
    )
    org = org_result.scalar_one_or_none()

    try:
        result = await send_volunteer_call(
            db,
            event_request,
            org,
            actor=current_user,
            message=data.message,
            audience=data.to_filter(),
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))

    await db.commit()
    return EventRequestVolunteerCallResult(**result)


@router.post("/{request_id}/status-link", response_model=EventRequestStatusLinkResult)
async def email_request_status_link(
    request_id: str,
    data: EventRequestStatusLinkSend,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """
    Email the requester the private link to follow their request.

    Owner decision, 2026-12-12: sent only when an organizer chooses to, never
    automatically. The send is recorded on the request and in its activity.
    Refused for a request with no email address.

    **Authentication required**
    **Requires permission: events.manage**
    """
    event_request = await _load_request_for_staffing(
        db, request_id, current_user.organization_id
    )
    org = await db.scalar(
        select(Organization).where(Organization.id == current_user.organization_id)
    )
    try:
        sent_at = await send_status_link(
            db, event_request, org, actor=current_user, message=data.message
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))

    await db.commit()
    return EventRequestStatusLinkResult(
        message=f"Status link emailed to {event_request.contact_name or 'the requester'}.",
        status_link_sent_at=sent_at,
    )


# ============================================
# Email Template CRUD
# ============================================


@router.post(
    "/email-templates",
    response_model=EmailTemplateResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_email_template(
    data: EmailTemplateCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """Create a new email template."""
    template = EventRequestEmailTemplate(
        organization_id=current_user.organization_id,
        name=data.name,
        subject=data.subject,
        body_html=data.body_html,
        body_text=data.body_text,
        trigger=data.trigger,
        trigger_days_before=data.trigger_days_before,
        created_by=current_user.id,
    )
    db.add(template)
    await db.commit()
    await db.refresh(template)
    return template


@router.patch("/email-templates/{template_id}", response_model=EmailTemplateResponse)
async def update_email_template(
    template_id: str,
    data: EmailTemplateUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """Update an email template."""
    result = await db.execute(
        select(EventRequestEmailTemplate).where(
            EventRequestEmailTemplate.id == template_id,
            EventRequestEmailTemplate.organization_id == current_user.organization_id,
        )
    )
    template = result.scalar_one_or_none()
    if not template:
        raise HTTPException(status_code=404, detail="Email template not found")

    try:
        apply_updates(template, data.model_dump(exclude_unset=True))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))

    await db.commit()
    await db.refresh(template)
    return template


@router.delete("/email-templates/{template_id}")
async def delete_email_template(
    template_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """Delete an email template."""
    result = await db.execute(
        select(EventRequestEmailTemplate).where(
            EventRequestEmailTemplate.id == template_id,
            EventRequestEmailTemplate.organization_id == current_user.organization_id,
        )
    )
    template = result.scalar_one_or_none()
    if not template:
        raise HTTPException(status_code=404, detail="Email template not found")

    await db.delete(template)
    await db.commit()
    return {"message": "Template deleted"}


# ============================================
# Utility endpoints
# ============================================


@router.get("/types/labels")
async def get_outreach_type_labels(
    organization_id: str | None = Query(
        None, description="Organization ID to get types for"
    ),
    db: AsyncSession = Depends(get_db),
):
    """Get labels for outreach event types. No auth required."""
    if organization_id:
        result = await db.execute(
            select(Organization).where(
                Organization.id == organization_id, Organization.active.is_(True)
            )
        )
        org = result.scalar_one_or_none()
        if org:
            types = get_outreach_types(org)
            return {t["value"]: t["label"] for t in types}

    # With no organization this is the shipped default list.
    default_types = get_outreach_types(None)
    return {t["value"]: t["label"] for t in default_types}


@router.post("/generate-form")
async def generate_event_request_form(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
):
    """
    Generate a public event request form in the Forms module.

    Creates a pre-configured form with all fields needed for public
    event requests, including flexible date preference fields.
    """
    from app.models.forms import (
        FieldType,
        Form,
        FormCategory,
        FormField,
        FormIntegration,
        FormStatus,
        IntegrationTarget,
        IntegrationType,
    )

    org_result = await db.execute(
        select(Organization).where(Organization.id == current_user.organization_id)
    )
    org = org_result.scalar_one_or_none()
    if not org:
        raise HTTPException(status_code=404, detail="Organization not found")

    outreach_types = get_outreach_types(org)
    outreach_options = [
        {"value": t["value"], "label": t["label"]} for t in outreach_types
    ]
    venue_options = [
        {"value": "their_location", "label": "Our Location"},
        {"value": "our_station", "label": "Your Station"},
        {"value": "either", "label": "Either"},
    ]
    date_flexibility_options = [
        {"value": "specific_dates", "label": "I have specific dates in mind"},
        {"value": "general_timeframe", "label": "I have a general timeframe"},
        {"value": "flexible", "label": "I'm flexible — you pick the date"},
    ]
    time_of_day_options = [
        {"value": "morning", "label": "Morning"},
        {"value": "afternoon", "label": "Afternoon"},
        {"value": "evening", "label": "Evening"},
        {"value": "flexible", "label": "Flexible"},
    ]

    form = Form(
        organization_id=current_user.organization_id,
        name="Request a Public Event",
        description="Submit a request for our department to host or participate in a public outreach event.",
        category=FormCategory.ADMINISTRATION,
        is_public=True,
        require_authentication=False,
        allow_multiple_submissions=True,
        # The request pipeline already emails its coordinators about each one.
        notify_on_submission=False,
        status=FormStatus.DRAFT,
        integration_type=IntegrationType.EVENT_REQUEST.value,
        created_by=current_user.id,
    )
    db.add(form)
    await db.flush()

    field_defs = [
        {
            "label": "Contact Information",
            "field_type": FieldType.SECTION_HEADER,
            "required": False,
        },
        {
            "label": "Your Name",
            "field_type": FieldType.TEXT,
            "required": True,
            "mapping": "contact_name",
            "placeholder": "Full name",
        },
        {
            "label": "Email Address",
            "field_type": FieldType.EMAIL,
            "required": True,
            "mapping": "contact_email",
            "placeholder": "you@example.com",
        },
        {
            "label": "Phone Number",
            "field_type": FieldType.PHONE,
            "required": False,
            "mapping": "contact_phone",
            "placeholder": "(555) 123-4567",
        },
        {
            "label": "Your Organization",
            "field_type": FieldType.TEXT,
            "required": False,
            "mapping": "organization_name",
            "placeholder": "School, business, or group name",
        },
        {
            "label": "Event Details",
            "field_type": FieldType.SECTION_HEADER,
            "required": False,
        },
        {
            "label": "Type of Event",
            "field_type": FieldType.SELECT,
            "required": True,
            "mapping": "outreach_type",
            "options": outreach_options,
        },
        {
            "label": "Description",
            "field_type": FieldType.TEXTAREA,
            "required": True,
            "mapping": "description",
            "placeholder": "Describe what you're looking for...",
            "min_length": 10,
            "max_length": 2000,
        },
        {
            "label": "Expected Audience Size",
            "field_type": FieldType.TEXT,
            "required": False,
            "mapping": "audience_size",
            "placeholder": "Approximate number of attendees",
        },
        {
            "label": "Age Group",
            "field_type": FieldType.TEXT,
            "required": False,
            "mapping": "age_group",
            "placeholder": "e.g., Elementary school, Adults, All ages",
        },
        {
            "label": "Scheduling Preference",
            "field_type": FieldType.SECTION_HEADER,
            "required": False,
        },
        {
            "label": "Date Flexibility",
            "field_type": FieldType.SELECT,
            "required": True,
            "mapping": "date_flexibility",
            "options": date_flexibility_options,
            "help_text": "How flexible are you on the date? We'll work with you to find the best time.",
        },
        {
            "label": "Preferred Timeframe",
            "field_type": FieldType.TEXT,
            "required": False,
            "mapping": "preferred_timeframe",
            "placeholder": "e.g., A Saturday morning in March, Any weekday after spring break",
            "help_text": "Describe your ideal timing in your own words.",
        },
        {
            "label": "Earliest Date",
            "field_type": FieldType.DATE,
            "required": False,
            "mapping": "preferred_date_start",
            "help_text": "If you have specific dates, what's the earliest?",
        },
        {
            "label": "Latest Date",
            "field_type": FieldType.DATE,
            "required": False,
            "mapping": "preferred_date_end",
            "help_text": "If you have specific dates, what's the latest?",
        },
        {
            "label": "Preferred Time of Day",
            "field_type": FieldType.SELECT,
            "required": False,
            "mapping": "preferred_time_of_day",
            "options": time_of_day_options,
        },
        {
            "label": "Venue & Logistics",
            "field_type": FieldType.SECTION_HEADER,
            "required": False,
        },
        {
            "label": "Venue Preference",
            "field_type": FieldType.SELECT,
            "required": True,
            "mapping": "venue_preference",
            "options": venue_options,
        },
        {
            "label": "Venue Address",
            "field_type": FieldType.TEXTAREA,
            "required": False,
            "mapping": "venue_address",
            "placeholder": "Address if event is at your location",
        },
        {
            "label": "Special Requests",
            "field_type": FieldType.TEXTAREA,
            "required": False,
            "mapping": "special_requests",
            "placeholder": "Any special requirements or requests...",
        },
    ]

    field_mappings = {}
    for i, field_def in enumerate(field_defs):
        mapping = field_def.pop("mapping", None)
        options = field_def.pop("options", None)
        help_text = field_def.pop("help_text", None)

        field = FormField(
            form_id=form.id,
            label=field_def["label"],
            field_type=field_def["field_type"],
            required=field_def["required"],
            sort_order=i,
            placeholder=field_def.get("placeholder"),
            help_text=help_text,
            min_length=field_def.get("min_length"),
            max_length=field_def.get("max_length"),
            options=options,
        )
        db.add(field)
        await db.flush()

        if mapping:
            field_mappings[str(field.id)] = mapping

    integration = FormIntegration(
        form_id=form.id,
        organization_id=current_user.organization_id,
        target_module=IntegrationTarget.EVENTS,
        integration_type=IntegrationType.EVENT_REQUEST,
        field_mappings=field_mappings,
        is_active=True,
    )
    db.add(integration)
    await db.commit()
    await db.refresh(form)

    return {
        "message": "Event request form created successfully",
        "form_id": form.id,
        "public_slug": form.public_slug,
        "public_url": f"/f/{form.public_slug}",
    }
