"""Member-facing shift lists use the same eligibility answer as signup."""

from datetime import date, timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from app.api.v1.endpoints import scheduling
from app.services.scheduling_service import (
    MEMBER_SHIFT_WINDOW_DAYS,
    SchedulingService,
)


@pytest.fixture(autouse=True)
def _department_today(monkeypatch):
    """The service asks the org for its date; answer with the same
    ``date.today()`` the fixtures here are built from."""
    for module in (
        "app.services.scheduling_service",
        "app.api.v1.endpoints.scheduling",
    ):
        monkeypatch.setattr(
            f"{module}.resolve_org_today", AsyncMock(return_value=date.today())
        )


@pytest.fixture
def shifts():
    return [
        SimpleNamespace(id="ordinary", shift_officer_id=None),
        SimpleNamespace(id="admin", shift_officer_id=None),
    ]


async def test_member_list_omits_shifts_without_eligible_positions(monkeypatch, shifts):
    monkeypatch.setattr(scheduling, "user_has_permission", lambda *_args: False)
    bulk = AsyncMock(return_value={"ordinary": [], "admin": ["support"]})
    monkeypatch.setattr(
        scheduling.ShiftEligibilityService,
        "get_eligible_positions_bulk",
        bulk,
    )
    user = SimpleNamespace(id="member", organization_id="org")
    service = SimpleNamespace(
        db=object(), member_seated_shift_ids=AsyncMock(return_value=set())
    )

    visible = await scheduling._member_visible_shifts(service, user, shifts)

    assert visible == [shifts[1]]


async def test_member_list_keeps_a_shift_they_are_seated_on(monkeypatch, shifts):
    # Seated by an officer or a pattern, or a qualification lapsed after they
    # were seated: not eligible to sign up, but the shift is still theirs, and
    # its detail page already opens for them.
    monkeypatch.setattr(scheduling, "user_has_permission", lambda *_args: False)
    monkeypatch.setattr(
        scheduling.ShiftEligibilityService,
        "get_eligible_positions_bulk",
        AsyncMock(return_value={"ordinary": [], "admin": []}),
    )
    user = SimpleNamespace(id="member", organization_id="org")
    service = SimpleNamespace(
        db=object(), member_seated_shift_ids=AsyncMock(return_value={"ordinary"})
    )

    visible = await scheduling._member_visible_shifts(service, user, shifts)

    assert visible == [shifts[0]]


async def test_member_list_keeps_a_shift_they_are_the_officer_of(monkeypatch, shifts):
    monkeypatch.setattr(scheduling, "user_has_permission", lambda *_args: False)
    monkeypatch.setattr(
        scheduling.ShiftEligibilityService,
        "get_eligible_positions_bulk",
        AsyncMock(return_value={"ordinary": [], "admin": []}),
    )
    shifts[1].shift_officer_id = "member"
    user = SimpleNamespace(id="member", organization_id="org")
    service = SimpleNamespace(
        db=object(), member_seated_shift_ids=AsyncMock(return_value=set())
    )

    visible = await scheduling._member_visible_shifts(service, user, shifts)

    assert visible == [shifts[1]]


async def test_scheduling_manager_retains_complete_schedule(monkeypatch, shifts):
    monkeypatch.setattr(scheduling, "user_has_permission", lambda *_args: True)
    bulk = AsyncMock(side_effect=AssertionError("manager eligibility must not run"))
    monkeypatch.setattr(
        scheduling.ShiftEligibilityService,
        "get_eligible_positions_bulk",
        bulk,
    )
    user = SimpleNamespace(id="manager", organization_id="org")
    service = SimpleNamespace(db=object())

    assert await scheduling._member_visible_shifts(service, user, shifts) == shifts
    bulk.assert_not_awaited()


