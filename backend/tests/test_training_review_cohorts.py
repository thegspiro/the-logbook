"""Course cohorts, their classes and the credit a class writes.

What the full training review found on the cohort screens: a withdrawn member
who could not be put back, notices sent for a cohort that never saved, counts
that included cancelled classes, and a certification session whose records
carried no expiration date.
"""

import uuid
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, patch

import pytest
from fastapi import HTTPException
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.endpoints.course_syllabus import update_course_class
from app.models.audit import AuditLog
from app.models.event import Event, EventRSVP, EventType, RSVPStatus
from app.models.training import (
    CohortClassStatus,
    CohortMemberStatus,
    CohortStatus,
    CourseClass,
    CourseCohort,
    CourseCohortClass,
    CourseCohortMember,
    EnrollmentStatus,
    ProgramEnrollment,
    ProgressCreditSource,
    RequirementProgress,
    RequirementSource,
    RequirementType,
    TrainingApproval,
    TrainingCourse,
    TrainingProgram,
    TrainingRecord,
    TrainingRequirement,
    TrainingSession,
    TrainingType,
)
from app.schemas.course_cohort import (
    CohortClassOverride,
    CohortClassReschedule,
    CohortMemberAdd,
    CohortSchedulePreviewRequest,
    CourseClassUpdate,
    CourseCohortCreate,
)
from app.schemas.training_session import AttendeeApprovalData
from app.services.course_cohort_service import CourseCohortService
from app.services.event_service import EventService
from app.services.training_program_service import TrainingProgramService
from app.services.training_session_service import TrainingSessionService
from tests.clock_support import reread_each_test

pytestmark = [pytest.mark.integration]


def _clock() -> dict[str, Any]:
    """Read as each test starts (tests/clock_support.py), not at import."""
    return {"NOW": datetime.now(timezone.utc).replace(microsecond=0)}


(NOW,) = _clock().values()
_reread_clock = reread_each_test(__name__, _clock)


def _uid() -> str:
    return str(uuid.uuid4())


@pytest.fixture
async def dept(db_session: AsyncSession):
    org = _uid()
    await db_session.execute(
        text(
            "INSERT INTO organizations (id, name, organization_type, slug, timezone) "
            "VALUES (:id, 'Test Dept', 'fire_department', :slug, 'UTC')"
        ),
        {"id": org, "slug": f"test-{org[:8]}"},
    )
    people = {}
    for name in ("Olive", "Pat", "Quinn"):
        people[name] = _uid()
        await db_session.execute(
            text(
                "INSERT INTO users (id, organization_id, username, first_name, "
                "last_name, email, password_hash, status) "
                "VALUES (:id, :org, :un, :fn, 'Tester', :em, 'x', 'active')"
            ),
            {
                "id": people[name],
                "org": org,
                "un": f"{name.lower()}{org[:6]}",
                "fn": name,
                "em": f"{people[name]}@t.io",
            },
        )
    course = TrainingCourse(
        organization_id=org,
        name="Firefighter I",
        training_type=TrainingType.CERTIFICATION,
        duration_hours=6.0,
        expiration_months=24,
    )
    program = TrainingProgram(
        organization_id=org,
        name="Recruit Pipeline",
        structure_type="flexible",
        active=True,
    )
    db_session.add_all([course, program])
    await db_session.flush()
    return SimpleNamespace(
        org=org,
        officer=people["Olive"],
        pat=people["Pat"],
        quinn=people["Quinn"],
        course=course,
        program=program,
    )


