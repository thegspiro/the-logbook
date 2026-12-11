"""
App review B21 pass 9: the welcome email's log lines name the member by id.

Adding a member with a welcome email logged their username when the email was
requested, and their email address when it could not be sent. An id answers
both questions, and an address is personal information the log has no need
for (pitfall #33, second half).
"""

import uuid

import pytest
from fastapi import BackgroundTasks
from loguru import logger
from starlette.requests import Request

from app.models.user import Organization, Position, User, UserStatus

pytestmark = [pytest.mark.integration]


def _request() -> Request:
    return Request(
        {
            "type": "http",
            "headers": [],
            "client": ("127.0.0.1", 1),
            "method": "POST",
            "path": "/",
            "query_string": b"",
        }
    )


async def _admin(db) -> User:
    org = Organization(
        id=str(uuid.uuid4()),
        name="Pass 9",
        slug=f"p9-{uuid.uuid4().hex[:8]}",
        timezone="UTC",
        settings={},
    )
    db.add(org)
    await db.flush()
    position = Position(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        name=f"P {uuid.uuid4().hex[:6]}",
        slug=f"p_{uuid.uuid4().hex[:6]}",
        permissions=["*"],
    )
    db.add(position)
    tag = uuid.uuid4().hex[:10]
    admin = User(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        username=f"u-{tag}",
        email=f"{tag}@p9.test",
        first_name="Pat",
        last_name="Lee",
        password_hash="x",
        status=UserStatus.ACTIVE,
    )
    admin.positions = [position]
    db.add(admin)
    await db.flush()
    return admin


async def test_the_welcome_email_logs_name_the_member_by_id(db_session, monkeypatch):
    from app.api.v1.endpoints import users as users_ep
    from app.schemas.user import AdminUserCreate
    from app.services.email_service import EmailService

    async def can_send(db, organization_id):
        return True

    async def not_breached(password):
        return True, None

    async def same_session():
        yield db_session

    async def send_fails(self, *args, **kwargs):
        raise RuntimeError("smtp unavailable")

    monkeypatch.setattr(users_ep, "welcome_email_can_send", can_send)
    monkeypatch.setattr(
        "app.core.breached_password.check_password_not_breached", not_breached
    )
    monkeypatch.setattr(users_ep.database_manager, "get_session", same_session)
    monkeypatch.setattr(EmailService, "send_welcome_email", send_fails)

    admin = await _admin(db_session)
    username = f"new{uuid.uuid4().hex[:6]}"
    address = f"{uuid.uuid4().hex[:8]}@example.org"
    data = AdminUserCreate(
        username=username,
        email=address,
        first_name="New",
        last_name="Member",
        send_welcome_email=True,
    )

    lines: list[str] = []
    sink = logger.add(lambda message: lines.append(str(message)), level="DEBUG")
    try:
        tasks = BackgroundTasks()
        created = await users_ep.create_member(
            user_data=data,
            background_tasks=tasks,
            request=_request(),
            db=db_session,
            current_user=admin,
            access_token=None,
        )
        for task in tasks.tasks:
            await task()
    finally:
        logger.remove(sink)

    welcome = [line for line in lines if "elcome email" in line]
    assert any("requested" in line for line in welcome), lines
    assert any("Failed to send" in line for line in welcome), lines
    for line in welcome:
        assert str(created.id) in line
        assert address not in line
        assert username not in line
