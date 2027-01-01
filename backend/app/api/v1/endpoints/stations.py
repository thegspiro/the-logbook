"""
Shared stations API

Four groups, by who is calling:

* ``/stations`` — somebody who manages stations.
* ``/station-device`` — the screen itself. No member is signed in; it is known
  by the device secret in its cookie, or by a setup cookie before it has one.
* ``/station-sign-in`` — the member's phone.
* ``/station-session`` — a member signed in at a station.
"""

from functools import partial
from typing import Any, Literal
from uuid import UUID

from fastapi import (
    APIRouter,
    BackgroundTasks,
    Cookie,
    Depends,
    HTTPException,
    Request,
    Response,
    status,
)
from fastapi.responses import JSONResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import (
    get_current_active_user,
    owed_before_station,
    require_permission,
    require_stepup,
)
from app.api.v1.endpoints.auth import (
    _audit_sign_in,
    _build_current_user_dict,
    _clear_auth_cookies,
    _session_account,
    _set_auth_cookies,
    prove_member,
    use_secure_cookies,
)
from app.core.audit import log_audit_event
from app.core.config import settings
from app.core.constants import AUDIT_EVENT_LOGIN, AUDIT_EVENT_LOGOUT
from app.core.database import get_db
from app.core.security_middleware import (
    check_rate_limit,
    get_client_ip,
    rate_limit_login,
    rate_limit_passkey,
)
from app.core.station_areas import STATION_AREAS
from app.core.stepup_throttle import clear_stepup_failures
from app.core.utils import safe_error_detail
from app.models.station import Station, StationPin
from app.models.user import User
from app.schemas.auth import StepUpRequest
from app.schemas.station import (
    CardSignIn,
    ClaimedStationResponse,
    DeviceStatusResponse,
    ReturnPoint,
    RoomCheckInResponse,
    RoomEventResponse,
    SetupCodeResponse,
    SetupStatusResponse,
    SignInCodeResponse,
    StationAreaResponse,
    StationClaim,
    StationConnect,
    StationCreate,
    StationPinResponse,
    StationPinSet,
    StationResponse,
    StationSessionResponse,
    StationUpdate,
)
from app.services import passkey_service
from app.services.auth_service import SignInStation
from app.services.location_display import build_location_display
from app.services.location_service import LocationService
from app.services.organization_service import OrganizationService
from app.services.station_pin_service import StationPinService, forget_station_pin
from app.services.station_service import (
    APPROVED,
    CLAIM_MINUTES,
    CLAIMED,
    COLLECT_SECONDS,
    SETUP_CODE_MINUTES,
    SIGN_IN_CODE_REFRESH_SECONDS,
    SIGN_IN_CODE_SECONDS,
    STATION_DEVICE_COOKIE,
    OpenedStation,
    StationService,
)
from app.utils.security_notifications import notify_security_event

router = APIRouter()

SETUP_COOKIE = "station_setup"
CLAIM_COOKIE = "station_claim"
# The keys of the codes this screen has shown lately, newest first. A cookie,
# so that a reload between the scan and the approval still opens.
COLLECTOR_COOKIE = "station_collector"
# A code works for a while after the next one replaces it, and a second tab
# asks for codes of its own.
_MAX_COLLECTORS = 4
_COLLECTOR_SECONDS = SIGN_IN_CODE_SECONDS + CLAIM_MINUTES * 60 + COLLECT_SECONDS
# Trailing slash so each cookie reaches its own group and nothing else.
_DEVICE_PATH = "/api/v1/station-device/"
_CLAIM_PATH = "/api/v1/station-sign-in/"
# Browsers cap a cookie at 400 days. Set again with every sign-in code, so a
# station in use never reaches it.
_DEVICE_COOKIE_SECONDS = 400 * 86400
# Every address gets the device cookie, so each can refuse an ordinary session
# in a station's browser (see ``get_current_user`` and ``refuse_at_station``).
_API_PATH = "/api/v1/"


