"""EC2-22: a past shift is judged against the checklist that applied to it."""

import uuid
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
from sqlalchemy import select, text

from app.models.apparatus import (
    Apparatus,
    ApparatusStatus,
    ApparatusType,
    EquipmentCheckTemplate,
)
from app.models.equipment_check_occasion import EquipmentCheckOccasion
from app.models.training import Shift, ShiftEquipmentCheck
from app.models.user import Organization, User
from app.services.equipment_check_service import EquipmentCheckService
from app.services.equipment_occasion_service import (
    EquipmentOccasionService,
    OwedChecklist,
    settle,
)
from app.services.equipment_readiness_service import EquipmentReadinessService


def _owed(template_id, source, revision=1):
    return OwedChecklist(
        id=template_id,
        name=template_id,
        check_timing="start_of_shift",
        revision=revision,
        source=source,
    )


@pytest.mark.unit
class TestSettle:
    def test_an_unpublished_checklist_stays_owed(self):
        recorded = [_owed("own", "apparatus")]
        # While the truck's own checklist is being edited, the type-wide one is
        # the only one published. The crew was offered the truck's own.
        live = [_owed("shared", "apparatus_type")]
        assert settle(recorded, live, set()) == recorded

    def test_a_trucks_own_checklist_replaces_the_shared_one(self):
        recorded = [_owed("shared", "apparatus_type")]
        live = [_owed("own", "apparatus")]
        assert settle(recorded, live, set()) == live

    def test_a_filed_check_is_kept(self):
        recorded = [_owed("shared", "apparatus_type")]
        live = [_owed("own", "apparatus")]
        assert settle(recorded, live, {"shared"}) == recorded + live

    def test_the_latest_published_revision_is_owed(self):
        assert settle(
            [_owed("own", "apparatus", 1)], [_owed("own", "apparatus", 2)], set()
        ) == [_owed("own", "apparatus", 2)]


@pytest.fixture
async def fleet(db_session):
    db = db_session
    org = Organization(name="Occasion FD", slug=f"occ-{uuid.uuid4().hex[:8]}")
    db.add(org)
    await db.flush()
    member = User(
        organization_id=org.id,
        username=f"crew-{org.id[:8]}",
        email=f"crew-{org.id[:8]}@example.org",
        first_name="Casey",
        last_name="Crew",
    )
    kind = ApparatusType(organization_id=org.id, name="Engine", code="engine")
    in_service = ApparatusStatus(
        organization_id=org.id, name="In Service", code="in_service", is_available=True
    )
    db.add_all([member, kind, in_service])
    await db.flush()
    trucks = [
        Apparatus(
            organization_id=org.id,
            unit_number=unit,
            apparatus_type_id=kind.id,
            status_id=in_service.id,
        )
        for unit in ("E1", "E2")
    ]
    db.add_all(trucks)
    await db.flush()
    long_ago = datetime.now(timezone.utc) - timedelta(days=90)
    checklist = EquipmentCheckTemplate(
        organization_id=org.id,
        name="Engine 1 Daily",
        check_timing="start_of_shift",
        apparatus_id=trucks[0].id,
        is_active=True,
        created_at=long_ago,
    )
    shared = EquipmentCheckTemplate(
        organization_id=org.id,
        name="Any Engine",
        check_timing="start_of_shift",
        apparatus_type="engine",
        is_active=True,
        created_at=long_ago,
    )
    db.add_all([checklist, shared])
    await db.flush()
    return SimpleNamespace(
        org=org, member=member, trucks=trucks, checklist=checklist, shared=shared
    )


async def _shift(db, fleet, truck=0, hours_ago=30, length=12):
    start = datetime.now(timezone.utc) - timedelta(hours=hours_ago)
    shift = Shift(
        organization_id=fleet.org.id,
        shift_date=start.date(),
        start_time=start,
        end_time=start + timedelta(hours=length),
        apparatus_id=fleet.trucks[truck].id,
    )
    db.add(shift)
    await db.flush()
    return shift


async def _file(db, fleet, shift, template, status="pass"):
    check = ShiftEquipmentCheck(
        organization_id=fleet.org.id,
        shift_id=shift.id,
        template_id=template.id,
        template_revision=template.content_revision,
        checked_by=fleet.member.id,
        check_timing="start_of_shift",
        overall_status=status,
        total_items=1,
        completed_items=1,
        checked_at=shift.start_time,
    )
    db.add(check)
    await db.flush()
    return check


