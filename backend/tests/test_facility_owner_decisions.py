"""Facilities rules the owner decided on 2026-12-16 (FAC2-11, 13, 24 to 28, 50)."""

import uuid
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import select

from app.api.v1.endpoints.facilities import (
    create_facility_photo,
    delete_facility_document,
    delete_facility_photo,
    upload_facility_document,
    upload_facility_photo,
)
from app.models.document import Document
from app.models.facilities import (
    FacilityDocument,
    FacilityInspection,
    FacilityMaintenance,
    FacilityMaintenanceType,
    FacilityPhoto,
    FacilityStatus,
    FacilityType,
)
from app.models.finance import FiscalYear, PurchaseRequest
from app.models.location import Location
from app.schemas.facilities import (
    FacilityAccessKeyCreate,
    FacilityCapitalProjectCreate,
    FacilityComplianceChecklistCreate,
    FacilityComplianceChecklistUpdate,
    FacilityCreate,
    FacilityDocumentCreate,
    FacilityDocumentResponse,
    FacilityInspectionCreate,
    FacilityInspectionResponse,
    FacilityInspectionUpdate,
    FacilityInsurancePolicyCreate,
    FacilityMaintenanceCreate,
    FacilityMaintenanceResponse,
    FacilityMaintenanceUpdate,
    FacilityOccupantCreate,
    FacilityPhotoCreate,
    FacilityPhotoResponse,
    FacilityRoomCreate,
    FacilitySystemCreate,
    FacilityUpdate,
    FacilityUtilityAccountCreate,
    FacilityUtilityReadingCreate,
)
from app.services.facilities_service import FacilitiesService
from app.utils.org_timezone import resolve_org_today
from tests.test_facility_file_upload import (
    PDF,
    PNG,
    _facility,
    _file,
    _org,
    _user,
    uploads,
)

pytestmark = pytest.mark.integration

__all__ = ["uploads"]


@pytest.fixture
async def scene(db_session):
    org = await _org(db_session)
    facility = await _facility(db_session, org)
    user = await _user(
        db_session, org, "facilities.view", "facilities.edit", "facilities.delete"
    )
    return org, facility, user, await resolve_org_today(db_session, org.id)


async def _maintenance_type(db_session, org, **fields) -> FacilityMaintenanceType:
    kind = FacilityMaintenanceType(
        organization_id=org.id, name=f"Boiler {uuid.uuid4().hex[:6]}", **fields
    )
    db_session.add(kind)
    await db_session.flush()
    return kind


class TestNextInspection:
    async def _inspect(self, db_session, scene, held, due, **fields):
        org, facility, user, today = scene
        values = {
            "facility_id": facility.id,
            "inspection_type": "fire",
            "title": "Fire",
            "inspection_date": today + timedelta(days=held),
            "next_inspection_date": today + timedelta(days=due),
        }
        values.update(fields)
        return await FacilitiesService(db_session).create_inspection(
            FacilityInspectionCreate(**values), org.id, user.id
        )

    async def _due(self, db_session, org) -> list[str]:
        items, _ = await FacilitiesService(db_session).page_inspections(
            org.id, due_within_days=30
        )
        return sorted(i.title for i in items)

    async def test_one_done_early_retires_the_date_before_it(self, db_session, scene):
        org = scene[0]
        first = await self._inspect(db_session, scene, -350, 15, title="last year")
        await self._inspect(
            db_session, scene, -350, 15, title="health", inspection_type="health"
        )
        assert await self._due(db_session, org) == ["health", "last year"]

        await self._inspect(db_session, scene, -1, 364, title="this year")

        assert await self._due(db_session, org) == ["health"]
        read = await FacilitiesService(db_session).get_inspection(first.id, org.id)
        assert read.next_inspection_superseded is True

    async def test_one_entered_ahead_of_its_date_retires_nothing(
        self, db_session, scene
    ):
        await self._inspect(db_session, scene, -350, 5, title="held")
        await self._inspect(db_session, scene, 3, 368, title="booked")

        assert await self._due(db_session, scene[0]) == ["held"]

    async def test_a_missed_date_reads_overdue_and_is_counted(self, db_session, scene):
        org = scene[0]
        service = FacilitiesService(db_session)
        missed = await self._inspect(db_session, scene, -400, -35, title="missed")

        body = FacilityInspectionResponse.model_validate(missed)
        counts = await service.get_dashboard_counts(org.id)
        summary = await service.get_dashboard_summary(org.id)

        assert body.next_inspection_overdue is True
        assert counts["upcoming_inspections"] == counts["overdue_inspections"] == 1
        assert [r["is_overdue"] for r in summary["upcoming_inspection_records"]] == [
            True
        ]

        await self._inspect(db_session, scene, 0, 365, title="made up")
        counts = await service.get_dashboard_counts(org.id)
        assert counts["upcoming_inspections"] == counts["overdue_inspections"] == 0


