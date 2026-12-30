"""
A department that starts on passwords and then switches to Google, Microsoft
or Authentik.

Members an administrator adds are flagged to change their password on first
use, and a password expires at 90 days. Both rules used to apply however the
member signed in, so one who signed in with Google was sent to a form asking
for a current password they had never known, with everything else refused and
"Forgot password" refused too.

The rules now follow the session: they hold for one opened with a password and
not for one opened through a provider.
"""

import uuid
from datetime import datetime, timedelta, timezone
from http.cookies import SimpleCookie
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch
from urllib.parse import parse_qs, urlparse

import pyotp
import pytest
from fastapi import BackgroundTasks, HTTPException
from sqlalchemy import text
from starlette.requests import Request

from app.api import dependencies as deps
from app.api.v1.endpoints import auth as auth_ep
from app.core.config import settings
from app.core.security import create_mfa_pending_token, decode_token, hash_password
from app.models.user import Organization, User
from app.schemas.auth import MFALogin
from app.services import oauth_service, scheduled_tasks
from app.services.auth_service import (
    AuthService,
    provider_sign_in_block_html,
    provider_sign_in_block_text,
)

PASSWORD = "CorrectHorseBatteryStaple1!"
NEW_PASSWORD = "Tanker$Maple947-Hydrant"


def _request(path: str) -> Request:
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


async def _seed(db, *, provider="google", age_days=0, must_change=True, linked=None):
    org = Organization(
        id=str(uuid.uuid4()),
        name="Switch Dept",
        slug=f"switch-{uuid.uuid4().hex[:8]}",
        timezone="UTC",
        active=True,
        settings={"auth": {"provider": provider}},
    )
    db.add(org)
    await db.flush()
    user = User(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        username=f"switch-{uuid.uuid4().hex[:8]}",
        first_name="Pat",
        last_name="Member",
        email=f"pat-{uuid.uuid4().hex[:8]}@dept.example",
        password_hash=hash_password(PASSWORD),
        must_change_password=must_change,
        password_changed_at=datetime.now(timezone.utc) - timedelta(days=age_days),
        oauth_provider=linked,
        oauth_subject="old-subject" if linked else None,
    )
    db.add(user)
    await db.commit()
    return org, user


async def _provider_token(db, user, provider="google") -> str:
    response = await auth_ep._finish_oauth_login(
        db, user, _request(f"/api/v1/auth/oauth/{provider}/callback"), provider
    )
    jar: SimpleCookie = SimpleCookie()
    for name, value in response.raw_headers:
        if name == b"set-cookie":
            jar.load(value.decode())
    return jar["access_token"].value


async def _password_token(db, user) -> str:
    access, _ = await AuthService(db).create_user_tokens(user)
    return access


async def _open(db, token, path="/api/v1/events"):
    request = _request(path)
    return request, await deps.get_current_user(request, None, token, db)


async def _me(db, token) -> dict:
    request, user = await _open(db, token, "/api/v1/auth/me")
    return await auth_ep.get_current_user_info(request, user, db)


