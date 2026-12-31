"""
API Dependencies

FastAPI dependencies for authentication, authorization, and database access.

Permission aggregation combines **position permissions** (from the
``user_positions`` junction table) with **rank default permissions**
(from the ``OPERATIONAL_RANKS`` config keyed by ``User.rank``).
"""

import asyncio
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Annotated, Any
from uuid import UUID

from fastapi import Cookie, Depends, Header, HTTPException, Query, Request, status
from loguru import logger
from sqlalchemy import Connection, event
from sqlalchemy import inspect as sa_inspect
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import set_committed_value
from starlette.requests import HTTPConnection

from app.core.config import settings
from app.core.database import get_db
from app.core.error_codes import CodedHTTPException, ErrorCode
from app.core.event_audience import clear_event_viewer, set_event_viewer
from app.core.permissions import (
    expand_legacy_permissions,
    member_rank_permissions,
    permission_matches,
    pick_duty_holders,
)
from app.core.station_areas import (
    STATION_TOUCH_PATH,
    sheet_only_shift,
    station_allows,
    station_prints,
)
from app.models.training import Shift
from app.models.user import Organization, User
from app.services.auth_service import AuthService
from app.services.mfa_policy import grace_ends_at, grace_expired, is_privileged
from app.services.passkey_service import has_passkey
from app.services.shift_scope import MAX_SCOPE_WINDOW_DAYS, ShiftScope
from app.services.station_service import STATION_DEVICE_COOKIE, StationService
from app.services.suspension_policy import (
    SUSPENDED_MEMBER_PERMISSIONS,
    SUSPENDED_READ_ONLY,
    is_suspended,
    may_sign_in,
    suspended_request_allowed,
)
from app.utils.db_retry import is_transient_db_error
from app.utils.password_expiry import is_password_expired, is_past_grace


class PaginationParams:
    """Reusable pagination dependency.

    Injects ``skip`` and ``limit`` query parameters with consistent
    defaults, validation, and OpenAPI descriptions.

    Usage in an endpoint::

        @router.get("/items")
        async def list_items(
            pagination: PaginationParams = Depends(),
            ...
        ):
            items = await service.list(skip=pagination.skip, limit=pagination.limit)

    The default limit is 100 with a max of 1000.  Endpoints can
    override these by passing custom ``Query()`` defaults.
    """

    def __init__(
        self,
        skip: int = Query(0, ge=0, description="Number of records to skip"),
        limit: int = Query(100, ge=1, le=1000, description="Maximum records to return"),
    ):
        self.skip = skip
        self.limit = limit


def shift_scope_params(
    platoon: str | None = Query(None, max_length=20),
    horizon_days: int | None = Query(
        None,
        ge=1,
        le=MAX_SCOPE_WINDOW_DAYS,
        description="Days from the department's today, today included",
    ),
) -> ShiftScope:
    """The dashboard staffing tile's filters, for the lists its tabs show."""
    return ShiftScope(
        platoon=platoon or None,
        horizon_days=horizon_days,
    )


# An empty scope is the default, so an endpoint called with no filter, or
# directly from Python, reads everything it always has.
ShiftScopeParams = Annotated[ShiftScope, Depends(shift_scope_params)]


def _collect_user_permissions(user: User) -> set:
    """
    Aggregate all permissions for *user* by combining:
    1. Permissions from every assigned **position**.
    2. Default permissions from the user's operational **rank**.
    3. The current name of any retired permission string found in either.
    """
    # Only a department that lets suspended members sign in ever gets here
    # with one (see app/services/suspension_policy.py). Their positions and
    # rank stay on the record for when the suspension ends, but grant nothing
    # meanwhile: the switch reopens their own records, not an officer's powers.
    if is_suspended(user):
        return set(SUSPENDED_MEMBER_PERMISSIONS)
    return retained_user_permissions(user)


def retained_user_permissions(user: User) -> set:
    """The permissions ``user``'s positions and rank carry, suspended or not.

    Never use this to authorize what a member does: that is
    ``_collect_user_permissions``, which withholds them while suspended. It is
    for protections that must outlast a suspension because reinstating the
    member restores these grants: the ceiling that stops a member manager
    resetting the credentials of someone stronger than themselves, and the
    MFA requirement on a privileged account.
    """
    perms: set = set()

    # Positions (the relationship is named `positions` but the
    # backward-compatible alias keeps `roles` working too)
    for position in user.positions:
        perms.update(position.permissions or [])

    # Operational rank defaults
    if user.rank:
        perms.update(member_rank_permissions(user))

    # A stored row may predate a permission rename (see
    # LEGACY_PERMISSION_ALIASES). Expanding here rather than at each call site
    # is what keeps the compatibility in one place: every check in the app
    # resolves through this function.
    return expand_legacy_permissions(perms)