class TestCompletingAChecklist:
    async def test_completion_is_stamped_and_reopening_clears_it(
        self, db_session, scene
    ):
        org, facility, user, today = scene
        service = FacilitiesService(db_session)
        checklist = await service.create_compliance_checklist(
            FacilityComplianceChecklistCreate(
                facility_id=facility.id,
                checklist_name="NFPA 1500",
                compliance_type="nfpa",
                due_date=today - timedelta(days=3),
            ),
            org.id,
            user.id,
        )

        done = await service.update_compliance_checklist(
            checklist.id,
            FacilityComplianceChecklistUpdate(is_completed=True),
            org.id,
            user.id,
        )
        assert (done.completed_by, done.completed_date) == (user.id, today)
        assert not await service.list_compliance_checklists(org.id, due_within_days=30)

        opened = await service.update_compliance_checklist(
            checklist.id,
            FacilityComplianceChecklistUpdate(is_completed=False),
            org.id,
            user.id,
        )
        assert (opened.completed_by, opened.completed_date) == (None, None)
        assert await service.list_compliance_checklists(org.id, due_within_days=30)


class TestRoomLocationsFollowTheFacility:
    async def _room_location(self, db_session, scene) -> Location:
        org, facility, user, _ = scene
        room = await FacilitiesService(db_session).create_room(
            FacilityRoomCreate(facility_id=facility.id, name="Bay 1"), org.id, user.id
        )
        location = await db_session.scalar(
            select(Location).where(Location.facility_room_id == room.id)
        )
        assert location is not None
        return location

    async def test_a_rename_and_a_new_address_carry_through(self, db_session, scene):
        org, facility, user, _ = scene
        location = await self._room_location(db_session, scene)

        await FacilitiesService(db_session).update_facility(
            facility.id,
            FacilityUpdate(name="Headquarters", address_line1="1 Main St"),
            org.id,
            user.id,
        )
        await db_session.refresh(location)

        assert location.building == "Headquarters"
        assert location.name == "Bay 1 — Headquarters"
        assert location.address == "1 Main St"

    async def test_a_name_longer_than_a_building_column_still_saves(
        self, db_session, scene
    ):
        org, facility, user, _ = scene
        location = await self._room_location(db_session, scene)
        long_name = "Station " + "x" * 150

        renamed = await FacilitiesService(db_session).update_facility(
            facility.id, FacilityUpdate(name=long_name), org.id, user.id
        )
        await db_session.refresh(location)

        assert renamed.name == long_name
        assert location.building == long_name[:100]

    async def test_archiving_stops_offering_them_and_restoring_brings_them_back(
        self, db_session, scene
    ):
        org, facility, user, _ = scene
        service = FacilitiesService(db_session)
        location = await self._room_location(db_session, scene)

        await service.archive_facility(facility.id, org.id, user.id)
        await db_session.refresh(location)
        assert location.is_active is False

        await service.restore_facility(facility.id, org.id)
        await db_session.refresh(location)
        assert location.is_active is True


