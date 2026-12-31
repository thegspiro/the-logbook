"""
Authentication Service

Business logic for authentication operations.
"""

import hashlib
import html
import secrets
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import NamedTuple, Optional, Tuple
from uuid import UUID, uuid4

from jwt import InvalidTokenError
from loguru import logger
from sqlalchemy import delete, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.breached_password import check_password_not_breached
from app.core.config import settings
from app.core.constants import ROLE_MEMBER
from app.core.security import (
    burn_password_verification,
    create_access_token,
    create_refresh_token,
    decode_token,
    email_fingerprints,
    hash_data_sha256,
    hash_password,
    validate_password_strength,
    verify_password,
)
from app.models.station import Station
from app.models.user import Organization, PasswordHistory, Role
from app.models.user import Session as UserSession
from app.models.user import User, UserStatus
from app.services.email_theme import callout
from app.services.passkey_service import has_second_factor
from app.services.station_pin_service import forget_station_pin
from app.services.suspension_policy import may_sign_in
from app.utils.counted import counted
from app.utils.password_expiry import is_password_expired
from app.utils.sql_results import rows_affected


class RefreshTokenSuperseded(Exception):
    """A concurrent refresh rotated the presented token first.

    Two requests carrying the same valid refresh token — two tabs sharing one
    cookie jar is the usual way — both find the session, and only one rotation
    can win. The loser is not a replay: the token was current when it was
    read. Revoking every session for it (the replay response) logged a member
    out of every device with an audit trail claiming token theft (AUTH-21).
    The browser already holds the winner's cookies, so the loser's caller
    only needs to retry with them.
    """


RESET_TOKEN_EXPIRY_MINUTES = 30

# How long the link in a converted applicant's welcome email works. Longer than
# a reset link: nobody asked for it, so it waits on them to read their email.
SET_PASSWORD_LINK_DAYS = 7


def set_password_block_html(link: str) -> str:
    """The "set your password" card added to a welcome email."""
    return callout(
        "info",
        "Choose your password",
        f'<a href="{html.escape(link, quote=True)}">Set your password</a> before '
        f"you sign in. This link works once, for {SET_PASSWORD_LINK_DAYS} days. "
        "After that, use Forgot password on the sign-in page.",
    )


def set_password_block_text(link: str) -> str:
    return (
        "\n\nChoose your password\n"
        f"Set your password before you sign in: {link}\n"
        f"This link works once, for {SET_PASSWORD_LINK_DAYS} days. After that, "
        "use Forgot password on the sign-in page.\n"
    )


def provider_sign_in_block_html(button: str, email: str) -> str:
    """The "you don't need a password" card for a department on a provider."""
    return callout(
        "info",
        "How to sign in",
        f"On the sign-in page, choose <strong>{html.escape(button)}</strong> and "
        f"use {html.escape(email)}. You do not need a password for that: one is "
        "only a backup.",
    )


def provider_sign_in_block_text(button: str, email: str) -> str:
    return (
        "\n\nHow to sign in\n"
        f'On the sign-in page, choose "{button}" and use {email}. You do not '
        "need a password for that: one is only a backup.\n"
    )


@dataclass(frozen=True)
class AuthFailure:
    """Why the last password sign-in failed, for the audit trail (W02-3).

    Never shown to the caller, who always gets the same generic message:
    the reason exists so the audit log can tell a mistyped password from a
    locked account. ``user_id`` and ``organization_id`` are ``None`` when no
    account matched; the attempted identifier is deliberately not kept,
    since members routinely type a password into that box.
    """

    reason: str
    user_id: Optional[str] = None
    organization_id: Optional[str] = None
    # True only on the attempt that crossed the threshold and set the lock.
    locked_now: bool = False


# AuthFailure.reason values.
AUTH_FAILURE_UNKNOWN_USER = "unknown_user"
AUTH_FAILURE_NO_PASSWORD = "no_password"
AUTH_FAILURE_ACCOUNT_LOCKED = "account_locked"
AUTH_FAILURE_INVALID_PASSWORD = "invalid_password"

# AuthService.last_password_change_failure values: which control refused a
# self-service password change, for the audit trail. The member is shown the
# message instead; the password itself is never recorded.
PASSWORD_CHANGE_FAILURE_INVALID_CURRENT = "invalid_current_password"
PASSWORD_CHANGE_FAILURE_MINIMUM_AGE = "minimum_age"
PASSWORD_CHANGE_FAILURE_WEAK = "weak_password"
PASSWORD_CHANGE_FAILURE_BREACHED = "breached_password"
PASSWORD_CHANGE_FAILURE_REUSED = "password_reused"
PASSWORD_CHANGE_FAILURE_SAME_AS_CURRENT = "same_as_current"


async def _check_password_history(
    db: AsyncSession, user_id: str, new_password: str
) -> bool:
    """
    Check if the new password was used in the last N passwords.

    Returns True if the password is in the history (i.e., reuse detected).
    """
    history_count = settings.HIPAA_PASSWORD_HISTORY_COUNT
    if history_count <= 0:
        return False

    result = await db.execute(
        select(PasswordHistory)
        .where(PasswordHistory.user_id == str(user_id))
        .order_by(PasswordHistory.created_at.desc())
        .limit(history_count)
    )
    history_entries = result.scalars().all()

    for entry in history_entries:
        matched, _ = verify_password(new_password, entry.password_hash)
        if matched:
            return True
    return False


async def _save_password_to_history(db: AsyncSession, user_id: str, password_hash: str):
    """Save the current password hash to the history table."""
    entry = PasswordHistory(
        id=str(uuid4()),
        user_id=user_id,
        password_hash=password_hash,
    )
    db.add(entry)
    await db.flush()


async def _has_password_history(db: AsyncSession, user_id: str) -> bool:
    """
    Return True if the user has at least one prior password in history.

    The minimum-password-age control only guards against cycling through the
    reuse history. Before the first voluntary change there is no history to
    cycle, so applying the age gate then would only block a brand-new user
    (e.g. an admin who set their own password at onboarding) from immediately
    setting a different one.
    """
    result = await db.execute(
        select(PasswordHistory.id)
        .where(PasswordHistory.user_id == str(user_id))
        .limit(1)
    )
    return result.first() is not None


