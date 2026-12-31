"""Regression tests for refresh-token replay handling."""

import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from alembic.config import Config
from alembic.operations import Operations
from alembic.runtime.migration import MigrationContext
from alembic.script import ScriptDirectory
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select, text
from sqlalchemy.engine import CursorResult
from sqlalchemy.exc import OperationalError, StatementError

from app.api.v1.endpoints import auth
from app.core.error_codes import CodedHTTPException, ErrorCode
from app.core.error_reporting import format_traceback
from app.core.security import create_refresh_token, hash_data_sha256
from app.models.user import Session as UserSession
from app.models.user import User
from app.services.auth_service import AuthService, RefreshTokenSuperseded


@pytest.mark.unit
@pytest.mark.asyncio
async def test_previous_refresh_token_is_rejected_as_replay():
    """A stale token must revoke sessions rather than receive rotated tokens."""
    stale_token = create_refresh_token({"sub": "user-123", "sid": "session-1"})

    missing_session_result = MagicMock()
    missing_session_result.scalar_one_or_none.return_value = None
    # Its session is still open, under a newer token.
    open_session_result = MagicMock()
    open_session_result.scalar_one_or_none.return_value = "session-1"
    revoke_result = MagicMock(spec=CursorResult, rowcount=1)

    db = MagicMock()
    db.execute = AsyncMock(
        side_effect=[missing_session_result, open_session_result, revoke_result]
    )
    db.flush = AsyncMock()
    db.commit = AsyncMock()

    access_token, refresh_token = await AuthService(db).refresh_access_token(
        stale_token
    )

    assert (access_token, refresh_token) == (None, None)
    assert db.execute.await_count == 3
    db.flush.assert_awaited_once()


@pytest.mark.unit
@pytest.mark.asyncio
async def test_replay_revocation_is_committed_before_the_401():
    """Replay-triggered revocation must be committed, not just flushed.

    The endpoint answers a replayed token with a 401 and the request-scoped
    session rolls back on that exception, so a flush-only revocation would be
    silently undone and the stolen tokens would keep working.
    """
    stale_token = create_refresh_token({"sub": "user-123", "sid": "session-1"})

    missing_session_result = MagicMock()
    missing_session_result.scalar_one_or_none.return_value = None
    # Its session is still open, under a newer token.
    open_session_result = MagicMock()
    open_session_result.scalar_one_or_none.return_value = "session-1"
    revoke_result = MagicMock(spec=CursorResult, rowcount=1)

    db = MagicMock()
    db.execute = AsyncMock(
        side_effect=[missing_session_result, open_session_result, revoke_result]
    )
    db.flush = AsyncMock()
    db.commit = AsyncMock()

    access_token, refresh_token = await AuthService(db).refresh_access_token(
        stale_token
    )

    assert (access_token, refresh_token) == (None, None)
    db.commit.assert_awaited_once()


@pytest.mark.unit
@pytest.mark.asyncio
async def test_refresh_user_lookup_requires_active_organization():
    """Refresh must mirror login's Organization.active filter.

    Without it, members of a deactivated organization keep re-issuing 7-day
    refresh tokens forever. The failure surfaces as the same (None, None) as
    every other refresh failure, so it stays indistinguishable to callers.
    """
    token = create_refresh_token({"sub": "user-123"})

    session_result = MagicMock()
    session_result.scalar_one_or_none.return_value = MagicMock(
        refresh_token=token, is_kiosk=False, station_id=None
    )
    # The active-org join filters the user row out for a deactivated org.
    user_result = MagicMock()
    user_result.scalar_one_or_none.return_value = None

    db = MagicMock()
    db.execute = AsyncMock(side_effect=[session_result, user_result])
    db.flush = AsyncMock()
    db.commit = AsyncMock()

    access_token, refresh_token = await AuthService(db).refresh_access_token(token)

    assert (access_token, refresh_token) == (None, None)
    assert db.execute.await_count == 2
    db.commit.assert_not_awaited()

    user_query = str(db.execute.await_args_list[1].args[0])
    assert "JOIN organizations" in user_query
    assert "organizations.active IS true" in user_query


def _live_session_mocks(token: str, rowcount: int) -> MagicMock:
    session_result = MagicMock()
    session_result.scalar_one_or_none.return_value = MagicMock(
        id="session-1", refresh_token=token, is_kiosk=False, station_id=None
    )
    user = MagicMock(id="user-123", username="member", organization_id="org-1")
    user.is_active = True
    user_result = MagicMock()
    user_result.scalar_one_or_none.return_value = user
    rotation_result = MagicMock(spec=CursorResult, rowcount=rowcount)

    db = MagicMock()
    db.execute = AsyncMock(side_effect=[session_result, user_result, rotation_result])
    db.flush = AsyncMock()
    db.commit = AsyncMock()
    return db


