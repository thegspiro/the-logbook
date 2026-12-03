"""
Public Portal API Endpoints

Public read-only API endpoints for external website consumption.
All endpoints require API key authentication and are subject to rate limiting.
"""

import time
from datetime import datetime, timezone

from fastapi import (
    APIRouter,
    Depends,
    HTTPException,
    Path,
    Query,
    Request,
    Response,
    status,
)
from loguru import logger
from pydantic import BaseModel, Field
from sqlalchemy import and_, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.public.responses import CONFLICT, TOKEN_ADDRESSED
from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.public_portal_security import (
    authenticate_api_key,
    detect_anomalies,
    log_access,
    validate_ip_rate_limit,
)
from app.core.security_middleware import get_client_ip
from app.core.utils import safe_error_detail
from app.models.apparatus import Apparatus
from app.models.event import Event, EventType
from app.models.public_portal import (
    PublicPortalAPIKey,
    PublicPortalConfig,
    PublicPortalDataWhitelist,
)
from app.models.user import Organization, User
from app.schemas.public_portal import (
    PublicEvent,
    PublicOrganizationInfo,
    PublicOrganizationStats,
)
from app.services.public_stats_service import (
    count_calls_ytd,
    count_stations,
    volunteer_hours_ytd,
)

router = APIRouter(prefix="/public/v1", tags=["public-portal"])


# ============================================================================
# Helper Functions
# ============================================================================


async def check_portal_enabled(config: PublicPortalConfig, db: AsyncSession):
    """Check that the portal is switched on *and* the module is enabled.

    Two switches, and both have to hold. ``config.enabled`` is the portal's
    own on/off; ``public_info`` is whether the department runs the Public
    Information module at all. They are stored independently, so turning the
    module off under Settings > Modules left ``config.enabled`` true and this
    router kept serving organization details, events and member statistics to
    every issued API key — an external website, still publishing from a
    feature the department had retired.

    Gating the authenticated ``/api/v1/public-portal`` router is not enough on
    its own: this router is mounted separately at ``/api/public/v1`` by
    ``main.py``, its callers authenticate with an API key rather than a
    session, and ``require_module`` resolves the organization from a session.
    So the module check belongs here, resolved from the key's organization.

    503 for both, deliberately. The caller is a website, not an officer: it
    cannot act on the difference between "switched off" and "not licensed",
    and 503 is the status it already handles for a portal that is off.
    """
    if not config.enabled:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Public portal is currently disabled",
        )

    from app.services.organization_service import OrganizationService

    enabled_modules = (
        await OrganizationService(db).get_enabled_modules(config.organization_id)
    ).enabled_modules
    if "public_info" not in enabled_modules:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Public portal is currently disabled",
        )


async def check_field_whitelisted(
    organization_id: str, category: str, field: str, db: AsyncSession
) -> bool:
    """
    Check if a specific field is whitelisted for public access.

    Args:
        organization_id: Organization ID
        category: Data category
        field: Field name
        db: Database session

    Returns:
        True if field is whitelisted and enabled, False otherwise
    """
    result = await db.execute(
        select(PublicPortalDataWhitelist).where(
            and_(
                PublicPortalDataWhitelist.organization_id == organization_id,
                PublicPortalDataWhitelist.data_category == category,
                PublicPortalDataWhitelist.field_name == field,
                PublicPortalDataWhitelist.is_enabled.is_(True),
            )
        )
    )
    entry = result.scalar_one_or_none()
    return entry is not None


async def filter_data_by_whitelist(
    organization_id: str, category: str, data: dict, db: AsyncSession
) -> dict:
    """
    Filter data dictionary to only include whitelisted fields.

    Args:
        organization_id: Organization ID
        category: Data category
        data: Dictionary of data
        db: Database session

    Returns:
        Filtered dictionary with only whitelisted fields
    """
    # Get all enabled fields for this category
    result = await db.execute(
        select(PublicPortalDataWhitelist.field_name).where(
            and_(
                PublicPortalDataWhitelist.organization_id == organization_id,
                PublicPortalDataWhitelist.data_category == category,
                PublicPortalDataWhitelist.is_enabled.is_(True),
            )
        )
    )
    whitelisted_fields = {row[0] for row in result.all()}

    # Filter data to only include whitelisted fields
    filtered_data = {
        key: value for key, value in data.items() if key in whitelisted_fields
    }

    return filtered_data


# ============================================================================
# Middleware for Logging and Security
# ============================================================================