async def _cohort(db, dept, *offsets, status=CohortStatus.SCHEDULED, program=True):
    """A cohort with one three-hour class, and its event, per day offset."""
    cohort = CourseCohort(
        organization_id=dept.org,
        course_id=dept.course.id,
        name="Fall Recruit School",
        start_date=(NOW + timedelta(days=min(offsets))).date(),
        status=status,
        date_roll_policy="none",
        program_id=dept.program.id if program else None,
    )
    db.add(cohort)
    await db.flush()
    classes = []
    for sequence, days in enumerate(offsets, start=1):
        start = NOW + timedelta(days=days)
        event = Event(
            organization_id=dept.org,
            title=f"Class {sequence}",
            event_type=EventType.TRAINING,
            start_datetime=start,
            end_datetime=start + timedelta(hours=3),
            created_by=dept.officer,
        )
        db.add(event)
        await db.flush()
        row = CourseCohortClass(
            organization_id=dept.org,
            cohort_id=cohort.id,
            sequence=sequence,
            title=f"Class {sequence}",
            scheduled_start=start,
            scheduled_end=start + timedelta(hours=3),
            status=CohortClassStatus.SCHEDULED,
            event_id=event.id,
        )
        db.add(row)
        classes.append(row)
    await db.flush()
    return cohort, classes


def _add(*user_ids, **over):
    return CohortMemberAdd(user_ids=[uuid.UUID(u) for u in user_ids], **over)


async def _roster(db, cohort):
    rows = await db.execute(
        select(CourseCohortMember).where(CourseCohortMember.cohort_id == cohort.id)
    )
    return list(rows.scalars().all())


async def _count(db, model, *where):
    return await db.scalar(select(func.count()).select_from(model).where(*where))


class TestTheRoster:
    async def test_a_withdrawn_member_can_be_added_back(self, db_session, dept):
        cohort, classes = await _cohort(db_session, dept, 3)
        service = CourseCohortService(db_session)
        await service.add_members(cohort.id, _add(dept.pat), dept.org, dept.officer)
        await service.remove_member(cohort.id, dept.pat, dept.org)

        added, _ = await service.add_members(
            cohort.id, _add(dept.pat), dept.org, dept.officer
        )

        assert added == [dept.pat]
        (row,) = await _roster(db_session, cohort)
        assert row.status == CohortMemberStatus.ACTIVE
        assert row.withdrawn_at is None
        # Back on the calendar for the class still to come.
        assert (
            await _count(
                db_session,
                EventRSVP,
                EventRSVP.event_id == classes[0].event_id,
                EventRSVP.user_id == dept.pat,
            )
            == 1
        )

    async def test_a_member_named_twice_is_added_once(self, db_session, dept):
        cohort, _ = await _cohort(db_session, dept, 3)

        added, warnings = await CourseCohortService(db_session).add_members(
            cohort.id, _add(dept.pat, dept.pat), dept.org, dept.officer
        )

        assert added == [dept.pat]
        assert warnings == []
        assert len(await _roster(db_session, cohort)) == 1

    @pytest.mark.parametrize(
        "status", [EnrollmentStatus.WITHDRAWN, EnrollmentStatus.COMPLETED]
    )
    async def test_a_closed_enrollment_is_not_reused(self, db_session, dept, status):
        """Attendance does not advance a closed enrollment."""
        old = ProgramEnrollment(
            organization_id=dept.org,
            user_id=dept.pat,
            program_id=dept.program.id,
            enrolled_at=NOW - timedelta(days=400),
            status=status,
        )
        db_session.add(old)
        await db_session.flush()
        cohort, _ = await _cohort(db_session, dept, 3)

        await CourseCohortService(db_session).add_members(
            cohort.id, _add(dept.pat), dept.org, dept.officer
        )

        (row,) = await _roster(db_session, cohort)
        assert row.enrollment_id != old.id
        current = await db_session.get(ProgramEnrollment, row.enrollment_id)
        assert current.status == EnrollmentStatus.ACTIVE

    async def test_an_enrollment_on_hold_is_kept_and_the_officer_told(
        self, db_session, dept
    ):
        held = ProgramEnrollment(
            organization_id=dept.org,
            user_id=dept.pat,
            program_id=dept.program.id,
            enrolled_at=NOW - timedelta(days=30),
            status=EnrollmentStatus.ON_HOLD,
        )
        db_session.add(held)
        await db_session.flush()
        cohort, _ = await _cohort(db_session, dept, 3)

        _, warnings = await CourseCohortService(db_session).add_members(
            cohort.id, _add(dept.pat), dept.org, dept.officer
        )

        (row,) = await _roster(db_session, cohort)
        assert row.enrollment_id == held.id
        assert len(warnings) == 1
        assert warnings[0].startswith("Pat Tester: ")
        assert "on hold" in warnings[0]


