"""A member is told once that MFA is now required for their access.

The first request after a member became privileged without MFA started their
grace clock and sent the notice inside the request's own transaction, before it
committed. Two ways that told them twice:

* the request failed after the start: the stamp and the in-app notice rolled
  back, the email had already gone, and the next request found no clock and
  sent another;
* the SPA's burst of requests at load each read an unstarted clock, and each
  started it and sent the email.

The start is now a conditional transition committed on its own session, and only
the request whose update changed the row records the notice and sends it.

REAL, independently committing sessions: the savepoint-based ``db_session``
fixture never commits, so it cannot show a rollback losing a stamp or two
transactions racing. Everything created is removed explicitly.
"""

import asyncio
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any
from unittest.mock import AsyncMock, patch

import pytest
from sqlalchemy import func, select, text
from sqlalchemy.orm import selectinload
from starlette.requests import Request

from app.api import dependencies as deps
from app.core.config import settings
from app.core.database import database_manager
from app.core.error_codes import CodedHTTPException
from app.models.notification import NotificationLog
from app.models.user import Organization, Position, User, user_positions
from app.services.auth_service import AuthService
from app.services.email_service import EmailService
from app.services.mfa_policy import grace_ends_at
from tests.clock_support import reread_each_test

pytestmark = pytest.mark.integration

NOTICE_SUBJECT = "Two-factor authentication is required for your access"


def _clock() -> dict[str, Any]:
    """Read as each test starts (tests/clock_support.py), not at import."""
    now = datetime.now(timezone.utc)
    return {"NOW": now}


(NOW,) = _clock().values()
_reread_clock = reread_each_test(__name__, _clock)


def _request(path: str = "/api/v1/events") -> Request:
    return Request(
        {
            "type": "http",
            "method": "GET",
            "path": path,
            "raw_path": path.encode(),
            "query_string": b"",
            "headers": [],
            "client": ("203.0.113.9", 51234),
            "server": ("testserver", 80),
            "scheme": "http",
            "root_path": "",
            "app": None,
            "state": {},
        }
    )


async def _make_member(permissions: list[str], **fields: Any) -> dict[str, str]:
    setup = database_manager.session_factory()
    try:
        org = Organization(
            id=str(uuid.uuid4()),
            name="Grace VFD",
            slug=f"grace-{uuid.uuid4().hex[:8]}",
        )
        setup.add(org)
        await setup.flush()
        name = f"u-{uuid.uuid4().hex[:8]}"
        user = User(
            organization_id=org.id,
            username=name,
            email=f"{name}@example.com",
            mfa_enabled=False,
            **fields,
        )
        setup.add(user)
        position = Position(
            organization_id=org.id, name=name, slug=name, permissions=permissions
        )
        setup.add(position)
        await setup.flush()
        await setup.execute(
            user_positions.insert().values(user_id=user.id, position_id=position.id)
        )
        await setup.commit()
        return {"org_id": str(org.id), "user_id": str(user.id), "email": user.email}
    finally:
        await setup.close()


async def _remove(ids: dict[str, str]) -> None:
    cleanup = database_manager.session_factory()
    try:
        for statement in (
            "DELETE FROM notification_logs WHERE organization_id = :org",
            "DELETE FROM sessions WHERE user_id = :user",
            "DELETE FROM user_positions WHERE user_id = :user",
            "DELETE FROM users WHERE organization_id = :org",
            "DELETE FROM positions WHERE organization_id = :org",
            "DELETE FROM organizations WHERE id = :org",
        ):
            await cleanup.execute(
                text(statement), {"org": ids["org_id"], "user": ids["user_id"]}
            )
        await cleanup.commit()
    finally:
        await cleanup.close()


@pytest.fixture
async def chief(_initialize_database):
    """A member just made privileged, with no MFA and no grace clock."""
    ids = await _make_member(["audit.export"])
    try:
        yield ids
    finally:
        await _remove(ids)


@pytest.fixture
def mail():
    """Every email the notice path sends, without an SMTP server."""
    with patch.object(
        EmailService, "send_email", AsyncMock(return_value=(1, 0))
    ) as send:
        yield send


def _notices_to(mail: AsyncMock, address: str) -> int:
    return sum(
        1
        for call in mail.await_args_list
        if call.kwargs.get("subject") == NOTICE_SUBJECT
        and address in (call.kwargs.get("to_emails") or [])
    )


