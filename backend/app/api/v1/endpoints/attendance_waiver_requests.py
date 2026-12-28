"""
Attendance Waiver Request Endpoints

A member asks to be excused from a training session that counts against them;
an approver the department chose decides. The rules live in
``AttendanceWaiverService``; this layer maps its refusals onto HTTP.

Mounted under ``/training/waivers/requests`` on purpose: ``/training/waivers``
is already uncacheable in the frontend, and a request carries a reason that
may be medical.

GET    /training/waivers/requests/policy             - The department's policy
PUT    /training/waivers/requests/policy             - Save it (training.manage)
GET    /training/waivers/requests/policy/alternate   - Who may be the officers'
                                                       alternate (training.manage)
GET    /training/waivers/requests/policy/positions   - The positions to choose
                                                       from (training.manage)
GET    /training/waivers/requests/eligibility        - May I ask about this session?
GET    /training/waivers/requests/series-eligibility - ...about each one in its series?
POST   /training/waivers/requests                    - Ask to be excused
POST   /training/waivers/requests/with-attachments   - Ask, filing documents
GET    /training/waivers/requests/attention          - Do I decide any? How many wait?
GET    /training/waivers/requests/mine               - My requests
GET    /training/waivers/requests                    - Requests I decide or decided
GET    /training/waivers/requests/report             - Every request, for the
                                                       report (training.manage)
GET    /training/waivers/requests/report/export      - The report as CSV
                                                       (training.manage)
GET    /training/waivers/requests/{id}               - One request
POST   /training/waivers/requests/{id}/withdraw      - Withdraw my pending request
POST   /training/waivers/requests/{id}/confirm       - My moved session still needs it
POST   /training/waivers/requests/{id}/approve       - Approve a pending request
POST   /training/waivers/requests/series/{batch_id}/approve - Approve what of one
                                                       series submission is pending
POST   /training/waivers/requests/{id}/deny          - Deny a pending request
POST   /training/waivers/requests/{id}/override      - The Chief approves a denial
POST   /training/waivers/requests/{id}/request-info  - Ask the member a question
POST   /training/waivers/requests/{id}/respond       - Answer the open question
POST   /training/waivers/requests/{id}/attachments   - File documents (pending)
DELETE /training/waivers/requests/{id}/attachments/{attachment_id} - Remove one
                                                       (pending)
GET    /training/waivers/requests/{id}/attachments/{attachment_id} - Download one

Who may decide is a matter of holding a position, not a permission (the
department picks the positions; the Chief and training managers are the
fallback), so every route but the policy save is signed-in only and the service
decides. The report is the exception: it lists every request in the
department, so it takes the workflow's manage permission (owner decision
2026-12-15). A request is answered 404 to anyone who is neither its member nor
someone who may decide it.
"""

from contextlib import contextmanager
from datetime import date
from typing import AsyncIterator, Iterator, List, Optional, Union

from fastapi import (
    APIRouter,
    Depends,
    File,
    Form,
    HTTPException,
    Path,
    Query,
    UploadFile,
    status,
)
from fastapi.responses import StreamingResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import (
    get_current_user,
    require_permission,
    user_has_permission,
)
from app.core.database import async_session_factory, get_db
from app.core.utils import safe_error_detail
from app.models.attendance_waiver import (
    AttendanceWaiverRequest,
    AttendanceWaiverStatus,
    AttendanceWaiverWorkflow,
)
from app.models.user import User
from app.schemas.attendance_waiver import (
    MAX_CATEGORY_LENGTH,
    MAX_SERIES_REQUESTS,
    MAX_TEXT_LENGTH,
    AttendanceWaiverAlternateOptions,
    AttendanceWaiverAttention,
    AttendanceWaiverDecision,
    AttendanceWaiverDeclinedWithoutAsking,
    AttendanceWaiverEligibilityResponse,
    AttendanceWaiverMemberPolicy,
    AttendanceWaiverMessage,
    AttendanceWaiverOverride,
    AttendanceWaiverPolicy,
    AttendanceWaiverPositionOptions,
    AttendanceWaiverReportPage,
    AttendanceWaiverReportRow,
    AttendanceWaiverRequestPage,
    AttendanceWaiverRequestResponse,
    AttendanceWaiverSeriesApproval,
    AttendanceWaiverSeriesApprove,
    AttendanceWaiverSeriesEligibilityResponse,
    AttendanceWaiverSeriesLeftPending,
    AttendanceWaiverSeriesSubmit,
    AttendanceWaiverSeriesWithdraw,
    AttendanceWaiverSubmit,
    QueueState,
    member_policy,
)
from app.services.attendance_waiver_attachments import (
    AttendanceWaiverAttachmentService,
)
from app.services.attendance_waiver_decline_reminders import (
    record_declined_without_asking,
)
from app.services.attendance_waiver_report import AttendanceWaiverReport, ReportFilters
from app.services.attendance_waiver_service import (
    TRAINING_WORKFLOW,
    AttendanceWaiverNotFound,
    AttendanceWaiverService,
    SeriesApproval,
)
from app.services.compliance_config_service import ComplianceConfigService
from app.utils.csv_export import stream_for_excel