class TestRemovingAFile:
    async def _photo(self, db_session, scene) -> FacilityPhoto:
        _, facility, user, _ = scene
        return await upload_facility_photo(
            facility_id=str(facility.id),
            file=_file(PNG, "front.png"),
            caption=None,
            db=db_session,
            current_user=user,
        )

    async def test_the_response_names_the_document_to_download(
        self, db_session, scene, uploads
    ):
        photo = await self._photo(db_session, scene)
        body = FacilityPhotoResponse.model_validate(photo).model_dump(by_alias=True)
        assert body["documentId"] == photo.document_id is not None
        assert (
            "documentId" in FacilityDocumentResponse.model_json_schema()["properties"]
        )

    async def test_a_role_without_documents_rights_deletes_the_file_too(
        self, db_session, scene, uploads
    ):
        org, facility, editor, _ = scene
        deleter = await _user(db_session, org, "facilities.view", "facilities.delete")
        photo = await self._photo(db_session, scene)
        record = await upload_facility_document(
            facility_id=str(facility.id),
            file=_file(PDF, "lease.pdf"),
            document_type=None,
            description=None,
            db=db_session,
            current_user=editor,
        )
        documents = [photo.document_id, record.document_id]
        assert any(p.is_file() for p in uploads.rglob("*"))

        await delete_facility_photo(photo.id, db=db_session, current_user=deleter)
        await delete_facility_document(record.id, db=db_session, current_user=deleter)

        left = await db_session.scalars(
            select(Document.id).where(Document.id.in_(documents))
        )
        assert not left.all()
        assert not await db_session.scalar(select(FacilityPhoto.id))
        assert not await db_session.scalar(select(FacilityDocument.id))
        assert not any(p.is_file() for p in uploads.rglob("*"))

    async def test_a_file_a_second_record_links_is_kept(
        self, db_session, scene, uploads
    ):
        _, facility, user, _ = scene
        photo = await self._photo(db_session, scene)
        again = await create_facility_photo(
            FacilityPhotoCreate(
                facility_id=facility.id,
                file_path=f"document:{photo.document_id}",
                file_name="front.png",
            ),
            db=db_session,
            current_user=user,
        )

        await delete_facility_photo(photo.id, db=db_session, current_user=user)

        kept = await db_session.get(FacilityPhoto, again.id)
        assert kept is not None
        assert await db_session.get(Document, kept.document_id) is not None

    async def test_a_file_used_as_a_receipt_is_kept(self, db_session, scene, uploads):
        org, _, user, _ = scene
        photo = await self._photo(db_session, scene)
        document_id = photo.document_id
        year = FiscalYear(
            organization_id=org.id,
            name="FY",
            start_date=datetime(2026, 1, 1, tzinfo=timezone.utc),
            end_date=datetime(2026, 12, 31, tzinfo=timezone.utc),
            created_by=user.id,
        )
        db_session.add(year)
        await db_session.flush()
        db_session.add(
            PurchaseRequest(
                organization_id=org.id,
                fiscal_year_id=year.id,
                request_number=f"PR-{uuid.uuid4().hex[:6]}",
                title="Door",
                requested_by=user.id,
                estimated_amount=1,
                receipt_document_id=document_id,
            )
        )
        await db_session.flush()

        await delete_facility_photo(photo.id, db=db_session, current_user=user)

        assert await db_session.get(Document, document_id) is not None
        assert not await db_session.scalar(select(FacilityPhoto.id))

    async def test_a_library_document_it_only_links_is_kept(self, db_session, scene):
        org, facility, user, _ = scene
        document = Document(
            organization_id=org.id,
            name="Floor plan",
            file_name="plan.png",
            file_type="image/png",
            file_path=f"uploads/{uuid.uuid4().hex}",
            uploaded_by=user.id,
        )
        db_session.add(document)
        await db_session.flush()
        photo = FacilityPhoto(
            organization_id=org.id,
            facility_id=facility.id,
            file_path=f"document:{document.id}",
            file_name="plan.png",
        )
        db_session.add(photo)
        await db_session.flush()

        await delete_facility_photo(photo.id, db=db_session, current_user=user)

        assert await db_session.get(Document, document.id) is not None


