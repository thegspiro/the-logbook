"""
Tests for CourseCohortService — generating and running one cohort of a
multi-class course.

Covers the schedule preview (computed dates, roll warnings, room conflicts),
generation (one Event + TrainingSession per class, one transaction, pipeline
linkage, roster RSVPs), idempotent regeneration, and the management operations
(reschedule, cancel, shift, roster add/remove).

DB is mocked; no MySQL.
"""

from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

import pytest

from app.api.v1.endpoints import course_cohorts as cohort_endpoints
from app.models.event import Event, EventRSVP
from app.models.training import (
    CohortClassStatus,
    CohortMemberStatus,
    CohortStatus,
    CourseClass,
    CourseCohort,
    CourseCohortClass,
    CourseCohortMember,
    TrainingCourse,
    TrainingType,
)
from app.schemas.course_cohort import (
    CohortAdHocClassCreate,
    CohortClassOverride,
    CohortClassReschedule,
    CohortMemberAdd,
    CohortSchedulePreviewRequest,
    CohortShiftRequest,
    CourseCohortCreate,
    CourseCohortUpdate,
)
from app.services.course_cohort_service import CourseCohortService


@pytest.fixture(autouse=True)
def _utc_department(monkeypatch):
    """The service reads the department's zone; answer UTC so the dates the
    fixtures here are built from keep meaning what they say."""
    for module in ("app.services.course_cohort_service",):
        monkeypatch.setattr(
            f"{module}.resolve_scheduling_timezone",
            AsyncMock(return_value=ZoneInfo("UTC")),
        )


ORG = uuid4()
ACTOR = uuid4()


def _one(obj):
    return MagicMock(scalar_one_or_none=MagicMock(return_value=obj))


def _scalar(value):
    return MagicMock(scalar=MagicMock(return_value=value))


def _scalars(items):
    r = MagicMock()
    r.scalars.return_value.all.return_value = items
    r.scalars.return_value.first.return_value = items[0] if items else None
    return r


def _rows(items):
    r = MagicMock()
    r.all.return_value = items
    r.one.return_value = items[0] if items else None
    return r


class RecordingSession:
    """Async session that returns queued results and records added objects."""

    def __init__(self, results=None):
        self._results = list(results or [])
        self.statements = []
        self.added = []
        self.deleted = []
        self.commit = AsyncMock()
        self.refresh = AsyncMock()
        self.flush = AsyncMock()
        self.rollback = AsyncMock()

    def add(self, obj):
        self.added.append(obj)

    async def delete(self, obj):
        self.deleted.append(obj)

    async def execute(self, statement, *args, **kwargs):
        self.statements.append(statement)
        return self._results.pop(0) if self._results else MagicMock()

    def added_of(self, cls):
        return [o for o in self.added if isinstance(o, cls)]


def _course(name="Recruit School", course_id=None, **kw):
    course = TrainingCourse(
        id=course_id or str(uuid4()),
        organization_id=str(ORG),
        name=name,
        training_type=TrainingType.ORIENTATION,
    )
    for key, value in kw.items():
        setattr(course, key, value)
    return course


def _klass(sequence, course_id, offset, section=None, class_course_id=None):
    return CourseClass(
        id=str(uuid4()),
        organization_id=str(ORG),
        course_id=course_id,
        class_course_id=class_course_id or str(uuid4()),
        sequence=sequence,
        section_name=section,
        title=f"Class {sequence}",
        day_offset=offset,
        start_time="19:00",
        duration_minutes=180,
        credit_hours=3.0,
        is_required=True,
    )


def _cohort(course_id, program_id=None, **kw):
    cohort = CourseCohort(
        id=str(uuid4()),
        organization_id=str(ORG),
        course_id=course_id,
        name="Recruit School — Fall 2026",
        start_date=date(2026, 9, 8),
        status=CohortStatus.SCHEDULED,
        program_id=program_id,
        requires_rsvp=True,
        auto_create_records=True,
        date_roll_policy="none",
    )
    for key, value in kw.items():
        setattr(cohort, key, value)
    return cohort


def _cohort_class(cohort, sequence, start=None, event_id="evt-1", **kw):
    start = start or datetime(2026, 9, 8, 23, 0, tzinfo=timezone.utc)
    row = CourseCohortClass(
        id=str(uuid4()),
        organization_id=str(ORG),
        cohort_id=cohort.id,
        course_class_id=str(uuid4()),
        sequence=sequence,
        title=f"Class {sequence}",
        scheduled_start=start,
        scheduled_end=start + timedelta(hours=3),
        event_id=event_id,
        status=CohortClassStatus.SCHEDULED,
        credit_hours=3.0,
    )
    for key, value in kw.items():
        setattr(row, key, value)
    return row


def _session_stub(event_id="evt-1"):
    """Stand-in for the TrainingSession that create_training_session returns."""
    return MagicMock(id=str(uuid4()), event_id=event_id)


