"""Adding an apparatus takes over from its record on the setup list.

First-time setup keeps its own short vehicle list. A template built on it, and
every shift made from that template, went on naming the setup record after the
same vehicle was added to the Apparatus module, so its seating, status and
driving rules were never read (owner decision, 2027-01-01).
"""

import uuid
from datetime import date, datetime, timedelta, timezone

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy import event, select

from app.api.dependencies import get_current_user
from app.api.v1.endpoints import apparatus as apparatus_endpoint
from app.core.database import get_db
from app.models.apparatus import (
    Apparatus,
    ApparatusStatus,
    ApparatusType,
    CheckItemDeployedLot,
    CheckItemTruckStock,
    CheckTemplateCompartment,
    CheckTemplateItem,
    EquipmentCheckTemplate,
)
from app.models.audit import AuditLog
from app.models.training import (
    BasicApparatus,
    Shift,
    ShiftEquipmentCheck,
    ShiftPreWorkSession,
    ShiftTemplate,
    StandingShiftClaim,
    TrainingModuleConfig,
)
from app.models.user import Organization, User
from app.schemas.apparatus import ApparatusCreate, ApparatusUpdate
from app.services import apparatus_service as apparatus_service_module
from app.services.apparatus_service import ApparatusService
from app.services.equipment_occasion_service import is_recorded
from app.services.scheduling_service import SchedulingService
from app.utils.org_timezone import resolve_org_today
from tests.test_finance_budget_owners import _position, _user

pytestmark = [pytest.mark.integration]

SEATS = [
    {"position": "officer", "required": True},
    {"position": "driver", "required": True},
    {"position": "ems", "required": True},
    {"position": "ems", "required": False},
]


class Dept:
    def __init__(self, db, org_id, user_id, type_id, status_id):
        self.db = db
        self.org_id = org_id
        self.user_id = user_id
        self.type_id = type_id
        self.status_id = status_id

    async def add(self, row):
        self.db.add(row)
        await self.db.flush()
        return str(row.id)

    async def setup_record(self, unit="A106E", **extra) -> str:
        return await self.add(
            BasicApparatus(
                id=str(uuid.uuid4()),
                organization_id=self.org_id,
                unit_number=unit,
                name=f"Ambulance {unit}",
                apparatus_type="ambulance",
                min_staffing=3,
                positions=SEATS,
                **extra,
            )
        )

    async def shift(self, apparatus_id, starts_in: timedelta, **extra) -> str:
        start = datetime.now(timezone.utc) + starts_in
        times = {"shift_date": start.date(), "end_time": start + timedelta(hours=12)}
        return await self.add(
            Shift(
                id=str(uuid.uuid4()),
                organization_id=self.org_id,
                start_time=start,
                apparatus_id=apparatus_id,
                **(times | extra),
            )
        )

    async def template(self, apparatus_id, **extra) -> str:
        return await self.add(
            ShiftTemplate(
                id=str(uuid.uuid4()),
                organization_id=self.org_id,
                name="Dayside",
                start_time_of_day="07:00",
                end_time_of_day="19:00",
                duration_hours=12,
                apparatus_id=apparatus_id,
                **extra,
            )
        )

    async def create(self, unit="A106E", **extra):
        service = ApparatusService(self.db)
        created = await service.create_apparatus(
            ApparatusCreate(
                unit_number=unit,
                apparatus_type_id=self.type_id,
                status_id=extra.pop("status_id", self.status_id),
                **extra,
            ),
            self.org_id,
            self.user_id,
        )
        return str(created.id), service.setup_switch

    async def checklist_item(self) -> str:
        checklist = await self.add(
            EquipmentCheckTemplate(
                id=str(uuid.uuid4()),
                organization_id=self.org_id,
                name="Ambulance check",
                apparatus_type="ambulance",
                check_timing="start_of_shift",
            )
        )
        bag = await self.add(
            CheckTemplateCompartment(
                id=str(uuid.uuid4()), template_id=checklist, name="Airway bag"
            )
        )
        return await self.add(
            CheckTemplateItem(
                id=str(uuid.uuid4()),
                compartment_id=bag,
                name="OPA",
                check_type="quantity",
            )
        )

    async def stock(self, item_id, apparatus_id, **extra) -> str:
        return await self.add(
            CheckItemTruckStock(
                id=str(uuid.uuid4()),
                organization_id=self.org_id,
                template_item_id=item_id,
                apparatus_id=apparatus_id,
                **extra,
            )
        )

    async def save_again(self, apparatus_id):
        service = ApparatusService(self.db)
        await service.update_apparatus(
            apparatus_id, ApparatusUpdate(name="Ambulance"), self.org_id, self.user_id
        )
        return service.setup_switch

    async def read(self, model, row_id):
        return (
            await self.db.execute(
                select(model)
                .where(model.id == row_id)
                .execution_options(populate_existing=True)
            )
        ).scalar_one()