async def test_member_pagination_happens_after_visibility_filter(monkeypatch, shifts):
    result = SimpleNamespace(scalars=lambda: SimpleNamespace(all=lambda: shifts))
    db = SimpleNamespace(execute=AsyncMock(return_value=result))
    bulk = AsyncMock(return_value={"ordinary": [], "admin": ["support"]})
    monkeypatch.setattr(
        scheduling.ShiftEligibilityService,
        "get_eligible_positions_bulk",
        bulk,
    )
    # SchedulingService imports the same class locally on this path.
    service = SchedulingService(db)
    service.member_seated_shift_ids = AsyncMock(return_value=set())
    user = SimpleNamespace(id="member", organization_id="org")

    page, total = await service.get_member_visible_shifts(user, "org", skip=0, limit=1)

    assert page == [shifts[1]]
    assert total == 1


async def test_member_service_list_keeps_a_seated_shift(monkeypatch, shifts):
    result = SimpleNamespace(scalars=lambda: SimpleNamespace(all=lambda: shifts))
    db = SimpleNamespace(execute=AsyncMock(return_value=result))
    monkeypatch.setattr(
        scheduling.ShiftEligibilityService,
        "get_eligible_positions_bulk",
        AsyncMock(return_value={"ordinary": [], "admin": []}),
    )
    service = SchedulingService(db)
    service.member_seated_shift_ids = AsyncMock(return_value={"admin"})
    user = SimpleNamespace(id="member", organization_id="org")

    page, total = await service.get_member_visible_shifts(user, "org")

    assert page == [shifts[1]]
    assert total == 1


class TestCandidateWindowIsBounded:
    """Eligibility cannot be a WHERE clause, so the date window is the bound.

    Every candidate row has to be fetched before it can be filtered, and the
    officer path on this same endpoint paginates in SQL — so an unbounded
    member request read the organization's whole shift table for one page,
    invisibly to anyone testing as an admin.
    """

    def test_an_open_ended_pair_looks_forward_from_today(self):
        start, end = SchedulingService._bound_shift_window(
            None, None, date(2026, 10, 6)
        )

        assert start == date(2026, 10, 6)
        assert end - start == timedelta(days=MEMBER_SHIFT_WINDOW_DAYS)

    def test_an_open_end_is_anchored_on_the_start_the_caller_gave(self):
        start, end = SchedulingService._bound_shift_window(
            date(2026, 3, 1), None, date.today()
        )

        assert start == date(2026, 3, 1)
        assert end == date(2026, 3, 1) + timedelta(days=MEMBER_SHIFT_WINDOW_DAYS)

    def test_an_open_start_looks_back_from_the_end(self):
        start, end = SchedulingService._bound_shift_window(
            None, date(2026, 3, 1), date.today()
        )

        assert end == date(2026, 3, 1)
        assert start == date(2026, 3, 1) - timedelta(days=MEMBER_SHIFT_WINDOW_DAYS)

    def test_a_range_inside_the_window_is_left_exactly_as_asked(self):
        given = (date(2026, 3, 1), date(2026, 3, 8))

        assert SchedulingService._bound_shift_window(*given, date.today()) == given

    def test_an_oversized_range_is_clamped_not_rejected(self):
        # A 400 here would mean a member gets an error where an officer, on
        # the same endpoint, gets a page.
        start, end = SchedulingService._bound_shift_window(
            date(2026, 1, 1), date(2030, 1, 1), date.today()
        )

        assert start == date(2026, 1, 1)
        assert end == date(2026, 1, 1) + timedelta(days=MEMBER_SHIFT_WINDOW_DAYS)

    async def test_the_query_carries_both_bounds_when_the_caller_gave_none(
        self, monkeypatch, shifts
    ):
        result = SimpleNamespace(scalars=lambda: SimpleNamespace(all=lambda: shifts))
        db = SimpleNamespace(execute=AsyncMock(return_value=result))
        monkeypatch.setattr(
            scheduling.ShiftEligibilityService,
            "get_eligible_positions_bulk",
            AsyncMock(return_value={"ordinary": [], "admin": ["support"]}),
        )
        user = SimpleNamespace(id="member", organization_id="org")
        service = SchedulingService(db)
        service.member_seated_shift_ids = AsyncMock(return_value=set())

        await service.get_member_visible_shifts(user, "org")

        bounds = sorted(
            value
            for value in db.execute.await_args[0][0].compile().params.values()
            if isinstance(value, date)
        )

        assert bounds == [
            date.today(),
            date.today() + timedelta(days=MEMBER_SHIFT_WINDOW_DAYS),
        ]