class TestDatesRunForwards:
    async def test_every_pair_is_checked_on_create(self, db_session, scene):
        org, facility, user, today = scene
        kind = await _maintenance_type(db_session, org)
        service = FacilitiesService(db_session)
        account = await service.create_utility_account(
            FacilityUtilityAccountCreate(
                facility_id=facility.id, utility_type="water", provider_name="City"
            ),
            org.id,
            user.id,
        )
        before = today - timedelta(days=1)
        at = {"facility_id": facility.id}
        cases = [
            (
                service.create_maintenance_record,
                FacilityMaintenanceCreate,
                {
                    **at,
                    "maintenance_type_id": kind.id,
                    "scheduled_date": today,
                    "due_date": before,
                },
            ),
            (
                service.create_maintenance_record,
                FacilityMaintenanceCreate,
                {
                    **at,
                    "maintenance_type_id": kind.id,
                    "completed_date": today,
                    "next_due_date": before,
                },
            ),
            (
                service.create_system,
                FacilitySystemCreate,
                {
                    **at,
                    "name": "HVAC",
                    "install_date": today,
                    "warranty_expiration": before,
                },
            ),
            (
                service.create_system,
                FacilitySystemCreate,
                {
                    **at,
                    "name": "HVAC",
                    "last_tested_date": today,
                    "next_test_due": before,
                },
            ),
            (
                service.create_inspection,
                FacilityInspectionCreate,
                {
                    **at,
                    "title": "Fire",
                    "inspection_date": today,
                    "next_inspection_date": before,
                },
            ),
            (
                service.create_inspection,
                FacilityInspectionCreate,
                {
                    **at,
                    "title": "Fire",
                    "inspection_date": today,
                    "corrective_action_deadline": before,
                },
            ),
            (
                service.create_utility_reading,
                FacilityUtilityReadingCreate,
                {
                    "utility_account_id": account.id,
                    "reading_date": today,
                    "period_start": today,
                    "period_end": before,
                },
            ),
            (
                service.create_access_key,
                FacilityAccessKeyCreate,
                {
                    **at,
                    "key_type": "physical_key",
                    "issued_date": today,
                    "returned_date": before,
                },
            ),
            (
                service.create_capital_project,
                FacilityCapitalProjectCreate,
                {
                    **at,
                    "project_name": "Roof",
                    "start_date": today,
                    "estimated_completion": before,
                },
            ),
            (
                service.create_capital_project,
                FacilityCapitalProjectCreate,
                {
                    **at,
                    "project_name": "Roof",
                    "start_date": today,
                    "actual_completion": before,
                },
            ),
            (
                service.create_insurance_policy,
                FacilityInsurancePolicyCreate,
                {
                    **at,
                    "policy_type": "property",
                    "carrier_name": "Mutual",
                    "effective_date": today,
                    "expiration_date": before,
                },
            ),
            (
                service.create_occupant,
                FacilityOccupantCreate,
                {**at, "unit_name": "EMS", "effective_date": today, "end_date": before},
            ),
            (
                service.create_document,
                FacilityDocumentCreate,
                {
                    **at,
                    "file_path": "document:x",
                    "file_name": "permit.pdf",
                    "document_date": today,
                    "expiration_date": before,
                },
            ),
        ]
        assert len(cases) == 13
        for create, schema, fields in cases:
            with pytest.raises(ValueError, match="can't"):
                await create(schema(**fields), org.id, user.id)
            same = {k: today if v == before else v for k, v in fields.items()}
            await create(schema(**same), org.id, user.id)

    async def test_an_update_answers_only_for_the_dates_it_sends(
        self, db_session, scene
    ):
        org, facility, _, today = scene
        inspection = FacilityInspection(
            organization_id=org.id,
            facility_id=facility.id,
            inspection_type="fire",
            title="Fire",
            inspection_date=today,
            next_inspection_date=today - timedelta(days=30),
        )
        db_session.add(inspection)
        await db_session.flush()
        service = FacilitiesService(db_session)

        renamed = await service.update_inspection(
            inspection.id, FacilityInspectionUpdate(title="Annual"), org.id
        )
        assert renamed.title == "Annual"
        with pytest.raises(ValueError, match="next inspection can't be before"):
            await service.update_inspection(
                inspection.id,
                FacilityInspectionUpdate(
                    next_inspection_date=today - timedelta(days=1)
                ),
                org.id,
            )


