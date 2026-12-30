"""
A designated shift officer must be seated on the crew board.

`_sync_officer_assignment` decided whether the board had an "officer" seat by
reading `BasicApparatus.positions` alone. The panel renders from more than that:
the shift's own seats, or the apparatus's when the shift names none.

The two disagreed on exactly the departments that run the full Apparatus
module, which deliberately does not model riding positions. There
`apparatus.positions` is empty, so the sync returned before seating anybody
while the board rendered happily from the shift's own positions: the panel
named a Shift Officer who held no seat, appeared on no roster, and was not
counted toward staffing.

Mocked session — no DB — so it runs in the sandbox.
"""

from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import pytest

from app.models.training import AssignmentStatus, ShiftPosition
from app.services.scheduling_service import SchedulingService


@pytest.fixture(autouse=True)
def _no_medical_clearance_rule(monkeypatch):
    """The clearance gate on the officer seat is tested against the database."""
    monkeypatch.setattr(
        "app.services.scheduling_service.load_medical_clearance_rule",
        AsyncMock(return_value=("off", frozenset())),
    )


@pytest.fixture
def mock_db():
    db = AsyncMock()
    db.add = MagicMock()
    db.commit = AsyncMock()
    db.refresh = AsyncMock()
    db.execute = AsyncMock()
    return db


@pytest.fixture
def service(mock_db):
    service = SchedulingService(mock_db)
    # Leave, time off, eligibility and clearance are tested against the
    # database, in test_shift_officer_checks.py and
    # test_not_cleared_shift_paths.py.
    service._officer_move_refusal = AsyncMock(return_value=None)
    service._unseated_officer_refusal = AsyncMock(return_value=None)
    return service


def _scalars(rows):
    result = MagicMock()
    result.scalar_one_or_none.return_value = rows[0] if rows else None
    result.scalars.return_value.all.return_value = rows
    return result


def _shift(positions):
    shift = MagicMock()
    shift.id = str(uuid4())
    shift.apparatus_id = str(uuid4())
    shift.positions = positions
    return shift


def _apparatus(positions):
    rig = MagicMock()
    rig.positions = positions
    rig.seating_capacity = None
    return rig


async def _seat(service, mock_db, shift, apparatus, existing=None):
    """Run the sync with a stubbed apparatus lookup and roster."""
    service._get_apparatus_map = AsyncMock(
        return_value={shift.apparatus_id: apparatus} if apparatus else {}
    )
    # 1st execute: the officer's own live assignment. 2nd: whoever else holds
    # the officer seat and must be displaced. Then, only when the officer has
    # no live seat, the delete clearing a declined/cancelled row of theirs.
    mock_db.execute.side_effect = [
        _scalars([existing] if existing else []),
        _scalars([]),
        *([] if existing else [_scalars([])]),
    ]
    officer_id = str(uuid4())
    await service._sync_officer_assignment(shift, officer_id, uuid4())
    return officer_id


class TestOfficerSeating:
    async def test_seats_from_the_shifts_own_positions(self, service, mock_db):
        """The regression: no riding positions on the rig, but seats on the shift."""
        shift = _shift([{"position": "officer", "required": True}])

        officer_id = await _seat(service, mock_db, shift, _apparatus([]))

        assert mock_db.add.call_count == 1
        created = mock_db.add.call_args.args[0]
        assert created.user_id == officer_id
        assert created.position == ShiftPosition.OFFICER
        assert created.assignment_status == AssignmentStatus.ASSIGNED

    async def test_an_officer_seat_only_the_shift_has_is_filled(self, service, mock_db):
        """The board draws the shift's own seats, so its officer seat counts."""
        shift = _shift([{"position": "officer", "required": True}])

        await _seat(service, mock_db, shift, _apparatus(["driver", "firefighter"]))

        assert mock_db.add.call_count == 1

    async def test_an_officer_seat_only_the_apparatus_has_is_filled(
        self, service, mock_db
    ):
        """A named officer is on the roster even where the shift omits the seat."""
        shift = _shift([{"position": "firefighter", "required": True}])

        await _seat(service, mock_db, shift, _apparatus(["officer", "driver"]))

        assert mock_db.add.call_count == 1

    async def test_the_rigs_seats_are_used_when_the_shift_names_none(
        self, service, mock_db
    ):
        shift = _shift(None)

        await _seat(service, mock_db, shift, _apparatus(["officer", "driver"]))

        assert mock_db.add.call_count == 1

    def test_the_crew_board_offers_the_seats_the_server_grants(self, service):
        """Signup and assignment are held to the shift's own seats, so a board
        listing the rig's offered seats that were then refused."""
        rig = _apparatus(["officer", "driver", "firefighter"])

        def board(positions):
            shift = {"apparatus_id": "e1", "positions": positions, "min_staffing": 1}
            seats = service._enrich_shift_dict(shift, {"e1": rig})
            return [seat["position"] for seat in seats["apparatus_positions"]]

        assert board([{"position": "ems", "required": True}]) == ["ems"]
        assert board(None) == ["officer", "driver", "firefighter"]

    async def test_no_officer_seat_anywhere_seats_nobody(self, service, mock_db):
        """A rig with no officer seat is not given one by the shift officer."""
        shift = _shift([{"position": "firefighter", "required": True}])

        await _seat(service, mock_db, shift, _apparatus([]))

        mock_db.add.assert_not_called()

    async def test_shift_without_positions_seats_nobody(self, service, mock_db):
        """No seats resolved from either source means there is no board to seat on."""
        shift = _shift(None)

        await _seat(service, mock_db, shift, _apparatus([]))

        mock_db.add.assert_not_called()

    async def test_existing_assignment_is_promoted_not_duplicated(
        self, service, mock_db
    ):
        """An officer already crewing the shift moves seats rather than doubling up."""
        shift = _shift([{"position": "officer", "required": True}])
        existing = MagicMock()
        existing.position = ShiftPosition.FIREFIGHTER

        await _seat(service, mock_db, shift, _apparatus([]), existing=existing)

        mock_db.add.assert_not_called()
        assert existing.position == ShiftPosition.OFFICER
