"""An emailed password link must work the moment it is sent.

FastAPI runs background tasks before the ``get_db`` dependency commits. With
the link's token uncommitted, a member who opened the email promptly was told
the link was invalid, and withdrawing a link that failed to send waited on the
request's own row lock, so the member could not ask again for half an hour.

Driven through the real routes on real connections, since a rolled-back
single-session test sees its own uncommitted token.
"""

import uuid
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest
from fastapi import Depends, FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import get_current_active_user
from app.api.v1.endpoints.auth import router
from app.core.config import settings
from app.core.database import database_manager, get_db
from app.models.user import User
from app.services.email_service import EmailService
from tests.audit_cleanup import discard_committed_audit_rows

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures("_initialize_database")]


@pytest.fixture
async def member():
    org_id, user_id = str(uuid.uuid4()), str(uuid.uuid4())
    email = f"link-{user_id[:8]}@test.com"
    async with database_manager.engine.begin() as conn:
        # /forgot-password serves the oldest active organization.
        await conn.execute(
            text(
                "INSERT INTO organizations "
                "(id, name, organization_type, slug, timezone, active, created_at) "
                "VALUES (:o, 'Link Dept', 'fire_department', :slug, 'UTC', 1, "
                "'1990-01-01 00:00:00')"
            ),
            {"o": org_id, "slug": f"link-{org_id[:8]}"},
        )
    async with database_manager.session_factory() as db:
        db.add(
            User(
                id=user_id,
                organization_id=org_id,
                username=f"link-{user_id[:8]}",
                first_name="Link",
                last_name="Member",
                email=email,
                password_hash="hashed",
            )
        )
        await db.commit()

    yield SimpleNamespace(org_id=org_id, user_id=user_id, email=email)

    await discard_committed_audit_rows("organization_id = :o", {"o": org_id})
    async with database_manager.engine.begin() as conn:
        for table in ("message_history", "notification_logs", "users"):
            await conn.execute(
                text(f"DELETE FROM {table} WHERE organization_id = :o"), {"o": org_id}
            )
        await conn.execute(
            text("DELETE FROM organizations WHERE id = :o"), {"o": org_id}
        )


def _app(user_id: str) -> FastAPI:
    app = FastAPI()
    app.include_router(router, prefix="/auth")

    async def signed_in(db: AsyncSession = Depends(get_db)) -> User:
        return (await db.execute(select(User).where(User.id == user_id))).scalar_one()

    app.dependency_overrides[get_current_active_user] = signed_in
    return app


async def _stored_token(user_id: str) -> str | None:
    async with database_manager.engine.connect() as conn:
        return (
            await conn.execute(
                text("SELECT password_reset_token FROM users WHERE id = :u"),
                {"u": user_id},
            )
        ).scalar()


@pytest.mark.parametrize("route", ["/auth/password-link", "/auth/forgot-password"])
@pytest.mark.parametrize("delivered", [True, False])
async def test_the_link_is_live_when_sent_and_withdrawn_when_it_is_not(
    member, route, delivered
):
    seen: list[str | None] = []

    async def send(*_args, **_kwargs) -> bool:
        seen.append(await _stored_token(member.user_id))
        return delivered

    with (
        patch.object(settings, "EMAIL_ENABLED", True),
        patch.object(
            EmailService, "send_password_reset_email", AsyncMock(side_effect=send)
        ),
    ):
        async with AsyncClient(
            # Its own address: the reset limit is counted per address.
            transport=ASGITransport(
                app=_app(member.user_id),
                client=(f"2001:db8::{uuid.uuid4().hex[:4]}", 1),
            ),
            base_url="http://test",
        ) as client:
            response = await client.post(route, json={"email": member.email})

    assert response.status_code == 200, response.text
    assert len(seen) == 1
    assert seen[0] is not None, "link sent before it was stored"
    assert (await _stored_token(member.user_id) is not None) is delivered
