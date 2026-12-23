"""A member's own physicals: book the appointment, mark it done (owner, 2026-12-07).

A member sets or moves their own appointment for a requirement that applies
to them, and marks it done. Done counts toward compliance at once, marked
self-recorded. When the department names an admin-hours category on its
physicals page, the member may claim the time spent as a pending admin-hours
entry that says "Department physical" and nothing about the screening.
"""

import json
import uuid
from datetime import date, datetime, time, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock
from zoneinfo import ZoneInfo

import pytest
from fastapi import HTTPException
from sqlalchemy import func, select, text

from app.api.v1.endpoints import medical_screening as ep
from app.models.admin_hours import (
    AdminHoursCategory,
    AdminHoursEntry,
    AdminHoursEntryMethod,
    AdminHoursEntryStatus,
)
from app.models.audit import AuditLog
from app.models.medical_screening import (
    ScreeningInfoPage,
    ScreeningRecord,
    ScreeningRequirement,
    ScreeningStatus,
    ScreeningType,
)
from app.schemas.medical_screening import (
    MyAppointmentSet,
    MyScreeningComplete,
    ScreeningInfoPageUpdate,
)
from app.services.medical_screening_service import MedicalScreeningService
from app.services.screening_info_page_service import ScreeningInfoPageService
from app.services.screening_schedule_notice_service import NoticeOutcome
from app.services.screening_self_service import (
    HOURS_DESCRIPTION,
    ScreeningSelfService,
)

pytestmark = pytest.mark.integration


def _uid() -> str:
    return str(uuid.uuid4())


def _today() -> date:
    # The test departments keep UTC, so this is the department's today. Read
    # as each test runs, never at import (pitfall #40).
    return datetime.now(timezone.utc).date()


async def _org(db) -> str:
    org_id = _uid()
    settings = {"modules": {"medical_screening": True, "_user_configured": True}}
    await db.execute(
        text(
            "INSERT INTO organizations "
            "(id, name, organization_type, slug, timezone, settings) "
            "VALUES (:id, 'Dept', 'fire_department', :slug, 'UTC', :settings)"
        ),
        {"id": org_id, "slug": f"ss-{org_id[:8]}", "settings": json.dumps(settings)},
    )
    return org_id


async def _member(db, org_id) -> str:
    member_id = _uid()
    await db.execute(
        text(
            "INSERT INTO users (id, organization_id, username, first_name, "
            "last_name, email, password_hash, status) "
            "VALUES (:id, :org, :un, 'Jordan', 'Avery', :em, 'x', 'active')"
        ),
        {
            "id": member_id,
            "org": org_id,
            "un": f"m-{member_id[:8]}",
            "em": f"m-{member_id[:8]}@test.com",
        },
    )
    return member_id


async def _requirement(db, org_id, name="Annual Physical", roles=None):
    requirement = ScreeningRequirement(
        id=_uid(),
        organization_id=org_id,
        name=name,
        screening_type=ScreeningType.PHYSICAL_EXAM,
        frequency_months=12,
        applies_to_roles=roles,
    )
    db.add(requirement)
    await db.flush()
    return requirement


async def _category(db, org_id, active=True) -> AdminHoursCategory:
    category = AdminHoursCategory(
        id=_uid(), organization_id=org_id, name="Medical appointments", is_active=active
    )
    db.add(category)
    await db.flush()
    return category


async def _scene(db, with_category=False, category_active=True):
    org_id = await _org(db)
    member_id = await _member(db, org_id)
    requirement = await _requirement(db, org_id)
    category = None
    if with_category:
        category = await _category(db, org_id, active=category_active)
        db.add(
            ScreeningInfoPage(
                id=_uid(), organization_id=org_id, admin_hours_category_id=category.id
            )
        )
    await db.flush()
    return SimpleNamespace(
        org_id=org_id,
        member_id=member_id,
        requirement_id=requirement.id,
        category_id=category.id if category else None,
        service=ScreeningSelfService(db),
    )


def _caller(scene):
    return SimpleNamespace(
        id=scene.member_id,
        organization_id=scene.org_id,
        username="member",
        positions=[],
        roles=[],
        rank=None,
    )


