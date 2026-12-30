"""What a sign-in, a password change and a reset leave on the member's account.

Found reading the sign-in code end to end (application review, 2026-12):

- "Last signed in" was written when the password matched, so a wrong second
  factor and a refused inactive member counted as sign-ins, and a member who
  signs in through Google, Microsoft or Authentik was never counted at all.
- A reset link accepted the password the account already had, which
  change-password refuses, so an expired password could be "changed" to itself.
- Changing a password, by the member or an administrator, left an emailed
  reset link working for the rest of its half hour.
"""

import hashlib
import inspect
import uuid
from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock, MagicMock, PropertyMock, patch

import pytest
from fastapi import BackgroundTasks, FastAPI, HTTPException
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select
from starlette.requests import Request

from app.api.v1.endpoints import auth as auth_ep
from app.core.database import get_db
from app.core.security import create_mfa_pending_token, hash_password
from app.models.mcp_oauth import McpOAuthClient, McpOAuthGrant
from app.models.user import Organization, User
from app.schemas.auth import (
    MFALogin,
    MFAPolicy,
    PasswordReset,
    PasswordResetRequest,
)
from app.services import mfa_service
from app.services.auth_service import AuthService

pytestmark = pytest.mark.integration

_PASSWORD = "Hydrant$Blue947"
_NEW_PASSWORD = "Lantern&Creek582"


def _request() -> Request:
    return Request(
        {
            "type": "http",
            "method": "POST",
            "path": "/",
            "headers": [(b"user-agent", b"pytest")],
            "client": ("203.0.113.7", 1234),
        }
    )


async def _member(db, **fields) -> User:
    org = Organization(
        id=str(uuid.uuid4()),
        name="Account State Department",
        slug=f"account-state-{uuid.uuid4().hex[:8]}",
        timezone="UTC",
    )
    db.add(org)
    await db.flush()
    user_id = str(uuid.uuid4())
    user = User(
        id=user_id,
        organization_id=org.id,
        username=f"state-{user_id[:8]}",
        email=f"state-{user_id[:8]}@example.org",
        first_name="Sam",
        last_name="State",
        password_hash=hash_password(_PASSWORD),
        status="active",
        **fields,
    )
    db.add(user)
    await db.flush()
    return user


def _reset_link(user: User) -> str:
    """Give the member a live reset link and return the token it carries."""
    token = uuid.uuid4().hex
    user.password_reset_token = hashlib.sha256(token.encode()).hexdigest()
    user.password_reset_expires_at = datetime.now(timezone.utc) + timedelta(minutes=30)
    return token


async def _administrator_reset(db, user):
    from app.api.v1.endpoints import users as users_ep

    admin = MagicMock(id=str(uuid.uuid4()), organization_id=user.organization_id)

    # Sent as a request, so FastAPI supplies whatever the endpoint asks for.
    app = FastAPI()
    app.include_router(users_ep.router, prefix="/users")
    signature = inspect.signature(users_ep.admin_reset_password)
    for name in ("current_user", "_stepup"):
        guard = signature.parameters[name].default.dependency
        app.dependency_overrides[guard] = lambda: admin
    app.dependency_overrides[users_ep._rate_limit_admin_reset] = lambda: None
    app.dependency_overrides[get_db] = lambda: db

    with (
        patch.object(users_ep, "_enforce_account_reset_ceiling", AsyncMock()),
        patch.object(users_ep, "log_audit_event", AsyncMock()),
        # A notice is delivered on its own session, which would wait on the
        # rows this test has not committed.
        patch(
            "app.utils.security_notifications.deliver_security_notice",
            AsyncMock(),
        ),
    ):
        async with AsyncClient(
            transport=ASGITransport(app=app), base_url="http://test"
        ) as client:
            return await client.post(
                f"/users/{user.id}/reset-password",
                json={"new_password": _NEW_PASSWORD, "force_change": True},
            )


class TestLastSignedIn:
    async def test_a_correct_password_alone_is_not_a_sign_in(self, db_session):
        user = await _member(db_session, mfa_enabled=True)

        found, _ = await AuthService(db_session).authenticate_user(
            user.username, _PASSWORD
        )

        assert found is not None
        assert found.last_login_at is None

    async def test_opening_a_session_is(self, db_session):
        user = await _member(db_session)

        await AuthService(db_session).create_user_tokens(user=user)

        assert user.last_login_at is not None