def _set_secret(
    response: Response,
    name: str,
    value: str,
    path: str,
    max_age: int,
    samesite: Literal["strict", "lax"] = "strict",
) -> None:
    response.set_cookie(
        key=name,
        value=value,
        httponly=True,
        secure=use_secure_cookies(),
        samesite=samesite,
        max_age=max_age,
        path=path,
    )


def _set_device_secret(response: Response, secret: str) -> None:
    name, seconds = STATION_DEVICE_COOKIE, _DEVICE_COOKIE_SECONDS
    # Lax, so that it is there when a link on another site, or an SSO provider's
    # redirect, is what opens a sign-in address. Lax still keeps it off another
    # site's POST, and every address it can change anything through is one.
    _set_secret(response, name, secret, _API_PATH, seconds, samesite="lax")


def _collectors(cookie: str | None) -> list[str]:
    return [key for key in (cookie or "").split(".") if key][:_MAX_COLLECTORS]


async def _limit_devices(request: Request) -> None:
    # A waiting station asks every two seconds, and several can share one
    # address. The secrets behind these calls are not guessable, so this bounds
    # load rather than guessing.
    await check_rate_limit(
        request,
        max_requests=600,
        window_seconds=60,
        lockout_seconds=0,
        scope="station_device",
    )


async def _limit_setup(request: Request) -> None:
    await check_rate_limit(
        request,
        max_requests=10,
        window_seconds=60,
        lockout_seconds=0,
        scope="station_setup",
    )


async def _limit_cards(request: Request) -> None:
    # The PIN's own limit of five stops guessing at one card; this one stops
    # trying a run of cards, and leaves room for a shift change at several
    # stations behind one address.
    await check_rate_limit(
        request,
        max_requests=30,
        window_seconds=60,
        lockout_seconds=0,
        scope="station_card",
    )


async def _limit_claims(request: Request) -> None:
    await check_rate_limit(
        request,
        max_requests=30,
        window_seconds=60,
        lockout_seconds=0,
        scope="station_claim",
    )


async def _audit(
    db: AsyncSession,
    request: Request,
    user: User,
    event_type: str,
    station: Station,
    **details: Any,
) -> None:
    await log_audit_event(
        db=db,
        event_type=event_type,
        event_category="security",
        severity="info",
        event_data={
            "station_id": str(station.id),
            "station_name": station.name,
            **details,
        },
        user_id=str(user.id),
        username=user.username,
        organization_id=str(user.organization_id),
        ip_address=get_client_ip(request),
        user_agent=request.headers.get("user-agent"),
    )


# ---------------------------------------------------------------------------
# Managing stations
# ---------------------------------------------------------------------------


async def _respond(
    service: StationService, stations: list[Station]
) -> list[StationResponse]:
    rooms = await service.location_names(stations)
    open_now = await service.open_sessions(stations)
    responses = []
    for station in stations:
        member, since = open_now.get(str(station.id), (None, None))
        responses.append(
            StationResponse(
                id=str(station.id),
                name=station.name,
                areas=station.areas,
                location_id=station.location_id,
                location_name=rooms.get(str(station.location_id)),
                is_active=station.is_active,
                card_sign_in=station.card_sign_in,
                show_check_in=station.show_check_in,
                device_connected=station.device_secret_hash is not None,
                last_seen_at=station.last_seen_at,
                last_used_at=station.last_used_at,
                signed_in_name=member.display_name if member else None,
                signed_in_since=since,
            )
        )
    return responses


async def _station_or_404(
    service: StationService, station_id: UUID, user: User
) -> Station:
    station = await service.get(str(station_id), str(user.organization_id))
    if station is None:
        raise HTTPException(status_code=404, detail="Station not found")
    return station