def test_event_resource_seats_preserve_administrative_access():
    slots = SchedulingService.normalize_positions(
        {
            "resources": [
                {
                    "quantity": 1,
                    "positions": [
                        {
                            "position": "support",
                            "required": True,
                            "allow_administrative_members": True,
                        }
                    ],
                }
            ]
        }
    )

    assert slots == [
        {
            "position": "support",
            "required": True,
            "allow_administrative_members": True,
        }
    ]


@pytest.mark.parametrize(
    ("endpoint", "service_method", "endpoint_kwargs"),
    [
        (scheduling.get_week_calendar, "get_week_shifts", {"week_start": "2026-08-24"}),
        (
            scheduling.get_month_calendar,
            "get_month_shifts",
            {"year": 2026, "month": 8},
        ),
    ],
)
async def test_calendar_filters_before_enriching(
    monkeypatch, shifts, endpoint, service_method, endpoint_kwargs
):
    service = SimpleNamespace()
    setattr(service, service_method, AsyncMock(return_value=shifts))
    monkeypatch.setattr(scheduling, "SchedulingService", lambda _db: service)
    visible = AsyncMock(return_value=[shifts[1]])
    enrich = AsyncMock(return_value=[{"id": "admin"}])
    monkeypatch.setattr(scheduling, "_member_visible_shifts", visible)
    monkeypatch.setattr(scheduling, "_enrich_shifts", enrich)
    user = SimpleNamespace(
        id="member", organization_id="org", positions=[], rank=None, status=None
    )

    result = await endpoint(db=object(), current_user=user, **endpoint_kwargs)

    assert result == [{"id": "admin"}]
    visible.assert_awaited_once_with(service, user, shifts)
    enrich.assert_awaited_once_with(service, "org", [shifts[1]])


async def test_direct_detail_refuses_ineligible_member(monkeypatch):
    monkeypatch.setattr(scheduling, "user_has_permission", lambda *_args: False)
    monkeypatch.setattr(
        scheduling.ShiftEligibilityService,
        "get_eligible_positions",
        AsyncMock(return_value=[]),
    )
    user = SimpleNamespace(id="member", organization_id="org")
    assignment_result = SimpleNamespace(scalar_one_or_none=lambda: None)
    service = SimpleNamespace(
        db=SimpleNamespace(execute=AsyncMock(return_value=assignment_result))
    )

    with pytest.raises(scheduling.HTTPException) as exc:
        await scheduling._ensure_member_can_view_shift(
            service,
            user,
            SimpleNamespace(id="ordinary", shift_officer_id=None),
        )

    assert exc.value.status_code == 403


async def test_direct_detail_preserves_assignee_visibility(monkeypatch):
    monkeypatch.setattr(scheduling, "user_has_permission", lambda *_args: False)
    eligibility = AsyncMock(
        side_effect=AssertionError("assignee eligibility must not run")
    )
    monkeypatch.setattr(
        scheduling.ShiftEligibilityService, "get_eligible_positions", eligibility
    )
    assignment_result = SimpleNamespace(scalar_one_or_none=lambda: "assignment")
    service = SimpleNamespace(
        db=SimpleNamespace(execute=AsyncMock(return_value=assignment_result))
    )
    user = SimpleNamespace(id="member", organization_id="org")

    await scheduling._ensure_member_can_view_shift(
        service, user, SimpleNamespace(id="ordinary", shift_officer_id=None)
    )

    eligibility.assert_not_awaited()


async def test_direct_detail_preserves_shift_officer_visibility(monkeypatch):
    monkeypatch.setattr(scheduling, "user_has_permission", lambda *_args: False)
    service = SimpleNamespace(db=SimpleNamespace(execute=AsyncMock()))
    user = SimpleNamespace(id="officer", organization_id="org")

    await scheduling._ensure_member_can_view_shift(
        service, user, SimpleNamespace(id="ordinary", shift_officer_id="officer")
    )

    service.db.execute.assert_not_awaited()


