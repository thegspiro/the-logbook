"""The primary photo deleted while a new primary is being uploaded.

An apparatus photo uploaded as primary clears the current primary first. The
upload reads, scans and converts its file before any lock, because a HEIC
conversion can take 25 seconds, and that clearing read was a plain SELECT.
Under InnoDB's REPEATABLE READ it answered from the snapshot the request's
first read opened, so a primary another officer deleted in the meantime was
still found, set to not-primary, and the flush's UPDATE matched no row:
StaleDataError, a 500, and the new photo thrown away.

REAL, independently committing sessions: the savepoint-based ``db_session``
fixture never commits, so it cannot show one transaction a row another has
deleted. Everything created is removed explicitly.
"""

import asyncio
import io
import uuid
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from sqlalchemy import select, text
from sqlalchemy.exc import OperationalError
from starlette.datastructures import Headers, UploadFile

from app.api.v1.endpoints import apparatus as apparatus_endpoints
from app.core.database import database_manager
from app.models.apparatus import Apparatus, ApparatusPhoto
from app.models.user import User
from app.services import file_storage_service, module_documents, upload_scanning
from app.services.apparatus_service import ApparatusService
from app.services.documents_service import DocumentsService
from tests.audit_cleanup import discard_committed_audit_rows
from tests.test_apparatus_files import PNG, _apparatus, _org, _user

pytestmark = pytest.mark.integration


@pytest.fixture
def uploads(tmp_path, monkeypatch):
    monkeypatch.setattr(file_storage_service, "UPLOADS_ROOT", str(tmp_path))
    monkeypatch.setattr(upload_scanning, "is_malware_scan_enabled", lambda: False)
    return tmp_path


@pytest.fixture
async def fleet(_initialize_database):
    """An apparatus with a primary photo and an officer, committed; removed
    afterwards."""
    setup = database_manager.session_factory()
    try:
        org = await _org(setup)
        vehicle = await _apparatus(setup, org)
        officer = await _user(setup, org, "apparatus.view", "apparatus.edit")
        primary = ApparatusPhoto(
            organization_id=org.id,
            apparatus_id=vehicle.id,
            file_path="https://example.com/engine-1.jpg",
            file_name="engine-1.jpg",
            is_primary=True,
        )
        setup.add(primary)
        await setup.commit()
        ids = {
            "org_id": str(org.id),
            "apparatus_id": str(vehicle.id),
            "user_id": str(officer.id),
            "primary_id": str(primary.id),
        }
    finally:
        await setup.close()
    try:
        yield ids
    finally:
        await _teardown(ids)


