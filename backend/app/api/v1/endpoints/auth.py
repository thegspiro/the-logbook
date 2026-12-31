"""
Authentication API Endpoints

Endpoints for user authentication, registration, and session management.
"""

import copy
import math
from datetime import datetime, timezone
from typing import Annotated
from urllib.parse import urlencode
from uuid import UUID

from fastapi import (
    APIRouter,
    BackgroundTasks,
    Cookie,
    Depends,
    Header,
    HTTPException,
    Request,
    status,
)
from fastapi.responses import JSONResponse, RedirectResponse, Response
from loguru import logger
from sqlalchemy import select
from sqlalchemy.exc import OperationalError, SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.dependencies import (
    collect_user_permissions,
    ensure_stepup,
    evaluate_mfa_requirement,
    get_current_active_user,
    get_current_user,
    require_permission,
    require_stepup,
    user_has_permission,
)
from app.core.audit import log_audit_event
from app.core.captcha import require_captcha
from app.core.config import settings
from app.core.constants import (
    AUDIT_CATEGORY_AUTHENTICATION,
    AUDIT_EVENT_ACCOUNT_LOCKED,
    AUDIT_EVENT_LOGIN,
    AUDIT_EVENT_LOGIN_FAILED,
    AUDIT_EVENT_LOGOUT,
    AUDIT_EVENT_PASSWORD_CHANGE_FAILED,
    AUDIT_EVENT_PASSWORD_CHANGED,
)
from app.core.database import database_manager, get_db
from app.core.error_codes import CodedHTTPException, ErrorCode
from app.core.issued_secrets import recall as recall_issued_secret
from app.core.issued_secrets import remember as remember_issued_secret
from app.core.issued_secrets import validate_idempotency_key
from app.core.security import (
    create_mfa_pending_token,
    decode_token,
    email_fingerprint,
    email_fingerprints,
    hash_data_sha256,
    verify_password,
)
from app.core.security_middleware import (
    get_client_ip,
    login_account_key,
    rate_limit_login,
    rate_limit_passkey,
    rate_limit_password_change,
    rate_limit_password_reset,
    rate_limit_password_reset_token,
    rate_limit_register,
    rate_limit_token_refresh,
)
from app.core.stepup_throttle import clear_stepup_failures, reserve_stepup_attempt
from app.core.suspicious_ip import (
    clear_auth_failures,
    enforce_suspicious_ip,
    record_auth_failure,
)
from app.core.utils import safe_error_detail
from app.models.user import Organization, User
from app.schemas.auth import (
    CurrentStation,
    CurrentUser,
    MFAChallengeRequest,
    MFAChallengeResponse,
    MFALogin,
    MFAPolicy,
    MFAVerify,
    PasskeyListResponse,
    PasskeyRegisterRequest,
    PasskeyRegisterResponse,
    PasskeyResponse,
    PasswordChange,
    PasswordLinkResponse,
    PasswordReset,
    PasswordResetRequest,
    StepUpRequest,
    TokenRefresh,
    UserLogin,
    UserRegister,
    ValidateResetToken,
)
from app.schemas.organization import AppearanceSettings
from app.schemas.user import normalize_bottom_nav_slots
from app.services import mfa_service, passkey_service
from app.services.auth_service import (
    AUTH_FAILURE_ACCOUNT_LOCKED,
    RESET_TOKEN_EXPIRY_MINUTES,
    AuthFailure,
    AuthService,
    RefreshTokenSuperseded,
    SignInStation,
    session_ends_at,
    session_limits,
)
from app.services.branding_service import get_primary_branding
from app.services.oauth_service import (
    link_after_second_factor,
    sso_provider_is_live,
)
from app.services.organization_service import OrganizationService
from app.services.security_monitoring import security_monitor
from app.services.station_service import (
    STATION_DEVICE_COOKIE,
    StationService,
    forget_return_point,
)
from app.services.suspension_policy import (
    SIGN_IN_REFUSALS,
    may_sign_in,
    sign_in_refusal,
)
from app.utils.constant_time import text_equals
from app.utils.counted import counted
from app.utils.password_expiry import is_password_expired
from app.utils.security_notifications import notify_security_event

router = APIRouter()


def use_secure_cookies() -> bool:
    """Whether cookies that carry a credential get the ``Secure`` flag."""
    # SEC: Determine the Secure flag for auth cookies.
    # 1. Explicit override via COOKIE_SECURE env var always wins.
    # 2. In production/staging, ALWAYS use Secure — a stray http:// origin in
    #    ALLOWED_ORIGINS (e.g. a legacy LAN/admin host) must never silently
    #    downgrade session cookies to cleartext (SSL-strip / MITM exposure).
    # 3. Otherwise (development) auto-detect: if ANY allowed origin uses plain
    #    http://, the browser would discard Secure cookies, so disable it.
    if settings.COOKIE_SECURE is not None:
        return settings.COOKIE_SECURE
    if settings.ENVIRONMENT in ("production", "staging"):
        return True
    origins = (
        settings.ALLOWED_ORIGINS
        if isinstance(settings.ALLOWED_ORIGINS, list)
        else [settings.ALLOWED_ORIGINS]
    )
    has_http_origin = any(origin.startswith("http://") for origin in origins)
    return not has_http_origin


def _set_auth_cookies(
    response: Response,
    access_token: str,
    refresh_token: str,
) -> None:
    """Set httpOnly, Secure, SameSite auth cookies on *response*."""
    import secrets as _secrets

    use_secure = use_secure_cookies()

    response.set_cookie(
        key="access_token",
        value=access_token,
        httponly=True,
        secure=use_secure,
        samesite="strict",
        max_age=settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
        path="/",
    )
    response.set_cookie(
        key="refresh_token",
        value=refresh_token,
        httponly=True,
        secure=use_secure,
        samesite="strict",
        max_age=settings.REFRESH_TOKEN_EXPIRE_DAYS * 86400,
        path="/api/v1/auth/",  # Only sent to auth endpoints (trailing slash for path matching)
    )
    # Double-submit CSRF token (readable by JS, validated server-side)
    response.set_cookie(
        key="csrf_token",
        value=_secrets.token_urlsafe(32),
        httponly=False,  # Must be readable by JavaScript
        secure=use_secure,
        samesite="strict",
        max_age=settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
        path="/",
    )


def _clear_auth_cookies(response: Response) -> None:
    """Remove auth cookies from *response*.

    Deletes the refresh_token at both the current path and the
    trailing-slash variant so that stale cookies left by earlier
    code revisions are cleaned up.
    """
    response.delete_cookie(key="access_token", path="/")
    response.delete_cookie(key="refresh_token", path="/api/v1/auth")
    response.delete_cookie(key="refresh_token", path="/api/v1/auth/")
    response.delete_cookie(key="csrf_token", path="/")


async def refuse_at_station(
    secret: str | None = Cookie(None, alias=STATION_DEVICE_COOKIE),
    db: AsyncSession = Depends(get_db),
) -> None:
    """Refuse an ordinary sign-in from a shared station's own browser.

    It would open everything the member may see, for an ordinary session's
    length, on a screen the next person uses. A station that is turned off is
    still one; a removed one no longer knows its secret, and is not. OAuth is
    refused where it starts and where it returns, and both can be reached from
    another site, so the copy of the cookie sent here is SameSite=Lax.
    """
    if await StationService(db).for_device(secret) is not None:
        # 409 for the reason ``_require_device`` gives in stations.py.
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This is a shared station. Scan its code with your phone to sign in.",
        )


def _current_station(station: SignInStation | None) -> CurrentStation | None:
    if station is None:
        return None
    return CurrentStation(id=station.id, name=station.name, areas=list(station.areas))


async def _build_current_user_dict(
    user: User,
    db: AsyncSession,
    sign_in_provider: str | None = None,
    station: SignInStation | None = None,
) -> dict:
    """Build a CurrentUser-compatible dict for *user*.

    Shared by the login endpoint (inline in response) and GET /auth/me.
    Eagerly loads positions if not already loaded.
    """
    # Eager-load positions if the relationship wasn't already loaded
    user_result = await db.execute(
        select(User).where(User.id == user.id).options(selectinload(User.positions))
    )
    user = user_result.scalar_one()

    position_names = [pos.name for pos in user.positions]

    # The same set every request is authorized against, so the screens a
    # member is shown match what the backend will allow -- including the
    # reduced set of a suspended member who may sign in. Canonical names are
    # served (see LEGACY_PERMISSION_ALIASES): the frontend's checkPermission
    # compares this list literally, with no matcher behind it.
    all_permissions = collect_user_permissions(user)

    # HIPAA password age check
    password_expired = sign_in_provider is None and is_password_expired(user)

    # Organization timezone
    org_result = await db.execute(
        select(Organization).where(Organization.id == user.organization_id)
    )
    org = org_result.scalar_one_or_none()
    org_timezone = org.timezone if org else "America/New_York"

    # Org requires MFA and this user hasn't enrolled yet → frontend should
    # route them into setup (also enforced server-side in get_current_user).
    mfa_required = (
        bool(((org.settings or {}).get("security") or {}).get("mfa_required", False))
        if org
        else False
    )
    passkey_count = await passkey_service.usable_passkey_count(db, str(user.id))
    requirement = (
        await evaluate_mfa_requirement(db, user, mfa_required)
        if not user.mfa_enabled and passkey_count == 0
        else None
    )
    mfa_enrollment_required = bool(requirement and requirement.required)
    mfa_grace_ends_at = requirement.grace_ends_at if requirement else None

    current_user_dict: dict = CurrentUser(
        id=user.id,
        username=user.username,
        email=user.email,
        first_name=user.first_name,
        last_name=user.last_name,
        preferred_name=user.preferred_name,
        full_name=user.full_name,
        display_name=user.display_name,
        organization_id=user.organization_id,
        timezone=org_timezone,
        roles=position_names,
        positions=position_names,
        rank=user.rank,
        platoon=user.platoon,
        membership_type=user.membership_type,
        permissions=list(all_permissions),
        is_active=user.is_active,
        email_verified=user.email_verified,
        mfa_enabled=user.mfa_enabled,
        passkey_count=passkey_count,
        mfa_enrollment_required=mfa_enrollment_required,
        mfa_grace_ends_at=mfa_grace_ends_at,
        password_expired=password_expired,
        must_change_password=(
            sign_in_provider is None and bool(user.must_change_password)
        ),
        sign_in_provider=sign_in_provider,
        bottom_nav_slots=normalize_bottom_nav_slots(user.bottom_nav_slots),
        station=_current_station(station),
    ).model_dump(mode="json")
    if station is not None:
        # Anybody can read a screen left open: it is told who is signed in, not
        # how they sign in or how well their account is protected.
        current_user_dict.update(
            username="",
            email="",
            email_verified=False,
            mfa_enabled=False,
            passkey_count=0,
            sign_in_provider=None,
            mfa_enrollment_required=False,
            mfa_grace_ends_at=None,
        )
    return current_user_dict


@router.get("/branding")
async def get_login_branding(
    db: AsyncSession = Depends(get_db),
):
    """
    Get organization branding for the login page.

    Returns the organization name and logo so the login page can display
    them without requiring authentication. Returns empty values if no
    organization exists yet (pre-onboarding).

    Also carries `navigation_layout`, which the authenticated shell applies on
    first paint. It is served here, beside the name and logo, so a member does
    not watch the navigation move after login, and because it is the same kind
    of fact: how the department presents itself. It reveals nothing — whether a
    site uses a sidebar is visible to anyone who opens it — and is far less
    identifying than the organization name this endpoint already returns.
    """
    default_layout = AppearanceSettings().navigation_layout
    try:
        # Which organization an unauthenticated request belongs to is a rule,
        # not a lookup, and the installable app's icons resolve it too — see
        # branding_service.get_primary_branding.
        branding = await get_primary_branding(db)

        if branding is None:
            return {"name": None, "logo": None, "navigation_layout": default_layout}

        # settings is free-form JSON, so an absent or malformed appearance
        # block degrades to the default rather than failing the login page.
        appearance = (branding.settings or {}).get("appearance")
        layout = (appearance or {}).get("navigation_layout")
        if layout not in ("top", "left"):
            layout = default_layout

        return {
            "name": branding.name,
            "logo": branding.logo,
            "navigation_layout": layout,
        }
    except Exception:
        # Pre-onboarding or DB not ready — return empty branding gracefully
        return {"name": None, "logo": None, "navigation_layout": default_layout}