async def _answer(db: AsyncSession, station: Station) -> StationResponse:
    """Commit, then answer with the station as it now is."""
    await db.commit()
    await db.refresh(station)
    return (await _respond(StationService(db), [station]))[0]


@router.get("/stations", response_model=list[StationResponse])
async def list_stations(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("system.manage_stations")),
):
    """
    Every station, with who is signed in at it now.

    **Permissions required:** system.manage_stations
    """
    service = StationService(db)
    stations = await service.list_for(str(current_user.organization_id))
    return await _respond(service, list(stations))


@router.get("/stations/areas", response_model=list[StationAreaResponse])
async def list_station_areas(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("system.manage_stations")),
):
    """
    The areas a station can be given.

    **Permissions required:** system.manage_stations
    """
    enabled = (
        await OrganizationService(db).get_enabled_modules(current_user.organization_id)
    ).enabled_modules
    return [
        StationAreaResponse(
            key=area.key,
            label=area.label,
            description=area.description,
            available=area.module is None or area.module in enabled,
        )
        for area in STATION_AREAS.values()
    ]


@router.post(
    "/stations", response_model=StationResponse, status_code=status.HTTP_201_CREATED
)
async def register_station(
    data: StationCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("system.manage_stations")),
    _stepup: User = Depends(require_stepup),
):
    """
    Make the screen showing a setup code a station.

    **Permissions required:** system.manage_stations
    """
    try:
        station = await StationService(db).register(
            organization_id=str(current_user.organization_id),
            created_by=str(current_user.id),
            setup_code=data.setup_code,
            name=data.name,
            areas=data.areas,
            location_id=data.location_id or None,
            card_sign_in=data.card_sign_in,
            show_check_in=data.show_check_in,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    await _audit(
        db, request, current_user, "station_registered", station, areas=station.areas
    )
    return await _answer(db, station)


@router.patch("/stations/{station_id}", response_model=StationResponse)
async def update_station(
    station_id: UUID,
    data: StationUpdate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("system.manage_stations")),
    _stepup: User = Depends(require_stepup),
):
    """
    Rename a station, or change its areas, its room or what its screen offers.

    **Permissions required:** system.manage_stations
    """
    service = StationService(db)
    station = await _station_or_404(service, station_id, current_user)
    changes = data.model_dump(exclude_unset=True)
    try:
        await service.update(station, changes)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    await _audit(
        db,
        request,
        current_user,
        "station_updated",
        station,
        changed=sorted(changes),
        areas=station.areas,
        card_sign_in=station.card_sign_in,
        show_check_in=station.show_check_in,
    )
    return await _answer(db, station)


@router.post("/stations/{station_id}/connect", response_model=StationResponse)
async def connect_station_device(
    station_id: UUID,
    data: StationConnect,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("system.manage_stations")),
    _stepup: User = Depends(require_stepup),
):
    """
    Move a station to the screen showing a setup code, for a replaced device.

    **Permissions required:** system.manage_stations
    """
    service = StationService(db)
    station = await _station_or_404(service, station_id, current_user)
    try:
        await service.connect_device(station, data.setup_code)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    await _audit(db, request, current_user, "station_device_replaced", station)
    return await _answer(db, station)


@router.post("/stations/{station_id}/turn-off", response_model=StationResponse)
async def turn_off_station(
    station_id: UUID,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("system.manage_stations")),
):
    """
    Switch a station off and sign out whoever is at it.

    Asks for no re-verification: it is what somebody does when a device goes
    missing.

    **Permissions required:** system.manage_stations
    """
    service = StationService(db)
    station = await _station_or_404(service, station_id, current_user)
    await service.set_active(station, False)
    await _audit(db, request, current_user, "station_turned_off", station)
    return await _answer(db, station)


