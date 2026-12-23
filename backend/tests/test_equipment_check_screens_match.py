"""What the equipment-check screens say, against what is stored.

Each class is one screen that disagreed with its data, found in the full
review of 2026-12-23.
"""

import uuid
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch
from zoneinfo import ZoneInfo

import pytest

from app.api.v1.endpoints.equipment_check import (
    clone_compartment,
    export_csv,
    get_my_checklists,
)
from app.models.apparatus import (
    Apparatus,
    ApparatusStatus,
    ApparatusType,
    CheckItemDeployedLot,
    CheckTemplateCompartment,
    CheckTemplateItem,
    EquipmentCheckTemplate,
)
from app.models.training import (
    Shift,
    ShiftAssignment,
    ShiftEquipmentCheck,
    ShiftEquipmentCheckItem,
)
from app.models.user import Organization, User, UserStatus
from app.schemas.equipment_check import (
    CheckItemHistory,
    CheckTemplateCompartmentClone,
    ComplianceReportResponse,
    ItemTrendResponse,
)
from app.services.equipment_check_service import EquipmentCheckService
from app.services.equipment_readiness_service import EquipmentReadinessService

pytestmark = [pytest.mark.integration]

CLERK = "app.api.v1.endpoints.equipment_check"


def _uid() -> str:
    return str(uuid.uuid4())


async def _member(db, org, name: str) -> User:
    user = User(
        id=_uid(),
        organization_id=org.id,
        username=f"m-{_uid()[:8]}",
        first_name=name,
        last_name="Hill",
        email=f"{_uid()[:8]}@example.com",
        password_hash="hashed",
        status=UserStatus.ACTIVE,
    )
    db.add(user)
    await db.flush()
    return user


async def _department(db, timezone_name: str = "UTC") -> SimpleNamespace:
    org = Organization(
        id=_uid(),
        name="Screens FD",
        slug=f"screens-{_uid()[:8]}",
        timezone=timezone_name,
    )
    db.add(org)
    await db.flush()
    kind = ApparatusType(
        id=_uid(), organization_id=org.id, name="Engine", code=f"E{_uid()[:6]}"
    )
    state = ApparatusStatus(
        id=_uid(),
        organization_id=org.id,
        name="In Service",
        code=f"S{_uid()[:6]}",
        is_available=True,
    )
    db.add_all([kind, state])
    await db.flush()
    engine = Apparatus(
        id=_uid(),
        organization_id=org.id,
        unit_number="E1",
        apparatus_type_id=kind.id,
        status_id=state.id,
    )
    db.add(engine)
    await db.flush()
    template = EquipmentCheckTemplate(
        id=_uid(),
        organization_id=org.id,
        apparatus_id=engine.id,
        name="Engine Daily",
        check_timing="start_of_shift",
        is_active=True,
        created_at=datetime(2025, 1, 1, tzinfo=timezone.utc),
    )
    db.add(template)
    await db.flush()
    cabinet = CheckTemplateCompartment(
        id=_uid(), template_id=template.id, name="Cabinet", sort_order=0
    )
    db.add(cabinet)
    await db.flush()
    bottle = CheckTemplateItem(
        id=_uid(), compartment_id=cabinet.id, name="SCBA bottle", check_type="function"
    )
    db.add(bottle)
    await db.flush()
    return SimpleNamespace(
        org=org,
        engine=engine,
        template=template,
        cabinet=cabinet,
        bottle=bottle,
        member=await _member(db, org, "Ryan"),
    )


async def _shift(db, dept, start: datetime, end: datetime) -> Shift:
    shift = Shift(
        id=_uid(),
        organization_id=dept.org.id,
        shift_date=start.date(),
        start_time=start,
        end_time=end,
        apparatus_id=dept.engine.id,
    )
    db.add(shift)
    await db.flush()
    return shift


async def _check(
    db,
    dept,
    *,
    shift: Shift | None = None,
    overall: str = "pass",
    item_status: str = "pass",
    item_name: str = "SCBA bottle",
    at: datetime | None = None,
    by: User | None = None,
) -> ShiftEquipmentCheck:
    check = ShiftEquipmentCheck(
        id=_uid(),
        organization_id=dept.org.id,
        shift_id=shift.id if shift else None,
        template_id=dept.template.id,
        apparatus_id=dept.engine.id,
        checked_by=(by or dept.member).id,
        checked_at=at or datetime.now(timezone.utc),
        check_timing="start_of_shift",
        check_context="shift_based" if shift else "standalone",
        overall_status=overall,
        total_items=1,
        completed_items=0 if overall == "incomplete" else 1,
        failed_items=1 if item_status in ("fail", "out_of_service") else 0,
    )
    db.add(check)
    await db.flush()
    db.add(
        ShiftEquipmentCheckItem(
            id=_uid(),
            check_id=check.id,
            template_item_id=dept.bottle.id,
            compartment_name="Cabinet",
            item_name=item_name,
            check_type="function",
            status=item_status,
        )
    )
    await db.flush()
    return check