@router.get("/captcha-config")
async def get_captcha_config(response: Response):
    """Challenge-response configuration for anonymous pages.

    Anonymous by design: the pages that need it (login, forgot-password, public
    form submission) have no session yet. Everything returned here is already
    public — the site key is embedded in the widget markup the browser renders.
    The **secret** key is never included.

    Reports ``enabled: false`` when CAPTCHA is switched on but misconfigured,
    matching what the server actually enforces. A page that rendered a widget
    the server was not checking would be security theatre; one that rendered
    none while the server rejected every submission would be a dead form.

    Also asked by nginx when it serves one of those pages: the header names the
    provider's origins, which the page's Content-Security-Policy has to allow.
    """
    from app.core.captcha import (
        CAPTCHA_ORIGINS_HEADER,
        get_widget_origins,
        is_captcha_configured,
    )

    response.headers[CAPTCHA_ORIGINS_HEADER] = " ".join(get_widget_origins())
    if not is_captcha_configured():
        return {"enabled": False, "provider": None, "siteKey": None}

    return {
        "enabled": True,
        "provider": settings.CAPTCHA_PROVIDER,
        "siteKey": settings.CAPTCHA_SITE_KEY,
    }


_NO_OAUTH = {
    "googleEnabled": False,
    "microsoftEnabled": False,
    "authentikEnabled": False,
}


@router.get("/oauth-config")
async def get_oauth_config(
    db: AsyncSession = Depends(get_db),
):
    """
    Get OAuth provider configuration for the login page.

    Returns which OAuth providers are enabled so the login page
    can conditionally show Google/Microsoft sign-in buttons.
    """
    try:
        result = await db.execute(
            select(Organization.settings)
            .where(Organization.active.is_(True))
            .order_by(Organization.created_at.asc())
            .limit(1)
        )
        row = result.first()

        if not row or not row.settings:
            return dict(_NO_OAUTH)

        auth_settings = (
            row.settings.get("auth", {}) if isinstance(row.settings, dict) else {}
        )
        provider = auth_settings.get("provider", "local")

        return {
            # Only advertise a provider when the org selected it AND the server
            # is fully configured for it, so the button never 404s on click.
            "googleEnabled": provider == "google" and sso_provider_is_live("google"),
            "microsoftEnabled": provider == "microsoft"
            and sso_provider_is_live("microsoft"),
            "authentikEnabled": provider == "authentik"
            and sso_provider_is_live("authentik"),
        }
    except Exception:
        return dict(_NO_OAUTH)


# OAuth state cookie: a short-lived, httpOnly token compared against the `state`
# query param on callback (CSRF protection for the authorization-code flow).
# SameSite=Lax so it survives the top-level redirect back from Google.
_OAUTH_STATE_COOKIE = "oauth_state"
_OAUTH_STATE_PATH = "/api/v1/auth/"


def _cookies_secure() -> bool:
    """Mirror _set_auth_cookies' Secure-flag detection for the state cookie."""
    if settings.COOKIE_SECURE is not None:
        return settings.COOKIE_SECURE
    # Never downgrade to cleartext cookies in prod/staging (see _set_auth_cookies).
    if settings.ENVIRONMENT in ("production", "staging"):
        return True
    origins = (
        settings.ALLOWED_ORIGINS
        if isinstance(settings.ALLOWED_ORIGINS, list)
        else [settings.ALLOWED_ORIGINS]
    )
    return not any(str(origin).startswith("http://") for origin in origins)


def _oauth_fail_redirect(reason: str) -> RedirectResponse:
    """Redirect back to the login page with an error code, clearing state."""
    sep = "&" if "?" in settings.OAUTH_FAILURE_REDIRECT else "?"
    resp = RedirectResponse(
        url=f"{settings.OAUTH_FAILURE_REDIRECT}{sep}error={reason}",
        status_code=status.HTTP_302_FOUND,
    )
    resp.delete_cookie(_OAUTH_STATE_COOKIE, path=_OAUTH_STATE_PATH)
    return resp


def _start_oauth(authorization_url_for_state) -> RedirectResponse:
    """Generate a CSRF state, build the IdP URL with it, and set the cookie."""
    import secrets as _secrets

    state = _secrets.token_urlsafe(32)
    redirect = RedirectResponse(
        url=authorization_url_for_state(state), status_code=status.HTTP_302_FOUND
    )
    redirect.set_cookie(
        key=_OAUTH_STATE_COOKIE,
        value=state,
        max_age=600,
        httponly=True,
        secure=_cookies_secure(),
        samesite="lax",
        path=_OAUTH_STATE_PATH,
    )
    return redirect


async def _finish_oauth_login(
    db: AsyncSession,
    user: User,
    request: Request,
    provider: str,
    subject: str | None = None,
) -> RedirectResponse:
    """Issue session cookies, audit the login, and redirect into the SPA."""
    if await passkey_service.has_second_factor(db, user):
        # OAuth verifies only the primary credential.  Hand the SPA the same
        # short-lived challenge used by password login, without creating a
        # session, so application MFA cannot be bypassed through an IdP.
        await log_audit_event(
            db=db,
            event_type="oauth_mfa_challenge",
            event_category="authentication",
            severity="info",
            event_data={"provider": provider},
            user_id=str(user.id),
            username=user.username,
            ip_address=get_client_ip(request),
        )
        fragment = urlencode(
            {
                "mfa_token": create_mfa_pending_token(
                    str(user.id), provider=provider, subject=subject
                )
            }
        )
        response = RedirectResponse(
            url=f"{settings.OAUTH_SUCCESS_REDIRECT}#{fragment}",
            status_code=status.HTTP_302_FOUND,
        )
        response.delete_cookie(_OAUTH_STATE_COOKIE, path=_OAUTH_STATE_PATH)
        return response

    service = AuthService(db)
    access_token, refresh_token = await service.create_user_tokens(
        user=user,
        ip_address=get_client_ip(request),
        user_agent=request.headers.get("user-agent"),
        sign_in_provider=provider,
    )
    await log_audit_event(
        db=db,
        event_type="oauth_login",
        event_category="authentication",
        severity="info",
        event_data={"provider": provider},
        user_id=str(user.id),
        username=user.username,
        ip_address=get_client_ip(request),
    )
    response = RedirectResponse(
        url=settings.OAUTH_SUCCESS_REDIRECT, status_code=status.HTTP_302_FOUND
    )
    _set_auth_cookies(response, access_token, refresh_token)
    response.delete_cookie(_OAUTH_STATE_COOKIE, path=_OAUTH_STATE_PATH)
    return response


async def _refuse_oauth_login(
    db: AsyncSession,
    request: Request,
    provider: str,
    claims: dict,
    reason: str | None,
) -> RedirectResponse:
    """Audit a refused provider sign-in and send the browser back to sign in.

    The member is named only for the refusals that found one through a
    verified address: their status, or a different sign-in on their account. The address itself is not kept, as for a password.
    """
    reason = reason or "login_failed"
    member = None
    if reason in (*SIGN_IN_REFUSALS, "account_conflict"):
        email = claims.get("email") or claims.get("preferred_username") or ""
        found = await db.execute(
            select(User.id, User.organization_id)
            .join(Organization, Organization.id == User.organization_id)
            .where(Organization.active.is_(True))
            .where(User.deleted_at.is_(None))
            .where(User.email_hash.in_(email_fingerprints(email.strip().lower())))
        )
        member = found.first()
    await _audit_refused_sign_in(
        db,
        request,
        AuthFailure(
            reason,
            user_id=str(member.id) if member else None,
            organization_id=str(member.organization_id) if member else None,
        ),
        stage=provider,
    )
    return _oauth_fail_redirect(reason)


@router.get("/oauth/google", dependencies=[Depends(refuse_at_station)])
async def oauth_google_initiate(db: AsyncSession = Depends(get_db)):
    """
    Begin the Google OAuth flow.

    Sets a CSRF state cookie and redirects the browser to Google's consent
    screen. Returns 404 when Google login is not configured so the route does
    not leak its existence.
    """
    from app.services.oauth_service import GoogleOAuthService

    if not GoogleOAuthService.is_configured():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found")
    return _start_oauth(GoogleOAuthService.build_authorization_url)


@router.get("/oauth/google/callback", dependencies=[Depends(refuse_at_station)])
async def oauth_google_callback(
    request: Request,
    code: str | None = None,
    state: str | None = None,
    error: str | None = None,
    oauth_state_cookie: str | None = Cookie(None, alias=_OAUTH_STATE_COOKIE),
    db: AsyncSession = Depends(get_db),
):
    """
    Handle Google's redirect back: verify state, exchange the code, map the
    Google identity to an existing local user, and establish the session by
    setting the standard auth cookies, then redirect into the SPA.
    """
    from app.services.oauth_service import GoogleOAuthError, GoogleOAuthService

    if not GoogleOAuthService.is_configured():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found")

    if error:
        logger.info(f"Google OAuth returned error: {error}")
        return _oauth_fail_redirect("access_denied")

    # CSRF: the returned state must match the cookie we set at initiation.
    # Use a constant-time compare to avoid leaking the state via timing.
    if (
        not code
        or not state
        or not oauth_state_cookie
        or not text_equals(state, oauth_state_cookie)
    ):
        return _oauth_fail_redirect("invalid_state")

    service = GoogleOAuthService(db)
    try:
        idinfo = await service.exchange_code_for_idinfo(code)
        user, reason = await service.resolve_user(idinfo)
    except GoogleOAuthError as exc:
        return _oauth_fail_redirect(str(exc))
    except Exception as exc:  # noqa: BLE001 - never surface internals to the UA
        logger.error(f"Unexpected error during Google OAuth callback: {exc}")
        return _oauth_fail_redirect("server_error")

    if not user:
        return await _refuse_oauth_login(db, request, "google", idinfo, reason)

    return await _finish_oauth_login(db, user, request, "google", idinfo.get("sub"))


@router.get("/oauth/microsoft", dependencies=[Depends(refuse_at_station)])
async def oauth_microsoft_initiate(db: AsyncSession = Depends(get_db)):
    """
    Begin the Microsoft (Azure AD) OAuth flow.

    Sets a CSRF state cookie and redirects to the Microsoft consent screen.
    Returns 404 when Microsoft login is not configured.
    """
    from app.services.oauth_service import MicrosoftOAuthService

    if not MicrosoftOAuthService.is_configured():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found")
    return _start_oauth(MicrosoftOAuthService.build_authorization_url)


@router.get("/oauth/microsoft/callback", dependencies=[Depends(refuse_at_station)])
async def oauth_microsoft_callback(
    request: Request,
    code: str | None = None,
    state: str | None = None,
    error: str | None = None,
    oauth_state_cookie: str | None = Cookie(None, alias=_OAUTH_STATE_COOKIE),
    db: AsyncSession = Depends(get_db),
):
    """
    Handle Microsoft's redirect back: verify state, exchange the code, map the
    Azure AD identity to an existing local user, and establish the session.
    """
    from app.services.oauth_service import MicrosoftOAuthError, MicrosoftOAuthService

    if not MicrosoftOAuthService.is_configured():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found")

    if error:
        logger.info(f"Microsoft OAuth returned error: {error}")
        return _oauth_fail_redirect("access_denied")

    if (
        not code
        or not state
        or not oauth_state_cookie
        or not text_equals(state, oauth_state_cookie)
    ):
        return _oauth_fail_redirect("invalid_state")

    service = MicrosoftOAuthService(db)
    try:
        claims = await service.exchange_code_for_idinfo(code)
        user, reason = await service.resolve_user(claims)
    except MicrosoftOAuthError as exc:
        return _oauth_fail_redirect(str(exc))
    except Exception as exc:  # noqa: BLE001 - never surface internals to the UA
        logger.error(f"Unexpected error during Microsoft OAuth callback: {exc}")
        return _oauth_fail_redirect("server_error")

    if not user:
        return await _refuse_oauth_login(db, request, "microsoft", claims, reason)

    return await _finish_oauth_login(db, user, request, "microsoft", claims.get("sub"))


@router.get("/oauth/authentik", dependencies=[Depends(refuse_at_station)])
async def oauth_authentik_initiate(db: AsyncSession = Depends(get_db)):
    """
    Begin the Authentik (OpenID Connect) OAuth flow.

    Sets a CSRF state cookie and redirects to the Authentik consent screen.
    Returns 404 when Authentik login is not configured.
    """
    from app.services.oauth_service import AuthentikOAuthError, AuthentikOAuthService

    if not AuthentikOAuthService.is_configured():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found")
    try:
        discovery = await AuthentikOAuthService.discovery()
    except AuthentikOAuthError as exc:
        return _oauth_fail_redirect(str(exc))
    return _start_oauth(
        lambda state: AuthentikOAuthService.build_authorization_url(discovery, state)
    )


