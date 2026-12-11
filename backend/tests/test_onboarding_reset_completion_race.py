"""A reset refuses when setup was completed while it was on its way (ONB2-13).

``POST /onboarding/reset`` checks ``is_completed`` once, at the top, and then
spends a durable audit write and an owner lookup before its first delete. A
Finish pressed in another tab that commits in that window was not seen: the
reset went on and erased the installation that had just been completed, which
the opening check exists to forbid.

The reset now ends the transaction its earlier reads opened, takes the
onboarding status row's lock (the lock completion takes before its own check)
and reads the status again before deleting anything.
"""

import uuid
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi import HTTPException
from sqlalchemy import Delete, select, text
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.requests import Request

from app.api.v1 import onboarding as onboarding_ep
from app.core.database import database_manager
from app.models.user import User


@pytest.mark.unit
class TestTheStatusIsReadAgainUnderTheLock:
    async def test_a_completion_in_the_window_refuses_the_reset(self):
        statements = []
        order = []

        async def record(statement, *args, **kwargs):
            statements.append(statement)
            order.append("lock" if "FOR UPDATE" in str(statement) else "statement")

        db = MagicMock()
        db.execute = AsyncMock(side_effect=record)
        db.commit = AsyncMock(side_effect=lambda: order.append("commit"))
        db.rollback = AsyncMock()

        readings = iter([False, True])

        async def status_read(*args, **kwargs):
            order.append("read")
            return SimpleNamespace(is_completed=next(readings))

        with patch.object(
            onboarding_ep.OnboardingService,
            "get_onboarding_status",
            new=status_read,
        ), patch.object(
            onboarding_ep, "validate_session", new=AsyncMock()
        ), patch.object(
            onboarding_ep, "_require_owner_authority", new=AsyncMock()
        ), patch(
            "app.core.audit.log_audit_event", new=AsyncMock()
        ), patch.object(
            onboarding_ep, "_audit_reset_durably", new=AsyncMock()
        ):
            with pytest.raises(HTTPException) as exc:
                await onboarding_ep.reset_onboarding(
                    request=MagicMock(), db=db, current_user=None
                )

        assert exc.value.status_code == 400
        assert not [
            s for s in statements if isinstance(s, Delete)
        ], "the reset deleted rows after setup had been completed"
        # The second reading is taken after the lock, in a transaction opened
        # after the commit, so it cannot answer from an older snapshot.
        assert order == ["read", "commit", "lock", "read"]


def _request(session_id: str, csrf: str) -> Request:
    return Request(
        {
            "type": "http",
            "method": "POST",
            "path": "/",
            "headers": [
                (b"x-session-id", session_id.encode()),
                (b"x-csrf-token", csrf.encode()),
            ],
            "client": ("127.0.0.1", 1),
        }
    )


class _StopBeforeTheFirstRealDelete(Exception):
    """Raised where the reset would start deleting tenant rows.

    The race is observed on the real database, but neither outcome may commit
    a reset there: the unfixed handler reaches this and rolls back, and the
    fixed one refuses before it.
    """


@pytest.mark.integration
class TestARealCompletionIsSeen:
    async def test_a_completion_committed_mid_reset_refuses_it(self, db_session):
        # `db_session` is taken only for its `_initialize_database` dependency;
        # the race needs two independently-committing connections.
        marker = uuid.uuid4().hex[:8]
        session_id = f"reset-race-{marker}"
        csrf = f"csrf-{marker}"

        async with database_manager.engine.connect() as setup_conn:
            async with setup_conn.begin():
                await setup_conn.execute(text("DELETE FROM onboarding_status"))
                await setup_conn.execute(
                    text(
                        "INSERT INTO onboarding_status "
                        "(id, singleton, current_step, steps_completed, "
                        "is_completed) VALUES (:id, 1, 9, '{}', 0)"
                    ),
                    {"id": str(uuid.uuid4())},
                )
                await setup_conn.execute(
                    text(
                        "INSERT INTO onboarding_sessions "
                        "(id, session_id, data, ip_address, expires_at) "
                        "VALUES (:id, :sid, :data, '127.0.0.1', :exp)"
                    ),
                    {
                        "id": str(uuid.uuid4()),
                        "sid": session_id,
                        "data": '{"csrf_token": "%s"}' % csrf,
                        "exp": datetime.now(timezone.utc) + timedelta(minutes=30),
                    },
                )

        async def owner_lookup(db, current_user, detail):
            # The real check reads the users table, which opens the read
            # snapshot a later plain read would answer from.
            await db.execute(select(User.id).limit(1))

        completed = False

        async def finish_in_another_tab(*args, **kwargs):
            nonlocal completed
            if completed:
                return
            completed = True
            async with database_manager.engine.connect() as other:
                async with other.begin():
                    await other.execute(
                        text("UPDATE onboarding_status SET is_completed = 1")
                    )

        try:
            async with database_manager.engine.connect() as conn:
                db = AsyncSession(bind=conn, expire_on_commit=False)
                try:
                    with patch.object(
                        onboarding_ep, "_require_owner_authority", new=owner_lookup
                    ), patch.object(
                        onboarding_ep,
                        "_audit_reset_durably",
                        new=finish_in_another_tab,
                    ), patch(
                        "app.services.location_service.release_location_references",
                        new=AsyncMock(side_effect=_StopBeforeTheFirstRealDelete),
                    ):
                        with pytest.raises(HTTPException) as exc:
                            await onboarding_ep.reset_onboarding(
                                request=_request(session_id, csrf),
                                db=db,
                                current_user=None,
                            )
                finally:
                    await db.close()

            assert exc.value.status_code == 400, (
                f"the reset answered {exc.value.status_code}: it went on to "
                "delete after setup was completed in another tab"
            )
            async with database_manager.engine.connect() as check_conn:
                remaining = (
                    (
                        await check_conn.execute(
                            text("SELECT is_completed FROM onboarding_status")
                        )
                    )
                    .scalars()
                    .all()
                )
            assert remaining == [1]
        finally:
            async with database_manager.engine.connect() as cleanup_conn:
                async with cleanup_conn.begin():
                    await cleanup_conn.execute(
                        text("DELETE FROM onboarding_sessions WHERE session_id = :s"),
                        {"s": session_id},
                    )
                    await cleanup_conn.execute(text("DELETE FROM onboarding_status"))