class TestGeneratingACohort:
    async def _syllabus(self, db, dept, title="Ladders"):
        db.add(
            CourseClass(
                organization_id=dept.org,
                course_id=dept.course.id,
                class_course_id=dept.course.id,
                sequence=1,
                title=title,
                day_offset=0,
                duration_minutes=180,
            )
        )
        await db.flush()

    def _create(self, dept, **over):
        return CourseCohortCreate(
            course_id=dept.course.id,
            start_date=(NOW + timedelta(days=30)).date(),
            default_start_time="18:00",
            date_roll_policy="none",
            **{"name": "Fall Recruit School", **over},
        )

    async def test_a_failure_leaves_no_enrollment_and_no_notice(self, db_session, dept):
        """The endpoint promises one transaction: a cohort that does not save
        must not have enrolled its members or told them so."""
        await self._syllabus(db_session, dept)
        service = CourseCohortService(db_session)
        with (
            patch.object(
                TrainingProgramService, "_notify_enrollment", AsyncMock()
            ) as notify,
            patch.object(
                db_session, "commit", AsyncMock(side_effect=db_session.flush)
            ) as commit,
            patch.object(
                CourseCohortService,
                "_rsvp_users_to_classes",
                AsyncMock(side_effect=RuntimeError("the database went away")),
            ),
            pytest.raises(RuntimeError),
        ):
            await service.create_cohort(
                self._create(
                    dept,
                    program_id=dept.program.id,
                    member_user_ids=[uuid.UUID(dept.pat)],
                ),
                dept.org,
                dept.officer,
            )

        commit.assert_not_awaited()
        notify.assert_not_awaited()

    async def test_the_member_is_told_once_the_cohort_is_saved(self, db_session, dept):
        await self._syllabus(db_session, dept)
        with patch.object(
            TrainingProgramService, "_notify_enrollment", AsyncMock()
        ) as notify:
            await CourseCohortService(db_session).create_cohort(
                self._create(
                    dept,
                    program_id=dept.program.id,
                    member_user_ids=[uuid.UUID(dept.pat)],
                ),
                dept.org,
                dept.officer,
            )

        assert notify.await_count == 1
        assert str(notify.await_args.args[2].id) == dept.pat

    async def test_a_long_name_keeps_the_class_s_own_title(self, db_session, dept):
        await self._syllabus(db_session, dept, title="Ground Ladder Evolutions")

        cohort, _ = await CourseCohortService(db_session).create_cohort(
            self._create(dept, name="Recruit school " * 13), dept.org, dept.officer
        )

        title = await db_session.scalar(
            select(Event.title)
            .join(CourseCohortClass, CourseCohortClass.event_id == Event.id)
            .where(CourseCohortClass.cohort_id == cohort.id)
        )
        assert len(title) <= 200
        assert title.endswith(": Ground Ladder Evolutions")

    async def test_a_class_with_no_credit_takes_the_course_s(self, db_session, dept):
        """Six hours on the course, three on the calendar: the course decides,
        as it does for a session made from the training form."""
        await self._syllabus(db_session, dept)

        cohort, _ = await CourseCohortService(db_session).create_cohort(
            self._create(dept), dept.org, dept.officer
        )

        hours = await db_session.scalar(
            select(TrainingSession.credit_hours)
            .join(
                CourseCohortClass,
                CourseCohortClass.training_session_id == TrainingSession.id,
            )
            .where(CourseCohortClass.cohort_id == cohort.id)
        )
        assert float(hours) == 6.0

    async def test_a_date_the_officer_chose_is_not_called_moved(self, db_session, dept):
        await self._syllabus(db_session, dept)
        klass = await db_session.scalar(
            select(CourseClass).where(CourseClass.course_id == dept.course.id)
        )
        start = (NOW + timedelta(days=30)).date()
        chosen = datetime.combine(
            start + timedelta(days=9), datetime.min.time(), timezone.utc
        )
        request = dict(
            course_id=dept.course.id,
            start_date=start,
            default_start_time="18:00",
            date_roll_policy="next_business_day",
            blackout_dates=[start.isoformat()],
        )
        service = CourseCohortService(db_session)

        rolled = await service.preview_schedule(
            CohortSchedulePreviewRequest(**request), dept.org
        )
        chosen_by_officer = await service.preview_schedule(
            CohortSchedulePreviewRequest(
                **request,
                classes=[
                    CohortClassOverride(
                        course_class_id=klass.id,
                        scheduled_start=chosen,
                        scheduled_end=chosen + timedelta(hours=3),
                    )
                ],
            ),
            dept.org,
        )

        assert any("Moved from" in w for w in rolled["classes"][0]["warnings"])
        assert chosen_by_officer["classes"][0]["warnings"] == []


