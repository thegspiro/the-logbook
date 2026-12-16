"""The department's suspension switches, and the gates that read them.

Owner decision 2026-12-16: three switches, all off by default, decide whether
a suspended member may (1) sign in, (2) attend training and events and (3) be
scheduled for shifts. A suspended member who may sign in holds only
``SUSPENDED_MEMBER_PERMISSIONS``, never their positions' or rank's grants.
"""

from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest

from app.api.dependencies import _collect_user_permissions
from app.models.user import UserStatus
from app.schemas.organization import OrganizationSettings
from app.services.suspension_policy import (
    SUSPENDED_FROM_EVENTS,
    SUSPENDED_FROM_SHIFTS,
    SUSPENDED_MEMBER_PERMISSIONS,
    SuspensionPolicy,
    is_suspended,
    may_attend_events,
    may_sign_in,
)

pytestmark = pytest.mark.unit

ALL_ON = {
    "suspension": {
        "may_sign_in": True,
        "may_attend_events": True,
        "may_work_shifts": True,
    }
}


def _db_with_settings(settings):
    """A session whose organization row carries ``settings``."""
    db = AsyncMock()
    db.get.return_value = SimpleNamespace(id="org-1", settings=settings)
    return db


def _member(status, *, is_active=None, deleted_at=None, positions=(), rank=None):
    if is_active is None:
        is_active = status in ("active", "probationary") and deleted_at is None
    return SimpleNamespace(
        id="u1",
        organization_id="org-1",
        status=status,
        is_active=is_active,
        deleted_at=deleted_at,
        positions=list(positions),
        rank=rank,
    )


class TestReadingThePolicy:
    def test_absent_settings_are_todays_behaviour(self):
        assert SuspensionPolicy.from_settings(None) == SuspensionPolicy()
        assert SuspensionPolicy.from_settings({}) == SuspensionPolicy(
            may_sign_in=False, may_attend_events=False, may_work_shifts=False
        )

    def test_each_switch_reads_independently(self):
        policy = SuspensionPolicy.from_settings(
            {"suspension": {"may_attend_events": True}}
        )
        assert policy == SuspensionPolicy(may_attend_events=True)

    @pytest.mark.parametrize("value", ["true", 1, "yes", None, [True]])
    def test_only_a_literal_true_turns_a_switch_on(self, value):
        """Free-form JSON fails closed: a junk value must not open a door."""
        policy = SuspensionPolicy.from_settings({"suspension": {"may_sign_in": value}})
        assert policy.may_sign_in is False

    def test_a_malformed_section_reads_as_off(self):
        assert SuspensionPolicy.from_settings({"suspension": "on"}) == (
            SuspensionPolicy()
        )

    def test_statuses_add_suspended_and_nothing_else(self):
        off = SuspensionPolicy()
        on = SuspensionPolicy.from_settings(ALL_ON)
        assert set(off.event_statuses()) == {
            UserStatus.ACTIVE,
            UserStatus.PROBATIONARY,
        }
        assert set(on.event_statuses()) == {
            UserStatus.ACTIVE,
            UserStatus.PROBATIONARY,
            UserStatus.SUSPENDED,
        }
        assert set(on.shift_statuses()) == set(on.event_statuses())
        assert UserStatus.SUSPENDED not in off.shift_statuses()

    def test_the_settings_schema_defaults_every_switch_off(self):
        section = OrganizationSettings().suspension
        assert (section.may_sign_in, section.may_attend_events) == (False, False)
        assert section.may_work_shifts is False


class TestIsSuspended:
    def test_reads_enum_and_string_alike(self):
        assert is_suspended(_member(UserStatus.SUSPENDED))
        assert is_suspended(_member("suspended"))

    def test_a_deleted_suspended_record_is_not_a_live_suspension(self):
        assert not is_suspended(_member("suspended", deleted_at="2026-12-01"))

    @pytest.mark.parametrize("status", ["active", "leave", "retired", None])
    def test_other_statuses_are_not_suspended(self, status):
        assert not is_suspended(_member(status))


class TestSignIn:
    async def test_a_current_member_signs_in_without_reading_settings(self):
        db = _db_with_settings(ALL_ON)
        assert await may_sign_in(db, _member("active")) is True
        db.get.assert_not_awaited()

    async def test_a_suspended_member_is_refused_by_default(self):
        db = _db_with_settings({})
        assert await may_sign_in(db, _member("suspended")) is False

    async def test_a_suspended_member_signs_in_when_the_department_allows(self):
        db = _db_with_settings({"suspension": {"may_sign_in": True}})
        assert await may_sign_in(db, _member("suspended")) is True

    async def test_the_other_switches_do_not_open_sign_in(self):
        db = _db_with_settings(
            {"suspension": {"may_attend_events": True, "may_work_shifts": True}}
        )
        assert await may_sign_in(db, _member("suspended")) is False

    @pytest.mark.parametrize(
        "status", ["retired", "leave", "inactive", "archived", "dropped_voluntary"]
    )
    async def test_the_switch_does_not_readmit_other_statuses(self, status):
        db = _db_with_settings(ALL_ON)
        assert await may_sign_in(db, _member(status)) is False

    async def test_no_user_may_not_sign_in(self):
        assert await may_sign_in(_db_with_settings(ALL_ON), None) is False


