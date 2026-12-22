"""Facility photos made primary for several facilities at once.

Making a photo primary locks the facility row and then reads the facility's
primaries with a locking read. Through the non-unique
idx_facility_photos_facility, that read also locks the index gap past the
facility's entries, the gap the next facility in id order shares (facilities
with no photos all share one). Two requests choosing primaries for
neighbouring facilities each held a gap the other had to insert into, and
InnoDB killed one with a deadlock (1213): a 500. The endpoints that can make
a photo primary now run their transaction again on a deadlock.

REAL, independently committing sessions: the savepoint-based ``db_session``
fixture never commits, so it cannot show two transactions' locks meeting.
Everything created is removed explicitly.
"""

import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from fastapi import HTTPException
from sqlalchemy import select, text
from sqlalchemy.exc import OperationalError

from app.api.v1.endpoints import facilities as facility_endpoints
from app.core.database import database_manager
from app.models.document import FACILITY_PHOTOS_SUB_FOLDER, Document
from app.models.facilities import Facility, FacilityPhoto, FacilityStatus, FacilityType
from app.models.user import User
from app.schemas.facilities import FacilityPhotoCreate, FacilityPhotoUpdate
from app.services.documents_service import DocumentsService
from app.services.facilities_service import FacilitiesService
from tests.audit_cleanup import discard_committed_audit_rows
from tests.test_apparatus_files import _org, _user


def _adjacent(count: int) -> list[str]:
    """Facility ids that sort last and next to each other, so no other
    facility's photos sit between them in idx_facility_photos_facility."""
    return [f"ffffffff-ffff-4fff-8fff-fffffffffff{i:x}" for i in range(count)]


async def _make_facilities(count: int, *, photographed=()) -> dict:
    """*count* facilities with adjacent ids, their Photos folders already made,
    a document per facility ready to link, an officer and, for each index in
    *photographed*, one photo of that facility that is not primary;
    committed."""
    setup = database_manager.session_factory()
    try:
        org = await _org(setup)
        kind = FacilityType(organization_id=org.id, name="Station")
        state = FacilityStatus(organization_id=org.id, name="In service")
        setup.add_all([kind, state])
        await setup.flush()
        # The documents are in no folder, which only a full administrator reads.
        officer = await _user(setup, org, "*")
        facility_ids = _adjacent(count)
        documents, photos, photo_folders = {}, {}, {}
        for number, facility_id in enumerate(facility_ids, start=1):
            setup.add(
                Facility(
                    id=facility_id,
                    organization_id=org.id,
                    name=f"Station {number}",
                    facility_type_id=kind.id,
                    status_id=state.id,
                )
            )
            await setup.flush()
            # Made now, so no request takes the organization-locked path that
            # creates a facility's folder: that lock would serialize the
            # requests before the photo rows and hide what is tested.
            folders = DocumentsService(setup)
            facility_folder = await folders.ensure_facility_folder(
                org.id, facility_id, f"Station {number}"
            )
            photos_folder = await folders.ensure_facility_sub_folder(
                org.id, facility_folder, FACILITY_PHOTOS_SUB_FOLDER
            )
            photo_folders[facility_id] = str(photos_folder.id)
            document = Document(
                organization_id=org.id,
                name=f"Station {number}",
                file_name=f"station-{number}.png",
                file_type="image/png",
                uploaded_by=officer.id,
            )
            setup.add(document)
            await setup.flush()
            documents[facility_id] = str(document.id)
            if number - 1 in photographed:
                photo = FacilityPhoto(
                    organization_id=org.id,
                    facility_id=facility_id,
                    file_path=f"document:{document.id}",
                    file_name=f"station-{number}.png",
                    is_primary=False,
                )
                setup.add(photo)
                await setup.flush()
                photos[facility_id] = str(photo.id)
        await setup.commit()
        return {
            "org_id": str(org.id),
            "user_id": str(officer.id),
            "facility_ids": facility_ids,
            "documents": documents,
            "photos": photos,
            "photo_folders": photo_folders,
        }
    finally:
        await setup.close()