@pytest.mark.unit
async def test_refresh_propagates_db_outage_without_consuming_valid_token():
    token = create_refresh_token({"sub": "user-123"})
    db = _live_session_mocks(token, rowcount=1)
    outage = OperationalError(None, None, OSError("Database unavailable"))

    with patch.object(db, "execute", AsyncMock(side_effect=outage)):
        with pytest.raises(OperationalError) as exc:
            await AuthService(db).refresh_access_token(token)
        assert exc.value is outage

    db.commit.assert_not_awaited()
    access_token, refresh_token = await AuthService(db).refresh_access_token(token)
    assert access_token
    assert refresh_token
    assert refresh_token != token
    db.commit.assert_awaited_once()


@pytest.mark.unit
async def test_refresh_http_returns_503_then_rotates_the_same_cookie():
    token = create_refresh_token({"sub": "user-123"})
    db = _live_session_mocks(token, rowcount=1)
    app = FastAPI()
    app.include_router(auth.router, prefix="/api/v1/auth")
    app.dependency_overrides[auth.get_db] = lambda: db

    with patch("app.core.security_middleware.check_rate_limit", new=AsyncMock()):
        async with AsyncClient(
            transport=ASGITransport(app=app), base_url="https://testserver"
        ) as client:
            client.cookies.set("refresh_token", token, path="/api/v1/auth/")
            outage = OperationalError(None, None, OSError("Database unavailable"))
            with patch.object(db, "execute", AsyncMock(side_effect=outage)):
                unavailable = await client.post("/api/v1/auth/refresh")

            assert unavailable.status_code == 503
            assert "set-cookie" not in unavailable.headers

            recovered = await client.post("/api/v1/auth/refresh")
            assert recovered.status_code == 200
            assert recovered.cookies.get("access_token")
            rotated_token = recovered.cookies.get("refresh_token")
            assert rotated_token
            assert rotated_token != token


@pytest.mark.unit
@pytest.mark.parametrize(
    ("error_type", "status", "code"),
    [
        (OperationalError, 503, ErrorCode.SYS_DB_UNAVAILABLE),
        (StatementError, 500, ErrorCode.SYS_INTERNAL_ERROR),
    ],
)
async def test_refresh_database_errors_do_not_report_token_parameters(
    monkeypatch, error_type, status, code
):
    monkeypatch.setattr(auth.settings, "ENVIRONMENT", "development")
    token = create_refresh_token({"sub": "user-123"})
    db = _live_session_mocks(token, rowcount=1)

    async def fail_execute(statement):
        compiled = statement.compile()
        args = (str(compiled), compiled.params, OSError("Query failed"))
        if error_type is OperationalError:
            raise OperationalError(*args)
        raise StatementError("Query failed", *args)

    db.execute = AsyncMock(side_effect=fail_execute)
    with patch.object(auth.logger, "error") as log_error:
        with pytest.raises(CodedHTTPException) as exc:
            await auth.refresh_token(refresh_token_cookie=token, db=db)

    assert exc.value.status_code == status
    assert exc.value.error_code == code
    rendered_traceback = format_traceback(exc.value)
    assert rendered_traceback is not None
    assert token not in rendered_traceback
    log_error.assert_called_once()
    assert token not in repr(log_error.call_args)


@pytest.mark.unit
async def test_refresh_rejects_malformed_token_without_querying_db():
    db = _live_session_mocks("invalid-token", rowcount=1)

    assert await AuthService(db).refresh_access_token("invalid-token") == (None, None)
    db.execute.assert_not_awaited()


@pytest.mark.unit
async def test_a_refresh_is_not_activity():
    """A poll with an expired access token renews the session unattended.

    Checked on the statement: leaving the column out would let its
    ``onupdate=func.now()`` stamp it.
    """
    token = create_refresh_token({"sub": "user-123"})
    db = _live_session_mocks(token, rowcount=1)

    access_token, _ = await AuthService(db).refresh_access_token(token)

    assert access_token
    rotation = str(db.execute.await_args_list[2].args[0])
    table = UserSession.__tablename__
    assert f"last_activity={table}.last_activity" in rotation


@pytest.mark.unit
async def test_a_concurrent_rotation_is_not_treated_as_replay():
    """AUTH-21: the loser of a double-fire must not revoke every session."""
    token = create_refresh_token({"sub": "user-123"})
    db = _live_session_mocks(token, rowcount=0)

    with pytest.raises(RefreshTokenSuperseded):
        await AuthService(db).refresh_access_token(token)

    # Session, user, conditional rotation — and no revocation DELETE.
    assert db.execute.await_count == 3
    db.commit.assert_not_awaited()
    db.flush.assert_not_awaited()


