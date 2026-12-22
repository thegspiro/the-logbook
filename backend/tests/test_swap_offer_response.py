"""
The member an offer was made to answers it themselves.

Manager review (`review_swap_request`) refuses participants by design, so a
one-way targeted offer — the shape the scheduling board creates — needs this
path for the member it was offered to. A duty officer can approve the same
offer through manager review, which hands the seat over the same way.

Accepting grants no authority: it is the offerer withdrawing and the accepter
signing up, in one step, both of which are already unprivileged self-service.
A two-way exchange moves two rosters and stays with the manager workflow.
"""

import inspect
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest

from app.api.v1.endpoints.scheduling import router
from app.models.training import AssignmentStatus, ShiftStatus, SwapRequestStatus
from app.services.scheduling_service import SchedulingService


@pytest.fixture(autouse=True)
def _department_today(monkeypatch):
    """The service asks the org for its date; answer with the same
    ``date.today()`` the fixtures here are built from."""
    monkeypatch.setattr(
        "app.services.scheduling_service.resolve_org_today",
        AsyncMock(return_value=date.today()),
    )


ORG = uuid4()
OFFERER = uuid4()
TARGET = uuid4()
STRANGER = uuid4()


def _offer(**overrides):
    base = dict(
        id="sw1",
        organization_id=str(ORG),
        requesting_user_id=str(OFFERER),
        target_user_id=str(TARGET),
        offering_shift_id="shift-1",
        requesting_shift_id=None,
        status=SwapRequestStatus.PENDING,
        reviewed_by=None,
        reviewed_at=None,
        reviewer_notes=None,
    )
    base.update(overrides)
    return SimpleNamespace(**base)


def _shift():
    return SimpleNamespace(
        id="shift-1",
        shift_date=date.today() + timedelta(days=4),
        start_time=datetime.now(timezone.utc) + timedelta(days=4),
        end_time=None,
        status="scheduled",
        is_finalized=False,
        min_staffing=4,
        positions=None,
    )


class _Session:
    """Hands back the offer, then the shift, then the org, then the assignment.

    The organization is read between the two because accepting an offer is
    bounded by the same signup window a member's own signup is — see
    ``signup_closed_reason`` — and the window's numbers live in
    ``org.settings["scheduling"]``.
    """

    def __init__(self, offer, shift=None, assignment=None, org=None):
        self._queue = [offer, shift, org or SimpleNamespace(settings={}), assignment]
        self.committed = 0

    async def execute(self, _statement):
        value = self._queue.pop(0) if self._queue else None
        return SimpleNamespace(scalar_one_or_none=lambda: value)

    async def commit(self):
        self.committed += 1

    async def refresh(self, _obj):
        return None

    async def rollback(self):
        return None

    def add(self, _obj):
        return None


def _service(offer, shift=None, assignment=None, validation_error=None, org=None):
    service = SchedulingService(_Session(offer, shift, assignment, org))
    service._validate_assignment_candidate = AsyncMock(return_value=validation_error)
    service._notify_offer_answered = AsyncMock()
    service._cancel_swaps_for_vacated_seats = AsyncMock(return_value=[])
    return service