async def log_public_api_request(
    request: Request,
    api_key: PublicPortalAPIKey,
    status_code: int,
    start_time: float,
    db: AsyncSession,
):
    """
    Log a public API request and detect anomalies.

    Args:
        request: The FastAPI request object
        api_key: The authenticated API key
        status_code: HTTP status code
        start_time: Request start time (for calculating response time)
        db: Database session
    """
    response_time_ms = int((time.time() - start_time) * 1000)
    ip_address = get_client_ip(request)

    # Detect anomalies
    is_suspicious, flag_reason = await detect_anomalies(ip_address, str(api_key.id), db)

    # Log the access
    await log_access(
        request=request,
        organization_id=str(api_key.organization_id),
        config_id=str(api_key.config_id),
        api_key_id=str(api_key.id),
        status_code=status_code,
        response_time_ms=response_time_ms,
        db=db,
        flagged_suspicious=is_suspicious,
        flag_reason=flag_reason,
    )

    # ``log_access`` only flushes, so the row lives or dies with the request's
    # transaction — and ``get_db`` rolls that transaction back whenever the
    # handler raises. Every non-200 answer on this router is an
    # ``HTTPException``, so without an explicit commit the access log recorded
    # successes only: the 503 an off portal answers, the 404 a missing config
    # answers and the 500 an unexpected fault answers all vanished, and
    # ``detect_anomalies`` was left reading a log that could not show it a
    # failure pattern. Committing here is safe because these handlers write
    # nothing else — the only pending row is the log entry itself.
    try:
        await db.commit()
    except Exception as exc:
        # Best-effort: never let an audit write replace the answer the caller
        # was about to receive (which, on the paths that matter here, is the
        # exception this function was called from).
        logger.warning("Public portal access log could not be persisted: {}", exc)
        await db.rollback()


# ============================================================================
# Public API Endpoints
# ============================================================================


@router.get(
    "/organization/info",
    response_model=PublicOrganizationInfo,
    response_model_exclude_unset=True,
)
async def get_organization_info(
    request: Request,
    api_key: PublicPortalAPIKey = Depends(authenticate_api_key),
    db: AsyncSession = Depends(get_db),
):
    """
    Get public organization information.

    Returns basic organization details like name, type, logo, and contact info.
    Only returns fields that are whitelisted for public access.

    Rate limit: 100 requests/hour per API key
    """
    start_time = time.time()

    try:
        # IP rate limiting runs inside authenticate_api_key (PP-4), ahead of the
        # bcrypt verification, so it is not repeated here.

        # Get config and check if enabled
        result = await db.execute(
            select(PublicPortalConfig).where(
                PublicPortalConfig.organization_id == str(api_key.organization_id)
            )
        )
        config = result.scalar_one_or_none()

        if not config:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Organization not found"
            )

        await check_portal_enabled(config, db)

        # Get organization
        org_result = await db.execute(
            select(Organization).where(Organization.id == str(api_key.organization_id))
        )
        org = org_result.scalar_one_or_none()

        if not org:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Organization not found"
            )

        # Build full data dictionary
        mailing_address = (
            {
                "line1": org.mailing_address_line1,
                "line2": org.mailing_address_line2,
                "city": org.mailing_city,
                "state": org.mailing_state,
                "zip_code": org.mailing_zip,
                "country": org.mailing_country,
            }
            if org.mailing_address_line1
            else None
        )
        # "Physical address same as mailing" stores the station's address in
        # the mailing columns only, so the physical one is the mailing one —
        # as onboarding and the email templates read it. Returning None here
        # left a department that enabled only the physical address publishing
        # nothing (W76-2). It is only published when that field is enabled.
        if org.physical_address_same:
            physical_address = mailing_address
        elif org.physical_address_line1:
            physical_address = {
                "line1": org.physical_address_line1,
                "line2": org.physical_address_line2,
                "city": org.physical_city,
                "state": org.physical_state,
                "zip_code": org.physical_zip,
                "country": org.physical_country,
            }
        else:
            physical_address = None

        org_data = {
            "name": org.name,
            "organization_type": (
                org.organization_type.value if org.organization_type else org.type
            ),
            "logo": org.logo,
            "description": org.description,
            "phone": org.phone,
            "email": org.email,
            "website": org.website,
            "mailing_address": mailing_address,
            "physical_address": physical_address,
        }

        # Filter by whitelist
        filtered_data = await filter_data_by_whitelist(
            str(api_key.organization_id), "organization", org_data, db
        )

        # Build (and thereby validate) the response before logging success —
        # a construction failure must fall through to the `except Exception`
        # branch below and log 500, not a 200 that was already committed.
        response_obj = PublicOrganizationInfo(**filtered_data)

        # Log successful access
        await log_public_api_request(request, api_key, 200, start_time, db)

        return response_obj

    except HTTPException as e:
        # Log failed access
        await log_public_api_request(request, api_key, e.status_code, start_time, db)
        raise
    except Exception:
        # Log error
        await log_public_api_request(request, api_key, 500, start_time, db)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Internal server error",
        )