router = APIRouter()

# The decider queue's largest page.
MAX_PAGE = 200


@contextmanager
def _refusals() -> Iterator[None]:
    """The house mapping: not found 404, not allowed 403, refused 400."""
    try:
        yield
    except AttendanceWaiverNotFound as e:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(e))
    except PermissionError as e:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail=safe_error_detail(e)
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )


async def _one(
    service: AttendanceWaiverService,
    viewer: User,
    request: AttendanceWaiverRequest,
    *,
    log_read: bool = False,
) -> AttendanceWaiverRequestResponse:
    bodies = await service.describe(
        str(viewer.organization_id),
        viewer,
        [request],
        with_actions=True,
        with_cap=True,
        log_read=log_read,
    )
    return AttendanceWaiverRequestResponse(**bodies[0])


async def _many(
    service: AttendanceWaiverService,
    viewer: User,
    requests: List[AttendanceWaiverRequest],
) -> List[AttendanceWaiverRequestResponse]:
    """The caller's own new requests, each as ``_one`` would describe it."""
    return [
        AttendanceWaiverRequestResponse(**body)
        for body in await service.describe(
            str(viewer.organization_id), viewer, requests, with_actions=True
        )
    ]


async def _series_approval(
    service: AttendanceWaiverService, viewer: User, result: SeriesApproval
) -> AttendanceWaiverSeriesApproval:
    """``approve_series``'s result, each request as the queue lists it."""
    left = [request for request, _ in result.left]
    bodies = await service.describe(
        str(viewer.organization_id), viewer, [*result.approved, *left]
    )
    responses = [AttendanceWaiverRequestResponse(**body) for body in bodies]
    done = len(result.approved)
    return AttendanceWaiverSeriesApproval(
        approved=responses[:done],
        left_pending=[
            AttendanceWaiverSeriesLeftPending(request=response, reason=reason)
            for response, (_, reason) in zip(responses[done:], result.left)
        ],
    )


# A series id is a UUID; anything longer is not one.
SERIES_ID = Path(..., min_length=1, max_length=36)


def report_filters(
    date_from: Optional[date] = Query(None),
    date_to: Optional[date] = Query(None),
    status_filter: Optional[AttendanceWaiverStatus] = Query(None, alias="status"),
) -> ReportFilters:
    """The report's filters: session dates (inclusive) and a status."""
    with _refusals():
        return ReportFilters(date_from=date_from, date_to=date_to, status=status_filter)


async def report_page(
    db: AsyncSession,
    workflow: AttendanceWaiverWorkflow,
    viewer: User,
    filters: ReportFilters,
    skip: int,
    limit: int,
) -> AttendanceWaiverReportPage:
    rows, total = await AttendanceWaiverReport(db, workflow).page(
        str(viewer.organization_id), viewer, filters, skip=skip, limit=limit
    )
    return AttendanceWaiverReportPage(
        items=[AttendanceWaiverReportRow(**row) for row in rows],
        total=total,
        skip=skip,
        limit=limit,
    )