class TestCohortDetailPrivacy:
    async def test_member_endpoint_requests_peer_safe_detail(self):
        service = MagicMock()
        service.is_roster_member = AsyncMock(return_value=True)
        current_user = MagicMock(id=uuid4(), organization_id=ORG)

        with (
            patch.object(cohort_endpoints, "CourseCohortService", return_value=service),
            patch.object(cohort_endpoints, "user_has_permission", return_value=False),
            patch.object(
                cohort_endpoints, "_build_detail", new=AsyncMock(return_value="detail")
            ) as build_detail,
        ):
            result = await cohort_endpoints.get_cohort(
                cohort_id=uuid4(), db=MagicMock(), current_user=current_user
            )

        assert result == "detail"
        assert build_detail.await_args.kwargs["include_member_data"] is False

    async def test_officer_endpoint_requests_full_detail(self):
        service = MagicMock()
        service.is_roster_member = AsyncMock()
        current_user = MagicMock(id=uuid4(), organization_id=ORG)

        with (
            patch.object(cohort_endpoints, "CourseCohortService", return_value=service),
            patch.object(cohort_endpoints, "user_has_permission", return_value=True),
            patch.object(
                cohort_endpoints, "_build_detail", new=AsyncMock(return_value="detail")
            ) as build_detail,
        ):
            result = await cohort_endpoints.get_cohort(
                cohort_id=uuid4(), db=MagicMock(), current_user=current_user
            )

        assert result == "detail"
        service.is_roster_member.assert_not_awaited()
        assert build_detail.await_args.kwargs["include_member_data"] is True

    @pytest.mark.parametrize(("at_station", "email"), [(True, None), (False, "a@b.c")])
    async def test_a_shared_station_shows_the_roster_without_email(
        self, at_station, email
    ):
        detail = MagicMock(members=[MagicMock(email="a@b.c")])
        with (
            patch.object(cohort_endpoints, "CourseCohortService"),
            patch.object(cohort_endpoints, "user_has_permission", return_value=True),
            patch.object(
                cohort_endpoints, "_build_detail", new=AsyncMock(return_value=detail)
            ),
        ):
            result = await cohort_endpoints.get_cohort(
                cohort_id=uuid4(),
                db=MagicMock(),
                current_user=MagicMock(id=uuid4(), organization_id=ORG),
                at_station=at_station,
            )
        assert result.members[0].email == email

    @pytest.mark.parametrize("officer", [False, True])
    async def test_officer_notes_are_withheld_from_a_roster_member(self, officer):
        # The wizard labels notes as the training officers' own (CC-2), so a
        # roster member's response must not carry them; the description is
        # for everyone on the cohort.
        course = _course()
        cohort = _cohort(
            course.id,
            description="Fall academy",
            notes="Two recruits on probation",
            created_at=datetime(2026, 9, 1, tzinfo=timezone.utc),
        )
        service = MagicMock()
        service.get_cohort_detail = AsyncMock(
            return_value={
                "cohort": cohort,
                "course_name": course.name,
                "classes": [],
                "members": [],
            }
        )

        detail = await cohort_endpoints._build_detail(
            service, cohort.id, ORG, include_member_data=officer
        )

        assert detail.description == "Fall academy"
        assert detail.notes == ("Two recruits on probation" if officer else None)

    @pytest.mark.parametrize("officer", [False, True])
    async def test_officer_ids_are_withheld_from_a_roster_member(self, officer):
        # Who created and generated the cohort are officers' user ids, which
        # the class page does not show; a roster member's response omits them
        # as it omits the notes.
        course = _course()
        created_by, generated_by = uuid4(), uuid4()
        cohort = _cohort(
            course.id,
            created_by=str(created_by),
            generated_by=str(generated_by),
            created_at=datetime(2026, 9, 1, tzinfo=timezone.utc),
        )
        service = MagicMock()
        service.get_cohort_detail = AsyncMock(
            return_value={
                "cohort": cohort,
                "course_name": course.name,
                "classes": [],
                "members": [],
            }
        )

        detail = await cohort_endpoints._build_detail(
            service, cohort.id, ORG, include_member_data=officer
        )

        assert detail.created_by == (created_by if officer else None)
        assert detail.generated_by == (generated_by if officer else None)

    async def test_member_detail_does_not_query_or_return_roster(self):
        course = _course()
        cohort = _cohort(course.id)
        cohort_class = _cohort_class(cohort, 1, event_id=None)
        db = RecordingSession(
            [
                _one(cohort),
                _one(course),
                _rows([(cohort_class, None)]),
                _rows(
                    [
                        (
                            1,
                            cohort_class.scheduled_start,
                            cohort_class.scheduled_start,
                            cohort_class.scheduled_end,
                        )
                    ]
                ),
            ]
        )

        detail = await CourseCohortService(db).get_cohort_detail(UUID(cohort.id), ORG)

        assert detail["members"] == []
        assert detail["member_count"] == 0
        assert detail["classes"][0]["rsvp_count"] is None
        assert detail["classes"][0]["checked_in_count"] is None
        assert len(db.statements) == 4

    async def test_officer_detail_returns_org_scoped_roster(self):
        course = _course()
        cohort = _cohort(course.id)
        cohort_class = _cohort_class(cohort, 1, event_id=None)
        member = CourseCohortMember(
            id=str(uuid4()),
            organization_id=str(ORG),
            cohort_id=cohort.id,
            user_id=str(uuid4()),
            status=CohortMemberStatus.ACTIVE,
        )
        user = MagicMock(
            first_name="Alex", last_name="Rivera", email="alex@example.org"
        )
        enrollment = MagicMock(progress_percentage=40)
        db = RecordingSession(
            [
                _one(cohort),
                _one(course),
                _rows([(cohort_class, None)]),
                _rows([(member, user, enrollment)]),
                _rows(
                    [
                        (
                            1,
                            cohort_class.scheduled_start,
                            cohort_class.scheduled_start,
                            cohort_class.scheduled_end,
                        )
                    ]
                ),
                _scalar(1),
            ]
        )

        detail = await CourseCohortService(db).get_cohort_detail(
            UUID(cohort.id), ORG, include_member_data=True
        )

        assert detail["members"][0]["full_name"] == "Alex Rivera"
        roster_query = str(db.statements[3])
        assert "users.organization_id" in roster_query
        assert "program_enrollments.organization_id" in roster_query
        assert "course_cohort_members.organization_id" in roster_query


def _patch_session_service(sessions=None, error=None):
    """Patch TrainingSessionService so no Event/TrainingSession rows are needed."""
    created = list(sessions or [])

    async def _create(**kwargs):
        if error:
            return None, error
        return (created.pop(0) if created else _session_stub()), None

    service = MagicMock()
    service.create_training_session = AsyncMock(side_effect=_create)
    return (
        patch(
            "app.services.training_session_service.TrainingSessionService",
            return_value=service,
        ),
        service,
    )


class TestCohortClassOverride:
    def test_start_only_is_valid(self):
        start = datetime(2026, 10, 1, 18, 0, tzinfo=timezone.utc)

        override = CohortClassOverride(course_class_id=uuid4(), scheduled_start=start)

        assert override.scheduled_start == start
        assert override.scheduled_end is None

    def test_end_only_is_rejected_with_actionable_message(self):
        with pytest.raises(
            ValueError,
            match=(
                "scheduled_end cannot be supplied without scheduled_start; "
                "provide scheduled_start or omit scheduled_end"
            ),
        ):
            CohortClassOverride(
                course_class_id=uuid4(),
                scheduled_end=datetime(2026, 10, 1, 20, 0, tzinfo=timezone.utc),
            )

    def test_valid_paired_override_is_accepted(self):
        start = datetime(2026, 10, 1, 18, 0, tzinfo=timezone.utc)
        end = start + timedelta(hours=2)

        override = CohortClassOverride(
            course_class_id=uuid4(), scheduled_start=start, scheduled_end=end
        )

        assert (override.scheduled_start, override.scheduled_end) == (start, end)

    def test_invalid_paired_override_is_rejected(self):
        start = datetime(2026, 10, 1, 18, 0, tzinfo=timezone.utc)

        with pytest.raises(ValueError, match="must be after scheduled_start"):
            CohortClassOverride(
                course_class_id=uuid4(),
                scheduled_start=start,
                scheduled_end=start,
            )