class TestWhatTheListShows:
    async def _row(self, db, dept, **kw):
        (row,) = await CourseCohortService(db).list_cohorts(dept.org, **kw)
        return row

    async def test_a_cancelled_class_is_not_counted(self, db_session, dept):
        _, classes = await _cohort(db_session, dept, 3, 10)
        classes[1].status = CohortClassStatus.CANCELLED
        await db_session.flush()

        row = await self._row(db_session, dept)

        assert row["class_count"] == 1
        assert row["end_date"] == classes[0].scheduled_start.date()

    async def test_the_pipeline_is_named(self, db_session, dept):
        await _cohort(db_session, dept, 3)
        assert (await self._row(db_session, dept))["program_name"] == (
            "Recruit Pipeline"
        )

    @pytest.mark.parametrize(
        ("offsets", "shown"),
        [((3, 10), "scheduled"), ((-3, 10), "in_progress"), ((-10, -3), "completed")],
    )
    async def test_the_status_follows_the_classes(
        self, db_session, dept, offsets, shown
    ):
        from app.api.v1.endpoints.course_cohorts import list_cohorts

        await _cohort(db_session, dept, *offsets)
        user = SimpleNamespace(organization_id=dept.org)

        async def listed(status):
            return [
                c.status
                for c in await list_cohorts(
                    course_id=None,
                    cohort_status=status,
                    skip=0,
                    limit=100,
                    db=db_session,
                    current_user=user,
                )
            ]

        assert await listed(None) == [shown]
        for status in ("scheduled", "in_progress", "completed"):
            assert await listed(status) == ([shown] if status == shown else [])

    async def test_a_class_already_held_reads_completed(self, db_session, dept):
        from app.api.v1.endpoints.course_cohorts import _build_detail

        cohort, _ = await _cohort(db_session, dept, -3, 3)

        detail = await _build_detail(
            CourseCohortService(db_session), cohort.id, dept.org
        )

        assert [c.status for c in detail.classes] == ["completed", "scheduled"]

    async def test_going_counts_only_members_going(self, db_session, dept):
        cohort, (klass,) = await _cohort(db_session, dept, 3)
        for user, answer in (
            (dept.pat, RSVPStatus.GOING),
            (dept.quinn, RSVPStatus.NOT_GOING),
        ):
            db_session.add(
                EventRSVP(
                    organization_id=dept.org,
                    event_id=klass.event_id,
                    user_id=user,
                    status=answer,
                )
            )
        await db_session.flush()

        detail = await CourseCohortService(db_session).get_cohort_detail(
            cohort.id, dept.org, include_member_data=True
        )

        assert detail["classes"][0]["rsvp_count"] == 1


