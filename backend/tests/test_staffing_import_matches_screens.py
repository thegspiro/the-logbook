"""The staffing import and the outside-apparatus list do what they say.

Each of these was a place where the screen said one thing and the write did
another: a review undone by an unrelated choice, a unit on full apparatus
management that was never recognised, an event later today written as over,
and hours dropped because a different record had been deleted.
"""

from datetime import date, datetime
from unittest.mock import AsyncMock, patch

import pytest
from sqlalchemy import select

from app.models.apparatus import Apparatus, ApparatusStatus, ApparatusType
from app.models.event import Event
from app.models.external_shift_hours import ExternalAgency
from app.models.training import BasicApparatus, Shift
from app.services import historical_staffing_engine as engine
from app.services import historical_staffing_mapping as m
from app.services import historical_staffing_plan as p
from app.services.external_apparatus_service import ExternalApparatusService
from app.services.historical_staffing_commit import HistoricalStaffingCommitService
from app.services.historical_staffing_service import HistoricalStaffingService
from tests.test_historical_import import _uid
from tests.test_historical_staffing_commit import (
    _hours_entry,
    _seats_on,
    _setup,
    _user,
    _utc,
)


def _joined(day: str, start: str, end: str) -> engine.Joined:
    def _file(kind, text):
        header, *lines = text.splitlines()
        names = header.split(",")
        return engine.FileInput(
            engine.detect_mapping(kind, names),
            [
                (n + 2, dict(zip(names, line.split(","))))
                for n, line in enumerate(lines)
            ],
        )

    return engine.join(
        _file(
            engine.SEATS,
            "EventID,PositionID,Title,VID,Name,MinimumStaffing\n"
            "1,1,Driver,101,Alice Ng,1",
        ),
        _file(
            engine.EVENTS,
            "EventID,eDate,StartTime,EndTime,Location,Activity\n"
            f"1,{day},{start},{end},Station 6,LA106 Day Staff",
        ),
    )


DECIDED = m.Decisions(
    activity_kinds={m.activity_key("LA106 Day Staff"): m.SHIFT},
    seat_titles={"driver": "driver"},
)


@pytest.mark.unit
class TestTheDecisions:
    def test_another_choice_keeps_the_pairings_and_the_reviewed_marks(self):
        decisions = m.Decisions(
            hours_pairs={"seat:1": "attendance-1"}, reviewed=["signup:seat:2"]
        )

        merged = m.merge(
            decisions,
            m.SEAT_TITLES,
            {"driver": "driver"},
            [m.Choice("driver", "Driver")],
            [],
        )

        assert merged.seat_titles == {"driver": "driver"}
        assert merged.hours_pairs == {"seat:1": "attendance-1"}
        assert merged.reviewed == ["signup:seat:2"]


@pytest.mark.unit
class TestWhatIsStillAhead:
    @pytest.mark.parametrize(
        ("start", "end", "now", "upcoming"),
        [
            # Tonight's shift, looked at this morning.
            ("1900", "2300", datetime(2026, 5, 2, 9), True),
            ("0800", "1200", datetime(2026, 5, 2, 13), False),
            # An overnight still running after midnight is not over either.
            ("1900", "0700", datetime(2026, 5, 3, 2), True),
            ("1900", "0700", datetime(2026, 5, 3, 8), False),
            # No times: it could be any time that day.
            ("", "", datetime(2026, 5, 2, 9), True),
            ("", "", datetime(2026, 5, 3, 9), False),
        ],
    )
    def test_an_event_is_past_once_it_has_ended(self, start, end, now, upcoming):
        joined = _joined("2026-05-02", start, end)

        plan = p.build_plan(joined, DECIDED, {}, [], now, include_unstaffed=False)
        summary = engine.summarize(joined, now)

        assert [e.upcoming for e in plan.events] == [upcoming]
        assert summary["events"]["upcoming"] == int(upcoming)

    def test_attendance_at_an_event_still_to_come_is_not_a_check_in(self):
        joined = _joined("2026-05-02", "0800", "1200")
        decisions = m.Decisions(
            activity_kinds={m.activity_key("LA106 Day Staff"): m.EVENT},
            event_titles={"driver": m.ATTENDANCE},
        )

        def _counts(now):
            counts = p.build_plan(
                joined, decisions, {}, [], now, include_unstaffed=False
            ).counts()
            return counts["check_ins"], counts["rsvps"]

        assert _counts(datetime(2026, 5, 1, 9)) == (0, 1)
        assert _counts(datetime(2026, 5, 3, 9)) == (1, 0)


@pytest.mark.unit
class TestFindingTheUnit:
    def test_every_record_of_the_named_unit_is_found(self):
        units = [("full", "A106"), ("basic", "A106"), ("other", "A106E")]
        assert p.unit_ids_of("A106 Friday", units) == ["full", "basic"]


