"""A security notice must not hold the organization row while its email sends.

FastAPI runs background tasks before the ``get_db`` dependency commits, so
anything the request left uncommitted is still locked while they run. The
in-app notice's foreign key takes a share lock on the ``organizations`` row,
and the email task needs that same lock for its Message History row. A
settings save arriving in between queues for the row ahead of the email task:
the save waits on the request, the request waits on its own email task, and
the email task waits on the save. MySQL sees no deadlock, because one of the
three waits is in the application, so all of them hang until the lock wait
times out and the save fails with a 500.

Driven through the real route on real connections: a rolled-back
single-session test has only one transaction and cannot wait on itself.
"""

import asyncio
import uuid
from types import SimpleNamespace
from unittest.mock import patch

import pyotp
import pytest
from fastapi import Depends, FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.dependencies import get_current_active_user
from app.api.v1.endpoints.auth import router
from app.core.config import settings
from app.core.database import database_manager, get_db
from app.models.user import User
from app.services import mfa_service
from app.services.email_service import EmailService
from tests.audit_cleanup import discard_committed_audit_rows

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures("_initialize_database")]

_LOCK_ORG = "SELECT id FROM organizations WHERE id = :o FOR UPDATE"


@pytest.fixture
async def enrolling_member():
    """A committed member who has started two-factor setup but not finished."""
    org_id, user_id = str(uuid.uuid4()), str(uuid.uuid4())
    secret = mfa_service.generate_secret()
    async with database_manager.engine.begin() as conn:
        await conn.execute(
            text(
                "INSERT INTO organizations "
                "(id, name, organization_type, slug, timezone) VALUES "
                "(:o, 'Lock Dept', 'fire_department', :slug, 'UTC')"
            ),
            {"o": org_id, "slug": f"lock-{org_id[:8]}"},
        )
    async with database_manager.session_factory() as db:
        db.add(
            User(
                id=user_id,
                organization_id=org_id,
                username=f"lock-{user_id[:8]}",
                first_name="Lock",
                last_name="Member",
                email=f"lock-{user_id[:8]}@test.com",
                password_hash="hashed",
                mfa_secret=secret,
            )
        )
        await db.commit()

    yield SimpleNamespace(org_id=org_id, user_id=user_id, secret=secret)

    # Matched on the event data: this event is written with neither a user nor an
    # organization in its columns, and a row left behind breaks the audit-chain
    # tests that run later. JSON_EXTRACT, because MariaDB has no ->> operator.
    await discard_committed_audit_rows(
        "event_type = 'mfa_enabled' "
        "AND JSON_UNQUOTE(JSON_EXTRACT(event_data, '$.user_id')) = :u",
        {"u": user_id},
    )
    async with database_manager.engine.begin() as conn:
        for table in ("message_history", "notification_logs", "users"):
            await conn.execute(
                text(f"DELETE FROM {table} WHERE organization_id = :o"), {"o": org_id}
            )
        await conn.execute(
            text("DELETE FROM organizations WHERE id = :o"), {"o": org_id}
        )


def _app(user_id: str) -> FastAPI:
    """The auth router with the real ``get_db``, signed in as ``user_id``."""
    app = FastAPI()
    app.include_router(router, prefix="/auth")

    async def signed_in(db: AsyncSession = Depends(get_db)) -> User:
        result = await db.execute(
            select(User).where(User.id == user_id).options(selectinload(User.positions))
        )
        return result.scalar_one()

    app.dependency_overrides[get_current_active_user] = signed_in
    return app


async def test_settings_save_during_two_factor_setup_does_not_wait_on_the_email(
    enrolling_member,
):
    """The save queues for the organization row just before the email is sent,
    and both finish."""
    member = enrolling_member
    save: asyncio.Task | None = None
    real_send = EmailService.send_email

    async def save_settings() -> None:
        async with database_manager.engine.connect() as conn:
            await conn.execute(text("SET SESSION innodb_lock_wait_timeout = 3"))
            try:
                await conn.execute(text(_LOCK_ORG), {"o": member.org_id})
            finally:
                await conn.rollback()
                # The connection goes back to the pool, and a later test that
                # drew it would give up on its own locks after three seconds.
                await conn.execute(
                    text("SET SESSION innodb_lock_wait_timeout = DEFAULT")
                )

    async def send_behind_a_save(self, *args, **kwargs):
        nonlocal save
        save = asyncio.create_task(save_settings())
        # Long enough for the save to reach MySQL and either finish or queue.
        await asyncio.sleep(0.3)
        return await real_send(self, *args, **kwargs)

    # Email on, with only the SMTP connection replaced: the Message History row
    # that needs the lock is written only for an email that was attempted.
    with (
        patch.object(settings, "EMAIL_ENABLED", True),
        patch.object(EmailService, "_smtp_send"),
        patch.object(EmailService, "send_email", send_behind_a_save),
    ):
        async with AsyncClient(
            transport=ASGITransport(app=_app(member.user_id)), base_url="http://test"
        ) as client:
            response = await client.post(
                "/auth/mfa/verify-setup",
                json={"code": pyotp.TOTP(member.secret).now()},
            )

    assert response.status_code == 200, response.text
    assert save is not None, "no security email was sent"
    # Raises 1205 (lock wait timeout) if the request held the row meanwhile.
    await save

    async with database_manager.engine.connect() as conn:
        counts = [
            (
                await conn.execute(
                    text(f"SELECT COUNT(*) FROM {table} WHERE organization_id = :o"),
                    {"o": member.org_id},
                )
            ).scalar()
            for table in ("notification_logs", "message_history")
        ]
    assert counts == [1, 1], "one in-app notice and one emailed copy"
