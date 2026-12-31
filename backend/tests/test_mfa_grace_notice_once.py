"""A member is told once that MFA is now required for their access.

The first request after a member became privileged without MFA started their
grace clock and sent the notice inside the request's own transaction, before it
committed. Two ways that told them twice:

* the request failed after the start: the stamp and the in-app notice rolled
  back, the email had already gone, and the next request found no clock and
  sent another;
* the SPA's burst of requests at load each read an unstarted clock, and each
  started it and sent the email.

The start is now a conditional transition in the request's transaction, and
only the request whose update changed the row tells the member, once that
transaction has committed.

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
from fastapi import HTTPException
from loguru import logger
from sqlalchemy import event, func, select, text
from sqlalchemy.exc import IntegrityError, OperationalError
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


@pytest.fixture(autouse=True)
async def _drain_deliveries():
    """No delivery a test scheduled outlives it."""
    yield
    await _settle()


@pytest.fixture
def mail():
    """Every email the notice path sends, without an SMTP server."""
    with patch.object(
        EmailService, "send_email", AsyncMock(return_value=(1, 0))
    ) as send:
        yield send


async def _settle() -> None:
    """Wait for the deliveries the committed starts scheduled."""
    pending = deps._grace_notice_tasks
    while pending:
        # Bounded, so a delivery that hangs fails its test rather than the run.
        await asyncio.wait_for(asyncio.gather(*list(pending)), timeout=10)
        # A finished task leaves the set from a done-callback, which runs only
        # once the loop gets a turn; awaiting tasks that are already done
        # does not give it one.
        await asyncio.sleep(0)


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

    async def _resolve(self, token, touch_activity=True, station_touch=False):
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
        await _settle()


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


async def _first_request(user_id: str, barrier: asyncio.Barrier) -> datetime | None:
    """A first request that also builds what /auth/me reports: the gate, then
    the grace period's end as ``_build_current_user_dict`` computes it."""
    db = database_manager.session_factory()
    try:
        user = await deps.get_current_user(_request(), None, "access-token", db)
        requirement = await deps.evaluate_mfa_requirement(db, user, False)
        await db.commit()
        return requirement.grace_ends_at
    finally:
        await db.close()


@pytest.mark.parametrize("burst", [2, 8])
async def test_requests_arriving_together_send_one_notice(chief, mail, burst):
    barrier = asyncio.Barrier(burst)
    # Patched once, outside the concurrent section (CLAUDE.md pitfall #22).
    with patch.object(
        AuthService,
        "get_user_from_token",
        _token_resolves_to(chief["user_id"], barrier),
    ):
        ends = await asyncio.wait_for(
            asyncio.gather(
                *(_first_request(chief["user_id"], barrier) for _ in range(burst))
            ),
            timeout=30,
        )
    await _settle()

    started, notices = await _stored(chief["user_id"])
    assert started is not None
    assert notices == 1
    assert _notices_to(mail, chief["email"]) == 1
    # Every response agrees on the one start that was committed.
    assert set(ends) == {grace_ends_at(started)}


@pytest.mark.parametrize("burst", [2, 8])
async def test_with_no_grace_period_every_request_arriving_together_is_refused(
    chief, mail, burst
):
    barrier = asyncio.Barrier(burst)
    with (
        patch.object(settings, "MFA_GRACE_DAYS", 0),
        patch.object(
            AuthService,
            "get_user_from_token",
            _token_resolves_to(chief["user_id"], barrier),
        ),
    ):
        outcomes = await asyncio.wait_for(
            asyncio.gather(
                *(_authenticate(chief["user_id"]) for _ in range(burst)),
                return_exceptions=True,
            ),
            timeout=30,
        )

    assert all(
        isinstance(o, CodedHTTPException)
        and o.error_code == deps.ErrorCode.AUTH_MFA_ENROLLMENT_REQUIRED
        for o in outcomes
    ), outcomes


async def test_a_request_that_loses_reads_the_start_the_winner_committed(chief, mail):
    """The loser reads the stored start with a locking read. A plain one would
    answer NULL from its snapshot and fall back to its own clock, which a
    stored start an hour earlier tells apart."""
    first = database_manager.session_factory()
    second = database_manager.session_factory()
    try:
        # Both read the unstarted clock; the second's snapshot predates the
        # commits below.
        first_user = await _load(first, chief["user_id"])
        second_user = await _load(second, chief["user_id"])
        await deps.evaluate_mfa_requirement(first, first_user, False)
        await first.commit()
        stored = (NOW - timedelta(hours=1)).replace(microsecond=0)
        other = database_manager.session_factory()
        try:
            await other.execute(
                text("UPDATE users SET mfa_grace_started_at = :at WHERE id = :u"),
                {"at": stored.replace(tzinfo=None), "u": chief["user_id"]},
            )
            await other.commit()
        finally:
            await other.close()
        lost = await deps.evaluate_mfa_requirement(second, second_user, False)
        await second.commit()
    finally:
        await first.close()
        await second.close()
    await _settle()

    started, notices = await _stored(chief["user_id"])
    assert started.replace(tzinfo=timezone.utc) == stored
    assert lost.grace_ends_at == grace_ends_at(stored)
    assert second_user.mfa_grace_started_at == stored
    assert notices == 1
    assert _notices_to(mail, chief["email"]) == 1