async def _records(db, scene):
    rows = await db.execute(
        select(ScreeningRecord).where(
            ScreeningRecord.organization_id == scene.org_id,
            ScreeningRecord.user_id == scene.member_id,
        )
    )
    return list(rows.scalars().all())


async def _hours(db, scene):
    rows = await db.execute(
        select(AdminHoursEntry).where(AdminHoursEntry.user_id == scene.member_id)
    )
    return list(rows.scalars().all())


def _yesterday_hours():
    """A one-hour visit yesterday, in UTC: always in the past."""
    start = datetime.combine(
        _today() - timedelta(days=1), time(9, 0), tzinfo=timezone.utc
    )
    return start, start + timedelta(hours=1)


class TestTheMembersList:
    async def test_lists_their_requirements_and_booked_appointment(self, db_session):
        scene = await _scene(db_session)
        on = _today() + timedelta(days=7)
        await scene.service.set_appointment(
            scene.org_id, scene.member_id, scene.requirement_id, on, time(9, 30)
        )

        mine = await scene.service.list_mine(scene.org_id, scene.member_id)

        assert [i.requirement_name for i in mine.items] == ["Annual Physical"]
        item = mine.items[0]
        assert item.is_compliant is False
        assert item.appointment is not None
        assert (item.appointment.scheduled_date, item.appointment.scheduled_time) == (
            on,
            time(9, 30),
        )
        assert mine.claims_admin_hours is False

    async def test_a_requirement_for_a_position_they_do_not_hold_is_not_listed(
        self, db_session
    ):
        scene = await _scene(db_session)
        await _requirement(db_session, scene.org_id, "Captain's Physical", ["captain"])

        mine = await scene.service.list_mine(scene.org_id, scene.member_id)

        assert [i.requirement_name for i in mine.items] == ["Annual Physical"]

    async def test_hours_are_offered_only_with_an_active_category(self, db_session):
        on = await _scene(db_session, with_category=True)
        off = await _scene(db_session, with_category=True, category_active=False)

        assert (await on.service.list_mine(on.org_id, on.member_id)).claims_admin_hours
        assert not (
            await off.service.list_mine(off.org_id, off.member_id)
        ).claims_admin_hours


class TestBookingTheirOwnAppointment:
    async def test_books_a_scheduled_record_they_recorded(self, db_session):
        scene = await _scene(db_session)
        on = _today() + timedelta(days=3)

        saved = await scene.service.set_appointment(
            scene.org_id, scene.member_id, scene.requirement_id, on, None
        )

        assert saved.before is None
        [record] = await _records(db_session, scene)
        assert record.status == ScreeningStatus.SCHEDULED
        assert str(record.requirement_id) == scene.requirement_id
        assert record.screening_type == ScreeningType.PHYSICAL_EXAM
        assert record.scheduled_date == on
        assert record.self_recorded is True

    async def test_a_second_booking_moves_the_first(self, db_session):
        scene = await _scene(db_session)
        first = _today() + timedelta(days=3)
        moved = _today() + timedelta(days=10)
        await scene.service.set_appointment(
            scene.org_id, scene.member_id, scene.requirement_id, first, None
        )

        saved = await scene.service.set_appointment(
            scene.org_id, scene.member_id, scene.requirement_id, moved, time(14, 0)
        )

        [record] = await _records(db_session, scene)
        assert (record.scheduled_date, record.scheduled_time) == (moved, time(14, 0))
        assert saved.before is not None
        assert saved.before.scheduled_date == first

    async def test_moves_an_appointment_an_officer_booked(self, db_session):
        scene = await _scene(db_session)
        booked = ScreeningRecord(
            id=_uid(),
            organization_id=scene.org_id,
            requirement_id=scene.requirement_id,
            user_id=scene.member_id,
            screening_type=ScreeningType.PHYSICAL_EXAM,
            status=ScreeningStatus.SCHEDULED,
            scheduled_date=_today() + timedelta(days=2),
        )
        db_session.add(booked)
        await db_session.flush()
        moved = _today() + timedelta(days=5)

        await scene.service.set_appointment(
            scene.org_id, scene.member_id, scene.requirement_id, moved, None
        )

        [record] = await _records(db_session, scene)
        assert record.id == booked.id
        assert record.scheduled_date == moved

    async def test_a_date_already_past_is_refused(self, db_session):
        scene = await _scene(db_session)

        with pytest.raises(ValueError, match="mark it done"):
            await scene.service.set_appointment(
                scene.org_id,
                scene.member_id,
                scene.requirement_id,
                _today() - timedelta(days=1),
                None,
            )
        assert await _records(db_session, scene) == []

    async def test_another_departments_requirement_is_not_found(self, db_session):
        scene = await _scene(db_session)
        other_org = await _org(db_session)
        foreign = await _requirement(db_session, other_org)

        with pytest.raises(LookupError):
            await scene.service.set_appointment(
                scene.org_id, scene.member_id, foreign.id, _today(), None
            )

    async def test_a_requirement_that_does_not_apply_is_not_found(self, db_session):
        scene = await _scene(db_session)
        captains = await _requirement(
            db_session, scene.org_id, "Captain's Physical", ["captain"]
        )

        with pytest.raises(LookupError):
            await scene.service.set_appointment(
                scene.org_id, scene.member_id, captains.id, _today(), None
            )