async def _teardown(ids: dict) -> None:
    await discard_committed_audit_rows("user_id = :user", {"user": ids["user_id"]})
    cleanup = database_manager.session_factory()
    try:
        for statement in (
            "DELETE FROM apparatus_photos WHERE organization_id = :org",
            "DELETE FROM documents WHERE organization_id = :org",
            "DELETE FROM document_folders WHERE organization_id = :org",
            "DELETE FROM apparatus WHERE organization_id = :org",
            "DELETE FROM apparatus_statuses WHERE organization_id = :org",
            "DELETE FROM apparatus_types WHERE organization_id = :org",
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


async def _primaries(apparatus_id: str) -> list[str]:
    reader = database_manager.session_factory()
    try:
        rows = await reader.execute(
            select(ApparatusPhoto.file_name).where(
                ApparatusPhoto.apparatus_id == apparatus_id,
                ApparatusPhoto.is_primary.is_(True),
            )
        )
        return list(rows.scalars().all())
    finally:
        await reader.close()


async def test_a_primary_deleted_during_the_upload_does_not_fail_it(
    fleet, uploads, monkeypatch
):
    real_prepare = module_documents.prepare_document_upload

    async def _prepare_then_delete(*args, **kwargs):
        prepared = await real_prepare(*args, **kwargs)
        other = database_manager.session_factory()
        try:
            assert await ApparatusService(other).delete_photo(
                fleet["primary_id"], fleet["org_id"]
            )
        finally:
            await other.close()
        return prepared

    monkeypatch.setattr(
        module_documents, "prepare_document_upload", _prepare_then_delete
    )

    request = database_manager.session_factory()
    try:
        # What get_current_user does first: a plain read, which fixes the
        # request transaction's REPEATABLE READ snapshot before the delete.
        user = (
            await request.execute(select(User).where(User.id == fleet["user_id"]))
        ).scalar_one()
        await request.refresh(user, ["positions"])

        photo = await apparatus_endpoints.upload_apparatus_photo(
            fleet["apparatus_id"],
            file=UploadFile(
                file=io.BytesIO(PNG),
                filename="IMG_2291.png",
                headers=Headers({"content-type": "image/png"}),
            ),
            title="Officer side",
            description=None,
            photo_type="exterior",
            taken_at=None,
            is_primary=True,
            db=request,
            current_user=user,
        )
        new_id = str(photo.id)
    finally:
        await request.close()

    assert uuid.UUID(new_id)
    assert await _primaries(fleet["apparatus_id"]) == ["IMG_2291.png"]


# Two vehicles whose ids sort last and next to each other, so no other
# vehicle's photos sit between them in idx_apparatus_photos_is_primary
# (apparatus_id, is_primary) and the gap after the first vehicle's entries is
# the one before the second's.
_ADJACENT = (
    "ffffffff-ffff-4fff-8fff-fffffffffff0",
    "ffffffff-ffff-4fff-8fff-fffffffffff1",
)


@pytest.fixture
async def two_vehicles(_initialize_database):
    """Two vehicles with no photos yet, their folders already made, and an
    officer, committed; removed afterwards. With no entries in the index, both
    vehicles' primary reads lock the same gap: the one after the pair."""
    setup = database_manager.session_factory()
    try:
        org = await _org(setup)
        first = await _apparatus(setup, org)
        second = Apparatus(
            id=_ADJACENT[1],
            organization_id=org.id,
            unit_number="Engine 2",
            apparatus_type_id=first.apparatus_type_id,
            status_id=first.status_id,
        )
        setup.add(second)
        await setup.flush()
        # Re-key the first vehicle so the pair sorts last and together.
        await setup.execute(
            text("UPDATE apparatus SET id = :new WHERE id = :old"),
            {"new": _ADJACENT[0], "old": first.id},
        )
        officer = await _user(setup, org, "apparatus.view", "apparatus.edit")
        for vehicle_id, unit in zip(_ADJACENT, ("Engine 1", "Engine 2")):
            # Made now, so neither upload takes the organization-locked slow
            # path that creates a vehicle's folder: that lock would serialize
            # the two uploads before the photo rows and hide what is tested.
            await DocumentsService(setup).ensure_apparatus_folder(
                org.id, vehicle_id, unit
            )
        await setup.commit()
        ids = {"org_id": str(org.id), "user_id": str(officer.id)}
    finally:
        await setup.close()
    try:
        yield ids
    finally:
        await _teardown(ids)


async def test_primary_uploads_to_two_vehicles_at_once_both_succeed(
    two_vehicles, uploads, monkeypatch
):
    """The primary read is a locking range read, which also locks the gap
    after the vehicle's entries: the gap the next vehicle's entries sit in.
    Two uploads to neighbouring vehicles each held a gap the other had to
    insert into, and InnoDB killed one with a deadlock (1213). Both uploads
    are held at their commit until both have read, which is the overlap."""
    both_read = asyncio.Barrier(2)

    async def _upload(vehicle_id: str):
        session = database_manager.session_factory()
        real_commit = session.commit
        held = False

        async def _commit_after_both_have_read():
            nonlocal held
            if not held:
                held = True
                try:
                    # The one that is serialized behind the other never
                    # arrives; give up waiting rather than hang.
                    await asyncio.wait_for(both_read.wait(), timeout=3)
                except TimeoutError:
                    pass
            await real_commit()

        session.commit = _commit_after_both_have_read
        try:
            user = (
                await session.execute(
                    select(User).where(User.id == two_vehicles["user_id"])
                )
            ).scalar_one()
            await session.refresh(user, ["positions"])
            await apparatus_endpoints.upload_apparatus_photo(
                vehicle_id,
                file=UploadFile(
                    file=io.BytesIO(PNG),
                    filename="new.png",
                    headers=Headers({"content-type": "image/png"}),
                ),
                title=None,
                description=None,
                photo_type="exterior",
                taken_at=None,
                is_primary=True,
                db=session,
                current_user=user,
            )
        finally:
            await session.close()

    outcomes = await asyncio.gather(
        *(_upload(vehicle_id) for vehicle_id in _ADJACENT), return_exceptions=True
    )

    assert outcomes == [None, None]
    for vehicle_id in _ADJACENT:
        assert await _primaries(vehicle_id) == ["new.png"]


async def test_deleting_an_apparatus_locks_it_before_its_photos(fleet):
    """create_photo locks the apparatus, then its photos. delete_apparatus
    cascaded to the photos first and reached the apparatus row last, the
    reverse order, so one racing a primary upload deadlocked. With the row
    held, the delete must wait on it before touching any photo."""
    holder = database_manager.session_factory()
    deleter = database_manager.session_factory()
    deleting = None
    try:
        await holder.execute(
            select(Apparatus.id)
            .where(Apparatus.id == fleet["apparatus_id"])
            .with_for_update()
        )
        deleting = asyncio.create_task(
            ApparatusService(deleter).delete_apparatus(
                fleet["apparatus_id"], fleet["org_id"]
            )
        )
        await asyncio.sleep(1)
        assert not deleting.done()

        probe = database_manager.session_factory()
        try:
            await probe.execute(text("SET SESSION innodb_lock_wait_timeout = 1"))
            locked = (
                await probe.execute(
                    select(ApparatusPhoto.id)
                    .where(ApparatusPhoto.id == fleet["primary_id"])
                    .with_for_update()
                )
            ).scalar_one_or_none()
        finally:
            # A session variable survives the connection's return to the
            # pool, which only rolls back, so the next test to borrow this
            # connection would give up on a lock after a second. Discard the
            # connection instead of returning it. (Resetting the variable is
            # not enough: after the rollback a statement runs on whichever
            # connection the pool gives out next, and if the probe's own
            # query failed the reset may not run at all.)
            await (await probe.connection()).invalidate()
            await probe.close()
        assert locked == fleet["primary_id"]

        await holder.rollback()
        assert await asyncio.wait_for(deleting, timeout=10) is True
    finally:
        # Let a delete still waiting on the row finish, so the teardown does
        # not queue behind the photo locks it holds.
        await holder.rollback()
        await holder.close()
        if deleting is not None:
            await asyncio.gather(deleting, return_exceptions=True)
        await deleter.close()


async def _signed_in(session, user_id: str) -> User:
    user = (await session.execute(select(User).where(User.id == user_id))).scalar_one()
    await session.refresh(user, ["positions"])
    return user


async def _upload_photo(session, user, vehicle_id: str, *, is_primary: bool):
    return await apparatus_endpoints.upload_apparatus_photo(
        vehicle_id,
        file=UploadFile(
            file=io.BytesIO(PNG),
            filename="primary.png" if is_primary else "regular.png",
            headers=Headers({"content-type": "image/png"}),
        ),
        title=None,
        description=None,
        photo_type="exterior",
        taken_at=None,
        is_primary=is_primary,
        db=session,
        current_user=user,
    )


async def test_a_primary_and_a_regular_upload_to_one_vehicle_both_succeed(
    two_vehicles, uploads, monkeypatch
):
    """A regular upload holds the vehicle folder and then inserts a document,
    whose foreign key takes a shared lock on the organization row. Primary
    uploads once locked the organization row exclusively before the folder,
    so a primary upload arriving between the two held the organization while
    waiting on the folder the regular one held: a deadlock."""
    vehicle_id = _ADJACENT[0]
    regular_has_folder = asyncio.Event()
    primary_is_waiting = asyncio.Event()
    real_filing_folder = apparatus_endpoints._filing_folder

    async def _filing_folder(db, apparatus, user, sub_folder):
        folder = await real_filing_folder(db, apparatus, user, sub_folder)
        if db is regular:
            regular_has_folder.set()
            await primary_is_waiting.wait()
        return folder

    monkeypatch.setattr(apparatus_endpoints, "_filing_folder", _filing_folder)

    regular = database_manager.session_factory()
    primary = database_manager.session_factory()

    async def _regular():
        try:
            await _upload_photo(
                regular,
                await _signed_in(regular, two_vehicles["user_id"]),
                vehicle_id,
                is_primary=False,
            )
        finally:
            await regular.close()

    async def _primary():
        try:
            user = await _signed_in(primary, two_vehicles["user_id"])
            await regular_has_folder.wait()
            upload = asyncio.create_task(
                _upload_photo(primary, user, vehicle_id, is_primary=True)
            )
            # Long enough to reach whatever it waits on behind the regular
            # upload's folder lock.
            await asyncio.sleep(1)
            primary_is_waiting.set()
            await upload
        finally:
            await primary.close()

    outcomes = await asyncio.gather(_regular(), _primary(), return_exceptions=True)

    assert outcomes == [None, None]
    assert await _primaries(vehicle_id) == ["primary.png"]


def _deadlock() -> OperationalError:
    return OperationalError(
        "stmt", {}, Exception(1213, "Deadlock found when trying to get lock")
    )


class TestTheRetry:
    """The upload runs its filing again after a deadlock, at most twice, and
    after no other error."""

    @pytest.fixture
    def filing(self, monkeypatch):
        attempts: list = []
        monkeypatch.setattr(
            apparatus_endpoints,
            "_apparatus_in_org",
            AsyncMock(return_value=SimpleNamespace(id="app-1")),
        )
        monkeypatch.setattr(
            module_documents, "prepare_document_upload", AsyncMock(return_value=None)
        )
        monkeypatch.setattr(
            apparatus_endpoints, "_reload_after_deadlock", AsyncMock(return_value=None)
        )
        monkeypatch.setattr(apparatus_endpoints, "log_audit_event", AsyncMock())
        return attempts

    async def _upload(self):
        return await apparatus_endpoints.upload_apparatus_photo(
            "app-1",
            file=None,
            title=None,
            description=None,
            photo_type=None,
            taken_at=None,
            is_primary=True,
            db=None,
            current_user=SimpleNamespace(id="u-1", organization_id="o-1", username="u"),
        )

    def _file(self, monkeypatch, attempts, *outcomes):
        async def _file_apparatus_photo(*_args):
            outcome = outcomes[len(attempts)]
            attempts.append(outcome)
            if isinstance(outcome, BaseException):
                raise outcome
            return outcome, SimpleNamespace(
                id="d-1", file_type="image/png", file_size=1
            )

        monkeypatch.setattr(
            apparatus_endpoints, "_file_apparatus_photo", _file_apparatus_photo
        )

    async def test_a_deadlock_is_run_again(self, monkeypatch, filing):
        self._file(monkeypatch, filing, _deadlock(), "photo")
        assert await self._upload() == "photo"
        assert len(filing) == 2

    async def test_two_deadlocks_are_run_again(self, monkeypatch, filing):
        # Three or more uploads meeting in one gap can deadlock a retry too.
        self._file(monkeypatch, filing, _deadlock(), _deadlock(), "photo")
        assert await self._upload() == "photo"
        assert len(filing) == 3

    async def test_a_third_deadlock_is_raised(self, monkeypatch, filing):
        self._file(monkeypatch, filing, _deadlock(), _deadlock(), _deadlock())
        with pytest.raises(OperationalError):
            await self._upload()
        assert len(filing) == 3

    async def test_another_database_error_is_not_run_again(self, monkeypatch, filing):
        lock_wait = OperationalError("stmt", {}, Exception(1205, "Lock wait timeout"))
        self._file(monkeypatch, filing, lock_wait)
        with pytest.raises(OperationalError):
            await self._upload()
        assert len(filing) == 1


class TestTheLinkRetry:
    """Linking a stored file as a photo retries a deadlock the same way."""

    @pytest.fixture
    def reloads(self, monkeypatch):
        reload = AsyncMock(return_value=None)
        monkeypatch.setattr(apparatus_endpoints, "_reload_after_deadlock", reload)
        return reload

    @pytest.fixture
    def creating(self, monkeypatch, reloads):
        attempts: list = []
        monkeypatch.setattr(
            apparatus_endpoints,
            "_apparatus_in_org",
            AsyncMock(return_value=SimpleNamespace(id="app-1")),
        )
        monkeypatch.setattr(
            apparatus_endpoints,
            "_referenced_document_id",
            AsyncMock(return_value="d-1"),
        )
        return attempts

    def _service(self, monkeypatch, attempts, *outcomes):
        async def _create_photo(**_kwargs):
            outcome = outcomes[len(attempts)]
            attempts.append(outcome)
            if isinstance(outcome, BaseException):
                raise outcome
            return outcome

        monkeypatch.setattr(
            apparatus_endpoints,
            "ApparatusService",
            lambda db: SimpleNamespace(create_photo=_create_photo),
        )

    async def _link(self):
        return await apparatus_endpoints.create_apparatus_photo(
            "app-1",
            photo_data=SimpleNamespace(
                apparatus_id=None, file_path="document:d-1", is_primary=True
            ),
            db=None,
            current_user=SimpleNamespace(id="u-1", organization_id="o-1"),
        )

    async def test_two_deadlocks_are_run_again(self, monkeypatch, creating, reloads):
        self._service(monkeypatch, creating, _deadlock(), _deadlock(), "photo")
        assert await self._link() == "photo"
        assert len(creating) == 3
        # Each retry rolls back and loads the user again first.
        assert reloads.await_count == 2

    async def test_a_third_deadlock_is_raised(self, monkeypatch, creating):
        self._service(monkeypatch, creating, _deadlock(), _deadlock(), _deadlock())
        with pytest.raises(OperationalError):
            await self._link()
        assert len(creating) == 3

    async def test_another_database_error_is_not_run_again(
        self, monkeypatch, creating, reloads
    ):
        lock_wait = OperationalError("stmt", {}, Exception(1205, "Lock wait timeout"))
        self._service(monkeypatch, creating, lock_wait)
        with pytest.raises(OperationalError):
            await self._link()
        assert len(creating) == 1
        assert reloads.await_count == 0


async def test_a_retry_waits_after_its_rollback_and_then_reloads(monkeypatch):
    """The wait comes after the rollback has released the locks, so uploads
    that deadlocked together do not start again together; then the user is
    loaded again for the next attempt."""
    order: list = []

    async def _rollback():
        order.append("rollback")

    async def _execute(statement):
        order.append("reload")

    async def _sleep(seconds):
        order.append(("sleep", seconds))

    monkeypatch.setattr(apparatus_endpoints.asyncio, "sleep", _sleep)
    db = SimpleNamespace(rollback=_rollback, execute=_execute)

    await apparatus_endpoints._reload_after_deadlock(db, "u-1", "o-1")

    assert [step if isinstance(step, str) else step[0] for step in order] == [
        "rollback",
        "sleep",
        "reload",
    ]
    waited = order[1][1]
    assert 0 <= waited <= apparatus_endpoints._DEADLOCK_RETRY_JITTER