class TestRetiredTypesAndStatuses:
    async def test_a_new_record_cannot_choose_one(self, db_session, scene):
        org, facility, user, _ = scene
        kind = FacilityType(organization_id=org.id, name="Annex", is_active=False)
        state = FacilityStatus(organization_id=org.id, name="Leased", is_active=False)
        db_session.add_all([kind, state])
        await db_session.flush()
        job = await _maintenance_type(db_session, org, is_active=False)
        service = FacilitiesService(db_session)

        for fields in ({"facility_type_id": kind.id}, {"status_id": state.id}):
            with pytest.raises(ValueError, match="no longer in use"):
                await service.create_facility(
                    FacilityCreate(name="New", **fields), org.id, user.id
                )
            with pytest.raises(ValueError, match="no longer in use"):
                await service.update_facility(
                    facility.id, FacilityUpdate(**fields), org.id, user.id
                )
        with pytest.raises(ValueError, match="no longer in use"):
            await service.create_maintenance_record(
                FacilityMaintenanceCreate(
                    facility_id=facility.id, maintenance_type_id=job.id
                ),
                org.id,
                user.id,
            )

    async def test_a_record_that_has_one_stays_editable(self, db_session, scene):
        org, facility, user, _ = scene
        service = FacilitiesService(db_session)
        job = await _maintenance_type(db_session, org)
        record = await service.create_maintenance_record(
            FacilityMaintenanceCreate(
                facility_id=facility.id, maintenance_type_id=job.id
            ),
            org.id,
            user.id,
        )
        kind = await db_session.get(FacilityType, facility.facility_type_id)
        kind.is_active = job.is_active = False
        await db_session.flush()

        saved = await service.update_facility(
            facility.id,
            FacilityUpdate(name="Renamed", facility_type_id=kind.id),
            org.id,
            user.id,
        )
        edited = await service.update_maintenance_record(
            record.id,
            FacilityMaintenanceUpdate(maintenance_type_id=job.id, notes="Quiet"),
            org.id,
            user.id,
        )

        assert saved.name == "Renamed"
        assert edited.notes == "Quiet"


class TestARecordEnteredAlreadyComplete:
    async def _create(self, db_session, scene, **fields) -> FacilityMaintenance:
        org, facility, user, _ = scene
        kind = await _maintenance_type(db_session, org)
        return await FacilitiesService(db_session).create_maintenance_record(
            FacilityMaintenanceCreate(
                facility_id=facility.id, maintenance_type_id=kind.id, **fields
            ),
            org.id,
            user.id,
        )

    async def test_it_defaults_to_the_entrant_and_today(self, db_session, scene):
        record = await self._create(db_session, scene, is_completed=True)
        assert (record.completed_by, record.completed_date) == (scene[2].id, scene[3])

    async def test_the_named_member_and_date_are_kept(self, db_session, scene):
        org, _, _, today = scene
        worker = await _user(db_session, org)
        done = today - timedelta(days=9)

        record = await self._create(
            db_session,
            scene,
            is_completed=True,
            completed_by=worker.id,
            completed_date=done,
        )

        assert (record.completed_by, record.completed_date) == (worker.id, done)

    async def test_someone_from_elsewhere_or_on_an_open_record_is_refused(
        self, db_session, scene
    ):
        outsider = await _user(db_session, await _org(db_session))
        with pytest.raises(ValueError, match="member"):
            await self._create(
                db_session, scene, is_completed=True, completed_by=outsider.id
            )
        with pytest.raises(ValueError, match="Only a completed record"):
            await self._create(db_session, scene, completed_by=scene[2].id)


def test_maintenance_and_inspections_take_no_attachment_references():
    for schema in (
        FacilityMaintenanceCreate,
        FacilityMaintenanceUpdate,
        FacilityMaintenanceResponse,
        FacilityInspectionCreate,
        FacilityInspectionUpdate,
        FacilityInspectionResponse,
    ):
        assert "attachments" not in schema.model_fields
