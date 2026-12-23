"""FAC2-37 (app review B4 pass 9): the two-step photo and document creates
stored the file name and type the client sent, and never checked that a
"photo" was an image.

``POST /facilities/photos`` took ``file_name`` and ``mime_type`` from the body
and only validated the ``document:<uuid>`` reference. A caller could point it
at their own zip, call it ``image/png``, and have it filed in the facility's
Photos sub-folder, which every facilities viewer can read. The name and type
now come from the referenced document itself, and a photo must be one of the
image types the one-step upload accepts.
"""

import uuid

import pytest
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import selectinload

from app.api.v1.endpoints.facilities import (
    create_facility_document,
    create_facility_photo,
)
from app.models.document import Document, DocumentFolder
from app.models.facilities import Facility, FacilityStatus, FacilityType
from app.models.user import Organization, Position, User, user_positions
from app.schemas.facilities import FacilityDocumentCreate, FacilityPhotoCreate

pytestmark = pytest.mark.integration


async def _scene(db_session):
    org = Organization(name="Station VFD", slug=f"stn-{uuid.uuid4().hex[:8]}")
    db_session.add(org)
    await db_session.flush()
    kind = FacilityType(organization_id=None, name="Station", is_system=True)
    state = FacilityStatus(organization_id=None, name="In service", is_system=True)
    db_session.add_all([kind, state])
    await db_session.flush()
    facility = Facility(
        organization_id=org.id,
        name="Station 1",
        facility_type_id=kind.id,
        status_id=state.id,
    )
    db_session.add(facility)
    name = f"u-{uuid.uuid4().hex[:8]}"
    user = User(organization_id=org.id, username=name, email=f"{name}@example.com")
    db_session.add(user)
    await db_session.flush()
    position = Position(
        organization_id=org.id,
        name=name,
        slug=name,
        permissions=["facilities.manage"],
    )
    db_session.add(position)
    await db_session.flush()
    await db_session.execute(
        user_positions.insert().values(user_id=user.id, position_id=position.id)
    )
    await db_session.flush()
    user = (
        await db_session.execute(
            select(User)
            .where(User.id == user.id)
            .options(selectinload(User.positions))
            .execution_options(populate_existing=True)
        )
    ).scalar_one()
    return org, facility, user


async def _document(
    db_session, org, user, file_name, file_type, folder_id=None
) -> Document:
    if folder_id is None:
        folder = DocumentFolder(organization_id=org.id, name="Shared files")
        db_session.add(folder)
        await db_session.flush()
        folder_id = folder.id
    document = Document(
        organization_id=org.id,
        folder_id=folder_id,
        name=file_name,
        file_name=file_name,
        file_type=file_type,
        file_path=f"uploads/{uuid.uuid4().hex}",
        uploaded_by=user.id,
    )
    db_session.add(document)
    await db_session.flush()
    return document


class TestTwoStepPhoto:
    async def test_a_non_image_is_refused(self, db_session):
        org, facility, user = await _scene(db_session)
        archive = await _document(db_session, org, user, "loot.zip", "application/zip")

        with pytest.raises(HTTPException) as exc:
            await create_facility_photo(
                FacilityPhotoCreate(
                    facility_id=facility.id,
                    file_path=f"document:{archive.id}",
                    file_name="bay.png",
                    mime_type="image/png",
                ),
                db=db_session,
                current_user=user,
            )
        assert exc.value.status_code == 400

    async def test_name_and_type_come_from_the_document(self, db_session):
        org, facility, user = await _scene(db_session)
        image = await _document(db_session, org, user, "bay-door.jpg", "image/jpeg")

        photo = await create_facility_photo(
            FacilityPhotoCreate(
                facility_id=facility.id,
                file_path=f"document:{image.id}",
                file_name="anything.png",
                mime_type="image/png",
            ),
            db=db_session,
            current_user=user,
        )
        assert photo.file_name == "bay-door.jpg"
        assert photo.mime_type == "image/jpeg"


class TestTwoStepDocument:
    async def test_name_and_type_come_from_the_document(self, db_session):
        org, facility, user = await _scene(db_session)
        lease = await _document(db_session, org, user, "lease.pdf", "application/pdf")

        record = await create_facility_document(
            FacilityDocumentCreate(
                facility_id=facility.id,
                file_path=f"document:{lease.id}",
                file_name="lease.exe",
                mime_type="application/x-msdownload",
            ),
            db=db_session,
            current_user=user,
        )
        assert record.file_name == "lease.pdf"
        assert record.mime_type == "application/pdf"


class TestTheCallerMustBeAbleToReadTheDocument:
    """Devin, on this pull request: the record now copies the referenced
    document's name and type, so a facility writer could learn a restricted
    document's name, and show it to every photo viewer, by referencing its id.
    A document the caller cannot read is answered as missing."""

    async def test_a_document_in_a_folder_the_caller_cannot_read_is_not_found(
        self, db_session
    ):
        org, facility, user = await _scene(db_session)
        folder = DocumentFolder(
            organization_id=org.id,
            name="Chief's files",
            slug=f"chief-{uuid.uuid4().hex[:8]}",
            required_permissions=["leadership.only"],
        )
        db_session.add(folder)
        await db_session.flush()
        secret = await _document(
            db_session, org, user, "discipline-smith.jpg", "image/jpeg", folder.id
        )

        with pytest.raises(HTTPException) as exc:
            await create_facility_photo(
                FacilityPhotoCreate(
                    facility_id=facility.id,
                    file_path=f"document:{secret.id}",
                    file_name="x.jpg",
                ),
                db=db_session,
                current_user=user,
            )
        assert exc.value.status_code == 404