@pytest.mark.unit
async def test_the_rotation_is_conditional_on_the_presented_token():
    token = create_refresh_token({"sub": "user-123"})
    db = _live_session_mocks(token, rowcount=1)

    access_token, refresh_token = await AuthService(db).refresh_access_token(token)

    assert access_token
    assert refresh_token
    assert refresh_token != token
    db.commit.assert_awaited_once()
    rotation = db.execute.await_args_list[2].args[0]
    compiled = rotation.compile()
    assert "UPDATE sessions" in str(compiled)
    assert compiled.params["refresh_token_1"] == hash_data_sha256(token)


@pytest.mark.integration
@pytest.mark.parametrize("migrate_legacy_row", [False, True])
async def test_session_credentials_are_only_stored_as_digests(
    db_session, setup_org_and_admin, migrate_legacy_row
):
    _org_id, user_id = setup_org_and_admin
    user = await db_session.get(User, user_id)
    service = AuthService(db_session)

    async def stored_credentials():
        rows = await db_session.execute(
            text("SELECT token, refresh_token FROM sessions WHERE user_id = :user_id"),
            {"user_id": user_id},
        )
        return rows.all()

    access_token, refresh_token = await service.create_user_tokens(user)
    assert await stored_credentials() == [
        (hash_data_sha256(access_token), hash_data_sha256(refresh_token))
    ]
    if migrate_legacy_row:
        last_activity = datetime.now(timezone.utc).replace(
            tzinfo=None, microsecond=0
        ) - timedelta(minutes=1)
        await db_session.execute(
            text(
                "UPDATE sessions SET token = :access, refresh_token = :refresh, "
                "last_activity = :last_activity WHERE user_id = :user_id"
            ),
            {
                "access": access_token,
                "refresh": refresh_token,
                "last_activity": last_activity,
                "user_id": user_id,
            },
        )
        # Use the real migration on the test's rollback-only database connection.
        config = Config()
        config.set_main_option(
            "script_location", str(Path(__file__).resolve().parents[1] / "alembic")
        )
        migration = ScriptDirectory.from_config(config).get_revision("d3cdca675759")

        def upgrade(session):
            with Operations.context(MigrationContext.configure(session.connection())):
                migration.module.upgrade()

        await db_session.run_sync(upgrade)
        assert await stored_credentials() == [
            (hash_data_sha256(access_token), hash_data_sha256(refresh_token))
        ]
        migrated_last_activity = await db_session.scalar(
            text("SELECT last_activity FROM sessions WHERE user_id = :user_id"),
            {"user_id": user_id},
        )
        assert migrated_last_activity == last_activity
    assert await service.get_user_from_token(access_token) == user

    new_access, new_refresh = await service.refresh_access_token(refresh_token)
    assert new_access
    assert new_refresh
    assert await stored_credentials() == [
        (hash_data_sha256(new_access), hash_data_sha256(new_refresh))
    ]
    assert await service.get_user_from_token(access_token) is None
    assert await service.get_user_from_token(new_access) == user

    other_access, _ = await service.create_user_tokens(user)
    assert await service.logout_user(other_access) is True
    assert await service.get_user_from_token(other_access) is None
    assert await service.get_user_from_token(new_access) == user

    assert await service.refresh_access_token(refresh_token) == (None, None)
    assert await stored_credentials() == []
    assert await service.get_user_from_token(new_access) is None