class TestPreviewSchedule:
    @pytest.mark.parametrize("moved", [False, True])
    async def test_a_class_with_no_length_takes_the_cohorts_default(self, moved):
        """Every class stored a length, so the wizard's default never applied;
        a class moved in the preview ignored it even without one."""
        course = _course()
        own_length = _klass(1, course.id, 0)
        no_length = _klass(2, course.id, 1)
        no_length.duration_minutes = None
        db = RecordingSession(
            [
                _one(course),
                _rows([(own_length, _course("A")), (no_length, _course("B"))]),
                _one("UTC"),
            ]
        )
        start = datetime(2026, 9, 10, 18, 0, tzinfo=timezone.utc)
        moves = [
            CohortClassOverride(course_class_id=no_length.id, scheduled_start=start)
        ]

        result = await CourseCohortService(db).preview_schedule(
            CohortSchedulePreviewRequest(
                course_id=course.id,
                start_date=date(2026, 9, 8),
                default_duration_minutes=90,
                classes=moves if moved else None,
            ),
            ORG,
        )

        lengths = [c["scheduled_end"] - c["scheduled_start"] for c in result["classes"]]
        assert lengths == [timedelta(minutes=180), timedelta(minutes=90)]

    async def test_resolves_every_offset_into_a_real_date(self):
        course = _course()
        syllabus = [
            (_klass(1, course.id, 0), _course("Orientation")),
            (_klass(2, course.id, 1), _course("SCBA")),
            (_klass(3, course.id, 3), _course("Ladders")),
        ]
        db = RecordingSession([_one(course), _rows(syllabus), _one("America/New_York")])
        svc = CourseCohortService(db)

        result = await svc.preview_schedule(
            CohortSchedulePreviewRequest(
                course_id=course.id, start_date=date(2026, 9, 8)
            ),
            ORG,
        )

        # "Class B the day after A, class C two days later" — exactly the shape
        # the officer described.
        assert [c["scheduled_start"].date() for c in result["classes"]] == [
            date(2026, 9, 8),
            date(2026, 9, 9),
            date(2026, 9, 11),
        ]
        # 19:00 EDT is 23:00 UTC.
        assert result["classes"][0]["scheduled_start"].hour == 23
        assert result["timezone"] == "America/New_York"
        assert result["course_name"] == "Recruit School"

    async def test_reports_a_roll_warning_per_class(self):
        course = _course()
        # Offset 4 from Tuesday 2026-09-08 lands on Saturday the 12th.
        syllabus = [(_klass(1, course.id, 4), _course("SCBA"))]
        db = RecordingSession([_one(course), _rows(syllabus), _one("America/New_York")])
        svc = CourseCohortService(db)

        result = await svc.preview_schedule(
            CohortSchedulePreviewRequest(
                course_id=course.id,
                start_date=date(2026, 9, 8),
                date_roll_policy="next_business_day",
            ),
            ORG,
        )

        assert result["classes"][0]["scheduled_start"].date() == date(2026, 9, 14)
        assert any("weekend" in w for w in result["classes"][0]["warnings"])

    async def test_flags_an_archived_catalog_course(self):
        course = _course()
        syllabus = [(_klass(1, course.id, 0), _course("Retired Class", active=False))]
        db = RecordingSession([_one(course), _rows(syllabus), _one("America/New_York")])
        svc = CourseCohortService(db)

        result = await svc.preview_schedule(
            CohortSchedulePreviewRequest(
                course_id=course.id, start_date=date(2026, 9, 8)
            ),
            ORG,
        )

        assert any("archived" in w for w in result["classes"][0]["warnings"])

    async def test_suggests_federal_holidays_inside_the_course_span(self):
        course = _course()
        syllabus = [
            (_klass(1, course.id, 0), _course("A")),
            (_klass(2, course.id, 60), _course("B")),
        ]
        db = RecordingSession([_one(course), _rows(syllabus), _one("America/New_York")])
        svc = CourseCohortService(db)

        result = await svc.preview_schedule(
            CohortSchedulePreviewRequest(
                course_id=course.id, start_date=date(2026, 9, 1)
            ),
            ORG,
        )

        # Labor Day 2026 falls inside a course running September into November.
        assert "2026-09-07" in result["suggested_blackout_dates"]

    async def test_creates_nothing(self):
        course = _course()
        db = RecordingSession(
            [
                _one(course),
                _rows([(_klass(1, course.id, 0), _course("A"))]),
                _one("America/New_York"),
            ]
        )
        svc = CourseCohortService(db)

        await svc.preview_schedule(
            CohortSchedulePreviewRequest(
                course_id=course.id, start_date=date(2026, 9, 8)
            ),
            ORG,
        )

        assert db.added == []
        assert db.commit.await_count == 0

    async def test_empty_syllabus_raises(self):
        course = _course()
        db = RecordingSession([_one(course), _rows([])])
        svc = CourseCohortService(db)

        with pytest.raises(ValueError, match="no classes"):
            await svc.preview_schedule(
                CohortSchedulePreviewRequest(
                    course_id=course.id, start_date=date(2026, 9, 8)
                ),
                ORG,
            )

    async def test_unknown_course_raises(self):
        db = RecordingSession([_one(None)])
        svc = CourseCohortService(db)

        with pytest.raises(ValueError, match="not found"):
            await svc.preview_schedule(
                CohortSchedulePreviewRequest(
                    course_id=uuid4(), start_date=date(2026, 9, 8)
                ),
                ORG,
            )