class TestTheAppointmentEndpoint:
    async def test_emails_the_confirmation_by_default(self, db_session, monkeypatch):
        scene = await _scene(db_session)
        notify = AsyncMock()
        monkeypatch.setattr(ep.ScreeningScheduleNotices, "notify", notify)

        await ep.set_my_appointment(
            scene.requirement_id,
            MyAppointmentSet(scheduled_date=_today() + timedelta(days=4)),
            db=db_session,
            current_user=_caller(scene),
        )

        notify.assert_awaited_once()
        record, before = notify.await_args.args
        assert record.user_id == scene.member_id
        assert before is None

    @pytest.mark.parametrize(
        ("outcome", "sent"),
        [
            (NoticeOutcome.SENT, True),
            (NoticeOutcome.ALREADY_SENT, True),
            (NoticeOutcome.SWITCHED_OFF, False),
            (NoticeOutcome.OPTED_OUT, False),
            (NoticeOutcome.FAILED, False),
        ],
    )
    async def test_says_whether_the_confirmation_went_out(
        self, db_session, monkeypatch, outcome, sent
    ):
        scene = await _scene(db_session)
        monkeypatch.setattr(
            ep.ScreeningScheduleNotices, "notify", AsyncMock(return_value=outcome)
        )

        mine = await ep.set_my_appointment(
            scene.requirement_id,
            MyAppointmentSet(scheduled_date=_today() + timedelta(days=4)),
            db=db_session,
            current_user=_caller(scene),
        )

        assert mine.confirmation_sent is sent

    async def test_sends_nothing_when_asked_not_to(self, db_session, monkeypatch):
        scene = await _scene(db_session)
        notify = AsyncMock()
        monkeypatch.setattr(ep.ScreeningScheduleNotices, "notify", notify)

        await ep.set_my_appointment(
            scene.requirement_id,
            MyAppointmentSet(scheduled_date=_today() + timedelta(days=4), notify=False),
            db=db_session,
            current_user=_caller(scene),
        )

        notify.assert_not_awaited()

    async def test_is_audited_without_the_screening_type(self, db_session, monkeypatch):
        scene = await _scene(db_session)
        monkeypatch.setattr(ep.ScreeningScheduleNotices, "notify", AsyncMock())

        await ep.set_my_appointment(
            scene.requirement_id,
            MyAppointmentSet(scheduled_date=_today() + timedelta(days=4)),
            db=db_session,
            current_user=_caller(scene),
        )

        log = (
            (
                await db_session.execute(
                    select(AuditLog)
                    .where(AuditLog.user_id == scene.member_id)
                    .order_by(AuditLog.id.desc())
                )
            )
            .scalars()
            .first()
        )
        assert log.event_type == "medical_screening.record_created"
        assert log.event_data["self_service"] == "appointment"
        assert "screening_type" not in log.event_data

    async def test_an_unknown_requirement_is_a_404(self, db_session):
        scene = await _scene(db_session)

        with pytest.raises(HTTPException) as caught:
            await ep.set_my_appointment(
                _uid(),
                MyAppointmentSet(scheduled_date=_today()),
                db=db_session,
                current_user=_caller(scene),
            )
        assert caught.value.status_code == 404


