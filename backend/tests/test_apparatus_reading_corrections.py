"""A lowered odometer or engine-hour reading needs a reason (AP2-13).

Fuel logs, maintenance and status changes only ever raise a reading. Editing
the apparatus can lower one, for a replaced odometer or a mistyped figure, and
what was lowered and why goes to the audit log.
"""

import pytest
from pydantic import ValidationError
from sqlalchemy import select

from app.models.apparatus import ApparatusStatusHistory
from app.models.audit import AuditLog
from app.schemas.apparatus import ApparatusStatusChange, ApparatusUpdate
from app.services.apparatus_service import ApparatusService
from tests.test_apparatus_operator_current_member import _apparatus, _member, _org

pytestmark = [pytest.mark.integration]


async def _engine(db_session, mileage=12000, hours=300):
    org = await _org(db_session)
    actor = await _member(db_session, org)
    apparatus = await _apparatus(db_session, org)
    apparatus.current_mileage = mileage
    apparatus.current_hours = hours
    await db_session.flush()
    return org, actor, apparatus


async def _lowered(db_session, org):
    return list(
        (
            await db_session.execute(
                select(AuditLog).where(
                    AuditLog.organization_id == org.id,
                    AuditLog.event_type == "apparatus_reading_lowered",
                )
            )
        ).scalars()
    )


class TestEditingTheApparatus:
    @pytest.mark.parametrize(
        "change",
        [{"current_mileage": 11999}, {"current_hours": 299}, {"current_mileage": None}],
        ids=["mileage", "hours", "cleared"],
    )
    async def test_lowering_without_a_reason_is_refused(self, db_session, change):
        org, actor, apparatus = await _engine(db_session)

        with pytest.raises(ValueError, match="needs a reason"):
            await ApparatusService(db_session).update_apparatus(
                apparatus.id, ApparatusUpdate(**change), org.id, actor.id
            )
        assert (apparatus.current_mileage, int(apparatus.current_hours)) == (12000, 300)
        assert await _lowered(db_session, org) == []

    async def test_a_reason_lowers_it_and_is_audited(self, db_session):
        org, actor, apparatus = await _engine(db_session)

        updated = await ApparatusService(db_session).update_apparatus(
            apparatus.id,
            ApparatusUpdate(
                current_mileage=40,
                current_hours=301,
                reading_correction_reason="Odometer replaced",
            ),
            org.id,
            actor.id,
        )

        assert (updated.current_mileage, int(updated.current_hours)) == (40, 301)
        (entry,) = await _lowered(db_session, org)
        assert entry.event_data["reason"] == "Odometer replaced"
        assert entry.event_data["readings"] == {
            "current_mileage": {"from": "12000", "to": "40"}
        }
        assert entry.user_id == actor.id

    async def test_raising_needs_no_reason(self, db_session):
        org, actor, apparatus = await _engine(db_session)

        updated = await ApparatusService(db_session).update_apparatus(
            apparatus.id, ApparatusUpdate(current_mileage=12001), org.id, actor.id
        )

        assert updated.current_mileage == 12001
        assert updated.mileage_updated_at is not None
        assert await _lowered(db_session, org) == []

    async def test_a_blank_reason_is_no_reason(self, db_session):
        org, actor, apparatus = await _engine(db_session)

        with pytest.raises((ValidationError, ValueError)):
            await ApparatusService(db_session).update_apparatus(
                apparatus.id,
                ApparatusUpdate(current_mileage=1, reading_correction_reason="   "),
                org.id,
                actor.id,
            )
        assert apparatus.current_mileage == 12000


class TestChangingStatus:
    @pytest.mark.parametrize(("entered", "stored"), [(11000, 12000), (12500, 12500)])
    async def test_it_only_raises_the_reading(self, db_session, entered, stored):
        org, actor, apparatus = await _engine(db_session)

        updated = await ApparatusService(db_session).change_apparatus_status(
            apparatus.id,
            ApparatusStatusChange(
                status_id=apparatus.status_id, current_mileage=entered
            ),
            org.id,
            actor.id,
        )

        assert updated.current_mileage == stored
        history = await db_session.scalar(
            select(ApparatusStatusHistory).where(
                ApparatusStatusHistory.apparatus_id == apparatus.id
            )
        )
        # What was entered stays on the record of the change either way.
        assert history.mileage_at_change == entered