def _as_utc(value: object) -> Optional[datetime]:
    """A timestamp read from a session row, as an aware UTC datetime.

    ``None`` for anything that is not a datetime, so a check that cannot read a
    column declines to end the session instead of raising.
    """
    if not isinstance(value, datetime):
        return None
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value


def session_limits(kiosk: bool, station: bool = False) -> Tuple[int, int]:
    """``(idle_minutes, absolute_hours)`` for a standard, kiosk or station session.

    0 means the limit is off. Shared with ``GET /auth/session-settings`` so the
    browser's timer and the server's enforcement read one definition. A session
    opened at a shared station keeps the station limits whatever else it is.
    """
    if station:
        return (
            settings.SESSION_STATION_IDLE_TIMEOUT_MINUTES,
            settings.SESSION_STATION_ABSOLUTE_MAX_HOURS,
        )
    if kiosk:
        return (
            settings.SESSION_KIOSK_IDLE_TIMEOUT_MINUTES,
            settings.SESSION_KIOSK_ABSOLUTE_MAX_HOURS,
        )
    return settings.HIPAA_SESSION_TIMEOUT_MINUTES, settings.SESSION_ABSOLUTE_MAX_HOURS


def session_ends_at(session: UserSession, kiosk: bool) -> Optional[datetime]:
    """When the absolute lifetime ends, or ``None`` when that cap is off."""
    _, absolute_limit = session_limits(kiosk, session.station_id is not None)
    started = _as_utc(session.created_at)
    if absolute_limit <= 0 or started is None:
        return None
    return started + timedelta(hours=absolute_limit)


def session_end_reason(
    session: UserSession, now: datetime, kiosk: bool = False
) -> Optional[str]:
    """Why a session must end now: ``"idle"``, ``"absolute"`` or ``None``.

    Both limits are measured server-side from stamps the server wrote, so a
    client cannot lengthen either by what it sends. A limit set to 0 is off.
    ``kiosk`` selects the longer kiosk limits; the caller passes it only after
    confirming the flag is set AND the user still holds the permission.
    """
    idle_limit, absolute_limit = session_limits(kiosk, session.station_id is not None)
    last_active = _as_utc(session.last_activity)
    if (
        idle_limit > 0
        and last_active is not None
        and (now - last_active).total_seconds() / 60 > idle_limit
    ):
        return "idle"

    started = _as_utc(session.created_at)
    if (
        absolute_limit > 0
        and started is not None
        and (now - started).total_seconds() / 3600 > absolute_limit
    ):
        return "absolute"
    return None


def _refresh_claims(claims: dict, session_id: str, station_id: Optional[str]) -> dict:
    """The refresh token's claims, naming its session and any shared station.

    Both are read when the token matches no session, and the row that would
    answer is gone.
    """
    named = {**claims, "sid": session_id}
    return {**named, "station": str(station_id)} if station_id else named


class SignInStation(NamedTuple):
    """The shared station a session was opened at, as plain values."""

    id: str
    name: str
    areas: Tuple[str, ...]


class SignIn(NamedTuple):
    """The session a request authenticated with, as plain values.

    Read after the request's database session has closed, so it cannot be the
    ORM row. ``id`` outlives token renewals, which replace the token on the
    same row.
    """

    id: str
    ip_address: Optional[str]
    user_agent: Optional[str]
    # The outside provider signed in through; None for a password.
    provider: Optional[str] = None
    station: Optional[SignInStation] = None


