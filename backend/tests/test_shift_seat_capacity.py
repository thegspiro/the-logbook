"""
Self-service signup respects how many people the shift holds.

Two shapes of shift, two rules. A shift with named positions was already
capped seat by seat ("Position was filled after this request was submitted").
A shift that names no positions has only ``min_staffing`` to say how big the
crew is, and nothing was reading it — so the calendar could show "Full 4/4"
while the server kept accepting a fifth, a sixth, a seventh.

Officer assignment is deliberately *not* capped: adding a fifth body to a
four-seat shift is something an officer does on purpose, and refusing it would
make the roster disagree with who is actually turning up.
"""

from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch
from uuid import uuid4

import pytest

from app.models.user import User
from app.services.scheduling_service import SchedulingService
from tests.clearance_support import _everyone_cleared

__all__ = ["_everyone_cleared"]

pytestmark = pytest.mark.usefixtures("_everyone_cleared")


@pytest.fixture(autouse=True)
def _department_today(monkeypatch):
    """The service asks the org for its date; answer with the same
    ``date.today()`` the fixtures here are built from."""
    monkeypatch.setattr(
        "app.services.scheduling_service.resolve_org_today",
        AsyncMock(return_value=date.today()),
    )


@pytest.fixture(autouse=True)
def _no_medical_clearance_rule(monkeypatch):
    """No seat needs medical clearance here. The rule is read before the seat
    counts and is not what these tests are about; the stub session below
    replays only the queries they are."""
    monkeypatch.setattr(
        "app.services.scheduling_service.load_medical_clearance_rule",
        AsyncMock(return_value=("off", frozenset())),
    )


ORG = uuid4()
USER = uuid4()


class _ValidationSession:
    """Replays the query sequence `_validate_assignment_candidate` issues.

    In order: the member is active, their row is locked, they hold no other
    seat (so nothing to overlap), they have no approved time off, and then the
    seat counts. Only the counts vary between these tests, so the first four
    are fixed and every later query answers with `filled`.
    """

    def __init__(self, filled):
        self._filled = filled
        self.calls = 0

    async def get(self, _model, _ident):
        # No organization row in the session: the default suspension policy,
        # which is what these tests are not about.
        return None

    async def execute(self, _statement):
        self.calls += 1
        if self.calls == 1:  # member is active and in-org
            return SimpleNamespace(scalar_one_or_none=lambda: str(USER))
        if self.calls == 2:  # the member's row lock, whose rows are not read
            return SimpleNamespace()
        if self.calls == 3:  # no seat held, on this shift or another
            return SimpleNamespace(scalars=lambda: [])
        if self.calls == 4:  # no approved time off
            return SimpleNamespace(scalar=lambda: None)
        return SimpleNamespace(scalar=lambda: self._filled)


def _shift(min_staffing, positions=None):
    return SimpleNamespace(
        id="shift-1",
        shift_date=date.today() + timedelta(days=3),
        start_time=datetime.now(timezone.utc) + timedelta(days=3),
        end_time=None,
        status="scheduled",
        is_finalized=False,
        min_staffing=min_staffing,
        positions=positions,
    )


def _service(filled):
    service = SchedulingService(_ValidationSession(filled))
    service._check_driver_qualification = AsyncMock(return_value=None)
    return service


async def _validate(service, shift, **kwargs):
    from app.services.member_leave_service import MemberLeaveService

    original = MemberLeaveService.get_active_leaves_for_user
    MemberLeaveService.get_active_leaves_for_user = AsyncMock(return_value=[])
    try:
        return await service._validate_assignment_candidate(
            organization_id=ORG,
            shift=shift,
            user_id=USER,
            position="firefighter",
            enforce_position_eligibility=False,
            **kwargs,
        )
    finally:
        MemberLeaveService.get_active_leaves_for_user = original


class TestUnnamedSeatShiftCapacity:
    async def test_a_full_crew_is_refused_for_self_signup(self):
        error = await _validate(_service(filled=4), _shift(4), enforce_capacity=True)
        assert error == "The last seat on this shift was just claimed"

    async def test_an_over_full_crew_is_also_refused(self):
        # The cap is >=, not ==: a shift that already slipped past its size
        # must not keep accepting people.
        error = await _validate(_service(filled=7), _shift(4), enforce_capacity=True)
        assert error is not None

    async def test_a_shift_with_room_is_allowed(self):
        assert (
            await _validate(_service(filled=2), _shift(4), enforce_capacity=True)
            is None
        )

    async def test_an_officer_may_still_overfill(self):
        # Not an oversight: the officer is recording who is actually coming.
        assert await _validate(_service(filled=9), _shift(4)) is None

    async def test_a_shift_with_no_stated_size_is_not_capped(self):
        # Nothing says how many seats it has, so refusing would be inventing a
        # limit the department never set.
        assert (
            await _validate(_service(filled=99), _shift(None), enforce_capacity=True)
            is None
        )

    async def test_named_positions_keep_their_own_per_seat_cap(self):
        # The headcount cap deliberately does not run here — the seat-by-seat
        # check below it is stricter and gives a better message.
        service = _service(filled=1)
        shift = _shift(4, positions=[{"position": "firefighter", "required": True}])
        error = await _validate(service, shift, enforce_capacity=True)
        assert error == "Position was filled after this request was submitted"