# A shift's crew, check-in times and calls are part of its detail. The detail
# route refused a member who could not see the shift while these four routes,
# gated on scheduling.view alone, answered for any shift id in the department.


def _refusing_service(shift):
    """A service whose reads fail the test if the gate lets a request through."""
    leaked = AsyncMock(side_effect=AssertionError("read past the visibility gate"))
    return SimpleNamespace(
        db=SimpleNamespace(
            execute=AsyncMock(
                return_value=SimpleNamespace(scalar_one_or_none=lambda: None)
            )
        ),
        get_shift_by_id=AsyncMock(return_value=shift),
        get_shift_attendance=leaked,
        enrich_attendance_records=leaked,
        get_shift_assignments=leaked,
        enrich_assignments=leaked,
        get_shift_calls=leaked,
        get_shift_call_by_id=AsyncMock(
            return_value=SimpleNamespace(id="call", shift_id="ordinary")
        ),
    )


def _standing_in_for_the_service(service):
    """What the endpoint module builds per request, answering with ``service``.

    The visibility check reads the seated statuses off the class, so the
    stand-in carries them.
    """

    def build(_db):
        return service

    build.SEATED_ASSIGNMENT_STATUSES = SchedulingService.SEATED_ASSIGNMENT_STATUSES
    return build


@pytest.mark.parametrize(
    ("endpoint", "kwargs"),
    [
        (scheduling.get_attendance, {"shift_id": "ordinary"}),
        (scheduling.list_shift_assignments, {"shift_id": "ordinary"}),
        (scheduling.list_shift_calls, {"shift_id": "ordinary"}),
        (scheduling.get_call, {"call_id": "call"}),
    ],
)
async def test_a_shifts_sub_resources_follow_its_detail_visibility(
    monkeypatch, endpoint, kwargs
):
    monkeypatch.setattr(scheduling, "user_has_permission", lambda *_args: False)
    monkeypatch.setattr(
        scheduling.ShiftEligibilityService,
        "get_eligible_positions",
        AsyncMock(return_value=[]),
    )
    shift = SimpleNamespace(id="ordinary", shift_officer_id=None, is_outreach=False)
    monkeypatch.setattr(
        scheduling,
        "SchedulingService",
        _standing_in_for_the_service(_refusing_service(shift)),
    )
    user = SimpleNamespace(id="member", organization_id="org")

    with pytest.raises(scheduling.HTTPException) as exc:
        await endpoint(db=object(), current_user=user, **kwargs)

    assert exc.value.status_code == 403


@pytest.mark.parametrize(
    ("endpoint", "kwargs"),
    [
        (scheduling.get_attendance, {"shift_id": "missing"}),
        (scheduling.list_shift_assignments, {"shift_id": "missing"}),
        (scheduling.list_shift_calls, {"shift_id": "missing"}),
    ],
)
async def test_a_sub_resource_of_a_shift_outside_the_department_is_not_found(
    monkeypatch, endpoint, kwargs
):
    monkeypatch.setattr(scheduling, "user_has_permission", lambda *_args: False)
    monkeypatch.setattr(
        scheduling,
        "SchedulingService",
        _standing_in_for_the_service(_refusing_service(None)),
    )
    user = SimpleNamespace(id="member", organization_id="org")

    with pytest.raises(scheduling.HTTPException) as exc:
        await endpoint(db=object(), current_user=user, **kwargs)

    assert exc.value.status_code == 404


# Whoever may seat members on a shift has to be able to open it. The list,
# the calendar and the detail were filtered by the caller's own signup
# eligibility unless they held scheduling.manage, so a holder of
# scheduling.assign alone, or the outreach manager on a signup sheet, was
# refused a shift the assignment routes let them staff.


def _grants(*held):
    return lambda _user, permission: permission in held