@router.get(
    "/organization/stats",
    response_model=PublicOrganizationStats,
    response_model_exclude_unset=True,
)
async def get_organization_stats(
    request: Request,
    api_key: PublicPortalAPIKey = Depends(authenticate_api_key),
    db: AsyncSession = Depends(get_db),
):
    """
    Get public organization statistics.

    Returns aggregate statistics like volunteer hours, total calls, etc.
    Only returns fields that are whitelisted for public access.

    Rate limit: 100 requests/hour per API key
    """
    start_time = time.time()

    try:
        # IP rate limiting runs inside authenticate_api_key (PP-4), ahead of the
        # bcrypt verification, so it is not repeated here.

        # Get config and check if enabled
        result = await db.execute(
            select(PublicPortalConfig).where(
                PublicPortalConfig.organization_id == str(api_key.organization_id)
            )
        )
        config = result.scalar_one_or_none()

        if not config:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Organization not found"
            )

        await check_portal_enabled(config, db)

        # Get organization
        org_result = await db.execute(
            select(Organization).where(Organization.id == str(api_key.organization_id))
        )
        org = org_result.scalar_one_or_none()

        if not org:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Organization not found"
            )

        # Calculate actual statistics from database
        org_id_str = str(api_key.organization_id)

        # Count active members
        members_result = await db.execute(
            select(func.count(User.id))
            .where(User.organization_id == org_id_str)
            .where(User.is_active.is_(True))
        )
        total_members = members_result.scalar() or 0

        # Count apparatus
        apparatus_result = await db.execute(
            select(func.count(Apparatus.id)).where(
                Apparatus.organization_id == org_id_str
            )
        )
        total_apparatus = apparatus_result.scalar() or 0

        # W76-6: these three published null whatever Data Control said. Their
        # definitions are the owner's (2026-10-27); see public_stats_service.
        stats_data = {
            "total_volunteer_hours": await volunteer_hours_ytd(db, org),
            "total_calls_ytd": await count_calls_ytd(db, org),
            "total_members": total_members,
            "stations": await count_stations(db, org_id_str),
            "apparatus": total_apparatus,
            "founded_year": org.founded_year if hasattr(org, "founded_year") else None,
        }

        # Filter by whitelist
        filtered_data = await filter_data_by_whitelist(
            str(api_key.organization_id), "stats", stats_data, db
        )

        # Build (and thereby validate) the response before logging success —
        # a construction failure must fall through to the `except Exception`
        # branch below and log 500, not a 200 that was already committed.
        response_obj = PublicOrganizationStats(**filtered_data)

        # Log successful access
        await log_public_api_request(request, api_key, 200, start_time, db)

        return response_obj

    except HTTPException as e:
        # Log failed access
        await log_public_api_request(request, api_key, e.status_code, start_time, db)
        raise
    except Exception:
        # Log error
        await log_public_api_request(request, api_key, 500, start_time, db)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Internal server error",
        )


