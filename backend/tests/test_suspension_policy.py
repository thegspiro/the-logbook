"""The department's suspension switches, and the gates that read them.

Owner decision 2026-12-16: three switches, all off by default, decide whether
a suspended member may (1) sign in, (2) attend training and events and (3) be
scheduled for shifts. A suspended member who may sign in holds only
``SUSPENDED_MEMBER_PERMISSIONS``, never their positions' or rank's grants.
"""

from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest

from app.api.dependencies import _collect_user_permissions
from app.models.user import UserStatus
from app.schemas.organization import OrganizationSettings
from app.services.suspension_policy import (
    SUSPENDED_FINANCE_READS,
    SUSPENDED_FROM_EVENTS,
    SUSPENDED_FROM_SHIFTS,
    SUSPENDED_MEMBER_PERMISSIONS,
    SUSPENDED_READ_ONLY,
    SUSPENDED_WRITE_ENDPOINTS,
    SuspensionPolicy,
    authority_positions,
    endpoint_name,
    is_suspended,
    may_attend_events,
    may_sign_in,
    sign_in_refusal,
    suspended_request_allowed,
    suspended_write_allowed,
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
        "status", ["deceased", "archived", "dropped_voluntary", "dropped_involuntary"]
    )
    async def test_the_switch_does_not_readmit_other_statuses(self, status):
        db = _db_with_settings(ALL_ON)
        assert await may_sign_in(db, _member(status)) is False

    def test_the_refusal_says_what_happened_to_the_membership(self):
        def refusal(status):
            return sign_in_refusal(SimpleNamespace(status=status))

        code, detail = refusal(UserStatus.SUSPENDED)
        assert code == "suspended"
        assert "Your membership is suspended" in detail
        for status in (
            UserStatus.DROPPED_VOLUNTARY,
            UserStatus.DROPPED_INVOLUNTARY,
            UserStatus.ARCHIVED,
        ):
            code, detail = refusal(status)
            assert code == "membership_ended"
            assert "Your membership has ended" in detail
        # Whoever is reading this one is not the member.
        code, detail = refusal(UserStatus.DECEASED)
        assert code == "inactive"
        assert "Your" not in detail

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
        ``finance.request`` is the grant the member's own finance requests are
        read through (owner decision 2026-12-18); it files nothing, because no
        finance write is a suspended write endpoint (the next test).
        """
        writes = {p for p in SUSPENDED_MEMBER_PERMISSIONS if not p.endswith(".view")}
        assert writes == {"scheduling.swap", "finance.request"}
        assert "members.view" not in SUSPENDED_MEMBER_PERMISSIONS

    def test_no_finance_change_is_open_to_a_suspended_member(self):
        """Seeing their own requests, never filing, editing or cancelling one."""
        from fastapi.routing import APIRoute

        from app.api.v1.endpoints import finance, reimbursement_requests

        writes = [
            (method, route)
            for module in (finance, reimbursement_requests)
            for route in module.router.routes
            if isinstance(route, APIRoute)
            for method in route.methods
            if method not in {"GET", "HEAD", "OPTIONS"}
        ]
        assert writes
        opened = [
            f"{method} {route.path}"
            for method, route in writes
            if suspended_write_allowed(method, route.endpoint)
        ]
        assert opened == []

    def test_finance_reads_open_only_the_members_own_requests(self):
        """finance.request also opens funds, settings and approvers."""
        from fastapi.routing import APIRoute

        from app.api.v1.endpoints import finance, reimbursement_requests

        reads = [
            route
            for module in (finance, reimbursement_requests)
            for route in module.router.routes
            if isinstance(route, APIRoute) and "GET" in route.methods
        ]
        paths = {endpoint_name(route.endpoint): route.path for route in reads}
        assert SUSPENDED_FINANCE_READS <= set(paths)
        opened = sorted(
            route.path
            for route in reads
            if suspended_request_allowed("GET", route.endpoint)
        )
        assert opened == sorted(paths[name] for name in SUSPENDED_FINANCE_READS)
        for path in (
            "/funds",
            "/settings",
            "/approval-chains/route-preview",
            "/budgets/options",
            "/reimbursement-types",
            "/reimbursement-requests/{request_id}/route-preview",
        ):
            assert path in paths.values()
            assert path not in opened

    def test_a_suspended_member_still_reads_their_own_dues(self):
        """/my-dues needs only a sign-in and shows the caller's own dues."""
        from app.api.v1.endpoints import finance

        assert suspended_request_allowed("GET", finance.list_my_dues_endpoint)

    def test_reads_elsewhere_are_unaffected(self):
        from app.api.v1.endpoints import documents

        assert suspended_request_allowed("GET", documents.list_folders)

    def test_a_refused_change_stays_refused(self):
        from app.api.v1.endpoints import finance

        assert not suspended_request_allowed("POST", finance.create_purchase_request)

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
            status="suspended",
            deleted_at=None,
            roles=[position],
            positions=[position],
            rank="chief",
        )
        assert _get_user_position_ids(member, {}) == set()
        assert _get_user_permissions(member) == SUSPENDED_MEMBER_PERMISSIONS - {
            "finance.request"
        }

        member.status = "active"
        assert _get_user_position_ids(member, {}) == {"pos-chief"}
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


def _endpoint(name: str):
    """A stand-in handler that reports itself as ``name``."""
    module, _, qualname = name.rpartition(".")

    async def handler():
        return {"ok": True}

    handler.__module__ = module
    handler.__qualname__ = qualname
    return handler


INVENTORY_REQUEST = "app.api.v1.endpoints.inventory.create_equipment_request"
EVENT_RSVP = "app.api.v1.endpoints.events.create_or_update_rsvp"
FINANCE_FUNDS = "app.api.v1.endpoints.finance.list_restricted_funds"
FINANCE_OWN_PURCHASES = "app.api.v1.endpoints.finance.list_purchase_requests"


