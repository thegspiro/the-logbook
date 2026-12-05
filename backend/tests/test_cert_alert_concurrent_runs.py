"""
A certification alert pressed while the daily run is going sends once.

``process_alerts`` reads the expiring and expired records, notifies, then
stamps the tier and commits at the end. The daily task and the officer's
"process alerts" route both reach it, and nothing serialized them: a second
run that read before the first committed found every tier unstamped and sent
each notice again (Pitfall #36).

Real connections, not ``db_session``: the race needs two transactions.
"""

import asyncio
import json
import uuid
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import database_manager
from app.services.cert_alert_service import CertAlertService

pytestmark = [pytest.mark.integration]

_HOLD_SECONDS = 0.5


async def _seed() -> str:
    org_id, user_id = str(uuid.uuid4()), str(uuid.uuid4())
    today = datetime.now(timezone.utc).date()
    async with database_manager.engine.connect() as conn:
        async with conn.begin():
            await conn.execute(
                text(
                    "INSERT INTO organizations "
                    "(id, name, organization_type, slug, timezone, active, settings) "
                    "VALUES (:id, 'Cert Alert Race Dept', 'fire_department', "
                    ":slug, 'UTC', 1, :settings)"
                ),
                {
                    "id": org_id,
                    "slug": f"cert-race-{org_id[:8]}",
                    "settings": json.dumps({"cert_alert_config": {"enabled": True}}),
                },
            )
            # Email off, so the run makes only in-app notices.
            await conn.execute(
                text(
                    "INSERT INTO users (id, organization_id, username, first_name, "
                    "last_name, email, password_hash, status, "
                    "notification_preferences) VALUES (:id, :org, :un, 'Cert', "
                    "'Racer', :em, 'hashed', 'active', :prefs)"
                ),
                {
                    "id": user_id,
                    "org": org_id,
                    "un": f"cert-race-{user_id[:8]}",
                    "em": f"cert-race-{user_id[:8]}@test.com",
                    "prefs": json.dumps({"email_notifications": False}),
                },
            )
            for course, expires in (
                ("Expiring Cert", today + timedelta(days=5)),
                ("Expired Cert", today - timedelta(days=3)),
            ):
                await conn.execute(
                    text(
                        "INSERT INTO training_records (id, organization_id, "
                        "user_id, course_name, training_type, hours_completed, "
                        "status, completion_date, expiration_date) VALUES (:id, "
                        ":org, :user, :course, 'certification', 1, 'completed', "
                        ":done, :expires)"
                    ),
                    {
                        "id": str(uuid.uuid4()),
                        "org": org_id,
                        "user": user_id,
                        "course": course,
                        "done": expires - timedelta(days=700),
                        "expires": expires,
                    },
                )
    return org_id


async def _cleanup(org_id: str) -> None:
    async with database_manager.engine.connect() as conn:
        async with conn.begin():
            for statement in (
                "DELETE FROM training_records WHERE organization_id = :o",
                "DELETE FROM organization_locks WHERE organization_id = :o",
                "DELETE FROM users WHERE organization_id = :o",
                "DELETE FROM organizations WHERE id = :o",
            ):
                await conn.execute(text(statement), {"o": org_id})


@pytest.mark.usefixtures("_initialize_database")
async def test_two_overlapping_runs_send_each_notice_once(monkeypatch):
    org_id = await _seed()
    first_notified = asyncio.Event()
    subjects: list[str] = []

    async def run(after=None):
        if after is not None:
            await after.wait()
        async with database_manager.engine.connect() as conn:
            session = AsyncSession(bind=conn, expire_on_commit=False)
            service = CertAlertService(session)

            # The first notice of the first run holds that run after it has
            # read the records and before it stamps and commits: the window
            # the second run used to send in.
            async def record_notice(**kwargs):
                subjects.append(kwargs["subject"])
                if not first_notified.is_set():
                    first_notified.set()
                    await asyncio.sleep(_HOLD_SECONDS)

            monkeypatch.setattr(service, "_log_in_app_notification", record_notice)
            try:
                return await service.process_alerts(org_id)
            finally:
                await session.close()

    try:
        await asyncio.gather(run(), run(after=first_notified))
    finally:
        await _cleanup(org_id)

    assert sorted(subjects) == sorted(set(subjects)), (
        f"a notice went out twice across two overlapping runs: {subjects}"
    )
    assert len(subjects) == 2, subjects
