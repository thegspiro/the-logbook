"""A failed bell insert discards only the bell row (NOTIF2-17).

``log_notification`` is called mid-request by senders that still hold work of
their own in the session: an audit row written after the action, the event an
update just saved. It used to roll the whole session back when its own insert
failed, which threw that work away and expired every loaded object, so the
email sent next read an expired event and failed too. Only a real database
shows the caller's row surviving.
"""

import uuid

import pytest
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.notification import NotificationLog
from app.services.notifications_service import NotificationsService

pytestmark = [pytest.mark.integration]


async def _org(db: AsyncSession) -> str:
    org_id = str(uuid.uuid4())
    await db.execute(
        text(
            "INSERT INTO organizations (id, name, organization_type, slug, timezone) "
            "VALUES (:id, 'Test Dept', 'fire_department', :slug, 'UTC')"
        ),
        {"id": org_id, "slug": f"test-{org_id[:8]}"},
    )
    return org_id


async def test_the_callers_pending_row_survives_a_failed_bell_insert(
    db_session: AsyncSession,
):
    org_id = await _org(db_session)
    await db_session.flush()
    callers_row = NotificationLog(
        organization_id=org_id,
        channel="email",
        subject="written by the caller before notifying",
        message="body",
    )
    db_session.add(callers_row)

    # recipient_id names no member, so the bell's own insert fails on its key.
    log, err = await NotificationsService(db_session).log_notification(
        org_id,
        {
            "channel": "in_app",
            "recipient_id": str(uuid.uuid4()),
            "subject": "bell",
            "message": "body",
        },
    )

    assert log is None
    assert err
    subjects = (
        (
            await db_session.execute(
                select(NotificationLog.subject).where(
                    NotificationLog.organization_id == org_id
                )
            )
        )
        .scalars()
        .all()
    )
    assert subjects == ["written by the caller before notifying"]