class TestReadOnlyByDefault:
    """A suspended sign-in may change only what SUSPENDED_WRITE_ENDPOINTS names."""

    def test_reads_are_allowed(self):
        assert suspended_write_allowed("GET", _endpoint(INVENTORY_REQUEST))

    def test_other_changes_are_refused(self):
        assert not suspended_write_allowed("POST", _endpoint(INVENTORY_REQUEST))
        assert not suspended_write_allowed(
            "PATCH",
            _endpoint("app.api.v1.endpoints.shift_completion.review_report"),
        )

    def test_the_members_own_account_stays_reachable(self):
        assert suspended_write_allowed(
            "POST", _endpoint("app.api.v1.endpoints.auth.logout")
        )

    def test_the_switch_governed_actions_are_allowed(self):
        assert suspended_write_allowed("POST", _endpoint(EVENT_RSVP))

    def test_a_public_form_submitted_signed_in_is_refused(self):
        """It would record the suspended member as the submitter, and an
        event registration form RSVPs them past the events switch."""
        assert not suspended_write_allowed(
            "POST", _endpoint("app.api.public.forms.submit_public_form")
        )

    def test_an_unidentifiable_handler_is_refused(self):
        assert not suspended_write_allowed("POST", None)

    def test_every_allowed_endpoint_handles_a_change(self):
        """Each name is a real handler of a POST or DELETE, so a rename cannot
        quietly turn an allowed action into a refused one."""
        from app.api.v1.api import api_router

        changing = set()
        for included in api_router.routes:
            contexts = getattr(included, "effective_route_contexts", None)
            if contexts is None:
                contexts = [included]
            elif callable(contexts):
                contexts = contexts()
            for route in contexts:
                if set(route.methods or ()) & {"POST", "PUT", "PATCH", "DELETE"}:
                    changing.add(endpoint_name(route.endpoint))
        assert SUSPENDED_WRITE_ENDPOINTS - changing == set()


class TestGetCurrentUserGate:
    """The gate in ``get_current_user``, through a real request."""

    @staticmethod
    def _client(monkeypatch, user):
        from fastapi import Depends, FastAPI
        from fastapi.testclient import TestClient

        from app.api import dependencies
        from app.core.database import get_db

        class _Auth:
            sign_in = None

            def __init__(self, _db):
                pass

            async def get_user_from_token(
                self, _token, touch_activity=True, station_touch=False
            ):
                return user

        monkeypatch.setattr(dependencies, "AuthService", _Auth)
        monkeypatch.setattr(dependencies, "is_password_expired", lambda _u: False)

        app = FastAPI()

        async def _db():
            yield AsyncMock()

        app.dependency_overrides[get_db] = _db
        signed_in = [Depends(dependencies.get_current_user)]
        app.add_api_route(
            "/api/v1/inventory/requests",
            _endpoint(INVENTORY_REQUEST),
            methods=["POST", "GET"],
            dependencies=signed_in,
        )
        app.add_api_route(
            "/api/v1/events/{event_id}/rsvp",
            _endpoint(EVENT_RSVP),
            methods=["POST"],
            dependencies=signed_in,
        )
        app.add_api_route(
            "/api/v1/finance/funds",
            _endpoint(FINANCE_FUNDS),
            methods=["GET"],
            dependencies=signed_in,
        )
        app.add_api_route(
            "/api/v1/finance/purchase-requests",
            _endpoint(FINANCE_OWN_PURCHASES),
            methods=["GET"],
            dependencies=signed_in,
        )
        return TestClient(app, cookies={"access_token": "t"})

    @staticmethod
    def _user(status):
        member = _member(status)
        member.must_change_password = False
        member.mfa_enabled = True
        return member

    def test_a_suspended_member_cannot_make_a_change(self, monkeypatch):
        client = self._client(monkeypatch, self._user("suspended"))
        response = client.post("/api/v1/inventory/requests")
        assert response.status_code == 403
        assert response.json()["detail"] == SUSPENDED_READ_ONLY

    def test_a_suspended_member_can_still_read(self, monkeypatch):
        client = self._client(monkeypatch, self._user("suspended"))
        assert client.get("/api/v1/inventory/requests").status_code == 200

    def test_a_switch_governed_action_reaches_its_route(self, monkeypatch):
        client = self._client(monkeypatch, self._user("suspended"))
        assert client.post("/api/v1/events/e1/rsvp").status_code == 200

    def test_a_current_member_is_not_affected(self, monkeypatch):
        client = self._client(monkeypatch, self._user("active"))
        assert client.post("/api/v1/inventory/requests").status_code == 200

    def test_a_suspended_member_reads_only_their_own_finance_records(self, monkeypatch):
        client = self._client(monkeypatch, self._user("suspended"))
        assert client.get("/api/v1/finance/purchase-requests").status_code == 200
        response = client.get("/api/v1/finance/funds")
        assert response.status_code == 403
        assert response.json()["detail"] == SUSPENDED_READ_ONLY

    def test_a_current_member_reads_the_funds(self, monkeypatch):
        client = self._client(monkeypatch, self._user("active"))
        assert client.get("/api/v1/finance/funds").status_code == 200


