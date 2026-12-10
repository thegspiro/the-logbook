"""A component note or maintenance record names a component on its own apparatus,
and the provider list filters by specialty.

``create_component_note`` checked the component was the department's and then
stored the client's ``apparatus_id`` as sent, and the maintenance writes checked
only that the component was the department's. A note on Engine 1's pump could
be filed under Ladder 2: the service report, which reads notes by apparatus,
then left it out of Engine 1's open issues (AP2-34).
"""

import uuid
from datetime import date

import pytest
from sqlalchemy import select

from app.models.apparatus import (
    Apparatus,
    ApparatusComponent,
    ApparatusComponentNote,
    ApparatusMaintenance,
    ApparatusMaintenanceType,
    ApparatusServiceProvider,
    ApparatusStatus,
    ApparatusType,
    ComponentType,
)
from app.models.user import Organization
from app.schemas.apparatus import (
    ApparatusComponentNoteCreate,
    ApparatusComponentNoteUpdate,
    ApparatusMaintenanceCreate,
    ApparatusMaintenanceUpdate,
)
from app.services.apparatus_service import ApparatusService

pytestmark = [pytest.mark.integration]


async def _scene(db_session):
    org = Organization(
        id=str(uuid.uuid4()), name="Dept", slug=f"dept-{uuid.uuid4().hex[:8]}"
    )
    db_session.add(org)
    await db_session.flush()
    kind = ApparatusType(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        name="Engine",
        code=f"ENG{uuid.uuid4().hex[:4]}",
    )
    state = ApparatusStatus(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        name="In Service",
        code=f"IS{uuid.uuid4().hex[:4]}",
    )
    maint_type = ApparatusMaintenanceType(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        name="Pump service",
        code=f"PS{uuid.uuid4().hex[:4]}",
    )
    db_session.add_all([kind, state, maint_type])
    await db_session.flush()
    engine, ladder = (
        Apparatus(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            unit_number=f"{label}-{uuid.uuid4().hex[:5]}",
            apparatus_type_id=kind.id,
            status_id=state.id,
        )
        for label in ("E", "L")
    )
    db_session.add_all([engine, ladder])
    await db_session.flush()
    pump = ApparatusComponent(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        apparatus_id=engine.id,
        name="Pump",
        component_type=ComponentType.PUMP,
    )
    db_session.add(pump)
    await db_session.flush()
    return org, engine, ladder, pump, maint_type


class TestComponentNote:
    async def test_a_note_filed_under_another_apparatus_is_refused(self, db_session):
        org, _engine, ladder, pump, _ = await _scene(db_session)

        with pytest.raises(ValueError, match="not on this apparatus"):
            await ApparatusService(db_session).create_component_note(
                ApparatusComponentNoteCreate(
                    component_id=pump.id,
                    apparatus_id=ladder.id,
                    title="Packing leak",
                    description="Drips at 150 psi",
                ),
                org.id,
            )
        notes = await db_session.execute(
            select(ApparatusComponentNote).where(
                ApparatusComponentNote.component_id == pump.id
            )
        )
        assert notes.scalars().all() == []

    async def test_a_note_on_its_own_apparatus_is_filed(self, db_session):
        org, engine, _ladder, pump, _ = await _scene(db_session)

        note = await ApparatusService(db_session).create_component_note(
            ApparatusComponentNoteCreate(
                component_id=pump.id,
                apparatus_id=engine.id,
                title="Packing leak",
                description="Drips at 150 psi",
            ),
            org.id,
        )

        assert note.apparatus_id == engine.id