async def _load(db, user_id: str) -> User:
    """The member as ``get_user_from_token`` loads them: a plain read, which
    also fixes the request transaction's REPEATABLE READ snapshot."""
    return (
        await db.execute(
            select(User).where(User.id == user_id).options(selectinload(User.positions))
        )
    ).scalar_one()


def _token_resolves_to(user_id: str, barrier: asyncio.Barrier | None = None):
    """Stand-in for ``AuthService.get_user_from_token`` loading on the
    request's own session; with ``barrier``, every request has read the member
    before any of them goes on."""

    async def _resolve(self, token, touch_activity=True):
        user = await _load(self.db, user_id)
        if barrier is not None:
            await barrier.wait()
        return user

    return _resolve


async def _stored(user_id: str) -> tuple[datetime | None, int]:
    reader = database_manager.session_factory()
    try:
        started = (
            await reader.execute(
                select(User.mfa_grace_started_at).where(User.id == user_id)
            )
        ).scalar_one()
        notices = (
            await reader.execute(
                select(func.count())
                .select_from(NotificationLog)
                .where(
                    NotificationLog.recipient_id == user_id,
                    NotificationLog.subject == NOTICE_SUBJECT,
                )
            )
        ).scalar_one()
        return started, notices
    finally:
        await reader.close()


async def _authenticate(user_id: str, *, commit: bool = True) -> User:
    """One request through ``get_current_user``, committed or rolled back."""
    db = database_manager.session_factory()
    try:
        user = await deps.get_current_user(_request(), None, "access-token", db)
        if commit:
            await db.commit()
        else:
            await db.rollback()
        return user
    finally:
        await db.close()


async def test_a_request_that_fails_after_the_start_does_not_send_a_second_notice(
    chief, mail
):
    with patch.object(
        AuthService, "get_user_from_token", _token_resolves_to(chief["user_id"])
    ):
        await _authenticate(chief["user_id"], commit=False)
        await _authenticate(chief["user_id"])

    started, notices = await _stored(chief["user_id"])
    assert started is not None
    assert notices == 1
    assert _notices_to(mail, chief["email"]) == 1


async def test_requests_arriving_together_send_one_notice(chief, mail):
    burst = 4
    barrier = asyncio.Barrier(burst)
    # Patched once, outside the concurrent section (CLAUDE.md pitfall #22).
    with patch.object(
        AuthService,
        "get_user_from_token",
        _token_resolves_to(chief["user_id"], barrier),
    ):
        users = await asyncio.wait_for(
            asyncio.gather(*(_authenticate(chief["user_id"]) for _ in range(burst))),
            timeout=20,
        )

    started, notices = await _stored(chief["user_id"])
    assert notices == 1
    assert _notices_to(mail, chief["email"]) == 1
    # Every request reports the one start that was committed.
    assert started is not None
    committed = started.replace(tzinfo=timezone.utc)
    assert {u.mfa_grace_started_at for u in users} == {committed}


async def test_the_request_that_starts_it_sees_the_start(chief, mail):
    db = database_manager.session_factory()
    try:
        with patch.object(
            AuthService, "get_user_from_token", _token_resolves_to(chief["user_id"])
        ):
            user = await deps.get_current_user(_request(), None, "access-token", db)
        started, _ = await _stored(chief["user_id"])
        assert started is not None
        assert user.mfa_grace_started_at == started.replace(tzinfo=timezone.utc)
        # Adopted as the committed value: nothing left for this request to write.
        assert user not in db.dirty
        await db.commit()
    finally:
        await db.close()


@pytest.mark.usefixtures("_initialize_database")
async def test_an_expired_password_stamped_in_the_same_request_does_not_block_the_start(
    mail,
):
    """The password-expiry stamp locks the member's row in the request's
    transaction; the grace start, on a session of its own, must come first or it
    waits on the request itself until the lock-wait timeout."""
    ids = await _make_member(
        ["audit.export"], password_changed_at=NOW - timedelta(days=400)
    )
    try:
        with (
            patch.object(settings, "HIPAA_MAXIMUM_PASSWORD_AGE_DAYS", 90),
            patch.object(settings, "HIPAA_PASSWORD_EXPIRY_GRACE_DAYS", 7),
            patch.object(
                AuthService, "get_user_from_token", _token_resolves_to(ids["user_id"])
            ),
        ):
            user = await asyncio.wait_for(_authenticate(ids["user_id"]), timeout=10)

        assert user.password_expiry_notified_at is not None
        started, notices = await _stored(ids["user_id"])
        assert started is not None
        assert notices == 1
        assert _notices_to(mail, ids["email"]) == 1
    finally:
        await _remove(ids)