class TestItemHistory:
    """A check done outside a shift has no shift to name."""

    async def test_a_standalone_check_can_be_read_back(self, db_session):
        dept = await _department(db_session)
        await _check(db_session, dept)
        service = EquipmentCheckService(db_session)

        rows = await service.get_item_check_history(dept.bottle.id, dept.org.id)
        trend = await service.get_item_trends(dept.org.id, dept.bottle.id)

        assert [CheckItemHistory(**row).shift_id for row in rows] == [None]
        history = ItemTrendResponse(**trend).history
        assert [entry.shift_id for entry in history] == [None]


class TestMyHistoryDates:
    async def test_an_evening_check_belongs_to_the_departments_day(self, db_session):
        dept = await _department(db_session, "America/New_York")
        # 9:30 PM on the 10th in New York, already the 11th in UTC.
        evening = datetime(2026, 11, 11, 2, 30, tzinfo=timezone.utc)
        check = await _check(db_session, dept, at=evening)
        service = EquipmentCheckService(db_session)

        async def on(day: date) -> list[str]:
            found = await service.get_my_checklist_history(
                dept.member.id, dept.org.id, start_date=day, end_date=day
            )
            return [c.id for c in found]

        assert await on(date(2026, 11, 10)) == [check.id]
        assert await on(date(2026, 11, 11)) == []


class TestShiftChecks:
    async def test_a_filed_check_stays_when_its_checklist_is_being_edited(
        self, db_session
    ):
        dept = await _department(db_session)
        now = datetime.now(timezone.utc)
        shift = await _shift(
            db_session, dept, now - timedelta(days=3), now - timedelta(days=2)
        )
        await _check(db_session, dept, shift=shift)
        dept.template.is_active = False
        await db_session.flush()

        summaries = await EquipmentCheckService(db_session).get_shift_check_status(
            shift.id, dept.org.id
        )

        assert [(s["template_name"], s["overall_status"]) for s in summaries] == [
            ("Engine Daily", "pass")
        ]


class TestFleetBoard:
    async def _missed(self, db_session, ends_in: timedelta) -> int:
        dept = await _department(db_session)
        now = datetime.now(timezone.utc)
        shift = await _shift(db_session, dept, now - timedelta(days=1), now + ends_in)
        counts = await EquipmentReadinessService(db_session).expected_checks_between(
            dept.org.id, shift.shift_date, now.date(), today=now.date()
        )
        return counts[dept.engine.id]["missed"]

    async def test_an_overnight_crew_still_on_duty_has_not_missed_its_check(
        self, db_session
    ):
        assert await self._missed(db_session, timedelta(hours=2)) == 0

    async def test_once_the_shift_ends_it_has(self, db_session):
        assert await self._missed(db_session, timedelta(hours=-2)) == 1


class TestComplianceReport:
    async def _report(self, db_session, dept) -> ComplianceReportResponse:
        data = await EquipmentCheckService(db_session).get_compliance_report(
            dept.org.id
        )
        return ComplianceReportResponse(**data)

    async def test_an_unfinished_check_does_not_lower_the_pass_rate(self, db_session):
        dept = await _department(db_session)
        await _check(db_session, dept)
        await _check(db_session, dept, overall="incomplete", item_status="not_checked")

        report = await self._report(db_session, dept)

        assert report.total_checks == 2
        assert report.pass_rate == 100.0

    async def test_a_range_with_nothing_finished_has_no_rate(self, db_session):
        dept = await _department(db_session)

        assert (await self._report(db_session, dept)).pass_rate is None

    async def test_a_retired_rig_is_listed_only_while_it_was_working(self, db_session):
        dept = await _department(db_session)
        dept.engine.is_archived = True
        await db_session.flush()
        assert (await self._report(db_session, dept)).apparatus == []

        await _check(db_session, dept)

        listed = (await self._report(db_session, dept)).apparatus
        assert [a.apparatus_name for a in listed] == ["E1"]