class TestPermissionsWhileSuspended:
    def test_a_suspended_officer_keeps_none_of_their_positions_grants(self):
        chief = SimpleNamespace(permissions=["*", "members.manage"])
        member = _member("suspended", positions=[chief], rank="chief")
        assert _collect_user_permissions(member) == set(SUSPENDED_MEMBER_PERMISSIONS)

    def test_the_suspended_set_is_read_only_but_for_trading(self):
        """Signing in reopens a member's records, not participation.

        ``scheduling.swap`` is the exception: the shifts switch, enforced where
        a seat is taken, decides whether a trade can seat them.
        """
        writes = {p for p in SUSPENDED_MEMBER_PERMISSIONS if not p.endswith(".view")}
        assert writes == {"scheduling.swap"}
        assert "members.view" not in SUSPENDED_MEMBER_PERMISSIONS

    def test_an_active_member_keeps_their_positions_grants(self):
        position = SimpleNamespace(permissions=["members.manage"])
        member = _member("active", positions=[position])
        assert "members.manage" in _collect_user_permissions(member)


class TestEvents:
    async def test_a_current_member_may_attend_without_reading_settings(self):
        db = _db_with_settings({})
        assert await may_attend_events(db, _member("probationary")) is True
        db.get.assert_not_awaited()

    async def test_a_suspended_member_is_refused_by_default(self):
        assert await may_attend_events(_db_with_settings({}), _member("suspended")) is (
            False
        )

    async def test_a_suspended_member_attends_when_the_department_allows(self):
        db = _db_with_settings({"suspension": {"may_attend_events": True}})
        assert await may_attend_events(db, _member("suspended")) is True

    def test_the_refusal_names_the_setting(self):
        assert "suspended" in SUSPENDED_FROM_EVENTS
        assert "department" in SUSPENDED_FROM_EVENTS


class TestManagerAddAttendee:
    """An officer adding a suspended member is refused unless the switch is on.

    Before the switch existed nothing here consulted status: the roster picker
    left suspended members out, but a request naming one went through.
    """

    @staticmethod
    def _db(settings, member):
        event = SimpleNamespace(
            is_cancelled=False, attendance_finalized_at=None, custom_fields={}
        )
        results = []
        for value in (event, member):
            result = MagicMock()
            result.scalar_one_or_none.return_value = value
            results.append(result)
        db = AsyncMock()
        db.execute.side_effect = results
        db.get.return_value = SimpleNamespace(id="org-1", settings=settings)
        return db

    async def test_refused_by_default(self):
        from app.services.event_service import EventService

        db = self._db({}, _member("suspended"))
        rsvp, error = await EventService(db).manager_add_attendee(
            event_id="e1", user_id="u1", organization_id="org-1", manager_id="m1"
        )
        assert rsvp is None
        assert error == SUSPENDED_FROM_EVENTS
        db.commit.assert_not_awaited()

    async def test_passes_the_gate_when_the_department_allows(self):
        from app.services.event_service import EventService

        db = self._db({"suspension": {"may_attend_events": True}}, _member("suspended"))
        # The third query is the existing-RSVP lookup, past the gate; ending
        # the fake there proves the gate let the member through.
        db.execute.side_effect = list(db.execute.side_effect) + [
            RuntimeError("past the gate")
        ]
        with pytest.raises(RuntimeError, match="past the gate"):
            await EventService(db).manager_add_attendee(
                event_id="e1", user_id="u1", organization_id="org-1", manager_id="m1"
            )


class TestPerRecordAuthority:
    """Authority named on a record, not granted by a permission, also lapses."""

    def test_a_suspended_shift_officer_does_not_manage_the_shift(self):
        from app.api.v1.endpoints.scheduling import _is_shift_officer

        shift = SimpleNamespace(shift_officer_id="u1")
        assert _is_shift_officer(shift, _member("active")) is True
        assert _is_shift_officer(shift, _member("suspended")) is False

    def test_a_suspended_organizer_does_not_manage_the_event(self):
        from app.services.event_organizer_service import is_event_organizer

        event = SimpleNamespace(organizer_id="u1", alternate_organizer_id=None)
        assert is_event_organizer(event, _member("active")) is True
        assert is_event_organizer(event, _member("suspended")) is False


