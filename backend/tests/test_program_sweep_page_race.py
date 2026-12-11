"""
A progress page opened while the weekly sweep runs does not act twice.

Opening a progress page expires an overdue enrollment and resets one whose
recertification date has passed, as the weekly sweep does. The page decided
on the enrollment it had loaded; when the sweep had expired or reset it in
the meantime, the page did it again and sent the member a second notice.

Real connections, not ``db_session``: the page and the sweep are two
transactions. The page's session loads the enrollment first, which is what
fixes its snapshot before the sweep commits (Pitfall #27).
"""

import uuid
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import database_manager
from app.models.training import ProgramEnrollment
from app.services.training_program_service import TrainingProgramService

pytestmark = [pytest.mark.integration]


async def _seed(*, recert: bool) -> tuple[str, str]:
    org_id, user_id, program_id, enrollment_id = (str(uuid.uuid4()) for _ in range(4))
    today = datetime.now(timezone.utc).date()
    async with database_manager.engine.connect() as conn:
        async with conn.begin():
            await conn.execute(
                text(
                    "INSERT INTO organizations "
                    "(id, name, organization_type, slug, timezone, active) "
                    "VALUES (:id, 'Sweep Race Dept', 'fire_department', "
                    ":slug, 'UTC', 1)"
                ),
                {"id": org_id, "slug": f"sweep-race-{org_id[:8]}"},
            )
            await conn.execute(
                text(
                    "INSERT INTO users (id, organization_id, username, first_name, "
                    "last_name, email, password_hash, status) VALUES (:id, :org, "
                    ":un, 'Sweep', 'Racer', :em, 'hashed', 'active')"
                ),
                {
                    "id": user_id,
                    "org": org_id,
                    "un": f"sweep-race-{user_id[:8]}",
                    "em": f"sweep-race-{user_id[:8]}@test.com",
                },
            )
            await conn.execute(
                text(
                    "INSERT INTO training_programs (id, organization_id, name, "
                    "recert_enabled, recert_interval_months) VALUES (:id, :org, "
                    "'Recert Program', :recert, :interval)"
                ),
                {
                    "id": program_id,
                    "org": org_id,
                    "recert": recert,
                    "interval": 12 if recert else None,
                },
            )
            await conn.execute(
                text(
                    "INSERT INTO program_enrollments (id, organization_id, user_id, "
                    "program_id, enrolled_at, status, target_completion_date, "
                    "next_recert_reset_at) VALUES (:id, :org, :user, :program, "
                    ":enrolled, :status, :target, :reset)"
                ),
                {
                    "id": enrollment_id,
                    "org": org_id,
                    "user": user_id,
                    "program": program_id,
                    "enrolled": datetime.now(timezone.utc) - timedelta(days=400),
                    "status": "completed" if recert else "active",
                    "target": None if recert else today - timedelta(days=3),
                    "reset": today - timedelta(days=1) if recert else None,
                },
            )
    return org_id, enrollment_id


async def _cleanup(org_id: str) -> None:
    async with database_manager.engine.connect() as conn:
        async with conn.begin():
            for statement in (
                "DELETE FROM program_enrollments WHERE organization_id = :o",
                "DELETE FROM training_programs WHERE organization_id = :o",
                "DELETE FROM users WHERE organization_id = :o",
                "DELETE FROM organizations WHERE id = :o",
            ):
                await conn.execute(text(statement), {"o": org_id})


def _service(session, notices, monkeypatch, who):
    service = TrainingProgramService(session)

    async def expired(*_args, **_kwargs):
        notices.append(f"{who}: expired")

    async def recert(*_args, **_kwargs):
        notices.append(f"{who}: recert reset")

    monkeypatch.setattr(service, "_notify_enrollment_expired", expired)
    monkeypatch.setattr(service, "_notify_recert_reset", recert)
    return service


async def _race(monkeypatch, *, recert: bool) -> list[str]:
    org_id, enrollment_id = await _seed(recert=recert)
    notices: list[str] = []
    try:
        async with database_manager.engine.connect() as page_conn:
            page = AsyncSession(bind=page_conn, expire_on_commit=False)
            try:
                # The page loads the enrollment ...
                enrollment = (
                    await page.execute(
                        select(ProgramEnrollment).where(
                            ProgramEnrollment.id == enrollment_id
                        )
                    )
                ).scalar_one()

                # ... the sweep runs and commits ...
                async with database_manager.engine.connect() as sweep_conn:
                    sweep_session = AsyncSession(
                        bind=sweep_conn, expire_on_commit=False
                    )
                    try:
                        sweep = _service(sweep_session, notices, monkeypatch, "sweep")
                        if recert:
                            count, _ = await sweep.run_due_recert_resets(org_id)
                        else:
                            count, _ = await sweep.run_due_expirations(
                                uuid.UUID(org_id)
                            )
                        assert count == 1
                    finally:
                        await sweep_session.close()

                # ... and then the page makes its read-time check.
                service = _service(page, notices, monkeypatch, "page")
                if recert:
                    await service.auto_reset_if_due(enrollment)
                else:
                    await service.auto_expire_if_overdue(enrollment)
            finally:
                await page.close()
    finally:
        await _cleanup(org_id)
    return notices


@pytest.mark.usefixtures("_initialize_database")
async def test_an_enrollment_the_sweep_expired_is_not_expired_again(monkeypatch):
    notices = await _race(monkeypatch, recert=False)
    assert notices == ["sweep: expired"], notices


@pytest.mark.usefixtures("_initialize_database")
async def test_an_enrollment_the_sweep_reset_is_not_reset_again(monkeypatch):
    notices = await _race(monkeypatch, recert=True)
    assert notices == ["sweep: recert reset"], notices