class TestCreateCohort:
    def _db_for_generation(self, course, syllabus, tz="America/New_York"):
        return RecordingSession([_one(course), _rows(syllabus), _one(tz)])

    async def test_generates_one_class_row_per_syllabus_row(self):
        course = _course()
        syllabus = [
            (_klass(1, course.id, 0), _course("Orientation")),
            (_klass(2, course.id, 1), _course("SCBA")),
            (_klass(3, course.id, 3), _course("Ladders")),
        ]
        db = self._db_for_generation(course, syllabus)
        patcher, session_service = _patch_session_service()
        svc = CourseCohortService(db)

        with patcher:
            cohort, warnings = await svc.create_cohort(
                CourseCohortCreate(
                    course_id=course.id,
                    name="Recruit School — Fall 2026",
                    start_date=date(2026, 9, 8),
                ),
                ORG,
                ACTOR,
            )

        classes = db.added_of(CourseCohortClass)
        assert len(classes) == 3
        assert [c.sequence for c in classes] == [1, 2, 3]
        assert [c.scheduled_start.date() for c in classes] == [
            date(2026, 9, 8),
            date(2026, 9, 9),
            date(2026, 9, 11),
        ]
        assert cohort.status == CohortStatus.SCHEDULED
        assert cohort.generated_at is not None
        assert warnings == []

    async def test_creates_an_event_and_session_per_class(self):
        course = _course()
        syllabus = [
            (_klass(1, course.id, 0), _course("Orientation")),
            (_klass(2, course.id, 1), _course("SCBA")),
        ]
        db = self._db_for_generation(course, syllabus)
        patcher, session_service = _patch_session_service(
            [_session_stub("evt-a"), _session_stub("evt-b")]
        )
        svc = CourseCohortService(db)

        with patcher:
            await svc.create_cohort(
                CourseCohortCreate(
                    course_id=course.id,
                    name="Fall 2026",
                    start_date=date(2026, 9, 8),
                ),
                ORG,
                ACTOR,
            )

        assert session_service.create_training_session.await_count == 2
        assert [c.event_id for c in db.added_of(CourseCohortClass)] == [
            "evt-a",
            "evt-b",
        ]

    async def test_generation_is_a_single_transaction(self):
        """Sessions are created with commit=False so a failure rolls back whole.

        Otherwise a syllabus that fails on class 8 would leave seven events on
        the department calendar with no cohort to manage them.
        """
        course = _course()
        syllabus = [(_klass(i, course.id, i - 1), _course(f"C{i}")) for i in (1, 2, 3)]
        db = self._db_for_generation(course, syllabus)
        patcher, session_service = _patch_session_service()
        svc = CourseCohortService(db)

        with patcher:
            await svc.create_cohort(
                CourseCohortCreate(
                    course_id=course.id, name="Fall", start_date=date(2026, 9, 8)
                ),
                ORG,
                ACTOR,
            )

        assert db.commit.await_count == 1
        for call in session_service.create_training_session.await_args_list:
            assert call.kwargs["commit"] is False

    @pytest.mark.parametrize(
        "explicit_end", [False, True], ids=["start-only", "paired"]
    )
    async def test_per_class_date_override_sets_generated_session_times(
        self, explicit_end
    ):
        course = _course()
        klass = _klass(1, course.id, 0)
        db = self._db_for_generation(course, [(klass, _course("SCBA"))])
        patcher, session_service = _patch_session_service()
        svc = CourseCohortService(db)
        moved = datetime(2026, 10, 1, 18, 0, tzinfo=timezone.utc)
        expected_end = moved + timedelta(hours=2 if explicit_end else 3)

        with patcher:
            await svc.create_cohort(
                CourseCohortCreate(
                    course_id=course.id,
                    name="Fall",
                    start_date=date(2026, 9, 8),
                    classes=[
                        CohortClassOverride(
                            course_class_id=klass.id,
                            scheduled_start=moved,
                            scheduled_end=expected_end if explicit_end else None,
                        )
                    ],
                ),
                ORG,
                ACTOR,
            )

        generated_class = db.added_of(CourseCohortClass)[0]
        assert generated_class.scheduled_start == moved
        assert generated_class.scheduled_end == expected_end
        payload = session_service.create_training_session.await_args.kwargs[
            "session_data"
        ]
        assert payload.start_datetime == moved
        assert payload.end_datetime == expected_end

    async def test_skipped_classes_are_not_generated(self):
        course = _course()
        keep, drop = _klass(1, course.id, 0), _klass(2, course.id, 1)
        db = self._db_for_generation(
            course, [(keep, _course("A")), (drop, _course("B"))]
        )
        patcher, _ = _patch_session_service()
        svc = CourseCohortService(db)

        with patcher:
            await svc.create_cohort(
                CourseCohortCreate(
                    course_id=course.id,
                    name="Fall",
                    start_date=date(2026, 9, 8),
                    classes=[CohortClassOverride(course_class_id=drop.id, skip=True)],
                ),
                ORG,
                ACTOR,
            )

        classes = db.added_of(CourseCohortClass)
        assert len(classes) == 1
        # Sequences stay contiguous even though a syllabus row was skipped.
        assert classes[0].sequence == 1
        assert classes[0].course_class_id == keep.id

    async def test_certification_flag_reaches_the_generated_session(self):
        """A syllabus class marked credit-only must not advance a certificate.

        The flag is the whole point for a recruit school: an informal in-house
        drill still earns hours, but should not count toward a certificate the
        certifying body would not accept it for.
        """
        course = _course()
        klass = _klass(1, course.id, 0)
        klass.counts_toward_certification = False
        db = self._db_for_generation(course, [(klass, _course("SCBA"))])
        patcher, session_service = _patch_session_service()
        svc = CourseCohortService(db)

        with patcher:
            await svc.create_cohort(
                CourseCohortCreate(
                    course_id=course.id, name="Fall", start_date=date(2026, 9, 8)
                ),
                ORG,
                ACTOR,
            )

        assert db.added_of(CourseCohortClass)[0].counts_toward_certification is False
        payload = session_service.create_training_session.await_args_list[0].kwargs[
            "session_data"
        ]
        assert payload.counts_toward_certification is False

    async def test_certification_flag_defaults_to_counting(self):
        course = _course()
        db = self._db_for_generation(
            course, [(_klass(1, course.id, 0), _course("SCBA"))]
        )
        patcher, session_service = _patch_session_service()
        svc = CourseCohortService(db)

        with patcher:
            await svc.create_cohort(
                CourseCohortCreate(
                    course_id=course.id, name="Fall", start_date=date(2026, 9, 8)
                ),
                ORG,
                ACTOR,
            )

        payload = session_service.create_training_session.await_args_list[0].kwargs[
            "session_data"
        ]
        assert payload.counts_toward_certification is True

    async def test_a_failing_class_is_reported_not_fatal(self):
        course = _course()
        db = self._db_for_generation(
            course, [(_klass(1, course.id, 0), _course("SCBA"))]
        )
        patcher, _ = _patch_session_service(error="Location is already booked")
        svc = CourseCohortService(db)

        with patcher:
            cohort, warnings = await svc.create_cohort(
                CourseCohortCreate(
                    course_id=course.id, name="Fall", start_date=date(2026, 9, 8)
                ),
                ORG,
                ACTOR,
            )

        assert any("already booked" in w for w in warnings)
        # The class row still exists with no event, so regenerate can repair it.
        assert db.added_of(CourseCohortClass)[0].event_id is None

    async def test_empty_syllabus_raises_before_anything_is_written(self):
        course = _course()
        db = RecordingSession([_one(course), _rows([])])
        svc = CourseCohortService(db)

        with pytest.raises(ValueError, match="no classes"):
            await svc.create_cohort(
                CourseCohortCreate(
                    course_id=course.id, name="Fall", start_date=date(2026, 9, 8)
                ),
                ORG,
                ACTOR,
            )
        assert db.added == []
        assert db.commit.await_count == 0

    async def test_course_from_another_org_is_not_found(self):
        db = RecordingSession([_one(None)])
        svc = CourseCohortService(db)

        with pytest.raises(ValueError, match="not found"):
            await svc.create_cohort(
                CourseCohortCreate(
                    course_id=uuid4(), name="Fall", start_date=date(2026, 9, 8)
                ),
                ORG,
                ACTOR,
            )


class TestRosterOnGeneration:
    async def test_members_are_added_enrolled_and_rsvpd(self):
        course = _course()
        program_id = str(uuid4())
        user_a, user_b = uuid4(), uuid4()
        klass = _klass(1, course.id, 0)

        db = RecordingSession(
            [
                _one(course),  # course lookup
                _rows([(klass, _course("SCBA"))]),  # syllabus
                _one("America/New_York"),  # org timezone
                _one(program_id),  # assert_in_org: program
                _scalars(
                    [MagicMock(id=str(user_a)), MagicMock(id=str(user_b))]
                ),  # valid users
                _scalars([]),  # existing roster
                _one(None),  # pipeline's prerequisite programs: none
                _scalars([MagicMock(id=str(uuid4()))]),  # existing enrolment (user a)
                _scalars([MagicMock(id=str(uuid4()))]),  # existing enrolment (user b)
                _scalars([_cohort_class(_cohort(course.id), 1)]),  # classes to invite
                _rows([]),  # existing RSVPs
            ]
        )
        patcher, _ = _patch_session_service()
        svc = CourseCohortService(db)

        with patcher:
            await svc.create_cohort(
                CourseCohortCreate(
                    course_id=course.id,
                    name="Fall",
                    start_date=date(2026, 9, 8),
                    program_id=program_id,
                    member_user_ids=[user_a, user_b],
                ),
                ORG,
                ACTOR,
            )

        members = db.added_of(CourseCohortMember)
        assert {m.user_id for m in members} == {str(user_a), str(user_b)}
        assert all(m.status == CohortMemberStatus.ACTIVE for m in members)
        # Two members × one class = two RSVPs, so the classes hit their calendars.
        assert len(db.added_of(EventRSVP)) == 2