@router.get(
    "/events/public",
    response_model=list[PublicEvent],
    response_model_exclude_unset=True,
)
async def get_public_events(
    request: Request,
    api_key: PublicPortalAPIKey = Depends(authenticate_api_key),
    db: AsyncSession = Depends(get_db),
    limit: int = Query(10, ge=1, le=100, description="Number of events to return"),
    offset: int = Query(0, ge=0, le=100_000, description="Pagination offset"),
):
    """
    Get public events (community events, open houses, etc.).

    Returns only events marked as public.
    Only returns fields that are whitelisted for public access.

    Rate limit: 200 requests/hour per API key
    """
    start_time = time.time()

    try:
        # IP rate limiting runs inside authenticate_api_key (PP-4), ahead of the
        # bcrypt verification, so it is not repeated here.

        # Get config and check if enabled
        result = await db.execute(
            select(PublicPortalConfig).where(
                PublicPortalConfig.organization_id == str(api_key.organization_id)
            )
        )
        config = result.scalar_one_or_none()

        if not config:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Organization not found"
            )

        await check_portal_enabled(config, db)

        # Query public-facing events (community events, public education)
        org_id_str = str(api_key.organization_id)
        events_query = (
            select(Event)
            .where(Event.organization_id == org_id_str)
            .where(Event.is_cancelled.is_(False))
            # Never surface unpublished drafts on the public portal.
            .where(or_(Event.is_draft.is_(False), Event.is_draft.is_(None)))
            .where(Event.event_type == EventType.PUBLIC_EDUCATION)
            .where(Event.start_datetime >= datetime.now(timezone.utc))
            .order_by(Event.start_datetime.asc())
            .offset(offset)
            .limit(limit)
            .options(selectinload(Event.location_obj))
        )
        events_result = await db.execute(events_query)
        event_rows = events_result.scalars().all()

        events = []
        for evt in event_rows:
            event_data = {
                # Whitelistable like everything else: an identifier is not
                # personal, but "only whitelisted fields are returned" is this
                # endpoint's stated invariant, and a field no administrator
                # can switch off would break it.
                "id": str(evt.id),
                "title": evt.title,
                "description": evt.description,
                "start_datetime": (
                    evt.start_datetime.isoformat() if evt.start_datetime else None
                ),
                "end_datetime": (
                    evt.end_datetime.isoformat() if evt.end_datetime else None
                ),
                # A facility picked from the department's locations wins over
                # the free-text "Other" field, as in the department calendar
                # feed; reading only the free text published no place at all
                # for an event scheduled at a station (W76).
                "location": (
                    evt.location_obj.name if evt.location_obj else evt.location
                ),
                "event_type": evt.event_type.value if evt.event_type else None,
            }
            # Filter by whitelist
            filtered_event = await filter_data_by_whitelist(
                org_id_str, "events", event_data, db
            )
            if filtered_event:
                # Construct (and thereby validate) each event against the
                # same model FastAPI's response_model will hold the return
                # value to. Building it here, inside the try block, means a
                # PUB-7-style field mismatch is caught before the success log
                # below commits — deferring validation to FastAPI's own
                # response serialization (which runs after this handler
                # returns) would let a request the client sees as a 500 get
                # logged as a 200 that can no longer be rolled back.
                events.append(PublicEvent(**filtered_event))

        # Log successful access
        await log_public_api_request(request, api_key, 200, start_time, db)

        return events

    except HTTPException as e:
        # Log failed access
        await log_public_api_request(request, api_key, e.status_code, start_time, db)
        raise
    except Exception:
        # Log error
        await log_public_api_request(request, api_key, 500, start_time, db)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Internal server error",
        )


@router.get("/application-status/{token}")
async def get_application_status(
    request: Request,
    response: Response,
    # Declared, not just enforced below: the schema described `token` as any
    # string, so a generated client had no way to know what a usable value
    # looks like. Bounds mirror the check in the body.
    #
    # The alphabet is declared too, and length alone was not enough. These
    # tokens are secrets.token_urlsafe, i.e. base64url, so the pattern is the
    # truth about them — but it also keeps the contract fuzzer from generating
    # non-ASCII strings that satisfy min_length as Python characters and then
    # arrive shorter than they were sent, because percent-encoding is
    # byte-oriented and lossy for anything that will not round-trip through
    # UTF-8. That is reported as the API rejecting a schema-compliant request.
    # ASCII cannot lose characters in transit.
    token: str = Path(
        ...,
        min_length=10,
        max_length=64,
        pattern=r"^[A-Za-z0-9_-]+$",
        description="Unique application-status token emailed to the prospect.",
    ),
    db: AsyncSession = Depends(get_db),
):
    """
    Public endpoint for prospects to check their application status.

    No authentication required — uses a unique token emailed to the prospect.
    Returns limited public-safe fields only.

    Rate limit: 100 requests/min per IP (the shared per-IP default). Enumeration
    is impractical regardless — the status token is high-entropy.
    """
    from app.services.membership_pipeline_service import MembershipPipelineService

    await validate_ip_rate_limit(request)

    # This response is unlocked by a bearer token in the URL. Do not let
    # browsers, shared proxies, search engines, or referrer headers retain or
    # redistribute the returned application details or credential-bearing URL.
    response.headers["Cache-Control"] = "no-store, private"
    response.headers["Pragma"] = "no-cache"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["X-Robots-Tag"] = "noindex, nofollow, noarchive"

    if not token or len(token) < 10 or len(token) > 64:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid token format"
        )

    service = MembershipPipelineService(db)
    result = await service.get_prospect_by_token(token)

    if not result:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Application not found"
        )

    return result