async def test_an_assigner_opens_a_shift_they_could_not_sign_up_for(monkeypatch):
    monkeypatch.setattr(scheduling, "user_has_permission", _grants("scheduling.assign"))
    eligibility = AsyncMock(
        side_effect=AssertionError("an assigner's own eligibility must not decide")
    )
    monkeypatch.setattr(
        scheduling.ShiftEligibilityService, "get_eligible_positions", eligibility
    )
    service = SimpleNamespace(db=SimpleNamespace(execute=AsyncMock()))
    user = SimpleNamespace(id="assigner", organization_id="org")

    await scheduling._ensure_member_can_view_shift(
        service,
        user,
        SimpleNamespace(id="ordinary", shift_officer_id=None, is_outreach=False),
    )

    service.db.execute.assert_not_awaited()


async def test_the_sheet_grant_opens_a_signup_sheet_and_no_duty_shift(monkeypatch):
    monkeypatch.setattr(
        scheduling, "user_has_permission", _grants("scheduling.assign_outreach")
    )
    monkeypatch.setattr(
        scheduling.ShiftEligibilityService,
        "get_eligible_positions",
        AsyncMock(return_value=[]),
    )
    not_seated = SimpleNamespace(scalar_one_or_none=lambda: None)
    service = SimpleNamespace(
        db=SimpleNamespace(execute=AsyncMock(return_value=not_seated))
    )
    user = SimpleNamespace(id="outreach", organization_id="org")

    await scheduling._ensure_member_can_view_shift(
        service,
        user,
        SimpleNamespace(id="sheet", shift_officer_id=None, is_outreach=True),
    )
    with pytest.raises(scheduling.HTTPException) as exc:
        await scheduling._ensure_member_can_view_shift(
            service,
            user,
            SimpleNamespace(id="duty", shift_officer_id=None, is_outreach=False),
        )

    assert exc.value.status_code == 403


async def test_an_assigners_calendar_is_the_whole_schedule(monkeypatch, shifts):
    monkeypatch.setattr(scheduling, "user_has_permission", _grants("scheduling.assign"))
    bulk = AsyncMock(side_effect=AssertionError("assigner eligibility must not run"))
    monkeypatch.setattr(
        scheduling.ShiftEligibilityService, "get_eligible_positions_bulk", bulk
    )
    user = SimpleNamespace(id="assigner", organization_id="org")

    visible = await scheduling._member_visible_shifts(
        SimpleNamespace(db=object()), user, shifts
    )

    assert visible == shifts


async def test_the_sheet_grants_calendar_keeps_every_signup_sheet(monkeypatch):
    monkeypatch.setattr(
        scheduling, "user_has_permission", _grants("scheduling.assign_outreach")
    )
    monkeypatch.setattr(
        scheduling.ShiftEligibilityService,
        "get_eligible_positions_bulk",
        AsyncMock(return_value={"duty": [], "sheet": []}),
    )
    duty = SimpleNamespace(id="duty", shift_officer_id=None, is_outreach=False)
    sheet = SimpleNamespace(id="sheet", shift_officer_id=None, is_outreach=True)
    user = SimpleNamespace(id="outreach", organization_id="org")
    service = SimpleNamespace(
        db=object(), member_seated_shift_ids=AsyncMock(return_value=set())
    )

    visible = await scheduling._member_visible_shifts(service, user, [duty, sheet])

    assert visible == [sheet]


async def test_an_assigners_shift_list_is_the_whole_schedule(monkeypatch, shifts):
    monkeypatch.setattr(scheduling, "user_has_permission", _grants("scheduling.assign"))
    service = SimpleNamespace(
        get_shifts=AsyncMock(return_value=(shifts, 2)),
        get_member_visible_shifts=AsyncMock(
            side_effect=AssertionError("an assigner's list must not be filtered")
        ),
    )
    monkeypatch.setattr(scheduling, "SchedulingService", lambda _db: service)
    monkeypatch.setattr(scheduling, "_enrich_shifts", AsyncMock(return_value=[]))
    user = SimpleNamespace(id="assigner", organization_id="org")

    page = await scheduling.list_shifts(
        start_date=None,
        end_date=None,
        pagination=SimpleNamespace(skip=0, limit=50),
        db=object(),
        current_user=user,
    )

    assert page["total"] == 2
    service.get_shifts.assert_awaited_once_with(
        "org", start_date=None, end_date=None, skip=0, limit=50
    )