class TestMarkingItDone:
    async def test_completes_the_booked_appointment(self, db_session):
        scene = await _scene(db_session)
        await scene.service.set_appointment(
            scene.org_id, scene.member_id, scene.requirement_id, _today(), None
        )

        done = await scene.service.mark_done(
            scene.org_id, scene.member_id, scene.requirement_id, _today()
        )

        assert done.created is False
        [record] = await _records(db_session, scene)
        assert record.status == ScreeningStatus.PENDING_REVIEW
        assert record.completed_date == _today()
        assert record.self_recorded is True

    @pytest.mark.parametrize(
        ("cleared_days_ago", "compliant"), [(300, True), (None, False)]
    )
    async def test_it_waits_on_the_doctor(
        self, db_session, cleared_days_ago, compliant
    ):
        """Owner decision 2026-12-22: done, but not an answer. It keeps an
        earlier clearance going and never stands in for a first one."""
        scene = await _scene(db_session)
        if cleared_days_ago is not None:
            db_session.add(
                ScreeningRecord(
                    id=_uid(),
                    organization_id=scene.org_id,
                    requirement_id=scene.requirement_id,
                    user_id=scene.member_id,
                    screening_type=ScreeningType.PHYSICAL_EXAM,
                    status=ScreeningStatus.PASSED,
                    completed_date=_today() - timedelta(days=cleared_days_ago),
                    expiration_date=_today() + timedelta(days=5),
                )
            )
            await db_session.flush()

        await scene.service.mark_done(
            scene.org_id, scene.member_id, scene.requirement_id, _today()
        )

        summary = await MedicalScreeningService(db_session).get_compliance_status(
            scene.org_id, user_id=scene.member_id
        )
        assert summary.is_fully_compliant is compliant
        assert summary.items[0].awaiting_result_since == _today()

    async def test_with_nothing_booked_it_files_a_waiting_record(self, db_session):
        scene = await _scene(db_session)

        done = await scene.service.mark_done(
            scene.org_id,
            scene.member_id,
            scene.requirement_id,
            _today() - timedelta(days=2),
        )

        assert done.created is True
        [record] = await _records(db_session, scene)
        assert record.status == ScreeningStatus.PENDING_REVIEW
        assert str(record.requirement_id) == scene.requirement_id

    async def test_a_visit_before_the_booking_leaves_the_booking_open(self, db_session):
        """A walk-in before the booked date is a visit of its own.

        Completing the later booking instead would drop it from the page and
        from the day-before reminder.
        """
        scene = await _scene(db_session)
        booked_for = _today() + timedelta(days=8)
        saved = await scene.service.set_appointment(
            scene.org_id, scene.member_id, scene.requirement_id, booked_for, None
        )

        done = await scene.service.mark_done(
            scene.org_id, scene.member_id, scene.requirement_id, _today()
        )

        assert done.created is True
        assert done.record.id != saved.record.id
        by_id = {r.id: r for r in await _records(db_session, scene)}
        assert by_id[saved.record.id].status == ScreeningStatus.SCHEDULED
        assert by_id[saved.record.id].scheduled_date == booked_for
        assert by_id[done.record.id].status == ScreeningStatus.PENDING_REVIEW

    async def test_a_booking_already_past_is_the_one_completed(self, db_session):
        scene = await _scene(db_session)
        booked = ScreeningRecord(
            id=_uid(),
            organization_id=scene.org_id,
            requirement_id=scene.requirement_id,
            user_id=scene.member_id,
            screening_type=ScreeningType.PHYSICAL_EXAM,
            status=ScreeningStatus.SCHEDULED,
            scheduled_date=_today() - timedelta(days=3),
        )
        db_session.add(booked)
        await db_session.flush()

        done = await scene.service.mark_done(
            scene.org_id, scene.member_id, scene.requirement_id, _today()
        )

        assert done.created is False
        assert done.record.id == booked.id

    async def test_a_date_in_the_future_is_refused(self, db_session):
        scene = await _scene(db_session)

        with pytest.raises(ValueError, match="future"):
            await scene.service.mark_done(
                scene.org_id,
                scene.member_id,
                scene.requirement_id,
                _today() + timedelta(days=1),
            )
        assert await _records(db_session, scene) == []

    async def test_marking_it_done_twice_records_it_once(self, db_session):
        scene = await _scene(db_session)
        await scene.service.mark_done(
            scene.org_id, scene.member_id, scene.requirement_id, _today()
        )

        with pytest.raises(ValueError, match="already marked done"):
            await scene.service.mark_done(
                scene.org_id, scene.member_id, scene.requirement_id, _today()
            )
        assert len(await _records(db_session, scene)) == 1