class TestPasswordReset:
    async def test_a_link_cannot_keep_the_current_password(self, db_session):
        user = await _member(db_session)
        token = _reset_link(user)
        await db_session.flush()

        ok, error = await AuthService(db_session).reset_password_with_token(
            token, _PASSWORD
        )

        assert ok is False
        assert error == "New password must be different from your current password."
        # The link still works, so the member can pick another.
        assert user.password_reset_token is not None

    async def test_changing_the_password_ends_an_open_link(self, db_session):
        user = await _member(db_session)
        token = _reset_link(user)
        await db_session.flush()
        service = AuthService(db_session)

        changed, error = await service.change_password(user, _PASSWORD, _NEW_PASSWORD)

        assert changed is True, error
        assert await service.validate_reset_token(token) == (False, None)

    async def test_an_administrator_reset_ends_an_open_link(self, db_session):
        user = await _member(db_session)
        token = _reset_link(user)
        await db_session.flush()

        response = await _administrator_reset(db_session, user)

        assert response.status_code == 200, response.text
        assert await AuthService(db_session).validate_reset_token(token) == (
            False,
            None,
        )

    async def test_an_administrator_reset_ends_the_members_claude_connections(
        self, db_session
    ):
        """The reset answers "someone has this account"; changing the password
        oneself already ended these, and an administrator doing it did not."""
        user = await _member(db_session)
        client = McpOAuthClient(
            organization_id=user.organization_id,
            client_id=uuid.uuid4().hex,
            name="Claude",
            redirect_uris=["https://claude.ai/callback"],
        )
        db_session.add(client)
        await db_session.flush()
        grant = McpOAuthGrant(
            organization_id=user.organization_id,
            client_pk=client.id,
            user_id=user.id,
            scope="mcp:read",
            resource="https://example.org/api/mcp",
            expires_at=datetime.now(timezone.utc) + timedelta(days=30),
        )
        db_session.add(grant)
        await db_session.flush()

        response = await _administrator_reset(db_session, user)

        assert response.status_code == 200, response.text
        await db_session.refresh(grant)
        assert grant.revoked_at is not None

    async def test_the_member_is_told_a_link_changed_their_password(self, db_session):
        user = await _member(db_session)
        token = _reset_link(user)
        await db_session.flush()

        with (
            patch.object(auth_ep, "log_audit_event", AsyncMock()),
            patch.object(auth_ep, "notify_security_event", AsyncMock()) as notify,
        ):
            await auth_ep.reset_password(
                PasswordReset(token=token, new_password=_NEW_PASSWORD),
                _request(),
                BackgroundTasks(),
                db_session,
            )

        assert notify.await_args.args[1] is user
        assert notify.await_args.kwargs["subject"] == "Your password was changed"

    async def test_a_link_that_could_not_be_emailed_does_not_block_the_next(
        self, db_session
    ):
        """The half-hour wait is for links the member received."""
        user = await _member(db_session)
        org = await db_session.get(Organization, user.organization_id)
        tasks = BackgroundTasks()

        async def _same_session():
            yield db_session

        with (
            patch.object(auth_ep, "log_audit_event", AsyncMock()),
            patch.object(
                auth_ep.database_manager, "get_session", side_effect=_same_session
            ),
            patch(
                "app.services.email_service.EmailService.can_send",
                new_callable=PropertyMock,
                return_value=True,
            ),
            patch(
                "app.services.email_service.EmailService.send_password_reset_email",
                AsyncMock(return_value=False),
            ),
            patch.object(
                db_session,
                "execute",
                side_effect=_first_organization(db_session, org),
            ),
        ):
            await auth_ep.forgot_password(
                PasswordResetRequest(email=user.email), _request(), tasks, db_session
            )
            assert user.password_reset_token is not None
            await tasks()

        await db_session.refresh(user)
        assert user.password_reset_token is None


def _first_organization(db, org):
    """The endpoint asks for the installation's one organization. The test
    database may hold others, so that single lookup is answered with ours."""
    real = db.execute
    answered = False

    async def execute(statement, *args, **kwargs):
        nonlocal answered
        if not answered and "organizations.active" in str(statement):
            answered = True
            return await real(select(Organization).where(Organization.id == org.id))
        return await real(statement, *args, **kwargs)

    return execute