def collect_user_permissions(user: User) -> set:
    """The permissions ``user`` holds, as every HTTP check computes them.

    Public for callers outside the dependency layer that authorize a member
    without a request — the MCP OAuth resource server rebuilds a connected
    member's permissions on every tool call through this, so a connection
    can never hold a permission the member's positions and rank do not.
    ``user.positions`` must already be loaded.
    """
    return _collect_user_permissions(user)


# Paths a user with must_change_password=True may still reach, so they can
# read their state and complete the password change without being locked out.
_MUST_CHANGE_PW_ALLOWED_SUFFIXES = (
    "/auth/change-password",
    "/auth/logout",
    "/auth/me",
    "/auth/refresh",
    "/auth/session-settings",
)

# Paths an un-enrolled user may reach while their org requires MFA, so they can
# complete enrollment without being locked out.
#
# `/auth/change-password` is on BOTH lists on purpose. The two gates below run
# in sequence against the same request, so a member who is flagged
# must_change_password *and* un-enrolled in an org that requires MFA can only
# reach the intersection of the two lists. Without this entry that intersection
# held no remediation path at all: the password gate refused every
# `/auth/mfa/*` enrollment route, and the MFA gate refused the one route the
# password gate allows — leaving every admin-created member (`users.py` and
# onboarding both set must_change_password=True) permanently unable to either
# change their password or enrol, from the moment an org turned MFA on.
# Password first is also the right order: binding an authenticator to an
# account still on the temporary password an administrator chose is worse than
# the reverse. Guarded by tests/test_auth_gate_remediation_paths.py.
_MFA_ENROLL_ALLOWED_SUFFIXES = (
    "/auth/mfa/setup",
    "/auth/mfa/verify-setup",
    "/auth/mfa/status",
    "/auth/passkeys",
    "/auth/passkeys/register-options",
    "/auth/passkeys/register",
    "/auth/change-password",
    "/auth/me",
    "/auth/logout",
    "/auth/refresh",
    "/auth/session-settings",
)


@dataclass(frozen=True)
class MfaRequirement:
    """What an un-enrolled member owes, as decided for this request."""

    #: The enrollment gate is closed for them now.
    required: bool
    #: A privileged member still inside the grace period: when it ends.
    grace_ends_at: datetime | None = None


async def evaluate_mfa_requirement(
    db: AsyncSession, user: User, org_requires_mfa: bool
) -> MfaRequirement:
    """Decide whether ``user`` (not enrolled in MFA) is blocked, and for how long.

    Starts the member's grace clock the first time they are seen privileged, and
    clears it when they stop being so, so a later promotion gets a fresh period
    instead of inheriting an expired one.
    """
    if org_requires_mfa:
        return MfaRequirement(required=True)

    now = datetime.now(timezone.utc)
    # Retained, not current, grants: a suspended officer's session outlives
    # the suspension and holds their grants again the moment it ends.
    privileged = is_privileged(retained_user_permissions(user))
    started = getattr(user, "mfa_grace_started_at", None)

    if not privileged:
        if started is not None:
            user.mfa_grace_started_at = None
            await db.flush()
        return MfaRequirement(required=False)

    if started is None:
        started = await _start_mfa_grace(db, user, now)

    # Measured from the later of the two: a start another request committed
    # can carry a clock sample later than this request's, and measuring a
    # zero-day period from the earlier one would let this request through.
    now = max(now, _as_utc(started))
    if grace_expired(started, now):
        return MfaRequirement(required=True)
    return MfaRequirement(required=False, grace_ends_at=grace_ends_at(started))


async def _mfa_enrollment_owed(db: AsyncSession, user: User) -> bool:
    """Whether ``user`` must set up MFA before anything else.

    The org lookup is skipped entirely for already-enrolled users, and a
    working passkey counts as enrolled.
    """
    if getattr(user, "mfa_enabled", False) or await has_passkey(db, str(user.id)):
        return False
    org_row = await db.execute(
        select(Organization.settings).where(Organization.id == user.organization_id)
    )
    org_settings = org_row.scalar_one_or_none() or {}
    requirement = await evaluate_mfa_requirement(
        db, user, bool((org_settings.get("security") or {}).get("mfa_required"))
    )
    return requirement.required


async def owed_before_station(
    db: AsyncSession, user: User, sign_in_provider: str | None
) -> str | None:
    """What ``user`` must do on their own device before a station can open.

    ``get_current_user`` refuses every page to a member who owes one of these,
    and a station has none of the pages that settle them. A phone meets the
    same refusals before it can approve a station; a card has no phone.
    """
    if sign_in_provider is None and (
        getattr(user, "must_change_password", False) or is_past_grace(user)
    ):
        return "change your password"
    if await _mfa_enrollment_owed(db, user):
        return "set up two-factor authentication"
    return None


def _as_utc(value: datetime) -> datetime:
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value