class TestAuthorityByPosition:
    """Checks that read positions, rank or a name on a record, not permissions."""

    def test_authority_positions_are_empty_while_suspended(self):
        chief = SimpleNamespace(id="p1", slug="chief")
        assert authority_positions(_member("active", positions=[chief])) == [chief]
        assert authority_positions(_member("suspended", positions=[chief])) == []

    def test_a_suspended_chief_cannot_override(self):
        from app.services.requirement_override_service import holds_chief_position

        chief = SimpleNamespace(slug="chief")
        assert holds_chief_position(_member("active", positions=[chief])) is True
        assert holds_chief_position(_member("suspended", positions=[chief])) is False

    async def test_a_suspended_reviewer_does_not_review_reports(self, monkeypatch):
        from app.api.v1.endpoints import shift_completion

        config = SimpleNamespace(
            report_review_required=True, report_review_role="captain"
        )
        monkeypatch.setattr(
            shift_completion.TrainingModuleConfigService,
            "get_config",
            AsyncMock(return_value=config),
        )
        captain = SimpleNamespace(slug="captain")
        db = AsyncMock()
        active = _member("active", positions=[captain])
        suspended = _member("suspended", positions=[captain])
        assert await shift_completion._reviews_by_role(db, active) is True
        assert await shift_completion._reviews_by_role(db, suspended) is False

    async def test_a_suspended_shift_officer_files_no_report(self):
        from app.api.v1.endpoints.shift_completion import _is_officer_of_shift

        result = MagicMock()
        result.scalar_one_or_none.return_value = "u1"
        db = AsyncMock()
        db.execute.return_value = result
        assert await _is_officer_of_shift(db, _member("active"), "s1") is True
        assert await _is_officer_of_shift(db, _member("suspended"), "s1") is False

    async def test_a_suspended_examiner_holds_no_position(self):
        from app.api.v1.endpoints.skills_testing import _user_position_slugs

        db = AsyncMock()
        assert await _user_position_slugs(db, _member("suspended")) == set()
        db.execute.assert_not_awaited()


class TestOutreachWaitlist:
    """An outreach sheet's line is an event RSVP too."""

    async def test_refused_without_the_events_switch(self, monkeypatch):
        from fastapi import HTTPException

        from app.api.v1.endpoints import scheduling
        from app.schemas.scheduling import ShiftWaitlistRequest

        shift = SimpleNamespace(id="s1", is_outreach=True)
        monkeypatch.setattr(
            scheduling.SchedulingService,
            "get_shift_by_id",
            AsyncMock(return_value=shift),
        )
        db = _db_with_settings({"suspension": {"may_work_shifts": True}})
        with pytest.raises(HTTPException) as raised:
            await scheduling.join_shift_waitlist(
                "s1",
                ShiftWaitlistRequest(outreach_role="general"),
                db=db,
                current_user=_member("suspended"),
            )
        assert raised.value.status_code == 403
        assert raised.value.detail == SUSPENDED_FROM_EVENTS


class TestReleasingWhatThePolicyForbids:
    """Saving the switches releases seats they no longer allow, from the
    policy as it stands, so a retried save finishes an interrupted one."""

    @staticmethod
    def _run(monkeypatch, settings, still_suspended=("u1", "u2")):
        """``settings`` is the saved suspension section, or a list of them:
        one per read of the organization row, the last repeating."""
        from app.services import member_shift_release_service as service

        release = AsyncMock()
        monkeypatch.setattr(service, "release_future_shift_commitments", release)
        listed = MagicMock()
        listed.scalars.return_value.all.return_value = ["u1", "u2"]
        db = AsyncMock()
        db.execute.return_value = listed
        saved = list(settings) if isinstance(settings, list) else [settings]

        async def scalar(statement):
            if "organizations" in str(statement):
                section = saved.pop(0) if len(saved) > 1 else saved[0]
                return {"suspension": section}
            # The locked re-read: the id comes back only while suspended.
            user_id = statement.compile().params["id_1"]
            return user_id if user_id in still_suspended else None

        db.scalar.side_effect = scalar
        run = service.release_seats_the_suspension_policy_forbids(
            db, organization_id="org-1", performed_by_id="a1"
        )
        return release, run

    async def test_shifts_off_releases_every_seat(self, monkeypatch):
        release, run = self._run(monkeypatch, {})
        await run
        assert [c.kwargs["user_id"] for c in release.await_args_list] == ["u1", "u2"]
        assert all(c.kwargs["outreach_only"] is False for c in release.await_args_list)

    async def test_events_off_releases_only_outreach_seats(self, monkeypatch):
        release, run = self._run(monkeypatch, {"may_work_shifts": True})
        await run
        assert release.await_count == 2
        assert all(c.kwargs["outreach_only"] is True for c in release.await_args_list)

    async def test_both_on_releases_nothing(self, monkeypatch):
        release, run = self._run(
            monkeypatch, {"may_work_shifts": True, "may_attend_events": True}
        )
        await run
        release.assert_not_awaited()

    async def test_a_member_reinstated_meanwhile_is_skipped(self, monkeypatch):
        release, run = self._run(monkeypatch, {}, still_suspended=("u2",))
        await run
        assert [c.kwargs["user_id"] for c in release.await_args_list] == ["u2"]

    async def test_a_save_turning_shifts_back_on_stops_the_sweep(self, monkeypatch):
        """Another save lands after the first member: the second keeps their
        seat, because the policy is read again before each member."""
        both_on = {"may_work_shifts": True, "may_attend_events": True}
        release, run = self._run(monkeypatch, [{}, {}, both_on])
        await run
        assert [c.kwargs["user_id"] for c in release.await_args_list] == ["u1"]

    async def test_a_save_turning_shifts_on_narrows_the_rest(self, monkeypatch):
        release, run = self._run(monkeypatch, [{}, {}, {"may_work_shifts": True}])
        await run
        assert [c.kwargs["outreach_only"] for c in release.await_args_list] == [
            False,
            True,
        ]


# The last query of a release: shifts naming the member officer with no seat.
_NO_OFFICER_POSTS = MagicMock(all=MagicMock(return_value=[]))


