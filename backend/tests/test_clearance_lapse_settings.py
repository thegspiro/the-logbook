"""Saving which lapses count against clearance to staff."""

import uuid

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from app.api.v1.endpoints.organizations import (
    get_clearance_lapse_settings,
    update_clearance_lapse_settings,
)
from app.models.training import (
    RequirementFrequency,
    RequirementType,
    TrainingRequirement,
)
from app.models.user import Organization, Position, User
from app.schemas.clearance_lapses import ClearanceLapseSettings
from app.services.clearance_lapses import LapseKind, LapseSettings
from app.services.organization_service import OrganizationService


@pytest.mark.unit
class TestTheShape:
    def test_the_screen_starts_from_what_the_daily_run_would_do(self):
        shown = ClearanceLapseSettings.from_stored(LapseSettings.from_settings(None))
        assert shown == ClearanceLapseSettings()
        assert (shown.certification.warn_days, shown.certification.grace_days) == (
            90,
            0,
        )
        assert (shown.dues.warn_days, shown.dues.grace_days) == (7, 60)

    @pytest.mark.parametrize(
        "bad",
        [
            {"minimum_notice_days": 0},
            {"dues": {"warn_days": 7, "grace_days": 999}},
            {"physical": {"enabled": True, "grace_days": 5}},
            {"parking": {"enabled": True}},
        ],
    )
    def test_what_nothing_would_read_is_refused(self, bad):
        with pytest.raises(ValidationError):
            ClearanceLapseSettings.model_validate(bad)


async def _department(db):
    org = Organization(name="Lapse FD", slug=f"lapse-{uuid.uuid4().hex[:8]}")
    db.add(org)
    await db.flush()
    admin = User(
        organization_id=org.id,
        username=f"a-{uuid.uuid4().hex[:8]}",
        first_name="Ada",
        last_name="Min",
        email=f"{uuid.uuid4().hex[:8]}@example.org",
        password_hash="x",
    )
    requirement = TrainingRequirement(
        organization_id=org.id,
        name="CPR card",
        requirement_type=RequirementType.CERTIFICATION,
        frequency=RequirementFrequency.ONE_TIME,
    )
    db.add_all([admin, requirement])
    await db.commit()
    return org, admin, str(requirement.id)


def _picked(kind: LapseKind, requirement_id: str) -> ClearanceLapseSettings:
    return ClearanceLapseSettings.model_validate(
        {
            kind.value: {
                "enabled": True,
                "warn_days": 45,
                "grace_days": 5,
                "requirement_ids": [requirement_id],
            }
        }
    )


@pytest.mark.integration
class TestSaving:
    async def test_what_is_saved_is_what_the_daily_run_reads(self, db_session):
        org, admin, requirement_id = await _department(db_session)
        sent = _picked(LapseKind.CERTIFICATION, requirement_id)
        await update_clearance_lapse_settings(sent, db_session, admin)

        assert await get_clearance_lapse_settings(db_session, admin) == sent
        await db_session.refresh(org)
        rule = LapseSettings.from_settings(org.settings).rules[LapseKind.CERTIFICATION]
        assert (rule.enabled, rule.warn_days, rule.grace_days) == (True, 45, 5)
        assert rule.requirement_ids == {requirement_id}

    async def test_another_departments_requirement_is_refused(self, db_session):
        _, _, theirs = await _department(db_session)
        _, admin, _ = await _department(db_session)
        with pytest.raises(HTTPException) as refused:
            await update_clearance_lapse_settings(
                _picked(LapseKind.CERTIFICATION, theirs), db_session, admin
            )
        assert refused.value.status_code == 400

    async def test_a_certification_is_not_a_shift_requirement(self, db_session):
        _, admin, requirement_id = await _department(db_session)
        with pytest.raises(HTTPException) as refused:
            await update_clearance_lapse_settings(
                _picked(LapseKind.ACTIVITY, requirement_id), db_session, admin
            )
        assert refused.value.status_code == 400

    async def test_only_who_confirms_clearance_may_make_returns_automatic(
        self, db_session
    ):
        """Otherwise a member the app marked not cleared, who manages members
        but may not confirm clearance, could clear themselves with it."""
        org, admin, _ = await _department(db_session)
        position = Position(
            organization_id=org.id,
            name="Records",
            slug="records",
            permissions=["members.manage"],
        )
        db_session.add(position)
        await db_session.refresh(admin, ["positions"])
        admin.positions.append(position)
        await db_session.commit()
        on = ClearanceLapseSettings(automatic_return=True)

        with pytest.raises(HTTPException) as refused:
            await update_clearance_lapse_settings(on, db_session, admin)
        assert refused.value.status_code == 403
        assert "confirms clearance" in refused.value.detail
        await db_session.refresh(org)
        assert LapseSettings.from_settings(org.settings).automatic_return is False

        position.permissions = ["members.manage", "members.confirm_clearance"]
        await db_session.commit()
        await update_clearance_lapse_settings(on, db_session, admin)

        # While it is on, a looser rule would clear a member too, so the whole
        # section waits for that officer. Turning it off never does.
        position.permissions = ["members.manage"]
        await db_session.commit()
        looser = on.model_copy(update={"minimum_notice_days": 21})
        with pytest.raises(HTTPException) as refused:
            await update_clearance_lapse_settings(looser, db_session, admin)
        assert refused.value.status_code == 403
        assert await get_clearance_lapse_settings(db_session, admin) == on
        off = looser.model_copy(update={"automatic_return": False})
        await update_clearance_lapse_settings(off, db_session, admin)
        assert await get_clearance_lapse_settings(db_session, admin) == off

    async def test_the_general_settings_save_leaves_this_section_alone(
        self, db_session
    ):
        """Its schema accepts extra keys, and it asks for less than this does."""
        org, admin, _ = await _department(db_session)
        await OrganizationService(db_session).update_organization_settings(
            org.id,
            {"clearance_lapses": {"automatic_return": True}},
        )
        assert (
            await get_clearance_lapse_settings(db_session, admin)
            == ClearanceLapseSettings()
        )