async def _on_full_management(db_session, org) -> str:
    """The same department with its ladder kept under apparatus management."""
    basic = (
        await db_session.execute(
            select(BasicApparatus).where(BasicApparatus.organization_id == org)
        )
    ).scalar_one()
    await db_session.delete(basic)
    kind = ApparatusType(id=_uid(), organization_id=org, name="Ladder", code="LAD")
    status = ApparatusStatus(id=_uid(), organization_id=org, name="In", code="in")
    db_session.add_all([kind, status])
    await db_session.flush()
    unit = Apparatus(
        id=_uid(),
        organization_id=org,
        unit_number="LA106",
        name="Ladder 106",
        apparatus_type_id=kind.id,
        status_id=status.id,
    )
    db_session.add(unit)
    await db_session.commit()
    return unit.id


@pytest.mark.integration
class TestAUnitUnderApparatusManagement:
    async def test_the_roster_names_it_on_the_shift(self, db_session):
        org, admin, import_id = await _setup(db_session)
        unit_id = await _on_full_management(db_session, org)

        _, _, names = await HistoricalStaffingService(db_session).vocabulary(org)
        await HistoricalStaffingCommitService(db_session).commit(org, import_id, admin)

        assert "LA106" in names
        shift = (
            await db_session.execute(
                select(Shift).where(
                    Shift.organization_id == org,
                    Shift.shift_date == date(2016, 5, 2),
                )
            )
        ).scalar_one()
        assert shift.apparatus_id == unit_id


@pytest.mark.integration
class TestSomethingDeletedSince:
    async def test_a_deleted_shift_does_not_drop_a_seat_paired_with_hours(
        self, db_session
    ):
        org, admin, import_id = await _setup(db_session)
        service = HistoricalStaffingCommitService(db_session)
        # The unfilled technician is the seat first written after the delete.
        await service.commit(org, import_id, admin)
        roster = (
            await db_session.execute(
                select(Shift).where(
                    Shift.organization_id == org, Shift.shift_date == date(2016, 5, 2)
                )
            )
        ).scalar_one()
        await db_session.delete(roster)
        await db_session.commit()
        hours = await _hours_entry(db_session, org, admin, _utc(2, 12), _utc(2, 22))
        await service.assign_unfilled(org, import_id, {"4": admin})

        counts = await service.commit(org, import_id, admin)

        assert counts["shifts_deleted_since"] == 1
        assert counts["seats_matched_to_hours"] == 1
        assert await _seats_on(db_session, hours.id) == {admin: "firefighter"}

    async def test_a_deleted_event_does_not_drop_a_seat_paired_with_hours(
        self, db_session
    ):
        org, admin, import_id = await _setup(db_session)
        bob = await _user(db_session, org, "102")
        service = HistoricalStaffingCommitService(db_session)
        await service.commit(org, import_id, admin)
        party = (
            await db_session.execute(
                select(Event).where(
                    Event.organization_id == org, Event.title == "Birthday Party"
                )
            )
        ).scalar_one()
        await db_session.delete(party)
        await db_session.commit()
        await _hours_entry(db_session, org, bob, _utc(7, 14), _utc(7, 17))

        counts = await service.commit(org, import_id, admin)

        assert counts["events_deleted_since"] == 1
        assert counts["seats_matched_to_hours"] == 1


@pytest.mark.integration
class TestTheUnfilledSeats:
    async def test_only_seats_on_the_list_count_as_assigned(self, db_session):
        org, admin, import_id = await _setup(db_session)
        service = HistoricalStaffingCommitService(db_session)
        await service.assign_unfilled(org, import_id, {"4": admin})
        await HistoricalStaffingService(db_session).update_decisions(
            org, import_id, m.SEAT_TITLES, {"technician": m.TITLE_SKIP}
        )

        view = await service.unfilled_view(org, import_id)

        assert (view["total"], view["assigned"]) == (0, 0)


@pytest.mark.integration
class TestOutsideApparatus:
    async def test_a_name_taken_a_moment_earlier_is_refused_in_words(self, db_session):
        org, _, _ = await _setup(db_session, decided=False)
        service = ExternalApparatusService(db_session)
        agency = await service.create_agency(org, {"name": "Township"})
        agency_id = agency.id
        await service.create_apparatus(org, agency_id, {"name": "Engine 42"})

        # Both officers' checks ran before either saved.
        with (
            patch.object(service, "_assert_agency_name_free", AsyncMock()),
            patch.object(service, "_assert_apparatus_name_free", AsyncMock()),
        ):
            with pytest.raises(ValueError, match='"Township" is already'):
                await service.create_agency(org, {"name": "Township"})
            with pytest.raises(ValueError, match='"Engine 42" is already'):
                await service.create_apparatus(org, agency_id, {"name": "Engine 42"})

        names = (
            await db_session.execute(
                select(ExternalAgency.name).where(ExternalAgency.organization_id == org)
            )
        ).scalars()
        assert list(names) == ["Township"]