async def _dept(db) -> Dept:
    org = Organization(
        id=str(uuid.uuid4()), name="Switch VFD", slug=f"sw-{uuid.uuid4().hex[:8]}"
    )
    db.add(org)
    await db.flush()
    suffix = uuid.uuid4().hex[:8]
    user = User(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        username=f"actor-{suffix}",
        email=f"actor-{suffix}@example.org",
    )
    kind = ApparatusType(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        name="Ambulance",
        code=f"AMB{suffix[:4]}",
    )
    status = ApparatusStatus(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        name="In Service",
        code=f"IS{suffix[:4]}",
    )
    db.add_all([user, kind, status])
    await db.flush()
    return Dept(db, org.id, user.id, kind.id, status.id)


@pytest.fixture
async def dept(db_session) -> Dept:
    return await _dept(db_session)


async def test_templates_and_upcoming_shifts_move_and_the_setup_record_retires(dept):
    setup = await dept.setup_record()
    template = await dept.template(setup, positions=SEATS, min_staffing=4)
    upcoming = await dept.shift(setup, timedelta(days=2), positions=SEATS)

    apparatus_id, switched = await dept.create()

    assert (await dept.read(ShiftTemplate, template)).apparatus_id == apparatus_id
    assert (await dept.read(Shift, upcoming)).apparatus_id == apparatus_id
    assert (await dept.read(BasicApparatus, setup)).is_active is False
    assert (switched.templates, switched.shifts) == (1, 1)


async def test_a_shift_that_has_ended_keeps_the_record_it_ran_on(dept):
    setup = await dept.setup_record()
    past = await dept.shift(setup, timedelta(days=-9))

    await dept.create()

    assert (await dept.read(Shift, past)).apparatus_id == setup


async def test_a_shift_under_way_goes_with_the_truck_and_its_stock(dept):
    """Its crew would otherwise find the truck uncounted mid-shift. A check on
    a setup record stores no apparatus, so its part-filed one is named too."""
    setup = await dept.setup_record()
    under_way = await dept.shift(setup, timedelta(hours=-1))
    past = await dept.shift(setup, timedelta(days=-9))
    filed = {
        shift: await dept.add(
            ShiftEquipmentCheck(
                id=str(uuid.uuid4()),
                organization_id=dept.org_id,
                shift_id=shift,
                check_timing="start_of_shift",
                overall_status="incomplete",
            )
        )
        for shift in (under_way, past)
    }

    apparatus_id, _ = await dept.create()

    assert (await dept.read(Shift, under_way)).apparatus_id == apparatus_id
    check = await dept.read(ShiftEquipmentCheck, filed[under_way])
    assert check.apparatus_id == apparatus_id
    assert (await dept.read(ShiftEquipmentCheck, filed[past])).apparatus_id is None


async def test_a_shift_with_no_end_time_runs_until_the_departments_day_does(dept):
    setup = await dept.setup_record()
    today = await resolve_org_today(dept.db, dept.org_id)
    open_ended = {
        day: await dept.shift(
            setup, timedelta(minutes=-5), end_time=None, shift_date=day
        )
        for day in (today, today - timedelta(days=1))
    }

    apparatus_id, _ = await dept.create()

    now_on = {
        day: (await dept.read(Shift, shift)).apparatus_id
        for day, shift in open_ended.items()
    }
    assert now_on == {today: apparatus_id, today - timedelta(days=1): setup}