async def test_when_the_first_request_rolls_back_the_waiting_one_starts_it(chief, mail):
    first = database_manager.session_factory()
    second = database_manager.session_factory()
    try:
        first_user = await _load(first, chief["user_id"])
        second_user = await _load(second, chief["user_id"])
        await deps.evaluate_mfa_requirement(first, first_user, False)
        waiting = asyncio.create_task(
            deps.evaluate_mfa_requirement(second, second_user, False)
        )
        await asyncio.sleep(0.5)
        assert not waiting.done(), "the second start should wait on the first"
        await first.rollback()
        requirement = await asyncio.wait_for(waiting, timeout=10)
        await second.commit()
    finally:
        await first.close()
        await second.close()
    await _settle()

    started, notices = await _stored(chief["user_id"])
    assert requirement.grace_ends_at == grace_ends_at(started)
    assert notices == 1
    assert _notices_to(mail, chief["email"]) == 1


@pytest.mark.parametrize(
    "failure",
    [
        HTTPException(status_code=409, detail="Conflict after authentication"),
        RuntimeError("the endpoint failed"),
    ],
    ids=["http-exception", "endpoint-exception"],
)
async def test_a_request_that_fails_through_get_db_tells_no_one(chief, mail, failure):
    """The request's real session lifecycle: ``get_session`` rolls back on any
    exception the request raises after authentication."""
    with patch.object(
        AuthService, "get_user_from_token", _token_resolves_to(chief["user_id"])
    ):
        request_db = database_manager.get_session()
        db = await request_db.__anext__()
        await deps.get_current_user(_request(), None, "access-token", db)
        with pytest.raises(type(failure)):
            await request_db.athrow(failure)
        await _settle()

        started, notices = await _stored(chief["user_id"])
        assert started is None
        assert notices == 0
        assert _notices_to(mail, chief["email"]) == 0

        # The next request, which succeeds, starts it and tells them once.
        request_db = database_manager.get_session()
        db = await request_db.__anext__()
        await deps.get_current_user(_request(), None, "access-token", db)
        with pytest.raises(StopAsyncIteration):
            await request_db.__anext__()
    await _settle()

    started, notices = await _stored(chief["user_id"])
    assert started is not None
    assert notices == 1
    assert _notices_to(mail, chief["email"]) == 1


async def test_a_savepoint_released_tells_no_one_until_the_commit(chief, mail):
    db = database_manager.session_factory()
    try:
        with patch.object(
            AuthService, "get_user_from_token", _token_resolves_to(chief["user_id"])
        ):
            async with db.begin_nested():
                await deps.get_current_user(_request(), None, "access-token", db)
        await _settle()
        assert _notices_to(mail, chief["email"]) == 0
        await db.commit()
    finally:
        await db.close()
    await _settle()

    started, notices = await _stored(chief["user_id"])
    assert started is not None
    assert notices == 1
    assert _notices_to(mail, chief["email"]) == 1


async def test_a_savepoint_rolled_back_after_the_start_tells_no_one(chief, mail):
    db = database_manager.session_factory()
    try:
        await db.execute(text("SELECT 1"))
        savepoint = await db.begin_nested()
        await deps.evaluate_mfa_requirement(
            db, await _load(db, chief["user_id"]), False
        )
        await savepoint.rollback()
        await db.commit()
    finally:
        await db.close()
    await _settle()

    started, notices = await _stored(chief["user_id"])
    assert started is None
    assert notices == 0
    assert _notices_to(mail, chief["email"]) == 0


async def test_a_rollback_drops_what_the_request_staged(chief, mail):
    db = database_manager.session_factory()
    try:
        with patch.object(
            AuthService, "get_user_from_token", _token_resolves_to(chief["user_id"])
        ):
            await deps.get_current_user(_request(), None, "access-token", db)
        assert db.info.get(deps._GRACE_NOTICES)
        await db.rollback()
        assert deps._GRACE_NOTICES not in db.info
    finally:
        await db.close()
    await _settle()
    assert _notices_to(mail, chief["email"]) == 0