class TestClaimingTheHours:
    async def test_claims_a_pending_entry_that_names_no_screening(self, db_session):
        scene = await _scene(db_session, with_category=True)
        start, end = _yesterday_hours()

        done = await scene.service.mark_done(
            scene.org_id,
            scene.member_id,
            scene.requirement_id,
            _today() - timedelta(days=1),
            start,
            end,
        )

        [entry] = await _hours(db_session, scene)
        assert done.hours_entry is not None
        assert done.hours_entry.id == entry.id
        assert entry.category_id == scene.category_id
        assert entry.status == AdminHoursEntryStatus.PENDING
        assert entry.entry_method == AdminHoursEntryMethod.MANUAL
        assert entry.duration_minutes == 60
        assert entry.description == HOURS_DESCRIPTION == "Department physical"

    async def test_hours_with_no_category_are_refused(self, db_session):
        scene = await _scene(db_session)
        start, end = _yesterday_hours()

        with pytest.raises(ValueError, match="does not credit physicals"):
            await scene.service.mark_done(
                scene.org_id,
                scene.member_id,
                scene.requirement_id,
                _today() - timedelta(days=1),
                start,
                end,
            )
        assert await _records(db_session, scene) == []
        assert await _hours(db_session, scene) == []

    async def test_an_inactive_category_takes_no_hours(self, db_session):
        scene = await _scene(db_session, with_category=True, category_active=False)
        start, end = _yesterday_hours()

        with pytest.raises(ValueError, match="does not credit physicals"):
            await scene.service.mark_done(
                scene.org_id,
                scene.member_id,
                scene.requirement_id,
                _today() - timedelta(days=1),
                start,
                end,
            )

    async def test_hours_on_another_day_are_refused(self, db_session):
        """MS2-33 (owner, 2026-12-09): the hours fall on the day it was done."""
        scene = await _scene(db_session, with_category=True)
        start, end = _yesterday_hours()
        start, end = start - timedelta(days=5), end - timedelta(days=5)

        with pytest.raises(ValueError, match="on the day it was done"):
            await scene.service.mark_done(
                scene.org_id,
                scene.member_id,
                scene.requirement_id,
                _today() - timedelta(days=1),
                start,
                end,
            )
        assert await _records(db_session, scene) == []
        assert await _hours(db_session, scene) == []

    async def test_hours_running_past_midnight_are_refused(self, db_session):
        scene = await _scene(db_session, with_category=True)
        day = _today() - timedelta(days=2)
        start = datetime.combine(day, time(23, 0), tzinfo=timezone.utc)

        with pytest.raises(ValueError, match="on the day it was done"):
            await scene.service.mark_done(
                scene.org_id,
                scene.member_id,
                scene.requirement_id,
                day,
                start,
                start + timedelta(hours=2),
            )
        assert await _hours(db_session, scene) == []

    async def test_the_day_is_the_departments_not_utcs(self, db_session):
        """An evening visit in New York is the next day in UTC; it still counts."""
        scene = await _scene(db_session, with_category=True)
        await db_session.execute(
            text(
                "UPDATE organizations SET timezone = 'America/New_York' WHERE id = :id"
            ),
            {"id": scene.org_id},
        )
        day = _today() - timedelta(days=2)
        start = datetime.combine(
            day, time(21, 0), tzinfo=ZoneInfo("America/New_York")
        ).astimezone(timezone.utc)

        done = await scene.service.mark_done(
            scene.org_id,
            scene.member_id,
            scene.requirement_id,
            day,
            start,
            start + timedelta(hours=1),
        )

        assert done.hours_entry is not None

    async def test_a_refused_entry_leaves_the_record_unchanged(
        self, db_session, monkeypatch
    ):
        """Overlapping hours: the endpoint refuses, and the record stays booked."""
        scene = await _scene(db_session, with_category=True)
        start, end = _yesterday_hours()
        db_session.add(
            AdminHoursEntry(
                id=_uid(),
                organization_id=scene.org_id,
                user_id=scene.member_id,
                category_id=scene.category_id,
                clock_in_at=start,
                clock_out_at=end,
                duration_minutes=60,
                status=AdminHoursEntryStatus.APPROVED,
            )
        )
        booked = ScreeningRecord(
            id=_uid(),
            organization_id=scene.org_id,
            requirement_id=scene.requirement_id,
            user_id=scene.member_id,
            screening_type=ScreeningType.PHYSICAL_EXAM,
            status=ScreeningStatus.SCHEDULED,
            scheduled_date=_today() - timedelta(days=1),
        )
        db_session.add(booked)
        # Committed (a savepoint release under the test fixture) so the
        # endpoint's own rollback cannot take the setup with it.
        await db_session.commit()

        with pytest.raises(HTTPException) as caught:
            await ep.complete_my_screening(
                scene.requirement_id,
                MyScreeningComplete(
                    completed_date=_today() - timedelta(days=1),
                    hours_start=start,
                    hours_end=end,
                ),
                db=db_session,
                current_user=_caller(scene),
            )

        assert caught.value.status_code == 400
        await db_session.refresh(booked)
        assert booked.status == ScreeningStatus.SCHEDULED
        assert booked.completed_date is None
        assert len(await _hours(db_session, scene)) == 1

    async def test_the_endpoint_reports_the_claim(self, db_session):
        scene = await _scene(db_session, with_category=True)
        start, end = _yesterday_hours()

        result = await ep.complete_my_screening(
            scene.requirement_id,
            MyScreeningComplete(
                completed_date=_today() - timedelta(days=1),
                hours_start=start,
                hours_end=end,
            ),
            db=db_session,
            current_user=_caller(scene),
        )

        assert result.hours_claimed is True
        # Never cleared before, so it waits on the doctor.
        assert result.items[0].is_compliant is False
        assert result.items[0].awaiting_result_since == _today() - timedelta(days=1)
        assert result.items[0].self_recorded is True