class TestReleasingOneMemberUnderAChangingPolicy:
    """Each release commits and so ends the sweep's locks: the reason is
    asked again before every commitment (PR #5328 review)."""

    async def test_commitments_the_new_policy_allows_are_kept(self, monkeypatch):
        from app.services import member_shift_release_service as service

        claim = SimpleNamespace(id="c1")
        claims = MagicMock()
        claims.scalars.return_value.all.return_value = [claim]
        seats = MagicMock()
        duty = "00000000-0000-0000-0000-0000000000a1"
        outreach = "00000000-0000-0000-0000-0000000000a2"
        seats.all.return_value = [
            (
                seat,
                "firefighter",
                "u1",
                SimpleNamespace(id=f"s-{seat}", is_outreach=sheet, shift_date=day),
            )
            for seat, sheet, day in (
                (duty, False, date(2026, 12, 1)),
                (outreach, True, date(2026, 12, 2)),
            )
        ]
        db = AsyncMock()
        db.execute.side_effect = [claims, seats, _NO_OFFICER_POSTS]
        end_claim = AsyncMock()
        delete = AsyncMock(return_value=(True, None))
        ahead = datetime.now(timezone.utc) + timedelta(days=1)

        async def locked(shift_id, *_, **__):
            return SimpleNamespace(
                start_time=ahead,
                shift_date=ahead.date(),
                is_outreach=shift_id == f"s-{outreach}",
            )

        lock_shift = AsyncMock(side_effect=locked)
        monkeypatch.setattr(service.StandingShiftService, "end_claim", end_claim)
        monkeypatch.setattr(service.SchedulingService, "get_shift_by_id", lock_shift)
        monkeypatch.setattr(service.SchedulingService, "delete_assignment", delete)
        monkeypatch.setattr(service, "log_audit_event", AsyncMock())

        # Shifts turned back on after the claim: only the outreach seat,
        # which still needs events, goes.
        answers = iter([True, False, True])
        asked = []

        async def still_forbidden(outreach):
            asked.append(outreach)
            return next(answers)

        summary = await service.release_future_shift_commitments(
            db,
            organization_id="org-1",
            user_id="u1",
            reason="suspension_settings_changed",
            still_forbidden=still_forbidden,
        )
        assert asked == [False, False, True]
        end_claim.assert_awaited_once()
        assert [str(c.args[0]) for c in delete.await_args_list] == [outreach]
        assert summary.standing_claims_ended == 1
        assert summary.assignments_released == 1
        assert [c.kwargs["for_update"] for c in lock_shift.await_args_list] == [
            True,
            True,
        ]


class TestTheReleaseLockOrder:
    """The check takes the organization and member locks; asked after the
    standing claims were locked, it took them in the opposite order to the
    settings sweep, and the two could deadlock (PR #5328 review)."""

    async def test_the_check_is_asked_before_the_claims_are_locked(self, monkeypatch):
        from app.services import member_shift_release_service as service

        order = []
        claims = MagicMock()
        claims.scalars.return_value.all.return_value = [SimpleNamespace(id="c1")]
        seats = MagicMock()
        seats.all.return_value = []
        results = iter([claims, seats, _NO_OFFICER_POSTS])
        db = AsyncMock()

        async def execute(statement):
            order.append(
                "claims" if "standing_shift_claims" in str(statement) else "seats"
            )
            return next(results)

        db.execute.side_effect = execute
        monkeypatch.setattr(service.StandingShiftService, "end_claim", AsyncMock())
        monkeypatch.setattr(service, "log_audit_event", AsyncMock())

        async def still_forbidden(outreach):
            order.append("check")
            return True

        await service.release_future_shift_commitments(
            db,
            organization_id="org-1",
            user_id="u1",
            reason="status_changed:suspended",
            still_forbidden=still_forbidden,
        )
        assert order[:2] == ["check", "claims"]

    async def test_claims_are_kept_when_the_check_says_so(self, monkeypatch):
        from app.services import member_shift_release_service as service

        seats = MagicMock()
        seats.all.return_value = []
        db = AsyncMock()
        db.execute.return_value = seats
        end_claim = AsyncMock()
        monkeypatch.setattr(service.StandingShiftService, "end_claim", end_claim)

        async def still_forbidden(outreach):
            return False

        await service.release_future_shift_commitments(
            db,
            organization_id="org-1",
            user_id="u1",
            reason="suspension_settings_changed",
            still_forbidden=still_forbidden,
        )
        end_claim.assert_not_awaited()
        # The check's member lock goes before any seat's shift is locked.
        db.commit.assert_awaited_once()
        assert all(
            "standing_shift_claims" not in str(c.args[0])
            for c in db.execute.await_args_list
        )


