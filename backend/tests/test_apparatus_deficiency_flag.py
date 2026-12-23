"""A passing check clears a truck's deficiency only when nothing is open (EC2-20).

A truck can carry several checklists. The EMS check passing says nothing about
what the driver's check found, so the flag stands until every checklist's
latest check is clean, which is the fleet board's rule. An unfinished check
counts only when it found a fault.
"""

import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

import pytest
from sqlalchemy import select

from app.models.apparatus import ApparatusType, EquipmentCheckTemplate
from app.models.training import (
    Shift,
    ShiftEquipmentCheck,
    ShiftEquipmentCheckItem,
    ShiftTemplate,
    ShiftTemplateEquipmentCheck,
)
from app.services.equipment_check_service import EquipmentCheckService
from app.services.equipment_readiness_service import EquipmentReadinessService
from tests.clock_support import reread_each_test
from tests.test_apparatus_operator_current_member import _apparatus, _org

pytestmark = [pytest.mark.integration]


def _clock() -> dict[str, Any]:
    return {"NOW": datetime.now(timezone.utc)}


(NOW,) = _clock().values()
_reread_clock = reread_each_test(__name__, _clock)


async def _checklist(db_session, org, name, **overrides):
    template = EquipmentCheckTemplate(
        **{
            "id": str(uuid.uuid4()),
            "organization_id": org.id,
            "name": name,
            "check_timing": "start_of_shift",
            "is_active": True,
            **overrides,
        }
    )
    db_session.add(template)
    await db_session.flush()
    return template


async def _check(
    db_session,
    org,
    truck,
    template,
    item_status,
    hours_ago,
    overall=None,
    shift=None,
):
    check = ShiftEquipmentCheck(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        template_id=template.id,
        apparatus_id=truck.id,
        shift_id=shift.id if shift else None,
        check_timing="start_of_shift",
        checked_at=NOW - timedelta(hours=hours_ago),
        overall_status=overall or ("fail" if item_status == "fail" else "pass"),
        failed_items=1 if item_status == "fail" else 0,
    )
    db_session.add(check)
    await db_session.flush()
    db_session.add(
        ShiftEquipmentCheckItem(
            id=str(uuid.uuid4()),
            check_id=check.id,
            compartment_name="Cab",
            item_name="Radio",
            status=item_status,
        )
    )
    await db_session.flush()


async def _shift(db_session, org, truck, days_ago=0, **overrides):
    day = NOW.date() - timedelta(days=days_ago)
    shift = Shift(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        apparatus_id=truck.id,
        shift_date=day,
        start_time=datetime(day.year, day.month, day.day, 12, tzinfo=timezone.utc),
        **overrides,
    )
    db_session.add(shift)
    await db_session.flush()
    return shift


class TestTheFlag:
    async def test_another_checklist_passing_leaves_it_up(self, db_session):
        org = await _org(db_session)
        truck = await _apparatus(db_session, org)
        driver = await _checklist(db_session, org, "Driver")
        ems = await _checklist(db_session, org, "EMS")
        service = EquipmentCheckService(db_session)

        await _check(db_session, org, truck, driver, "fail", hours_ago=30)
        await service._update_apparatus_deficiency(truck.id, org.id, "fail")
        since = truck.deficiency_since
        await _check(db_session, org, truck, ems, "pass", hours_ago=2)
        await service._update_apparatus_deficiency(truck.id, org.id, "pass")

        assert truck.has_deficiency is True
        assert truck.deficiency_since == since

    async def test_the_failing_checklist_passing_clears_it(self, db_session):
        org = await _org(db_session)
        truck = await _apparatus(db_session, org)
        driver = await _checklist(db_session, org, "Driver")
        service = EquipmentCheckService(db_session)

        await _check(db_session, org, truck, driver, "fail", hours_ago=30)
        await service._update_apparatus_deficiency(truck.id, org.id, "fail")
        await _check(db_session, org, truck, driver, "pass", hours_ago=2)
        await service._update_apparatus_deficiency(truck.id, org.id, "pass")

        assert truck.has_deficiency is False
        assert truck.deficiency_since is None