class TestRegenerateMissing:
    async def test_only_classes_without_an_event_are_created(self):
        cohort = _cohort(str(uuid4()))
        pending = _cohort_class(cohort, 2, event_id=None)
        db = RecordingSession(
            [
                _one(cohort),
                _scalars([pending]),
                _one(None),  # class course lookup
                _scalars([]),  # roster
            ]
        )
        patcher, session_service = _patch_session_service([_session_stub("evt-new")])
        svc = CourseCohortService(db)

        with patcher:
            created, warnings = await svc.regenerate_missing(cohort.id, ORG, ACTOR)

        assert created == 1
        assert pending.event_id == "evt-new"
        assert session_service.create_training_session.await_count == 1

    async def test_rerunning_a_complete_cohort_creates_nothing(self):
        cohort = _cohort(str(uuid4()))
        # The query filters event_id IS NULL, so a fully generated cohort
        # returns no rows and nothing is created — regeneration is idempotent.
        db = RecordingSession([_one(cohort), _scalars([])])
        patcher, session_service = _patch_session_service()
        svc = CourseCohortService(db)

        with patcher:
            created, warnings = await svc.regenerate_missing(cohort.id, ORG, ACTOR)

        assert created == 0
        assert session_service.create_training_session.await_count == 0

    async def test_unknown_cohort_raises(self):
        db = RecordingSession([_one(None)])
        svc = CourseCohortService(db)
        with pytest.raises(ValueError, match="Cohort not found"):
            await svc.regenerate_missing(uuid4(), ORG, ACTOR)


class TestRescheduleAndCancel:
    async def test_reschedule_moves_the_class_and_its_event(self):
        cohort = _cohort(str(uuid4()))
        row = _cohort_class(cohort, 1)
        db = RecordingSession([_one(row)])
        svc = CourseCohortService(db)
        new_start = datetime(2026, 10, 5, 23, 0, tzinfo=timezone.utc)

        with patch(
            "app.services.course_cohort_service.EventService"
        ) as event_service_cls:
            event_service_cls.return_value.update_event = AsyncMock()
            event_service_cls.return_value.complete_deferred_writes = AsyncMock()
            updated = await svc.reschedule_class(
                row.id,
                CohortClassReschedule(
                    scheduled_start=new_start,
                    scheduled_end=new_start + timedelta(hours=3),
                ),
                ORG,
                ACTOR,
            )
            event_service_cls.return_value.update_event.assert_awaited_once()

        assert updated.scheduled_start == new_start

    async def test_reschedule_of_a_cancelled_class_is_rejected(self):
        cohort = _cohort(str(uuid4()))
        row = _cohort_class(cohort, 1, status=CohortClassStatus.CANCELLED)
        db = RecordingSession([_one(row)])
        svc = CourseCohortService(db)
        start = datetime(2026, 10, 5, 23, 0, tzinfo=timezone.utc)

        with pytest.raises(ValueError, match="cancelled"):
            await svc.reschedule_class(
                row.id,
                CohortClassReschedule(
                    scheduled_start=start, scheduled_end=start + timedelta(hours=1)
                ),
                ORG,
                ACTOR,
            )

    async def test_cancel_cancels_the_event_rather_than_deleting_it(self):
        cohort = _cohort(str(uuid4()))
        row = _cohort_class(cohort, 1)
        event = MagicMock(id=row.event_id, is_cancelled=False)
        svc = CourseCohortService(RecordingSession([_one(row)]))
        svc._refuse_private_events = AsyncMock()
        svc._class_events = AsyncMock(return_value={row.event_id: event})

        with patch(
            "app.services.course_cohort_service.EventService"
        ) as event_service_cls:
            event_service_cls.return_value.cancel_event = AsyncMock()
            updated = await svc.cancel_class(row.id, "Instructor ill", ORG, ACTOR)
            # Members who RSVP'd must see a cancellation, not a vanished event.
            event_service_cls.return_value.cancel_event.assert_awaited_once()

        assert updated.status == CohortClassStatus.CANCELLED
        assert updated.cancellation_reason == "Instructor ill"


_NY = ZoneInfo("America/New_York")


def _shift_queue(cohort, rows, locked_events=()):
    """Results `shift_remaining` consumes, in order.

    `get_cohort`, the class list, then the attendance pre-check's event lookup.
    The department's zone does not appear here: `_utc_department` above mocks
    the resolver module-wide, so that lookup issues no query.
    """
    return RecordingSession(
        [
            _one(cohort),
            _scalars(rows),
            _scalars(list(locked_events)),
        ]
    )