@pytest.mark.integration
class TestTheGates:
    @pytest.mark.parametrize("provider", ["google", "microsoft", "authentik"])
    async def test_a_flagged_member_gets_in_through_a_provider(
        self, db_session, provider
    ):
        _, user = await _seed(db_session, provider=provider)
        token = await _provider_token(db_session, user, provider)

        _, resolved = await _open(db_session, token)
        assert resolved.id == user.id
        me = await _me(db_session, token)
        assert me["must_change_password"] is False
        assert me["sign_in_provider"] == provider

    async def test_the_same_member_must_still_change_a_password_they_use(
        self, db_session
    ):
        _, user = await _seed(db_session)
        await _provider_token(db_session, user)
        token = await _password_token(db_session, user)

        with pytest.raises(HTTPException) as exc:
            await _open(db_session, token)
        assert exc.value.status_code == 403
        me = await _me(db_session, token)
        assert me["must_change_password"] is True
        assert me["sign_in_provider"] is None

    async def test_an_expired_password_does_not_stop_a_provider_sign_in(
        self, db_session
    ):
        age = settings.HIPAA_MAXIMUM_PASSWORD_AGE_DAYS + 100
        _, user = await _seed(db_session, age_days=age, must_change=False)
        user.password_expiry_notified_at = datetime.now(timezone.utc) - timedelta(
            days=settings.HIPAA_PASSWORD_EXPIRY_GRACE_DAYS + 1
        )
        await db_session.commit()

        token = await _provider_token(db_session, user)
        assert (await _me(db_session, token))["password_expired"] is False
        await _open(db_session, token)

        with pytest.raises(HTTPException) as exc:
            await _open(db_session, await _password_token(db_session, user))
        assert exc.value.status_code == 403

    async def test_a_provider_sign_in_does_not_start_the_expiry_grace(self, db_session):
        age = settings.HIPAA_MAXIMUM_PASSWORD_AGE_DAYS + 1
        _, user = await _seed(db_session, age_days=age, must_change=False)

        await _open(db_session, await _provider_token(db_session, user))

        assert user.password_expiry_notified_at is None

    async def test_a_renewed_session_is_still_a_provider_one(self, db_session):
        _, user = await _seed(db_session)
        service = AuthService(db_session)
        _, refresh = await service.create_user_tokens(user, sign_in_provider="google")

        access, _ = await service.refresh_access_token(refresh)

        await _open(db_session, access)


@pytest.mark.integration
class TestTheSecondFactor:
    """The app's own 2FA stays in front of a provider sign-in, and passing it
    must not turn the session into a password one."""

    async def test_the_session_after_2fa_is_a_provider_one(self, db_session):
        _, user = await _seed(db_session)
        user.mfa_enabled = True
        user.mfa_secret = pyotp.random_base32()
        await db_session.commit()

        response = await auth_ep._finish_oauth_login(
            db_session, user, _request("/api/v1/auth/oauth/google/callback"), "google"
        )
        assert not [
            v
            for k, v in response.raw_headers
            if k == b"set-cookie" and b"access_token=" in v
        ]
        fragment = parse_qs(urlparse(response.headers["location"]).fragment)

        with patch.object(auth_ep, "_audit_sign_in", new=AsyncMock()) as audit:
            done = await auth_ep.mfa_login(
                MFALogin(
                    temp_token=fragment["mfa_token"][0],
                    code=pyotp.TOTP(user.mfa_secret).now(),
                ),
                _request("/api/v1/auth/mfa/login"),
                db_session,
            )
        jar: SimpleCookie = SimpleCookie()
        for name, value in done.raw_headers:
            if name == b"set-cookie":
                jar.load(value.decode())

        await _open(db_session, jar["access_token"].value)
        # The trail must not say a password was used.
        assert audit.await_args.args[4] == {"method": "google+totp"}

    def test_a_password_challenge_names_no_provider(self):
        assert "provider" not in decode_token(create_mfa_pending_token("u"))