class TestAcceptance:
    async def test_the_seat_moves_to_the_member_who_accepted(self):
        offer, shift = _offer(), _shift()
        assignment = SimpleNamespace(
            id="a1",
            user_id=str(OFFERER),
            position="firefighter",
            is_training=False,
            assignment_status=AssignmentStatus.CONFIRMED,
            confirmed_at=datetime.now(timezone.utc),
        )
        service = _service(offer, shift, assignment)

        result, error = await service.respond_to_swap_offer(
            "sw1", ORG, TARGET, accept=True
        )

        assert error is None
        assert result is offer
        assert assignment.user_id == str(TARGET)
        assert offer.status == SwapRequestStatus.APPROVED
        # The offerer's confirmation is not the new holder's (SCH2-13).
        assert assignment.assignment_status == AssignmentStatus.ASSIGNED
        assert assignment.confirmed_at is None

    async def test_the_offerer_is_told_their_roster_changed(self):
        offer, shift = _offer(), _shift()
        assignment = SimpleNamespace(
            id="a1",
            user_id=str(OFFERER),
            position="firefighter",
            is_training=False,
            assignment_status=AssignmentStatus.CONFIRMED,
            confirmed_at=datetime.now(timezone.utc),
        )
        service = _service(offer, shift, assignment)
        await service.respond_to_swap_offer("sw1", ORG, TARGET, accept=True)
        service._notify_offer_answered.assert_awaited_once()

    async def test_the_offerers_other_requests_for_the_seat_are_withdrawn(self):
        offer, shift = _offer(), _shift()
        assignment = SimpleNamespace(
            id="a1",
            user_id=str(OFFERER),
            position="firefighter",
            is_training=False,
            assignment_status=AssignmentStatus.CONFIRMED,
            confirmed_at=datetime.now(timezone.utc),
        )
        service = _service(offer, shift, assignment)
        await service.respond_to_swap_offer("sw1", ORG, TARGET, accept=True)
        service._cancel_swaps_for_vacated_seats.assert_awaited_once_with(
            ORG, [("shift-1", str(OFFERER))], exclude_request_id="sw1"
        )
        assert service._notify_offer_answered.await_args.kwargs["accepted"] is True

    async def test_the_seat_being_handed_over_is_excluded_from_the_checks(self):
        # Counting it would refuse every acceptance on a full crew — which is
        # every crew a member is likely to be offered a seat on.
        offer, shift = _offer(), _shift()
        assignment = SimpleNamespace(
            id="a1",
            user_id=str(OFFERER),
            position="firefighter",
            is_training=False,
            assignment_status=AssignmentStatus.CONFIRMED,
            confirmed_at=datetime.now(timezone.utc),
        )
        service = _service(offer, shift, assignment)
        await service.respond_to_swap_offer("sw1", ORG, TARGET, accept=True)
        kwargs = service._validate_assignment_candidate.await_args.kwargs
        assert kwargs["exclude_assignment_ids"] == {"a1"}
        assert kwargs["enforce_capacity"] is True
        assert kwargs["enforce_position_eligibility"] is True
        # require_mutable/reject_past are what make this recheck mean
        # anything: without them a cancelled, finalized, or past-dated shift
        # would accept the seat move anyway. A mocked
        # _validate_assignment_candidate can't fail on its own logic, so the
        # call's arguments are the only thing that can catch either one being
        # dropped.
        assert kwargs["require_mutable"] is True
        assert kwargs["reject_past"] is True

    async def test_an_ineligible_accepter_is_refused_and_the_seat_stays_put(self):
        offer, shift = _offer(), _shift()
        assignment = SimpleNamespace(
            id="a1", user_id=str(OFFERER), position="driver", is_training=False
        )
        service = _service(
            offer, shift, assignment, validation_error="Member is no longer eligible"
        )

        result, error = await service.respond_to_swap_offer(
            "sw1", ORG, TARGET, accept=True
        )

        assert result is None
        assert error == "Member is no longer eligible"
        assert assignment.user_id == str(OFFERER)
        assert offer.status == SwapRequestStatus.PENDING

    async def test_a_training_seat_is_not_handed_over_directly(self):
        # The seat carries the trainee's program and the evaluating officer,
        # and shift finalization drafts a completion report from them. Moving
        # only user_id would file one member's training against another, in a
        # program they may never have enrolled in.
        offer, shift = _offer(), _shift()
        assignment = SimpleNamespace(
            id="a1",
            user_id=str(OFFERER),
            position="firefighter",
            is_training=True,
            assignment_status=AssignmentStatus.CONFIRMED,
            confirmed_at=datetime.now(timezone.utc),
            training_program_id="prog-1",
            training_evaluator_id=str(STRANGER),
        )
        service = _service(offer, shift, assignment)

        result, error = await service.respond_to_swap_offer(
            "sw1", ORG, TARGET, accept=True
        )

        assert result is None
        assert "training seat" in (error or "").lower()
        assert assignment.user_id == str(OFFERER)
        assert assignment.training_program_id == "prog-1"
        assert offer.status == SwapRequestStatus.PENDING

    async def test_an_offerer_who_already_left_the_shift_is_reported(self):
        service = _service(_offer(), _shift(), assignment=None)
        result, error = await service.respond_to_swap_offer(
            "sw1", ORG, TARGET, accept=True
        )
        assert result is None
        assert "no longer on it" in (error or "")