async def _log(db, fleet):
    log = await EquipmentReadinessService(db).get_check_log(str(fleet.org.id))
    return sorted((e["template_name"], e["status"]) for e in log["entries"])


@pytest.mark.integration
class TestPastShiftsKeepTheirChecklist:
    async def test_an_edit_does_not_erase_a_missed_check(self, db_session, fleet):
        await _shift(db_session, fleet)
        before = await _log(db_session, fleet)
        assert before == [("Engine 1 Daily", "missed")]

        # Editing content unpublishes the checklist until it is published again.
        await EquipmentCheckService(db_session)._advance_content_revision(
            str(fleet.checklist.id)
        )
        await db_session.flush()
        await db_session.refresh(fleet.checklist)
        assert fleet.checklist.is_active is False

        # It read [("Any Engine", "missed")]: the shared checklist this truck's
        # crew was never offered.
        assert await _log(db_session, fleet) == before

    async def test_unpublishing_does_not_erase_a_failed_check(self, db_session, fleet):
        shift = await _shift(db_session, fleet)
        await _file(db_session, fleet, shift, fleet.checklist, status="fail")
        before = await _log(db_session, fleet)
        await EquipmentCheckService(db_session).update_template(
            str(fleet.checklist.id), str(fleet.org.id), {"is_active": False}
        )
        assert await _log(db_session, fleet) == before

    async def test_a_deleted_checklist_keeps_its_checks(self, db_session, fleet):
        done = await _shift(db_session, fleet, hours_ago=30)
        # Deleting a checklist records shifts dated up to EDIT_LOOKBACK_DAYS (two)
        # before the department's today, and 48 hours or more can be a third date.
        await _shift(db_session, fleet, hours_ago=44)
        await _file(db_session, fleet, done, fleet.checklist)
        before = await _log(db_session, fleet)
        assert [status for _, status in before] == ["missed", "passed"]
        await EquipmentCheckService(db_session).delete_template(
            str(fleet.checklist.id), str(fleet.org.id)
        )
        db_session.expire_all()
        await db_session.refresh(fleet.org)
        assert await _log(db_session, fleet) == before

    async def test_a_checklist_published_later_is_not_owed(self, db_session, fleet):
        await _shift(db_session, fleet, truck=1)
        service = EquipmentOccasionService(db_session)
        assert await service.record(str(fleet.org.id)) == 1
        db_session.add(
            EquipmentCheckTemplate(
                organization_id=fleet.org.id,
                name="Engine 2 Daily",
                check_timing="start_of_shift",
                apparatus_id=fleet.trucks[1].id,
                is_active=True,
                created_at=datetime.now(timezone.utc) - timedelta(days=60),
            )
        )
        await db_session.flush()
        assert await _log(db_session, fleet) == [("Any Engine", "missed")]

    async def test_a_filed_check_reports_the_revision_answered(self, db_session, fleet):
        shift = await _shift(db_session, fleet)
        await _file(db_session, fleet, shift, fleet.checklist)
        answered = fleet.checklist.content_revision
        await EquipmentCheckService(db_session)._advance_content_revision(
            str(fleet.checklist.id)
        )
        await db_session.flush()
        log = await EquipmentReadinessService(db_session).get_check_log(
            str(fleet.org.id)
        )
        assert [e["template_revision"] for e in log["entries"]] == [answered]


@pytest.mark.integration
class TestAShiftMovedToAnotherTruck:
    async def test_the_log_names_the_truck_that_was_checked(self, db_session, fleet):
        checked, moved_to = fleet.trucks
        shift = await _shift(db_session, fleet)
        check = await _file(db_session, fleet, shift, fleet.shared, status="fail")
        check.apparatus_id = checked.id
        shift.apparatus_id = moved_to.id
        await db_session.flush()

        log = await EquipmentReadinessService(db_session).get_check_log(
            str(fleet.org.id)
        )

        entry = next(e for e in log["entries"] if e["check_id"] == check.id)
        assert entry["apparatus_id"] == moved_to.id
        assert entry["checked_apparatus_id"] == checked.id