@router.get("/oauth/authentik/callback", dependencies=[Depends(refuse_at_station)])
async def oauth_authentik_callback(
    request: Request,
    code: str | None = None,
    state: str | None = None,
    error: str | None = None,
    oauth_state_cookie: str | None = Cookie(None, alias=_OAUTH_STATE_COOKIE),
    db: AsyncSession = Depends(get_db),
):
    """
    Handle Authentik's redirect back: verify state, exchange the code, map the
    Authentik identity to an existing local user, and establish the session.
    """
    from app.services.oauth_service import AuthentikOAuthError, AuthentikOAuthService

    if not AuthentikOAuthService.is_configured():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found")

    if error:
        logger.info(f"Authentik OAuth returned error: {error}")
        return _oauth_fail_redirect("access_denied")

    if (
        not code
        or not state
        or not oauth_state_cookie
        or not text_equals(state, oauth_state_cookie)
    ):
        return _oauth_fail_redirect("invalid_state")

    service = AuthentikOAuthService(db)
    try:
        claims = await service.exchange_code_for_idinfo(code)
        user, reason = await service.resolve_user(claims)
    except AuthentikOAuthError as exc:
        return _oauth_fail_redirect(str(exc))
    except Exception as exc:  # noqa: BLE001 - never surface internals to the UA
        logger.error(f"Unexpected error during Authentik OAuth callback: {exc}")
        return _oauth_fail_redirect("server_error")

    if not user:
        return await _refuse_oauth_login(db, request, "authentik", claims, reason)

    return await _finish_oauth_login(db, user, request, "authentik", claims.get("sub"))


@router.post(
    "/register",
    status_code=status.HTTP_201_CREATED,
    dependencies=[rate_limit_register(), Depends(refuse_at_station)],
)
async def register(
    user_data: UserRegister,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    """
    Register a new user account

    Creates a new user with the provided information and returns
    authentication tokens.

    Registration is disabled by default (REGISTRATION_ENABLED=false). When
    enabled, a new account is active immediately; there is no approval queue.

    Rate limited to 5 requests per minute per IP address to prevent abuse.

    The organization is looked up from the database (single-org system).
    """
    # SEC-05: Block registration unless explicitly enabled in settings
    if not settings.REGISTRATION_ENABLED:
        raise CodedHTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Self-registration is disabled. Please contact your administrator to create an account.",
            error_code=ErrorCode.AUTH_REGISTRATION_DISABLED,
        )

    auth_service = AuthService(db)

    # Look up the organization from the database
    # This is a single-org system — onboarding creates exactly one organization
    org_result = await db.execute(
        select(Organization)
        .where(Organization.active.is_(True))
        .order_by(Organization.created_at.asc())
        .limit(1)
    )
    organization = org_result.scalar_one_or_none()

    if not organization:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="No organization found. Please complete onboarding first.",
        )

    # Register user
    user, error = await auth_service.register_user(
        username=user_data.username,
        email=user_data.email,
        password=user_data.password,
        first_name=user_data.first_name,
        last_name=user_data.last_name,
        organization_id=organization.id,
        membership_number=user_data.membership_number,
        # Self-registrants choose their own password and are logged in
        # immediately, so there is no temporary password to force-change.
        must_change_password=False,
    )

    if error or user is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=error or "An unexpected error occurred",
        )

    # Create tokens
    access_token, refresh_token = await auth_service.create_user_tokens(
        user=user,
        ip_address=get_client_ip(request),
        user_agent=request.headers.get("user-agent"),
    )

    # SEC: Tokens are transported exclusively via httpOnly cookies.
    # Do not include tokens in the JSON body to prevent XSS exfiltration.
    body = {
        "token_type": "bearer",
        "expires_in": settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
    }

    response = JSONResponse(content=body)
    _set_auth_cookies(response, access_token, refresh_token)
    return response


async def _audit_sign_in(
    db: AsyncSession,
    request: Request,
    event_type: str,
    severity: str,
    event_data: dict,
    *,
    user_id: str | None,
    organization_id: str | None,
    username: str | None = None,
) -> None:
    """Write one sign-in event to the audit trail (W02-3).

    HIPAA §164.312(b) audit controls cover sign-in, and the security
    dashboard's failed-login figure counts these rows. A failure against an
    identifier that matches no account has no member and no organization,
    so it is written platform-level (both NULL) rather than guessed into a
    tenant. ``create_log_entry`` uses a savepoint and swallows its own
    errors, so a failed audit write never changes the sign-in outcome.
    """
    await log_audit_event(
        db=db,
        event_type=event_type,
        event_category=AUDIT_CATEGORY_AUTHENTICATION,
        severity=severity,
        event_data=event_data,
        user_id=user_id,
        username=username,
        organization_id=organization_id,
        ip_address=get_client_ip(request),
        user_agent=request.headers.get("user-agent"),
    )


async def _audit_refused_sign_in(
    db: AsyncSession, request: Request, failure: AuthFailure, *, stage: str
) -> None:
    """Audit a refused sign-in, and the lockout it caused, then commit.

    The caller raises next, and ``get_db`` rolls back on an exception, so
    the rows are committed here or they are lost.
    """
    await _audit_sign_in(
        db,
        request,
        AUDIT_EVENT_LOGIN_FAILED,
        "warning",
        {"reason": failure.reason, "stage": stage},
        user_id=failure.user_id,
        organization_id=failure.organization_id,
    )
    if failure.locked_now:
        await _audit_sign_in(
            db,
            request,
            AUDIT_EVENT_ACCOUNT_LOCKED,
            "warning",
            {
                "stage": stage,
                "max_attempts": settings.MAX_LOGIN_ATTEMPTS,
                "lockout_minutes": settings.ACCOUNT_LOCKOUT_DURATION_MINUTES,
            },
            user_id=failure.user_id,
            organization_id=failure.organization_id,
        )
    await db.commit()


async def _count_wrong_second_factor(
    db: AsyncSession, request: Request, user: User
) -> None:
    """Feed a wrong second factor to brute-force detection; never raises.

    The caller's own audit write commits any alert row this stages.
    """
    try:
        await security_monitor.detect_brute_force(
            db,
            ip=get_client_ip(request),
            user_id=str(user.id),
            organization_id=str(user.organization_id),
            success=False,
            second_factor=True,
        )
    except Exception:
        logger.debug("brute-force detection failed on MFA failure")


async def _json_field(request: Request, name: str) -> str | None:
    """A string field of the JSON body, or None. FastAPI has already read and
    cached the body by the time a dependency runs; a malformed one is left for
    the route's own validation to answer with a 422."""
    try:
        body = await request.json()
    except ValueError:
        return None
    value = body.get(name) if isinstance(body, dict) else None
    return value if isinstance(value, str) and value.strip() else None


async def _login_attempt_account(request: Request) -> str | None:
    """``/login``: the account is the username or email typed in.

    Counted whether or not it names a real member — a limit that only applied
    to real accounts would tell an attacker which names exist.
    """
    username = await _json_field(request, "username")
    return login_account_key(username[:254]) if username else None


async def _mfa_attempt_account(request: Request) -> str | None:
    """``/mfa/login``: the member the pending-MFA token was issued to."""
    return _signed_token_member(await _json_field(request, "temp_token"), "mfa_pending")


def _signed_token_member(token: str | None, token_type: str) -> str | None:
    """The member a signed token names, without the database.

    A token that does not decode has no account, so forged ones share the
    address's unattributed allowance rather than each getting their own.
    """
    if token is None:
        return None
    try:
        payload = decode_token(token)
    except Exception:
        return None
    if payload.get("type") != token_type or not payload.get("sub"):
        return None
    return f"user:{payload['sub']}"


async def _refresh_account(
    request: Request,
    refresh_token_cookie: str | None = Cookie(None, alias="refresh_token"),
) -> str | None:
    """``/refresh``: the member the refresh token was issued to."""
    token = refresh_token_cookie or await _json_field(request, "refresh_token")
    return _signed_token_member(token, "refresh")


async def _reset_request_account(request: Request) -> str | None:
    """``/forgot-password``: the address typed in, real or not, as for sign-in."""
    email = await _json_field(request, "email")
    return login_account_key(email[:254]) if email else None


async def _reset_link(request: Request) -> str | None:
    """The link being opened or used, as a digest: it is a credential, and this
    becomes a key in the limiter's store."""
    token = await _json_field(request, "token")
    return hash_data_sha256(token) if token else None


async def _session_account(
    current_user: User = Depends(get_current_active_user),
) -> str:
    """Signed-in routes (step-up, MFA setup/disable, recovery codes, passkey
    registration): the session's own member."""
    return f"user:{current_user.id}"


@router.post(
    "/login",
    dependencies=[
        rate_limit_login(_login_attempt_account),
        Depends(enforce_suspicious_ip),
        Depends(refuse_at_station),
    ],
)
async def login(
    credentials: UserLogin,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    """
    Authenticate a user and return tokens

    Accepts username/email and password, returns access and refresh tokens.

    Rate limited to 5 attempts a minute per account at an address, and 30 a
    minute per address (see rate_limit_login), to slow brute force without
    turning a shared station address away.
    """
    auth_service = AuthService(db)

    try:
        # Authenticate user
        user, auth_error = await auth_service.authenticate_user(
            username=credentials.username,
            password=credentials.password,
        )
    except OperationalError as exc:
        logger.error(f"Database connection error during login: {exc}")
        raise CodedHTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Service temporarily unavailable. Please try again in a few moments.",
            error_code=ErrorCode.SYS_DB_UNAVAILABLE,
        )

    login_ip = get_client_ip(request)

    if not user:
        # Feed the failed attempt to brute-force detection, which files a HIGH
        # alert when the failures form a pattern. Best-effort
        # and must never break the login response. Because the alert row is only
        # flushed (not committed) and this handler then raises (rolling back the
        # session), commit when an alert actually fired so it persists — mirroring
        # authenticate_user's failed-attempt commit.
        # When the attempted name matched a real account, attribute the alert
        # to that account and its department: without it every login-page
        # alert was stored org-less and no department's alert screen could
        # ever show it (SEC2-28-7). An unknown name still has neither.
        failure = auth_service.last_auth_failure
        try:
            alert = await security_monitor.detect_brute_force(
                db,
                ip=login_ip,
                user_id=failure.user_id if failure else None,
                organization_id=failure.organization_id if failure else None,
                success=False,
            )
            if alert is not None:
                await db.commit()
        except Exception:
            logger.debug("brute-force detection failed on login failure")
        # Count the failure toward the cross-account per-IP total. Unlike the
        # per-account lockout, this accrues no matter which username was tried,
        # so a spray across many accounts still converges on a block.
        try:
            await record_auth_failure(login_ip)
        except Exception:
            logger.debug("suspicious-IP counter update failed on login failure")
        await _audit_refused_sign_in(
            db,
            request,
            auth_service.last_auth_failure or AuthFailure("unknown"),
            stage="password",
        )
        raise CodedHTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=auth_error or "Incorrect username or password",
            error_code=ErrorCode.AUTH_INVALID_CREDENTIALS,
            headers={"WWW-Authenticate": "Bearer"},
        )

    # A current member, or a suspended one whose department allows it
    if not await may_sign_in(db, user):
        await _audit_refused_sign_in(
            db,
            request,
            AuthFailure(
                "account_inactive",
                user_id=str(user.id),
                organization_id=str(user.organization_id),
            ),
            stage="password",
        )
        raise CodedHTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=sign_in_refusal(user)[1],
            error_code=ErrorCode.AUTH_ACCOUNT_INACTIVE,
        )

    # If MFA is enabled, password alone is not enough: issue a short-lived
    # challenge token and require the second factor before any session cookie.
    #
    # The detect_brute_force(success=True) reset below is deliberately NOT
    # called on this branch. It used to fire unconditionally on a correct
    # password, before this check — which meant an attacker who already
    # holds the account's password (mfa_login's own failures are the only
    # thing gating them) could call /login again before every MFA guess and
    # wipe the tally this same detector accumulates in mfa_login on
    # success=False, so the HIGH alert threshold was never reachable in
    # practice. Same invariant `clear_auth_failures` below already enforced
    # for the separate suspicious-IP throttle — a correct password alone is
    # not "full authentication" for an MFA-enabled account, only a
    # successful mfa_login is (see its own success=True call).
    if await passkey_service.has_second_factor(db, user):
        return JSONResponse(
            content={
                "mfa_required": True,
                "mfa_token": create_mfa_pending_token(str(user.id)),
            }
        )

    # Full authentication succeeded (no second factor required): the password
    # alone completed authentication, so reset both the brute-force
    # detector's tally and the suspicious-IP counter for this IP/user now.
    # Deliberately only reached on this branch — see the comment above.
    try:
        await security_monitor.detect_brute_force(
            db, ip=login_ip, user_id=str(user.id), success=True
        )
    except Exception:
        logger.debug("brute-force counter reset failed on login success")
    try:
        await clear_auth_failures(login_ip)
    except Exception:
        logger.debug("suspicious-IP counter reset failed on login success")

    try:
        # Create tokens
        access_token, refresh_token = await auth_service.create_user_tokens(
            user=user,
            ip_address=login_ip,
            user_agent=request.headers.get("user-agent"),
        )
    except OperationalError as exc:
        logger.error(f"Database connection error during token creation: {exc}")
        raise CodedHTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Service temporarily unavailable. Please try again in a few moments.",
            error_code=ErrorCode.SYS_DB_UNAVAILABLE,
        )

    await _audit_sign_in(
        db,
        request,
        AUDIT_EVENT_LOGIN,
        "info",
        {"method": "password"},
        user_id=str(user.id),
        organization_id=str(user.organization_id),
        username=user.username,
    )

    # SEC: Tokens are transported exclusively via httpOnly cookies.
    # Do not include tokens in the JSON body to prevent XSS exfiltration.
    body: dict = {
        "token_type": "bearer",
        "expires_in": settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
    }

    # Include user data so the frontend can skip the GET /auth/me call.
    # This avoids a race condition where the access_token cookie may not
    # have been processed by the browser before the next request fires.
    try:
        body["user"] = await _build_current_user_dict(user, db)
    except Exception:
        # Non-fatal: frontend will fall back to GET /auth/me
        logger.debug("Could not include user data in login response")

    response = JSONResponse(content=body)
    _set_auth_cookies(response, access_token, refresh_token)
    return response


