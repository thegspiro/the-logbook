"""Two overlapping runs of the saved-report sender email a report once.

The daily ``saved_report_delivery`` task can also be started by hand through
``/scheduled/run-task``, and the background loop's claim covers two workers,
not a manual run beside it. Both runs read the report's ``next_run_date`` as
due before either had sent and moved it on, so both emailed it (CLAUDE.md
pitfall #36). Driven here on two real connections: the first run holds inside
its send while the second starts.
"""

import asyncio
import uuid
from datetime import date

import pytest
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import database_manager
from app.models.analytics import SavedReport
from app.models.user import Organization, Position, User, UserStatus
from app.services import saved_report_schedule as schedule

pytestmark = [pytest.mark.integration]

TODAY = date(2026, 10, 11)

# How long the first run holds inside its send, so the second is certain to
# arrive while the first has neither sent nor moved the date on.
_HOLD_SECONDS = 0.3


async def _seed() -> tuple[str, str]:
    org_id = str(uuid.uuid4())
    saved_id = str(uuid.uuid4())
    async with database_manager.engine.connect() as conn:
        session = AsyncSession(bind=conn, expire_on_commit=False)
        try:
            session.add(
                Organization(
                    id=org_id,
                    name="Saved Report Race Dept",
                    slug=f"saved-race-{org_id[:8]}",
                    timezone="UTC",
                )
            )
            await session.flush()
            position = Position(
                id=str(uuid.uuid4()),
                organization_id=org_id,
                name="Officer",
                slug=f"officer-{org_id[:8]}",
                permissions=["reports.view", "reports.manage"],
            )
            session.add(position)
            await session.flush()
            members = []
            for name in ("owner", "colleague"):
                handle = uuid.uuid4().hex[:8]
                member = User(
                    id=str(uuid.uuid4()),
                    organization_id=org_id,
                    username=f"{name}-{handle}",
                    email=f"{name}-{handle}@savedrace.org",
                    first_name=name.title(),
                    last_name="Member",
                    password_hash="x",
                    status=UserStatus.ACTIVE,
                )
                member.positions = [position]
                session.add(member)
                members.append(member)
            await session.flush()
            owner, colleague = members
            session.add(
                SavedReport(
                    id=saved_id,
                    organization_id=org_id,
                    name="Daily overview",
                    report_type="department_overview",
                    filters={},
                    is_scheduled=True,
                    schedule_frequency="daily",
                    email_recipients=[colleague.email],
                    next_run_date=TODAY,
                    created_by=owner.id,
                    is_active=True,
                )
            )
            await session.commit()
        finally:
            await session.close()
    return org_id, saved_id


async def _cleanup(org_id: str) -> None:
    async with database_manager.engine.connect() as conn:
        async with conn.begin():
            for statement in (
                "DELETE FROM saved_reports WHERE organization_id = :o",
                "DELETE FROM user_positions WHERE user_id IN "
                "(SELECT id FROM users WHERE organization_id = :o)",
                "DELETE FROM users WHERE organization_id = :o",
                "DELETE FROM positions WHERE organization_id = :o",
                "DELETE FROM error_logs WHERE organization_id = :o",
                "DELETE FROM organizations WHERE id = :o",
            ):
                await conn.execute(text(statement), {"o": org_id})


@pytest.fixture
def first_send_pauses(monkeypatch):
    """Record sends; the first signals and then holds before returning."""
    sending = asyncio.Event()
    sends: list[list[str]] = []

    def factory(organization=None):
        class _Service:
            can_send = True

            async def send_email(self, to_emails, subject, html_body, **kwargs):
                sends.append(list(to_emails))
                if len(sends) == 1:
                    sending.set()
                    await asyncio.sleep(_HOLD_SECONDS)
                kwargs["results_out"][:] = [True] * len(to_emails)
                return len(to_emails), 0

        return _Service()

    async def generate(self, organization_id, report_type, **kwargs):
        return {"report_type": report_type, "total_members": 2}

    monkeypatch.setattr("app.services.email_service.EmailService", factory)
    monkeypatch.setattr(
        "app.services.reports_service.ReportsService.generate_report", generate
    )
    monkeypatch.setattr("app.utils.org_timezone.org_today", lambda _org: TODAY)
    return sending, sends


async def _run(org_id: str, *, after: asyncio.Event | None = None) -> int:
    if after is not None:
        await after.wait()
    async with database_manager.engine.connect() as conn:
        session = AsyncSession(bind=conn, expire_on_commit=False)
        try:
            org = (
                await session.execute(
                    select(Organization).where(Organization.id == org_id)
                )
            ).scalar_one()
            sent = await schedule.send_due_saved_reports(session, org)
            await session.commit()
            return sent
        finally:
            await session.close()


@pytest.mark.usefixtures("_initialize_database")
async def test_two_overlapping_runs_send_a_due_report_once(first_send_pauses):
    sending, sends = first_send_pauses
    org_id, saved_id = await _seed()
    try:
        results = await asyncio.gather(_run(org_id), _run(org_id, after=sending))
        async with database_manager.engine.connect() as conn:
            next_run = (
                await conn.execute(
                    text("SELECT next_run_date FROM saved_reports WHERE id = :i"),
                    {"i": saved_id},
                )
            ).scalar_one()
    finally:
        await _cleanup(org_id)

    assert len(sends) == 1, (
        f"the report was emailed {len(sends)} times. A second send means the "
        "overlapping run read it as due before the first had moved it on."
    )
    assert sorted(results) == [0, 1]
    assert str(next_run) == "2026-10-12"
