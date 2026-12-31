"""The per-member training report reads a member as the profile card does.

``GET /training/reports/user/{id}`` lists a member's requirements as met or
pending. The card behind it (``get_compliance_summary``, through
``tally_standing``) counts a requirement in its catch-up period or a session
requirement with no session held yet neither way, and grades a member who is
no longer current only through their last day of service. The report listed
those as pending and graded those members, so the same member read
differently on the two (TR2-31, Pitfall #29).
"""

import uuid
from datetime import date, datetime, timedelta, timezone
from uuid import UUID

import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.services.training_service import TrainingService

pytestmark = [pytest.mark.integration]


async def _org(db: AsyncSession) -> str:
    org_id = str(uuid.uuid4())
    await db.execute(
        text(
            "INSERT INTO organizations (id, name, organization_type, slug, "
            "timezone) VALUES (:id, 'Report Dept', 'fire_department', :slug, "
            "'UTC')"
        ),
        {"id": org_id, "slug": f"report-{org_id[:8]}"},
    )
    return org_id


async def _member(
    db: AsyncSession, org_id: str, *, status: str = "active", exempt: bool = False
) -> str:
    user_id = str(uuid.uuid4())
    await db.execute(
        text(
            "INSERT INTO users (id, organization_id, username, first_name, "
            "last_name, email, password_hash, status, membership_type, "
            "compliance_exempt) VALUES (:id, :org, :un, 'Report', 'Member', "
            ":em, 'hashed', :status, 'active', :exempt)"
        ),
        {
            "id": user_id,
            "org": org_id,
            "un": f"rep-{user_id[:8]}",
            "em": f"rep-{user_id[:8]}@test.com",
            "status": status,
            "exempt": exempt,
        },
    )
    return user_id


async def _requirement(
    db: AsyncSession,
    org_id: str,
    requirement_type: str,
    *,
    cutoff: date | None = None,
    deadline: date | None = None,
) -> str:
    req_id = str(uuid.uuid4())
    now = datetime.now(timezone.utc)
    await db.execute(
        text(
            "INSERT INTO training_requirements (id, organization_id, name, "
            "requirement_type, source, required_hours, frequency, "
            "due_date_type, period_start_month, period_start_day, "
            "applies_to_all, active, new_member_cutoff_date, "
            "existing_member_deadline, created_at, updated_at) VALUES (:id, "
            ":org, :name, :type, 'department', 24, 'annual', "
            "'calendar_period', 1, 1, 1, 1, :cutoff, :deadline, :now, :now)"
        ),
        {
            "id": req_id,
            "org": org_id,
            "name": f"{requirement_type} requirement",
            "type": requirement_type,
            "cutoff": cutoff,
            "deadline": deadline,
            "now": now,
        },
    )
    return req_id


async def _report(db: AsyncSession, org_id: str, user_id: str):
    today = datetime.now(timezone.utc).date()
    await db.flush()
    report = await TrainingService(db).generate_training_report(
        organization_id=org_id,
        start_date=date(today.year, 1, 1),
        end_date=today + timedelta(days=1),
        user_id=UUID(user_id),
    )
    return (
        {str(r) for r in report.requirements_met},
        {str(r) for r in report.requirements_pending},
    )


async def test_a_session_requirement_with_nothing_held_is_not_pending(db_session):
    org_id = await _org(db_session)
    user_id = await _member(db_session, org_id)
    sessions = await _requirement(db_session, org_id, "session_attendance")
    hours = await _requirement(db_session, org_id, "hours")

    met, pending = await _report(db_session, org_id, user_id)

    assert sessions not in met | pending
    # The guard: an hours requirement the member has not met is still pending.
    assert hours in pending


async def test_a_requirement_in_its_catch_up_period_is_not_pending(db_session):
    org_id = await _org(db_session)
    user_id = await _member(db_session, org_id)
    today = datetime.now(timezone.utc).date()
    # The member joined today, before a cutoff of tomorrow, and the existing
    # members' deadline is a month off: in catch-up, graded neither way.
    catching_up = await _requirement(
        db_session,
        org_id,
        "hours",
        cutoff=today + timedelta(days=1),
        deadline=today + timedelta(days=30),
    )

    met, pending = await _report(db_session, org_id, user_id)

    assert catching_up not in met | pending


@pytest.mark.parametrize("status", ["deceased", "dropped_voluntary"])
async def test_a_former_member_is_graded_to_their_departure_as_the_card_is(
    db_session, status
):
    # Owner decision 2026-12-15: a member who has left is graded through
    # their last day of service. Hours logged after it do not count.
    org_id = await _org(db_session)
    user_id = await _member(db_session, org_id, status=status)
    hours = await _requirement(db_session, org_id, "hours")
    today = datetime.now(timezone.utc).date()
    left = today - timedelta(days=1)
    await db_session.execute(
        text("UPDATE users SET status_changed_at = :at WHERE id = :id"),
        {
            "at": datetime(left.year, left.month, left.day, 12),
            "id": user_id,
        },
    )
    await db_session.execute(
        text(
            "INSERT INTO training_records (id, organization_id, user_id, "
            "course_name, training_type, status, completion_date, "
            "hours_completed, created_at, updated_at) VALUES (:id, :org, :uid, "
            "'Drill', 'continuing_education', 'completed', :cd, 24, :now, :now)"
        ),
        {
            "id": str(uuid.uuid4()),
            "org": org_id,
            "uid": user_id,
            "cd": today,
            "now": datetime.now(timezone.utc),
        },
    )

    met, pending = await _report(db_session, org_id, user_id)

    assert met == set()
    assert pending == {hours}


async def test_an_exempt_member_is_graded_as_the_card_grades_them(db_session):
    # Owner decision 2026-12-15: an exempt member is graded and labelled
    # Exempt, on the card and so here.
    org_id = await _org(db_session)
    user_id = await _member(db_session, org_id, exempt=True)
    hours = await _requirement(db_session, org_id, "hours")

    met, pending = await _report(db_session, org_id, user_id)

    assert pending == {hours}