_MFA_ISSUER = "The Logbook"


async def _verify_and_consume_totp(db: AsyncSession, user: User, code: str) -> bool:
    """Verify a live TOTP code and record its time-step as consumed.

    Every route that checks an authenticator code — not just `/mfa/login` —
    must go through this, or a code verified here but not recorded stays
    valid at `/mfa/login` for the rest of its ~30s window. An attacker who
    already holds the account's password (a prerequisite either way) gets a
    fresh `mfa_pending` token from `/login` for free and, without this,
    could replay a code merely *observed* in use elsewhere (shoulder-surfing,
    a compromised endpoint, a phishing relay) to open an independent session
    of their own — nothing marked that time-step spent. Mutates
    `user.mfa_last_timestep` in place on a match; the caller's existing
    `db.commit()` persists it, same as every other field the caller sets in
    the same request.

    Locked (Pitfall #27): each caller loaded `user` on its own request-scoped
    AsyncSession, and consumption here was previously just an in-memory
    attribute assignment persisted by the caller's later `db.commit()` — no
    row lock, no compare-and-swap. Two concurrent requests carrying the SAME
    valid code (e.g. a phishing relay racing a captured code against both an
    attacker's `/mfa/login` and the victim's own request) could both read the
    same committed `mfa_last_timestep`, both pass the "newer than last
    consumed" check, and both commit — defeating the single-use guarantee
    this helper's own docstring claims. A locking read serializes the two:
    the second request blocks on `.with_for_update()` until the first
    commits, then must see the first's write to decide correctly.
    `populate_existing=True` is required alongside the lock, not optional —
    `expire_on_commit=False` (app/core/database.py) means the ORM object each
    caller already holds is never auto-expired, so without it the lock would
    be acquired at the SQL level while `user.mfa_last_timestep` kept reading
    the stale, pre-lock value cached in the session's identity map (same
    pattern as quorum_service.calculate_quorum, users.py's profile lock).
    """
    locked = await db.execute(
        select(User)
        .where(User.id == user.id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    locked_user = locked.scalar_one_or_none()
    if locked_user is None:
        return False

    if not locked_user.mfa_secret:
        return False

    matched_timestep = mfa_service.verify_totp_get_timestep(
        locked_user.mfa_secret, code, last_timestep=locked_user.mfa_last_timestep
    )
    if matched_timestep is None:
        return False
    locked_user.mfa_last_timestep = matched_timestep
    return True


async def _verify_and_consume_recovery_code(
    db: AsyncSession, user: User, code: str
) -> bool:
    """Verify a recovery code and remove it from the stored set (single-use).

    Same race as `_verify_and_consume_totp` above, same fix, different
    field: `mfa_login` read `user.mfa_backup_codes` off the caller's already-
    loaded (unlocked) object and wrote the filtered list back with no
    re-check against the database's current value. Two concurrent requests
    presenting the SAME recovery code (a shoulder-surfed or phished code is
    exactly as replayable as a TOTP one — arguably more so, since it has no
    30s expiry to outrun) could both find it in their own stale snapshot of
    the list, both remove it locally, and both commit — each independently
    completing a login with a code meant to work exactly once.

    A locking re-read serializes the two exactly as it does for TOTP: the
    second request blocks until the first's transaction commits, then reads
    the ALREADY-filtered list — the code is simply not there to match a
    second time. `populate_existing=True` is required for the same reason
    documented in `_verify_and_consume_totp`.
    """
    locked = await db.execute(
        select(User)
        .where(User.id == user.id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    locked_user = locked.scalar_one_or_none()
    if locked_user is None:
        return False

    codes = locked_user.mfa_backup_codes or []
    matched = mfa_service.find_matching_recovery_code(code, codes)
    if matched is None:
        return False
    locked_user.mfa_backup_codes = [c for c in codes if c != matched]
    return True


async def _pending_mfa_user(db: AsyncSession, temp_token: str) -> User | None:
    """The member a pending-MFA token was issued to, if it is still answerable.

    ``None`` for a malformed, expired or wrong-type token, and for a member who
    has since been deactivated or no longer has a second factor to answer with.
    """
    try:
        payload = decode_token(temp_token)
    except Exception:
        return None
    if payload.get("type") != "mfa_pending" or not payload.get("sub"):
        return None
    result = await db.execute(select(User).where(User.id == str(payload["sub"])))
    user = result.scalar_one_or_none()
    if user is None or not await may_sign_in(db, user):
        return None
    if not await passkey_service.has_second_factor(db, user):
        return None
    return user


@router.post(
    "/mfa/challenge",
    response_model=MFAChallengeResponse,
    dependencies=[rate_limit_passkey(), Depends(enforce_suspicious_ip)],
)
async def mfa_challenge(
    data: MFAChallengeRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    """Say which second factors can finish this sign-in, with a passkey challenge.

    Called by the second sign-in step after a password or SSO sign-in. Issuing
    a challenge proves nothing about the caller, so it is not counted toward
    the account lockout, but a bad token is counted toward the per-IP tally
    exactly as ``/mfa/login`` counts one.
    """
    user = await _pending_mfa_user(db, data.temp_token)
    if user is None:
        try:
            await record_auth_failure(get_client_ip(request))
        except Exception:
            logger.debug("suspicious-IP counter update failed on MFA challenge")
        raise CodedHTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired challenge",
            error_code=ErrorCode.AUTH_MFA_CHALLENGE_EXPIRED,
        )

    rp = passkey_service.relying_party()
    options = (
        await passkey_service.authentication_options(
            db, user, rp, passkey_service.PURPOSE_LOGIN
        )
        if rp is not None
        else None
    )
    await db.commit()
    return MFAChallengeResponse(totp=bool(user.mfa_enabled), passkey_options=options)


@router.post(
    "/mfa/login",
    dependencies=[
        rate_limit_login(_mfa_attempt_account),
        Depends(enforce_suspicious_ip),
        Depends(refuse_at_station),
    ],
)
async def mfa_login(
    data: MFALogin,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    """Complete login by verifying the MFA second factor.

    Consumes the short-lived ``mfa_token`` from the password step plus a TOTP
    ``code``, a single-use ``recovery_code`` or a ``passkey_credential``
    answering the challenge from ``/mfa/challenge``, then issues the session.
    """
    invalid = CodedHTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Invalid or expired challenge",
        error_code=ErrorCode.AUTH_MFA_CHALLENGE_EXPIRED,
    )

    async def _reject_challenge() -> CodedHTTPException:
        """Count a rejected challenge toward the per-IP tally, then raise.

        A forged or replayed ``mfa_token`` never reaches the per-account lockout
        below (there is no resolved account yet), so without this the challenge
        step would be the one unmetered door into the auth surface.
        """
        try:
            await record_auth_failure(get_client_ip(request))
        except Exception:
            logger.debug("suspicious-IP counter update failed on MFA challenge")
        return invalid

    user = await _pending_mfa_user(db, data.temp_token)
    if user is None:
        raise await _reject_challenge()

    # Locked before the lockout is read (Pitfall #27): guesses sent together
    # would otherwise all read "not locked" and each be tried, including the
    # ones that arrive after the guess that locked the account. The passkey
    # path below also counts its failures on this row, with no lock of its own.
    user = (
        await db.execute(
            select(User)
            .where(User.id == user.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if user is None:
        raise await _reject_challenge()

    from datetime import datetime, timedelta, timezone

    # Per-user brute-force protection: the second factor shares the account's
    # failed-login counter/lockout so that guessing TOTP codes is throttled and
    # eventually locks the account. Previously only the password step enforced
    # lockout, leaving MFA guessable at the per-IP rate limit alone. The locked
    # state is said plainly, unlike at the password step: only somebody who
    # passed the first step gets here, so it confirms nothing they don't know,
    # and "expired challenge" sent the member back to sign in and meet it again.
    now = datetime.now(timezone.utc)
    locked_until = user.locked_until
    if locked_until and locked_until.tzinfo is None:
        locked_until = locked_until.replace(tzinfo=timezone.utc)
    if locked_until and locked_until > now:
        # Tries made during the lockout count too, as they do for a password:
        # carrying on through it is what tells an attacker from the member.
        await _count_wrong_second_factor(db, request, user)
        await _audit_refused_sign_in(
            db,
            request,
            AuthFailure(
                AUTH_FAILURE_ACCOUNT_LOCKED,
                user_id=str(user.id),
                organization_id=str(user.organization_id),
            ),
            stage="second_factor",
        )
        minutes = max(1, math.ceil((locked_until - now).total_seconds() / 60))
        raise CodedHTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=(
                "This account is locked after too many wrong tries. Try again in "
                f"{counted(minutes, 'minute')}, or ask an administrator to unlock it."
            ),
            error_code=ErrorCode.AUTH_INVALID_CREDENTIALS,
        )

    # What the first factor was. The token is signed, and was read above.
    challenge = decode_token(data.temp_token)
    provider = challenge.get("provider")
    first_factor = provider or "password"

    verified = False
    method = None
    if data.code:
        verified = await _verify_and_consume_totp(db, user, data.code)
        method = f"{first_factor}+totp" if verified else None
    if not verified and data.recovery_code:
        verified = await _verify_and_consume_recovery_code(db, user, data.recovery_code)
        method = f"{first_factor}+recovery_code" if verified else None
    if not verified and data.passkey_credential:
        rp = passkey_service.relying_party()
        if rp is not None:
            verified = (
                await passkey_service.verify_authentication(
                    db,
                    user,
                    rp,
                    data.passkey_credential,
                    passkey_service.PURPOSE_LOGIN,
                )
                is not None
            )
        method = f"{first_factor}+passkey" if verified else None

    if not verified:
        # Count the failed second factor toward the account lockout, mirroring
        # the password-step logic in AuthService.authenticate_user.
        user.failed_login_attempts = (user.failed_login_attempts or 0) + 1
        locked_now = user.failed_login_attempts >= settings.MAX_LOGIN_ATTEMPTS
        if locked_now:
            user.locked_until = now + timedelta(
                minutes=settings.ACCOUNT_LOCKOUT_DURATION_MINUTES
            )
        await _count_wrong_second_factor(db, request, user)
        # Commits the counter above along with the audit rows.
        await _audit_refused_sign_in(
            db,
            request,
            AuthFailure(
                "invalid_second_factor",
                user_id=str(user.id),
                organization_id=str(user.organization_id),
                locked_now=locked_now,
            ),
            stage="second_factor",
        )
        try:
            await record_auth_failure(get_client_ip(request))
        except Exception:
            logger.debug("suspicious-IP counter update failed on MFA failure")
        raise CodedHTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid verification code",
            error_code=ErrorCode.AUTH_MFA_CODE_INVALID,
        )

    # Success: the TOTP branch already recorded the consumed step (replay
    # prevention) via `_verify_and_consume_totp`; the recovery-code branch
    # consumed its own single-use code above. Clear the failure counter/lock.
    user.failed_login_attempts = 0
    user.locked_until = None
    await db.commit()

    subject = challenge.get("provider_subject")
    if provider and subject:
        # Refused only if the link or the department's provider changed since
        # the provider vouched for the member.
        if await link_after_second_factor(db, user, subject, provider):
            raise invalid

    # Full authentication just completed (password + second factor), so
    # reset this account/IP's brute-force tally the same way `login` does on
    # an outright success.
    try:
        await security_monitor.detect_brute_force(
            db, ip=get_client_ip(request), user_id=str(user.id), success=True
        )
    except Exception:
        logger.debug("brute-force counter reset failed on MFA success")

    try:
        await clear_auth_failures(get_client_ip(request))
    except Exception:
        logger.debug("suspicious-IP counter reset failed on MFA success")

    access_token, refresh_token = await AuthService(db).create_user_tokens(
        user=user,
        ip_address=get_client_ip(request),
        user_agent=request.headers.get("user-agent"),
        sign_in_provider=provider,
    )
    await _audit_sign_in(
        db,
        request,
        AUDIT_EVENT_LOGIN,
        "info",
        {"method": method},
        user_id=str(user.id),
        organization_id=str(user.organization_id),
        username=user.username,
    )

    body: dict = {
        "token_type": "bearer",
        "expires_in": settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
    }
    try:
        body["user"] = await _build_current_user_dict(user, db, provider)
    except Exception:
        logger.debug("Could not include user data in mfa login response")

    response = JSONResponse(content=body)
    _set_auth_cookies(response, access_token, refresh_token)
    return response


@router.post("/mfa/setup")
async def mfa_setup(
    request: Request,
    current_user: User = Depends(get_current_active_user),
    access_token_cookie: str | None = Cookie(None, alias="access_token"),
    db: AsyncSession = Depends(get_db),
):
    """Begin TOTP enrollment: generate a secret and provisioning URI.

    MFA is not enabled until the code is confirmed via /mfa/verify-setup.
    """
    if current_user.mfa_enabled:
        raise HTTPException(status_code=400, detail="MFA is already enabled")
    # A member who already has a passkey is adding a second factor, not
    # setting up a first one: a stolen session must not be able to plant its
    # own authenticator and then use it to step up past the passkey.
    await _require_stepup_once_enrolled(db, current_user, request, access_token_cookie)

    secret = mfa_service.generate_secret()
    current_user.mfa_secret = secret
    # A stored timestep from a previous secret (disabled-then-reenrolled, or
    # an abandoned setup overwritten by this one) is meaningless against a
    # new secret — timesteps are unix-time-derived, not secret-derived — but
    # `verify_totp_get_timestep` would still reject a same-timestep code from
    # the NEW secret as a replay of the old one. Clear it whenever the secret
    # changes so `/mfa/verify-setup` can't spuriously reject a legitimate
    # first code.
    current_user.mfa_last_timestep = None
    await db.commit()

    uri = mfa_service.provisioning_uri(
        secret,
        account_name=current_user.email or current_user.username,
        issuer=_MFA_ISSUER,
    )
    return {"secret": secret, "qr_code_url": uri}


def _replay_is_current(user: User, replayed: dict) -> bool:
    """Whether a remembered recovery-code set is still the member's live set.

    A replay must never hand back codes that no longer work: if the set was
    replaced since (another regeneration) or MFA was turned off, the stored
    response is stale and the request is handled as if it carried no key.
    Codes the member has since spent are absent from the stored hashes, so the
    test is that every live hash belongs to the replayed set.
    """
    live = set(user.mfa_backup_codes or [])
    codes = replayed.get("recovery_codes")
    if not user.mfa_enabled or not live or not isinstance(codes, list):
        return False
    return live <= {mfa_service.hash_recovery_code(str(c)) for c in codes}


@router.post("/mfa/verify-setup", dependencies=[rate_limit_login(_session_account)])
async def mfa_verify_setup(
    data: MFAVerify,
    background_tasks: BackgroundTasks,
    request: Request,
    current_user: User = Depends(get_current_active_user),
    access_token_cookie: str | None = Cookie(None, alias="access_token"),
    db: AsyncSession = Depends(get_db),
    idempotency_key: Annotated[str | None, Header(alias="Idempotency-Key")] = None,
):
    """Confirm enrollment: verify a code, enable MFA, return recovery codes.

    A retry carrying the same ``Idempotency-Key`` and code gets the same codes
    back for a short window (AUTH-7). It is answered before the checks below
    because by then MFA is enabled and the authenticator code is spent.
    """
    key = validate_idempotency_key(idempotency_key)
    replayed = await recall_issued_secret(
        user_id=str(current_user.id), scope="mfa_verify_setup", key=key, body=data.code
    )
    if replayed is not None and _replay_is_current(current_user, replayed):
        return replayed
    if current_user.mfa_enabled:
        raise HTTPException(status_code=400, detail="MFA is already enabled")
    if not current_user.mfa_secret:
        raise HTTPException(status_code=400, detail="Start setup first")
    # Checked again here, after the replay above (by then a retry's account
    # has MFA on, which would wrongly demand step-up of a first enrollment):
    # this is the step that enables the factor and replaces the recovery codes.
    await _require_stepup_once_enrolled(db, current_user, request, access_token_cookie)
    if not await _verify_and_consume_totp(db, current_user, data.code):
        raise CodedHTTPException(
            status_code=400,
            detail="Invalid verification code",
            error_code=ErrorCode.AUTH_MFA_CODE_INVALID,
        )

    recovery_codes = mfa_service.generate_recovery_codes()
    current_user.mfa_enabled = True
    # Store only hashes at rest; the plaintext is shown to the user exactly once.
    current_user.mfa_backup_codes = [
        mfa_service.hash_recovery_code(c) for c in recovery_codes
    ]
    await db.commit()
    # Kept as soon as the set is committed, so a response lost to anything
    # after this point (the audit write, the notice, the network) can still
    # be recovered by a retry. Shown once otherwise.
    response = {"recovery_codes": recovery_codes}
    await remember_issued_secret(
        user_id=str(current_user.id),
        scope="mfa_verify_setup",
        key=key,
        body=data.code,
        response=response,
    )

    await log_audit_event(
        db=db,
        event_type="mfa_enabled",
        event_category="security",
        severity="INFO",
        event_data={
            "user_id": str(current_user.id),
            "organization_id": str(current_user.organization_id),
        },
        user_id=str(current_user.id),
        username=current_user.username,
        ip_address=get_client_ip(request),
        user_agent=request.headers.get("user-agent"),
    )
    await notify_security_event(
        db,
        current_user,
        subject="Two-factor authentication enabled",
        message=(
            "Two-factor authentication was just enabled on your account. "
            "If this wasn't you, contact an administrator immediately."
        ),
        background_tasks=background_tasks,
    )
    return response


@router.post("/mfa/disable", dependencies=[rate_limit_login(_session_account)])
async def mfa_disable(
    data: MFAVerify,
    request: Request,
    background_tasks: BackgroundTasks,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    """Disable MFA after verifying a current authenticator code."""
    if not current_user.mfa_enabled:
        raise HTTPException(status_code=400, detail="MFA is not enabled")
    if not await _verify_and_consume_totp(db, current_user, data.code):
        raise CodedHTTPException(
            status_code=400,
            detail="Invalid verification code",
            error_code=ErrorCode.AUTH_MFA_CODE_INVALID,
        )

    current_user.mfa_enabled = False
    current_user.mfa_secret = None
    # Recovery codes back up whichever second factor the member has; a member
    # who keeps a passkey keeps them.
    if not await passkey_service.has_passkey(db, str(current_user.id)):
        current_user.mfa_backup_codes = None
    # Clear the consumed-timestep marker along with the secret: it is
    # meaningless (and, worse, actively wrong) against whatever secret a
    # future re-enrollment installs — see the matching comment in mfa_setup.
    current_user.mfa_last_timestep = None
    await db.commit()

    await log_audit_event(
        db=db,
        event_type="mfa_disabled",
        event_category="security",
        severity="INFO",
        event_data={
            "user_id": str(current_user.id),
            "organization_id": str(current_user.organization_id),
        },
        user_id=str(current_user.id),
        username=current_user.username,
        ip_address=get_client_ip(request),
        user_agent=request.headers.get("user-agent"),
    )
    await notify_security_event(
        db,
        current_user,
        subject="Two-factor authentication disabled",
        message=(
            "Two-factor authentication was just disabled on your account. "
            "If this wasn't you, contact an administrator immediately."
        ),
        background_tasks=background_tasks,
    )
    return {"mfa_enabled": False}


async def prove_member(
    db: AsyncSession,
    request: Request,
    user: User,
    data: StepUpRequest,
    *,
    purpose: str,
    failure_event: str,
) -> str:
    """Check that the person asking is the signed-in member; return the method.

    Shared by step-up and by approving a shared station's sign-in, so both
    accept the same proof and count against the same limit. ``purpose`` is the
    passkey challenge's, so an answer given to one cannot be used for the other.
    Raises when the proof is missing, wrong, or refused by the limit; the
    caller clears the failure count once it has used the proof.
    """
    rp = passkey_service.relying_party()
    has_passkey = await passkey_service.has_passkey(db, str(user.id), rp)
    if data.passkey_credential is not None and has_passkey and rp is not None:
        method = "passkey"
    elif user.mfa_enabled:
        method = "totp"
    elif has_passkey:
        # A password alone is weaker than the factor this member enrolled, so
        # it does not open the window for them.
        method = "passkey_required"
    elif user.password_hash:
        method = "password"
    else:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                "This account signs in through a provider and has no password. "
                "Set up two-factor authentication under My Account > Security to "
                "confirm sensitive actions."
            ),
        )

    # AUTH-23: a per-account limit, reserved before the secret is checked so
    # parallel guesses cannot race past it. It never touches
    # failed_login_attempts / locked_until — see app/core/stepup_throttle.py
    # for why a session thief must not be able to lock the owner out.
    retry_after = await reserve_stepup_attempt(str(user.id))
    if retry_after:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many failed verification attempts. Please try again later.",
            headers={"Retry-After": str(retry_after)},
        )

    # The conditions repeat what chose ``method`` so the types narrow here too.
    if method == "passkey" and rp is not None and data.passkey_credential is not None:
        proven = (
            await passkey_service.verify_authentication(
                db,
                user,
                rp,
                data.passkey_credential,
                purpose,
            )
            is not None
        )
    elif method == "totp":
        proven = bool(data.code) and await _verify_and_consume_totp(
            db, user, data.code or ""
        )
    elif method == "password" and user.password_hash:
        proven = (
            bool(data.password)
            and verify_password(data.password or "", user.password_hash)[0]
        )
    else:
        method = "passkey"
        proven = False

    if not proven:
        await log_audit_event(
            db=db,
            event_type=failure_event,
            event_category="authentication",
            severity="warning",
            event_data={"method": method},
            user_id=str(user.id),
            username=user.username,
            ip_address=get_client_ip(request),
        )
        await db.commit()
        raise CodedHTTPException(
            status_code=400,
            detail="Verification failed",
            error_code=ErrorCode.AUTH_MFA_CODE_INVALID,
        )
    return method


@router.post("/step-up", dependencies=[rate_limit_login(_session_account)])
async def step_up(
    data: StepUpRequest,
    request: Request,
    current_user: User = Depends(get_current_active_user),
    access_token_cookie: str | None = Cookie(None, alias="access_token"),
    db: AsyncSession = Depends(get_db),
):
    """Re-verify the member so sensitive actions open for a short window.

    Proof is the member's second factor when they have one: a passkey answer
    to ``/step-up/passkey-options``, or an authenticator code. A member with
    no second factor proves the account password instead. One with neither a
    password nor a second factor (an SSO-only account) cannot step up and is
    told to enroll in MFA, which they must anyway once their grace period
    ends. The stamp is written to the caller's own session only.
    """
    auth_service = AuthService(db)
    token = _request_access_token(request, access_token_cookie)
    session = await auth_service.get_session_for_token(token) if token else None
    if session is None or str(session.user_id) != str(current_user.id):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No active session to verify.",
        )

    method = await prove_member(
        db,
        request,
        current_user,
        data,
        purpose=passkey_service.PURPOSE_STEPUP,
        failure_event="stepup_failed",
    )

    session.stepup_verified_at = datetime.now(timezone.utc)
    await clear_stepup_failures(str(current_user.id))
    await log_audit_event(
        db=db,
        event_type="stepup_verified",
        event_category="authentication",
        severity="info",
        event_data={"method": method},
        user_id=str(current_user.id),
        username=current_user.username,
        ip_address=get_client_ip(request),
    )
    await db.commit()
    return {"verified": True, "valid_for_minutes": settings.STEPUP_WINDOW_MINUTES}


@router.get("/mfa/status")
async def mfa_status(
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    """Return the current user's MFA enrollment status.

    ``mfa_enabled`` is the authenticator app; ``passkey_count`` the passkeys
    usable on this site. Recovery codes back up either.
    """
    return {
        "mfa_enabled": bool(current_user.mfa_enabled),
        "passkey_count": await passkey_service.usable_passkey_count(
            db, str(current_user.id)
        ),
        "recovery_codes_remaining": len(current_user.mfa_backup_codes or []),
    }


@router.post("/mfa/recovery-codes", dependencies=[rate_limit_login(_session_account)])
async def mfa_regenerate_recovery_codes(
    data: MFAVerify,
    request: Request,
    background_tasks: BackgroundTasks,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
    idempotency_key: Annotated[str | None, Header(alias="Idempotency-Key")] = None,
):
    """Regenerate the member's MFA recovery codes after verifying a code.

    The new set replaces the old one (any previously issued codes stop
    working) and is returned once. Requires a current authenticator code to
    confirm the member still controls the device. A retry carrying the same
    ``Idempotency-Key`` and code gets the same set back for a short window
    rather than failing on the spent code (AUTH-7).
    """
    key = validate_idempotency_key(idempotency_key)
    replayed = await recall_issued_secret(
        user_id=str(current_user.id),
        scope="mfa_recovery_codes",
        key=key,
        body=data.code,
    )
    if replayed is not None and _replay_is_current(current_user, replayed):
        return replayed
    if not current_user.mfa_enabled:
        raise HTTPException(status_code=400, detail="MFA is not enabled")
    if not await _verify_and_consume_totp(db, current_user, data.code):
        raise CodedHTTPException(
            status_code=400,
            detail="Invalid verification code",
            error_code=ErrorCode.AUTH_MFA_CODE_INVALID,
        )

    recovery_codes = mfa_service.generate_recovery_codes()
    # Store only hashes at rest; the plaintext is shown to the user exactly once.
    current_user.mfa_backup_codes = [
        mfa_service.hash_recovery_code(c) for c in recovery_codes
    ]
    await db.commit()
    # Kept as soon as the set is committed, so a response lost to anything
    # after this point (the audit write, the notice, the network) can still
    # be recovered by a retry. Shown once otherwise.
    response = {"recovery_codes": recovery_codes}
    await remember_issued_secret(
        user_id=str(current_user.id),
        scope="mfa_recovery_codes",
        key=key,
        body=data.code,
        response=response,
    )

    await log_audit_event(
        db=db,
        event_type="mfa_recovery_codes_regenerated",
        event_category="security",
        severity="INFO",
        event_data={
            "user_id": str(current_user.id),
            "organization_id": str(current_user.organization_id),
        },
        user_id=str(current_user.id),
        username=current_user.username,
        ip_address=get_client_ip(request),
        user_agent=request.headers.get("user-agent"),
    )
    await notify_security_event(
        db,
        current_user,
        subject="New two-factor recovery codes generated",
        message=(
            "A new set of two-factor recovery codes was generated for your "
            "account; your previous codes no longer work. If this wasn't you, "
            "contact an administrator immediately."
        ),
        background_tasks=background_tasks,
    )
    return response


@router.post("/step-up/passkey-options", dependencies=[rate_limit_passkey()])
async def step_up_passkey_options(
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    """A passkey challenge for ``/step-up``, for a member who has a passkey."""
    rp = passkey_service.relying_party()
    options = (
        await passkey_service.authentication_options(
            db, current_user, rp, passkey_service.PURPOSE_STEPUP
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


async def _org_settings(db: AsyncSession, organization_id: str) -> dict:
    row = await db.execute(
        select(Organization.settings).where(Organization.id == str(organization_id))
    )
    return row.scalar_one_or_none() or {}


def _passkey_response(passkey) -> PasskeyResponse:
    return PasskeyResponse(
        id=str(passkey.id),
        name=passkey.name,
        created_at=passkey.created_at,
        last_used_at=passkey.last_used_at,
        backed_up=bool(passkey.backed_up),
    )


async def _require_stepup_once_enrolled(
    db: AsyncSession, user: User, request: Request, cookie_token: str | None
) -> None:
    """Demand a fresh step-up from a member who already has a second factor.

    Changing someone's second factors with only their session would let a
    stolen session plant its own passkey or strip the member's. A member
    setting up their first factor has nothing stronger than the password they
    just signed in with, so, like authenticator setup, that is not gated.
    """
    if await passkey_service.has_second_factor(db, user):
        await ensure_stepup(db, _request_access_token(request, cookie_token))


@router.get("/passkeys", response_model=PasskeyListResponse)
async def list_my_passkeys(
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    """The caller's passkeys, and whether they can add one here."""
    rp = passkey_service.relying_party()
    passkeys = await passkey_service.list_passkeys(db, str(current_user.id))
    org_settings = await _org_settings(db, current_user.organization_id)
    return PasskeyListResponse(
        passkeys=[_passkey_response(p) for p in passkeys if rp and p.rp_id == rp.rp_id],
        max_passkeys=passkey_service.MAX_PASSKEYS_PER_MEMBER,
        available=rp is not None,
        allowed=passkey_service.passkeys_allowed(org_settings),
    )


@router.post("/passkeys/register-options", dependencies=[rate_limit_passkey()])
async def passkey_register_options(
    request: Request,
    current_user: User = Depends(get_current_active_user),
    access_token_cookie: str | None = Cookie(None, alias="access_token"),
    db: AsyncSession = Depends(get_db),
):
    """Options for ``navigator.credentials.create()`` to add a passkey."""
    rp = passkey_service.relying_party()
    if rp is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                "Passkeys need the site to be reached over HTTPS at its domain "
                "name. Use an authenticator app instead."
            ),
        )
    org_settings = await _org_settings(db, current_user.organization_id)
    if not passkey_service.passkeys_allowed(org_settings):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Your organization has turned off passkeys.",
        )
    await _require_stepup_once_enrolled(db, current_user, request, access_token_cookie)
    try:
        options = await passkey_service.registration_options(db, current_user, rp)
    except passkey_service.PasskeyError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    await db.commit()
    return options


@router.post(
    "/passkeys/register",
    response_model=PasskeyRegisterResponse,
    dependencies=[rate_limit_login(_session_account)],
)
async def passkey_register(
    data: PasskeyRegisterRequest,
    request: Request,
    background_tasks: BackgroundTasks,
    current_user: User = Depends(get_current_active_user),
    access_token_cookie: str | None = Cookie(None, alias="access_token"),
    db: AsyncSession = Depends(get_db),
):
    """Verify the browser's registration response and save the passkey.

    When this is the member's first second factor they get a set of recovery
    codes, shown once, so a lost phone does not lock them out.
    """
    rp = passkey_service.relying_party()
    if rp is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Passkeys are not available on this site.",
        )
    org_settings = await _org_settings(db, current_user.organization_id)
    if not passkey_service.passkeys_allowed(org_settings):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Your organization has turned off passkeys.",
        )
    first_factor = not await passkey_service.has_second_factor(db, current_user)
    if not first_factor:
        await ensure_stepup(db, _request_access_token(request, access_token_cookie))

    try:
        passkey = await passkey_service.verify_registration(
            db, current_user, rp, data.credential, data.name
        )
    except passkey_service.PasskeyError as e:
        # Commit the consumed challenge so the same response cannot be resent.
        await db.commit()
        raise HTTPException(status_code=400, detail=safe_error_detail(e))

    recovery_codes: list[str] = []
    if first_factor:
        recovery_codes = mfa_service.generate_recovery_codes()
        # Store only hashes at rest; the plaintext is shown to the user once.
        current_user.mfa_backup_codes = [
            mfa_service.hash_recovery_code(c) for c in recovery_codes
        ]
    await db.commit()

    await log_audit_event(
        db=db,
        event_type="passkey_registered",
        event_category="security",
        severity="INFO",
        event_data={
            "user_id": str(current_user.id),
            "organization_id": str(current_user.organization_id),
            "passkey_id": str(passkey.id),
            "synced": bool(passkey.backed_up),
        },
        user_id=str(current_user.id),
        username=current_user.username,
        ip_address=get_client_ip(request),
        user_agent=request.headers.get("user-agent"),
    )
    await notify_security_event(
        db,
        current_user,
        subject="A passkey was added to your account",
        message=(
            f'A passkey named "{passkey.name}" was just added to your account '
            "and can now be used for two-factor sign-in. If this wasn't you, "
            "contact an administrator immediately."
        ),
        background_tasks=background_tasks,
    )
    return PasskeyRegisterResponse(
        passkey=_passkey_response(passkey), recovery_codes=recovery_codes
    )


@router.delete("/passkeys/{passkey_id}", dependencies=[rate_limit_passkey()])
async def passkey_delete(
    passkey_id: UUID,
    request: Request,
    background_tasks: BackgroundTasks,
    current_user: User = Depends(get_current_active_user),
    access_token_cookie: str | None = Cookie(None, alias="access_token"),
    db: AsyncSession = Depends(get_db),
):
    """Remove one of the caller's passkeys. Needs a fresh step-up."""
    await ensure_stepup(db, _request_access_token(request, access_token_cookie))
    passkey = await passkey_service.get_passkey(
        db,
        passkey_id=str(passkey_id),
        user_id=str(current_user.id),
        organization_id=str(current_user.organization_id),
    )
    if passkey is None:
        raise HTTPException(status_code=404, detail="Passkey not found")
    name = passkey.name
    await db.delete(passkey)
    await db.flush()
    await _drop_orphaned_recovery_codes(db, current_user)
    await db.commit()

    await log_audit_event(
        db=db,
        event_type="passkey_removed",
        event_category="security",
        severity="INFO",
        event_data={
            "user_id": str(current_user.id),
            "organization_id": str(current_user.organization_id),
            "passkey_id": str(passkey_id),
        },
        user_id=str(current_user.id),
        username=current_user.username,
        ip_address=get_client_ip(request),
        user_agent=request.headers.get("user-agent"),
    )
    await notify_security_event(
        db,
        current_user,
        subject="A passkey was removed from your account",
        message=(
            f'The passkey named "{name}" was just removed from your account. '
            "If this wasn't you, contact an administrator immediately."
        ),
        background_tasks=background_tasks,
    )
    return {"removed": True}


async def _drop_orphaned_recovery_codes(db: AsyncSession, user: User) -> None:
    """Clear recovery codes once nothing is left for them to back up.

    Recovery codes complete a second-factor sign-in; with no second factor
    there is no such sign-in, and a set left behind would quietly come back
    into force the next time the member enrolls.
    """
    if not user.mfa_enabled and not await passkey_service.list_passkeys(
        db, str(user.id)
    ):
        user.mfa_backup_codes = None


@router.post("/passkeys/recovery-codes", dependencies=[rate_limit_passkey()])
async def passkey_regenerate_recovery_codes(
    request: Request,
    background_tasks: BackgroundTasks,
    current_user: User = Depends(get_current_active_user),
    access_token_cookie: str | None = Cookie(None, alias="access_token"),
    db: AsyncSession = Depends(get_db),
):
    """New recovery codes for a member who confirms with a passkey.

    The authenticator route (``/mfa/recovery-codes``) takes a code in its
    body; a passkey cannot be typed, so this one takes a fresh step-up, which
    a passkey can answer.
    """
    if not await passkey_service.has_passkey(db, str(current_user.id)):
        raise HTTPException(
            status_code=400, detail="You have no passkey that works on this site."
        )
    await ensure_stepup(db, _request_access_token(request, access_token_cookie))

    recovery_codes = mfa_service.generate_recovery_codes()
    current_user.mfa_backup_codes = [
        mfa_service.hash_recovery_code(c) for c in recovery_codes
    ]
    await db.commit()

    await log_audit_event(
        db=db,
        event_type="mfa_recovery_codes_regenerated",
        event_category="security",
        severity="INFO",
        event_data={
            "user_id": str(current_user.id),
            "organization_id": str(current_user.organization_id),
            "method": "passkey",
        },
        user_id=str(current_user.id),
        username=current_user.username,
        ip_address=get_client_ip(request),
        user_agent=request.headers.get("user-agent"),
    )
    await notify_security_event(
        db,
        current_user,
        subject="New two-factor recovery codes generated",
        message=(
            "A new set of two-factor recovery codes was generated for your "
            "account; your previous codes no longer work. If this wasn't you, "
            "contact an administrator immediately."
        ),
        background_tasks=background_tasks,
    )
    return {"recovery_codes": recovery_codes}


@router.get("/mfa/policy", response_model=MFAPolicy)
async def get_mfa_policy(
    current_user: User = Depends(
        require_permission("settings.manage", "organization.update_settings")
    ),
    db: AsyncSession = Depends(get_db),
):
    """Get the org-wide MFA requirement policy."""
    row = await db.execute(
        select(Organization.settings).where(
            Organization.id == current_user.organization_id
        )
    )
    org_settings = row.scalar_one_or_none() or {}
    required = bool((org_settings.get("security") or {}).get("mfa_required", False))
    return MFAPolicy(
        mfa_required=required,
        passkeys_enabled=passkey_service.passkeys_allowed(org_settings),
    )


@router.put("/mfa/policy", response_model=MFAPolicy)
async def set_mfa_policy(
    data: MFAPolicy,
    request: Request,
    current_user: User = Depends(
        require_permission("settings.manage", "organization.update_settings")
    ),
    db: AsyncSession = Depends(get_db),
    _stepup: User = Depends(require_stepup),
):
    """Set the org-wide MFA requirement. When on, un-enrolled members are
    forced into MFA setup before they can use the rest of the app."""
    # Locked: the whole settings document is written back, so one read without
    # the lock would undo a change another administrator saved meanwhile.
    org = await OrganizationService(db).get_organization(
        current_user.organization_id, for_update=True
    )
    if not org:
        raise HTTPException(status_code=404, detail="Organization not found")

    # Deep-copy the JSON column before mutating a nested key (Pitfall #12).
    new_settings = copy.deepcopy(org.settings or {})
    security = new_settings.get("security") or {}
    security["mfa_required"] = bool(data.mfa_required)
    if data.passkeys_enabled is not None:
        security["passkeys_enabled"] = bool(data.passkeys_enabled)
    new_settings["security"] = security
    org.settings = new_settings
    await db.commit()

    await log_audit_event(
        db=db,
        event_type="mfa_policy_updated",
        event_category="security",
        severity="INFO",
        event_data={
            "user_id": str(current_user.id),
            "organization_id": str(current_user.organization_id),
            "mfa_required": bool(data.mfa_required),
            "passkeys_enabled": passkey_service.passkeys_allowed(new_settings),
        },
        user_id=str(current_user.id),
        username=current_user.username,
        ip_address=get_client_ip(request),
        user_agent=request.headers.get("user-agent"),
    )
    return MFAPolicy(
        mfa_required=bool(data.mfa_required),
        passkeys_enabled=passkey_service.passkeys_allowed(new_settings),
    )


@router.post(
    "/refresh",
    response_model=dict,
    dependencies=[rate_limit_token_refresh(_refresh_account)],
)
async def refresh_token(
    token_data: TokenRefresh | None = None,
    refresh_token_cookie: str | None = Cookie(None, alias="refresh_token"),
    station_secret: Annotated[str | None, Cookie(alias=STATION_DEVICE_COOKIE)] = None,
    db: AsyncSession = Depends(get_db),
):
    """
    Refresh an access token using a refresh token.

    Accepts refresh token from httpOnly cookie (preferred) or request body.

    Implements token rotation: a new refresh token is issued on every use
    and the old one is invalidated.  Clients MUST store and use the new
    refresh_token from the response for subsequent refreshes.

    Rate limited to 10 requests a minute per member at an address, and 120 per
    address.
    """
    # Prefer cookie, fall back to body
    rt = refresh_token_cookie or (token_data.refresh_token if token_data else None)
    if not rt:
        raise CodedHTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="No refresh token provided.",
            error_code=ErrorCode.AUTH_NOT_SIGNED_IN,
        )

    auth_service = AuthService(db)

    try:
        new_access_token, new_refresh_token = await auth_service.refresh_access_token(
            rt,
            at_station=await StationService(db).for_device(station_secret) is not None,
        )
    except RefreshTokenSuperseded:
        # 409, not 401: the session is alive and the shared cookie jar already
        # holds the tokens the parallel request was issued. A 401 here would
        # send this tab to the login page for no reason.
        raise CodedHTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This session was just refreshed by another request.",
            error_code=ErrorCode.AUTH_REFRESH_SUPERSEDED,
        )
    except OperationalError:
        # SQLAlchemy exceptions can include the raw tokens as bound parameters.
        logger.error("Database connection error during token refresh")
        raise CodedHTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Service temporarily unavailable. Please try again in a few moments.",
            error_code=ErrorCode.SYS_DB_UNAVAILABLE,
        ) from None
    except SQLAlchemyError as exc:
        logger.error("Database error during token refresh: {}", type(exc).__name__)
        raise CodedHTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Internal server error",
            error_code=ErrorCode.SYS_INTERNAL_ERROR,
        ) from None

    if not new_access_token or not new_refresh_token:
        raise CodedHTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Your session has expired. Please log in again.",
            error_code=ErrorCode.AUTH_SESSION_INVALID,
            headers={"WWW-Authenticate": "Bearer"},
        )

    # SEC: Tokens are transported exclusively via httpOnly cookies.
    # Do not include tokens in the JSON body to prevent XSS exfiltration.
    body = {
        "token_type": "bearer",
        "expires_in": settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
    }

    response = JSONResponse(content=body)
    _set_auth_cookies(response, new_access_token, new_refresh_token)
    return response