class TestChangingAClass:
    async def test_cancelling_when_the_event_is_already_cancelled(
        self, db_session, dept
    ):
        _, (klass,) = await _cohort(db_session, dept, 3)
        event = await db_session.get(Event, klass.event_id)
        event.is_cancelled = True
        await db_session.flush()

        row = await CourseCohortService(db_session).cancel_class(
            klass.id, "No instructor", dept.org, dept.officer
        )

        assert row.status == CohortClassStatus.CANCELLED

    async def test_cancelling_twice_is_refused_as_a_rule_not_a_missing_class(
        self, db_session, dept
    ):
        from app.api.v1.endpoints.course_cohorts import cancel_cohort_class
        from app.schemas.course_cohort import CohortClassCancel

        cohort, (klass,) = await _cohort(db_session, dept, 3)
        klass.status = CohortClassStatus.CANCELLED
        await db_session.flush()

        with pytest.raises(HTTPException) as refused:
            await cancel_cohort_class(
                cohort_id=uuid.UUID(cohort.id),
                cohort_class_id=uuid.UUID(klass.id),
                data=CohortClassCancel(reason="Again"),
                db=db_session,
                current_user=SimpleNamespace(
                    id=dept.officer, organization_id=dept.org, username="olive"
                ),
            )

        assert refused.value.status_code == 400
        assert refused.value.detail == "This class is already cancelled"

    async def test_a_new_instructor_reaches_the_session_that_credits(
        self, db_session, dept
    ):
        _, (klass,) = await _cohort(db_session, dept, 3)
        session = TrainingSession(
            organization_id=dept.org,
            event_id=klass.event_id,
            course_name="Class 1",
            training_type=TrainingType.CERTIFICATION,
            credit_hours=3,
            instructor="Olive Tester",
            instructor_id=dept.officer,
        )
        db_session.add(session)
        await db_session.flush()
        klass.training_session_id = session.id
        klass.instructor = "Olive Tester"
        await db_session.flush()
        start = NOW + timedelta(days=5)

        row = await CourseCohortService(db_session).reschedule_class(
            klass.id,
            CohortClassReschedule(
                scheduled_start=start,
                scheduled_end=start + timedelta(hours=3),
                instructor_id=uuid.UUID(dept.quinn),
            ),
            dept.org,
            dept.officer,
        )

        await db_session.refresh(session)
        assert row.instructor == "Quinn Tester"
        assert session.instructor == "Quinn Tester"
        assert session.instructor_id == dept.quinn


