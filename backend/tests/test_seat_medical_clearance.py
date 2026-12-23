"""A seat that needs medical clearance (owner decisions, 2026-12-14).

* A department marks seat types in Scheduling settings as needing medical
  clearance, and chooses off / warn / block.
* Under block, a member who is not cleared on the shift's date is refused the
  seat. Cleared is graded by the requirements marked required for duty, grace
  periods included; a member no such requirement applies to is seated.
* A scheduling manager may seat them anyway, with a reason; the override is
  audited and never written on the assignment the crew reads.
* No refusal names medical screening. Only ``medical_screening.view`` holders
  see who is cleared, through the shift clearance endpoint, which is audited.
"""

import json
import uuid
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import select, text, update
from sqlalchemy.orm import selectinload

from app.api.v1.endpoints import medical_screening as medical_endpoint
from app.api.v1.endpoints import scheduling as scheduling_endpoint
from app.core.error_codes import ErrorCode
from app.models.audit import AuditLog
from app.models.medical_screening import (
    ScreeningRecord,
    ScreeningRequirement,
    ScreeningStatus,
    ScreeningType,
)
from app.models.operational_rank import OperationalRank
from app.models.scheduling_module_config import SchedulingModuleConfig
from app.models.training import ShiftAssignment
from app.schemas.scheduling import (
    ShiftAssignmentCreate,
    ShiftAssignmentUpdate,
    ShiftSignupRequest,
)
from app.schemas.scheduling_module_config import ShiftSettingsSchema
from app.services.scheduling_module_config_service import (
    DEFAULT_SHIFT_SETTINGS,
    SchedulingModuleConfigService,
    load_medical_clearance_rule,
)
from app.services.scheduling_service import SchedulingService
from app.services.seat_clearance_service import shift_seat_clearance
from app.utils.positions import TRAINING_SEAT_PREFIX

GATED = "firefighter"
UNGATED = "driver"


def _uid() -> str:
    return str(uuid.uuid4())


def _today() -> date:
    # The test departments keep UTC; read as each test runs (pitfall #40).
    return datetime.now(timezone.utc).date()


def _settings(**overrides):
    payload = dict(DEFAULT_SHIFT_SETTINGS)
    payload.update(overrides)
    return payload


# ---------------------------------------------------------------------------
# The setting
# ---------------------------------------------------------------------------


@pytest.mark.unit
class TestTheSetting:
    def test_off_with_no_seat_by_default(self):
        parsed = ShiftSettingsSchema.model_validate(_settings())
        assert parsed.medical_clearance_enforcement == "off"
        assert parsed.medical_clearance_positions == []

    def test_an_unknown_enforcement_is_refused(self):
        with pytest.raises(ValidationError):
            ShiftSettingsSchema.model_validate(
                _settings(medical_clearance_enforcement="strict")
            )

    def test_seats_are_trimmed_and_deduplicated(self):
        parsed = ShiftSettingsSchema.model_validate(
            _settings(
                medical_clearance_positions=[" firefighter", "Firefighter", "officer"]
            )
        )
        assert parsed.medical_clearance_positions == ["firefighter", "officer"]

    def test_a_blank_seat_is_refused(self):
        with pytest.raises(ValidationError):
            ShiftSettingsSchema.model_validate(
                _settings(medical_clearance_positions=["  "])
            )

    def test_a_training_seat_is_refused(self):
        """A trainee rides under a trainer: the trainee seat follows its base."""
        with pytest.raises(ValidationError):
            ShiftSettingsSchema.model_validate(
                _settings(
                    medical_clearance_positions=[f"{TRAINING_SEAT_PREFIX}firefighter"]
                )
            )


class _Override:
    @staticmethod
    def user(monkeypatch, *granted):
        monkeypatch.setattr(
            scheduling_endpoint,
            "user_has_permission",
            lambda _user, permission: permission in granted,
        )
        return SimpleNamespace(id="u", organization_id="o")


@pytest.mark.unit
class TestWhoMayOverride:
    def test_not_asked_is_not_an_override(self, monkeypatch):
        user = _Override.user(monkeypatch)
        assert (
            scheduling_endpoint._clearance_override_requested(user, False, None)
            is False
        )

    def test_an_assigner_without_manage_cannot(self, monkeypatch):
        user = _Override.user(monkeypatch, "scheduling.assign")
        with pytest.raises(HTTPException) as caught:
            scheduling_endpoint._clearance_override_requested(user, True, "short")
        assert caught.value.status_code == 403

    def test_a_reason_is_required(self, monkeypatch):
        user = _Override.user(monkeypatch, "scheduling.manage")
        with pytest.raises(HTTPException) as caught:
            scheduling_endpoint._clearance_override_requested(user, True, "  ")
        assert caught.value.status_code == 400


