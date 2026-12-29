"""The account recovery script changes a password the way the app does.

It stopped with a traceback on a weak one, left old sessions signed in, kept no history
and recorded nothing in the audit log.
"""

import importlib.util
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import AsyncMock

import pytest
from sqlalchemy import func, select

from app.core.security import hash_password, verify_password
from app.models.audit import AuditLog
from app.models.user import Organization, PasswordHistory
from app.models.user import Session as UserSession
from app.models.user import User

pytestmark = pytest.mark.integration

_SCRIPT = Path(__file__).parents[1] / "scripts" / "reset_login_lockout.py"
OLD = "Old-Passw0rd!2026"
NEW = "New-Passw0rd!2026"


@pytest.fixture
def script(db_session, monkeypatch):
    spec = importlib.util.spec_from_file_location("reset_login_lockout", _SCRIPT)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)

    @asynccontextmanager
    async def session():
        yield db_session

    monkeypatch.setattr(module, "async_session_factory", session)
    # The fixture rolls the test's own transaction back.
    monkeypatch.setattr(db_session, "commit", AsyncMock(side_effect=db_session.flush))
    return module


@pytest.fixture
async def user(db_session):
    org = Organization(name="Reset Test", slug="reset-test")
    db_session.add(org)
    await db_session.flush()
    member = User(
        organization_id=org.id,
        username="reset.tester",
        email="reset.tester@example.org",
        first_name="Reset",
        last_name="Tester",
        password_hash=hash_password(OLD),
        failed_login_attempts=5,
    )
    db_session.add(member)
    await db_session.flush()
    db_session.add(
        UserSession(
            user_id=member.id,
            token="t",
            expires_at=datetime.now(timezone.utc) + timedelta(hours=1),
        )
    )
    return member


async def _count(db, model, *where):
    return await db.scalar(select(func.count()).select_from(model).where(*where))


async def test_a_reset_ends_sessions_and_is_recorded(script, db_session, user):
    assert await script._run("reset.tester", False, NEW, None) == 0

    assert verify_password(NEW, user.password_hash)[0]
    assert user.failed_login_attempts == 0
    assert await _count(db_session, UserSession, UserSession.user_id == user.id) == 0
    history = PasswordHistory.user_id == user.id
    assert await _count(db_session, PasswordHistory, history) == 1
    entry = await db_session.scalar(select(AuditLog).order_by(AuditLog.id.desc()))
    assert entry.event_type == "admin_password_reset"
    assert entry.event_data["target_user_id"] == user.id
    assert NEW not in str(entry.event_data)


async def test_a_weak_password_is_refused(script, db_session, user, capsys):
    assert await script._run("reset.tester", False, "password", None) == 1

    assert verify_password(OLD, user.password_hash)[0]
    assert "at least" in capsys.readouterr().out


async def test_an_unlock_is_recorded(script, db_session, user):
    assert await script._run("reset.tester", True, None, None) == 0

    entry = await db_session.scalar(select(AuditLog).order_by(AuditLog.id.desc()))
    assert entry.event_type == "account_lockout_cleared"


def test_passwords_can_be_typed_instead_of_put_on_the_command_line(monkeypatch):
    # A command line is kept in the shell's history and shown by `ps`.
    spec = importlib.util.spec_from_file_location("reset_login_lockout", _SCRIPT)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    ran = AsyncMock(return_value=0)
    monkeypatch.setattr(module, "_run", ran)
    monkeypatch.setattr(module, "database_manager", AsyncMock())
    monkeypatch.setattr("getpass.getpass", lambda _prompt: NEW)
    monkeypatch.setattr("sys.argv", ["reset", "chief", "--set-password"])

    assert module.main() == 0

    ran.assert_awaited_once_with("chief", False, NEW, None)
