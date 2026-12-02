"""
Compliance & Skills, app review B22 pass 7 — the database-backed fixes.

The year bounds of the compliance officer's reports were UTC midnights, so an
evening shift in a US department fell into the next year; and a template named
at the column's limit could not be duplicated. The mocked fixes of the same
pass are in ``test_compliance_skills_pass7.py``.
"""

import uuid
from datetime import date, datetime, timezone
from types import SimpleNamespace

import pytest

pytestmark = pytest.mark.integration

# 21:00 on 31 Dec 2026 in New York is 02:00 UTC on 1 Jan 2027.
NEW_YEARS_EVE_EVENING_NY = datetime(2027, 1, 1, 2, 0, tzinfo=timezone.utc)


async def _org(db_session, tz="UTC"):
    from app.models.user import Organization

    org = Organization(
        id=str(uuid.uuid4()),
        name="Pass Seven",
        slug=f"p7-{uuid.uuid4().hex[:8]}",
        timezone=tz,
    )
    db_session.add(org)
    await db_session.flush()
    return org


async def _member(db_session, org):
    from app.models.user import User, UserStatus

    handle = uuid.uuid4().hex[:8]
    user = User(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        username=f"m-{handle}",
        email=f"{handle}@p7.test",
        first_name="Dana",
        last_name="Reyes",
        password_hash="x",
        status=UserStatus.ACTIVE,
    )
    db_session.add(user)
    await db_session.flush()
    return user


async def _evening_shift(db_session):
    """A 2h approved admin-hours shift clocked in on New Year's Eve evening."""
    from app.models.admin_hours import (
        AdminHoursCategory,
        AdminHoursEntry,
        AdminHoursEntryStatus,
    )

    org = await _org(db_session, tz="America/New_York")
    user = await _member(db_session, org)
    cat = AdminHoursCategory(id=str(uuid.uuid4()), organization_id=org.id, name="Admin")
    db_session.add(cat)
    await db_session.flush()
    db_session.add(
        AdminHoursEntry(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            user_id=user.id,
            category_id=cat.id,
            clock_in_at=NEW_YEARS_EVE_EVENING_NY,
            clock_out_at=NEW_YEARS_EVE_EVENING_NY.replace(hour=4),
            duration_minutes=120,
            status=AdminHoursEntryStatus.APPROVED,
        )
    )
    await db_session.flush()
    return org, user


class TestReportsUseTheDepartmentsYear:
    async def test_contributed_hours_file_the_shift_in_the_local_year(self, db_session):
        from app.services.compliance_officer_service import ContributedHoursService

        org, _user = await _evening_shift(db_session)
        service = ContributedHoursService(db_session)

        y2026 = await service.get_contributed_hours(str(org.id), 2026)
        y2027 = await service.get_contributed_hours(str(org.id), 2027)

        assert y2026["total_admin_hours"] == 2.0
        assert y2027["total_admin_hours"] == 0.0
        assert [c["hours"] for c in y2026["admin_hours_by_category"]] == [2.0]
        assert y2027["admin_hours_by_category"] == []

    async def test_annual_report_admin_hours_use_the_local_year(self, db_session):
        from app.services.compliance_officer_service import (
            AnnualComplianceReportService,
        )

        org, user = await _evening_shift(db_session)
        service = AnnualComplianceReportService(db_session)

        y2026 = await service._get_admin_hours_summary(
            str(org.id), date(2026, 1, 1), date(2026, 12, 31), [str(user.id)]
        )
        y2027 = await service._get_admin_hours_summary(
            str(org.id), date(2027, 1, 1), date(2027, 12, 31), [str(user.id)]
        )

        assert y2026["total_approved_hours"] == 2.0
        assert y2027["total_approved_hours"] == 0.0

    async def test_effectiveness_summary_uses_the_local_year(self, db_session):
        from app.models.training import (
            EvaluationLevel,
            TrainingEffectivenessEvaluation,
        )
        from app.services.compliance_officer_service import (
            AnnualComplianceReportService,
        )

        org = await _org(db_session, tz="America/New_York")
        user = await _member(db_session, org)
        db_session.add(
            TrainingEffectivenessEvaluation(
                id=str(uuid.uuid4()),
                organization_id=org.id,
                user_id=user.id,
                evaluation_level=EvaluationLevel.REACTION,
                overall_rating=4.0,
                created_at=NEW_YEARS_EVE_EVENING_NY,
            )
        )
        await db_session.flush()
        service = AnnualComplianceReportService(db_session)

        y2026 = await service._get_effectiveness_summary(
            str(org.id), date(2026, 1, 1), date(2026, 12, 31)
        )
        y2027 = await service._get_effectiveness_summary(
            str(org.id), date(2027, 1, 1), date(2027, 12, 31)
        )

        assert y2026["total_evaluations"] == 1
        assert y2027["total_evaluations"] == 0


class TestDuplicateFitsTheNameColumn:
    async def test_a_name_at_the_limit_duplicates(self, db_session, monkeypatch):
        from app.api.v1.endpoints import skills_testing as endpoint
        from app.models.skills_testing import SkillTemplate

        org = await _org(db_session)
        user = await _member(db_session, org)
        source = SkillTemplate(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            name="N" * 255,
            status="published",
            sections=[{"name": "A", "criteria": [{"label": "x", "type": "pass_fail"}]}],
            created_by=user.id,
        )
        db_session.add(source)
        await db_session.flush()

        async def _no_audit(**_kwargs):
            return None

        monkeypatch.setattr(endpoint, "log_audit_event", _no_audit)
        officer = SimpleNamespace(id=user.id, organization_id=org.id, username="x")

        new = await endpoint.duplicate_template(
            template_id=uuid.UUID(source.id), db=db_session, current_user=officer
        )

        assert len(new.name) == 255
        assert new.name.endswith(" (Copy)")