@pytest.mark.integration
class TestTheBackupPassword:
    async def _ask(self, db, user, *, can_send=True):
        tasks = BackgroundTasks()
        with patch(
            "app.services.email_service.EmailService.can_send",
            new_callable=property,
            fget=lambda _self: can_send,
        ):
            answer = await auth_ep.email_password_link(
                _request("/api/v1/auth/password-link"), tasks, user, db
            )
        return answer, tasks

    async def test_a_link_sets_a_password_without_the_old_one(self, db_session):
        _, user = await _seed(db_session)
        with patch.object(
            auth_ep.AuthService,
            "create_password_reset_token",
            autospec=True,
            side_effect=AuthService.create_password_reset_token,
        ) as create:
            answer, tasks = await self._ask(db_session, user)
            assert create.await_args.kwargs["email"] == user.email
        assert answer.sent is True
        assert len(tasks.tasks) == 2

        # The raw token leaves only by email; mint one the same way to use it.
        user.password_reset_token = None
        user.password_reset_expires_at = None
        await db_session.flush()
        service = AuthService(db_session)
        _, raw = await service.create_password_reset_token(
            user.email, str(user.organization_id)
        )
        ok, error = await service.reset_password_with_token(raw, NEW_PASSWORD)
        assert ok, error
        assert user.must_change_password is False

    async def test_a_second_ask_says_nothing_was_sent(self, db_session):
        _, user = await _seed(db_session)
        await self._ask(db_session, user)
        answer, tasks = await self._ask(db_session, user)
        assert answer.sent is False
        assert tasks.tasks == []

    async def test_it_says_so_when_email_is_off(self, db_session):
        _, user = await _seed(db_session)
        with pytest.raises(HTTPException) as exc:
            await self._ask(db_session, user, can_send=False)
        assert exc.value.status_code == 400

    async def test_a_provider_member_with_no_password_can_create_one(self, db_session):
        _, user = await _seed(db_session, linked="google")
        user.password_hash = None
        await db_session.commit()
        _, raw = await AuthService(db_session).create_password_reset_token(
            user.email, str(user.organization_id)
        )
        assert raw

    async def test_a_record_nobody_signs_in_to_gets_no_link(self, db_session):
        _, user = await _seed(db_session)
        user.password_hash = None
        await db_session.commit()
        assert await AuthService(db_session).create_password_reset_token(
            user.email, str(user.organization_id)
        ) == (None, None)


@pytest.mark.integration
class TestTheExpiryNotice:
    async def _told(self, db):
        with patch(
            "app.utils.security_notifications.notify_security_event", new=AsyncMock()
        ) as notify:
            await scheduled_tasks.run_notify_expired_passwords(db)
        return {str(c.args[1].id) for c in notify.await_args_list}

    async def test_a_member_on_a_live_provider_is_not_told(
        self, db_session, monkeypatch
    ):
        age = settings.HIPAA_MAXIMUM_PASSWORD_AGE_DAYS + 5
        _, linked = await _seed(db_session, age_days=age, linked="google")
        _, unlinked = await _seed(db_session, age_days=age)
        monkeypatch.setattr(
            oauth_service, "sso_provider_is_live", lambda name: name == "google"
        )

        told = await self._told(db_session)

        assert str(linked.id) not in told
        assert str(unlinked.id) in told

    async def test_a_member_is_told_once_the_provider_is_off(
        self, db_session, monkeypatch
    ):
        age = settings.HIPAA_MAXIMUM_PASSWORD_AGE_DAYS + 5
        _, linked = await _seed(db_session, age_days=age, linked="google")
        monkeypatch.setattr(oauth_service, "sso_provider_is_live", lambda _name: False)
        assert str(linked.id) in await self._told(db_session)

    async def test_a_member_is_told_once_their_address_cannot_use_it(
        self, db_session, monkeypatch
    ):
        age = settings.HIPAA_MAXIMUM_PASSWORD_AGE_DAYS + 5
        _, linked = await _seed(db_session, age_days=age, linked="google")
        monkeypatch.setattr(oauth_service, "sso_provider_is_live", lambda _name: True)
        monkeypatch.setattr(settings, "GOOGLE_ALLOWED_DOMAINS", "elsewhere.example")
        assert str(linked.id) in await self._told(db_session)

    async def test_a_member_is_told_once_the_department_is_back_on_passwords(
        self, db_session, monkeypatch
    ):
        age = settings.HIPAA_MAXIMUM_PASSWORD_AGE_DAYS + 5
        _, linked = await _seed(
            db_session, provider="local", age_days=age, linked="google"
        )
        monkeypatch.setattr(oauth_service, "sso_provider_is_live", lambda _name: True)
        assert str(linked.id) in await self._told(db_session)


