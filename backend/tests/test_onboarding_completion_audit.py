"""Finishing setup is recorded in the new department's audit log."""

import uuid
from unittest.mock import AsyncMock, patch

import pytest
from sqlalchemy import select

from app.models.audit import AuditLog
from app.models.onboarding import OnboardingStatus
from app.models.user import Organization
from app.services.onboarding import OnboardingService

pytestmark = [pytest.mark.integration, pytest.mark.onboarding]


async def test_finishing_setup_names_the_department(db_session):
    if await db_session.scalar(select(Organization.id).limit(1)) is None:
        db_session.add(
            Organization(
                name="Setup Audit Department", slug=f"setup-{uuid.uuid4().hex[:8]}"
            )
        )
    service = OnboardingService(db_session)
    status = await service.get_onboarding_status()
    if status is None:
        status = OnboardingStatus()
        db_session.add(status)
    status.is_completed = False
    status.steps_completed = {
        step: {"completed": True}
        for step in ("organization", "admin_user", "key_custody")
    }
    await db_session.flush()
    department_id = await db_session.scalar(
        select(Organization.id).order_by(Organization.created_at.asc()).limit(1)
    )

    with patch.object(service, "_seed_default_data", new=AsyncMock()):
        await service.complete_onboarding()

    row = await db_session.scalar(
        select(AuditLog)
        .where(AuditLog.event_type == "onboarding.completed")
        .order_by(AuditLog.id.desc())
        .limit(1)
    )
    assert row.organization_id == department_id