@router.post("/logout")
async def logout(
    request: Request,
    automatic: bool = False,
    current_user: User = Depends(get_current_user),
    access_token_cookie: str | None = Cookie(None, alias="access_token"),
    db: AsyncSession = Depends(get_db),
):
    """
    Logout the current user

    Invalidates the current session/token and clears auth cookies.

    ``automatic`` says the browser's idle timer did it. At a shared station
    that keeps the page the member was on for when they come back; pressing
    Done forgets it.
    """
    sign_in = getattr(request.state, "sign_in", None)
    station = sign_in.station if sign_in else None
    if station is not None and not automatic:
        await forget_return_point(db, station.id, str(current_user.id))

    # Resolve token: prefer cookie, fall back to Authorization header
    token: str | None = access_token_cookie
    if not token:
        authorization = request.headers.get("authorization", "")
        try:
            _, token = authorization.split()
        except ValueError:
            token = None

    if not token:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Unable to process logout. Please clear your browser data and log in again.",
        )

    auth_service = AuthService(db)
    success = await auth_service.logout_user(token)

    if not success:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Unable to end your session. Please close your browser and log in again.",
        )

    await _audit_sign_in(
        db,
        request,
        AUDIT_EVENT_LOGOUT,
        "info",
        {},
        user_id=str(current_user.id),
        organization_id=str(current_user.organization_id),
        username=current_user.username,
    )

    response = JSONResponse(content={"message": "Successfully logged out"})
    _clear_auth_cookies(response)
    return response