async def _start_mfa_grace(db: AsyncSession, user: User, now: datetime) -> datetime:
    """Start ``user``'s grace clock, once; return when it started.

    The start is a conditional transition, and the request whose update
    changes the row is the only one that tells the member:

    * The SPA fires several requests at load, each of which read an unstarted
      clock. The update is a locking read, so a second request's update waits
      for the first's transaction: if that commits, the second matches no row
      and reads the start it committed; if it rolls back, the second starts
      the clock itself.
    * The notice is staged, not sent: it goes out only once this request's
      transaction commits (``_deliver_grace_notices_after_commit``), so a
      request that fails after the start (an error, a client disconnect, the
      apparatus photo upload's deadlock retry) takes the stamp and the notice
      back together, and the next request starts the clock and tells them once.

    It runs in the request's own transaction rather than on a session of its
    own: a second session would need a second pooled connection while this one
    is held, and would wait on locks this request already holds (the session
    row, a password-expiry stamp on this row, sign-in's session insert) in a
    cycle MySQL cannot see.
    """
    user_id = str(user.id)
    organization_id = str(user.organization_id)
    # The column holds whole seconds; stamping exactly what it stores lets the
    # request that starts the clock report the same start as the ones that
    # read it back.
    now = now.replace(microsecond=0)
    result = await db.execute(
        update(User)
        .where(
            User.id == user_id,
            User.organization_id == organization_id,
            User.mfa_grace_started_at.is_(None),
        )
        .values(mfa_grace_started_at=now)
        .execution_options(synchronize_session=False)
    )
    # The async Result type does not declare rowcount; the cursor result
    # behind it does.
    if getattr(result, "rowcount", 0):
        _adopt_grace_start(user, now)
        _stage_grace_notice(db, user)
        return now

    # A locking read: under REPEATABLE READ a plain one would answer from this
    # transaction's snapshot, taken before the other request committed.
    started = (
        await db.execute(
            select(User.mfa_grace_started_at)
            .where(User.id == user_id, User.organization_id == organization_id)
            .with_for_update(read=True)
        )
    ).scalar_one_or_none()
    # None only if another request cleared the clock in between, which means
    # the member stopped being privileged; this request still saw them so.
    started = _as_utc(started) if started is not None else now
    _adopt_grace_start(user, started)
    return started


def _adopt_grace_start(user: User, started: datetime) -> None:
    """Give the request's copy of ``user`` the stored start without marking it
    changed: the row already holds it, and a second write would be a no-op
    UPDATE the request's flush issues for nothing."""
    if sa_inspect(user, raiseerr=False) is None:
        # Not a mapped instance (the unit tests pass plain namespaces).
        user.mfa_grace_started_at = started
        return
    set_committed_value(user, "mfa_grace_started_at", started)


_MFA_GRACE_NOTICE_SUBJECT = "Two-factor authentication is required for your access"
# The Security tab, where setup is: plain /account opens the profile tab
# (W07-2; the grace banner had the same fault, W05-11).
_MFA_GRACE_NOTICE_URL = "/account?tab=security"
_GRACE_NOTICES = "mfa_grace_notices"
_grace_notice_tasks: set[asyncio.Task[None]] = set()


def _mfa_grace_notice_message() -> str:
    return (
        "Your positions give you access to administration or health "
        f"records, so two-factor authentication is now required. You have "
        f"{settings.MFA_GRACE_DAYS} days to set it up under My Account > "
        "Security; after that you will only be able to reach the setup "
        "screens until it is done."
    )


def _stage_grace_notice(db: AsyncSession, user: User) -> None:
    """Hold the notice until the transaction that started the clock commits.

    Each notice is kept with the transaction it was staged in, the innermost
    savepoint if there is one. A savepoint's release hands its notices to its
    parent, and the outermost commit delivers only those that reached it, so a
    savepoint that ended any other way (rolled back, or closed by a failed
    flush) takes its notice with it. Only primitive values are kept: the
    delivery runs after the request's session has closed.
    """
    sync = db.sync_session
    staged_in = sync.get_nested_transaction() or sync.get_transaction()
    db.info.setdefault(_GRACE_NOTICES, []).append(
        (
            staged_in,
            {
                "organization_id": str(user.organization_id),
                "recipient_id": str(user.id),
                "to_email": getattr(user, "email", None),
                "subject": _MFA_GRACE_NOTICE_SUBJECT,
                "message": _mfa_grace_notice_message(),
                "action_url": _MFA_GRACE_NOTICE_URL,
            },
        )
    )