class AuthService:
    """Service for authentication operations"""

    def __init__(self, db: AsyncSession):
        self.db = db
        # Set by authenticate_user when it refuses a sign-in.
        self.last_auth_failure: Optional[AuthFailure] = None
        # Set by get_user_from_token when it accepts a token.
        self.sign_in: Optional[SignIn] = None
        # Set by change_password when it refuses a change.
        self.last_password_change_failure: Optional[str] = None
        # Set by reset_password_with_token to the member whose password the
        # token reset, so the audit row names them.
        self.last_reset_user: Optional[User] = None

    async def holds_kiosk_session(self, session: UserSession) -> bool:
        """Whether ``session`` is a kiosk session the user may still run.

        The flag is not trusted by itself: a member whose permission was
        revoked after they enabled it drops back to the standard limits on
        the next request. Only kiosk sessions pay for the extra query.
        """
        if not session.is_kiosk:
            return False
        # Imported here: api.dependencies imports this module.
        from app.api.dependencies import user_has_permission

        result = await self.db.execute(
            select(User)
            .where(User.id == str(session.user_id))
            .where(User.deleted_at.is_(None))
            .options(selectinload(User.roles))
        )
        user = result.scalar_one_or_none()
        return user is not None and user_has_permission(user, "security.kiosk_session")

    async def station_for(self, session: UserSession) -> Optional[SignInStation]:
        """The station ``session`` was opened at, while it is switched on.

        ``None`` for a session with a ``station_id`` means it must end: the
        caller refuses it rather than treating it as an ordinary session.
        """
        result = await self.db.execute(
            select(Station.id, Station.name, Station.areas).where(
                Station.id == str(session.station_id), Station.is_active.is_(True)
            )
        )
        row = result.one_or_none()
        if row is None:
            return None
        return SignInStation(str(row.id), row.name, tuple(row.areas or ()))

    async def get_session_for_token(self, token: str) -> Optional[UserSession]:
        """The session row an access token belongs to, if any."""
        result = await self.db.execute(
            select(UserSession).where(UserSession.token == hash_data_sha256(token))
        )
        return result.scalar_one_or_none()

    async def authenticate_user(
        self, username: str, password: str
    ) -> Tuple[Optional[User], Optional[str]]:
        """
        Authenticate a user by username and password

        Args:
            username: Username or email
            password: Plain text password

        Returns:
            Tuple of (User, None) on success, or (None, error_message) on failure.
            On failure, ``self.last_auth_failure`` says why.
        """
        self.last_auth_failure = None
        # Resolve the account by credentials. This is a single-org system, so
        # the canonical organization is the oldest active one — the same rule
        # registration uses. The previous lookup scoped to
        # `select(Organization).limit(1)` which had NO ORDER BY: with more than
        # one organization row it non-deterministically scoped login to an
        # arbitrary org and rejected valid users with the generic "incorrect
        # password" (and could flip between restarts). Prefer the canonical org
        # but never let an active org mismatch hide an otherwise-valid account.
        canonical_org = (
            await self.db.execute(
                select(Organization)
                .where(Organization.active.is_(True))
                .order_by(Organization.created_at.asc())
                .limit(1)
            )
        ).scalar_one_or_none()

        candidates = (
            (
                await self.db.execute(
                    select(User)
                    .join(Organization, User.organization_id == Organization.id)
                    .where(
                        (User.username == username)
                        | User.email_hash.in_(email_fingerprints(username))
                    )
                    .where(User.deleted_at.is_(None))
                    .where(Organization.active.is_(True))
                    .order_by(User.created_at.asc())
                    .options(selectinload(User.roles))
                )
            )
            .scalars()
            .all()
        )

        user = None
        if candidates:
            if canonical_org is not None:
                user = next(
                    (
                        u
                        for u in candidates
                        if str(u.organization_id) == str(canonical_org.id)
                    ),
                    None,
                )
            # Single-org fallback: never hide a valid account in another active
            # org behind an org mismatch — use the earliest-created match.
            user = user or candidates[0]
            if len(candidates) > 1:
                logger.warning(
                    "Login identifier matched multiple accounts across "
                    "organizations; resolved deterministically. Investigate "
                    "duplicate organizations/users."
                )

        if not user:
            # SEC-02: Perform a dummy hash to prevent timing-based username
            # enumeration.  Without this, "user not found" returns in ~1ms
            # while "wrong password" takes ~100-300ms (Argon2 cost).
            burn_password_verification(password)
            logger.warning("Authentication failed for login attempt")
            self.last_auth_failure = AuthFailure(AUTH_FAILURE_UNKNOWN_USER)
            return None, "Incorrect username or password"

        if not user.password_hash:
            burn_password_verification(password)
            logger.warning("Authentication failed for login attempt")
            self.last_auth_failure = self._failure(user, AUTH_FAILURE_NO_PASSWORD)
            return None, "Incorrect username or password"

        # Check if account is locked. The default strict anti-enumeration path
        # returns the same generic response as every other credential failure.
        # Trusted, private deployments can explicitly enable the friendlier
        # account-revealing message with ACCOUNT_LOCKOUT_REVEAL=True.
        locked_until = (
            user.locked_until.replace(tzinfo=timezone.utc)
            if user.locked_until and user.locked_until.tzinfo is None
            else user.locked_until
        )
        if locked_until and locked_until > datetime.now(timezone.utc):
            logger.warning("Authentication failed: account locked - user {}", user.id)
            self.last_auth_failure = self._failure(user, AUTH_FAILURE_ACCOUNT_LOCKED)
            if settings.ACCOUNT_LOCKOUT_REVEAL:
                remaining_min = max(
                    1,
                    round(
                        (locked_until - datetime.now(timezone.utc)).total_seconds() / 60
                    ),
                )
                return None, (
                    "Account temporarily locked due to repeated failed sign-in "
                    f"attempts. Try again in about {counted(remaining_min, 'minute')}, or "
                    "reset your password."
                )
            # Strict anti-enumeration path: the locked branch returns before the
            # real Argon2 verify below, so without a dummy hash a locked (i.e.
            # existing) account would answer noticeably faster than the
            # wrong-password path and be distinguishable by timing. Equalize it.
            burn_password_verification(password)
            return None, "Incorrect username or password"

        # Verify password
        password_valid, rehashed = verify_password(password, user.password_hash)
        if not password_valid:
            # Count the failure under a row lock (Pitfall #27), the same fix
            # `_verify_and_consume_totp` and `_verify_and_consume_recovery_code`
            # carry one layer up. The tally is a read-modify-write: `user` was
            # loaded by the unlocked `candidates` query above, so N simultaneous
            # wrong-password requests all read the same committed counter, all
            # write value+1, and the account absorbs N guesses for the price of
            # one increment. Per-IP rate limiting does not cover this — lockout
            # exists precisely for the distributed case, where each source stays
            # under its own limit and only the per-account tally can see the
            # total.
            #
            # The lock is taken here, inside the failure branch, and never
            # around the Argon2 verify above: holding a user row for the
            # ~100-300ms of a hash would serialize that account's logins for
            # the duration and hand an attacker a cheaper denial of service
            # than the one this counter defends against.
            #
            # `populate_existing=True` is required, not cosmetic:
            # `expire_on_commit=False` (app/core/database.py) means the `user`
            # object this session already holds is never auto-expired, so
            # without it the lock would be taken at SQL level while
            # `failed_login_attempts` kept reading the stale pre-lock value out
            # of the identity map — the lock would be real and the count still
            # wrong.
            locked = await self.db.execute(
                select(User)
                .where(User.id == user.id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
            locked_user = locked.scalar_one_or_none()
            # Deleted between the candidate read and here; nothing to count.
            if locked_user is None:
                await self.db.rollback()
                self.last_auth_failure = AuthFailure(AUTH_FAILURE_UNKNOWN_USER)
                return None, "Incorrect username or password"

            # A lock that has run out starts the member's tries again. Left at
            # five, the count locked them for another 15 minutes on their next
            # typo. Not for a member with a second factor: wrong codes share
            # the count, and a fresh five every 15 minutes is more guesses at
            # a six-digit code than whoever holds the password should get.
            if locked_user.locked_until and not await has_second_factor(
                self.db, locked_user
            ):
                # Still locked is refused above, before the password is checked;
                # one set since then, by a try that raced this one, stands.
                if not locked_user.is_locked:
                    locked_user.failed_login_attempts = 0
                    locked_user.locked_until = None

            locked_user.failed_login_attempts = (
                locked_user.failed_login_attempts or 0
            ) + 1

            # Lock the account once the configured attempt threshold is hit.
            locked_now = (
                locked_user.failed_login_attempts >= settings.MAX_LOGIN_ATTEMPTS
            )
            if locked_now:
                locked_user.locked_until = datetime.now(timezone.utc) + timedelta(
                    minutes=settings.ACCOUNT_LOCKOUT_DURATION_MINUTES
                )
                logger.warning(f"Account locked due to failed attempts - {username}")
            self.last_auth_failure = self._failure(
                locked_user, AUTH_FAILURE_INVALID_PASSWORD, locked_now=locked_now
            )

            # Commit (not flush) so the counter persists even when the
            # caller raises HTTPException, which triggers a rollback in
            # the get_db() dependency cleanup.
            await self.db.commit()
            logger.warning("Authentication failed: invalid credentials")

            # Use a single generic message regardless of remaining attempts
            # to prevent attackers from distinguishing between valid and invalid
            # usernames based on error message variations (SEC-14).
            return None, "Incorrect username or password"

        # Transparently upgrade hash if argon2 parameters have changed
        if rehashed:
            user.password_hash = rehashed

        # Reset failed login attempts on successful login — but only when the
        # password alone completes authentication. For an MFA account the
        # counter also carries failed second-factor codes (`mfa_login` adds to
        # it), and a correct password is not full authentication: resetting
        # here let anyone holding the password guess four codes, sign in
        # again, and guess four more, so the lockout never tripped. `mfa_login`
        # clears the counter once the second factor succeeds. Same invariant as
        # `clear_auth_failures` for the suspicious-IP throttle (workflow review
        # W04).
        if not await has_second_factor(self.db, user):
            user.failed_login_attempts = 0
            user.locked_until = None
        await self.db.flush()

        # An expired password still signs in: get_current_user decides when it
        # stops being accepted (the grace period in app/utils/password_expiry).
        if is_password_expired(user):
            logger.warning(
                f"User {user.username} signed in with an expired password. "
                "Password change required."
            )

        return user, None

    @staticmethod
    def _failure(user: User, reason: str, *, locked_now: bool = False) -> AuthFailure:
        return AuthFailure(
            reason=reason,
            user_id=str(user.id),
            organization_id=(
                str(user.organization_id) if user.organization_id else None
            ),
            locked_now=locked_now,
        )

    async def create_user_tokens(
        self,
        user: User,
        ip_address: Optional[str] = None,
        user_agent: Optional[str] = None,
        station_id: Optional[str] = None,
        sign_in_provider: Optional[str] = None,
    ) -> Tuple[str, str]:
        """
        Create access and refresh tokens for a user

        Args:
            user: User object
            ip_address: Client IP address
            user_agent: Client user agent
            station_id: The shared station the member is signing in at
            sign_in_provider: The outside provider signed in through; None for
                a password

        Returns:
            Tuple of (access_token, refresh_token)
        """
        # Create token payload
        token_data = {
            "sub": str(user.id),
            "username": user.username,
            "org_id": str(user.organization_id),
        }

        # Create tokens
        session_id = str(uuid4())
        access_token = create_access_token(token_data)
        # Names its session, so a token that no longer matches one can be told
        # apart later: used already, or left over from a session that ended.
        refresh_token = create_refresh_token(
            _refresh_claims(token_data, session_id, station_id)
        )

        # Store session — use str() for id/user_id to match String(36) columns
        session = UserSession(
            id=session_id,
            user_id=str(user.id),
            token=hash_data_sha256(access_token),
            refresh_token=hash_data_sha256(refresh_token),
            ip_address=ip_address,
            user_agent=user_agent,
            station_id=station_id,
            sign_in_provider=sign_in_provider,
            expires_at=datetime.now(timezone.utc)
            + timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES),
            # Set last_activity explicitly in Python (UTC) instead of relying
            # on MySQL's server_default=func.now(), which uses the DB session
            # timezone and may differ from UTC — causing the idle timeout
            # check to see a phantom offset (e.g. 300m for UTC-5).
            last_activity=datetime.now(timezone.utc),
            # Python-side UTC for the same reason as last_activity: the absolute
            # lifetime is measured from this instant, and MySQL's now() follows
            # the DB session timezone.
            created_at=datetime.now(timezone.utc),
        )

        self.db.add(session)
        # Here rather than where a password matches: every way in (password,
        # second factor, single sign-on) ends at this session, and a password
        # alone may still be refused at the next step.
        user.last_login_at = datetime.now(timezone.utc)
        await self.db.commit()

        logger.info(f"Created session for user: {user.username}")

        return access_token, refresh_token

    async def refresh_access_token(
        self, refresh_token: str, at_station: bool = False
    ) -> Tuple[Optional[str], Optional[str]]:
        """
        Refresh an access token using a refresh token.

        Implements refresh token rotation (SEC-11): each use issues a new
        refresh token and invalidates the old one.  If a previously-used
        refresh token is replayed while its session is still open, every
        session the member has is revoked to limit the damage of token theft.
        A token whose session has already ended is only refused.

        Args:
            refresh_token: Refresh token string
            at_station: The request comes from a shared station's own browser

        Returns:
            Tuple of (new_access_token, new_refresh_token) or (None, None)
            for invalid credentials.

        Raises:
            RefreshTokenSuperseded: a concurrent request presenting the same
                token rotated it first. Nothing is revoked.
        """
        try:
            # Decode refresh token
            payload = decode_token(refresh_token)

            if payload.get("type") != "refresh":
                return None, None

            # Keep user_id as string to match the String(36) DB columns
            user_id = payload.get("sub")

            # Look up the session by refresh token
            refresh_digest = hash_data_sha256(refresh_token)
            result = await self.db.execute(
                select(UserSession).where(UserSession.refresh_token == refresh_digest)
            )
            session = result.scalar_one_or_none()

            station_id = payload.get("station")
            if at_station and not station_id:
                # An ordinary session left in a browser that has since become a
                # station would open everything the member may see. It ends here
                # and is not read as a replay, which would cost the member the
                # sessions on their own devices.
                logger.info(f"Refresh refused for user {user_id}: at a station")
                if session:
                    await self.db.delete(session)
                    await self.db.commit()
                return None, None

            session_id = payload.get("sid")
            if (
                not session
                and isinstance(session_id, str)
                and not await self._session_exists(session_id, str(user_id))
            ):
                # Signed out, timed out, or ended by a password change or an
                # administrator. A browser left open on it still tries this
                # token, and reading that as theft signed the member out
                # everywhere else, including where they had just signed in.
                # Nothing is left for the token to open.
                logger.info(f"Refresh refused for user {user_id}: the session ended")
                return None, None

            if not session and station_id:
                # A used token from a station's screen. What it could have
                # opened is the session at that station, so that is what ends,
                # and not the member's sessions on their own devices.
                await self.db.execute(
                    delete(UserSession).where(
                        UserSession.user_id == str(user_id),
                        UserSession.station_id == str(station_id),
                    )
                )
                await self.db.commit()
                return None, None

            if not session:
                # The session is open under a newer token, or the token names no
                # session. Read it as used: a replay. Never return the current
                # token pair to a caller presenting a previous token: that would
                # let a token thief take over the rotated session.
                logger.warning(
                    f"Refresh token replay detected for user {user_id}. "
                    "Revoking all sessions."
                )
                await self._revoke_all_user_sessions(str(user_id))
                # Security invariant: the account-wide revocation must survive
                # the 401 this (None, None) turns into. The request-scoped
                # session dependency rolls back on exception, and
                # _revoke_all_user_sessions only flushes — without an explicit
                # commit here the revocation would be rolled back and the
                # stolen/rotated tokens would keep working. Only SELECTs have
                # run on this session before this point, so the commit cannot
                # persist unrelated pending work.
                await self.db.commit()
                return None, None

            # A session past its idle or absolute limit cannot be renewed. This
            # is an ordinary "sign in again", not a replay: the row is found and
            # removed here, so the 401 it becomes never reaches the branch above
            # that revokes every session the member has.
            ended = session_end_reason(
                session,
                datetime.now(timezone.utc),
                kiosk=await self.holds_kiosk_session(session),
            )
            if ended:
                logger.info(
                    f"Refresh refused for user {user_id}: session {ended} limit reached"
                )
                await self.db.delete(session)
                await self.db.commit()
                return None, None

            if session.station_id and await self.station_for(session) is None:
                await self.db.delete(session)
                await self.db.commit()
                return None, None

            # Get user — require the organization to still be active, mirroring
            # the login path's Organization.active filter. Without it, members
            # of a deactivated organization keep re-issuing 7-day refresh
            # tokens forever; with it they lose access at the next refresh.
            # Failing via (None, None) keeps the error indistinguishable from
            # any other refresh failure, matching login's anti-enumeration
            # convention.
            user_result = await self.db.execute(
                select(User)
                .join(Organization, User.organization_id == Organization.id)
                .where(User.id == str(user_id))
                .where(User.deleted_at.is_(None))
                .where(Organization.active.is_(True))
            )
            user = user_result.scalar_one_or_none()

            if user is None or not await may_sign_in(self.db, user):
                return None, None

            # Create new token pair
            token_data = {
                "sub": str(user.id),
                "username": user.username,
                "org_id": str(user.organization_id),
            }

            new_access_token = create_access_token(token_data)
            new_refresh_token = create_refresh_token(
                _refresh_claims(token_data, str(session.id), session.station_id)
            )

            # Rotate and immediately invalidate the token that was just used.
            # Conditional on the token still being the one presented: InnoDB
            # re-reads the row under the UPDATE's lock, so of two concurrent
            # refreshes exactly one matches and the other affects no rows.
            # That tells a double-fire apart from a replay without locking
            # the row for the read above, on the hottest path in auth.
            now = datetime.now(timezone.utc)
            rotation = await self.db.execute(
                update(UserSession)
                .where(
                    UserSession.id == session.id,
                    UserSession.refresh_token == refresh_digest,
                )
                .values(
                    token=hash_data_sha256(new_access_token),
                    refresh_token=hash_data_sha256(new_refresh_token),
                    expires_at=now
                    + timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES),
                    # A renewal is not activity: a background poll whose access
                    # token has expired renews too, with nobody there. A
                    # person's request is retried after the renewal and stamps
                    # it then. Kept explicitly, because leaving the column out
                    # would let its onupdate=func.now() stamp it.
                    last_activity=UserSession.last_activity,
                )
                .execution_options(synchronize_session=False)
            )
            if rows_affected(rotation) == 0:
                logger.info(
                    f"Concurrent refresh for user {user_id}: the token was "
                    "rotated by a parallel request; no sessions revoked."
                )
                raise RefreshTokenSuperseded()
            await self.db.commit()

            return new_access_token, new_refresh_token

        except InvalidTokenError:
            return None, None

    async def _session_exists(self, session_id: str, user_id: str) -> bool:
        result = await self.db.execute(
            select(UserSession.id).where(
                UserSession.id == session_id, UserSession.user_id == user_id
            )
        )
        return result.scalar_one_or_none() is not None

    async def _revoke_mcp_connections(self, user_id: str) -> int:
        """End the member's Claude (MCP) OAuth connections.

        A password change or reset is how a member answers "someone may have
        my account", so it has to reach every credential the account minted,
        not only browser sessions — an MCP client's refresh token would
        otherwise keep working for up to its grant's lifetime. Flushes, does
        not commit: it rides the caller's commit with the session revocation.
        """
        from app.mcp.oauth import McpOAuthService

        return await McpOAuthService(self.db).revoke_all_for_user(
            user_id, reason="password_change"
        )

    async def _revoke_all_user_sessions(self, user_id: str) -> int:
        """
        Revoke all active sessions for a user.

        Used when refresh token replay is detected (potential theft)
        or when a user's password is changed/account is deactivated.

        Uses a single bulk DELETE to minimise lock duration on the sessions
        table.  The previous row-by-row approach held locks across multiple
        round-trips and caused InnoDB lock-wait timeouts when concurrent
        refresh requests were in flight.

        Args:
            user_id: User ID as string (matches String(36) DB column)

        Returns:
            Number of sessions revoked
        """
        result = await self.db.execute(
            delete(UserSession).where(UserSession.user_id == str(user_id))
        )
        count: int = rows_affected(result)
        if count:
            await self.db.flush()
            logger.info(f"Revoked {count} session(s) for user {user_id}")
        return count

    async def register_user(
        self,
        username: str,
        email: str,
        password: str,
        first_name: str,
        last_name: str,
        organization_id: UUID | str,
        membership_number: Optional[str] = None,
        must_change_password: bool = True,
    ) -> Tuple[Optional[User], Optional[str]]:
        """
        Register a new user

        Args:
            username: Username
            email: Email address
            password: Plain text password
            first_name: First name
            last_name: Last name
            organization_id: Organization ID
            membership_number: Optional membership number
            must_change_password: Force a password change on first use. Defaults
                to True for admin-created accounts (temporary password). Pass
                False when the user chose their own password (e.g. onboarding
                system owner, self-registration).

        Returns:
            Tuple of (User object if successful, error message if failed)
        """
        # Validate password strength
        is_valid, error_msg = validate_password_strength(password)
        if not is_valid:
            return None, error_msg

        # Complexity rules pass plenty of passwords that already sit in a breach
        # corpus, which is what credential stuffing tries first. Fails open on a
        # provider outage; disabled unless BREACHED_PASSWORD_CHECK_ENABLED.
        is_valid, error_msg = await check_password_not_breached(password)
        if not is_valid:
            return None, error_msg

        # Check if username or email already exists.
        # Use a generic error message to prevent user enumeration (SEC-13).
        _generic_conflict = (
            "Registration could not be completed with the provided credentials. "
            "Please try different credentials or contact your administrator."
        )

        result = await self.db.execute(
            select(User).where(
                User.username == username,
                User.organization_id == organization_id,
                User.deleted_at.is_(None),
            )
        )
        if result.scalar_one_or_none():
            return None, _generic_conflict

        result = await self.db.execute(
            select(User).where(
                User.email_hash.in_(email_fingerprints(email)),
                User.organization_id == organization_id,
                User.deleted_at.is_(None),
            )
        )
        if result.scalar_one_or_none():
            return None, _generic_conflict

        # Create user — use str() for id to match String(36) column
        now = datetime.now(timezone.utc)
        user = User(
            id=str(uuid4()),
            organization_id=str(organization_id),
            username=username,
            email=email,
            password_hash=hash_password(password),
            first_name=first_name,
            last_name=last_name,
            membership_number=membership_number,
            status=UserStatus.ACTIVE,
            email_verified=False,
            must_change_password=must_change_password,
            password_changed_at=now,
        )

        self.db.add(user)
        await self.db.flush()

        # Assign default "member" role for baseline permissions
        member_role_result = await self.db.execute(
            select(Role).where(
                Role.organization_id == str(organization_id),
                Role.slug == ROLE_MEMBER,
            )
        )
        member_role = member_role_result.scalar_one_or_none()
        if member_role:
            await self.db.refresh(user, ["positions"])
            user.positions.append(member_role)
            await self.db.flush()

        await self.db.refresh(user)

        logger.info(f"User registered: {username}")

        return user, None

    async def logout_user(self, token: str) -> bool:
        """
        Logout a user by invalidating their session

        Args:
            token: Access token

        Returns:
            True if successful, False otherwise
        """
        try:
            session = await self.get_session_for_token(token)

            if session:
                await self.db.delete(session)
                await self.db.flush()
                logger.info(f"User logged out: session {session.id}")
                return True

            return False

        except Exception as e:
            logger.error(f"Logout failed: {e}")
            return False

    async def change_password(
        self, user: User, current_password: str, new_password: str
    ) -> Tuple[bool, Optional[str]]:
        """
        Change user password

        Enforces HIPAA password controls:
        - Password strength validation
        - Password history (prevents reuse of last N passwords)
        - Minimum password age (prevents rapid cycling)

        Args:
            user: User object
            current_password: Current password
            new_password: New password

        Returns:
            Tuple of (success, error_message)
        """
        # Verify current password. An account with no hash (SSO-only) has no
        # current password to match, so it is refused here like a wrong one.
        self.last_password_change_failure = None
        current_hash = user.password_hash
        current_valid, _ = (
            verify_password(current_password, current_hash)
            if current_hash
            else (False, None)
        )
        if not current_hash or not current_valid:
            self.last_password_change_failure = PASSWORD_CHANGE_FAILURE_INVALID_CURRENT
            return (
                False,
                "Current password is incorrect. Please verify your existing password and try again.",
            )

        # Enforce minimum password age (prevent rapid cycling through history).
        # Skip this check when the user is required to change their password
        # (e.g. first login after admin creation, self-registration, or an admin
        # reset): the mandatory change would otherwise be blocked by the very
        # timestamp set when the temporary password was issued, locking the user
        # out of completing setup. Also skip on the first voluntary change (no
        # password history yet): the age gate only guards against cycling
        # through the reuse history, so before any history exists it would only
        # block a just-set-up admin from immediately choosing a new password.
        min_age_days = settings.HIPAA_MINIMUM_PASSWORD_AGE_DAYS
        if (
            min_age_days > 0
            and user.password_changed_at
            and not user.must_change_password
            and await _has_password_history(self.db, str(user.id))
        ):
            pwd_changed = (
                user.password_changed_at.replace(tzinfo=timezone.utc)
                if user.password_changed_at.tzinfo is None
                else user.password_changed_at
            )
            age = (datetime.now(timezone.utc) - pwd_changed).days
            if age < min_age_days:
                self.last_password_change_failure = PASSWORD_CHANGE_FAILURE_MINIMUM_AGE
                return False, (
                    f"Password was changed recently. You must wait at least "
                    f"{counted(min_age_days, 'day')} before changing your password again."
                )

        # Validate new password strength
        is_valid, error_msg = validate_password_strength(new_password)
        if not is_valid:
            self.last_password_change_failure = PASSWORD_CHANGE_FAILURE_WEAK
            return False, error_msg

        is_valid, error_msg = await check_password_not_breached(new_password)
        if not is_valid:
            self.last_password_change_failure = PASSWORD_CHANGE_FAILURE_BREACHED
            return False, error_msg

        # Check password history (HIPAA §164.312(d))
        if await _check_password_history(self.db, str(user.id), new_password):
            self.last_password_change_failure = PASSWORD_CHANGE_FAILURE_REUSED
            return False, (
                f"This password was used recently. You cannot reuse any of your "
                f"last {settings.HIPAA_PASSWORD_HISTORY_COUNT} passwords."
            )

        # Also check against current password
        same_as_current, _ = verify_password(new_password, current_hash)
        if same_as_current:
            self.last_password_change_failure = PASSWORD_CHANGE_FAILURE_SAME_AS_CURRENT
            return False, "New password must be different from your current password."

        # Save current password to history before changing
        await _save_password_to_history(self.db, str(user.id), current_hash)

        # Update password. A reset link still sitting in an inbox is for the
        # password being replaced, so it ends here too.
        user.password_hash = hash_password(new_password)
        user.password_changed_at = datetime.now(timezone.utc)
        user.password_expiry_notified_at = None
        user.must_change_password = False
        user.password_reset_token = None
        user.password_reset_expires_at = None
        user.failed_login_attempts = 0
        user.locked_until = None

        # Revoke all existing sessions — forces re-login with new password
        # and invalidates any stolen tokens
        revoked = await self._revoke_all_user_sessions(str(user.id))
        await self._revoke_mcp_connections(str(user.id))
        # A PIN somebody else set would open a station with the member's card.
        await forget_station_pin(self.db, str(user.id))

        await self.db.commit()

        logger.info(
            f"Password changed for user: {user.username}, revoked {revoked} sessions"
        )

        return True, None

    async def get_user_from_token(
        self, token: str, touch_activity: bool = True, station_touch: bool = False
    ) -> Optional[User]:
        """
        Get user from access token with server-side session validation.

        Verifies that:
        1. The JWT is valid and not expired
        2. A matching session exists in the database (not logged out)
        3. The session has not expired
        4. The account may hold a session (``may_sign_in`` — active, or
           suspended with the department's sign-in switch on) and not deleted

        Args:
            token: Access token
            touch_activity: Whether this request shows that somebody is there
            station_touch: Whether it reports a touch of the screen, the only
                activity that counts at a shared station

        Returns:
            User object if token is valid and session exists, None otherwise
        """
        try:
            payload = decode_token(token)

            if payload.get("type") != "access":
                return None

            user_id = payload.get("sub")

            # SEC-03: Verify the token has an active session in the database.
            # This ensures logged-out or revoked tokens are rejected immediately.
            # Query by token alone (unique index) to avoid type-mismatch issues
            # between Python UUID objects and MySQL VARCHAR columns.
            session = await self.get_session_for_token(token)

            if not session:
                logger.warning(
                    f"Token rejected: no matching session (user_id={user_id})"
                )
                return None

            # Verify the session belongs to the claimed user
            if str(session.user_id) != str(user_id):
                logger.debug("Token rejected: session user_id mismatch")
                return None

            session_expires = (
                session.expires_at.replace(tzinfo=timezone.utc)
                if session.expires_at and session.expires_at.tzinfo is None
                else session.expires_at
            )
            if session_expires and session_expires < datetime.now(timezone.utc):
                logger.debug("Token rejected: session expired")
                return None

            # HIPAA §164.312(a)(2)(iii): server-side automatic logoff, plus an
            # absolute lifetime. The row is rejected but NOT deleted here: the
            # browser's next move is a refresh with this session's refresh
            # token, and refresh needs to find the row to answer "sign in
            # again". Deleting it made that refresh look like a replayed token
            # and revoked every other session the member had.
            ended = session_end_reason(
                session,
                datetime.now(timezone.utc),
                kiosk=await self.holds_kiosk_session(session),
            )
            if ended:
                logger.info(f"Session {ended} limit reached; token rejected")
                return None

            station = None
            if session.station_id:
                station = await self.station_for(session)
                if station is None:
                    logger.info("Token rejected: the station is switched off")
                    return None

            if touch_activity and (station_touch or not session.station_id):
                session.last_activity = datetime.now(timezone.utc)
                await self.db.flush()

            result = await self.db.execute(
                select(User)
                .where(User.id == str(user_id))
                .where(User.deleted_at.is_(None))
                .options(selectinload(User.roles))
            )
            user = result.scalar_one_or_none()

            if not await may_sign_in(self.db, user):
                return None
            self.sign_in = SignIn(
                str(session.id),
                session.ip_address,
                session.user_agent,
                session.sign_in_provider,
                station,
            )
            return user

        except Exception as e:
            from app.utils.db_retry import is_transient_db_error

            if is_transient_db_error(e):
                # Let transient DB errors propagate so callers can retry
                # or return 503 instead of a misleading 401.
                logger.warning(f"Token validation hit transient DB error: {e}")
                raise
            logger.error(f"Token validation failed: {e}")
            return None

    async def create_password_reset_token(
        self,
        email: str,
        organization_id: str,
        ip_address: Optional[str] = None,
    ) -> Tuple[Optional[User], Optional[str]]:
        """
        Generate a password reset token for a user identified by email.

        The raw token is returned for inclusion in the reset email.
        A SHA-256 hash of the token is stored in the database for verification.

        Enforces a cooldown: if a valid (non-expired) token already exists,
        a new one will not be generated.

        Returns:
            Tuple of (user, raw_token) if user found and token created,
            (None, None) otherwise.
        """
        result = await self.db.execute(
            select(User).where(
                User.email_hash.in_(email_fingerprints(email)),
                User.organization_id == organization_id,
                User.deleted_at.is_(None),
            )
        )
        user = result.scalar_one_or_none()

        if not user:
            return None, None

        if not user.password_hash and not user.oauth_provider:
            # Neither a password nor a provider sign-in: a record imported from
            # old history, which nobody has ever signed in to. A member linked
            # to a provider may set a first password this way.
            return None, None

        # Cooldown: reject if an active (non-expired) reset token already
        # exists. A welcome email's link lasts for days and is not one: a new
        # member who lost that email must be able to ask for a fresh link.
        reset_expires = (
            user.password_reset_expires_at.replace(tzinfo=timezone.utc)
            if user.password_reset_expires_at
            and user.password_reset_expires_at.tzinfo is None
            else user.password_reset_expires_at
        )
        if (
            user.password_reset_token
            and reset_expires
            and timedelta(0)
            < reset_expires - datetime.now(timezone.utc)
            <= timedelta(minutes=RESET_TOKEN_EXPIRY_MINUTES)
        ):
            logger.warning(
                f"Password reset requested while active token exists "
                f"(ip={ip_address})"
            )
            return None, None

        # Generate secure token and store its hash
        raw_token = secrets.token_urlsafe(48)
        token_hash = hashlib.sha256(raw_token.encode()).hexdigest()

        user.password_reset_token = token_hash
        user.password_reset_expires_at = datetime.now(timezone.utc) + timedelta(
            minutes=RESET_TOKEN_EXPIRY_MINUTES
        )

        await self.db.flush()
        logger.info(f"Password reset token created (ip={ip_address})")

        return user, raw_token

    async def create_set_password_token(
        self, user_id: str, organization_id: str
    ) -> Optional[str]:
        """A single-use link token for a new member to choose their password.

        Stored exactly as a reset token is, so the reset page and its checks
        accept it. Flushes; the caller commits before emailing the link.
        """
        user = (
            await self.db.execute(
                select(User)
                .where(
                    User.id == str(user_id),
                    User.organization_id == str(organization_id),
                    User.deleted_at.is_(None),
                )
                .with_for_update()
            )
        ).scalar_one_or_none()
        if user is None:
            return None
        raw_token = secrets.token_urlsafe(48)
        user.password_reset_token = hashlib.sha256(raw_token.encode()).hexdigest()
        user.password_reset_expires_at = datetime.now(timezone.utc) + timedelta(
            days=SET_PASSWORD_LINK_DAYS
        )
        await self.db.flush()
        return raw_token

    async def discard_reset_token(self, user_id: str, raw_token: str) -> None:
        """Withdraw a reset link that never reached the member.

        An outstanding link refuses another for its whole half hour, which is
        right only when the member has it. Matched on the token, so a newer
        link is left alone.
        """
        token_hash = hashlib.sha256(raw_token.encode()).hexdigest()
        await self.db.execute(
            update(User)
            .where(User.id == user_id, User.password_reset_token == token_hash)
            .values(password_reset_token=None, password_reset_expires_at=None)
        )

    async def validate_reset_token(
        self,
        raw_token: str,
    ) -> Tuple[bool, Optional[str]]:
        """
        Validate a password reset token without consuming it.

        Returns:
            Tuple of (is_valid, user_email_or_none)
        """
        # SEC-01: Validate token format/length before hashing to prevent
        # DoS via extremely long strings (SHA-256 still processes them).
        if not raw_token or len(raw_token) > 256:
            return False, None

        token_hash = hashlib.sha256(raw_token.encode()).hexdigest()

        result = await self.db.execute(
            select(User).where(
                User.password_reset_token == token_hash,
                User.deleted_at.is_(None),
            )
        )
        user = result.scalar_one_or_none()

        if not user:
            return False, None

        reset_exp = user.password_reset_expires_at
        if reset_exp and reset_exp.tzinfo is None:
            reset_exp = reset_exp.replace(tzinfo=timezone.utc)
        if not reset_exp or reset_exp < datetime.now(timezone.utc):
            return False, None

        return True, user.email

    async def reset_password_with_token(
        self,
        raw_token: str,
        new_password: str,
    ) -> Tuple[bool, Optional[str]]:
        """
        Reset a user's password using a valid reset token.

        On success ``last_reset_user`` holds the member whose password was
        reset; it stays ``None`` on every refusal.

        Returns:
            Tuple of (success, error_message)
        """
        self.last_reset_user = None
        # SEC-01: Validate token format/length before hashing
        if not raw_token or len(raw_token) > 256:
            return (
                False,
                "This password reset link is invalid or has already been used. Please request a new reset link from the login page.",
            )

        token_hash = hashlib.sha256(raw_token.encode()).hexdigest()

        invalid_link = (
            False,
            "This password reset link is invalid or has already been used. Please request a new reset link from the login page.",
        )
        result = await self.db.execute(
            select(User).where(
                User.password_reset_token == token_hash,
                User.deleted_at.is_(None),
            )
        )
        user = result.scalar_one_or_none()

        if not user:
            return invalid_link

        # The link is single-use, and two submissions of it at once (a
        # double-click, a retry, or a leaked link racing its owner) must not both
        # find the token live. The row is locked and re-read by primary key, as
        # _verify_and_consume_totp does, and not by the token: locking through the
        # non-unique password_reset_token index takes gap locks, and the winner's
        # UPDATE then needs to insert into that gap behind the loser's waiting
        # lock, so the pair deadlock (error 1213) instead of one getting the
        # "already used" answer. populate_existing makes the re-read see what the
        # winner committed rather than the row loaded above.
        locked = await self.db.execute(
            select(User)
            .where(User.id == user.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        user = locked.scalar_one()
        if user.password_reset_token != token_hash or user.deleted_at is not None:
            return invalid_link

        reset_exp = user.password_reset_expires_at
        if reset_exp and reset_exp.tzinfo is None:
            reset_exp = reset_exp.replace(tzinfo=timezone.utc)
        if not reset_exp or reset_exp < datetime.now(timezone.utc):
            # Clear expired token
            user.password_reset_token = None
            user.password_reset_expires_at = None
            await self.db.flush()
            return (
                False,
                "This password reset link has expired. Please request a new one from the login page.",
            )

        # Validate new password strength
        is_valid, error_msg = validate_password_strength(new_password)
        if not is_valid:
            return False, error_msg

        is_valid, error_msg = await check_password_not_breached(new_password)
        if not is_valid:
            return False, error_msg

        # Check password history
        if await _check_password_history(self.db, str(user.id), new_password):
            return False, (
                f"This password was used recently. You cannot reuse any of your "
                f"last {settings.HIPAA_PASSWORD_HISTORY_COUNT} passwords."
            )

        # The history holds only earlier passwords, so the current one is
        # compared separately, as change_password does.
        if user.password_hash and verify_password(new_password, user.password_hash)[0]:
            return False, "New password must be different from your current password."

        # Save current password to history before changing
        if user.password_hash:
            await _save_password_to_history(self.db, str(user.id), user.password_hash)

        # Set new password and clear token
        user.password_hash = hash_password(new_password)
        user.password_changed_at = datetime.now(timezone.utc)
        user.password_expiry_notified_at = None
        user.must_change_password = False
        user.password_reset_token = None
        user.password_reset_expires_at = None
        user.failed_login_attempts = 0
        user.locked_until = None

        # Revoke all existing sessions — forces re-login with new password
        # and invalidates any stolen tokens that triggered the reset
        await self._revoke_all_user_sessions(str(user.id))
        await self._revoke_mcp_connections(str(user.id))
        # A PIN somebody else set would open a station with the member's card.
        await forget_station_pin(self.db, str(user.id))

        await self.db.commit()
        logger.info("Password successfully reset via token")
        self.last_reset_user = user

        return True, None