@pytest.mark.integration
class TestRecording:
    async def _rows(self, db, shift):
        return list(
            await db.scalars(
                select(EquipmentCheckOccasion.template_name).where(
                    EquipmentCheckOccasion.shift_id == shift.id
                )
            )
        )

    async def test_running_twice_records_once(self, db_session, fleet):
        shift = await _shift(db_session, fleet)
        service = EquipmentOccasionService(db_session)
        assert await service.record(str(fleet.org.id)) == 1
        assert await service.record(str(fleet.org.id)) == 0
        assert await self._rows(db_session, shift) == ["Engine 1 Daily"]

    async def test_recording_is_not_an_edit_to_the_shift(self, db_session, fleet):
        shift = await _shift(db_session, fleet)
        await db_session.execute(
            text("UPDATE shifts SET updated_at = '2026-01-02 03:04:05' WHERE id = :i"),
            {"i": shift.id},
        )
        await EquipmentOccasionService(db_session).record(str(fleet.org.id))
        await db_session.refresh(shift)
        assert shift.checks_recorded_for == fleet.trucks[0].id
        assert shift.updated_at.replace(tzinfo=None) == datetime(2026, 1, 2, 3, 4, 5)

    async def test_a_shift_not_started_is_left_alone(self, db_session, fleet):
        shift = await _shift(db_session, fleet, hours_ago=-5)
        assert await EquipmentOccasionService(db_session).record(str(fleet.org.id)) == 0
        assert await self._rows(db_session, shift) == []

    async def test_moving_the_shift_to_another_truck_records_it_again(
        self, db_session, fleet
    ):
        shift = await _shift(db_session, fleet)
        service = EquipmentOccasionService(db_session)
        await service.record(str(fleet.org.id))
        await db_session.refresh(shift)
        shift.apparatus_id = fleet.trucks[1].id
        await db_session.flush()
        assert await service.record(str(fleet.org.id)) == 1
        assert await self._rows(db_session, shift) == ["Any Engine"]

    async def _publish(self, db, fleet):
        """Publish an end-of-shift checklist for Engine 1, as the builder does."""
        checks = EquipmentCheckService(db)
        bag = await checks.create_template(
            str(fleet.org.id),
            str(fleet.member.id),
            {
                "name": "Drug Bag",
                "check_timing": "end_of_shift",
                "apparatus_id": fleet.trucks[0].id,
                "is_active": False,
                "compartments": [
                    {
                        "name": "Bag",
                        "items": [{"name": "Seal", "check_type": "pass_fail"}],
                    }
                ],
            },
        )
        await checks.update_template(
            str(bag.id), str(fleet.org.id), {"is_active": True}
        )
        return bag

    async def test_publishing_records_the_shift_under_way(self, db_session, fleet):
        """The shift can end before the next scheduled run, which leaves a
        finished shift as it was recorded."""
        shift = await _shift(db_session, fleet, hours_ago=2)
        await EquipmentOccasionService(db_session).record(str(fleet.org.id))
        await self._publish(db_session, fleet)
        assert sorted(await self._rows(db_session, shift)) == [
            "Drug Bag",
            "Engine 1 Daily",
        ]

    async def test_publishing_adds_nothing_to_a_finished_shift(self, db_session, fleet):
        # Not recorded yet when the checklist is published.
        shift = await _shift(db_session, fleet, hours_ago=13)
        await self._publish(db_session, fleet)
        assert await self._rows(db_session, shift) == ["Engine 1 Daily"]

    async def test_a_checklist_created_as_published_is_recorded(
        self, db_session, fleet
    ):
        shift = await _shift(db_session, fleet, hours_ago=2)
        await EquipmentOccasionService(db_session).record(str(fleet.org.id))
        await EquipmentCheckService(db_session).create_template(
            str(fleet.org.id),
            str(fleet.member.id),
            {
                "name": "Drug Bag",
                "check_timing": "end_of_shift",
                "apparatus_id": fleet.trucks[0].id,
                "is_active": True,
                "compartments": [
                    {
                        "name": "Bag",
                        "items": [{"name": "Seal", "check_type": "pass_fail"}],
                    }
                ],
            },
        )
        assert "Drug Bag" in await self._rows(db_session, shift)

    async def test_a_checklist_published_mid_shift_is_added(self, db_session, fleet):
        shift = await _shift(db_session, fleet, hours_ago=2)
        service = EquipmentOccasionService(db_session)
        await service.record(str(fleet.org.id))
        db_session.add(
            EquipmentCheckTemplate(
                organization_id=fleet.org.id,
                name="Drug Bag",
                check_timing="end_of_shift",
                apparatus_id=fleet.trucks[0].id,
                is_active=True,
            )
        )
        await db_session.flush()
        assert await service.record(str(fleet.org.id)) == 1
        assert sorted(await self._rows(db_session, shift)) == [
            "Drug Bag",
            "Engine 1 Daily",
        ]