@router.post("/stations/{station_id}/turn-on", response_model=StationResponse)
async def turn_on_station(
    station_id: UUID,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("system.manage_stations")),
    _stepup: User = Depends(require_stepup),
):
    """
    Switch a station back on.

    **Permissions required:** system.manage_stations
    """
    service = StationService(db)
    station = await _station_or_404(service, station_id, current_user)
    await service.set_active(station, True)
    await _audit(db, request, current_user, "station_turned_on", station)
    return await _answer(db, station)


@router.delete("/stations/{station_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_station(
    station_id: UUID,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("system.manage_stations")),
):
    """
    Remove a station. Its screen goes back to showing a setup code.

    **Permissions required:** system.manage_stations
    """
    service = StationService(db)
    station = await _station_or_404(service, station_id, current_user)
    await _audit(db, request, current_user, "station_removed", station)
    await service.remove(station)
    await db.commit()


# ---------------------------------------------------------------------------
# The screen
# ---------------------------------------------------------------------------


@router.post(
    "/station-device/setup",
    response_model=SetupCodeResponse,
    dependencies=[Depends(_limit_setup)],
)
async def start_device_setup(response: Response, db: AsyncSession = Depends(get_db)):
    """
    A setup code for a screen that is not a station yet.

    Public: the code does nothing until somebody who manages stations enters it.
    """
    service = StationService(db)
    code, holder, _expires_at = await service.new_setup_code()
    await db.commit()
    await service.clear_old_codes()
    seconds = SETUP_CODE_MINUTES * 60
    _set_secret(response, SETUP_COOKIE, holder, _DEVICE_PATH, seconds)
    return SetupCodeResponse(code=f"{code[:4]}-{code[4:]}", expires_in=seconds)


@router.post(
    "/station-device/setup/check",
    response_model=SetupStatusResponse,
    dependencies=[Depends(_limit_devices)],
)
async def check_device_setup(
    request: Request,
    response: Response,
    holder: str | None = Cookie(None, alias=SETUP_COOKIE),
    access_token: str | None = Cookie(None),
    db: AsyncSession = Depends(get_db),
):
    """
    Whether this screen's setup code has been accepted.

    Public: answers only for the setup cookie it is sent with. The first answer
    of "ready" sets the device cookie, and signs out whoever was using this
    browser: their session would have opened everything, not the station's areas.
    """
    service = StationService(db)
    state = await service.setup_status(holder)
    if state is None:
        return SetupStatusResponse(state="expired")
    if state != APPROVED:
        return SetupStatusResponse(state="waiting")
    ready = await service.finish_setup(holder)
    if ready is None:
        await db.commit()
        return SetupStatusResponse(state="expired")
    user = await service.end_browser_session(access_token)
    if user is not None:
        await _audit_sign_in(
            db,
            request,
            AUDIT_EVENT_LOGOUT,
            "info",
            {"station_name": ready.name, "from": "station_setup"},
            user_id=str(user.id),
            organization_id=str(user.organization_id),
            username=user.username,
        )
    await db.commit()
    _clear_auth_cookies(response)
    _set_device_secret(response, ready.device_secret)
    response.delete_cookie(key=SETUP_COOKIE, path=_DEVICE_PATH)
    return SetupStatusResponse(state="ready", station_name=ready.name)


async def _require_device(
    secret: str | None = Cookie(None, alias=STATION_DEVICE_COOKIE),
    db: AsyncSession = Depends(get_db),
) -> Station:
    station = await StationService(db).for_device(secret)
    if station is None or not station.is_active:
        # 409 rather than 401 or 403: the app's client answers those by
        # signing a member out, and there is no member here.
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This screen is not a station.",
        )
    return station