@router.get("/me", response_model=CurrentUser)
async def get_current_user_info(
    request: Request,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    """
    Get current user information

    Returns the authenticated user's profile and permissions.
    """
    sign_in = getattr(request.state, "sign_in", None)
    return await _build_current_user_dict(
        current_user,
        db,
        sign_in.provider if sign_in else None,
        sign_in.station if sign_in else None,
    )


def _request_access_token(request: Request, cookie_token: str | None) -> str | None:
    """The caller's access token: the cookie first, else the bearer header."""
    if cookie_token:
        return cookie_token
    scheme, _, bearer = request.headers.get("authorization", "").partition(" ")
    return bearer if scheme.lower() == "bearer" and bearer else None


@router.get("/session-settings")
async def get_session_settings(
    request: Request,
    current_user: User = Depends(get_current_user),
    access_token_cookie: str | None = Cookie(None, alias="access_token"),
    db: AsyncSession = Depends(get_db),
):
    """
    Return HIPAA session timeout and password policy settings.

    The frontend uses this to configure its inactivity timer and
    to warn users about expiring passwords. The timeout and
    ``session_ends_at`` describe THIS session: a kiosk session reports the
    kiosk limits, but only while the member still holds the permission, the
    same rule the server enforces.

    **Authentication required** — prevents unauthenticated enumeration
    of security configuration.
    """
    auth_service = AuthService(db)
    token = _request_access_token(request, access_token_cookie)
    session = await auth_service.get_session_for_token(token) if token else None
    is_kiosk = session is not None and await auth_service.holds_kiosk_session(session)
    ends_at = session_ends_at(session, is_kiosk) if session is not None else None
    at_station = session is not None and session.station_id is not None
    idle_minutes, _ = session_limits(is_kiosk, at_station)
    sign_in = getattr(request.state, "sign_in", None)
    station = _current_station(sign_in.station if sign_in else None)
    return {
        "session_timeout_minutes": idle_minutes,
        "password_max_age_days": settings.HIPAA_MAXIMUM_PASSWORD_AGE_DAYS,
        "session_ends_at": ends_at.isoformat() if ends_at else None,
        "is_kiosk": is_kiosk,
        "kiosk_available": user_has_permission(current_user, "security.kiosk_session"),
        # Asked every few seconds at a station, so an edit reaches its screen.
        "station": station.model_dump() if station else None,
    }


async def _set_session_kiosk(
    request: Request,
    current_user: User,
    cookie_token: str | None,
    db: AsyncSession,
    enabled: bool,
) -> dict:
    auth_service = AuthService(db)
    token = _request_access_token(request, cookie_token)
    session = await auth_service.get_session_for_token(token) if token else None
    if session is None or str(session.user_id) != str(current_user.id):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No active session to update.",
        )
    session.is_kiosk = enabled
    await log_audit_event(
        db=db,
        event_type="kiosk_session_enabled" if enabled else "kiosk_session_disabled",
        event_category="authentication",
        severity="warning" if enabled else "info",
        event_data={"session_id": str(session.id)},
        user_id=str(current_user.id),
        username=current_user.username,
        ip_address=get_client_ip(request),
    )
    await db.commit()
    idle_minutes, _ = session_limits(enabled)
    ends_at = session_ends_at(session, enabled)
    return {
        "is_kiosk": enabled,
        "session_timeout_minutes": idle_minutes,
        "session_ends_at": ends_at.isoformat() if ends_at else None,
    }


