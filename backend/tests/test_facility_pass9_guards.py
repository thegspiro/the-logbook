"""App review B4 pass 9 — facilities backend guards. Mocked sessions, no DB.

* FAC2-34: a blank facility number reached the unique index as a real value,
  and a duplicate that slipped past the pre-check answered 500.
* FAC2-35: two concurrent room moves could each pass the cycle check and
  leave two rooms inside each other.
* FAC2-36: completing a maintenance record with an explicit
  ``completed_date: null`` erased the date the transition had just stamped.
"""

import inspect
from datetime import date
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import uuid4

import pytest
from sqlalchemy.exc import IntegrityError

from app.schemas.facilities import (
    FacilityBase,
    FacilityCreate,
    FacilityMaintenanceUpdate,
    FacilityUpdate,
)
from app.services.facilities_service import FacilitiesService

pytestmark = pytest.mark.unit


@pytest.fixture
def mock_db():
    db = AsyncMock()
    db.add = MagicMock()
    db.commit = AsyncMock()
    db.rollback = AsyncMock()
    db.flush = AsyncMock()
    db.refresh = AsyncMock()
    db.execute = AsyncMock()
    return db


@pytest.fixture
def service(mock_db):
    svc = FacilitiesService(mock_db)
    # create_facility fills in the default type and status when none is sent.
    svc._find_default_type = AsyncMock(return_value=SimpleNamespace(id="type"))
    svc._find_default_status = AsyncMock(return_value=SimpleNamespace(id="status"))
    return svc


def _duplicate_number() -> IntegrityError:
    return IntegrityError(
        "INSERT INTO facilities",
        {},
        Exception(
            "(1062, \"Duplicate entry 'org-STA-01' for key "
            "'facilities.idx_facilities_org_number'\")"
        ),
    )


class TestFacilityNumber:
    @pytest.mark.parametrize("blank", ["", "   "])
    def test_a_blank_number_on_create_is_no_number(self, blank):
        assert (
            FacilityCreate(name="Station 1", facility_number=blank).facility_number
            is None
        )

    @pytest.mark.parametrize("blank", ["", "   "])
    def test_a_blank_number_on_update_clears_it(self, blank):
        data = FacilityUpdate(facility_number=blank)
        assert data.facility_number is None
        assert "facility_number" in data.model_dump(exclude_unset=True)

    def test_a_stored_number_is_returned_as_stored(self):
        # Devin, on this pull request: the trim belongs to writes.
        # FacilityResponse inherits FacilityBase, so a validator there trimmed
        # a padded number on the detail response while the list returned it
        # untouched, and the two disagreed about a number nobody changed.
        assert FacilityBase(name="S", facility_number=" STA-01").facility_number == (
            " STA-01"
        )

    def test_a_number_is_trimmed(self):
        assert (
            FacilityCreate(name="S", facility_number=" STA-01 ").facility_number
            == "STA-01"
        )

    async def test_a_duplicate_past_the_check_is_a_400_not_a_500(
        self, service, mock_db
    ):
        mock_db.execute.return_value = MagicMock(
            scalar_one_or_none=MagicMock(return_value=None)
        )
        mock_db.commit.side_effect = _duplicate_number()

        with pytest.raises(ValueError, match="already exists"):
            await service.create_facility(
                FacilityCreate(name="Station 1", facility_number="STA-01"),
                organization_id=str(uuid4()),
                created_by=str(uuid4()),
            )
        mock_db.rollback.assert_awaited()

    async def test_a_duplicate_on_rename_is_a_400(self, service, mock_db):
        facility = SimpleNamespace(
            id=str(uuid4()),
            facility_number="STA-02",
            status_id=None,
            display_name="Station 2",
        )
        mock_db.execute.return_value = MagicMock(
            scalar_one_or_none=MagicMock(return_value=None)
        )
        mock_db.commit.side_effect = _duplicate_number()

        with patch.object(service, "get_facility", AsyncMock(return_value=facility)):
            with pytest.raises(ValueError, match="already exists"):
                await service.update_facility(
                    facility.id,
                    FacilityUpdate(facility_number="STA-01"),
                    organization_id=str(uuid4()),
                    updated_by=str(uuid4()),
                )
        mock_db.rollback.assert_awaited()

    async def test_another_integrity_error_is_not_reported_as_a_duplicate(
        self, service, mock_db
    ):
        mock_db.execute.return_value = MagicMock(
            scalar_one_or_none=MagicMock(return_value=None)
        )
        mock_db.commit.side_effect = IntegrityError(
            "INSERT", {}, Exception("(1452, 'foreign key constraint fails')")
        )
        with pytest.raises(IntegrityError):
            await service.create_facility(
                FacilityCreate(name="Station 1", facility_number="STA-01"),
                organization_id=str(uuid4()),
                created_by=str(uuid4()),
            )