class TestEndingSeveralClaimsUnderOneAnswer:
    """``end_claim`` committed after each claim, which ended the locks the
    check's answer rested on; a reinstatement could then land between two
    claims and the rest still ended (PR #5328 review)."""

    async def test_claims_end_together_and_commit_once(self, monkeypatch):
        from app.services import member_shift_release_service as service

        order = []
        claims = MagicMock()
        claims.scalars.return_value.all.return_value = [
            SimpleNamespace(id="c1"),
            SimpleNamespace(id="c2"),
        ]
        seats = MagicMock()
        seats.all.return_value = []
        db = AsyncMock()
        db.execute.side_effect = [claims, seats, _NO_OFFICER_POSTS]
        db.commit.side_effect = lambda: order.append("commit")

        async def end_claim(self, claim, **kwargs):
            order.append((claim.id, kwargs.get("commit", True)))
            return {"released": 0}

        monkeypatch.setattr(service.StandingShiftService, "end_claim", end_claim)
        monkeypatch.setattr(service, "log_audit_event", AsyncMock())

        await service.release_future_shift_commitments(
            db,
            organization_id="org-1",
            user_id="u1",
            reason="status_changed:suspended",
            still_forbidden=AsyncMock(return_value=True),
        )
        assert order[:3] == [("c1", False), ("c2", False), "commit"]

    async def test_end_claim_can_leave_the_commit_to_its_caller(self):
        from app.services.standing_shift_service import StandingShiftService

        db = AsyncMock()
        claim = self._claim()
        await StandingShiftService(db).end_claim(claim, commit=False)
        assert claim.is_active is False
        db.commit.assert_not_awaited()
        await StandingShiftService(db).end_claim(claim)
        db.commit.assert_awaited_once()

    async def test_end_claim_refuses_to_release_without_committing(self):
        # A refused release rolls back; an uncommitted end would go with it.
        from app.services.standing_shift_service import StandingShiftService

        db = AsyncMock()
        claim = self._claim()
        with pytest.raises(ValueError, match="cannot release"):
            await StandingShiftService(db).end_claim(
                claim, commit=False, release_future=True, withdraw=AsyncMock()
            )
        assert claim.is_active is True
        db.commit.assert_not_awaited()

    @staticmethod
    def _claim():
        from app.models.training import StandingShiftPattern

        return SimpleNamespace(
            is_active=True,
            ended_at=None,
            organization_id="org-1",
            user_id="u1",
            period="day",
            apparatus_id=None,
            pattern=StandingShiftPattern.WEEKLY,
            weekday=2,
            start_date=date(2026, 1, 1),
            end_date=date(2026, 3, 1),
        )


class TestAttendancePetitionsWhileSuspended:
    """An organizer, a fallback holder or a past reviewer who is suspended
    and may sign in reads no attendance requests (PR #5328 review)."""

    @staticmethod
    def _parties(status):
        reviewer = SimpleNamespace(
            id="00000000-0000-0000-0000-0000000000c1",
            organization_id="org-1",
            status=status,
            deleted_at=None,
            positions=[],
            roles=[],
        )
        event = SimpleNamespace(
            id="ev-1",
            organization_id="org-1",
            organizer_id=reviewer.id,
            created_by=reviewer.id,
            alternate_organizer_id=None,
        )
        return reviewer, event

    async def test_a_past_reviewer_may_not_read_them(self):
        from app.services.event_attendance_petition_service import (
            EventAttendancePetitionService,
        )

        reviewer, event = self._parties(UserStatus.SUSPENDED)
        rows = MagicMock()
        rows.all.return_value = [("u2", "approved", reviewer.id)]
        db = AsyncMock()
        db.execute.return_value = rows
        assert (
            await EventAttendancePetitionService(db).may_review(event, reviewer)
            is False
        )

    async def test_an_organizer_is_routed_nothing(self):
        from app.services.event_attendance_petition_service import (
            EventAttendancePetitionService,
        )

        reviewer, event = self._parties(UserStatus.SUSPENDED)
        result = MagicMock()
        result.all.return_value = [(SimpleNamespace(user_id="u2", id="p1"), event)]
        db = AsyncMock()
        db.execute.return_value = result
        assert (
            await EventAttendancePetitionService(db).list_pending_for_reviewer(reviewer)
            == []
        )

    async def test_an_active_organizer_still_sees_their_requests(self):
        from app.services.event_attendance_petition_service import (
            EventAttendancePetitionService,
        )

        reviewer, event = self._parties(UserStatus.ACTIVE)
        petition = SimpleNamespace(user_id="u2", id="p1")
        result = MagicMock()
        result.all.return_value = [(petition, event)]
        db = AsyncMock()
        db.execute.return_value = result
        assert await EventAttendancePetitionService(db).list_pending_for_reviewer(
            reviewer
        ) == [(petition, event)]


class TestProtectionsThatOutlastASuspension:
    """A suspension withholds a member's grants from what they do, not from
    the protections on their account: reinstating them restores those grants
    (PR #5328 review)."""

    @staticmethod
    def _officer(status=UserStatus.SUSPENDED, started=None):
        return SimpleNamespace(
            id="00000000-0000-0000-0000-0000000000d1",
            status=status,
            deleted_at=None,
            rank=None,
            positions=[
                SimpleNamespace(permissions=["members.manage", "settings.manage"])
            ],
            mfa_grace_started_at=started,
        )

    async def test_a_weaker_manager_may_not_reset_a_suspended_officer(
        self, monkeypatch
    ):
        from fastapi import HTTPException

        from app.api.v1.endpoints import users as users_endpoint

        monkeypatch.setattr(
            users_endpoint, "report_privilege_escalation_attempt", AsyncMock()
        )
        manager = SimpleNamespace(
            id="00000000-0000-0000-0000-0000000000d2",
            status=UserStatus.ACTIVE,
            deleted_at=None,
            rank=None,
            # Every grant a suspension leaves, so only the officer's retained
            # settings.manage can put them out of reach.
            positions=[
                SimpleNamespace(
                    permissions=[*SUSPENDED_MEMBER_PERMISSIONS, "members.manage"]
                )
            ],
        )
        with pytest.raises(HTTPException) as refused:
            await users_endpoint._enforce_account_reset_ceiling(
                manager, self._officer(), AsyncMock()
            )
        assert refused.value.status_code == 403

    async def test_a_suspended_officer_still_needs_mfa(self):
        from datetime import datetime, timezone

        from app.api.dependencies import evaluate_mfa_requirement

        long_ago = datetime(2000, 1, 1, tzinfo=timezone.utc)
        officer = self._officer(started=long_ago)
        result = await evaluate_mfa_requirement(AsyncMock(), officer, False)
        assert result.required is True
        assert officer.mfa_grace_started_at == long_ago

    def test_what_they_may_do_is_still_withheld(self):
        from app.api.dependencies import collect_user_permissions

        assert "settings.manage" not in collect_user_permissions(self._officer())