async def test_a_test_fixture_savepoint_commit_tells_no_one(chief, mail, db_session):
    """``db_session`` is bound to a connection whose outer transaction is never
    committed, so its commit only releases a savepoint."""
    with patch.object(
        AuthService, "get_user_from_token", _token_resolves_to(chief["user_id"])
    ):
        await deps.get_current_user(_request(), None, "access-token", db_session)
    await db_session.commit()
    await _settle()

    assert _notices_to(mail, chief["email"]) == 0
    assert (await _stored(chief["user_id"]))[1] == 0
    assert not deps._grace_notice_tasks


async def test_the_request_that_starts_it_sees_the_start(chief, mail):
    db = database_manager.session_factory()
    try:
        with patch.object(
            AuthService, "get_user_from_token", _token_resolves_to(chief["user_id"])
        ):
            user = await deps.get_current_user(_request(), None, "access-token", db)
        # Read in the request's own transaction: the start is not committed.
        started = (
            await db.execute(
                select(User.mfa_grace_started_at).where(User.id == chief["user_id"])
            )
        ).scalar_one()
        assert started is not None
        assert user.mfa_grace_started_at == started.replace(tzinfo=timezone.utc)
        # Adopted as the stored value: nothing left for this request to write.
        assert user not in db.dirty
        # Nothing is told before the start commits.
        assert (await _stored(chief["user_id"]))[1] == 0
        assert _notices_to(mail, chief["email"]) == 0
        await db.commit()
    finally:
        await db.close()
    await _settle()
    assert (await _stored(chief["user_id"]))[1] == 1
    assert _notices_to(mail, chief["email"]) == 1


@pytest.mark.usefixtures("_initialize_database")
async def test_an_expired_password_stamped_in_the_same_request_does_not_block_the_start(
    mail,
):
    """The password-expiry stamp locks the member's row earlier in the same
    request; the grace start runs in that same transaction, so it already holds
    the lock and does not wait on it."""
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


async def test_signing_in_starts_it_and_tells_the_member_after_the_commit(chief, mail):
    """Sign-in has already inserted the session row, whose foreign key
    share-locks the member's row, before it builds the user it returns; the
    start runs in that same transaction, so it does not wait on it."""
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
    await _settle()

    assert not requirement.required
    started, notices = await _stored(chief["user_id"])
    assert started is not None
    assert requirement.grace_ends_at == grace_ends_at(started)
    assert notices == 1
    assert _notices_to(mail, chief["email"]) == 1


@pytest.mark.usefixtures("_initialize_database")
async def test_signing_in_measures_a_zero_day_period_from_a_later_start(mail):
    ids = await _make_member(
        ["audit.export"], mfa_grace_started_at=NOW + timedelta(seconds=5)
    )
    try:
        db = database_manager.session_factory()
        try:
            user = await _load(db, ids["user_id"])
            await AuthService(db).create_user_tokens(user=user, ip_address=None)
            with patch.object(settings, "MFA_GRACE_DAYS", 0):
                requirement = await deps.evaluate_mfa_requirement(db, user, False)
            await db.rollback()
        finally:
            await db.close()
        assert requirement.required
    finally:
        await _remove(ids)


@pytest.mark.usefixtures("_initialize_database")
async def test_a_zero_day_period_closes_the_gate_on_a_start_later_than_the_clock(
    mail,
):
    """A request that loses the race reads a start the winner stamped from its
    own clock, which can be later than the loser's; a zero-day period must
    still refuse the loser."""
    ids = await _make_member(
        ["audit.export"], mfa_grace_started_at=NOW + timedelta(seconds=5)
    )
    try:
        with (
            patch.object(settings, "MFA_GRACE_DAYS", 0),
            patch.object(
                AuthService, "get_user_from_token", _token_resolves_to(ids["user_id"])
            ),
        ):
            with pytest.raises(CodedHTTPException) as refused:
                await _authenticate(ids["user_id"])
        assert refused.value.error_code == deps.ErrorCode.AUTH_MFA_ENROLLMENT_REQUIRED
    finally:
        await _remove(ids)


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


async def test_starting_the_clock_needs_no_second_connection(chief, mail):
    """Sibling requests from the same browser session queue on its session row
    while each holds a pooled connection; a start that needed a second one
    could find the pool empty and wait on the requests waiting on it."""
    checkouts = 0

    def _count(*_args: Any) -> None:
        nonlocal checkouts
        checkouts += 1

    engine = database_manager.engine.sync_engine
    db = database_manager.session_factory()
    try:
        user = await _load(db, chief["user_id"])
        event.listen(engine, "checkout", _count)
        try:
            await deps.evaluate_mfa_requirement(db, user, False)
        finally:
            event.remove(engine, "checkout", _count)
        await db.commit()
    finally:
        await db.close()
    await _settle()

    assert checkouts == 0
    assert (await _stored(chief["user_id"]))[1] == 1