@router.get(
    "/station-device/status",
    response_model=DeviceStatusResponse,
    dependencies=[Depends(_limit_devices)],
)
async def get_device_status(
    secret: str | None = Cookie(None, alias=STATION_DEVICE_COOKIE),
    db: AsyncSession = Depends(get_db),
):
    """
    What this screen should be showing.

    Public: answers only for the device cookie it is sent with.
    """
    service = StationService(db)
    station = await service.for_device(secret)
    idle_seconds = settings.SESSION_STATION_IDLE_TIMEOUT_MINUTES * 60
    if station is None:
        return DeviceStatusResponse(state="unregistered", idle_seconds=idle_seconds)
    if not station.is_active:
        return DeviceStatusResponse(
            state="off", station_name=station.name, idle_seconds=idle_seconds
        )
    progress = await service.sign_in_status(station)
    return DeviceStatusResponse(
        state=progress if progress in (CLAIMED, APPROVED) else "waiting",
        station_name=station.name,
        idle_seconds=idle_seconds,
        card_sign_in=station.card_sign_in,
        show_check_in=station.show_check_in and station.location_id is not None,
    )


@router.get(
    "/station-device/check-in",
    response_model=RoomCheckInResponse,
    dependencies=[Depends(_limit_devices)],
)
async def get_room_check_in(
    station: Station = Depends(_require_device),
    db: AsyncSession = Depends(get_db),
):
    """
    The events open for check-in now in this station's room, with their codes.

    Needs the device cookie of a station that is on. Empty unless the station
    is set to show them.
    """
    room = await StationService(db).room(station)
    if room is None:
        return RoomCheckInResponse(events=[])
    events = await LocationService(db).get_current_events_in_check_in_window(
        location_id=str(room.id), organization_id=str(room.organization_id)
    )
    # As the room's own display is built, so the two never disagree.
    shown = await build_location_display(
        db, room, events, recheck_window=True, show_check_in_codes=True
    )
    return RoomCheckInResponse(
        events=[
            RoomEventResponse(
                event_id=event["event_id"],
                event_name=event["event_name"],
                start_datetime=event["start_datetime"],
                end_datetime=event["end_datetime"],
                check_in_code=event["check_in_code"],
                guest_display_code=(
                    room.display_code if event["allow_guest_check_in"] else None
                ),
            )
            for event in shown.current_events
            if event["is_valid"]
        ],
        timezone=shown.timezone,
    )


@router.post(
    "/station-device/sign-in-code",
    response_model=SignInCodeResponse,
    dependencies=[Depends(_limit_devices)],
)
async def new_sign_in_code(
    response: Response,
    secret: str | None = Cookie(None, alias=STATION_DEVICE_COOKIE),
    shown: str | None = Cookie(None, alias=COLLECTOR_COOKIE),
    station: Station = Depends(_require_device),
    db: AsyncSession = Depends(get_db),
):
    """The next sign-in code. Needs the device cookie of a station that is on."""
    service = StationService(db)
    new = await service.new_sign_in_code(station)
    await db.commit()
    if new is None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This station cannot show a sign-in code now.",
        )
    await service.clear_old_codes()
    if secret:
        _set_device_secret(response, secret)
    keys = [new.collector, *_collectors(shown)][:_MAX_COLLECTORS]
    _set_secret(
        response, COLLECTOR_COOKIE, ".".join(keys), _DEVICE_PATH, _COLLECTOR_SECONDS
    )
    return SignInCodeResponse(code=new.code, refresh_in=SIGN_IN_CODE_REFRESH_SECONDS)


@router.post(
    "/station-device/cancel",
    status_code=status.HTTP_204_NO_CONTENT,
    dependencies=[Depends(_limit_devices)],
)
async def cancel_device_sign_in(
    station: Station = Depends(_require_device),
    db: AsyncSession = Depends(get_db),
):
    """Stop waiting for the phone. Needs the device cookie."""
    await StationService(db).cancel_sign_in(station)
    await db.commit()