class TestLockoutThatHasRunOut:
    """Five wrong tries lock the account for 15 minutes. The count used to
    survive the lock, so one more typo locked the member out all over again."""

    @staticmethod
    async def _just_unlocked(db, **fields) -> User:
        user = await _member(
            db,
            failed_login_attempts=5,
            locked_until=datetime.now(timezone.utc) - timedelta(minutes=1),
            **fields,
        )
        return user

    async def test_the_next_typo_is_the_first_of_a_new_five(self, db_session):
        user = await self._just_unlocked(db_session)
        service = AuthService(db_session)

        await service.authenticate_user(user.username, "a-typo")

        assert user.failed_login_attempts == 1
        found, _ = await service.authenticate_user(user.username, _PASSWORD)
        assert found is not None

    async def test_five_more_lock_it_again(self, db_session):
        user = await self._just_unlocked(db_session)
        service = AuthService(db_session)

        for _ in range(5):
            await service.authenticate_user(user.username, "a-guess")

        assert user.is_locked
        found, _ = await service.authenticate_user(user.username, _PASSWORD)
        assert found is None

    async def test_a_member_with_a_second_factor_keeps_the_count(self, db_session):
        """Their wrong codes share it. A fresh five every 15 minutes would make
        a six-digit code guessable to whoever has the password."""
        user = await self._just_unlocked(db_session, mfa_enabled=True)

        await AuthService(db_session).authenticate_user(user.username, "a-typo")

        assert user.is_locked


class TestSecondFactor:
    async def test_a_recovery_code_works_typed_without_its_dashes(self, db_session):
        code = mfa_service.generate_recovery_codes(1)[0]
        stored = [mfa_service.hash_recovery_code(code)]

        assert (
            mfa_service.find_matching_recovery_code(code.replace("-", ""), stored)
            == stored[0]
        )

    async def test_a_lock_set_while_the_code_was_in_flight_is_honoured(
        self, db_session
    ):
        """The account is read before the lock on its row is granted, so the
        guess that locked it may have committed in between."""
        user = await _member(
            db_session,
            mfa_enabled=True,
            mfa_backup_codes=[mfa_service.hash_recovery_code("aaaaa-bbbbb")],
        )
        real = auth_ep._pending_mfa_user

        async def locked_meanwhile(db, temp_token):
            found = await real(db, temp_token)
            await db.execute(
                User.__table__.update()
                .where(User.__table__.c.id == user.id)
                .values(locked_until=datetime.now(timezone.utc) + timedelta(minutes=30))
            )
            return found

        with (
            patch.object(auth_ep, "_pending_mfa_user", locked_meanwhile),
            patch.object(auth_ep, "log_audit_event", AsyncMock()),
            patch.object(auth_ep.security_monitor, "detect_brute_force", AsyncMock()),
            pytest.raises(HTTPException) as exc,
        ):
            await auth_ep.mfa_login(
                MFALogin(
                    temp_token=create_mfa_pending_token(user.id),
                    recovery_code="aaaaa-bbbbb",
                ),
                _request(),
                db_session,
            )

        assert exc.value.status_code == 401
        # Whoever holds the challenge has passed the first step, so telling
        # them discloses nothing; "expired" sent them round it for no reason.
        assert "locked" in exc.value.detail


class TestMfaPolicySave:
    async def test_it_keeps_a_setting_saved_a_moment_earlier(self, db_session):
        """The whole settings document is written back, so it must be the one
        in the database now, not the one this request loaded earlier."""
        user = await _member(db_session)
        org = await db_session.get(Organization, user.organization_id)
        assert org.settings in (None, {})
        await db_session.execute(
            Organization.__table__.update()
            .where(Organization.__table__.c.id == org.id)
            .values(settings={"events": {"visible": True}, "security": None})
        )

        with patch.object(auth_ep, "log_audit_event", AsyncMock()):
            await auth_ep.set_mfa_policy(
                MFAPolicy(mfa_required=True), _request(), user, db_session, user
            )

        await db_session.refresh(org)
        assert org.settings["events"] == {"visible": True}
        assert org.settings["security"]["mfa_required"] is True