@router.post("/session/kiosk")
async def enable_kiosk_session(
    request: Request,
    current_user: User = Depends(require_permission("security.kiosk_session")),
    access_token_cookie: str | None = Cookie(None, alias="access_token"),
    db: AsyncSession = Depends(get_db),
):
    """Switch the caller's own session to the longer kiosk limits.

    For a shared station tablet that must stay signed in between shifts. Acts
    only on the session making the request, never on another of the member's
    sessions, and is audited as a warning because it relaxes the sign-out
    controls (HIPAA §164.312(a)(2)(iii)).
    """
    return await _set_session_kiosk(
        request, current_user, access_token_cookie, db, True
    )


@router.delete("/session/kiosk")
async def disable_kiosk_session(
    request: Request,
    current_user: User = Depends(get_current_user),
    access_token_cookie: str | None = Cookie(None, alias="access_token"),
    db: AsyncSession = Depends(get_db),
):
    """Return the caller's own session to the standard limits.

    Needs no permission: leaving kiosk mode only tightens the session, and a
    member who lost the permission must still be able to say so.
    """
    return await _set_session_kiosk(
        request, current_user, access_token_cookie, db, False
    )


@router.post("/change-password", dependencies=[rate_limit_password_change()])
async def change_password(
    password_data: PasswordChange,
    request: Request,
    background_tasks: BackgroundTasks,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    """
    Change the current user's password

    Requires the current password for verification. Both outcomes are
    audited (HIPAA §164.312(b)); a refusal records which control refused
    it, never either password.
    """
    auth_service = AuthService(db)

    success, error = await auth_service.change_password(
        user=current_user,
        current_password=password_data.current_password,
        new_password=password_data.new_password,
    )

    member = {
        "user_id": str(current_user.id),
        "username": current_user.username,
        "organization_id": (
            str(current_user.organization_id) if current_user.organization_id else None
        ),
    }

    if not success:
        await _audit_sign_in(
            db,
            request,
            AUDIT_EVENT_PASSWORD_CHANGE_FAILED,
            "warning",
            {"reason": auth_service.last_password_change_failure or "unknown"},
            **member,
        )
        # get_db rolls back when the HTTPException below propagates, so the
        # refusal is committed here or it is lost.
        await db.commit()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=error or "Password change failed",
        )

    await _audit_sign_in(
        db,
        request,
        AUDIT_EVENT_PASSWORD_CHANGED,
        "info",
        {"sessions_revoked": True},
        **member,
    )
    await notify_security_event(
        db,
        current_user,
        subject="Your password was changed",
        message=(
            "The password on your account was just changed, and every device "
            "signed in to it has been signed out. If this wasn't you, contact "
            "an administrator immediately."
        ),
        background_tasks=background_tasks,
    )
    return {"message": "Password changed successfully"}