@router.post("/station-device/open", dependencies=[Depends(_limit_devices)])
async def open_station(
    request: Request,
    shown: str | None = Cookie(None, alias=COLLECTOR_COOKIE),
    station: Station = Depends(_require_device),
    db: AsyncSession = Depends(get_db),
):
    """
    Sign this screen in as the member who approved it, once.

    Needs the device cookie, the key this screen got with the code that was
    scanned, and a sign-in approved for this station in the last minute.
    """
    opened = await StationService(db).collect_session(
        station,
        _collectors(shown),
        get_client_ip(request),
        request.headers.get("user-agent"),
    )
    if opened is None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="That sign-in is over. Scan the code again.",
        )
    return await _opened_station(db, request, opened, "station_phone")


async def _opened_station(
    db: AsyncSession, request: Request, opened: OpenedStation, method: str
) -> JSONResponse:
    station = opened.station
    await _audit_sign_in(
        db,
        request,
        AUDIT_EVENT_LOGIN,
        "info",
        {
            "method": method,
            "proof": opened.proof_method,
            "station_id": str(station.id),
            "station_name": station.name,
        },
        user_id=str(opened.user.id),
        organization_id=str(opened.user.organization_id),
        username=opened.user.username,
    )
    await db.commit()
    body = {
        "user": await _build_current_user_dict(
            opened.user,
            db,
            opened.sign_in_provider,
            SignInStation(str(station.id), station.name, tuple(station.areas)),
        ),
        "return_path": opened.return_path,
    }
    response = JSONResponse(content=body)
    _set_auth_cookies(response, opened.access_token, opened.refresh_token)
    response.delete_cookie(key=COLLECTOR_COOKIE, path=_DEVICE_PATH)
    return response


# The same whatever was wrong, so a card somebody found gives nothing away. It
# has to help a member who has no PIN, or whose PIN was turned off, all the same.
CARD_REFUSED = (
    "That card and PIN did not match. After five wrong PINs a card stops working "
    "here. If you have no PIN, or yours has stopped, sign in with your phone and "
    "set one under your account's security settings."
)


@router.post("/station-device/card-sign-in", dependencies=[Depends(_limit_cards)])
async def sign_in_with_card(
    data: CardSignIn,
    request: Request,
    background_tasks: BackgroundTasks,
    station: Station = Depends(_require_device),
    db: AsyncSession = Depends(get_db),
):
    """
    Sign this screen in as the member whose ID card and PIN these are.

    Needs the device cookie of a station that takes cards.
    """
    name, organization_id = station.name, str(station.organization_id)
    outcome = await StationService(db).sign_in_with_card(
        station,
        data.card,
        data.pin,
        get_client_ip(request),
        request.headers.get("user-agent"),
        partial(owed_before_station, db),
    )
    if isinstance(outcome, OpenedStation):
        return await _opened_station(db, request, outcome, "station_card")

    member = outcome.user
    await _audit_sign_in(
        db,
        request,
        "station_card_refused",
        "warning",
        {
            "station_id": str(station.id),
            "station_name": name,
            "card_recognized": member is not None,
            "card_sign_in_turned_off": outcome.turned_off,
            "account_must_first": outcome.owes,
        },
        user_id=str(member.id) if member else None,
        organization_id=organization_id,
        username=member.username if member else None,
    )
    if member is not None and outcome.turned_off:
        await notify_security_event(
            db,
            member,
            subject="Card sign-in was turned off for you",
            message=(
                f"Five wrong PINs were entered with your ID card at {name}, so "
                "your card no longer signs you in at stations. Set a new PIN in "
                "your security settings to turn it back on. If this was not you, "
                "check that you still have your card and ask an officer for a new "
                "one if you do not."
            ),
            background_tasks=background_tasks,
        )
    await db.commit()
    # Answered rather than raised: an exception would drop that notice.
    detail = CARD_REFUSED
    if outcome.owes is not None:
        detail = (
            f"Your PIN is right, but you need to {outcome.owes} first. Sign in to "
            "The Logbook on your own phone or computer to do that. If you change your "
            "password, set a new station PIN afterwards."
        )
    return JSONResponse({"detail": detail}, status_code=status.HTTP_400_BAD_REQUEST)