@event.listens_for(Session, "after_commit")
def _deliver_grace_notices_after_commit(session: Session) -> None:
    """Send what a committed grace start staged, on sessions of its own.

    After the commit, so a crash between the two loses the notice rather than
    repeating it (at most once, CLAUDE.md pitfall #36). That is the right side
    to fail on: the grace banner shows on every screen until the member enrols.
    The in-app row is written then too, so the share lock its foreign key takes
    on the organization row is never held through the rest of the request.
    """
    staged = session.info.get(_GRACE_NOTICES)
    if not staged:
        return
    # SQLAlchemy calls this for a savepoint's release too, while that
    # savepoint is still the session's innermost transaction. Nothing is
    # committed yet: what it staged now belongs to its parent.
    released = session.get_nested_transaction()
    if released is not None:
        session.info[_GRACE_NOTICES] = [
            (released.parent if tx is released else tx, notice) for tx, notice in staged
        ]
        return
    # A session bound to a Connection someone else began a transaction on (the
    # test fixture's outer transaction, a migration) has only released a
    # savepoint at the connection: the start is not committed yet.
    if isinstance(session.bind, Connection):
        return
    del session.info[_GRACE_NOTICES]
    # Only what reached the committing transaction was committed. A notice
    # still tied to a savepoint was staged in one that ended without being
    # released: a failed flush inside it rolls it back through the flush's
    # own subtransaction, which the rollback listener sees instead of it.
    committing = session.get_transaction()
    committed = [notice for tx, notice in staged if tx is committing]
    if not committed:
        return
    try:
        loop = asyncio.get_running_loop()
    except RuntimeError:
        return  # no event loop (a sync script): nothing in it starts a clock
    from app.utils.security_notifications import deliver_security_notice

    for notice in committed:
        logger.info("MFA grace period started for user {}", notice["recipient_id"])
        task = loop.create_task(deliver_security_notice(**notice))
        _grace_notice_tasks.add(task)
        task.add_done_callback(_grace_notice_tasks.discard)


@event.listens_for(Session, "after_soft_rollback")
def _forget_grace_notices(session: Session, previous_transaction: Any) -> None:
    """A rollback takes back the starts made in the transaction it ended."""
    staged = session.info.get(_GRACE_NOTICES)
    if not staged:
        return
    if previous_transaction.parent is None and not previous_transaction.nested:
        del session.info[_GRACE_NOTICES]
        return
    session.info[_GRACE_NOTICES] = [
        (tx, notice) for tx, notice in staged if tx is not previous_transaction
    ]


async def in_station_browser(db: AsyncSession, request: HTTPConnection) -> bool:
    """Whether the browser asking is a shared station's own screen."""
    secret = request.cookies.get(STATION_DEVICE_COOKIE)
    return await StationService(db).for_device(secret) is not None


def _station_refusal() -> CodedHTTPException:
    return CodedHTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail=(
            "This isn't available on a shared station. Use your own phone or computer."
        ),
        error_code=ErrorCode.AUTH_STATION_RESTRICTED,
    )


def require_station_prints(request: Request, name: str) -> None:
    """Refuse a label or document that belongs to none of the station's areas.

    The printing endpoints name the module in the body, so the check on the
    address in ``get_current_user`` cannot tell a shelf label from a member's
    badge. Does nothing away from a station.
    """
    areas = getattr(request.state, "station_areas", None)
    if areas is not None and not station_prints(areas, name):
        raise _station_refusal()


async def require_station_sheet(
    db: AsyncSession, areas: Iterable[str] | None, user: User, shift_id: UUID | str
) -> None:
    """Hold a station without Scheduling to the sign-up sheets of events.

    A sheet is stored as a shift, so the address alone cannot tell it from a
    crew's own. Does nothing away from a station.
    """
    if areas is None or "scheduling" in areas:
        return
    is_sheet = await db.scalar(
        select(Shift.is_outreach).where(
            Shift.id == str(shift_id),
            Shift.organization_id == str(user.organization_id),
        )
    )
    if not is_sheet:
        raise _station_refusal()