class TestMaintenanceComponent:
    async def test_create_with_another_apparatus_component_is_refused(self, db_session):
        org, _engine, ladder, pump, maint_type = await _scene(db_session)

        with pytest.raises(ValueError, match="not on this apparatus"):
            await ApparatusService(db_session).create_maintenance_record(
                ApparatusMaintenanceCreate(
                    apparatus_id=ladder.id,
                    maintenance_type_id=maint_type.id,
                    component_id=pump.id,
                    due_date=date(2030, 1, 1),
                ),
                org.id,
                created_by=None,
            )
        rows = await db_session.execute(
            select(ApparatusMaintenance).where(
                ApparatusMaintenance.apparatus_id == ladder.id
            )
        )
        assert rows.scalars().all() == []

    async def test_update_to_another_apparatus_component_is_refused(self, db_session):
        org, _engine, ladder, pump, maint_type = await _scene(db_session)
        service = ApparatusService(db_session)
        record = await service.create_maintenance_record(
            ApparatusMaintenanceCreate(
                apparatus_id=ladder.id,
                maintenance_type_id=maint_type.id,
                due_date=date(2030, 1, 1),
            ),
            org.id,
            created_by=None,
        )

        with pytest.raises(ValueError, match="not on this apparatus"):
            await service.update_maintenance_record(
                record.id,
                ApparatusMaintenanceUpdate.model_validate({"componentId": pump.id}),
                org.id,
                updated_by=None,
            )


class TestProviderSpecialtyFilter:
    """AP2-35: ``?specialty=`` was accepted and never applied."""

    async def test_only_providers_with_that_specialty_are_listed(self, db_session):
        org, *_ = await _scene(db_session)
        db_session.add_all(
            [
                ApparatusServiceProvider(
                    id=str(uuid.uuid4()),
                    organization_id=org.id,
                    name="Pump Works",
                    specialties=["pump", "engine"],
                ),
                ApparatusServiceProvider(
                    id=str(uuid.uuid4()),
                    organization_id=org.id,
                    name="Ladder Co",
                    specialties=["aerial"],
                ),
                ApparatusServiceProvider(
                    id=str(uuid.uuid4()), organization_id=org.id, name="Generalist"
                ),
            ]
        )
        await db_session.flush()

        listed = await ApparatusService(db_session).list_service_providers(
            org.id, specialty="pump"
        )

        assert [p.name for p in listed] == ["Pump Works"]


class TestNoteResolutionStamps:
    """AP2-36: a reopened note no longer says who resolved it, or when."""

    async def test_reopening_clears_the_resolution(self, db_session):
        org, engine, _ladder, pump, _ = await _scene(db_session)
        service = ApparatusService(db_session)
        note = await service.create_component_note(
            ApparatusComponentNoteCreate(
                component_id=pump.id,
                apparatus_id=engine.id,
                title="Packing leak",
                description="Drips at 150 psi",
            ),
            org.id,
        )
        await service.update_component_note(
            note.id,
            ApparatusComponentNoteUpdate.model_validate({"status": "resolved"}),
            org.id,
        )
        assert note.resolved_at is not None

        reopened = await service.update_component_note(
            note.id,
            ApparatusComponentNoteUpdate.model_validate({"status": "open"}),
            org.id,
        )

        assert reopened.resolved_at is None
        assert reopened.resolved_by is None


class TestComponentRestore:
    """AP2-48: with isActive gone from the component update, restoring an
    archived component needs its own manage-gated action, as a provider has."""

    async def test_an_archived_component_is_restored_and_unstamped(self, db_session):
        org, _engine, _ladder, pump, _ = await _scene(db_session)
        service = ApparatusService(db_session)
        await service.delete_component(pump.id, org.id)
        assert pump.is_active is False
        assert pump.archived_at is not None

        restored = await service.restore_component(pump.id, org.id)

        assert restored is not None
        assert restored.is_active is True
        assert restored.archived_at is None
        assert restored.archived_by is None

    async def test_another_departments_component_is_not_found(self, db_session):
        _org, *_rest, pump, _ = await _scene(db_session)
        other = Organization(
            id=str(uuid.uuid4()), name="Other", slug=f"other-{uuid.uuid4().hex[:8]}"
        )
        db_session.add(other)
        await db_session.flush()

        assert (
            await ApparatusService(db_session).restore_component(pump.id, other.id)
            is None
        )