class TestTheSuspensionReleaseCheck:
    """The check asked before each release of a suspended member's seat:
    the saved policy and the member's status as they stand now (PR #5328
    review: the status change called the release with no recheck)."""

    @staticmethod
    def _check(saved, suspended=True):
        from app.services import member_shift_release_service as service

        member = "00000000-0000-0000-0000-0000000000b1"
        sections = list(saved)
        db = AsyncMock()

        async def scalar(statement):
            if "organizations" in str(statement):
                section = sections.pop(0) if len(sections) > 1 else sections[0]
                return {"suspension": section}
            return member if suspended else None

        db.scalar.side_effect = scalar
        return service.suspension_release_check(db, "org-1", member)

    async def test_shifts_off_forbids_every_seat(self):
        check = self._check([{}])
        assert await check(False) is True
        assert await check(True) is True

    async def test_a_save_turning_shifts_on_keeps_the_duty_seat(self):
        check = self._check([{}, {"may_work_shifts": True}])
        assert await check(False) is True
        assert await check(False) is False
        assert await check(True) is True

    async def test_both_on_forbids_nothing(self):
        check = self._check([{"may_work_shifts": True, "may_attend_events": True}])
        assert await check(True) is False

    async def test_a_reinstated_member_keeps_their_seats(self):
        check = self._check([{}], suspended=False)
        assert await check(False) is False


class TestEvaluationsWhileSuspended:
    """A suspended viewer reads only the evaluation they are the subject of."""

    @staticmethod
    def _roles(evaluation, viewer):
        from app.services.evaluation_service import EvaluationService

        return EvaluationService(AsyncMock())._roles(evaluation, viewer, [], set())

    def test_a_suspended_evaluator_reads_nothing_of_another(self):
        evaluation = SimpleNamespace(evaluator_id="u1", member_id="u2")
        assert self._roles(evaluation, _member("suspended")).any is False

    def test_a_suspended_member_still_reads_their_own(self):
        evaluation = SimpleNamespace(evaluator_id="u9", member_id="u1")
        roles = self._roles(evaluation, _member("suspended"))
        assert roles.is_member is True
        assert roles.is_evaluator is False


class TestNamedRecordsWhileSuspended:
    """Being the filing officer, evaluator, examiner or a named viewer of
    somebody else's record lapses with a suspension, as positions do: a
    suspended reader sees only records about themselves (PR #5328 review)."""

    @staticmethod
    def _skill_test(**overrides):
        fields = {
            "id": "t1",
            "candidate_id": "u2",
            "examiner_id": "u1",
            "is_practice": False,
            "status": "completed",
            "validated_at": None,
            "released_at": None,
            "result_viewer_positions": None,
            "result_disclosure": None,
            "result_release": None,
        }
        fields.update(overrides)
        return SimpleNamespace(**fields)

    def test_subject_only_withdraws_the_examiner_and_named_viewer(self):
        from app.services.skills_testing_service import resolve_result_view

        test = self._skill_test()
        assert (
            resolve_result_view(test, None, None, is_officer=False, user_id="u1")
            == "full"
        )
        assert (
            resolve_result_view(
                test,
                None,
                None,
                is_officer=False,
                user_id="u1",
                named_viewer_ids={"u1"},
                subject_only=True,
            )
            == "none"
        )

    def test_subject_only_leaves_the_candidate_their_own_view(self):
        from app.services.skills_testing_service import resolve_result_view

        test = self._skill_test(validated_at="2026-12-01")
        assert resolve_result_view(
            test, None, None, is_officer=False, user_id="u2", subject_only=True
        ) == resolve_result_view(test, None, None, is_officer=False, user_id="u2")

    def test_subject_only_keeps_a_test_they_ran_on_themselves(self):
        """A solo practice drill: candidate and examiner are the same member,
        so it is their own record whatever the disclosure policy says."""
        from app.services.skills_testing_service import resolve_result_view

        test = self._skill_test(
            candidate_id="u1", is_practice=True, result_disclosure="none"
        )
        assert (
            resolve_result_view(
                test, None, None, is_officer=False, user_id="u1", subject_only=True
            )
            == "full"
        )

    async def test_a_suspended_case_manager_holds_no_applicant(self):
        from app.services.prospect_access import (
            assigned_prospect_ids,
            assigned_roles,
        )

        db = AsyncMock()
        assert await assigned_roles(db, _member("suspended"), "p1") == frozenset()
        assert await assigned_prospect_ids(db, _member("suspended")) == set()
        db.execute.assert_not_awaited()

    async def test_a_suspended_examiner_cannot_open_the_test(self, monkeypatch):
        from app.api.v1.endpoints import skills_testing

        monkeypatch.setattr(
            skills_testing, "_org_training_config", AsyncMock(return_value=None)
        )
        test = self._skill_test()
        db = AsyncMock()
        assert (
            await skills_testing._result_view_for(db, test, None, _member("active"))
            == "full"
        )
        assert (
            await skills_testing._result_view_for(db, test, None, _member("suspended"))
            == "none"
        )

    async def test_a_suspended_filing_officer_cannot_read_the_report(self, monkeypatch):
        from fastapi import HTTPException

        from app.api.v1.endpoints import shift_completion

        report = SimpleNamespace(
            trainee_id="u2", officer_id="u1", review_status="approved"
        )
        monkeypatch.setattr(
            shift_completion.ShiftCompletionService,
            "get_report",
            AsyncMock(return_value=report),
        )
        db = AsyncMock()
        assert (
            await shift_completion.get_shift_report("r1", db, _member("active"))
            is report
        )
        with pytest.raises(HTTPException) as exc:
            await shift_completion.get_shift_report("r1", db, _member("suspended"))
        assert exc.value.status_code == 404

    async def test_a_suspended_officer_lists_no_drafts(self, monkeypatch):
        from app.api.v1.endpoints import shift_completion

        draft = SimpleNamespace(officer_id="u1", trainee_id="u2")
        monkeypatch.setattr(
            shift_completion,
            "_get_reports_by_review_status",
            AsyncMock(return_value=[draft]),
        )
        db = AsyncMock()
        assert await shift_completion.get_draft_reports(db, _member("active")) == [
            draft
        ]
        assert await shift_completion.get_draft_reports(db, _member("suspended")) == []

    async def test_a_suspended_evaluator_cannot_read_the_evaluation(self, monkeypatch):
        from fastapi import HTTPException

        from app.api.v1.endpoints import shift_evaluations

        evaluation = SimpleNamespace(evaluator_id="u1", member_id="u2")
        monkeypatch.setattr(
            shift_evaluations.ShiftEvaluationService,
            "get",
            AsyncMock(return_value=evaluation),
        )
        monkeypatch.setattr(
            shift_evaluations.ShiftEvaluationService,
            "detail",
            AsyncMock(return_value="detail"),
        )
        db = AsyncMock()
        assert (
            await shift_evaluations.get_shift_evaluation("e1", db, _member("active"))
            == "detail"
        )
        with pytest.raises(HTTPException) as exc:
            await shift_evaluations.get_shift_evaluation("e1", db, _member("suspended"))
        assert exc.value.status_code == 404