async def _teardown(ids: dict) -> None:
    await discard_committed_audit_rows("user_id = :user", {"user": ids["user_id"]})
    cleanup = database_manager.session_factory()
    try:
        for statement in (
            "DELETE FROM facility_photos WHERE organization_id = :org",
            "DELETE FROM documents WHERE organization_id = :org",
            "DELETE FROM document_folders WHERE organization_id = :org",
            "DELETE FROM facilities WHERE organization_id = :org",
            "DELETE FROM facility_statuses WHERE organization_id = :org",
            "DELETE FROM facility_types WHERE organization_id = :org",
            "DELETE FROM user_positions WHERE user_id = :user",
            "DELETE FROM users WHERE organization_id = :org",
            "DELETE FROM positions WHERE organization_id = :org",
            "DELETE FROM organizations WHERE id = :org",
        ):
            await cleanup.execute(
                text(statement), {"org": ids["org_id"], "user": ids["user_id"]}
            )
        await cleanup.commit()
    finally:
        await cleanup.close()


async def _photos(facility_id: str) -> list[tuple[str, bool]]:
    reader = database_manager.session_factory()
    try:
        rows = await reader.execute(
            select(FacilityPhoto.file_path, FacilityPhoto.is_primary).where(
                FacilityPhoto.facility_id == facility_id
            )
        )
        return [(path, bool(primary)) for path, primary in rows.all()]
    finally:
        await reader.close()


async def _assert_side_effects_once(ids: dict, linked) -> None:
    """What a successful request leaves outside its photo row, once however
    many attempts it took (pitfall #36): each document linked to a facility
    in *linked* filed in that facility's Photos folder, the others left
    where they were, no document copied, one audit row for each request
    and no notification."""
    reader = database_manager.session_factory()
    try:
        filed = dict(
            (
                await reader.execute(
                    select(Document.id, Document.folder_id).where(
                        Document.organization_id == ids["org_id"]
                    )
                )
            ).all()
        )
        assert filed == {
            ids["documents"][facility_id]: (
                ids["photo_folders"][facility_id] if index in linked else None
            )
            for index, facility_id in enumerate(ids["facility_ids"])
        }
        for table, statement, value, expected in (
            (
                "audit_logs",
                "SELECT COUNT(*) FROM audit_logs WHERE user_id = :value",
                ids["user_id"],
                len(ids["facility_ids"]),
            ),
            (
                "notification_logs",
                "SELECT COUNT(*) FROM notification_logs"
                " WHERE organization_id = :value",
                ids["org_id"],
                0,
            ),
        ):
            rows = await reader.execute(text(statement), {"value": value})
            assert rows.scalar_one() == expected, table
    finally:
        await reader.close()


def _all_at_once(count: int, request):
    """Run *request(session, user, index)* for each of *count* facilities in
    its own session, holding each first commit until every request has made
    its locking reads: the overlap that deadlocked."""
    all_read = asyncio.Barrier(count)

    async def _one(index: int, user_id: str):
        session = database_manager.session_factory()
        real_commit = session.commit
        held = False

        async def _commit_after_all_have_read():
            nonlocal held
            if not held:
                held = True
                try:
                    # One serialized behind another never arrives; give up
                    # waiting rather than hang.
                    await asyncio.wait_for(all_read.wait(), timeout=3)
                except TimeoutError:
                    pass
            await real_commit()

        session.commit = _commit_after_all_have_read
        try:
            user = (
                await session.execute(select(User).where(User.id == user_id))
            ).scalar_one()
            await session.refresh(user, ["positions"])
            await request(session, user, index)
            # As get_db does once the response is ready: the audit row is
            # written after the endpoint's own commit.
            await session.commit()
        finally:
            await session.close()

    return _one


async def _link(ids: dict, session, user, facility_id: str) -> None:
    await facility_endpoints.create_facility_photo(
        photo_data=FacilityPhotoCreate(
            facility_id=facility_id,
            file_path=f"document:{ids['documents'][facility_id]}",
            file_name="new.png",
            is_primary=True,
        ),
        db=session,
        current_user=user,
    )