class TestTheCreditAClassWrites:
    async def test_a_credited_missed_class_expires_like_its_course(
        self, db_session, dept
    ):
        cohort, (klass, _) = await _cohort(db_session, dept, -10, 3)
        klass.class_course_id = dept.course.id
        db_session.add(
            CourseCohortMember(
                organization_id=dept.org,
                cohort_id=cohort.id,
                user_id=dept.pat,
                status=CohortMemberStatus.ACTIVE,
                added_at=NOW - timedelta(days=1),
            )
        )
        await db_session.flush()

        _, record, _ = await CourseCohortService(db_session).credit_missed_class(
            cohort.id, dept.pat, klass.id, dept.org, dept.officer
        )

        done = record.completion_date
        assert (record.expiration_date.year, record.expiration_date.month) == (
            done.year + 2,
            done.month,
        )
        assert float(record.hours_completed) == 6.0

    async def _finalize(self, db, dept, session, event):
        return await TrainingSessionService(db)._finalize_training_records(
            SimpleNamespace(
                id=_uid(), training_session_id=session.id, event_id=event.id
            ),
            [
                SimpleNamespace(
                    user_id=dept.pat,
                    override_duration_minutes=120,
                    override_check_in_at=None,
                    override_check_out_at=None,
                )
            ],
            dept.officer,
        )

    async def test_a_certification_session_s_settings_reach_the_record(
        self, db_session, dept
    ):
        event = Event(
            organization_id=dept.org,
            title="Pump class",
            event_type=EventType.TRAINING,
            start_datetime=datetime(2026, 1, 31, 9, tzinfo=timezone.utc),
            end_datetime=datetime(2026, 1, 31, 12, tzinfo=timezone.utc),
            location="Station 6",
            created_by=dept.officer,
        )
        db_session.add(event)
        await db_session.flush()
        session = TrainingSession(
            organization_id=dept.org,
            event_id=event.id,
            course_name="Pump Operator",
            training_type=TrainingType.CERTIFICATION,
            credit_hours=3,
            instructor="Olive Tester",
            issues_certification=True,
            issuing_agency="State Fire Academy",
            expiration_months=13,
        )
        db_session.add(session)
        await db_session.flush()

        await self._finalize(db_session, dept, session, event)
        record = await db_session.scalar(
            select(TrainingRecord).where(TrainingRecord.user_id == dept.pat)
        )
        assert record.expiration_date == date(2027, 2, 28)
        assert record.issuing_agency == "State Fire Academy"

        # Reopened, corrected and finalized again: the same record follows.
        session.instructor = "Quinn Tester"
        session.credit_hours = 4
        session.expiration_months = 24
        event.location = "Station 2"
        record.alert_30_sent_at = datetime(2027, 1, 30, tzinfo=timezone.utc)
        await db_session.flush()
        await self._finalize(db_session, dept, session, event)
        await db_session.refresh(record)

        assert record.instructor == "Quinn Tester"
        assert float(record.credit_hours) == 4.0
        assert record.location == "Station 2"
        assert record.expiration_date == date(2028, 1, 31)
        # The new date gets its own reminders.
        assert record.alert_30_sent_at is None

    async def test_no_minutes_approved_removes_the_event_s_admin_hours(
        self, db_session, dept
    ):
        _, (klass,) = await _cohort(db_session, dept, -3)
        rsvp = EventRSVP(
            organization_id=dept.org,
            event_id=klass.event_id,
            user_id=dept.pat,
            status=RSVPStatus.GOING,
            override_duration_minutes=0,
        )
        db_session.add(rsvp)
        await db_session.flush()

        with patch(
            "app.services.training_session_service.AdminHoursService"
        ) as service:
            service.return_value.delete_event_attendance_entries = AsyncMock()
            service.return_value.credit_event_attendance = AsyncMock()
            await TrainingSessionService(db_session)._resync_admin_hours(
                klass.event_id, dept.org, [rsvp]
            )

        service.return_value.delete_event_attendance_entries.assert_awaited_once_with(
            rsvp.id, dept.org
        )
        service.return_value.credit_event_attendance.assert_not_awaited()

    async def test_the_confirmation_deadline_runs_from_the_finalize(
        self, db_session, dept
    ):
        """And a check-out before the check-in is refused rather than read as
        no time at all."""
        event_id, _, approval = await self._pending(db_session, dept, days_ago=30)

        assert approval.approval_deadline.replace(tzinfo=timezone.utc) >= (
            NOW + timedelta(days=7)
        )

        ok, error = await TrainingSessionService(db_session).submit_training_approval(
            token=approval.approval_token,
            attendees=[
                AttendeeApprovalData(
                    **{
                        **approval.attendee_data[0],
                        "override_check_in_at": NOW,
                        "override_check_out_at": NOW - timedelta(hours=1),
                        "override_duration_minutes": None,
                    }
                )
            ],
            approval_notes=None,
            approved_by=dept.quinn,
            organization_id=dept.org,
        )

        assert ok is False
        assert error == "A member's check-out must be after their check-in"

    async def _pending(self, db, dept, *, days_ago):
        """A finalized event whose credit waits for an officer."""
        start = NOW - timedelta(days=days_ago)
        event = Event(
            organization_id=dept.org,
            title="Drill",
            event_type=EventType.TRAINING,
            start_datetime=start,
            end_datetime=start + timedelta(hours=3),
            created_by=dept.officer,
        )
        db.add(event)
        await db.flush()
        session = TrainingSession(
            organization_id=dept.org,
            event_id=event.id,
            course_name="Drill",
            training_type=TrainingType.CONTINUING_EDUCATION,
            credit_hours=3,
            require_completion_confirmation=True,
            approval_deadline_days=7,
        )
        db.add_all(
            [
                session,
                EventRSVP(
                    organization_id=dept.org,
                    event_id=event.id,
                    user_id=dept.pat,
                    status=RSVPStatus.GOING,
                    checked_in=True,
                    checked_in_at=start,
                    override_duration_minutes=180,
                ),
            ]
        )
        await db.flush()
        outcome = await EventService(db).finalize_event_attendance_detailed(
            event.id, dept.org, dept.officer
        )
        assert outcome.training_approval_pending is True
        approval = await db.scalar(
            select(TrainingApproval).where(
                TrainingApproval.training_session_id == session.id
            )
        )
        return event.id, session, approval