class TestShiftRemaining:
    async def test_moves_each_class_by_the_requested_days(self):
        cohort = _cohort(str(uuid4()))
        first = _cohort_class(
            cohort, 1, start=datetime(2026, 10, 1, 23, 0, tzinfo=timezone.utc)
        )
        second = _cohort_class(
            cohort, 2, start=datetime(2026, 10, 3, 23, 0, tzinfo=timezone.utc)
        )
        db = _shift_queue(cohort, [first, second])
        svc = CourseCohortService(db)

        with patch(
            "app.services.course_cohort_service.EventService"
        ) as event_service_cls:
            event_service_cls.return_value.update_event = AsyncMock()
            event_service_cls.return_value.complete_deferred_writes = AsyncMock()
            moved = await svc.shift_remaining(
                cohort.id, CohortShiftRequest(days=7), ORG, ACTOR
            )

        assert moved == 2
        assert first.scheduled_start.date() == date(2026, 10, 8)
        assert second.scheduled_start.date() == date(2026, 10, 10)
        # Duration is preserved — the whole window slides.
        assert (first.scheduled_end - first.scheduled_start) == timedelta(hours=3)

    async def test_negative_days_pull_the_schedule_forward(self):
        cohort = _cohort(str(uuid4()))
        row = _cohort_class(
            cohort, 1, start=datetime(2026, 10, 8, 23, 0, tzinfo=timezone.utc)
        )
        db = _shift_queue(cohort, [row])
        svc = CourseCohortService(db)

        with patch(
            "app.services.course_cohort_service.EventService"
        ) as event_service_cls:
            event_service_cls.return_value.update_event = AsyncMock()
            event_service_cls.return_value.complete_deferred_writes = AsyncMock()
            await svc.shift_remaining(
                cohort.id, CohortShiftRequest(days=-2), ORG, ACTOR
            )

        assert row.scheduled_start.date() == date(2026, 10, 6)

    @pytest.mark.parametrize("from_sequence", [None, 1, 3])
    async def test_a_class_whose_date_has_passed_never_moves(self, from_sequence):
        """CC-7. ``from_sequence`` narrows the future-only bound; it used to
        replace it, so ``from_sequence=1`` moved classes members had attended.
        Owner decision: both bounds apply."""
        cohort = _cohort(str(uuid4()))
        db = _shift_queue(cohort, [])
        svc = CourseCohortService(db)

        with patch(
            "app.services.course_cohort_service.EventService"
        ) as event_service_cls:
            event_service_cls.return_value.complete_deferred_writes = AsyncMock()
            await svc.shift_remaining(
                cohort.id,
                CohortShiftRequest(days=7, from_sequence=from_sequence),
                ORG,
                ACTOR,
            )

        class_query = str(db.statements[1])
        assert "course_cohort_classes.scheduled_start >" in class_query
        if from_sequence:
            assert "course_cohort_classes.sequence >=" in class_query

    async def test_zero_days_is_rejected_by_the_schema(self):
        with pytest.raises(ValueError, match="must not be zero"):
            CohortShiftRequest(days=0)

    @pytest.mark.parametrize("days", [14, -14, 1, -1])
    async def test_a_shift_of_up_to_two_weeks_either_way_is_accepted(self, days):
        assert CohortShiftRequest(days=days).days == days

    @pytest.mark.parametrize("days", [15, -15, 365, -365, 2**31])
    async def test_a_shift_of_more_than_two_weeks_is_rejected_by_the_schema(self, days):
        with pytest.raises(ValueError, match="14"):
            CohortShiftRequest(days=days)

    async def test_a_shift_across_the_dst_change_keeps_the_local_class_time(
        self, monkeypatch
    ):
        """CC-5. A weather delay moves the date, never the hour.

        19:00 on 29 October is 23:00 UTC under EDT. Seven days on the zone is
        EST, so adding the delta to the UTC instant leaves 23:00 UTC reading
        **18:00** local — every member's class quietly an hour earlier, and the
        generated event moved with it. Asserting on `.date()` alone, as the two
        tests above do, cannot see this: only the wall clock shows it.

        This test has to name its own zone. `_utc_department` pins the resolver
        to UTC for the whole module, and under UTC a local-day shift and a
        UTC-instant shift are the same operation — so left on the module
        default this assertion would be unsatisfiable rather than merely weak
        (CLAUDE.md pitfall #28a).
        """
        monkeypatch.setattr(
            "app.services.course_cohort_service.resolve_scheduling_timezone",
            AsyncMock(return_value=_NY),
        )
        cohort = _cohort(str(uuid4()))
        start_local = datetime(2026, 10, 29, 19, 0, tzinfo=_NY)
        row = _cohort_class(cohort, 1, start=start_local.astimezone(timezone.utc))
        db = _shift_queue(cohort, [row])
        svc = CourseCohortService(db)

        with patch(
            "app.services.course_cohort_service.EventService"
        ) as event_service_cls:
            event_service_cls.return_value.update_event = AsyncMock()
            event_service_cls.return_value.complete_deferred_writes = AsyncMock()
            await svc.shift_remaining(cohort.id, CohortShiftRequest(days=7), ORG, ACTOR)

        moved_local = row.scheduled_start.astimezone(_NY)
        assert moved_local.strftime("%Y-%m-%d %H:%M") == "2026-11-05 19:00"
        # The offset really did change underneath it — otherwise this test
        # would pass against the broken arithmetic too.
        assert start_local.utcoffset() != moved_local.utcoffset()
        assert (row.scheduled_end - row.scheduled_start) == timedelta(hours=3)

    async def test_a_finalized_class_refuses_the_shift_before_moving_anything(self):
        """CC-6. The refusal has to arrive before the first write.

        `_sync_event` goes through `EventService.update_event`, which commits on
        this same session. A lock found partway down the list would therefore
        leave the earlier classes moved *and committed* while the endpoint
        returns a 409 saying nothing happened — a half-shifted schedule the
        officer has no way to see.
        """
        cohort = _cohort(str(uuid4()))
        first = _cohort_class(
            cohort, 1, start=datetime(2026, 10, 1, 23, 0, tzinfo=timezone.utc)
        )
        second = _cohort_class(
            cohort, 2, start=datetime(2026, 10, 3, 23, 0, tzinfo=timezone.utc)
        )
        untouched = first.scheduled_start
        finalized = Event(
            id="evt-1",
            organization_id=str(ORG),
            title="Class 1",
            attendance_finalized_at=datetime(2026, 10, 2, 0, 0, tzinfo=timezone.utc),
        )
        db = _shift_queue(cohort, [first, second], locked_events=[finalized])
        svc = CourseCohortService(db)

        with patch(
            "app.services.course_cohort_service.EventService"
        ) as event_service_cls:
            event_service_cls.return_value.update_event = AsyncMock()
            event_service_cls.return_value.complete_deferred_writes = AsyncMock()
            with pytest.raises(ValueError, match="ATTENDANCE_LOCKED"):
                await svc.shift_remaining(
                    cohort.id, CohortShiftRequest(days=7), ORG, ACTOR
                )
            event_service_cls.return_value.update_event.assert_not_awaited()

        assert first.scheduled_start == untouched
        db.commit.assert_not_awaited()