# ---------------------------------------------------------------------------
# Against the database
# ---------------------------------------------------------------------------


async def _add_org(db) -> str:
    org_id = _uid()
    settings = {"modules": {"medical_screening": True, "_user_configured": True}}
    await db.execute(
        text(
            "INSERT INTO organizations "
            "(id, name, organization_type, slug, timezone, settings) "
            "VALUES (:id, 'Clearance FD', 'fire_department', :slug, 'UTC', "
            ":settings)"
        ),
        {"id": org_id, "slug": f"smc-{org_id[:8]}", "settings": json.dumps(settings)},
    )
    return org_id


async def _add_member(db, org_id, rank) -> str:
    user_id = _uid()
    await db.execute(
        text(
            "INSERT INTO users (id, organization_id, username, first_name, "
            "last_name, email, password_hash, status, `rank`) VALUES "
            "(:id, :org, :un, 'Test', 'Member', :em, 'hashed', 'active', :rank)"
        ),
        {
            "id": user_id,
            "org": org_id,
            "un": f"smc_{user_id[:8]}",
            "em": f"smc_{user_id[:8]}@test.com",
            "rank": rank,
        },
    )
    await db.flush()
    return user_id


async def _duty_physical(db, org_id, grace=0) -> ScreeningRequirement:
    requirement = ScreeningRequirement(
        id=_uid(),
        organization_id=org_id,
        name="Annual Physical",
        screening_type=ScreeningType.PHYSICAL_EXAM,
        frequency_months=12,
        grace_period_days=grace,
        required_for_duty=True,
    )
    db.add(requirement)
    await db.flush()
    return requirement


async def _passed(db, org_id, member_id, requirement, completed, **fields):
    db.add(
        ScreeningRecord(
            id=_uid(),
            organization_id=org_id,
            user_id=member_id,
            requirement_id=requirement.id,
            screening_type=ScreeningType.PHYSICAL_EXAM,
            status=ScreeningStatus.PASSED,
            completed_date=completed,
            **fields,
        )
    )
    await db.flush()


async def _gate(db, org_id, enforcement, seats=(GATED,)):
    await SchedulingModuleConfigService(db).update_settings(
        org_id,
        ShiftSettingsSchema.model_validate(
            _settings(
                medical_clearance_enforcement=enforcement,
                medical_clearance_positions=list(seats),
            )
        ),
    )


@pytest.fixture
def _department_today(monkeypatch):
    monkeypatch.setattr(
        "app.services.scheduling_service.resolve_org_today",
        AsyncMock(return_value=_today()),
    )


@pytest.fixture
async def department(db_session, _department_today):
    """A crew rank that may ride any seat, a manager, and a duty physical.

    ``cleared`` passed it ten days ago; ``uncleared`` never took it.
    """
    org_id = await _add_org(db_session)
    db_session.add(
        OperationalRank(
            organization_id=org_id,
            rank_code="crew",
            display_name="Crew",
            eligible_positions=[GATED, UNGATED, "officer"],
        )
    )
    members = {
        "cleared": await _add_member(db_session, org_id, "crew"),
        "uncleared": await _add_member(db_session, org_id, "crew"),
        "manager": await _add_member(db_session, org_id, None),
    }
    physical = await _duty_physical(db_session, org_id)
    await _passed(
        db_session,
        org_id,
        members["cleared"],
        physical,
        _today() - timedelta(days=10),
    )
    return SimpleNamespace(org=org_id, m=members, physical=physical)


async def _shift(db, org_id, creator_id, seats=(GATED, UNGATED), days=3):
    day = _today() + timedelta(days=days)
    shift, err = await SchedulingService(db).create_shift(
        uuid.UUID(org_id),
        {
            "shift_date": day,
            "start_time": datetime(day.year, day.month, day.day, 7, 0),
            "positions": [{"position": s, "required": True} for s in seats],
        },
        uuid.UUID(creator_id),
    )
    assert err is None, err
    return str(shift.id)


async def _user(db, user_id):
    return (
        await db.execute(
            select(scheduling_endpoint.User)
            .options(selectinload(scheduling_endpoint.User.positions))
            .where(scheduling_endpoint.User.id == user_id)
            .execution_options(populate_existing=True)
        )
    ).scalar_one()