async def test_checklists_recorded_for_the_truck_stay_recorded(dept):
    """A marker naming the old record reads as a shift moved to another truck,
    and its checklists would be worked out again."""
    setup = await dept.setup_record()
    recorded = await dept.shift(setup, timedelta(hours=-1), checks_recorded_for=setup)
    not_yet = await dept.shift(setup, timedelta(hours=5))

    await dept.create()

    assert is_recorded(await dept.read(Shift, recorded))
    assert (await dept.read(Shift, not_yet)).checks_recorded_for is None


async def test_rows_are_locked_before_they_are_chosen(dept, db_session):
    """A scheduler reassigning a shift during the save must not be undone."""
    await dept.setup_record()
    connection = (await db_session.connection()).sync_connection
    seen: list[str] = []

    def record(conn, cursor, statement, *args):
        seen.append(" ".join(statement.split()))

    event.listen(connection, "before_cursor_execute", record)
    try:
        await dept.create()
    finally:
        event.remove(connection, "before_cursor_execute", record)

    for table in ("shifts", "shift_templates", "standing_shift_claims"):
        reads = [
            q for q in seen if f"FROM {table} " in q and f"{table}.apparatus_id IN" in q
        ]
        assert reads, table
        assert all("FOR UPDATE" in q for q in reads), table


async def test_the_last_crews_pass_down_reaches_the_first_shift_after(dept):
    setup = await dept.setup_record()
    other = await dept.setup_record(unit="E2")
    await dept.shift(
        setup, timedelta(hours=-30), pass_down_notes="Stretcher latch sticks"
    )
    await dept.shift(other, timedelta(hours=-20), pass_down_notes="Low on foam")
    upcoming = await dept.shift(setup, timedelta(hours=2))

    await dept.create()

    left = await SchedulingService(dept.db).get_previous_pass_down(
        upcoming, dept.org_id
    )
    assert left["pass_down_notes"] == "Stretcher latch sticks"


async def test_a_shift_leaning_on_the_setup_record_keeps_its_seats_and_minimum(dept):
    setup = await dept.setup_record()
    shift_id = await dept.shift(setup, timedelta(days=2))
    template_id = await dept.template(setup)

    await dept.create()

    shift = await dept.read(Shift, shift_id)
    template = await dept.read(ShiftTemplate, template_id)
    assert shift.min_staffing == 3
    for row in (shift, template):
        seats = [{k: p[k] for k in ("position", "required")} for p in row.positions]
        assert seats == SEATS


async def test_a_standing_shift_and_prep_work_follow_the_vehicle(dept):
    setup = await dept.setup_record()
    shift = await dept.shift(setup, timedelta(hours=3))
    claim = await dept.add(
        StandingShiftClaim(
            id=str(uuid.uuid4()),
            organization_id=dept.org_id,
            user_id=dept.user_id,
            weekday=0,
            position="ems",
            apparatus_id=setup,
            start_date=date(2026, 1, 1),
            end_date=date(2099, 1, 1),
        )
    )
    prep = await dept.add(
        ShiftPreWorkSession(
            id=str(uuid.uuid4()),
            organization_id=dept.org_id,
            user_id=dept.user_id,
            shift_id=shift,
            apparatus_id=setup,
            started_at=datetime.now(timezone.utc),
        )
    )

    apparatus_id, _ = await dept.create()

    assert (await dept.read(StandingShiftClaim, claim)).apparatus_id == apparatus_id
    assert (await dept.read(ShiftPreWorkSession, prep)).apparatus_id == apparatus_id


async def test_the_unit_number_matches_whatever_its_case_or_spacing(dept):
    setup = await dept.setup_record(unit="a106e ")
    template = await dept.template(setup)

    apparatus_id, _ = await dept.create(unit="A106E")

    assert (await dept.read(ShiftTemplate, template)).apparatus_id == apparatus_id