@pytest.mark.integration
class TestChangingProvider:
    async def _link(self, db, user, org, provider, subject="new-subject"):
        # The lookup takes the oldest active organization; this test's is not it.
        await db.execute(
            text("UPDATE organizations SET active = 0 WHERE id <> :id"), {"id": org.id}
        )
        return await oauth_service._link_existing_user(
            db, user.email, subject, provider
        )

    async def test_the_link_moves_to_the_provider_the_department_now_uses(
        self, db_session
    ):
        org, user = await _seed(db_session, provider="microsoft", linked="google")
        resolved, reason = await self._link(db_session, user, org, "microsoft")
        assert (resolved, reason) == (user, None)
        assert (user.oauth_provider, user.oauth_subject) == ("microsoft", "new-subject")

    @pytest.mark.parametrize("linked", ["google", None])
    async def test_a_member_with_2fa_is_linked_only_once_they_pass_it(
        self, db_session, linked
    ):
        """Holding the outside account must not be enough to replace the link."""
        org, user = await _seed(db_session, provider="microsoft", linked=linked)
        user.mfa_enabled = True
        user.mfa_secret = pyotp.random_base32()
        await db_session.commit()
        before = (user.oauth_provider, user.oauth_subject)

        assert await self._link(db_session, user, org, "microsoft") == (user, None)
        response = await auth_ep._finish_oauth_login(
            db_session,
            user,
            _request("/api/v1/auth/oauth/microsoft/callback"),
            "microsoft",
            "new-subject",
        )
        token = parse_qs(urlparse(response.headers["location"]).fragment)["mfa_token"]
        login = _request("/api/v1/auth/mfa/login")
        with pytest.raises(HTTPException):
            await auth_ep.mfa_login(
                MFALogin(temp_token=token[0], code="not-it"), login, db_session
            )
        await db_session.refresh(user)
        assert (user.oauth_provider, user.oauth_subject) == before

        await auth_ep.mfa_login(
            MFALogin(temp_token=token[0], code=pyotp.TOTP(user.mfa_secret).now()),
            login,
            db_session,
        )
        await db_session.refresh(user)
        assert (user.oauth_provider, user.oauth_subject) == ("microsoft", "new-subject")

    async def test_a_provider_the_department_does_not_use_cannot_take_it(
        self, db_session
    ):
        org, user = await _seed(db_session, provider="google", linked="google")
        assert await self._link(db_session, user, org, "microsoft") == (
            None,
            "account_conflict",
        )
        assert user.oauth_provider == "google"

    async def test_another_account_at_the_same_provider_is_still_refused(
        self, db_session
    ):
        org, user = await _seed(db_session, provider="google", linked="google")
        assert await self._link(db_session, user, org, "google") == (
            None,
            "account_conflict",
        )


@pytest.mark.unit
class TestTheWelcomeEmail:
    @pytest.fixture(autouse=True)
    def _google_is_live(self, monkeypatch):
        monkeypatch.setattr(
            oauth_service, "sso_provider_is_live", lambda name: name == "google"
        )
        monkeypatch.setattr(settings, "GOOGLE_ALLOWED_DOMAINS", "dept.example")

    @staticmethod
    def _org(provider):
        return SimpleNamespace(settings={"auth": {"provider": provider}})

    def test_names_the_button_for_an_address_that_can_use_it(self):
        button = oauth_service.sign_in_button_for(self._org("google"), "a@Dept.example")
        assert button == "Sign in with Google"

    @pytest.mark.parametrize(
        ("provider", "email"),
        [
            ("google", "a@elsewhere.example"),
            ("local", "a@dept.example"),
            ("microsoft", "a@dept.example"),
        ],
    )
    def test_names_none_for_a_member_who_has_only_a_password(self, provider, email):
        assert oauth_service.sign_in_button_for(self._org(provider), email) is None

    def test_an_organization_with_no_settings_uses_passwords(self):
        assert oauth_service.chosen_provider(MagicMock(settings=None)) == "local"

    def test_the_card_escapes_the_address(self):
        assert "<b>" not in provider_sign_in_block_html("Sign in with Google", "<b>@x")
        assert '"Sign in with Google"' in provider_sign_in_block_text(
            "Sign in with Google", "a@dept.example"
        )