class TestWhatCountsAsOpen:
    async def _open(self, db_session, org, truck):
        return await EquipmentReadinessService(db_session).has_open_findings(
            org.id, truck.id
        )

    async def test_an_unfinished_check_does_not_hide_a_finding(self, db_session):
        org = await _org(db_session)
        truck = await _apparatus(db_session, org)
        driver = await _checklist(db_session, org, "Driver")
        await _check(db_session, org, truck, driver, "fail", hours_ago=30)
        await _check(
            db_session, org, truck, driver, "pass", hours_ago=1, overall="incomplete"
        )

        assert await self._open(db_session, org, truck) is True

    async def test_a_fault_in_an_unfinished_check_is_open(self, db_session):
        """Filing it raised the flag (EC2-19), so another checklist passing
        must not take the flag down."""
        org = await _org(db_session)
        truck = await _apparatus(db_session, org)
        driver = await _checklist(db_session, org, "Driver")
        ems = await _checklist(db_session, org, "EMS")
        await _check(
            db_session, org, truck, driver, "fail", hours_ago=3, overall="incomplete"
        )
        await _check(db_session, org, truck, ems, "pass", hours_ago=1)

        assert await self._open(db_session, org, truck) is True

    async def test_a_withdrawn_checklist_holds_nothing_open(self, db_session):
        org = await _org(db_session)
        truck = await _apparatus(db_session, org)
        retired = await _checklist(db_session, org, "Old", is_active=False)
        await _check(db_session, org, truck, retired, "fail", hours_ago=30)

        assert await self._open(db_session, org, truck) is False

    async def test_another_trucks_finding_is_not_this_ones(self, db_session):
        org = await _org(db_session)
        truck, other = (
            await _apparatus(db_session, org),
            await _apparatus(db_session, org),
        )
        shared = await _checklist(db_session, org, "Shared")
        await _check(db_session, org, other, shared, "fail", hours_ago=30)

        assert await self._open(db_session, org, truck) is False

    async def _type_default(self, db_session, org, truck):
        code = await db_session.scalar(
            select(ApparatusType.code).where(
                ApparatusType.id == truck.apparatus_type_id
            )
        )
        return await _checklist(db_session, org, "Type default", apparatus_type=code)

    async def test_a_default_this_truck_has_replaced_holds_nothing_open(
        self, db_session
    ):
        org = await _org(db_session)
        truck = await _apparatus(db_session, org)
        default = await self._type_default(db_session, org, truck)
        before = await _shift(db_session, org, truck, days_ago=2)
        await _check(db_session, org, truck, default, "fail", 48, shift=before)
        assert await self._open(db_session, org, truck) is True

        own = await _checklist(db_session, org, "Its own", apparatus_id=truck.id)
        now = await _shift(db_session, org, truck)
        await _check(db_session, org, truck, own, "pass", 1, shift=now)

        assert await self._open(db_session, org, truck) is False

    async def test_a_checklist_its_shift_names_still_counts(self, db_session):
        org = await _org(db_session)
        truck = await _apparatus(db_session, org)
        default = await self._type_default(db_session, org, truck)
        await _checklist(db_session, org, "Its own", apparatus_id=truck.id)
        template = ShiftTemplate(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            name="Day",
            start_time_of_day="07:00",
            end_time_of_day="19:00",
            duration_hours=12,
        )
        db_session.add(template)
        await db_session.flush()
        db_session.add(
            ShiftTemplateEquipmentCheck(
                id=str(uuid.uuid4()),
                organization_id=org.id,
                shift_template_id=template.id,
                equipment_check_template_id=default.id,
            )
        )
        shift = await _shift(db_session, org, truck, template_id=template.id)
        await _check(db_session, org, truck, default, "fail", 1, shift=shift)

        assert await self._open(db_session, org, truck) is True

    async def test_the_later_of_a_shift_check_and_one_on_demand_decides(
        self, db_session
    ):
        """A duty date is the department's day and a check on demand has only a
        UTC time, which in the evening is already tomorrow's date."""
        org = await _org(db_session)
        truck = await _apparatus(db_session, org)
        default = await self._type_default(db_session, org, truck)
        yesterday = await _shift(db_session, org, truck, days_ago=1)
        await _check(db_session, org, truck, default, "fail", hours_ago=2)
        await _check(db_session, org, truck, default, "pass", 1, shift=yesterday)

        assert await self._open(db_session, org, truck) is False