async def report_export(
    db: AsyncSession,
    workflow: AttendanceWaiverWorkflow,
    viewer: User,
    filters: ReportFilters,
    filename: str,
) -> StreamingResponse:
    org_id = str(viewer.organization_id)
    tz = await AttendanceWaiverReport(db, workflow).begin_export(
        org_id, viewer, filters
    )
    # The audit event is committed before a byte is sent: the request's own
    # commit runs at its teardown, which a streamed body can outlive.
    await db.commit()

    async def body() -> AsyncIterator[str]:
        # A session of its own: the request-scoped one may be closed before
        # a streamed body is consumed.
        async with async_session_factory() as export_db:
            report = AttendanceWaiverReport(export_db, workflow)
            async for chunk in report.export_chunks(org_id, filters, tz):
                yield chunk

    return StreamingResponse(
        stream_for_excel(body()),
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": f"attachment; filename={filename}",
            # A file of members' names: never kept by a shared cache.
            "Cache-Control": "no-store",
        },
    )


@router.get(
    "/policy",
    # The member's shape first: a full policy fails it on the routing fields
    # (extra="forbid") and falls through to AttendanceWaiverPolicy.
    response_model=Union[AttendanceWaiverMemberPolicy, AttendanceWaiverPolicy],
)
async def get_attendance_waiver_policy(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    The department's policy for session waiver requests: whether members may
    ask, the deadline, the cap, the categories and how a reason is taken.
    Every member reads it, because the request form is built from it. Who
    decides (the approver and copy-to positions, the Chief's alternate) is
    included only for a training.manage holder, who edits it.

    **Authentication required**
    """
    policy = await AttendanceWaiverService(db).get_policy(
        str(current_user.organization_id)
    )
    if user_has_permission(current_user, "training.manage"):
        return policy
    return member_policy(policy)


@router.put("/policy", response_model=AttendanceWaiverPolicy)
async def save_attendance_waiver_policy(
    body: AttendanceWaiverPolicy,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Save the department's policy for session waiver requests. Approver and
    copy-to (CC) positions must belong to the department (400 otherwise).

    **Requires permission: training.manage**
    """
    with _refusals():
        return await AttendanceWaiverService(db).save_policy(
            str(current_user.organization_id), body, current_user
        )


@router.get("/policy/positions", response_model=AttendanceWaiverPositionOptions)
async def get_attendance_waiver_position_options(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    For the settings screen: the department's positions, by id and name, to
    choose who decides and who is copied on decisions.

    **Requires permission: training.manage**
    """
    positions = await ComplianceConfigService(db).get_available_positions(
        str(current_user.organization_id)
    )
    return {"positions": positions}


@router.get("/policy/alternate", response_model=AttendanceWaiverAlternateOptions)
async def get_attendance_waiver_alternate_options(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    For the settings screen: the current members who may be named to decide
    the Chief's or President's own request when the other office is vacant,
    and whether the stored alternate is still a current member.

    **Requires permission: training.manage**
    """
    return await AttendanceWaiverService(db).alternate_options(
        str(current_user.organization_id)
    )


@router.get("/eligibility", response_model=AttendanceWaiverEligibilityResponse)
async def get_attendance_waiver_eligibility(
    event_id: str = Query(..., min_length=1, max_length=36),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Whether the caller may ask to be excused from this session and, if not,
    why; with the deadline, the waivers left for the session's date and the
    form's fields. Scoped to the caller: it answers only about them.

    **Authentication required**
    """
    with _refusals():
        result = await AttendanceWaiverService(db).eligibility(
            str(current_user.organization_id), current_user, event_id
        )
    return AttendanceWaiverEligibilityResponse(**result.as_response())


@router.get(
    "/series-eligibility", response_model=AttendanceWaiverSeriesEligibilityResponse
)
async def get_attendance_waiver_series_eligibility(
    event_id: str = Query(..., min_length=1, max_length=36),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    The eligibility answer for each future occurrence of this session's
    series, oldest first, for asking to be excused from all of them in one
    form: one request each. Marks the occurrences that would take the caller
    past their limit. Scoped to the caller.

    **Authentication required**
    """
    with _refusals():
        answers = await AttendanceWaiverService(db).series_eligibility(
            str(current_user.organization_id), current_user, event_id
        )
    return AttendanceWaiverSeriesEligibilityResponse(
        occurrences=[
            AttendanceWaiverEligibilityResponse(**answer.as_response())
            for answer in answers
        ]
    )


@router.post(
    "",
    response_model=AttendanceWaiverRequestResponse,
    status_code=status.HTTP_201_CREATED,
)
async def submit_attendance_waiver_request(
    body: AttendanceWaiverSubmit,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Ask to be excused from a training session. Always for the caller; 400
    with the reason when the policy refuses (the deadline has passed, no
    waivers are left, a category or reason is missing).

    **Authentication required**
    """
    service = AttendanceWaiverService(db)
    with _refusals():
        request = await service.submit(
            str(current_user.organization_id),
            current_user,
            body.event_id,
            body.category,
            body.reason,
        )
    return await _one(service, current_user, request)


@router.post(
    "/with-attachments",
    response_model=AttendanceWaiverRequestResponse,
    status_code=status.HTTP_201_CREATED,
)
async def submit_attendance_waiver_request_with_attachments(
    event_id: str = Form(..., min_length=1, max_length=36),
    category: Optional[str] = Form(None, max_length=MAX_CATEGORY_LENGTH),
    reason: Optional[str] = Form(None, max_length=MAX_TEXT_LENGTH),
    files: List[UploadFile] = File(...),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Ask to be excused, filing up to three documents (PDF, JPEG, PNG or HEIC,
    10 MB each) with the request, as multipart form data. The request and its
    documents are saved together or not at all. 400 when the department does
    not take documents, for too many, or for a file of the wrong type or size;
    otherwise as ``POST /training/waivers/requests``.

    **Authentication required**
    """
    with _refusals():
        request = await AttendanceWaiverAttachmentService(db).submit_with_attachments(
            str(current_user.organization_id),
            current_user,
            event_id,
            category,
            reason,
            files,
        )
    return await _one(AttendanceWaiverService(db), current_user, request)


@router.post(
    "/series",
    response_model=List[AttendanceWaiverRequestResponse],
    status_code=status.HTTP_201_CREATED,
)
async def submit_attendance_waiver_series(
    body: AttendanceWaiverSeriesSubmit,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Ask to be excused from several occurrences of one training series in one
    submission: one request each, all made or none. Always for the caller;
    400 naming the occurrence when any is refused, or when the sessions are
    not one series. The deciders are told once. Requests come back in
    session order.

    **Authentication required**
    """
    service = AttendanceWaiverService(db)
    with _refusals():
        requests = await service.submit_series(
            str(current_user.organization_id),
            current_user,
            body.event_ids,
            body.category,
            body.reason,
        )
    return await _many(service, current_user, requests)


@router.post(
    "/series/with-attachments",
    response_model=List[AttendanceWaiverRequestResponse],
    status_code=status.HTTP_201_CREATED,
)
async def submit_attendance_waiver_series_with_attachments(
    event_ids: List[str] = Form(..., min_length=1, max_length=MAX_SERIES_REQUESTS),
    category: Optional[str] = Form(None, max_length=MAX_CATEGORY_LENGTH),
    reason: Optional[str] = Form(None, max_length=MAX_TEXT_LENGTH),
    files: List[UploadFile] = File(...),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    As ``POST /training/waivers/requests/series``, filing the same documents
    (up to three; PDF, JPEG, PNG or HEIC, 10 MB each) with each request, as
    multipart form data with ``event_ids`` repeated. Every request and its
    documents are saved together or not at all.

    **Authentication required**
    """
    if any(not e or len(e) > 36 for e in event_ids):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Each event id must be 1 to 36 characters.",
        )
    with _refusals():
        requests = await AttendanceWaiverAttachmentService(
            db
        ).submit_series_with_attachments(
            str(current_user.organization_id),
            current_user,
            event_ids,
            category,
            reason,
            files,
        )
    return await _many(AttendanceWaiverService(db), current_user, requests)


@router.post("/declined-without-asking", status_code=status.HTTP_204_NO_CONTENT)
async def declined_training_session_without_asking(
    body: AttendanceWaiverDeclinedWithoutAsking,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    The caller answered Not going to this training session and chose not to ask to be
    excused, so they are not reminded to (owner decision 2026-12-05).
    Scoped to the caller: it records only their own answer, and only while
    their RSVP says Not going. Repeating it changes nothing. 400 for an
    event of any other kind.

    **Authentication required**
    """
    with _refusals():
        await record_declined_without_asking(
            db,
            str(current_user.organization_id),
            current_user,
            body.event_id,
            TRAINING_WORKFLOW,
        )


@router.get("/attention", response_model=AttendanceWaiverAttention)
async def get_attendance_waiver_attention(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    For the navigation: whether the caller decides training session requests, and how
    many pending ones they may decide now. Answers only about the caller, so
    every member may ask; the queue itself lists only what they may decide.

    **Authentication required**
    """
    return await AttendanceWaiverService(db).attention(
        str(current_user.organization_id), current_user
    )


@router.get("/mine", response_model=List[AttendanceWaiverRequestResponse])
async def list_my_attendance_waiver_requests(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    The caller's own requests, newest first, withdrawn ones included, each
    with its decision log, so a decider's question and the member's earlier
    answers can be read and answered from the list.

    **Authentication required**
    """
    service = AttendanceWaiverService(db)
    org_id = str(current_user.organization_id)
    requests = await service.list_mine(org_id, current_user)
    return [
        AttendanceWaiverRequestResponse(**body)
        for body in await service.describe(
            org_id, current_user, requests, with_actions=True
        )
    ]


@router.get("", response_model=AttendanceWaiverRequestPage)
async def list_attendance_waiver_requests(
    status_filter: Optional[AttendanceWaiverStatus] = Query(None, alias="status"),
    state: Optional[QueueState] = Query(None),
    series: Optional[str] = Query(None, min_length=1, max_length=36),
    skip: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=MAX_PAGE),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    The requests the caller may decide or has decided, newest first, filtered
    by status, or by ``state``: "pending" or "decided" (every other status),
    with ``total`` counting only that state, and by ``series``: one series
    submission's requests, so the queue can load a series that runs past its
    page before "Approve all". Empty for a member who decides
    none: the routed positions, the Chief and, when those are vacant,
    training managers decide.

    **Authentication required**
    """
    service = AttendanceWaiverService(db)
    org_id = str(current_user.organization_id)
    requests, total = await service.list_for_decider(
        org_id,
        current_user,
        status_filter,
        skip=skip,
        limit=limit,
        state=state,
        series_batch_id=series,
    )
    return AttendanceWaiverRequestPage(
        items=[
            AttendanceWaiverRequestResponse(**body)
            for body in await service.describe(
                org_id, current_user, requests, log_read=True
            )
        ],
        total=total,
        skip=skip,
        limit=limit,
    )


@router.get("/report", response_model=AttendanceWaiverReportPage)
async def get_attendance_waiver_report(
    filters: ReportFilters = Depends(report_filters),
    skip: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=MAX_PAGE),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    Every training-session waiver request in the department, latest session
    first, filtered by session date (inclusive) and status. No reason or
    category: those stay on the request. Each page read is audited, by the
    request ids it showed.

    **Requires permission:** `training.manage`
    """
    return await report_page(db, TRAINING_WORKFLOW, current_user, filters, skip, limit)


@router.get("/report/export")
async def export_attendance_waiver_report(
    filters: ReportFilters = Depends(report_filters),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("training.manage")),
):
    """
    The report, with the same filters, as a CSV file; times are on the
    department's clock. The export is audited.

    **Requires permission:** `training.manage`
    """
    return await report_export(
        db,
        TRAINING_WORKFLOW,
        current_user,
        filters,
        "training_waiver_requests.csv",
    )


@router.get("/{request_id}", response_model=AttendanceWaiverRequestResponse)
async def get_attendance_waiver_request(
    request_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    One request with its decision log, for its member or someone who may
    decide it; 404 for anyone else.

    **Authentication required**
    """
    service = AttendanceWaiverService(db)
    with _refusals():
        request = await service.get(
            str(current_user.organization_id), current_user, request_id
        )
    return await _one(service, current_user, request, log_read=True)


@router.post("/{request_id}/withdraw", response_model=AttendanceWaiverRequestResponse)
async def withdraw_attendance_waiver_request(
    request_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Withdraw the caller's own pending request. The member may then ask again
    before the deadline. 403 for a decider, 404 for anyone else.

    **Authentication required**
    """
    service = AttendanceWaiverService(db)
    with _refusals():
        request = await service.withdraw(
            str(current_user.organization_id), current_user, request_id
        )
    return await _one(service, current_user, request)


@router.post(
    "/series/{batch_id}/withdraw", response_model=List[AttendanceWaiverRequestResponse]
)
async def withdraw_attendance_waiver_series(
    body: AttendanceWaiverSeriesWithdraw,
    batch_id: str = SERIES_ID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Withdraw the listed ``request_ids`` of the caller's own series submission
    (those the member was shown) that are still pending, earliest first, each
    as withdrawing it alone would. The officers it reached get one email
    naming every session withdrawn. 400 when nothing in it is pending; 403
    for a decider, 404 for anyone else.

    **Authentication required**
    """
    service = AttendanceWaiverService(db)
    with _refusals():
        requests = await service.withdraw_series(
            str(current_user.organization_id),
            current_user,
            batch_id,
            request_ids=body.request_ids,
        )
    return await _many(service, current_user, requests)


@router.post("/{request_id}/confirm", response_model=AttendanceWaiverRequestResponse)
async def confirm_attendance_waiver_request(
    request_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Confirm that the caller's own request still stands after its session
    moved, which sends it back to the deciders. 400 when it is not waiting on
    a confirmation, or the new date no longer needs a waiver (the member
    checked in, or is on leave); 403 for a decider, 404 for anyone else.

    **Authentication required**
    """
    service = AttendanceWaiverService(db)
    with _refusals():
        request = await service.confirm(
            str(current_user.organization_id), current_user, request_id
        )
    return await _one(service, current_user, request)


@router.post("/{request_id}/approve", response_model=AttendanceWaiverRequestResponse)
async def approve_attendance_waiver_request(
    request_id: str,
    body: AttendanceWaiverDecision,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Approve a pending request. Only someone the request is routed to, a
    holder of a chosen position or the Chief, and never its member. 400 when
    it is no longer pending or approving it would exceed the cap.

    **Authentication required**
    """
    service = AttendanceWaiverService(db)
    with _refusals():
        request = await service.approve(
            str(current_user.organization_id), current_user, request_id, body.note
        )
    return await _one(service, current_user, request)


@router.post(
    "/series/{batch_id}/approve", response_model=AttendanceWaiverSeriesApproval
)
async def approve_attendance_waiver_series(
    body: AttendanceWaiverSeriesApprove,
    batch_id: str = SERIES_ID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Approve the listed ``request_ids`` of one series submission (those the
    decider was shown) that are still pending, earliest first,
    each checked as approving it alone would be. One that cannot be approved
    (past the member's limit, closed, waiting on the member) stays pending
    and is listed with the reason. The member is told once. Only someone the
    series is routed to, never its member; 400 when nothing in it is pending.

    **Authentication required**
    """
    service = AttendanceWaiverService(db)
    with _refusals():
        result = await service.approve_series(
            str(current_user.organization_id),
            current_user,
            batch_id,
            body.note,
            request_ids=body.request_ids,
        )
    return await _series_approval(service, current_user, result)


@router.post("/{request_id}/deny", response_model=AttendanceWaiverRequestResponse)
async def deny_attendance_waiver_request(
    request_id: str,
    body: AttendanceWaiverDecision,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Deny a pending request. Decided by the same people as approving. The
    session stays requested, so the member cannot ask again for it.

    **Authentication required**
    """
    service = AttendanceWaiverService(db)
    with _refusals():
        request = await service.deny(
            str(current_user.organization_id), current_user, request_id, body.note
        )
    return await _one(service, current_user, request)


@router.post("/{request_id}/override", response_model=AttendanceWaiverRequestResponse)
async def override_attendance_waiver_request(
    request_id: str,
    body: AttendanceWaiverOverride,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    The Chief approves a denied request, with a reason. Only a member holding
    a Chief position, never on their own request; the cap does not block it
    but it counts toward the cap.

    **Authentication required**
    """
    service = AttendanceWaiverService(db)
    with _refusals():
        request = await service.chief_override(
            str(current_user.organization_id), current_user, request_id, body.note
        )
    return await _one(service, current_user, request)


@router.post(
    "/{request_id}/request-info", response_model=AttendanceWaiverRequestResponse
)
async def request_attendance_waiver_info(
    request_id: str,
    body: AttendanceWaiverMessage,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Ask the member a question about their pending request. Only someone who
    may decide it, never its member; the request stays pending and may still
    be decided. 400 when it is no longer pending, a question is already open,
    or it is waiting on the member to confirm a new date.

    **Authentication required**
    """
    service = AttendanceWaiverService(db)
    with _refusals():
        request = await service.request_info(
            str(current_user.organization_id), current_user, request_id, body.note
        )
    return await _one(service, current_user, request)


@router.post("/{request_id}/respond", response_model=AttendanceWaiverRequestResponse)
async def respond_attendance_waiver_request(
    request_id: str,
    body: AttendanceWaiverMessage,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    The member answers the open question on their own pending request, and
    its deciders are asked again. 400 when no question is open or it is no
    longer pending; 403 for a decider, 404 for anyone else.

    **Authentication required**
    """
    service = AttendanceWaiverService(db)
    with _refusals():
        request = await service.respond(
            str(current_user.organization_id), current_user, request_id, body.note
        )
    return await _one(service, current_user, request)


@router.post(
    "/{request_id}/attachments", response_model=AttendanceWaiverRequestResponse
)
async def add_attendance_waiver_attachments(
    request_id: str,
    files: List[UploadFile] = File(...),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    File more documents with the caller's own pending request, up to three in
    all. 400 once it is decided or withdrawn, or when the department does not
    take documents; 403 for a decider, 404 for anyone else.

    **Authentication required**
    """
    with _refusals():
        request = await AttendanceWaiverAttachmentService(db).add_attachments(
            str(current_user.organization_id), current_user, request_id, files
        )
    return await _one(AttendanceWaiverService(db), current_user, request)


@router.delete(
    "/{request_id}/attachments/{attachment_id}",
    response_model=AttendanceWaiverRequestResponse,
)
async def remove_attendance_waiver_attachment(
    request_id: str,
    attachment_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Remove one document from the caller's own pending request; answers with
    the request. Removing one already gone changes nothing. 400 once it is
    decided or withdrawn, or for the last document when the department
    requires one; 403 for a decider, 404 for anyone else.

    **Authentication required**
    """
    with _refusals():
        request = await AttendanceWaiverAttachmentService(db).remove_attachment(
            str(current_user.organization_id),
            current_user,
            request_id,
            attachment_id,
        )
    return await _one(AttendanceWaiverService(db), current_user, request)


@router.get("/{request_id}/attachments/{attachment_id}")
async def download_attendance_waiver_attachment(
    request_id: str,
    attachment_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    One filed document, for the request's member or someone who may decide
    it; 403 for someone who may see the request but no longer decides it, 404
    for anyone else. Named ``waiver-attachment-<n>.<ext>``, never by the
    uploader's filename, and sent uncacheable. Each download is audited.

    **Authentication required**
    """
    with _refusals():
        return await AttendanceWaiverAttachmentService(db).download(
            str(current_user.organization_id),
            current_user,
            request_id,
            attachment_id,
        )