# ---------------------------------------------------------------------------
# The member's phone
# ---------------------------------------------------------------------------


@router.post(
    "/station-sign-in/claim",
    response_model=ClaimedStationResponse,
    dependencies=[Depends(_limit_claims)],
)
async def claim_station_code(
    data: StationClaim,
    response: Response,
    holder: str | None = Cookie(None, alias=CLAIM_COOKIE),
    db: AsyncSession = Depends(get_db),
):
    """
    Take a station's code for this phone.

    Public, because the phone may have to sign in first. Holding the code opens
    nothing: approving it needs a signed-in member and their proof.
    """
    try:
        station, secret = await StationService(db).claim(data.code, holder)
    except ValueError as e:
        raise HTTPException(status_code=410, detail=safe_error_detail(e))
    await db.commit()
    if secret:
        _set_secret(response, CLAIM_COOKIE, secret, _CLAIM_PATH, CLAIM_MINUTES * 60)
    return ClaimedStationResponse(station_name=station.name)


@router.get(
    "/station-sign-in/claim",
    response_model=ClaimedStationResponse,
    dependencies=[Depends(_limit_claims)],
)
async def get_claimed_station(
    holder: str | None = Cookie(None, alias=CLAIM_COOKIE),
    db: AsyncSession = Depends(get_db),
):
    """
    The station this phone is signing in to, if its code still works.

    Public: answers only for the cookie it is sent with.
    """
    station = await StationService(db).claimed_station(holder)
    return ClaimedStationResponse(station_name=station.name if station else None)


@router.post("/station-sign-in/passkey-options", dependencies=[rate_limit_passkey()])
async def station_passkey_options(
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    """A passkey challenge for approving a station's sign-in."""
    rp = passkey_service.relying_party()
    options = (
        await passkey_service.authentication_options(
            db, current_user, rp, passkey_service.PURPOSE_STATION
        )
        if rp is not None
        else None
    )
    if options is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="You have no passkey that works on this site.",
        )
    await db.commit()
    return options