async def test_a_password_reset_holding_the_member_row_is_a_deadlock_mysql_sees(
    chief, mail
):
    """A token password reset locks the member's row and then revokes their
    sessions; a request holds its session row (the activity stamp) and then
    starts the clock on the member's row. In one transaction each, MySQL sees
    the cycle and rolls one back at once. Had the start run on a session of its
    own, the cycle would close through an await MySQL cannot see, and both
    would wait out the lock-wait timeout."""
    setup = database_manager.session_factory()
    try:
        member = await _load(setup, chief["user_id"])
        await AuthService(setup).create_user_tokens(user=member, ip_address=None)
        await setup.commit()
    finally:
        await setup.close()

    reset = database_manager.session_factory()
    request = database_manager.session_factory()
    try:
        user = await _load(request, chief["user_id"])
        await request.execute(
            text("UPDATE sessions SET last_activity = NOW() WHERE user_id = :u"),
            {"u": chief["user_id"]},
        )
        await reset.execute(
            text("SELECT id FROM users WHERE id = :u FOR UPDATE"),
            {"u": chief["user_id"]},
        )
        start = asyncio.create_task(deps.evaluate_mfa_requirement(request, user, False))
        await asyncio.sleep(0.5)
        revoke = asyncio.create_task(
            reset.execute(
                text("DELETE FROM sessions WHERE user_id = :u"),
                {"u": chief["user_id"]},
            )
        )
        outcomes = await asyncio.wait_for(
            asyncio.gather(start, revoke, return_exceptions=True), timeout=15
        )
    finally:
        await reset.rollback()
        await request.rollback()
        await reset.close()
        await request.close()
    await _settle()

    deadlocks = [o for o in outcomes if isinstance(o, OperationalError)]
    assert len(deadlocks) == 1
    assert "1213" in str(deadlocks[0])


async def _start_then_fail_a_flush(db, chief: dict[str, str]) -> None:
    """Start the clock in a savepoint, then flush a row its foreign key
    refuses, so the savepoint is rolled back by the failed flush."""
    async with db.begin_nested():
        await deps.evaluate_mfa_requirement(
            db, await _load(db, chief["user_id"]), False
        )
        db.add(
            NotificationLog(
                organization_id=chief["org_id"],
                recipient_id=str(uuid.uuid4()),
                channel="in_app",
                subject="No such member",
                message="The foreign key refuses this row.",
                delivered=True,
            )
        )
        await db.flush()


async def test_a_start_in_a_savepoint_a_failed_flush_rolled_back_tells_no_one(
    chief, mail
):
    """A failed flush inside the savepoint ends the flush's own subtransaction,
    not the savepoint, so the rollback listener never sees the savepoint the
    notice was staged in. The outer commit must still not deliver it: the
    start went with the savepoint."""
    db = database_manager.session_factory()
    try:
        with pytest.raises(IntegrityError):
            await _start_then_fail_a_flush(db, chief)
        await db.commit()
    finally:
        await db.close()
    await _settle()

    started, notices = await _stored(chief["user_id"])
    assert started is None
    assert notices == 0
    assert _notices_to(mail, chief["email"]) == 0


async def test_only_a_committed_start_is_logged(chief, mail):
    lines: list[str] = []
    sink = logger.add(lambda m: lines.append(m.record["message"]), level="INFO")
    try:
        with patch.object(
            AuthService, "get_user_from_token", _token_resolves_to(chief["user_id"])
        ):
            await _authenticate(chief["user_id"], commit=False)
            assert not [line for line in lines if "grace period started" in line]
            await _authenticate(chief["user_id"])
    finally:
        logger.remove(sink)

    assert [line for line in lines if "grace period started" in line] == [
        f"MFA grace period started for user {chief['user_id']}"
    ]


async def test_the_delivered_notice_is_the_one_staged(chief, mail):
    with patch.object(
        AuthService, "get_user_from_token", _token_resolves_to(chief["user_id"])
    ):
        await _authenticate(chief["user_id"])

    reader = database_manager.session_factory()
    try:
        row = (
            await reader.execute(
                select(NotificationLog).where(
                    NotificationLog.recipient_id == chief["user_id"]
                )
            )
        ).scalar_one()
    finally:
        await reader.close()
    assert row.organization_id == chief["org_id"]
    assert row.channel == "in_app"
    assert row.category == "security"
    assert row.subject == NOTICE_SUBJECT
    assert row.action_url == "/account?tab=security"
    assert "My Account > Security" in row.message
    (email,) = mail.await_args_list
    assert email.kwargs["to_emails"] == [chief["email"]]
    assert email.kwargs["subject"] == NOTICE_SUBJECT