class TestAProgramCreditFromAnotherMember:
    async def test_it_is_refused_not_a_server_error(self, db_session, dept):
        requirement = TrainingRequirement(
            organization_id=dept.org,
            name="Drive the engine",
            requirement_type=RequirementType.HOURS,
            source=RequirementSource.DEPARTMENT,
            required_hours=10,
            frequency="annual",
        )
        enrollment = ProgramEnrollment(
            organization_id=dept.org,
            user_id=dept.pat,
            program_id=dept.program.id,
            enrolled_at=NOW,
            status=EnrollmentStatus.ACTIVE,
        )
        db_session.add_all([requirement, enrollment])
        await db_session.flush()
        progress = RequirementProgress(
            enrollment_id=enrollment.id, requirement_id=requirement.id
        )
        db_session.add(progress)
        await db_session.commit()
        progress_id = progress.id
        db_session.expunge_all()

        row, error = await TrainingProgramService(db_session).apply_requirement_credit(
            progress_id,
            dept.org,
            ProgressCreditSource.TRAINING_SESSION,
            _uid(),
            2.0,
            acting_user_id=dept.quinn,
            can_manage=False,
        )

        assert row is None
        assert error == "You are not authorized to update this training progress"


class TestTheSyllabus:
    async def test_a_class_of_another_course_is_left_as_it_was(self, db_session, dept):
        """The check ran after the change was saved."""
        klass = CourseClass(
            organization_id=dept.org,
            course_id=dept.course.id,
            class_course_id=dept.course.id,
            sequence=1,
            title="Ladders",
            day_offset=0,
            duration_minutes=180,
        )
        db_session.add(klass)
        await db_session.flush()
        user = SimpleNamespace(
            id=dept.officer, organization_id=dept.org, username="olive"
        )

        with pytest.raises(HTTPException) as refused:
            await update_course_class(
                course_id=uuid.uuid4(),
                class_id=uuid.UUID(klass.id),
                data=CourseClassUpdate(title="Hoses"),
                db=db_session,
                current_user=user,
            )
        assert refused.value.status_code == 404
        await db_session.refresh(klass)
        assert klass.title == "Ladders"

        updated = await update_course_class(
            course_id=uuid.UUID(dept.course.id),
            class_id=uuid.UUID(klass.id),
            data=CourseClassUpdate(title="Hoses"),
            db=db_session,
            current_user=user,
        )

        assert updated.title == "Hoses"
        assert updated.class_course_name == "Firefighter I"
        assert (
            await _count(
                db_session,
                AuditLog,
                AuditLog.event_type == "course_syllabus_updated",
                AuditLog.user_id == dept.officer,
            )
            == 1
        )