async def get_current_user(
    request: Request,
    authorization: str | None = Header(None),
    access_token: str | None = Cookie(None),
    db: AsyncSession = Depends(get_db),
) -> User:
    """
    Get the current authenticated user from the request.

    Token resolution order:
    1. HttpOnly ``access_token`` cookie (preferred — immune to XSS).
    2. ``Authorization: Bearer <token>`` header (API / non-browser clients).
    """
    # Resolved at most once per request. FastAPI's dependency cache dedupes
    # `Depends(get_current_user)` against itself, but not against the plain
    # call inside `get_optional_current_user` — and `require_module` hangs off
    # the optional one so that public token routes inside gated routers still
    # answer. Without this, every authenticated request to a gated router ran
    # the session lookup, the user/role query, the activity-timestamp flush
    # and sometimes the MFA organization query twice before the handler began.
    #
    # Keyed on nothing because it needs no key: the credentials are fixed for
    # the life of a request, so the second resolution can only reach the same
    # user. Cached on `request.state` rather than in a module-level dict for
    # the reason CLAUDE.md pitfall 9 gives — a process-lifetime cache of user
    # objects is an unbounded one.
    cached_user: User | None = getattr(request.state, "authenticated_user", None)
    if cached_user is not None:
        set_event_viewer(cached_user)
        return cached_user
    clear_event_viewer()

    # Two curated codes for the same 401: "no credentials at all" and
    # "credentials present but rejected" send IT down different paths
    # (cookie/browser problems vs expired or revoked sessions).
    credentials_exception = CodedHTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Could not validate credentials",
        error_code=ErrorCode.AUTH_SESSION_INVALID,
        headers={"WWW-Authenticate": "Bearer"},
    )

    token: str | None = None

    # Prefer httpOnly cookie
    if access_token:
        token = access_token
    elif authorization:
        # Extract token from "Bearer <token>" format
        try:
            scheme, _, bearer_token = authorization.partition(" ")
            if scheme.lower() != "bearer" or not bearer_token:
                raise credentials_exception
            token = bearer_token
        except ValueError:
            raise credentials_exception

    if not token:
        logger.debug("Auth rejected: no access_token cookie or Authorization header")
        raise CodedHTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Could not validate credentials",
            error_code=ErrorCode.AUTH_NOT_SIGNED_IN,
            headers={"WWW-Authenticate": "Bearer"},
        )

    # Validate token and get user
    auth_service = AuthService(db)
    try:
        # A background poll says so with this header and then does not count as
        # activity. The header can only make the caller's own session age
        # faster, so honouring it cannot be used to extend one.
        user = await auth_service.get_user_from_token(
            token,
            touch_activity=request.headers.get("x-background-request") != "1",
            station_touch=request.url.path == STATION_TOUCH_PATH,
        )
        station = auth_service.sign_in.station if auth_service.sign_in else None
        if user and station is None and await in_station_browser(db, request):
            # Setting a station up ends the session it finds, but a refresh
            # already on its way can put one back. The row stays, so that the
            # refresh that follows this 401 ends it (see refresh_access_token).
            raise credentials_exception
    except Exception as e:
        if is_transient_db_error(e):
            # Database is temporarily unreachable (e.g. MySQL restart).
            # Return 503 so the frontend can distinguish this from a real
            # auth failure and avoid logging the user out.
            logger.warning(f"Auth check failed due to transient DB error: {e}")
            raise CodedHTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Service temporarily unavailable",
                error_code=ErrorCode.SYS_DB_UNAVAILABLE,
                headers={"Retry-After": "5"},
            )
        raise

    if not user:
        raise credentials_exception

    # A shared station opens only its own areas, whatever the member holds.
    if station is not None and not station_allows(
        station.areas, request.method, request.url.path
    ):
        raise _station_refusal()
    if station is not None:
        shift_id = sheet_only_shift(station.areas, request.url.path)
        if shift_id is not None:
            await require_station_sheet(db, station.areas, user, shift_id)
    request.state.station_areas = station.areas if station is not None else None

    # Enforce a required password change server-side: a user flagged
    # must_change_password may only reach the password-change/session paths
    # until they change it (the frontend honors the same flag, but the API
    # must not rely on that). Neither this nor the expiry gate below applies to
    # a session signed in through an outside provider: that member may never
    # have known the password they would have to type to get past it.
    signed_in = auth_service.sign_in
    used_password = signed_in is None or signed_in.provider is None
    if used_password and getattr(user, "must_change_password", False):
        path = request.url.path.rstrip("/")
        if not any(path.endswith(s) for s in _MUST_CHANGE_PW_ALLOWED_SUFFIXES):
            raise CodedHTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Password change required before continuing.",
                error_code=ErrorCode.AUTH_PASSWORD_CHANGE_REQUIRED,
                headers={"X-Password-Change-Required": "true"},
            )

    # Enforce the maximum password age (AUTH-15), after the grace period that
    # starts when the member is first told. The first authenticated request
    # after expiry is such a telling if the daily notice has not run yet: the
    # browser sends that member to the change screen, and the response to an
    # API client says so in the header below. Refused paths match the
    # must_change_password gate, so the change itself stays reachable.
    if used_password and is_password_expired(user):
        if getattr(user, "password_expiry_notified_at", None) is None:
            user.password_expiry_notified_at = datetime.now(timezone.utc)
            await db.flush()
        if is_past_grace(user):
            path = request.url.path.rstrip("/")
            if not any(path.endswith(s) for s in _MUST_CHANGE_PW_ALLOWED_SUFFIXES):
                raise CodedHTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Your password has expired. Change it to continue.",
                    error_code=ErrorCode.AUTH_PASSWORD_CHANGE_REQUIRED,
                    headers={"X-Password-Change-Required": "true"},
                )

    # Enforce MFA: an un-enrolled user who must use it may only reach the
    # enrollment/session paths until they set it up. "Must" is the org-wide
    # switch, or holding a privileged permission once the grace period has run
    # out.
    if await _mfa_enrollment_owed(db, user):
        path = request.url.path.rstrip("/")
        if not any(path.endswith(s) for s in _MFA_ENROLL_ALLOWED_SUFFIXES):
            raise CodedHTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="MFA enrollment required before continuing.",
                error_code=ErrorCode.AUTH_MFA_ENROLLMENT_REQUIRED,
                headers={"X-MFA-Enrollment-Required": "true"},
            )

    # A suspended member reaches this point only where their department lets
    # them sign in, and then only to see their own records: every change but
    # the few the suspension switches govern is refused here, whatever the
    # route itself would allow (see SUSPENDED_WRITE_ENDPOINTS).
    if is_suspended(user):
        endpoint = request.scope.get("endpoint")
        if not suspended_request_allowed(request.method, endpoint):
            raise CodedHTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=SUSPENDED_READ_ONLY,
                error_code=ErrorCode.PERM_INSUFFICIENT,
            )

    # Cached only here, past every rejection above, so a refusal is never
    # short-circuited into an approval on the second resolution.
    request.state.authenticated_user = user
    request.state.sign_in = auth_service.sign_in
    # Every event read for the rest of this request applies the restricted
    # audience rule for this member (app/core/event_audience.py).
    set_event_viewer(user)
    return user