class TestTheDepartmentsSetting:
    async def test_saved_with_the_page_and_left_alone_when_omitted(self, db_session):
        org_id = await _org(db_session)
        officer = await _member(db_session, org_id)
        category = await _category(db_session, org_id)
        service = ScreeningInfoPageService(db_session)

        await service.save_page(
            org_id,
            ScreeningInfoPageUpdate(
                office_name="Clinic", admin_hours_category_id=category.id
            ),
            officer,
        )
        # A form loaded before the setting existed does not send it.
        page = await service.save_page(
            org_id, ScreeningInfoPageUpdate(office_name="Clinic B"), officer
        )
        assert page.admin_hours_category_id == category.id

        page = await service.save_page(
            org_id,
            ScreeningInfoPageUpdate(office_name="Clinic B", admin_hours_category_id=""),
            officer,
        )
        assert page.admin_hours_category_id is None

    async def test_another_departments_category_is_refused(self, db_session):
        org_id = await _org(db_session)
        officer = await _member(db_session, org_id)
        foreign = await _category(db_session, await _org(db_session))

        with pytest.raises(ValueError, match="Invalid admin hours category"):
            await ScreeningInfoPageService(db_session).save_page(
                org_id,
                ScreeningInfoPageUpdate(admin_hours_category_id=foreign.id),
                officer,
            )

    async def test_deleting_the_category_clears_the_setting(self, db_session):
        scene = await _scene(db_session, with_category=True)

        await db_session.execute(
            text("DELETE FROM admin_hours_categories WHERE id = :id"),
            {"id": scene.category_id},
        )
        db_session.expire_all()

        page = await ScreeningInfoPageService(db_session).get_page(scene.org_id)
        assert page.admin_hours_category_id is None
        count = (
            await db_session.execute(
                select(func.count())
                .select_from(ScreeningInfoPage)
                .where(ScreeningInfoPage.organization_id == scene.org_id)
            )
        ).scalar_one()
        assert count == 1

    async def test_never_shown_on_an_applicants_page(self, db_session):
        scene = await _scene(db_session, with_category=True)

        page = await ScreeningInfoPageService(db_session).build_applicant_response(
            scene.org_id
        )

        assert page.admin_hours_category_id is None