class TestSuggestionReviewWhileSuspended:
    """Box reviewer and forward grants lapse with a suspension: a suspended
    sign-in reads every GET, and these grants are rows naming the member
    (PR #5328 review)."""

    @staticmethod
    def _service(status):
        from app.services.suggestion_service import SuggestionService

        db = AsyncMock()
        db.scalar.return_value = status
        listed = MagicMock()
        listed.all.return_value = [("box-1",)]
        listed.first.return_value = ("s1",)
        db.execute.return_value = listed
        return SuggestionService(db), db

    async def test_a_suspended_reviewer_reviews_no_box(self):
        service, db = self._service(UserStatus.SUSPENDED)
        assert await service.reviewer_box_ids("org-1", "u1") == set()
        assert await service.review_summary("org-1", "u1") == {
            "is_reviewer": False,
            "open_count": 0,
            "boxes": [],
        }
        db.execute.assert_not_awaited()

    async def test_a_suspended_reviewer_reaches_no_suggestion(self):
        service, _ = self._service(UserStatus.SUSPENDED)
        box_ids, condition = await service._review_access("org-1", "u1")
        assert box_ids == set()
        assert str(condition.compile(compile_kwargs={"literal_binds": True})) in (
            "false",
            "0 = 1",
        )

    async def test_an_active_reviewer_keeps_their_box(self):
        service, _ = self._service(UserStatus.ACTIVE)
        assert await service.reviewer_box_ids("org-1", "u1") == {"box-1"}


class TestOpenSwapStatuses:
    """Who an open swap is offered to, by account status (PR #5328 review)."""

    @staticmethod
    def _statuses(outreach, **switches):
        from app.services.scheduling_service import SchedulingService

        return SchedulingService._swap_statuses(SuspensionPolicy(**switches), outreach)

    def test_a_duty_swap_follows_the_shifts_switch(self):
        assert UserStatus.SUSPENDED in self._statuses(False, may_work_shifts=True)
        assert UserStatus.SUSPENDED not in self._statuses(False)

    def test_an_outreach_swap_needs_events_too(self):
        assert UserStatus.SUSPENDED not in self._statuses(True, may_work_shifts=True)
        assert UserStatus.SUSPENDED in self._statuses(
            True, may_work_shifts=True, may_attend_events=True
        )


class TestClaimingASeriesWhileSuspended:
    """A suspended member the shifts switch allows may claim a recurring
    shift as they may sign up for one date; one it does not is refused
    (PR #5328 review)."""

    def test_the_request_reaches_the_endpoint(self):
        assert suspended_write_allowed(
            "POST", _endpoint("app.api.v1.endpoints.scheduling.create_standing_shift")
        )

    @staticmethod
    async def _create(monkeypatch, suspension):
        from datetime import date

        from app.api.v1.endpoints import scheduling as endpoint
        from app.schemas.scheduling import StandingShiftCreate

        claim = SimpleNamespace(id="00000000-0000-0000-0000-0000000000e1")
        create = AsyncMock(return_value=(claim, {"claimed": 0}, None))
        monkeypatch.setattr(endpoint.StandingShiftService, "create", create)
        monkeypatch.setattr(
            endpoint.SchedulingService,
            "resolve_department_seat",
            AsyncMock(return_value="firefighter"),
        )
        monkeypatch.setattr(endpoint, "log_audit_event", AsyncMock())
        db = AsyncMock()
        db.scalar.return_value = {"suspension": suspension}
        member = SimpleNamespace(
            id="00000000-0000-0000-0000-0000000000e2",
            organization_id="org-1",
            username="member",
            status=UserStatus.SUSPENDED,
            deleted_at=None,
        )
        payload = StandingShiftCreate(
            pattern="weekly",
            weekday=2,
            period="day",
            start_date=date(2030, 1, 1),
            end_date=date(2030, 3, 1),
        )
        result = await endpoint.create_standing_shift(
            payload, db=db, current_user=member
        )
        return result, create, db

    async def test_refused_when_shifts_are_off(self, monkeypatch):
        from fastapi import HTTPException

        with pytest.raises(HTTPException) as refused:
            await self._create(monkeypatch, {})
        assert refused.value.status_code == 403

    async def test_saved_when_shifts_are_on(self, monkeypatch):
        result, create, db = await self._create(monkeypatch, {"may_work_shifts": True})
        create.assert_awaited_once()
        assert result["claim"].id == "00000000-0000-0000-0000-0000000000e1"
        # The policy is read under the organization row's share lock.
        statement = db.scalar.await_args.args[0]
        assert statement._for_update_arg is not None
        assert statement._for_update_arg.read is True