async def test_another_vehicle_is_left_alone(dept):
    setup = await dept.setup_record(unit="E7")
    template = await dept.template(setup)

    _, switched = await dept.create(unit="A106E")

    assert (await dept.read(ShiftTemplate, template)).apparatus_id == setup
    assert (await dept.read(BasicApparatus, setup)).is_active is True
    assert switched is None


async def test_another_department_is_left_alone(dept, db_session):
    other = await _dept(db_session)
    setup = await other.setup_record()
    shift = await other.shift(setup, timedelta(days=2))

    await dept.create()

    assert (await other.read(Shift, shift)).apparatus_id == setup
    assert (await other.read(BasicApparatus, setup)).is_active is True


async def test_saving_an_apparatus_that_was_already_there_switches_too(dept):
    """A department holding both records since before this existed."""
    apparatus_id, _ = await dept.create()
    setup = await dept.setup_record()
    shift = await dept.shift(setup, timedelta(days=2))

    service = ApparatusService(dept.db)
    await service.update_apparatus(
        apparatus_id, ApparatusUpdate(seating_capacity=4), dept.org_id, dept.user_id
    )

    assert (await dept.read(Shift, shift)).apparatus_id == apparatus_id
    assert service.setup_switch.shifts == 1


async def test_saving_it_again_changes_nothing_more(dept):
    await dept.setup_record()
    apparatus_id, _ = await dept.create()

    service = ApparatusService(dept.db)
    await service.update_apparatus(
        apparatus_id, ApparatusUpdate(seating_capacity=4), dept.org_id, dept.user_id
    )

    assert service.setup_switch is None


async def test_saving_it_again_collects_a_shift_made_from_a_form_left_open(dept):
    setup = await dept.setup_record()
    apparatus_id, _ = await dept.create()
    late = await dept.shift(setup, timedelta(days=2))

    service = ApparatusService(dept.db)
    await service.update_apparatus(
        apparatus_id, ApparatusUpdate(name="Ambulance"), dept.org_id, dept.user_id
    )

    assert (await dept.read(Shift, late)).apparatus_id == apparatus_id
    assert service.setup_switch.shifts == 1


async def test_what_was_counted_on_the_truck_goes_with_it(dept):
    setup = await dept.setup_record()
    item = await dept.checklist_item()
    stock = await dept.stock(item, setup, quantity_on_truck=6, lots_recorded=True)
    lot = await dept.add(
        CheckItemDeployedLot(
            id=str(uuid.uuid4()),
            organization_id=dept.org_id,
            template_item_id=item,
            truck_stock_id=stock,
            lot_number="L-1",
            quantity=6,
        )
    )

    apparatus_id, _ = await dept.create()

    moved = await dept.read(CheckItemTruckStock, stock)
    assert (moved.apparatus_id, moved.quantity_on_truck) == (apparatus_id, 6)
    assert (await dept.read(CheckItemDeployedLot, lot)).truck_stock_id == stock


async def test_a_count_replaces_a_blank_one_but_not_a_newer_count(dept):
    """Opening a check writes blank rows, so a row alone is not a count."""
    apparatus_id, _ = await dept.create()
    setup = await dept.setup_record()
    blank_item = await dept.checklist_item()
    counted_item = await dept.checklist_item()
    await dept.stock(blank_item, apparatus_id)
    counted = await dept.stock(counted_item, apparatus_id, quantity_on_truck=2)
    for item in (blank_item, counted_item):
        await dept.stock(item, setup, quantity_on_truck=6)

    await dept.save_again(apparatus_id)

    rows = (
        await dept.db.execute(
            select(
                CheckItemTruckStock.template_item_id,
                CheckItemTruckStock.quantity_on_truck,
            ).where(CheckItemTruckStock.apparatus_id == apparatus_id)
        )
    ).all()
    assert dict(map(tuple, rows)) == {blank_item: 6, counted_item: 2}
    assert (await dept.read(CheckItemTruckStock, counted)).quantity_on_truck == 2
    assert await dept.save_again(apparatus_id) is None