class TestRosterManagement:
    async def test_remove_member_is_a_soft_withdrawal(self):
        member = CourseCohortMember(
            id=str(uuid4()),
            organization_id=str(ORG),
            cohort_id=str(uuid4()),
            user_id=str(uuid4()),
            status=CohortMemberStatus.ACTIVE,
        )
        db = RecordingSession([_one(member)])
        svc = CourseCohortService(db)

        await svc.remove_member(member.cohort_id, member.user_id, ORG)

        # Credit already earned must survive a roster removal.
        assert member.status == CohortMemberStatus.WITHDRAWN
        assert member.withdrawn_at is not None

    async def test_withdrawal_clears_upcoming_classes_from_the_calendar(self):
        """A withdrawn member must not stay on the attendee list.

        Left in place, the remaining classes keep showing on their calendar and
        they count as an expected no-show for every one of them.
        """
        member = CourseCohortMember(
            id=str(uuid4()),
            organization_id=str(ORG),
            cohort_id=str(uuid4()),
            user_id=str(uuid4()),
            status=CohortMemberStatus.ACTIVE,
        )
        future_rsvp = EventRSVP(
            id=str(uuid4()),
            organization_id=str(ORG),
            event_id="evt-future",
            user_id=member.user_id,
        )
        db = RecordingSession(
            [_one(member), _scalars(["evt-future"]), _scalars([future_rsvp])]
        )
        svc = CourseCohortService(db)

        await svc.remove_member(member.cohort_id, member.user_id, ORG)

        assert member.status == CohortMemberStatus.WITHDRAWN
        assert db.deleted == [future_rsvp]
        # The RSVP query must exclude anyone who already checked in — that is a
        # training record, not a calendar entry.
        assert "checked_in" in str(db.statements[2]).lower()
        # ...and must only look at classes that have not started.
        assert "scheduled_start >" in str(db.statements[1]).lower()

    async def test_remove_unknown_member_raises(self):
        db = RecordingSession([_one(None)])
        svc = CourseCohortService(db)
        with pytest.raises(ValueError, match="not on this cohort"):
            await svc.remove_member(uuid4(), uuid4(), ORG)

    async def test_existing_roster_members_are_not_duplicated(self):
        cohort = _cohort(str(uuid4()))
        user_id = uuid4()
        db = RecordingSession(
            [
                _one(cohort),
                _scalars([MagicMock(id=str(user_id))]),  # valid users
                _scalars(  # already on the roster
                    [
                        CourseCohortMember(
                            user_id=str(user_id), status=CohortMemberStatus.ACTIVE
                        )
                    ]
                ),
            ]
        )
        svc = CourseCohortService(db)

        added, warnings = await svc.add_members(
            cohort.id,
            CohortMemberAdd(user_ids=[user_id], enroll_in_program=False),
            ORG,
            ACTOR,
        )

        assert added == []
        assert db.added_of(CourseCohortMember) == []

    async def test_a_late_joiner_is_only_invited_to_classes_still_to_come(self):
        """Adding a member mid-course must not backfill past classes.

        RSVPing them to classes that already ran would put those sessions on
        their calendar and list them as an expected attendee for training they
        could not have made.
        """
        cohort = _cohort(str(uuid4()))
        user_id = uuid4()
        db = RecordingSession(
            [
                _one(cohort),
                _scalars([MagicMock(id=str(user_id), username="dana")]),
                _scalars([]),  # nobody on the roster yet
                _scalars([]),  # the future-only class query
            ]
        )
        svc = CourseCohortService(db)

        await svc.add_members(
            cohort.id,
            CohortMemberAdd(user_ids=[user_id], enroll_in_program=False),
            ORG,
            ACTOR,
        )

        # The class query must carry a lower bound on scheduled_start; without
        # it every past class would be swept in.
        class_queries = [
            q
            for q in (str(st).lower() for st in db.statements)
            if "course_cohort_classes" in q
        ]
        assert class_queries, "no query against the cohort's classes was issued"
        assert any("scheduled_start >" in q for q in class_queries)

    async def test_generation_invites_the_roster_to_every_class(self):
        """Generation is the opposite case — no future filter.

        A cohort entered after the fact (back-dated for the record) must still
        record its full roster against every class.
        """
        course = _course()
        klass = _klass(1, course.id, 0)
        user_id = uuid4()
        db = RecordingSession(
            [
                _one(course),
                _rows([(klass, _course("SCBA"))]),
                _one("America/New_York"),
                _scalars([MagicMock(id=str(user_id), username="dana")]),
                _scalars([]),
                _scalars([_cohort_class(_cohort(course.id), 1)]),
                _rows([]),
            ]
        )
        patcher, _ = _patch_session_service()
        svc = CourseCohortService(db)

        with patcher:
            await svc.create_cohort(
                CourseCohortCreate(
                    course_id=course.id,
                    name="Backfilled 2025",
                    start_date=date(2025, 9, 8),
                    member_user_ids=[user_id],
                ),
                ORG,
                ACTOR,
            )

        class_queries = [
            q
            for q in (str(st).lower() for st in db.statements)
            if "course_cohort_classes" in q
        ]
        assert class_queries, "no query against the cohort's classes was issued"
        assert not any("scheduled_start >" in q for q in class_queries)
        assert len(db.added_of(EventRSVP)) == 1

    async def test_a_member_from_another_org_is_reported_not_added(self):
        cohort = _cohort(str(uuid4()))
        db = RecordingSession(
            [
                _one(cohort),
                _scalars([]),  # org-scoped user lookup finds nothing
                _scalars([]),
            ]
        )
        svc = CourseCohortService(db)

        added, warnings = await svc.add_members(
            cohort.id,
            CohortMemberAdd(user_ids=[uuid4()], enroll_in_program=False),
            ORG,
            ACTOR,
        )

        assert added == []
        assert any("not in this organization" in w for w in warnings)


class TestShiftIsOneTransaction:
    async def test_a_refusal_partway_moves_nothing(self):
        """A room taken on the new date for the second class used to leave
        the first already moved and committed behind the error."""
        cohort = _cohort(str(uuid4()))
        first = _cohort_class(
            cohort, 1, start=datetime(2026, 10, 1, 23, 0, tzinfo=timezone.utc)
        )
        second = _cohort_class(
            cohort, 2, start=datetime(2026, 10, 3, 23, 0, tzinfo=timezone.utc)
        )
        db = _shift_queue(cohort, [first, second])
        svc = CourseCohortService(db)

        with patch(
            "app.services.course_cohort_service.EventService"
        ) as event_service_cls:
            event_service_cls.return_value.update_event = AsyncMock(
                side_effect=[None, ValueError("Location is already booked")]
            )
            event_service_cls.return_value.complete_deferred_writes = AsyncMock()
            with pytest.raises(ValueError, match="already booked"):
                await svc.shift_remaining(
                    cohort.id, CohortShiftRequest(days=7), ORG, ACTOR
                )
            update_event = event_service_cls.return_value.update_event
            assert all(c.kwargs["defer_commit"] for c in update_event.await_args_list)

        db.commit.assert_not_awaited()
        db.rollback.assert_awaited_once()


def _class_event(event_id, finalized=False, cancelled=False):
    return SimpleNamespace(
        id=event_id,
        is_cancelled=cancelled,
        attendance_finalized_at=(
            datetime(2026, 9, 1, tzinfo=timezone.utc) if finalized else None
        ),
        custom_fields={},
    )