class TestClearanceWhileSuspended:
    """Clearance authority comes from positions, read straight from the
    table: the read must leave a suspended holder out (PR #5328 review;
    the rows themselves are proven in test_history_module.py)."""

    async def test_held_positions_leave_out_a_suspended_holder(self):
        from sqlalchemy.dialects import mysql

        from app.services.history_clearance_service import HistoryClearanceService

        result = MagicMock()
        result.all.return_value = []
        db = AsyncMock()
        db.execute.return_value = result
        await HistoryClearanceService(db).held_position_ids("org-1", "u1")
        sql = str(
            db.execute.await_args.args[0].compile(
                dialect=mysql.dialect(), compile_kwargs={"literal_binds": True}
            )
        )
        assert "users.status != 'suspended'" in sql


class TestDriverExceptionsWhileSuspended:
    """``scheduling.view`` opens the exceptions list; a suspended member sees
    only their own, not others' justifications (PR #5328 review)."""

    @staticmethod
    async def _list(monkeypatch, status, asked_for=None):
        from app.api.v1.endpoints import apparatus as endpoint

        listed = AsyncMock(return_value=[])
        monkeypatch.setattr(endpoint.DriverExceptionService, "list_exceptions", listed)
        member = SimpleNamespace(
            id="00000000-0000-0000-0000-0000000000f1",
            organization_id="org-1",
            status=status,
            deleted_at=None,
        )
        await endpoint.list_driver_exceptions(
            status_filter=None,
            user_id=asked_for,
            include_expired=True,
            db=AsyncMock(),
            current_user=member,
        )
        return listed.await_args.kwargs["user_id"]

    async def test_a_suspended_member_sees_only_their_own(self, monkeypatch):
        assert (
            await self._list(monkeypatch, UserStatus.SUSPENDED)
            == "00000000-0000-0000-0000-0000000000f1"
        )
        assert (
            await self._list(monkeypatch, UserStatus.SUSPENDED, asked_for="someone")
            == "00000000-0000-0000-0000-0000000000f1"
        )

    async def test_an_active_member_still_sees_the_department(self, monkeypatch):
        assert await self._list(monkeypatch, UserStatus.ACTIVE) is None


class TestEvocCheckWhileSuspended:
    """A suspended member may check their own driving eligibility, not
    another member's (PR #5328 review)."""

    @staticmethod
    async def _check(monkeypatch, status, target):
        from app.api.v1.endpoints import apparatus as endpoint

        check = AsyncMock(
            return_value={
                "eligible": True,
                "warning": None,
                "required_level": None,
                "user_level": None,
            }
        )
        monkeypatch.setattr(
            endpoint.EvocLevelService, "check_driver_evoc_eligibility", check
        )
        member = SimpleNamespace(
            id="00000000-0000-0000-0000-0000000000f2",
            organization_id="org-1",
            status=status,
            deleted_at=None,
        )
        await endpoint.check_evoc_eligibility(
            "app-1", target, db=AsyncMock(), current_user=member
        )
        return check

    async def test_another_members_level_is_refused(self, monkeypatch):
        from fastapi import HTTPException

        with pytest.raises(HTTPException) as refused:
            await self._check(monkeypatch, UserStatus.SUSPENDED, "someone-else")
        assert refused.value.status_code == 403

    async def test_their_own_is_answered(self, monkeypatch):
        check = await self._check(
            monkeypatch, UserStatus.SUSPENDED, "00000000-0000-0000-0000-0000000000f2"
        )
        check.assert_awaited_once()

    async def test_an_active_member_may_check_anyone(self, monkeypatch):
        check = await self._check(monkeypatch, UserStatus.ACTIVE, "someone-else")
        check.assert_awaited_once()


class TestFurtherAllowedActions:
    def test_a_running_timer_can_be_stopped_but_not_started(self):
        prefix = "app.api.v1.endpoints.scheduling."
        assert suspended_write_allowed("POST", _endpoint(prefix + "end_pre_shift_work"))
        assert not suspended_write_allowed(
            "POST", _endpoint(prefix + "start_pre_shift_work")
        )

    def test_an_anonymous_author_can_read_their_suggestion(self):
        prefix = "app.api.v1.endpoints.suggestions."
        assert suspended_write_allowed("POST", _endpoint(prefix + "lookup_by_key"))
        assert not suspended_write_allowed("POST", _endpoint(prefix + "reply_by_key"))


class TestTheGeneralSettingsSave:
    async def test_saving_the_section_there_also_releases_seats(self, monkeypatch):
        from app.api.v1.endpoints import organizations
        from app.schemas.organization import (
            OrganizationSettingsUpdate,
            SuspensionSettings,
        )

        monkeypatch.setattr(
            organizations.OrganizationService,
            "update_organization_settings",
            AsyncMock(return_value=None),
        )
        release = AsyncMock(side_effect=RuntimeError("released"))
        monkeypatch.setattr(
            organizations, "release_seats_the_suspension_policy_forbids", release
        )
        from fastapi import HTTPException

        admin = _member("active")
        admin.username = "admin"
        # handle_service_errors answers the stand-in failure with a 500.
        with pytest.raises(HTTPException):
            await organizations.update_organization_settings(
                OrganizationSettingsUpdate(
                    suspension=SuspensionSettings(may_work_shifts=True)
                ),
                request=SimpleNamespace(headers={}),
                db=AsyncMock(),
                current_user=admin,
                access_token=None,
            )
        # The sweep reads the saved, merged settings itself: a partial save
        # carries only the switches it changed (PR #5328 review).
        release.assert_awaited_once()
        assert "policy" not in release.await_args.kwargs