class TestUnnamedSeatShiftEligibility:
    async def test_a_member_with_no_eligible_positions_is_refused(self):
        session = _ValidationSession(filled=2)
        service = SchedulingService(session)
        service._check_driver_qualification = AsyncMock(return_value=None)

        original_execute = session.execute

        async def execute(statement):
            # Match the candidate-model query rather than a query number. The
            # validation sequence can gain an independent safety check (for
            # example approved time off) without turning this eligibility
            # regression test into a broken session stub.
            if any(
                description.get("expr") is User
                for description in statement.column_descriptions
            ):
                return SimpleNamespace(
                    scalar_one_or_none=lambda: SimpleNamespace(id=str(USER))
                )
            return await original_execute(statement)

        session.execute = execute
        with patch(
            "app.services.shift_eligibility_service."
            "ShiftEligibilityService.get_eligible_positions",
            new=AsyncMock(return_value=[]),
        ):
            from app.services.member_leave_service import MemberLeaveService

            with patch.object(
                MemberLeaveService,
                "get_active_leaves_for_user",
                new=AsyncMock(return_value=[]),
            ):
                error = await service._validate_assignment_candidate(
                    organization_id=ORG,
                    shift=_shift(4),
                    user_id=USER,
                    position="firefighter",
                    enforce_position_eligibility=True,
                    enforce_capacity=True,
                )

        assert error == "Member is no longer eligible for this shift"


class TestSignupPassesTheGate:
    def test_self_signup_enforces_capacity_and_officer_assignment_does_not(self):
        import inspect

        source = inspect.getsource(SchedulingService.create_assignment)
        assert "enforce_capacity=self_signup" in source


class TestApprovedTimeOffBlocksTheSeat:
    """Availability moves under a pending offer.

    Candidate selection excludes members with approved time off, but a trade
    offer can sit pending for days. Time off approved in the meantime is only
    caught if the seating validation checks it too.
    """

    class _TimeOffSession(_ValidationSession):
        async def execute(self, statement):
            result = await super().execute(statement)
            if self.calls == 4:  # the approved-time-off lookup
                return SimpleNamespace(scalar=lambda: "timeoff-1")
            return result

    async def test_a_member_on_approved_time_off_is_refused(self):
        service = SchedulingService(self._TimeOffSession(0))
        service._check_driver_qualification = AsyncMock(return_value=None)

        error = await _validate(service, _shift(4))

        assert error is not None
        assert "time off" in error.lower()


class _SuspendedCandidateSession(_ValidationSession):
    """A suspended candidate: the first read finds them allowed under a stale
    policy, and the locked re-read answers with ``locked_settings``."""

    def __init__(self, locked_settings):
        super().__init__(filled=0)
        self._locked = locked_settings
        self.locked_reads = 0

    async def get(self, _model, _ident):
        return SimpleNamespace(
            id=str(ORG), settings={"suspension": {"may_work_shifts": True}}
        )

    async def execute(self, statement):
        if self.calls == 0:
            self.calls += 1
            return SimpleNamespace(scalar_one_or_none=lambda: "suspended")
        return await super().execute(statement)

    async def scalar(self, _statement):
        self.locked_reads += 1
        return self._locked


class TestSuspendedCandidateUnderAChangingPolicy:
    """The switches are read again under a share lock for a suspended
    candidate, so a switch turned off meanwhile is honoured."""

    async def test_refused_when_the_switch_went_off(self):
        session = _SuspendedCandidateSession({})
        service = SchedulingService(session)
        service._check_driver_qualification = AsyncMock(return_value=None)
        error = await _validate(service, _shift(4))
        assert error == "Participating member is no longer active in this organization"
        assert session.locked_reads == 1

    async def test_seated_when_the_switch_is_still_on(self):
        session = _SuspendedCandidateSession({"suspension": {"may_work_shifts": True}})
        service = SchedulingService(session)
        service._check_driver_qualification = AsyncMock(return_value=None)
        assert await _validate(service, _shift(4)) is None
        assert session.locked_reads == 1

    async def test_a_current_member_takes_no_lock(self):
        session = _SuspendedCandidateSession({})
        session.execute = _ValidationSession.execute.__get__(session)
        service = SchedulingService(session)
        service._check_driver_qualification = AsyncMock(return_value=None)
        assert await _validate(service, _shift(4)) is None
        assert session.locked_reads == 0