@router.get("/check")
async def check_authentication(
    current_user: User = Depends(get_current_user),
):
    """
    Simple endpoint to check if the user is authenticated

    Returns basic user info if authenticated, 401 if not.
    """
    return {
        "authenticated": True,
        "user_id": str(current_user.id),
        "username": current_user.username,
    }


# Worded for every address alike. A second request inside the link's half hour
# sends nothing (AuthService.create_password_reset_token), so it must not say
# that something was sent.
_RESET_REQUESTED_MESSAGE = (
    "If an account with that email exists, a reset link is on its way. If one was "
    f"already sent in the last {RESET_TOKEN_EXPIRY_MINUTES} minutes, use that link: "
    "a second one is not sent."
)


def _queue_reset_emails(
    background_tasks: BackgroundTasks,
    organization: Organization,
    user: User,
    raw_token: str,
    ip_address: str,
) -> None:
    """Email a reset link to the member, and tell the IT team it was asked for.

    The caller commits the token first. Background tasks run after the response,
    so they open their own session and capture only primitives here,
    never the request ``db`` or detached ORM objects.
    """
    from app.services.email_service import EmailService

    org_id = str(organization.id)
    org_settings = organization.settings or {}
    # Use URL fragment (#) instead of query param so the token is
    # never sent to the server in Referer headers or logged in access logs.
    reset_url = f"{settings.FRONTEND_URL}/reset-password#token={raw_token}"
    org_name = organization.name
    expiry_minutes = RESET_TOKEN_EXPIRY_MINUTES
    recipient_id = str(user.id)
    recipient_email = user.email
    recipient_first_name = user.preferred_name or user.first_name or user.username
    recipient_full_name = user.display_name or user.username
    it_team = org_settings.get("it_team", {})
    it_emails = [m["email"] for m in it_team.get("members", []) if m.get("email")]

    async def _send_reset():
        sent = False
        try:
            async for session in database_manager.get_session():
                org = (
                    await session.execute(
                        select(Organization).where(Organization.id == org_id)
                    )
                ).scalar_one_or_none()
                email_svc = EmailService(org)
                sent = await email_svc.send_password_reset_email(
                    to_email=recipient_email,
                    first_name=recipient_first_name,
                    reset_url=reset_url,
                    organization_name=org_name,
                    expiry_minutes=expiry_minutes,
                    db=session,
                    organization_id=org_id,
                )
        except Exception as e:
            logger.error(f"Failed to send password reset email: {e}")
        if sent:
            return
        try:
            async for session in database_manager.get_session():
                await AuthService(session).discard_reset_token(recipient_id, raw_token)
        except Exception as e:
            logger.error("Failed to withdraw an unsent reset link: {}", e)

    background_tasks.add_task(_send_reset)

    # Notify IT team in background
    async def _notify_it_team():
        if not it_emails:
            return
        try:
            async for session in database_manager.get_session():
                org = (
                    await session.execute(
                        select(Organization).where(Organization.id == org_id)
                    )
                ).scalar_one_or_none()
                email_svc = EmailService(org)
                await email_svc.send_it_password_reset_notification(
                    to_emails=it_emails,
                    user_email=recipient_email,
                    user_name=recipient_full_name,
                    organization_name=org_name,
                    ip_address=ip_address,
                    db=session,
                    organization_id=org_id,
                )
        except Exception as e:
            logger.error(f"Failed to send IT team notification: {e}")

    background_tasks.add_task(_notify_it_team)


@router.post(
    "/forgot-password",
    dependencies=[
        rate_limit_password_reset(_reset_request_account),
        Depends(require_captcha),
    ],
)
async def forgot_password(
    reset_request: PasswordResetRequest,
    request: Request,
    background_tasks: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
):
    """
    Request a password reset email.

    Works whatever the organization signs in with: a password stays the
    backup behind Google, Microsoft and Authentik, and this is how a member
    whose department switched to one of them creates it.

    Rate limited to prevent abuse. Always returns 200 to avoid email enumeration.
    """
    ip_address = get_client_ip(request)

    # Look up the organization (single-org system)
    org_result = await db.execute(
        select(Organization)
        .where(Organization.active.is_(True))
        .order_by(Organization.created_at.asc())
        .limit(1)
    )
    organization = org_result.scalar_one_or_none()

    if not organization:
        # No org — return generic success to avoid leaking info
        return {
            "message": _RESET_REQUESTED_MESSAGE,
            "expires_in_minutes": RESET_TOKEN_EXPIRY_MINUTES,
        }

    org_id = str(organization.id)

    # Email off is a fact about the department, not the account, so saying so
    # reveals nothing about which addresses exist. Issue no token: one nobody
    # can receive only starts the cooldown, and the member's way back is an
    # administrator's Reset Password (W03-6). Same test the send path and Add
    # Member's welcome email apply.
    from app.services.email_service import EmailService

    if not EmailService(organization).can_send:
        await log_audit_event(
            db=db,
            event_type="auth.password_reset_requested",
            event_category="auth",
            severity="INFO",
            event_data={
                # Never the address: the audit log is hash-chained and kept for
                # good. The keyed fingerprint matches repeats without being
                # readable (W03-13, owner decision 2026-11-08). No lookup runs
                # here, so whether it names a member is not known.
                "email_fingerprint": email_fingerprint(reset_request.email),
                "token_issued": False,
                "reason": "email_disabled",
                "organization_id": org_id,
            },
            # The column, not only event_data: the department's audit log
            # reads by it, and missed every reset request (W03-9).
            organization_id=org_id,
            ip_address=ip_address,
            user_agent=request.headers.get("user-agent"),
        )
        return {
            "message": "Password reset emails are turned off for this department. "
            "Ask an administrator to reset your password.",
            "email_disabled": True,
        }

    # Generate reset token
    auth_service = AuthService(db)
    user, raw_token = await auth_service.create_password_reset_token(
        email=reset_request.email,
        organization_id=org_id,
        ip_address=ip_address,
    )

    # Audit log: record every reset request regardless of outcome. A request
    # that matched a member is named by user_id; any other keeps only the
    # keyed fingerprint of what was typed, never the address (W03-13).
    issued = bool(user and raw_token)
    await log_audit_event(
        db=db,
        event_type="auth.password_reset_requested",
        event_category="auth",
        severity="INFO",
        event_data={
            **(
                {}
                if issued
                else {"email_fingerprint": email_fingerprint(reset_request.email)}
            ),
            "token_issued": issued,
            "organization_id": org_id,
        },
        organization_id=org_id,
        user_id=str(user.id) if user and raw_token else None,
        ip_address=ip_address,
        user_agent=request.headers.get("user-agent"),
    )

    if user and raw_token:
        # Background tasks run before get_db commits. Uncommitted, the emailed
        # link would not open yet, and withdrawing one that failed to send
        # would wait on this request's own lock.
        await db.commit()
        _queue_reset_emails(background_tasks, organization, user, raw_token, ip_address)

    # Always return the same message to prevent email enumeration
    # The expiry is the same for every address, so reporting it reveals nothing
    # about which accounts exist; the page used to guess it ("1 hour") and was
    # wrong by half.
    return {
        "message": _RESET_REQUESTED_MESSAGE,
        "expires_in_minutes": RESET_TOKEN_EXPIRY_MINUTES,
    }


@router.post(
    "/password-link",
    response_model=PasswordLinkResponse,
    dependencies=[rate_limit_password_reset(_session_account)],
)
async def email_password_link(
    request: Request,
    background_tasks: BackgroundTasks,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    """
    Email the signed-in member a link to set a password

    For a member who signs in through Google, Microsoft or Authentik and wants
    a backup password without knowing the one on file. The link goes only to
    the address on their own account, so holding the session is not enough to
    set a password with it.
    """
    from app.services.email_service import EmailService

    organization = (
        await db.execute(
            select(Organization).where(Organization.id == current_user.organization_id)
        )
    ).scalar_one()
    if not EmailService(organization).can_send:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Password emails are turned off for this department. "
            "Ask an administrator to set your password.",
        )

    ip_address = get_client_ip(request)
    user, raw_token = await AuthService(db).create_password_reset_token(
        email=current_user.email,
        organization_id=str(organization.id),
        ip_address=ip_address,
    )
    sent = bool(user and raw_token)
    await _audit_sign_in(
        db,
        request,
        "auth.password_reset_requested",
        "info",
        {"token_issued": sent, "source": "my_account"},
        user_id=str(current_user.id),
        username=current_user.username,
        organization_id=str(organization.id),
    )
    if user and raw_token:
        # Background tasks run before get_db commits. Uncommitted, the emailed
        # link would not open yet, and withdrawing one that failed to send
        # would wait on this request's own lock.
        await db.commit()
        _queue_reset_emails(background_tasks, organization, user, raw_token, ip_address)
    return PasswordLinkResponse(
        sent=sent, expires_in_minutes=RESET_TOKEN_EXPIRY_MINUTES
    )


@router.post(
    "/reset-password", dependencies=[rate_limit_password_reset_token(_reset_link)]
)
async def reset_password(
    reset_data: PasswordReset,
    request: Request,
    background_tasks: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
):
    """
    Reset password using a valid reset token.

    The token was sent via email from the forgot-password endpoint.
    Requires a new password that meets strength requirements (12+ chars).
    """
    ip_address = get_client_ip(request)
    auth_service = AuthService(db)

    success, error = await auth_service.reset_password_with_token(
        raw_token=reset_data.token,
        new_password=reset_data.new_password,
    )

    # Only a completed reset names the member. A refusal is written
    # platform-level: the token may never have resolved to anyone, and a
    # guessed token must not be able to write rows against an account.
    reset_user = auth_service.last_reset_user if success else None
    await log_audit_event(
        db=db,
        event_type=(
            "auth.password_reset_completed" if success else "auth.password_reset_failed"
        ),
        event_category="auth",
        severity="INFO" if success else "WARNING",
        event_data={
            "success": success,
            "error": error,
        },
        user_id=str(reset_user.id) if reset_user else None,
        username=reset_user.username if reset_user else None,
        organization_id=(
            str(reset_user.organization_id)
            if reset_user and reset_user.organization_id
            else None
        ),
        ip_address=ip_address,
        user_agent=request.headers.get("user-agent"),
    )

    if not success:
        # get_db rolls back when the HTTPException below propagates, so the
        # failure row is committed here or it is lost.
        await db.commit()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=error or "Password reset failed",
        )

    if reset_user:
        await notify_security_event(
            db,
            reset_user,
            subject="Your password was changed",
            message=(
                "The password on your account was just changed using a reset link "
                "sent to your email, and every device signed in to it has been "
                "signed out. If this wasn't you, contact an administrator "
                "immediately."
            ),
            background_tasks=background_tasks,
        )

    return {
        "message": "Password has been reset successfully. You can now log in with your new password."
    }


@router.post(
    "/validate-reset-token", dependencies=[rate_limit_password_reset_token(_reset_link)]
)
async def validate_reset_token(
    token_data: ValidateResetToken,
    db: AsyncSession = Depends(get_db),
):
    """
    Validate a password reset token (POST to avoid token in URL/logs).

    Returns only validity status; the associated email is intentionally
    omitted from the response to prevent user enumeration.
    """
    auth_service = AuthService(db)
    is_valid, email = await auth_service.validate_reset_token(token_data.token)

    if not is_valid:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This password reset link is invalid or has expired. Please request a new one from the login page.",
        )

    # Return only validity status; omit email to prevent user enumeration.
    return {"valid": True}