class TestConcurrentRoomMoves:
    async def test_a_cycle_committed_by_another_move_is_caught(self, service):
        # The other request has just put the parent under this room. The
        # descendant walk answered from a snapshot taken before that commit
        # and found nothing; the locked walk up from the parent sees it.
        facility_id, room_id = str(uuid4()), str(uuid4())
        parent = SimpleNamespace(id=str(uuid4()), facility_id=facility_id)
        with patch.object(
            service, "get_room", AsyncMock(return_value=parent)
        ), patch.object(
            service, "_room_descendants", AsyncMock(return_value=(set(), 1))
        ), patch.object(
            service, "_lock_facility_rooms", AsyncMock()
        ), patch.object(
            service,
            "_locked_ancestor_ids",
            AsyncMock(return_value={parent.id, room_id}),
        ):
            with pytest.raises(ValueError, match="own sub-rooms"):
                await service._assert_parent_room_valid(
                    parent.id, str(uuid4()), facility_id, room_id=room_id
                )

    def test_the_facility_is_locked_before_the_walk(self):
        source = inspect.getsource(FacilitiesService._assert_parent_room_valid)
        assert "_lock_facility_rooms(" in source
        assert source.index("_lock_facility_rooms(") < source.index(
            "_locked_ancestor_ids("
        )

    def test_deleting_a_room_takes_the_facility_lock_first(self):
        # Devin, on this pull request: a move locks the facility, then the
        # destination's ancestors, then writes the moved room. A delete that
        # re-parents the children without the facility lock could take the
        # moved room first and wait on the destination. One order for every
        # hierarchy writer: the facility row first.
        source = inspect.getsource(FacilitiesService.delete_room)
        assert "_lock_facility_rooms(" in source
        assert source.index("_lock_facility_rooms(") < source.index("update(")

    def test_the_lock_and_the_walk_are_locking_reads(self):
        for method in (
            FacilitiesService._lock_facility_rooms,
            FacilitiesService._locked_ancestor_ids,
        ):
            assert "with_for_update()" in inspect.getsource(method)


class TestCompletionDate:
    async def test_an_explicit_null_keeps_the_stamped_date(self, service, mock_db):
        today = date(2026, 12, 10)
        record = SimpleNamespace(
            id=str(uuid4()),
            is_completed=False,
            completed_date=None,
            completed_by=None,
            is_overdue=True,
            is_historic=False,
            occurred_date=None,
            due_date=None,
            maintenance_type_id=None,
            facility_id=str(uuid4()),
            system_id=None,
        )
        with patch.object(
            service, "get_maintenance_record", AsyncMock(return_value=record)
        ), patch(
            "app.services.facilities_service.resolve_org_today",
            AsyncMock(return_value=today),
        ), patch(
            "app.services.facilities_service.apply_updates",
            lambda obj, data, **_: [setattr(obj, k, v) for k, v in data.items()],
        ):
            await service.update_maintenance_record(
                record.id,
                FacilityMaintenanceUpdate(is_completed=True, completed_date=None),
                organization_id=str(uuid4()),
                updated_by=str(uuid4()),
            )
        assert record.is_completed is True
        assert record.completed_date == today


class TestFacilityFolderName:
    """FAC2-38: the facility's folder is named once, when it is first made,
    and the upload and link paths named it ``facility.name`` while the folder
    listing named it ``display_name``, so a numbered station's folder read
    "Main" or "STA-01 - Main" depending on which route got there first."""

    def test_every_route_names_the_folder_by_its_display_name(self):
        import re

        from app.api.v1.endpoints import facilities as endpoints

        source = inspect.getsource(endpoints)
        calls = re.findall(r"ensure_facility_folder\((.*?)\n\s*\)", source, re.S)
        assert calls
        for args in calls:
            assert "facility.name" not in args