@router.get(
    "/application-status/{token}/next-meeting.ics",
    response_class=Response,
    responses={
        200: {"content": {"text/calendar": {}}},
        **TOKEN_ADDRESSED,
    },
)
async def get_application_next_meeting_ics(
    request: Request,
    token: str = Path(
        ...,
        min_length=10,
        max_length=64,
        pattern=r"^[A-Za-z0-9_-]+$",
        description="Unique application-status token emailed to the prospect.",
    ),
    db: AsyncSession = Depends(get_db),
):
    """
    Calendar file for the meeting the applicant's status page names.

    Unlocked by the same token as the status page and refused wherever that
    page would show no meeting card, so it discloses nothing the page does not.
    """
    from app.services.membership_pipeline_service import MembershipPipelineService

    await validate_ip_rate_limit(request)

    found = await MembershipPipelineService(db).get_next_meeting_ics(token)
    if found is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="No upcoming meeting"
        )
    filename, body = found
    return Response(
        content=body,
        media_type="text/calendar; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            # Same reasons as the status page: the URL carries a bearer token.
            "Cache-Control": "no-store, private",
            "Pragma": "no-cache",
            "Referrer-Policy": "no-referrer",
            "X-Robots-Tag": "noindex, nofollow, noarchive",
        },
    )


class WithdrawApplicationRequest(BaseModel):
    reason: str | None = Field(
        None,
        max_length=1000,
        description="Optional note from the applicant, recorded in the "
        "application's activity log for the membership coordinator.",
    )


class WithdrawApplicationResponse(BaseModel):
    status: str
    message: str


@router.post(
    "/application-status/{token}/withdraw",
    response_model=WithdrawApplicationResponse,
    responses=CONFLICT,
)
async def withdraw_application(
    request: Request,
    response: Response,
    body: WithdrawApplicationRequest,
    # Same declared contract as the status read: the two routes are unlocked
    # by the same credential and must accept exactly the same values.
    token: str = Path(
        ...,
        min_length=10,
        max_length=64,
        pattern=r"^[A-Za-z0-9_-]+$",
        description="Unique application-status token emailed to the prospect.",
    ),
    db: AsyncSession = Depends(get_db),
):
    """
    Public endpoint for a prospect to withdraw their own application.

    Authenticated by the same emailed status token as the read, and honours
    the same conditions: an unknown or expired token, or a pipeline without
    public status pages, answers 404. Only an application that is still open
    (in progress or on hold) can be withdrawn; anything else answers 409.

    Rate limit: the shared per-IP public default, as for the read.
    """
    from app.services.membership_pipeline_service import MembershipPipelineService

    await validate_ip_rate_limit(request)

    response.headers["Cache-Control"] = "no-store, private"
    response.headers["Pragma"] = "no-cache"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["X-Robots-Tag"] = "noindex, nofollow, noarchive"

    service = MembershipPipelineService(db)
    try:
        prospect = await service.withdraw_prospect_by_token(
            token, (body.reason or "").strip() or None
        )
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail=safe_error_detail(e)
        )

    if not prospect:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Application not found"
        )

    await log_audit_event(
        db=db,
        event_type="membership_pipeline.prospect_self_withdrawn",
        event_category="membership",
        severity="info",
        event_data={"prospect_id": str(prospect.id), "via": "status_token"},
        organization_id=str(prospect.organization_id),
        ip_address=get_client_ip(request),
    )
    await db.commit()

    return WithdrawApplicationResponse(
        status="withdrawn",
        message="Your application has been withdrawn.",
    )


@router.get("/health")
async def health_check():
    """
    Health check endpoint (no authentication required).

    Used to verify the public API is running.
    """
    return {
        "status": "healthy",
        "service": "public-portal-api",
        "version": "1.0.0",
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }


# ============================================================================
# Error Handlers
# ============================================================================
# Note: Exception handlers cannot be registered on APIRouter objects.
# The main FastAPI app handles all exceptions automatically.
# Custom error responses are handled within each endpoint as needed.