class TestCancelCohort:
    def _cancel_setup(self, events):
        cohort = _cohort(str(uuid4()))
        first = _cohort_class(cohort, 1, event_id="evt-1")
        second = _cohort_class(cohort, 2, event_id="evt-2")
        db = RecordingSession(
            [_one(cohort), _scalars([first, second]), _scalars(events)]
        )
        return cohort, first, second, db

    async def test_cancels_the_cohort_and_its_remaining_classes(self):
        cohort, first, second, db = self._cancel_setup(
            [_class_event("evt-1"), _class_event("evt-2")]
        )
        svc = CourseCohortService(db)

        with patch(
            "app.services.course_cohort_service.EventService"
        ) as event_service_cls:
            event_service_cls.return_value.cancel_event = AsyncMock()
            event_service_cls.return_value.complete_deferred_writes = AsyncMock()
            result = await svc.cancel_cohort(cohort.id, "Class cancelled", ORG, ACTOR)
            cancel_event = event_service_cls.return_value.cancel_event
            assert cancel_event.await_count == 2
            # One transaction: each cancellation is deferred, then one commit.
            assert all(c.kwargs["defer_commit"] for c in cancel_event.await_args_list)
            event_service_cls.return_value.complete_deferred_writes.assert_awaited_once()

        db.commit.assert_awaited_once()
        assert result.status == CohortStatus.CANCELLED
        assert all(c.status == CohortClassStatus.CANCELLED for c in (first, second))

    async def test_a_finalized_class_refuses_the_whole_cancellation_first(self):
        cohort, first, second, db = self._cancel_setup(
            [_class_event("evt-1"), _class_event("evt-2", finalized=True)]
        )
        svc = CourseCohortService(db)

        with patch(
            "app.services.course_cohort_service.EventService"
        ) as event_service_cls:
            event_service_cls.return_value.cancel_event = AsyncMock()
            with pytest.raises(ValueError, match="1 class"):
                await svc.cancel_cohort(cohort.id, "Class cancelled", ORG, ACTOR)
            event_service_cls.return_value.cancel_event.assert_not_awaited()

        db.commit.assert_not_awaited()
        assert cohort.status != CohortStatus.CANCELLED
        assert first.status == CohortClassStatus.SCHEDULED

    async def test_an_event_already_cancelled_is_left_as_it_is(self):
        cohort, _first, _second, db = self._cancel_setup(
            [_class_event("evt-1", cancelled=True), _class_event("evt-2")]
        )
        svc = CourseCohortService(db)

        with patch(
            "app.services.course_cohort_service.EventService"
        ) as event_service_cls:
            event_service_cls.return_value.cancel_event = AsyncMock()
            event_service_cls.return_value.complete_deferred_writes = AsyncMock()
            await svc.cancel_cohort(cohort.id, "Class cancelled", ORG, ACTOR)
            cancel_event = event_service_cls.return_value.cancel_event
            assert [c.kwargs["event_id"] for c in cancel_event.await_args_list] == [
                "evt-2"
            ]

    async def test_a_failure_partway_rolls_every_cancellation_back(self):
        cohort, _first, _second, db = self._cancel_setup(
            [_class_event("evt-1"), _class_event("evt-2")]
        )
        svc = CourseCohortService(db)

        with patch(
            "app.services.course_cohort_service.EventService"
        ) as event_service_cls:
            event_service_cls.return_value.cancel_event = AsyncMock(
                side_effect=[None, ValueError("boom")]
            )
            event_service_cls.return_value.complete_deferred_writes = AsyncMock()
            with pytest.raises(ValueError, match="boom"):
                await svc.cancel_cohort(cohort.id, "Class cancelled", ORG, ACTOR)
            event_service_cls.return_value.complete_deferred_writes.assert_not_awaited()

        db.commit.assert_not_awaited()
        db.rollback.assert_awaited_once()


class TestUpdateCohort:
    async def test_blackout_dates_are_reassigned_not_mutated_in_place(self):
        """Plain JSON columns do not track in-place mutation.

        Assigning a fresh list is what makes SQLAlchemy emit the UPDATE; an
        in-place edit of the existing list would silently no-op.
        """
        cohort = _cohort(str(uuid4()), blackout_dates=["2026-11-26"])
        original = cohort.blackout_dates
        db = RecordingSession([_one(cohort)])
        svc = CourseCohortService(db)

        updated = await svc.update_cohort(
            cohort.id,
            CourseCohortUpdate(blackout_dates=["2026-11-26", "2026-12-25"]),
            ORG,
        )

        assert updated.blackout_dates == ["2026-11-26", "2026-12-25"]
        assert updated.blackout_dates is not original

    async def test_status_string_is_coerced_to_the_enum(self):
        cohort = _cohort(str(uuid4()))
        db = RecordingSession([_one(cohort)])
        svc = CourseCohortService(db)

        updated = await svc.update_cohort(
            cohort.id, CourseCohortUpdate(status="in_progress"), ORG
        )

        assert updated.status == CohortStatus.IN_PROGRESS

    async def test_unknown_cohort_raises(self):
        db = RecordingSession([_one(None)])
        svc = CourseCohortService(db)
        with pytest.raises(ValueError, match="Cohort not found"):
            await svc.update_cohort(uuid4(), CourseCohortUpdate(name="X"), ORG)


class TestAdHocClass:
    async def test_adds_a_class_that_was_never_on_the_syllabus(self):
        cohort = _cohort(str(uuid4()))
        subject = _course("Make-up SCBA")
        start = datetime(2026, 11, 2, 23, 0, tzinfo=timezone.utc)
        db = RecordingSession(
            [
                _one(cohort),
                _one(subject),
                _scalar(3),  # existing class count
                _scalar(3),  # max sequence
                _scalars([]),  # roster to invite
            ]
        )
        patcher, _ = _patch_session_service([_session_stub("evt-adhoc")])
        svc = CourseCohortService(db)

        with patcher:
            created = await svc.add_ad_hoc_class(
                cohort.id,
                CohortAdHocClassCreate(
                    title="Make-up SCBA",
                    class_course_id=subject.id,
                    scheduled_start=start,
                    scheduled_end=start + timedelta(hours=2),
                ),
                ORG,
                ACTOR,
            )

        # No syllabus row: this class exists only for this cohort.
        assert created.course_class_id is None
        assert created.sequence == 4
        assert created.event_id == "evt-adhoc"

    async def test_rejects_a_course_from_another_org(self):
        cohort = _cohort(str(uuid4()))
        db = RecordingSession([_one(cohort), _one(None)])
        svc = CourseCohortService(db)
        start = datetime(2026, 11, 2, 23, 0, tzinfo=timezone.utc)

        with pytest.raises(ValueError, match="Invalid class course"):
            await svc.add_ad_hoc_class(
                cohort.id,
                CohortAdHocClassCreate(
                    title="X",
                    class_course_id=uuid4(),
                    scheduled_start=start,
                    scheduled_end=start + timedelta(hours=1),
                ),
                ORG,
                ACTOR,
            )

    async def test_rejects_a_training_category_from_another_org(self):
        # XC-1: category_id/requirement_id/phase_id flow into the generated
        # TrainingSession, so the ad-hoc path must validate them in-org like the
        # syllabus path — not just instructor/location.
        cohort = _cohort(str(uuid4()))
        subject = _course("Make-up SCBA")
        # cohort fetch, _get_course, then the category in-org lookup -> None.
        db = RecordingSession([_one(cohort), _one(subject), _one(None)])
        svc = CourseCohortService(db)
        start = datetime(2026, 11, 2, 23, 0, tzinfo=timezone.utc)

        with pytest.raises(ValueError, match="Invalid training category"):
            await svc.add_ad_hoc_class(
                cohort.id,
                CohortAdHocClassCreate(
                    title="Make-up SCBA",
                    class_course_id=subject.id,
                    scheduled_start=start,
                    scheduled_end=start + timedelta(hours=2),
                    category_id=uuid4(),
                ),
                ORG,
                ACTOR,
            )
        assert not db.added  # nothing persisted
