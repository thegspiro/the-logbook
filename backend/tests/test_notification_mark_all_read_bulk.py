"""Mark-all-read is one UPDATE, not a load of every unread row (NOTIF2-35).

Both "mark all as read" paths selected every unread ``notification_logs`` row
the filter matched — the org-wide sweep across every channel, for a
department that had never cleared its Send Log, is the whole table — loaded
each into the session and flipped ``read`` in Python. The per-category path
beside them already issued a single ``UPDATE``. These hold both to the same
shape, and pin which rows the UPDATE touches, since the filter is a SQL
predicate a mocked session cannot check.
"""

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import event, select

from app.models.notification import NotificationLog
from app.models.user import Organization, User
from app.services.notifications_service import NotificationsService

pytestmark = pytest.mark.integration


async def _make_org(db):
    org = Organization(name="Bulk Read FD", slug=f"bulk-{uuid.uuid4().hex[:8]}")
    db.add(org)
    await db.flush()
    return org


async def _make_user(db, org, label):
    suffix = uuid.uuid4().hex[:8]
    user = User(
        organization_id=org.id,
        username=f"{label}-{suffix}",
        email=f"{label}-{suffix}@example.org",
        first_name=label.title(),
        last_name="Member",
    )
    db.add(user)
    await db.flush()
    return user


async def _log(db, org, recipient, *, channel="in_app", read=False, read_at=None):
    entry = NotificationLog(
        organization_id=org.id,
        recipient_id=recipient.id,
        recipient_email=recipient.email,
        channel=channel,
        subject="Drill",
        message="Bring turnout gear.",
        read=read,
        read_at=read_at,
        delivered=True,
    )
    db.add(entry)
    await db.flush()
    return entry


async def _state(db, entry):
    row = (
        await db.execute(
            select(NotificationLog.read, NotificationLog.read_at).where(
                NotificationLog.id == entry.id
            )
        )
    ).one()
    return row.read, row.read_at


class _Statements:
    """The SQL the session sends while the block runs."""

    def __init__(self, db):
        self.db = db
        self.sent: list[str] = []

    def _record(self, conn, cursor, statement, parameters, context, executemany):
        self.sent.append(" ".join(statement.split()).lower())

    async def __aenter__(self):
        self.conn = (await self.db.connection()).sync_connection
        event.listen(self.conn, "before_cursor_execute", self._record)
        return self

    async def __aexit__(self, *exc):
        event.remove(self.conn, "before_cursor_execute", self._record)

    def selects_from_logs(self):
        return [
            s
            for s in self.sent
            if s.startswith("select") and "from notification_logs" in s
        ]


async def _world(db):
    org = await _make_org(db)
    elsewhere = await _make_org(db)
    me = await _make_user(db, org, "me")
    colleague = await _make_user(db, org, "colleague")
    stranger = await _make_user(db, elsewhere, "stranger")
    earlier = datetime.now(UTC).replace(microsecond=0) - timedelta(days=3)
    return {
        "org": org,
        "me": me,
        "mine_in_app": await _log(db, org, me),
        "mine_in_app_2": await _log(db, org, me),
        "mine_already_read": await _log(db, org, me, read=True, read_at=earlier),
        "mine_email": await _log(db, org, me, channel="email"),
        "colleague_in_app": await _log(db, org, colleague),
        "other_org": await _log(db, elsewhere, stranger),
        "earlier": earlier,
    }


class TestMarkAllUserNotificationsRead:
    async def test_marks_only_the_members_unread_in_app_rows(self, db_session):
        w = await _world(db_session)
        service = NotificationsService(db_session)

        async with _Statements(db_session) as statements:
            marked = await service.mark_all_user_notifications_read(
                w["org"].id, w["me"].id
            )

        assert marked == 2
        assert statements.selects_from_logs() == []
        for name in ("mine_in_app", "mine_in_app_2"):
            read, read_at = await _state(db_session, w[name])
            assert read is True, name
            assert read_at is not None, name
        assert await _state(db_session, w["mine_already_read"]) == (
            True,
            w["earlier"].replace(tzinfo=None),
        )
        for name in ("mine_email", "colleague_in_app", "other_org"):
            assert await _state(db_session, w[name]) == (False, None), name


class TestMarkAllLogsRead:
    async def test_the_members_own_sweep_covers_every_channel(self, db_session):
        w = await _world(db_session)
        service = NotificationsService(db_session)

        async with _Statements(db_session) as statements:
            marked = await service.mark_all_logs_read(
                w["org"].id, recipient_id=w["me"].id
            )

        assert marked == 3
        assert statements.selects_from_logs() == []
        for name in ("mine_in_app", "mine_in_app_2", "mine_email"):
            assert (await _state(db_session, w[name]))[0] is True, name
        for name in ("colleague_in_app", "other_org"):
            assert await _state(db_session, w[name]) == (False, None), name

    async def test_the_organization_sweep_stays_in_the_organization(
        self, db_session
    ):
        w = await _world(db_session)
        service = NotificationsService(db_session)

        async with _Statements(db_session) as statements:
            marked = await service.mark_all_logs_read(w["org"].id)

        assert marked == 4
        assert statements.selects_from_logs() == []
        for name in ("mine_in_app", "mine_in_app_2", "mine_email", "colleague_in_app"):
            assert (await _state(db_session, w[name]))[0] is True, name
        assert await _state(db_session, w["mine_already_read"]) == (
            True,
            w["earlier"].replace(tzinfo=None),
        )
        assert await _state(db_session, w["other_org"]) == (False, None)