async def test_signing_in_reports_the_period_without_starting_it(chief, mail):
    """Sign-in has already inserted the session row, whose foreign key
    share-locks the member's row, before it builds the user it returns; a start
    there would wait on the sign-in itself."""
    db = database_manager.session_factory()
    try:
        user = await _load(db, chief["user_id"])
        await AuthService(db).create_user_tokens(user=user, ip_address="203.0.113.9")
        requirement = await asyncio.wait_for(
            deps.evaluate_mfa_requirement(db, user, False), timeout=10
        )
        await db.commit()
    finally:
        await db.close()

    assert not requirement.required
    assert requirement.grace_ends_at is not None
    assert requirement.grace_ends_at >= grace_ends_at(NOW)
    started, notices = await _stored(chief["user_id"])
    assert started is None
    assert notices == 0
    assert _notices_to(mail, chief["email"]) == 0


@pytest.mark.usefixtures("_initialize_database")
async def test_a_member_inside_the_period_is_not_told_again(mail):
    ids = await _make_member(
        ["audit.export"], mfa_grace_started_at=NOW - timedelta(days=3)
    )
    try:
        with patch.object(
            AuthService, "get_user_from_token", _token_resolves_to(ids["user_id"])
        ):
            await _authenticate(ids["user_id"])
        started, notices = await _stored(ids["user_id"])
        assert started is not None
        assert abs(started.replace(tzinfo=timezone.utc) - (NOW - timedelta(days=3))) < (
            timedelta(seconds=1)
        )
        assert notices == 0
        assert _notices_to(mail, ids["email"]) == 0
    finally:
        await _remove(ids)


@pytest.mark.usefixtures("_initialize_database")
async def test_after_the_period_the_gate_still_closes(mail):
    ids = await _make_member(
        ["audit.export"], mfa_grace_started_at=NOW - timedelta(days=30)
    )
    try:
        with (
            patch.object(settings, "MFA_GRACE_DAYS", 14),
            patch.object(
                AuthService, "get_user_from_token", _token_resolves_to(ids["user_id"])
            ),
        ):
            with pytest.raises(CodedHTTPException) as refused:
                await _authenticate(ids["user_id"])
        assert refused.value.error_code == deps.ErrorCode.AUTH_MFA_ENROLLMENT_REQUIRED
        _, notices = await _stored(ids["user_id"])
        assert notices == 0
    finally:
        await _remove(ids)


@pytest.mark.usefixtures("_initialize_database")
async def test_losing_privilege_still_clears_the_clock(mail):
    ids = await _make_member(
        ["events.view"], mfa_grace_started_at=NOW - timedelta(days=30)
    )
    try:
        with patch.object(
            AuthService, "get_user_from_token", _token_resolves_to(ids["user_id"])
        ):
            await _authenticate(ids["user_id"])
        started, notices = await _stored(ids["user_id"])
        assert started is None
        assert notices == 0
    finally:
        await _remove(ids)


@pytest.mark.usefixtures("_initialize_database")
async def test_the_org_switch_still_requires_it_without_starting_a_clock(mail):
    ids = await _make_member(["audit.export"])
    try:
        setup = database_manager.session_factory()
        try:
            org = await setup.get(Organization, ids["org_id"])
            org.settings = {"security": {"mfa_required": True}}
            await setup.commit()
        finally:
            await setup.close()
        with patch.object(
            AuthService, "get_user_from_token", _token_resolves_to(ids["user_id"])
        ):
            with pytest.raises(CodedHTTPException) as refused:
                await _authenticate(ids["user_id"])
        assert refused.value.error_code == deps.ErrorCode.AUTH_MFA_ENROLLMENT_REQUIRED
        started, notices = await _stored(ids["user_id"])
        assert started is None
        assert notices == 0
    finally:
        await _remove(ids)