class TestDecline:
    async def test_declining_leaves_the_shift_with_the_offerer(self):
        offer = _offer()
        assignment = SimpleNamespace(
            id="a1",
            user_id=str(OFFERER),
            position="firefighter",
            is_training=False,
            assignment_status=AssignmentStatus.CONFIRMED,
            confirmed_at=datetime.now(timezone.utc),
        )
        service = _service(offer, _shift(), assignment)

        result, error = await service.respond_to_swap_offer(
            "sw1", ORG, TARGET, accept=False
        )

        assert error is None
        assert result.status == SwapRequestStatus.DENIED
        assert assignment.user_id == str(OFFERER)
        assert service._notify_offer_answered.await_args.kwargs["accepted"] is False


class TestWhoMayAnswer:
    async def test_only_the_member_it_was_offered_to(self):
        service = _service(_offer(), _shift())
        result, error = await service.respond_to_swap_offer(
            "sw1", ORG, STRANGER, accept=True
        )
        assert result is None
        assert error == "This offer was not made to you"

    async def test_not_the_offerer_themselves(self):
        service = _service(_offer(), _shift())
        _result, error = await service.respond_to_swap_offer(
            "sw1", ORG, OFFERER, accept=True
        )
        assert error == "This offer was not made to you"

    async def test_an_already_answered_offer_cannot_be_answered_again(self):
        service = _service(_offer(status=SwapRequestStatus.APPROVED), _shift())
        _result, error = await service.respond_to_swap_offer(
            "sw1", ORG, TARGET, accept=True
        )
        assert error == "This offer is no longer open"

    async def test_a_two_way_swap_still_goes_to_a_duty_officer(self):
        # It moves two rosters; the manager workflow exists for exactly that.
        service = _service(_offer(requesting_shift_id="shift-2"), _shift())
        _result, error = await service.respond_to_swap_offer(
            "sw1", ORG, TARGET, accept=True
        )
        assert "duty officer" in (error or "")

    async def test_a_missing_offer_is_reported(self):
        service = _service(None)
        _result, error = await service.respond_to_swap_offer(
            "sw1", ORG, TARGET, accept=True
        )
        assert error == "Swap request not found"


class TestSeparationOfDuties:
    """The two workflows must not collapse into each other."""

    def test_manager_review_still_refuses_participants(self):
        source = inspect.getsource(SchedulingService.review_swap_request)
        assert "Requesters cannot review their own swap requests" in source
        assert "Target participants cannot officer-review swap requests" in source

    def test_participant_acceptance_is_open_to_any_member(self):
        for route in router.routes:
            if getattr(route, "path", None) == "/swap-requests/{request_id}/respond":
                deps = [
                    getattr(d.call, "__name__", str(d.call))
                    for d in route.dependant.dependencies
                ]
                assert any("get_current_user" in d for d in deps)
                return
        raise AssertionError("respond route not registered")

    def test_manager_review_still_requires_the_permission(self):
        for route in router.routes:
            if getattr(route, "path", None) == "/swap-requests/{request_id}/review":
                deps = [
                    getattr(d.call, "required_permissions", None)
                    for d in route.dependant.dependencies
                ]
                assert any(p and "scheduling.manage" in p for p in deps)
                return
        raise AssertionError("review route not registered")