@pytest.mark.integration
@pytest.mark.usefixtures("_initialize_database")
@pytest.mark.parametrize("count", [2, 3, 8])
async def test_linking_primaries_to_neighbouring_facilities_all_succeed(count):
    ids = await _make_facilities(count)
    try:

        async def _request(session, user, index):
            await _link(ids, session, user, ids["facility_ids"][index])

        one = _all_at_once(count, _request)
        outcomes = await asyncio.gather(
            *(one(index, ids["user_id"]) for index in range(count)),
            return_exceptions=True,
        )

        assert outcomes == [None] * count
        for facility_id in ids["facility_ids"]:
            # One photo each, primary: a retried attempt filed nothing twice.
            assert await _photos(facility_id) == [
                (f"document:{ids['documents'][facility_id]}", True)
            ]
        await _assert_side_effects_once(ids, linked=range(count))
    finally:
        await _teardown(ids)


@pytest.mark.integration
@pytest.mark.usefixtures("_initialize_database")
@pytest.mark.parametrize("round_", range(10))
async def test_photos_made_primary_beside_primaries_being_linked_succeed(round_):
    """Every other facility has just had its photo deleted and gets a new
    primary linked; the rest make their existing photo primary. Until purge
    removes them, the deleted photos' delete-marked index entries are still
    locked by the scans, and on main about one round in four lost a request
    to 1213, usually a make-primary update. Each round is a fresh set of
    facilities; every request must succeed."""
    count = 8
    photographed = range(1, count, 2)
    ids = await _make_facilities(count, photographed=range(count))
    try:
        deleter = database_manager.session_factory()
        try:
            for index, facility_id in enumerate(ids["facility_ids"]):
                if index not in photographed:
                    assert await FacilitiesService(deleter).delete_photo(
                        ids["photos"][facility_id], ids["org_id"]
                    )
                    # The service leaves this to the caller.
                    await deleter.commit()
        finally:
            await deleter.close()

        async def _request(session, user, index):
            facility_id = ids["facility_ids"][index]
            if index in photographed:
                await facility_endpoints.update_facility_photo(
                    ids["photos"][facility_id],
                    photo_data=FacilityPhotoUpdate(is_primary=True),
                    db=session,
                    current_user=user,
                )
            else:
                await _link(ids, session, user, facility_id)

        one = _all_at_once(count, _request)
        outcomes = await asyncio.gather(
            *(one(index, ids["user_id"]) for index in range(count)),
            return_exceptions=True,
        )

        assert outcomes == [None] * count
        for facility_id in ids["facility_ids"]:
            assert await _photos(facility_id) == [
                (f"document:{ids['documents'][facility_id]}", True)
            ]
        await _assert_side_effects_once(
            ids, linked=[i for i in range(count) if i not in photographed]
        )
    finally:
        await _teardown(ids)


def _deadlock() -> OperationalError:
    return OperationalError(
        "stmt", {}, Exception(1213, "Deadlock found when trying to get lock")
    )


def _lock_wait() -> OperationalError:
    return OperationalError("stmt", {}, Exception(1205, "Lock wait timeout"))


def _user_stub() -> SimpleNamespace:
    return SimpleNamespace(id="u-1", organization_id="o-1", username="u")


@pytest.fixture
def reloads(monkeypatch):
    reload = AsyncMock(return_value=None)
    monkeypatch.setattr(facility_endpoints, "reload_user_after_deadlock", reload)
    return reload


PHOTO = SimpleNamespace(id="p-1", facility_id="f-1")


def _service(monkeypatch, method: str, attempts: list, *outcomes):
    async def _call(**_kwargs):
        # Counted before anything is scripted for it, and failed outright
        # rather than by IndexError, which the update endpoint would turn into
        # the very 500 a test may be expecting.
        attempts.append(None)
        if len(attempts) > len(outcomes):
            pytest.fail(f"attempt {len(attempts)} was not expected")
        outcome = outcomes[len(attempts) - 1]
        if isinstance(outcome, BaseException):
            raise outcome
        return outcome

    # There is no database here for the audit entry of a write that succeeds,
    # or for the values it compares to name the fields that changed.
    monkeypatch.setattr(facility_endpoints, "log_audit_event", AsyncMock())
    monkeypatch.setattr(
        facility_endpoints, "_stored_values", AsyncMock(return_value={})
    )
    monkeypatch.setattr(
        facility_endpoints,
        "FacilitiesService",
        lambda db: SimpleNamespace(**{method: _call}),
    )