async def test_the_sheet_grants_shift_list_keeps_every_signup_sheet(monkeypatch):
    duty = SimpleNamespace(id="duty", shift_officer_id=None, is_outreach=False)
    sheet = SimpleNamespace(id="sheet", shift_officer_id=None, is_outreach=True)
    result = SimpleNamespace(scalars=lambda: SimpleNamespace(all=lambda: [duty, sheet]))
    db = SimpleNamespace(execute=AsyncMock(return_value=result))
    monkeypatch.setattr(
        scheduling.ShiftEligibilityService,
        "get_eligible_positions_bulk",
        AsyncMock(return_value={"duty": [], "sheet": []}),
    )
    service = SchedulingService(db)
    service.member_seated_shift_ids = AsyncMock(return_value=set())
    user = SimpleNamespace(id="outreach", organization_id="org")

    hidden, _ = await service.get_member_visible_shifts(user, "org")
    page, total = await service.get_member_visible_shifts(
        user, "org", sees_every_signup_sheet=True
    )

    assert hidden == []
    assert page == [sheet]
    assert total == 1


@pytest.mark.parametrize("is_finalized", [False, True])
async def test_a_members_own_check_in_does_not_open_a_shift(monkeypatch, is_finalized):
    # Checking in is the member's own act, and anyone may do it while
    # roster-only check-in is off. Finalizing approves no row one by one, so
    # an attendance record never opens a shift's crew to a member who could
    # not otherwise see it, before close-out or after.
    monkeypatch.setattr(scheduling, "user_has_permission", lambda *_args: False)
    monkeypatch.setattr(
        scheduling.ShiftEligibilityService,
        "get_eligible_positions",
        AsyncMock(return_value=[]),
    )
    no_seat = SimpleNamespace(scalar_one_or_none=lambda: None)
    service = SimpleNamespace(
        db=SimpleNamespace(execute=AsyncMock(return_value=no_seat))
    )
    user = SimpleNamespace(id="checked-in", organization_id="org")

    with pytest.raises(scheduling.HTTPException) as exc:
        await scheduling._ensure_member_can_view_shift(
            service,
            user,
            SimpleNamespace(
                id="worked",
                shift_officer_id=None,
                is_outreach=False,
                is_finalized=is_finalized,
            ),
        )

    assert exc.value.status_code == 403
    # One read, for a seat. The attendance table is not consulted.
    assert service.db.execute.await_count == 1


async def test_ending_a_series_releases_dates_as_the_member_not_as_a_manager(
    monkeypatch,
):
    """Giving up a series' remaining dates removes seats through
    ``delete_assignment``. It was called with no actor, which is the manager
    default, so a member ending a series dropped seats on rosters the lock
    refuses them when they withdraw from the same shift directly."""
    deleted = AsyncMock(return_value=(True, None))
    seat = SimpleNamespace(id="11111111-1111-1111-1111-111111111111", user_id="member")

    class _Scheduling:
        def __init__(self, _db):
            self.get_shift_assignments = AsyncMock(return_value=[seat])
            self.delete_assignment = deleted

    class _Standing:
        def __init__(self, _db):
            pass

        async def get_claim(self, *_args):
            return SimpleNamespace(id="claim", user_id="member")

        async def end_claim(self, _claim, *, release_future, withdraw):
            await withdraw("org", "shift", "member")
            return {"released": 1}

    monkeypatch.setattr(scheduling, "SchedulingService", _Scheduling)
    monkeypatch.setattr(scheduling, "StandingShiftService", _Standing)
    monkeypatch.setattr(scheduling, "user_has_permission", lambda *_args: False)
    monkeypatch.setattr(scheduling, "log_audit_event", AsyncMock())
    user = SimpleNamespace(id="member", organization_id="org", username="m")

    await scheduling.end_standing_shift(
        "22222222-2222-2222-2222-222222222222",
        release_future=True,
        db=object(),
        current_user=user,
    )

    assert deleted.await_args.kwargs.get("actor") is scheduling.SignupActor.MEMBER