async def _assignment(db, shift_id, user_id):
    return (
        await db.execute(
            select(ShiftAssignment)
            .where(
                ShiftAssignment.shift_id == str(shift_id),
                ShiftAssignment.user_id == str(user_id),
            )
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()


async def _officer_seats(db, org_id, shift_id, member_id, position=GATED):
    return await SchedulingService(db).create_assignment(
        uuid.UUID(org_id),
        uuid.UUID(shift_id),
        {"user_id": member_id, "position": position},
        uuid.UUID(member_id),
    )


@pytest.fixture
def audit(monkeypatch):
    recorder = AsyncMock()
    monkeypatch.setattr(scheduling_endpoint, "log_audit_event", recorder)
    return recorder


@pytest.fixture
def _as_manager(monkeypatch):
    monkeypatch.setattr(
        scheduling_endpoint,
        "user_has_permission",
        lambda _user, permission: permission
        in {"scheduling.manage", "scheduling.assign"},
    )


async def _officer_assigns(db, monkeypatch, org_id, shift_id, body, caller):
    svc = SchedulingService(db)
    monkeypatch.setattr(
        scheduling_endpoint,
        "_authorize_shift_management",
        AsyncMock(return_value=await svc.get_shift_by_id(shift_id, org_id)),
    )
    return await scheduling_endpoint.create_assignment(
        uuid.UUID(shift_id),
        body,
        db=db,
        current_user=await _user(db, caller),
    )


@pytest.mark.integration
class TestTheRuleIsRead:
    async def test_a_department_that_never_saved_is_off(self, db_session):
        org_id = await _add_org(db_session)
        assert await load_medical_clearance_rule(db_session, org_id) == (
            "off",
            frozenset(),
        )

    async def test_a_saved_rule_round_trips(self, db_session):
        org_id = await _add_org(db_session)
        await _gate(db_session, org_id, "block", seats=("Firefighter", "officer"))

        stored, _row = await SchedulingModuleConfigService(db_session).get_settings(
            org_id
        )
        assert stored["medical_clearance_enforcement"] == "block"
        assert stored["medical_clearance_positions"] == ["firefighter", "officer"]
        assert await load_medical_clearance_rule(db_session, org_id) == (
            "block",
            frozenset({"firefighter", "officer"}),
        )

    async def test_a_seat_the_department_does_not_have_is_not_stored(self, db_session):
        """A custom seat removed or renamed in Position Names stops being gated."""
        org_id = await _add_org(db_session)
        await _gate(db_session, org_id, "block", seats=("officer", "rope_team"))

        assert await load_medical_clearance_rule(db_session, org_id) == (
            "block",
            frozenset({"officer"}),
        )

    async def test_a_value_nothing_validated_reads_as_off(self, db_session):
        """Pitfall #19: a bad stored value never raises inside an assignment."""
        org_id = await _add_org(db_session)
        await _gate(db_session, org_id, "block")
        await db_session.execute(
            update(SchedulingModuleConfig)
            .where(SchedulingModuleConfig.organization_id == org_id)
            .values(
                medical_clearance_enforcement="strict",
                medical_clearance_positions={"not": "a list"},
            )
        )
        assert await load_medical_clearance_rule(db_session, org_id) == (
            "off",
            frozenset(),
        )


@pytest.mark.integration
class TestTheGate:
    async def test_block_refuses_an_uncleared_member_without_naming_why(
        self, db_session, department
    ):
        d = department
        await _gate(db_session, d.org, "block")
        shift_id = await _shift(db_session, d.org, d.m["manager"])

        assignment, error = await _officer_seats(
            db_session, d.org, shift_id, d.m["uncleared"]
        )

        assert assignment is None
        assert "does not currently meet a requirement" in error
        assert "medical" not in error.lower()
        assert "physical" not in error.lower()

    async def test_block_seats_a_cleared_member(self, db_session, department):
        d = department
        await _gate(db_session, d.org, "block")
        shift_id = await _shift(db_session, d.org, d.m["manager"])

        assignment, error = await _officer_seats(
            db_session, d.org, shift_id, d.m["cleared"]
        )
        assert error is None, error
        assert assignment is not None

    async def test_an_ungated_seat_is_not_checked(self, db_session, department):
        d = department
        await _gate(db_session, d.org, "block")
        shift_id = await _shift(db_session, d.org, d.m["manager"])

        _assignment_row, error = await _officer_seats(
            db_session, d.org, shift_id, d.m["uncleared"], position=UNGATED
        )
        assert error is None, error

    @pytest.mark.parametrize("enforcement", ["off", "warn"])
    async def test_off_and_warn_seat_anyone(self, db_session, department, enforcement):
        d = department
        await _gate(db_session, d.org, enforcement)
        shift_id = await _shift(db_session, d.org, d.m["manager"])

        _assignment_row, error = await _officer_seats(
            db_session, d.org, shift_id, d.m["uncleared"]
        )
        assert error is None, error

    async def test_a_member_no_duty_requirement_applies_to_is_seated(
        self, db_session, department
    ):
        d = department
        await _gate(db_session, d.org, "block")
        d.physical.applies_to_roles = ["chief"]
        await db_session.flush()
        shift_id = await _shift(db_session, d.org, d.m["manager"])

        _assignment_row, error = await _officer_seats(
            db_session, d.org, shift_id, d.m["uncleared"]
        )
        assert error is None, error

    async def test_inside_the_grace_period_is_seated(self, db_session, department):
        d = department
        await _gate(db_session, d.org, "block")
        graced = await _add_member(db_session, d.org, "crew")
        d.physical.grace_period_days = 30
        await _passed(
            db_session,
            d.org,
            graced,
            d.physical,
            _today() - timedelta(days=400),
            expiration_date=_today() - timedelta(days=10),
        )
        shift_id = await _shift(db_session, d.org, d.m["manager"])

        _assignment_row, error = await _officer_seats(
            db_session, d.org, shift_id, graced
        )
        assert error is None, error

    async def test_graded_on_the_shift_date_not_today(self, db_session, department):
        """Cleared today, lapsed by the shift: refused for that shift."""
        d = department
        await _gate(db_session, d.org, "block")
        lapsing = await _add_member(db_session, d.org, "crew")
        await _passed(
            db_session,
            d.org,
            lapsing,
            d.physical,
            _today() - timedelta(days=300),
            expiration_date=_today() + timedelta(days=5),
        )
        soon = await _shift(db_session, d.org, d.m["manager"], days=3)
        later = await _shift(db_session, d.org, d.m["manager"], days=10)

        _row, soon_error = await _officer_seats(db_session, d.org, soon, lapsing)
        assert soon_error is None, soon_error
        _row, later_error = await _officer_seats(db_session, d.org, later, lapsing)
        assert later_error is not None
        assert "does not currently meet a requirement" in later_error

    async def test_the_member_signing_up_is_told_in_their_own_words(
        self, db_session, department
    ):
        d = department
        await _gate(db_session, d.org, "block")
        shift_id = await _shift(db_session, d.org, d.m["manager"])

        assignment, error = await SchedulingService(db_session).create_assignment(
            uuid.UUID(d.org),
            uuid.UUID(shift_id),
            {"user_id": d.m["uncleared"], "position": GATED},
            uuid.UUID(d.m["uncleared"]),
            self_signup=True,
            clearance_override=True,
        )
        assert assignment is None
        assert error.startswith("You do not currently meet a requirement")
        assert "medical" not in error.lower()

    async def test_the_signup_endpoint_refuses(self, db_session, department):
        d = department
        await _gate(db_session, d.org, "block")
        shift_id = await _shift(db_session, d.org, d.m["manager"])

        with pytest.raises(HTTPException) as caught:
            await scheduling_endpoint.signup_for_shift(
                uuid.UUID(shift_id),
                ShiftSignupRequest(position=GATED),
                db=db_session,
                current_user=await _user(db_session, d.m["uncleared"]),
            )
        assert caught.value.status_code in (400, 403, 409)
        assert "medical" not in str(caught.value.detail).lower()
        assert await _assignment(db_session, shift_id, d.m["uncleared"]) is None

    async def test_offers_and_pickups_word_it_to_the_member(
        self, db_session, department
    ):
        """Offer acceptance and open-swap pickup pass ``self_service=True``."""
        d = department
        await _gate(db_session, d.org, "block")
        svc = SchedulingService(db_session)
        shift = await svc.get_shift_by_id(
            await _shift(db_session, d.org, d.m["manager"]), d.org
        )

        member_refusal = await svc._validate_assignment_candidate(
            d.org, shift, d.m["uncleared"], GATED, self_service=True
        )
        neutral_refusal = await svc._validate_assignment_candidate(
            d.org, shift, d.m["uncleared"], GATED
        )

        assert member_refusal.startswith("You do not currently meet")
        assert neutral_refusal.startswith("This member does not currently meet")
        assert "override" not in neutral_refusal


@pytest.mark.integration
class TestTheOfficerOverride:
    @pytest.mark.usefixtures("_as_manager")
    async def test_refused_with_the_code_the_screen_offers_an_override_on(
        self, db_session, department, audit, monkeypatch
    ):
        d = department
        await _gate(db_session, d.org, "block")
        shift_id = await _shift(db_session, d.org, d.m["manager"])

        with pytest.raises(HTTPException) as caught:
            await _officer_assigns(
                db_session,
                monkeypatch,
                d.org,
                shift_id,
                ShiftAssignmentCreate(
                    user_id=uuid.UUID(d.m["uncleared"]), position=GATED
                ),
                d.m["manager"],
            )

        assert caught.value.status_code == 400
        assert caught.value.error_code is ErrorCode.SCHED_SEAT_REQUIREMENT_NOT_MET
        assert "medical" not in caught.value.detail.lower()
        assert await _assignment(db_session, shift_id, d.m["uncleared"]) is None
        audit.assert_not_called()

    @pytest.mark.usefixtures("_as_manager")
    async def test_a_manager_seats_them_and_only_the_audit_log_says_why(
        self, db_session, department, audit, monkeypatch
    ):
        d = department
        await _gate(db_session, d.org, "block")
        shift_id = await _shift(db_session, d.org, d.m["manager"])

        response = await _officer_assigns(
            db_session,
            monkeypatch,
            d.org,
            shift_id,
            ShiftAssignmentCreate(
                user_id=uuid.UUID(d.m["uncleared"]),
                position=GATED,
                override_medical_clearance=True,
                override_medical_clearance_reason="Physical booked for Monday",
            ),
            d.m["manager"],
        )

        assert response["position"] == GATED
        row = await _assignment(db_session, shift_id, d.m["uncleared"])
        # The crew reads the notes; the reason stays in the audit log.
        assert not row.notes
        audit.assert_awaited_once()
        event = audit.await_args.kwargs
        assert event["event_type"] == "shift_seat_clearance_override"
        assert event["event_data"]["reason"] == "Physical booked for Monday"
        assert event["event_data"]["member_id"] == d.m["uncleared"]
        assert event["event_data"]["position"] == GATED
        assert "medical" not in json.dumps(event["event_data"]).lower()

    @pytest.mark.usefixtures("_as_manager")
    async def test_with_the_seat_override_too_only_its_own_reason_is_noted(
        self, db_session, department, audit, monkeypatch
    ):
        """The seat override notes its reason for the crew; this one never."""
        d = department
        # The seat override waives only a department seat no rank grants.
        rope = "rope_team"
        await SchedulingModuleConfigService(db_session).update_settings(
            d.org,
            ShiftSettingsSchema.model_validate(
                _settings(
                    custom_positions=[{"value": rope, "label": "Rope Team"}],
                    medical_clearance_enforcement="block",
                    medical_clearance_positions=[rope],
                )
            ),
        )
        shift_id = await _shift(
            db_session, d.org, d.m["manager"], seats=(rope, UNGATED)
        )

        response = await _officer_assigns(
            db_session,
            monkeypatch,
            d.org,
            shift_id,
            ShiftAssignmentCreate(
                user_id=uuid.UUID(d.m["uncleared"]),
                position=rope,
                override_seat_eligibility=True,
                override_reason="Short crew",
                override_medical_clearance=True,
                override_medical_clearance_reason="Physical booked for Monday",
            ),
            d.m["manager"],
        )

        assert response["position"] == rope
        row = await _assignment(db_session, shift_id, d.m["uncleared"])
        assert "Short crew" in (row.notes or "")
        assert "Physical" not in (row.notes or "")
        reasons = {
            call.kwargs["event_type"]: call.kwargs["event_data"]["reason"]
            for call in audit.await_args_list
        }
        assert reasons["shift_seat_clearance_override"] == (
            "Physical booked for Monday"
        )
        assert "Physical" not in json.dumps(
            {k: v for k, v in reasons.items() if k != "shift_seat_clearance_override"}
        )

    @pytest.mark.usefixtures("_as_manager")
    async def test_an_override_nobody_needed_is_not_audited(
        self, db_session, department, audit, monkeypatch
    ):
        d = department
        await _gate(db_session, d.org, "block")
        shift_id = await _shift(db_session, d.org, d.m["manager"])

        await _officer_assigns(
            db_session,
            monkeypatch,
            d.org,
            shift_id,
            ShiftAssignmentCreate(
                user_id=uuid.UUID(d.m["cleared"]),
                position=GATED,
                override_medical_clearance=True,
                override_medical_clearance_reason="Just in case",
            ),
            d.m["manager"],
        )
        audit.assert_not_called()

    async def test_an_assigner_without_manage_cannot_override(
        self, db_session, department, audit, monkeypatch
    ):
        d = department
        await _gate(db_session, d.org, "block")
        shift_id = await _shift(db_session, d.org, d.m["manager"])
        monkeypatch.setattr(
            scheduling_endpoint,
            "user_has_permission",
            lambda _user, permission: permission == "scheduling.assign",
        )

        with pytest.raises(HTTPException) as caught:
            await _officer_assigns(
                db_session,
                monkeypatch,
                d.org,
                shift_id,
                ShiftAssignmentCreate(
                    user_id=uuid.UUID(d.m["uncleared"]),
                    position=GATED,
                    override_medical_clearance=True,
                    override_medical_clearance_reason="Short tonight",
                ),
                d.m["manager"],
            )
        assert caught.value.status_code == 403
        assert await _assignment(db_session, shift_id, d.m["uncleared"]) is None
        audit.assert_not_called()

    @pytest.mark.usefixtures("_as_manager")
    async def test_an_edit_into_a_gated_seat_is_gated_too(
        self, db_session, department, audit, monkeypatch
    ):
        d = department
        await _gate(db_session, d.org, "block")
        shift_id = await _shift(db_session, d.org, d.m["manager"])
        placed, err = await _officer_seats(
            db_session, d.org, shift_id, d.m["uncleared"], position=UNGATED
        )
        assert err is None, err
        placed_id = uuid.UUID(str(placed.id))
        monkeypatch.setattr(
            scheduling_endpoint, "_authorize_assignment_management", AsyncMock()
        )

        with pytest.raises(HTTPException) as caught:
            await scheduling_endpoint.update_assignment(
                placed_id,
                ShiftAssignmentUpdate(position=GATED),
                db=db_session,
                current_user=await _user(db_session, d.m["manager"]),
            )
        assert caught.value.error_code is ErrorCode.SCHED_SEAT_REQUIREMENT_NOT_MET

        response = await scheduling_endpoint.update_assignment(
            placed_id,
            ShiftAssignmentUpdate(
                position=GATED,
                override_medical_clearance=True,
                override_medical_clearance_reason="Moved up for the night",
            ),
            db=db_session,
            current_user=await _user(db_session, d.m["manager"]),
        )
        assert response["position"] == GATED
        audit.assert_awaited_once()
        assert audit.await_args.kwargs["event_type"] == "shift_seat_clearance_override"


def _granted(monkeypatch, *permissions):
    monkeypatch.setattr(
        scheduling_endpoint,
        "user_has_permission",
        lambda _user, permission: permission in permissions,
    )


@pytest.mark.integration
class TestWhoMayFillAGatedSeat:
    """Trying a seat must not tell an assigner whether a member is cleared."""

    async def _try(self, db, monkeypatch, d, member, position=GATED):
        shift_id = await _shift(db, d.org, d.m["manager"])
        try:
            await _officer_assigns(
                db,
                monkeypatch,
                d.org,
                shift_id,
                ShiftAssignmentCreate(user_id=uuid.UUID(member), position=position),
                d.m["manager"],
            )
        except HTTPException as refused:
            return refused.detail
        return None

    async def test_an_assigner_is_refused_alike_for_cleared_and_not(
        self, db_session, department, monkeypatch
    ):
        d = department
        await _gate(db_session, d.org, "block")
        _granted(monkeypatch, "scheduling.assign")

        cleared = await self._try(db_session, monkeypatch, d, d.m["cleared"])
        uncleared = await self._try(db_session, monkeypatch, d, d.m["uncleared"])

        assert cleared == uncleared
        assert "Only a scheduling manager" in cleared

    async def test_an_assigner_still_fills_an_ungated_seat(
        self, db_session, department, monkeypatch
    ):
        d = department
        await _gate(db_session, d.org, "block")
        _granted(monkeypatch, "scheduling.assign")

        assert (
            await self._try(db_session, monkeypatch, d, d.m["uncleared"], UNGATED)
            is None
        )

    async def test_a_medical_viewer_fills_it_for_a_cleared_member(
        self, db_session, department, monkeypatch
    ):
        d = department
        await _gate(db_session, d.org, "block")
        _granted(monkeypatch, "scheduling.assign", "medical_screening.view")

        assert await self._try(db_session, monkeypatch, d, d.m["cleared"]) is None

    async def test_under_warn_an_assigner_fills_it(
        self, db_session, department, monkeypatch
    ):
        d = department
        await _gate(db_session, d.org, "warn")
        _granted(monkeypatch, "scheduling.assign")

        assert await self._try(db_session, monkeypatch, d, d.m["uncleared"]) is None


@pytest.mark.integration
class TestTheShiftOfficer:
    """Naming a shift officer seats them without the assignment endpoint."""

    async def _crew_shift(self, db, d, officer=None):
        day = _today() + timedelta(days=3)
        data = {
            "shift_date": day,
            "start_time": datetime(day.year, day.month, day.day, 7, 0),
            "positions": [
                {"position": "officer", "required": True},
                {"position": GATED, "required": True},
            ],
        }
        if officer:
            data["shift_officer_id"] = officer
        return await SchedulingService(db).create_shift(
            uuid.UUID(d.org), data, uuid.UUID(d.m["manager"])
        )

    async def test_an_uncleared_officer_cannot_be_named_on_a_new_shift(
        self, db_session, department
    ):
        d = department
        await _gate(db_session, d.org, "block", seats=("officer",))

        shift, err = await self._crew_shift(db_session, d, d.m["uncleared"])

        assert shift is None
        assert "officer seat" in err.lower()
        assert "medical" not in err.lower()

    async def test_a_cleared_officer_is_seated(self, db_session, department):
        d = department
        await _gate(db_session, d.org, "block", seats=("officer",))

        shift, err = await self._crew_shift(db_session, d, d.m["cleared"])

        assert err is None, err
        row = await _assignment(db_session, shift.id, d.m["cleared"])
        assert row.position == "officer"

    async def test_an_uncleared_officer_cannot_be_named_on_an_edit(
        self, db_session, department
    ):
        d = department
        await _gate(db_session, d.org, "block", seats=("officer",))
        shift, err = await self._crew_shift(db_session, d)
        assert err is None, err

        updated, err = await SchedulingService(db_session).update_shift(
            shift.id, uuid.UUID(d.org), {"shift_officer_id": d.m["uncleared"]}
        )

        # The service rolls the whole change back, so nothing is left to read.
        assert updated is None
        assert "officer seat" in err.lower()

    async def test_the_officer_moved_down_is_checked_for_their_new_seat(
        self, db_session, department
    ):
        d = department
        await _gate(db_session, d.org, "block", seats=(GATED,))
        shift, err = await self._crew_shift(db_session, d)
        assert err is None, err
        shift_id = str(shift.id)
        db_session.add(
            ShiftAssignment(
                organization_id=d.org,
                shift_id=shift_id,
                user_id=d.m["uncleared"],
                position="officer",
                assignment_status="assigned",
                assigned_by=d.m["manager"],
            )
        )
        await db_session.flush()

        updated, err = await SchedulingService(db_session).update_shift(
            shift.id, uuid.UUID(d.org), {"shift_officer_id": d.m["cleared"]}
        )

        assert updated is None
        assert f"{GATED} seat" in err.lower()
        assert "medical" not in err.lower()


@pytest.mark.integration
class TestMovingTheShift:
    """Clearance is graded on the shift's date, so moving it grades again."""

    async def _seated(self, db, d, enforcement):
        await _gate(db, d.org, enforcement)
        shift_id = await _shift(db, d.org, d.m["manager"])
        _, err = await _officer_seats(db, d.org, shift_id, d.m["cleared"])
        assert err is None, err
        return shift_id

    async def _move(self, db, d, shift_id, days):
        return await SchedulingService(db).update_shift(
            uuid.UUID(shift_id),
            uuid.UUID(d.org),
            {"shift_date": _today() + timedelta(days=days)},
        )

    async def test_past_the_members_expiry_is_refused(self, db_session, department):
        d = department
        shift_id = await self._seated(db_session, d, "block")

        # The physical was passed ten days ago and lasts twelve months.
        moved, err = await self._move(db_session, d, shift_id, 400)

        assert moved is None
        assert "Test Member (Firefighter)" in err
        assert "medical" not in err.lower()

    async def test_a_date_they_are_still_cleared_on_is_allowed(
        self, db_session, department
    ):
        d = department
        shift_id = await self._seated(db_session, d, "block")

        moved, err = await self._move(db_session, d, shift_id, 30)

        assert err is None, err
        assert moved is not None

    async def test_a_new_officer_and_date_together_grade_the_seats_that_result(
        self, db_session, department
    ):
        """The outgoing officer moves to an ungated seat, so is not refused."""
        d = department
        await _gate(db_session, d.org, "block", seats=("officer",))
        shift_id = await _shift(
            db_session, d.org, d.m["manager"], seats=("officer", GATED)
        )
        db_session.add(
            ShiftAssignment(
                organization_id=d.org,
                shift_id=shift_id,
                user_id=d.m["uncleared"],
                position="officer",
                assignment_status="assigned",
                assigned_by=d.m["manager"],
            )
        )
        await db_session.flush()

        moved, err = await SchedulingService(db_session).update_shift(
            uuid.UUID(shift_id),
            uuid.UUID(d.org),
            {
                "shift_date": _today() + timedelta(days=30),
                "shift_officer_id": d.m["cleared"],
            },
        )

        assert err is None, err
        assert moved is not None
        assert (await _assignment(db_session, shift_id, d.m["cleared"])).position == (
            "officer"
        )
        assert (
            await _assignment(db_session, shift_id, d.m["uncleared"])
        ).position == GATED

    async def test_warn_moves_it_anyway(self, db_session, department):
        d = department
        shift_id = await self._seated(db_session, d, "warn")

        moved, err = await self._move(db_session, d, shift_id, 400)

        assert err is None, err
        assert moved is not None


@pytest.mark.integration
class TestWhoSeesTheBadges:
    async def test_only_gated_seats_are_reported(self, db_session, department):
        d = department
        await _gate(db_session, d.org, "warn")
        shift_id = await _shift(
            db_session, d.org, d.m["manager"], seats=(GATED, GATED, UNGATED)
        )
        driver = await _add_member(db_session, d.org, "crew")
        for member, position in (
            (d.m["cleared"], GATED),
            (d.m["uncleared"], GATED),
            (driver, UNGATED),
        ):
            _row, err = await _officer_seats(
                db_session, d.org, shift_id, member, position=position
            )
            assert err is None, err

        clearance = await shift_seat_clearance(db_session, d.org, shift_id)

        assert clearance.enforcement == "warn"
        assert {(s.user_id, s.state) for s in clearance.seats} == {
            (d.m["cleared"], "cleared"),
            (d.m["uncleared"], "not_cleared"),
        }

    async def test_nothing_is_reported_while_off(self, db_session, department):
        d = department
        await _gate(db_session, d.org, "off")
        shift_id = await _shift(db_session, d.org, d.m["manager"])
        await _officer_seats(db_session, d.org, shift_id, d.m["uncleared"])

        clearance = await shift_seat_clearance(db_session, d.org, shift_id)
        assert clearance.enforcement == "off"
        assert clearance.seats == []

    async def test_another_departments_shift_is_not_found(self, db_session, department):
        d = department
        await _gate(db_session, d.org, "warn")
        shift_id = await _shift(db_session, d.org, d.m["manager"])
        elsewhere = await _add_org(db_session)
        viewer = SimpleNamespace(
            id=_uid(), organization_id=elsewhere, username="viewer"
        )

        with pytest.raises(HTTPException) as caught:
            await medical_endpoint.get_shift_clearance(
                uuid.UUID(shift_id), db=db_session, current_user=viewer
            )
        assert caught.value.status_code == 404

    async def test_a_read_with_badges_is_audited(self, db_session, department):
        d = department
        await _gate(db_session, d.org, "warn")
        shift_id = await _shift(db_session, d.org, d.m["manager"])
        await _officer_seats(db_session, d.org, shift_id, d.m["uncleared"])
        viewer = await _user(db_session, d.m["manager"])

        response = await medical_endpoint.get_shift_clearance(
            uuid.UUID(shift_id), db=db_session, current_user=viewer
        )

        assert [s.state for s in response.seats] == ["not_cleared"]
        logged = (
            (
                await db_session.execute(
                    select(AuditLog).where(
                        AuditLog.event_type
                        == "medical_screening.shift_clearance_viewed",
                        AuditLog.user_id == d.m["manager"],
                    )
                )
            )
            .scalars()
            .all()
        )
        assert len(logged) == 1
        assert logged[0].event_data["subject_user_ids"] == [d.m["uncleared"]]