@pytest.mark.unit
class TestTheLinkRetry:
    """Linking a stored file as a photo runs again after a deadlock, at most
    twice, and after no other error."""

    @pytest.fixture(autouse=True)
    def validated(self, monkeypatch):
        validate = AsyncMock(
            return_value=SimpleNamespace(file_name="a.png", file_type="image/png")
        )
        monkeypatch.setattr(
            facility_endpoints, "_validate_shared_document_reference", validate
        )
        return validate

    async def _link(self):
        return await facility_endpoints.create_facility_photo(
            photo_data=FacilityPhotoCreate(
                facility_id="f-1",
                file_path="document:d-1",
                file_name="a.png",
                is_primary=True,
            ),
            db=None,
            current_user=_user_stub(),
        )

    async def test_two_deadlocks_are_run_again(self, monkeypatch, reloads, validated):
        attempts: list = []
        _service(monkeypatch, "create_photo", attempts, _deadlock(), _deadlock(), PHOTO)
        assert await self._link() is PHOTO
        assert len(attempts) == 3
        # Each retry rolls back and loads the user again, then validates the
        # document again in the new transaction.
        assert reloads.await_count == 2
        assert validated.await_count == 3

    async def test_a_third_deadlock_is_raised(self, monkeypatch, reloads):
        attempts: list = []
        _service(
            monkeypatch, "create_photo", attempts, _deadlock(), _deadlock(), _deadlock()
        )
        with pytest.raises(OperationalError):
            await self._link()
        assert len(attempts) == 3

    async def test_another_database_error_is_not_run_again(self, monkeypatch, reloads):
        attempts: list = []
        _service(monkeypatch, "create_photo", attempts, _lock_wait())
        with pytest.raises(OperationalError):
            await self._link()
        assert len(attempts) == 1
        assert reloads.await_count == 0


@pytest.mark.unit
class TestTheUpdateRetry:
    """Making a photo primary runs again after a deadlock the same way, and
    answers 500 as before once it gives up."""

    async def _update(self):
        return await facility_endpoints.update_facility_photo(
            "p-1",
            photo_data=FacilityPhotoUpdate(is_primary=True),
            db=None,
            current_user=_user_stub(),
        )

    async def test_two_deadlocks_are_run_again(self, monkeypatch, reloads):
        attempts: list = []
        _service(monkeypatch, "update_photo", attempts, _deadlock(), _deadlock(), PHOTO)
        assert await self._update() is PHOTO
        assert len(attempts) == 3
        assert reloads.await_count == 2

    async def test_a_third_deadlock_answers_500(self, monkeypatch, reloads):
        attempts: list = []
        # A fourth outcome is scripted, so a fourth attempt would succeed
        # rather than hide behind the 500 expected here.
        _service(
            monkeypatch,
            "update_photo",
            attempts,
            _deadlock(),
            _deadlock(),
            _deadlock(),
            "p",
        )
        with pytest.raises(HTTPException) as raised:
            await self._update()
        assert raised.value.status_code == 500
        assert len(attempts) == 3
        assert reloads.await_count == 2

    async def test_another_database_error_is_not_run_again(self, monkeypatch, reloads):
        attempts: list = []
        _service(monkeypatch, "update_photo", attempts, _lock_wait())
        with pytest.raises(HTTPException) as raised:
            await self._update()
        assert raised.value.status_code == 500
        assert len(attempts) == 1
        assert reloads.await_count == 0

    async def test_a_missing_photo_is_still_404(self, monkeypatch, reloads):
        attempts: list = []
        _service(monkeypatch, "update_photo", attempts, None)
        with pytest.raises(HTTPException) as raised:
            await self._update()
        assert raised.value.status_code == 404