async def is_at_station(
    request: Request, _user: User = Depends(get_current_user)
) -> bool:
    """Whether this request comes from a session opened at a shared station."""
    return getattr(request.state, "station_areas", None) is not None


# Contact details stay off every member list a station shows, because anybody
# standing at an open screen can read it.
AtStation = Annotated[bool, Depends(is_at_station)]


async def get_station_areas(
    request: Request, _user: User = Depends(get_current_user)
) -> list[str] | None:
    """The areas the station opens; None away from a station."""
    return getattr(request.state, "station_areas", None)


# For an address that serves several areas and learns which from the query or
# the body, where the check on the address in ``get_current_user`` cannot see it.
StationAreas = Annotated[list[str] | None, Depends(get_station_areas)]


async def get_optional_current_user(
    request: Request,
    authorization: str | None = Header(None),
    access_token: str | None = Cookie(None),
    db: AsyncSession = Depends(get_db),
) -> User | None:
    """Resolve an authenticated user when credentials are present.

    Public routes use this dependency when a record's policy determines whether
    authentication is mandatory. Invalid supplied credentials still fail rather
    than being silently downgraded to an anonymous request.
    """
    if not access_token and not authorization:
        return None
    return await get_current_user(request, authorization, access_token, db)


def _has_permission(required: str, user_permissions: set) -> bool:
    """
    Check if a single required permission is satisfied by the user's permissions.

    Thin wrapper over :func:`permission_matches` so the HTTP layer, the role
    service, and admin-access checks share one matching implementation.
    """
    return permission_matches(required, user_permissions)


def within_grant_ceiling(permissions: Iterable[str] | None, held: set) -> bool:
    """Whether someone holding ``held`` may give out ``permissions``.

    The rule for assigning a position: nobody grants what they do not have.
    Shared by the check that refuses an assignment and the position list that
    tells a screen which ones to offer, so the two cannot disagree.
    """
    return all(_has_permission(perm, held) for perm in permissions or [])


def user_has_permission(user: User, permission: str) -> bool:
    """Return True if ``user``'s roles grant ``permission`` (wildcards honored).

    A programmatic counterpart to :func:`require_permission` for handlers that
    must combine an org-level permission check with a per-record condition
    (e.g. "has scheduling.manage OR is this shift's officer").
    """
    return _has_permission(permission, _collect_user_permissions(user))


def may_see_clearance_history(user: User) -> bool:
    """Whether ``user`` may learn when and why other members were not cleared
    to staff (owner decision 2026-12-27)."""
    return user_has_permission(
        user, "members.confirm_clearance"
    ) or user_has_permission(user, "members.manage")


def duty_holders(users: Iterable[User], *permissions: str) -> list[User]:
    """The members among ``users`` who own the duty behind ``permissions``.

    Use this, not :func:`user_has_permission`, to choose who receives officer
    email: it leaves out a member who reaches the permission only through the
    global wildcard unless nobody else holds it (see
    :func:`app.core.permissions.pick_duty_holders`). ``user.positions`` must
    already be loaded.
    """
    return pick_duty_holders(users, permissions, _collect_user_permissions)


def can_view_kiosk_display_codes(user: User) -> bool:
    """Whether *user* may read kiosk display codes.

    A location's ``display_code`` is a bearer credential: the unauthenticated
    public kiosk endpoints (``/api/public/v1/display/{code}``) trust it alone,
    so serving it to every authenticated user lets anyone enumerate the exact
    kiosk URLs the manager-gated QR directory protects. Only users who manage
    locations/facilities — or hold ``locations.edit``, which can already
    rotate a code and must see the replacement — may read them. Shared here so
    the locations and facilities-rooms endpoints redact by the same rule.
    """
    return (
        user_has_permission(user, "locations.manage")
        or user_has_permission(user, "facilities.manage")
        or user_has_permission(user, "locations.edit")
    )