async def test_two_setup_records_for_one_truck_do_not_collide(dept):
    item = await dept.checklist_item()
    for quantity in (4, 5):
        setup = await dept.setup_record()
        await dept.stock(item, setup, quantity_on_truck=quantity)

    apparatus_id, _ = await dept.create()

    moved = await dept.db.scalars(
        select(CheckItemTruckStock.quantity_on_truck).where(
            CheckItemTruckStock.apparatus_id == apparatus_id
        )
    )
    assert len(moved.all()) == 1


async def test_the_past_shift_entry_list_offers_the_new_record(dept):
    setup = await dept.setup_record()
    config = await dept.add(
        TrainingModuleConfig(
            id=str(uuid.uuid4()),
            organization_id=dept.org_id,
            manual_entry_apparatus_ids=["other", setup],
        )
    )

    apparatus_id, _ = await dept.create()

    row = await dept.read(TrainingModuleConfig, config)
    assert row.manual_entry_apparatus_ids == ["other", apparatus_id]


async def test_an_archived_apparatus_takes_nothing_over(dept):
    apparatus_id, _ = await dept.create()
    (await dept.read(Apparatus, apparatus_id)).is_archived = True
    setup = await dept.setup_record()
    shift = await dept.shift(setup, timedelta(days=2))

    await ApparatusService(dept.db).update_apparatus(
        apparatus_id, ApparatusUpdate(name="Retired"), dept.org_id, dept.user_id
    )

    assert (await dept.read(Shift, shift)).apparatus_id == setup


async def test_the_switch_is_audited(dept):
    setup = await dept.setup_record()
    await dept.shift(setup, timedelta(days=2))

    apparatus_id, _ = await dept.create()

    rows = (
        await dept.db.execute(
            select(AuditLog).where(
                AuditLog.event_type == "apparatus_setup_record_switched"
            )
        )
    ).scalars()
    found = [r.event_data for r in rows if r.event_data["apparatus_id"] == apparatus_id]
    assert found == [
        {
            "apparatus_id": apparatus_id,
            "setup_record_ids": [setup],
            "templates": 0,
            "shifts": 1,
            "standing_shifts": 0,
            "stock_positions": 0,
        }
    ]


async def test_schedulers_hear_when_the_shifts_land_on_a_rig_out_of_service(
    dept, monkeypatch
):
    told = []

    async def notice(db, organization_id, apparatus, status):
        told.append((apparatus.unit_number, status.name))
        return 1

    monkeypatch.setattr(
        apparatus_service_module, "notify_schedulers_rig_unavailable", notice
    )
    down = ApparatusStatus(
        id=str(uuid.uuid4()),
        organization_id=dept.org_id,
        name="In the Shop",
        code=f"SH{uuid.uuid4().hex[:4]}",
        is_available=False,
    )
    down_id = await dept.add(down)
    setup = await dept.setup_record()
    await dept.shift(setup, timedelta(hours=6))

    await dept.create(status_id=down_id)

    assert told == [("A106E", "In the Shop")]


async def test_the_save_answers_with_what_moved(dept):
    """The form says so, rather than changing the schedule silently."""
    position = await _position(
        dept.db, dept.org_id, "Fleet", ["apparatus.view", "apparatus.manage"]
    )
    user = await _user(dept.db, dept.org_id, "fleet", [position])
    app = FastAPI()
    app.include_router(apparatus_endpoint.router, prefix="/apparatus")
    app.dependency_overrides[get_current_user] = lambda: user
    app.dependency_overrides[get_db] = lambda: dept.db
    setup = await dept.setup_record()
    await dept.shift(setup, timedelta(days=2))

    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://test"
    ) as client:
        created = await client.post(
            "/apparatus",
            json={
                "unitNumber": "A106E",
                "apparatusTypeId": dept.type_id,
                "statusId": dept.status_id,
            },
        )
        saved = await client.patch(
            f"/apparatus/{created.json()['id']}", json={"seatingCapacity": 4}
        )

    assert created.status_code == 201, created.text
    assert created.json()["setupSwitch"] == {
        "templates": 0,
        "shifts": 1,
        "standingShifts": 0,
    }
    assert saved.status_code == 200, saved.text
    assert saved.json()["setupSwitch"] is None