class TestFailureExport:
    async def test_it_holds_what_the_screen_was_filtered_to_in_words(self, db_session):
        dept = await _department(db_session)
        await _check(db_session, dept, overall="fail", item_status="out_of_service")
        await _check(
            db_session, dept, overall="fail", item_status="fail", item_name="Hose"
        )

        with patch(f"{CLERK}._audit_equipment_export", AsyncMock()):
            response = await export_csv(
                report_type="failures",
                date_from=None,
                date_to=None,
                apparatus_id=None,
                item_name="scba",
                template_item_id=None,
                db=db_session,
                current_user=dept.member,
            )
        text = "".join([part async for part in response.body_iterator])

        assert "SCBA bottle" in text
        assert "Hose" not in text
        assert "Function,Out of service" in text


class TestDuplicateLocation:
    async def test_the_locations_inside_it_are_copied_too(self, db_session):
        dept = await _department(db_session)
        bag = CheckTemplateCompartment(
            id=_uid(),
            template_id=dept.template.id,
            parent_compartment_id=dept.cabinet.id,
            name="Drug bag",
        )
        db_session.add(bag)
        await db_session.flush()
        pouch = CheckTemplateCompartment(
            id=_uid(),
            template_id=dept.template.id,
            parent_compartment_id=bag.id,
            name="Pouch",
        )
        db_session.add(pouch)
        await db_session.flush()
        db_session.add(
            CheckTemplateItem(id=_uid(), compartment_id=pouch.id, name="Narcan")
        )
        await db_session.flush()

        copy = await clone_compartment(
            dept.cabinet.id,
            CheckTemplateCompartmentClone(sort_order=1),
            db=db_session,
            current_user=dept.member,
        )

        assert copy.name == "Cabinet (copy)"
        new_bag, new_pouch = copy.nested
        assert (new_bag.name, new_bag.parent_compartment_id) == ("Drug bag", copy.id)
        assert (new_pouch.name, new_pouch.parent_compartment_id) == (
            "Pouch",
            new_bag.id,
        )
        assert [i.name for i in new_pouch.items] == ["Narcan"]


class TestExpiryLine:
    async def test_a_pass_is_judged_by_the_soonest_lot_aboard(self, db_session):
        """The date the form shows, not one left on the line by an older unit."""
        dept = await _department(db_session)
        today = datetime.now(ZoneInfo("UTC")).date()
        dept.bottle.check_type = "expiry"
        dept.bottle.has_expiration = True
        dept.bottle.expiration_date = today - timedelta(days=5)
        db_session.add(
            CheckItemDeployedLot(
                id=_uid(),
                organization_id=dept.org.id,
                template_item_id=dept.bottle.id,
                quantity=1,
                expiration_date=today + timedelta(days=90),
            )
        )
        await db_session.flush()
        # The listener on lots may settle the line's own date; put it back.
        dept.bottle.expiration_date = today - timedelta(days=5)
        await db_session.flush()

        check = await EquipmentCheckService(db_session).submit_standalone_check(
            dept.org.id,
            dept.member.id,
            {
                "template_id": dept.template.id,
                "items": [{"template_item_id": dept.bottle.id, "status": "pass"}],
            },
        )

        assert check.overall_status == "pass"


class TestMyChecklists:
    async def test_a_check_another_member_started_is_not_offered(self, db_session):
        """Finishing it is refused, so the card says who started it instead."""
        dept = await _department(db_session)
        crewmate = await _member(db_session, dept.org, "Dana")
        now = datetime.now(timezone.utc)
        shift = await _shift(db_session, dept, now, now + timedelta(hours=12))
        for user in (dept.member, crewmate):
            db_session.add(
                ShiftAssignment(
                    id=_uid(),
                    organization_id=dept.org.id,
                    shift_id=shift.id,
                    user_id=user.id,
                    assignment_status="assigned",
                )
            )
        await _check(
            db_session,
            dept,
            shift=shift,
            overall="incomplete",
            item_status="not_checked",
        )

        async def card(user: User, permissions: set[str]) -> tuple:
            with patch(f"{CLERK}._collect_user_permissions", return_value=permissions):
                (entry,) = await get_my_checklists(db=db_session, current_user=user)
            return entry["canContinue"], entry["startedByName"]

        assert await card(dept.member, set()) == (True, None)
        assert await card(crewmate, set()) == (False, dept.member.display_name)
        assert await card(crewmate, {"inventory.check_manage"}) == (True, None)