def can_view_officer_training_data(user: User) -> bool:
    """True if *user* may see officer-only training data.

    Checklist steps flagged ``member_visible: false`` (background checks,
    reference calls, …) and their sign-off state are reserved for training
    officers and anyone cleared to view all members' training. Shared here so
    every training endpoint gates on the same rule.
    """
    return user_has_permission(user, "training.view_all") or user_has_permission(
        user, "training.manage"
    )


class PermissionChecker:
    """
    Dependency class for checking user permissions using OR logic.

    Grants access if the user has **any one** of the listed permissions.
    For AND logic (require ALL), use ``AllPermissionChecker`` instead.
    """

    def __init__(self, required_permissions: list[str]):
        self.required_permissions = required_permissions

    async def __call__(
        self,
        current_user: User = Depends(get_current_user),
    ) -> User:
        """Check if user has any of the required permissions (OR logic)"""
        user_permissions = _collect_user_permissions(current_user)

        for perm in self.required_permissions:
            if _has_permission(perm, user_permissions):
                return current_user

        raise CodedHTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Insufficient permissions",
            error_code=ErrorCode.PERM_INSUFFICIENT,
        )


async def _stepup_is_fresh(db: AsyncSession, token: str | None) -> bool:
    """Whether the session behind ``token`` re-verified within the step-up window."""
    session = await AuthService(db).get_session_for_token(token) if token else None
    verified = getattr(session, "stepup_verified_at", None)
    if not isinstance(verified, datetime):
        return False
    if verified.tzinfo is None:
        verified = verified.replace(tzinfo=timezone.utc)
    age = datetime.now(timezone.utc) - verified
    return age.total_seconds() <= settings.STEPUP_WINDOW_MINUTES * 60


async def require_stepup(
    authorization: str | None = Header(None),
    access_token: str | None = Cookie(None),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> User:
    """Require a recent re-verification on the caller's own session.

    Add it as a parameter AFTER the route's permission dependency, so a caller
    who lacks the permission is told that rather than asked to re-verify. The
    stamp lives on the session row (``POST /auth/step-up`` writes it), so it is
    server-side and never carries to another session of the same member.
    """
    await ensure_stepup(db, access_token_from(authorization, access_token))
    return current_user


def access_token_from(
    authorization: str | None, cookie_token: str | None
) -> str | None:
    """The caller's access token: the cookie first, else the bearer header."""
    if cookie_token:
        return cookie_token
    scheme, _, bearer = (authorization or "").partition(" ")
    return bearer if scheme.lower() == "bearer" and bearer else None


def request_access_token(request: Request, cookie_token: str | None) -> str | None:
    """The caller's access token: the cookie first, else the bearer header.

    For a handler calling ``ensure_stepup`` itself, which has no
    ``require_stepup`` dependency to read the token for it.
    """
    return access_token_from(request.headers.get("authorization"), cookie_token)


async def ensure_stepup(db: AsyncSession, token: str | None) -> None:
    """Raise the step-up challenge unless ``token``'s session re-verified recently.

    For a handler that needs step-up only in some cases, where the
    ``require_stepup`` dependency would demand it every time.
    """
    if await _stepup_is_fresh(db, token):
        return
    # A station cannot step up, so asking for it would prompt for nothing.
    session = await AuthService(db).get_session_for_token(token) if token else None
    if getattr(session, "station_id", None) is not None:
        raise _station_refusal()
    raise CodedHTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail="Please confirm your identity to continue.",
        error_code=ErrorCode.AUTH_STEPUP_REQUIRED,
        headers={"X-Stepup-Required": "true"},
    )


class AllPermissionChecker:
    """
    Dependency class for checking user permissions using AND logic.

    Grants access only if the user has **all** of the listed permissions.
    """

    def __init__(self, required_permissions: list[str]):
        self.required_permissions = required_permissions

    async def __call__(
        self,
        current_user: User = Depends(get_current_user),
    ) -> User:
        """Check if user has all of the required permissions (AND logic)"""
        user_permissions = _collect_user_permissions(current_user)

        missing = [
            p
            for p in self.required_permissions
            if not _has_permission(p, user_permissions)
        ]
        if missing:
            raise CodedHTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Insufficient permissions",
                error_code=ErrorCode.PERM_INSUFFICIENT,
            )

        return current_user


def require_permission(*permissions: str):
    """
    Create a permission checker dependency (OR logic — any one permission suffices).
    """
    return PermissionChecker(list(permissions))


def require_all_permissions(*permissions: str):
    """
    Create a permission checker dependency (AND logic — all permissions required).
    """
    return AllPermissionChecker(list(permissions))


async def get_current_active_user(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> User:
    """Get the current user if their account may hold a session.

    A suspended member passes only where the department lets suspended
    members sign in; their permissions are reduced in
    ``_collect_user_permissions``.
    """
    if not await may_sign_in(db, current_user):
        raise CodedHTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="User account is inactive",
            error_code=ErrorCode.AUTH_ACCOUNT_INACTIVE,
        )
    return current_user