class TestSelfCheckOut:
    """Leaving is recorded even when attending is refused."""

    @staticmethod
    def _service():
        from app.services.event_service import EventService

        event = SimpleNamespace(
            is_draft=False,
            is_cancelled=False,
            attendance_finalized_at=None,
            custom_fields={},
        )
        answers = [event, _member("suspended")]

        async def execute(_statement):
            if not answers:
                # The first query after the suspension gate.
                raise RuntimeError("past the gate")
            result = MagicMock()
            result.scalar_one_or_none.return_value = answers.pop(0)
            return result

        db = AsyncMock()
        db.execute.side_effect = execute
        db.get.return_value = SimpleNamespace(id="org-1", settings={})
        return EventService(db)

    async def test_check_in_is_refused(self):
        _, error, _ = await self._service().self_check_in(
            event_id="e1", user_id="u1", organization_id="org-1"
        )
        assert error == SUSPENDED_FROM_EVENTS

    async def test_check_out_passes_the_gate(self):
        with pytest.raises(RuntimeError, match="past the gate"):
            await self._service().self_check_in(
                event_id="e1", user_id="u1", organization_id="org-1", is_checkout=True
            )


class TestDocumentFolders:
    """The folder gate computes permissions itself, so it is held to the rule."""

    def test_a_suspended_member_holds_no_positions_for_folder_access(self):
        from app.services.documents_service import (
            _get_user_permissions,
            _get_user_position_ids,
        )

        position = SimpleNamespace(id="pos-chief", permissions=["*"])
        member = SimpleNamespace(
            status="suspended", deleted_at=None, roles=[position], rank="chief"
        )
        assert _get_user_position_ids(member) == set()
        assert _get_user_permissions(member) == set(SUSPENDED_MEMBER_PERMISSIONS)

        member.status = "active"
        assert _get_user_position_ids(member) == {"pos-chief"}
        assert "*" in _get_user_permissions(member)


class TestShiftCheckIn:
    """Checking in to a shift is working it, so the shifts switch decides."""

    @staticmethod
    def _service(settings, member, *, is_outreach=False):
        from app.services.scheduling_service import SchedulingService

        org = SimpleNamespace(id="org-1", settings=settings)
        answers = [org]

        async def execute(_statement):
            if not answers:
                # The first query after the suspension gate.
                raise RuntimeError("past the gate")
            result = MagicMock()
            result.scalar_one_or_none.return_value = answers.pop(0)
            return result

        db = AsyncMock()
        db.execute.side_effect = execute
        db.get.return_value = member
        service = SchedulingService(db)
        shift = SimpleNamespace(
            id="s1",
            is_finalized=False,
            status="scheduled",
            is_outreach=is_outreach,
            open_to_all_members=True,
        )
        service.get_shift_by_id = AsyncMock(return_value=shift)
        service._checkin_window_error = MagicMock(return_value=None)
        return service

    async def _check_in(self, service):
        return await service.member_check_in(
            shift_id="s1", user_id="u1", organization_id="org-1"
        )

    async def test_refused_by_default(self):
        service = self._service({}, _member("suspended"))
        record, error = await self._check_in(service)
        assert record is None
        assert error == SUSPENDED_FROM_SHIFTS

    async def test_passes_the_gate_when_shifts_are_allowed(self):
        service = self._service(
            {"suspension": {"may_work_shifts": True}}, _member("suspended")
        )
        with pytest.raises(RuntimeError, match="past the gate"):
            await self._check_in(service)

    async def test_an_outreach_sheet_needs_the_events_switch_too(self):
        service = self._service(
            {"suspension": {"may_work_shifts": True}},
            _member("suspended"),
            is_outreach=True,
        )
        _, error = await self._check_in(service)
        assert error == SUSPENDED_FROM_SHIFTS

    async def test_a_current_member_is_not_affected(self):
        service = self._service({}, _member("active"))
        with pytest.raises(RuntimeError, match="past the gate"):
            await self._check_in(service)


class TestTimeOffRequests:
    """A time-off request is about shifts, so it follows the shifts switch."""

    @staticmethod
    def _request():
        from app.schemas.scheduling import ShiftTimeOffCreate

        return ShiftTimeOffCreate(
            start_date="2027-01-04", end_date="2027-01-05", reason="Away"
        )

    async def test_refused_while_shifts_are_off(self):
        from fastapi import HTTPException

        from app.api.v1.endpoints.scheduling import create_time_off_request

        db = _db_with_settings({})
        with pytest.raises(HTTPException) as raised:
            await create_time_off_request(
                self._request(), db=db, current_user=_member("suspended")
            )
        assert raised.value.status_code == 403
        assert raised.value.detail == SUSPENDED_FROM_SHIFTS
        db.commit.assert_not_awaited()

    async def test_allowed_when_shifts_are_on(self):
        from app.api.v1.endpoints.scheduling import create_time_off_request
        from app.services.scheduling_service import SchedulingService

        db = _db_with_settings({"suspension": {"may_work_shifts": True}})
        with pytest.MonkeyPatch.context() as mp:
            mp.setattr(
                SchedulingService,
                "create_time_off",
                AsyncMock(side_effect=RuntimeError("past the gate")),
            )
            with pytest.raises(RuntimeError, match="past the gate"):
                await create_time_off_request(
                    self._request(), db=db, current_user=_member("suspended")
                )