@router.post(
    "/station-sign-in/approve",
    response_model=ClaimedStationResponse,
    dependencies=[rate_limit_login(_session_account)],
)
async def approve_station_sign_in(
    data: StepUpRequest,
    request: Request,
    holder: str | None = Cookie(None, alias=CLAIM_COOKIE),
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    """
    Open the station as this member.

    Needs their passkey or authenticator code even though they are signed in,
    or their password if they have neither, as step-up does.
    """
    service = StationService(db)
    if await service.claimed_station(holder) is None:
        raise HTTPException(
            status_code=410,
            detail="That code has expired. Scan the code on the station again.",
        )
    method = await prove_member(
        db,
        request,
        current_user,
        data,
        purpose=passkey_service.PURPOSE_STATION,
        failure_event="station_sign_in_refused",
    )
    await clear_stepup_failures(str(current_user.id))
    try:
        sign_in = getattr(request.state, "sign_in", None)
        station = await service.approve(
            holder, current_user, method, sign_in.provider if sign_in else None
        )
    except ValueError as e:
        # The proof is spent either way.
        await db.commit()
        raise HTTPException(status_code=410, detail=safe_error_detail(e))
    await db.commit()
    return ClaimedStationResponse(station_name=station.name)


@router.get("/station-sign-in/sessions", response_model=list[StationSessionResponse])
async def list_my_station_sessions(
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    """The stations the caller is signed in at now."""
    return [
        StationSessionResponse(id=session_id, station_name=name, since=since)
        for session_id, name, since in await StationService(db).sessions_of(
            str(current_user.id)
        )
    ]


@router.delete(
    "/station-sign-in/sessions/{session_id}", status_code=status.HTTP_204_NO_CONTENT
)
async def end_my_station_session(
    session_id: UUID,
    request: Request,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    """Sign the caller out of a station from their phone."""
    name = await StationService(db).end_own_session(
        str(session_id), str(current_user.id)
    )
    if name is None:
        raise HTTPException(status_code=404, detail="You are not signed in there")
    await _audit_sign_in(
        db,
        request,
        AUDIT_EVENT_LOGOUT,
        "info",
        {"station_name": name, "from": "phone"},
        user_id=str(current_user.id),
        organization_id=str(current_user.organization_id),
        username=current_user.username,
    )
    await db.commit()


# ---------------------------------------------------------------------------
# The member's station PIN, from their own account
# ---------------------------------------------------------------------------


async def _pin_answer(
    db: AsyncSession, user: User, row: StationPin | None
) -> StationPinResponse:
    if row is None:
        state = "none"
    else:
        state = "on" if row.turned_off_at is None else "off"
    return StationPinResponse(
        state=state,
        set_at=row.set_at if row else None,
        stations_take_cards=await StationService(db).takes_cards(
            str(user.organization_id)
        ),
    )


@router.get("/station-sign-in/pin", response_model=StationPinResponse)
async def get_my_station_pin(
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    """Whether the caller has a PIN for signing in at stations with their card."""
    row = await StationPinService(db).get(str(current_user.id))
    return await _pin_answer(db, current_user, row)


@router.put("/station-sign-in/pin", response_model=StationPinResponse)
async def set_my_station_pin(
    data: StationPinSet,
    request: Request,
    background_tasks: BackgroundTasks,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
    _stepup: User = Depends(require_stepup),
):
    """
    Set the caller's station PIN, or replace it.

    Needs a recent re-verification, which is also what turns card sign-in back
    on after too many wrong PINs.
    """
    # One confirmation covers ten minutes, and each change hashes, writes to the
    # audit log and sends a notice.
    await check_rate_limit(
        request,
        max_requests=10,
        window_seconds=600,
        lockout_seconds=0,
        scope="station_pin",
        account=str(current_user.id),
        across_addresses=True,
    )
    sign_in = getattr(request.state, "sign_in", None)
    try:
        row = await StationPinService(db).set(
            current_user, data.pin, sign_in.provider if sign_in else None
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    await _audit_pin(db, request, current_user, "station_pin_set")
    await notify_security_event(
        db,
        current_user,
        subject="Your station PIN was set",
        message=(
            "A PIN was set on your account for signing in at shared stations with "
            "your ID card. If this was not you, change your password and tell your "
            "administrator."
        ),
        background_tasks=background_tasks,
    )
    answer = await _pin_answer(db, current_user, row)
    await db.commit()
    return answer


@router.delete("/station-sign-in/pin", status_code=status.HTTP_204_NO_CONTENT)
async def remove_my_station_pin(
    request: Request,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    """
    Remove the caller's station PIN, so their card opens no station.

    Asks for no re-verification: it only takes a way in away.
    """
    if await forget_station_pin(db, str(current_user.id)):
        await _audit_pin(db, request, current_user, "station_pin_removed")
    await db.commit()


async def _audit_pin(
    db: AsyncSession, request: Request, user: User, event_type: str
) -> None:
    await _audit_sign_in(
        db,
        request,
        event_type,
        "info",
        {},
        user_id=str(user.id),
        organization_id=str(user.organization_id),
        username=user.username,
    )


# ---------------------------------------------------------------------------
# At the station
# ---------------------------------------------------------------------------


@router.put("/station-session/return-point", status_code=status.HTTP_204_NO_CONTENT)
async def save_return_point(
    data: ReturnPoint,
    request: Request,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    """
    Keep the page this member is on, in case the station signs them out.

    Sent when the idle warning appears. Signing out with Done forgets it.
    """
    sign_in = request.state.sign_in
    if sign_in is None or sign_in.station is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="You are not signed in at a station.",
        )
    await StationService(db).remember_page(
        sign_in.station.id, str(current_user.id), data.path
    )
    await db.commit()