async def get_request_enabled_modules(
    connection: HTTPConnection,
    authorization: str | None = Header(None),
    access_token: str | None = Cookie(None),
    db: AsyncSession = Depends(get_db),
) -> frozenset[str] | None:
    """The caller's organization's enabled modules, resolved once per request.

    ``None`` when the request carries no *usable* session. That is not the
    same as "no modules": module enablement is a property of an
    organization, and a caller with no organization to name has nothing to
    compare against, so :func:`require_module` stands aside.

    Calls :func:`get_optional_current_user` directly rather than via
    ``Depends`` so an invalid/expired ``access_token`` cookie can be caught
    here instead of raising before this function's body ever runs.
    :func:`require_module` gates whole routers, including ones that carry
    token-authorized public routes (the ballot a member votes from an
    emailed link) reachable with no Logbook session at all. Those callers
    are meant to sail through on "no session" -- but a voter who also
    happens to be logged into the main app, with a since-revoked or expired
    session cookie still sitting in their browser, supplies *a* credential,
    and :func:`get_optional_current_user` deliberately fails rather than
    downgrading an invalid one to anonymous (right for routes that read who
    is asking). For the module flag specifically, an unusable session
    carries no more organization information than no session at all, so it
    is treated the same way here. This does not weaken authentication
    anywhere: an endpoint that actually needs a signed-in user still
    declares its own ``Depends(get_current_user)``, a separate resolution
    unaffected by this one, and still rejects an invalid token normally.

    Memoized on ``request.state`` because a single request can ask more than
    once — a router-level ``require_module`` plus an endpoint that consults the
    set itself, for instance — and each resolution is a database read.

    **A WebSocket handshake stands aside**, as ``verify_csrf_token`` does.
    Typed as ``HTTPConnection`` because FastAPI cannot supply a ``Request`` to
    a WebSocket route, and a ``Request``-typed parameter here failed every
    handshake on a gated router with a ``TypeError`` (a 500, before the
    handler ran). A socket on a gated router authenticates inside its own
    handler — after ``accept()``, so the client receives a close code instead
    of a bare handshake failure — and must check the module flag there, once
    it knows the user. ``inventory_websocket`` is the one that exists.
    """
    if not isinstance(connection, Request):
        return None
    request = connection
    try:
        current_user = await get_optional_current_user(
            request, authorization, access_token, db
        )
    except HTTPException:
        return None
    if current_user is None:
        return None

    cached: frozenset[str] | None = getattr(request.state, "enabled_modules", None)
    if cached is not None:
        return cached

    from app.services.organization_service import OrganizationService

    modules = frozenset(
        (
            await OrganizationService(db).get_enabled_modules(
                current_user.organization_id
            )
        ).enabled_modules
    )
    request.state.enabled_modules = modules
    return modules


def require_module(module: str, label: str | None = None):
    """Require that *module* is switched on for the caller's organization.

    Module enablement and permissions answer different questions and neither
    substitutes for the other. A permission asks whether this member may see
    this data; the module flag asks whether the department runs this part of
    the app at all. A treasurer holds ``finance.manage`` whether or not the
    department keeps its books here, so the permission alone cannot decide.

    Mounted at ``include_router`` rather than per-endpoint, so a route added
    to an already-gated module inherits the gate instead of relying on
    whoever adds it to remember.

    **A request with no session passes through.** Several gated routers carry
    token-authenticated public routes — the ballot a member votes from an
    emailed link, the Salesforce OAuth callback — and those callers have no
    organization for this to be a question about; the token, not a session,
    is what authorizes them. Depending on the *mandatory* current-user
    dependency here would have quietly turned those into 401s, which is why
    this takes the optional one. Every authenticated caller is still gated,
    and that is the surface the module switch is about.

    403 rather than 404: hiding the module's existence buys nothing (the
    settings screen lists every module to any admin) and would turn a
    configuration choice into a debugging exercise. The dedicated error code
    is what lets the client tell "your department switched this off" apart
    from "you lack the permission", which are opposite problems with opposite
    fixes.
    """

    async def check_module_enabled(
        enabled: frozenset[str] | None = Depends(get_request_enabled_modules),
    ) -> None:
        if enabled is None or module in enabled:
            return
        name = label or module.replace("_", " ").title()
        raise CodedHTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=(
                f"The {name} module is not enabled for this organization. "
                "An administrator can turn it on under Settings > Modules."
            ),
            error_code=ErrorCode.ORG_MODULE_DISABLED,
        )

    # Named on the function rather than left in a closure cell, so tooling can
    # read the map off a built app. Mirrors ``required_permissions`` on the
    # permission checkers; cell ordering is not part of the language contract.
    setattr(check_module_enabled, "required_module", module)
    return check_module_enabled
