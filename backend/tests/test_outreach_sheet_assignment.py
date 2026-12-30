"""The Community Outreach Manager assigns on signup sheets, and nowhere else.

Owner decision, 2026-12-12: "It should be only limited to creating community
outreach events. They shouldn't be able to change regular shift personnel."
``scheduling.assign_outreach`` is honoured only where ``Shift.is_outreach`` is
set; revision ``b7d2f4a91c35`` replaces the ``scheduling.assign`` that
``e14ad4643db8`` had given the seeded position.
"""

import importlib.util
import json
import uuid
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from sqlalchemy import text

from app.api.v1.endpoints import scheduling as scheduling_endpoint
from app.core.permissions import DEFAULT_POSITIONS, get_all_permissions
from app.models.user import Organization
from app.schemas.scheduling import ShiftAssignmentCreate, ShiftAssignmentUpdate
from app.services.scheduling_service import SignupActor

SHEET_GRANT = "scheduling.assign_outreach"


def _load_migration():
    (path,) = (Path(__file__).resolve().parents[1] / "alembic/versions").glob(
        "*_b7d2f4a91c35_*.py"
    )
    spec = importlib.util.spec_from_file_location("outreach_sheet_grant", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _user(*permissions, user_id="caller"):
    return SimpleNamespace(
        id=user_id,
        organization_id="org",
        rank=None,
        positions=[SimpleNamespace(permissions=list(permissions))],
    )


def _shift(*, is_outreach, officer=None):
    return SimpleNamespace(
        id="shift", is_outreach=is_outreach, shift_officer_id=officer
    )


class _Shifts:
    """Stands in for the scheduling service: one shift, in the caller's org."""

    def __init__(self, shift):
        self._shift = shift

    async def get_shift_by_id(self, shift_id, organization_id):
        return self._shift

    async def get_assignment_by_id(self, assignment_id, organization_id):
        return SimpleNamespace(id=assignment_id, shift_id="shift")


@pytest.mark.unit
class TestTheRegistry:
    def test_the_outreach_manager_holds_the_sheet_grant_only(self):
        permissions = DEFAULT_POSITIONS["public_outreach"]["permissions"]
        assert SHEET_GRANT in permissions
        assert "scheduling.assign" not in permissions
        assert "scheduling.manage" not in permissions

    def test_the_grant_is_a_registered_permission(self):
        assert SHEET_GRANT in get_all_permissions()


@pytest.mark.unit
class TestWhereTheSheetGrantIsHonoured:
    def test_it_assigns_on_a_signup_sheet(self):
        user = _user(SHEET_GRANT)
        sheet = _shift(is_outreach=True)
        assert scheduling_endpoint._may_assign_on(sheet, user) is True
        assert scheduling_endpoint._signup_actor(sheet, user) is SignupActor.ASSIGNER
        assert scheduling_endpoint._can_view_platoon_roster(sheet, user) is True

    def test_it_is_a_member_on_a_duty_shift(self):
        user = _user(SHEET_GRANT)
        duty = _shift(is_outreach=False)
        assert scheduling_endpoint._may_assign_on(duty, user) is False
        assert scheduling_endpoint._signup_actor(duty, user) is SignupActor.MEMBER
        assert scheduling_endpoint._can_view_platoon_roster(duty, user) is False

    def test_a_truthy_flag_that_is_not_true_is_not_a_sheet(self):
        # A mock or a stray string must not read as a signup sheet.
        user = _user(SHEET_GRANT)
        shift = SimpleNamespace(id="s", is_outreach="yes", shift_officer_id=None)
        assert scheduling_endpoint._may_assign_on(shift, user) is False

    def test_the_department_wide_grant_still_reaches_both(self):
        user = _user("scheduling.assign")
        assert scheduling_endpoint._may_assign_on(_shift(is_outreach=True), user)
        assert scheduling_endpoint._may_assign_on(_shift(is_outreach=False), user)

    def test_a_shift_officer_keeps_their_own_shift(self):
        user = _user(user_id="officer")
        duty = _shift(is_outreach=False, officer="officer")
        assert scheduling_endpoint._may_assign_on(duty, user) is True


@pytest.mark.unit
class TestAuthorizingAnAction:
    async def test_assigning_on_a_sheet_is_allowed(self):
        sheet = _shift(is_outreach=True)
        got = await scheduling_endpoint._authorize_shift_management(
            _Shifts(sheet),
            _user(SHEET_GRANT),
            "shift",
            "scheduling.assign",
            on_sheet=True,
        )
        assert got is sheet

    async def test_assigning_on_a_duty_shift_is_refused(self):
        with pytest.raises(HTTPException) as refused:
            await scheduling_endpoint._authorize_shift_management(
                _Shifts(_shift(is_outreach=False)),
                _user(SHEET_GRANT),
                "shift",
                "scheduling.assign",
                on_sheet=True,
            )
        assert refused.value.status_code == 403

    async def test_an_action_not_opened_to_the_sheet_grant_is_refused_on_a_sheet(self):
        # Training seats, close-out and the rest of shift management pass no
        # ``on_sheet``: the grant seats and removes members, nothing more.
        with pytest.raises(HTTPException) as refused:
            await scheduling_endpoint._authorize_shift_management(
                _Shifts(_shift(is_outreach=True)),
                _user(SHEET_GRANT),
                "shift",
                "scheduling.manage",
            )
        assert refused.value.status_code == 403

    async def test_editing_an_assignment_on_a_sheet_is_allowed(self):
        got = await scheduling_endpoint._authorize_assignment_management(
            _Shifts(_shift(is_outreach=True)), _user(SHEET_GRANT), "assignment"
        )
        assert got.id == "assignment"

    async def test_editing_an_assignment_on_a_duty_shift_is_refused(self):
        with pytest.raises(HTTPException) as refused:
            await scheduling_endpoint._authorize_assignment_management(
                _Shifts(_shift(is_outreach=False)), _user(SHEET_GRANT), "assignment"
            )
        assert refused.value.status_code == 403


@pytest.mark.unit
class TestTheSheetGrantSeatsVolunteersAndNothingElse:
    """A training slot starts a trainee report at close-out. That is a
    training record, and the sheet grant does not reach it."""

    refuse = staticmethod(scheduling_endpoint._refuse_training_slot_on_sheet_grant)

    @pytest.mark.parametrize(
        "fields",
        [
            {"is_training": True},
            {"training_program_id": "program"},
            {"training_evaluator_id": "evaluator"},
        ],
    )
    def test_each_training_field_is_refused(self, fields):
        with pytest.raises(HTTPException) as refused:
            self.refuse(_shift(is_outreach=True), _user(SHEET_GRANT), fields)
        assert refused.value.status_code == 403

    def test_an_ordinary_seat_is_not_refused(self):
        self.refuse(
            _shift(is_outreach=True),
            _user(SHEET_GRANT),
            {"user_id": "member", "is_training": False, "notes": "Bring the tent"},
        )

    def test_clearing_the_fields_is_not_refused(self):
        self.refuse(
            _shift(is_outreach=True),
            _user(SHEET_GRANT),
            {"is_training": False, "training_program_id": None},
        )

    def test_the_department_wide_grant_keeps_training_slots(self):
        self.refuse(
            _shift(is_outreach=True),
            _user("scheduling.assign"),
            {"is_training": True},
        )

    def test_the_shift_officer_keeps_training_slots(self):
        self.refuse(
            _shift(is_outreach=True, officer="caller"),
            _user(SHEET_GRANT),
            {"is_training": True},
        )

    async def test_creating_a_training_slot_on_a_sheet_is_refused(self, monkeypatch):
        monkeypatch.setattr(
            scheduling_endpoint,
            "SchedulingService",
            lambda db: _Shifts(_shift(is_outreach=True)),
        )
        with pytest.raises(HTTPException) as refused:
            await scheduling_endpoint.create_assignment(
                shift_id=uuid.uuid4(),
                assignment=ShiftAssignmentCreate(
                    user_id=uuid.uuid4(), position="volunteer", is_training=True
                ),
                db=None,
                current_user=_user(SHEET_GRANT),
            )
        assert refused.value.status_code == 403
        assert "training slot" in refused.value.detail

    async def test_editing_a_seat_into_a_training_slot_is_refused(self, monkeypatch):
        monkeypatch.setattr(
            scheduling_endpoint,
            "SchedulingService",
            lambda db: _Shifts(_shift(is_outreach=True)),
        )
        with pytest.raises(HTTPException) as refused:
            await scheduling_endpoint.update_assignment(
                assignment_id=uuid.uuid4(),
                assignment=ShiftAssignmentUpdate(training_program_id="program"),
                db=None,
                current_user=_user(SHEET_GRANT),
            )
        assert refused.value.status_code == 403
        assert "training slot" in refused.value.detail


@pytest.mark.unit
class TestWhoCannotBeAssigned:
    """The picker's read of who is on leave or already seated."""

    def _service(self, monkeypatch, shift):
        class _Service(_Shifts):
            def __init__(self, db):
                super().__init__(shift)

            async def get_unavailable_user_ids(self, organization_id, shift_id):
                return ["on-leave"]

            async def get_leave_requested_user_ids(self, organization_id, shift_id):
                return []

            async def get_training_seat_only_user_ids(self, organization_id, shift_id):
                return []

        monkeypatch.setattr(scheduling_endpoint, "SchedulingService", _Service)

    async def test_the_sheet_grant_reads_it_for_a_sheet(self, monkeypatch):
        self._service(monkeypatch, _shift(is_outreach=True))
        got = await scheduling_endpoint.get_unavailable_members(
            uuid.uuid4(), db=None, current_user=_user(SHEET_GRANT)
        )
        assert got["unavailable_user_ids"] == ["on-leave"]

    async def test_the_sheet_grant_is_refused_it_for_a_duty_shift(self, monkeypatch):
        self._service(monkeypatch, _shift(is_outreach=False))
        with pytest.raises(HTTPException) as refused:
            await scheduling_endpoint.get_unavailable_members(
                uuid.uuid4(), db=None, current_user=_user(SHEET_GRANT)
            )
        assert refused.value.status_code == 403


@pytest.mark.unit
def test_migration_targets_the_position_the_registry_changed():
    migration = _load_migration()
    assert migration._SLUGS == ("public_outreach",)
    registry = set(DEFAULT_POSITIONS["public_outreach"]["permissions"])
    assert migration._PERMISSION in registry
    assert migration._REVOKED not in registry


async def _org(db, name: str) -> str:
    org = Organization(
        id=str(uuid.uuid4()), name=name, slug=f"org-{uuid.uuid4().hex[:8]}"
    )
    db.add(org)
    await db.flush()
    return str(org.id)


async def _position(db, org_id, permissions, *, slug, is_system) -> str:
    position_id = str(uuid.uuid4())
    await db.execute(
        text(
            "INSERT INTO positions (id, organization_id, name, slug, permissions, "
            "is_system) VALUES (:id, :org, :name, :slug, :perms, :sys)"
        ),
        {
            "id": position_id,
            "org": org_id,
            "name": slug,
            "slug": slug,
            "perms": json.dumps(list(permissions)),
            "sys": is_system,
        },
    )
    return position_id


@pytest.mark.integration
async def test_migration_swaps_the_grant_on_the_seeded_position(db_session):
    migration = _load_migration()

    async def seeded(name, permissions, *, slug="public_outreach", is_system=True):
        # Slugs are unique per department, so each case lives in its own.
        return await _position(
            db_session,
            await _org(db_session, name),
            permissions,
            slug=slug,
            is_system=is_system,
        )

    # What e14ad4643db8 left on a seeded row.
    widened = await seeded("Widened", ["events.manage", "scheduling.assign"])
    # An administrator took event management off, then kept assignment: the
    # revocation is unconditional, and the narrower grant takes its place.
    assign_only = await seeded("AssignOnly", ["events.view", "scheduling.assign"])
    # e14ad4643db8 gave this row assignment and an administrator took it
    # off again. Managing events is no reason to hand it back.
    taken_off = await seeded("TakenOff", ["events.*"])
    # No longer the position that opens sheets, and never held assignment.
    stripped = await seeded("Stripped", ["events.view"])
    # A wildcard is an administrator's choice and already covers both.
    wildcard = await seeded("Wildcard", ["events.manage", "scheduling.*"])
    custom = await seeded("Custom", ["scheduling.assign"], is_system=False)
    other = await seeded(
        "Other", ["events.manage", "scheduling.assign"], slug="communications_officer"
    )
    await db_session.flush()

    async def perms(position_id):
        raw = await db_session.scalar(
            text("SELECT permissions FROM positions WHERE id = :id"),
            {"id": position_id},
        )
        return migration._load_permissions(raw)

    for _ in range(2):  # idempotent
        await db_session.run_sync(
            lambda s: migration._rewrite(s.connection(), migration._narrow)
        )
    assert await perms(widened) == ["events.manage", SHEET_GRANT]
    assert await perms(assign_only) == ["events.view", SHEET_GRANT]
    assert await perms(taken_off) == ["events.*"]
    assert await perms(stripped) == ["events.view"]
    assert await perms(wildcard) == ["events.manage", "scheduling.*"]
    assert await perms(custom) == ["scheduling.assign"]
    assert await perms(other) == ["events.manage", "scheduling.assign"]

    await db_session.run_sync(
        lambda s: migration._rewrite(s.connection(), migration._widen)
    )
    assert await perms(widened) == ["events.manage", "scheduling.assign"]
    assert await perms(taken_off) == ["events.*"]
    assert await perms(stripped) == ["events.view"]
    assert await perms(wildcard) == ["events.manage", "scheduling.*"]