@pytest.mark.integration
async def test_losing_a_rotation_race_keeps_every_session(
    db_session, setup_org_and_admin
):
    """Interleave a parallel rotation between the read and the write.

    The conditional UPDATE then matches nothing: the request is answered as
    superseded, and neither the session nor the member's other one is
    revoked — where the old code wrote over the winner's token and left the
    winner's client to trip replay detection on its next refresh.
    """
    _org_id, user_id = setup_org_and_admin
    token = create_refresh_token({"sub": user_id})
    expires = datetime.now(timezone.utc) + timedelta(minutes=30)
    racing_id, other_id = str(uuid.uuid4()), str(uuid.uuid4())
    db_session.add_all(
        [
            UserSession(
                id=racing_id,
                user_id=user_id,
                token=hash_data_sha256(f"access-{racing_id}"),
                refresh_token=hash_data_sha256(token),
                expires_at=expires,
            ),
            UserSession(
                id=other_id,
                user_id=user_id,
                token=hash_data_sha256(f"access-{other_id}"),
                refresh_token=hash_data_sha256(f"refresh-{other_id}"),
                expires_at=expires,
            ),
        ]
    )
    await db_session.commit()

    real_execute = db_session.execute
    calls = 0

    async def execute_with_a_parallel_rotation(statement, *args, **kwargs):
        nonlocal calls
        calls += 1
        if calls == 3:
            # The parallel request's rotation lands between this request's
            # read of the session and its own write.
            await real_execute(
                text("UPDATE sessions SET refresh_token = :t WHERE id = :i"),
                {"t": hash_data_sha256("rotated-by-the-other-tab"), "i": racing_id},
            )
        return await real_execute(statement, *args, **kwargs)

    db_session.execute = execute_with_a_parallel_rotation
    try:
        with pytest.raises(RefreshTokenSuperseded):
            await AuthService(db_session).refresh_access_token(token)
    finally:
        db_session.execute = real_execute

    rows = (
        await db_session.execute(
            select(UserSession.id, UserSession.refresh_token).where(
                UserSession.user_id == user_id
            )
        )
    ).all()
    assert dict(rows) == {
        racing_id: hash_data_sha256("rotated-by-the-other-tab"),
        other_id: hash_data_sha256(f"refresh-{other_id}"),
    }


async def _is_open(db_session, access_token):
    return await AuthService(db_session).get_user_from_token(access_token) is not None


@pytest.mark.integration
@pytest.mark.parametrize("ended_by", ["sign_out", "idle"])
async def test_a_dead_sessions_token_does_not_sign_out_other_devices(
    db_session, setup_org_and_admin, ended_by
):
    """A laptop left open on a session that has since ended still tries its
    refresh token. That is not theft, and must not cost the member their phone.
    """
    _org_id, user_id = setup_org_and_admin
    user = await db_session.get(User, user_id)
    service = AuthService(db_session)
    laptop_access, laptop_refresh = await service.create_user_tokens(user)
    phone_access, _ = await service.create_user_tokens(user)

    if ended_by == "sign_out":
        assert await service.logout_user(laptop_access)
    else:
        await db_session.execute(
            text("UPDATE sessions SET last_activity = :then WHERE token = :token"),
            {
                "then": datetime.now(timezone.utc) - timedelta(days=2),
                "token": hash_data_sha256(laptop_access),
            },
        )
        # The first refresh finds the session over and removes it.
        assert await service.refresh_access_token(laptop_refresh) == (None, None)

    # Another tab of the same browser tries the same token.
    assert await service.refresh_access_token(laptop_refresh) == (None, None)

    assert await _is_open(db_session, phone_access)


@pytest.mark.integration
async def test_signing_in_after_a_password_change_survives_the_old_laptop(
    db_session, setup_org_and_admin
):
    _org_id, user_id = setup_org_and_admin
    user = await db_session.get(User, user_id)
    service = AuthService(db_session)
    _, laptop_refresh = await service.create_user_tokens(user)
    # What a password change does to every session.
    await service._revoke_all_user_sessions(user_id)
    phone_access, _ = await service.create_user_tokens(user)

    assert await service.refresh_access_token(laptop_refresh) == (None, None)

    assert await _is_open(db_session, phone_access)


@pytest.mark.integration
async def test_a_used_token_still_signs_out_every_device(
    db_session, setup_org_and_admin
):
    """The session it was issued for is still open, so somebody else holds the
    newer token: that is the theft rotation exists to catch.
    """
    _org_id, user_id = setup_org_and_admin
    user = await db_session.get(User, user_id)
    service = AuthService(db_session)
    _, stolen = await service.create_user_tokens(user)
    phone_access, _ = await service.create_user_tokens(user)
    second_access, second = await service.refresh_access_token(stolen)
    third_access, _ = await service.refresh_access_token(second)

    # Two rotations old: every token of the session names it, not only the first.
    assert await service.refresh_access_token(second) == (None, None)

    for token in (phone_access, second_access, third_access):
        assert not await _is_open(db_session, token)


@pytest.mark.unit
async def test_a_token_that_names_no_session_is_read_as_a_replay():
    """Without a session id a stolen token cannot be told from a stale one, so
    the careful answer stands: a token issued before the id was added, or by a
    path that forgets it."""
    no_match = MagicMock()
    no_match.scalar_one_or_none.return_value = None
    revoked = MagicMock(spec=CursorResult, rowcount=2)
    db = MagicMock()
    db.execute = AsyncMock(side_effect=[no_match, revoked])
    db.flush = AsyncMock()
    db.commit = AsyncMock()
    token = create_refresh_token({"sub": "user-123"})

    assert await AuthService(db).refresh_access_token(token) == (None, None)

    assert db.execute.await_count == 2
    db.commit.assert_awaited()