class TestTheValidationIsRecheckedAtAcceptance:
    """An offer can sit pending for days; availability moves under it."""

    def test_approved_time_off_is_rechecked_not_only_at_candidate_selection(self):
        # Candidate selection excludes approved time off via
        # get_unavailable_user_ids. Time off approved *after* the offer went
        # out is only caught if the acceptance path checks it too.
        assert "_leave_or_time_off_refusal" in inspect.getsource(
            SchedulingService._validate_assignment_candidate
        )
        source = inspect.getsource(SchedulingService._leave_or_time_off_refusal)
        assert "ShiftTimeOff" in source, (
            "The acceptance path no longer rechecks approved time off; a "
            "seat can move onto a member the scheduler marked unavailable."
        )
        assert "TimeOffStatus.APPROVED" in source

    def test_the_acceptance_path_runs_that_validation(self):
        source = inspect.getsource(SchedulingService.respond_to_swap_offer)
        assert "_validate_assignment_candidate" in source

    # The two tests below run the real `_validate_assignment_candidate` —
    # every other test in this file mocks it out, which proves
    # `respond_to_swap_offer` *calls* the helper but not that the helper's
    # own cancelled/finalized rejection is what still runs underneath.
    # `require_mutable`'s checks execute before any further DB access
    # (`scheduling_service.py`'s `_validate_assignment_candidate`), so no
    # further query stubbing is needed to reach them.

    async def test_a_cancelled_shift_is_rejected_at_acceptance(self):
        offer, shift = _offer(), _shift()
        shift.status = ShiftStatus.CANCELLED
        assignment = SimpleNamespace(
            id="a1", user_id=str(OFFERER), position="firefighter", is_training=False
        )
        service = SchedulingService(_Session(offer, shift, assignment))
        service._notify_offer_answered = AsyncMock()

        result, error = await service.respond_to_swap_offer(
            "sw1", ORG, TARGET, accept=True
        )

        assert result is None
        assert error == "Shift was cancelled"
        assert assignment.user_id == str(OFFERER)
        assert offer.status == SwapRequestStatus.PENDING

    async def test_a_finalized_shift_is_rejected_at_acceptance(self):
        offer, shift = _offer(), _shift()
        shift.is_finalized = True
        assignment = SimpleNamespace(
            id="a1", user_id=str(OFFERER), position="firefighter", is_training=False
        )
        service = SchedulingService(_Session(offer, shift, assignment))
        service._notify_offer_answered = AsyncMock()

        result, error = await service.respond_to_swap_offer(
            "sw1", ORG, TARGET, accept=True
        )

        assert result is None
        assert error == "Shift was finalized"
        assert assignment.user_id == str(OFFERER)
        assert offer.status == SwapRequestStatus.PENDING


class TestTheSignupWindowBoundsAcceptance:
    """Accepting is the offerer withdrawing and the accepter signing up.

    So it is bounded by the same member deadline. Without this, a targeted
    offer would be a way onto a shift that had already gone out — the hole the
    signup window exists to close. The offerer keeps the seat, which is the
    truthful record: they are who the roster committed.
    """

    async def test_a_started_shift_is_refused(self):
        started = _shift()
        started.shift_date = date.today()
        started.start_time = datetime.now(timezone.utc) - timedelta(hours=2)
        assignment = SimpleNamespace(
            id="a1",
            user_id=str(OFFERER),
            position="firefighter",
            is_training=False,
            assignment_status=AssignmentStatus.CONFIRMED,
            confirmed_at=datetime.now(timezone.utc),
        )
        service = _service(_offer(), started, assignment)

        result, error = await service.respond_to_swap_offer(
            "sw1", ORG, TARGET, accept=True
        )

        assert result is None
        assert error == "This shift has already started. Ask a duty officer to add you."

    async def test_a_live_late_signup_window_lets_it_through(self):
        started = _shift()
        started.shift_date = date.today()
        started.start_time = datetime.now(timezone.utc) - timedelta(hours=2)
        started.late_signup_until = datetime.now(timezone.utc) + timedelta(minutes=15)
        assignment = SimpleNamespace(
            id="a1",
            user_id=str(OFFERER),
            position="firefighter",
            is_training=False,
            assignment_status=AssignmentStatus.CONFIRMED,
            confirmed_at=datetime.now(timezone.utc),
        )
        service = _service(_offer(), started, assignment)

        result, error = await service.respond_to_swap_offer(
            "sw1", ORG, TARGET, accept=True
        )

        assert error is None
        assert result is not None

    async def test_declining_is_never_bounded(self):
        # Declining removes nobody from a roster; refusing it would only leave
        # the offerer waiting on an answer that can no longer be given.
        started = _shift()
        started.shift_date = date.today()
        started.start_time = datetime.now(timezone.utc) - timedelta(hours=2)
        service = _service(_offer(), started, None)

        result, error = await service.respond_to_swap_offer(
            "sw1", ORG, TARGET, accept=False
        )

        assert error is None
        assert result is not None
