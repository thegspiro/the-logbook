"""
The administration frame, against a real database.

`tests/test_admin_hub_metrics.py` covers the registry, slot resolution and the
queue's copy without a database. Everything below needs one: the resolvers are
almost entirely SQL, and SQL is where they go wrong — a join that loses a row,
a filter that counts somebody who left, a supersede check that isn't there.
"""

import uuid
from datetime import date, datetime, time, timedelta, timezone
from typing import Any

import pytest
from sqlalchemy import select

from app.models.admin_hub import DEPARTMENT_SCOPE, AdminHubMetricPreference
from app.models.medical_screening import (
    ScreeningRecord,
    ScreeningRequirement,
    ScreeningStatus,
    ScreeningType,
)
from app.models.membership_pipeline import ProspectiveMember, ProspectStatus
from app.models.staffing_hold import HoldReason, HoldState, StaffingHold
from app.models.training import (
    TrainingCourse,
    TrainingRecord,
    TrainingStatus,
    TrainingType,
)
from app.models.user import Organization, Position, User, UserStatus
from app.schemas.admin_hub import AdminMetricSettingsUpdate
from app.services.admin_hub_service import (
    ATTENTION_METRIC_KEY,
    MODULE_REGISTRY,
    OPEN_SLOTS,
    AdminHubService,
)
from app.services.medical_screening_service import MedicalScreeningService
from app.services.training_course_links import TrainingCourseLinkService
from tests.clock_support import reread_each_test

pytestmark = [pytest.mark.integration]


# What an admin looking at the members hub actually holds. Two of the members
# metrics are permission-gated on medical_screening.view — the screenings
# metric itself, and the screening rows of the attention queue
# — and the gate is applied on the way in (save_settings
# refuses a metric the caller may not see), on the way out (_sanitize drops
# one the *reader* may not see, so a second admin reading a colleague's choice
# needs it too) and around the queue. A member holding nothing would never
# reach this screen at all: modules_for gates the frame on members.manage.
HUB_ADMIN_PERMISSIONS = ["members.manage", "medical_screening.view"]


# ── Fixtures ────────────────────────────────────────────────────────────────


async def _org(db_session, **columns) -> Organization:
    """A department that runs Medical Screening.

    Stated rather than assumed: ``medical_screening`` is an opt-in module, so
    a bare organization has it off and the screening metrics and attention
    rows correctly resolve to nothing. Every test here is about what those
    rows say once the department does run it, so the flag is part of the
    fixture — and a test that means to assert the module-off behaviour passes
    its own ``settings``.
    """
    org = Organization(
        id=str(uuid.uuid4()),
        name="Admin Hub Test Department",
        slug=f"adminhub-{uuid.uuid4().hex[:8]}",
        **{
            "timezone": "UTC",
            "settings": {
                "modules": {"medical_screening": True, "_user_configured": True}
            },
            **columns,
        },
    )
    db_session.add(org)
    await db_session.flush()
    return org


async def _member(
    db_session,
    org,
    *,
    status: UserStatus = UserStatus.ACTIVE,
    membership_type: str = "active",
    deleted: bool = False,
    permissions: list[str] | None = None,
) -> User:
    handle = uuid.uuid4().hex[:10]
    user = User(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        username=f"member-{handle}",
        email=f"{handle}@adminhub.test",
        first_name="Test",
        last_name="Member",
        password_hash="x",
        status=status,
        membership_type=membership_type,
        deleted_at=datetime.now(timezone.utc) if deleted else None,
    )
    positions: list[Position] = []
    if permissions is not None:
        position = Position(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            name=f"Role {handle}",
            slug=f"role-{handle}",
            permissions=permissions,
        )
        db_session.add(position)
        await db_session.flush()
        positions.append(position)
    # Assigned even when empty, which is the whole point. Every permission
    # check reads user.positions, and on a User built here and flushed the
    # collection is unloaded, so that read is deferred IO — which under
    # asyncio raises MissingGreenlet rather than returning "no permissions".
    # Production never hands the services a user in that state: the token
    # path loads one with selectinload(User.roles), roles being a synonym for
    # positions. Assigning here puts the fixture in the same shape.
    user.positions = positions
    db_session.add(user)
    await db_session.flush()
    return user


async def _screening(
    db_session,
    org,
    user,
    *,
    status: ScreeningStatus,
    screening_type: ScreeningType = ScreeningType.PHYSICAL_EXAM,
    scheduled: date | None = None,
    completed: date | None = None,
    expires: date | None = None,
) -> ScreeningRecord:
    # Filed against the department's requirement of this type when it has
    # exactly one, as the record form does: a record counts only toward the
    # requirement it is linked to (owner decision 2026-11-01). Create the
    # requirement before the record for the link to be made.
    matching = (
        (
            await db_session.execute(
                select(ScreeningRequirement.id).where(
                    ScreeningRequirement.organization_id == org.id,
                    ScreeningRequirement.screening_type == screening_type,
                )
            )
        )
        .scalars()
        .all()
    )
    record = ScreeningRecord(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        user_id=user.id,
        requirement_id=matching[0] if len(matching) == 1 else None,
        screening_type=screening_type,
        status=status,
        scheduled_date=scheduled,
        completed_date=completed,
        expiration_date=expires,
    )
    db_session.add(record)
    await db_session.flush()
    return record


async def _requirement(
    db_session, org, screening_type: ScreeningType, months: int | None = None
) -> ScreeningRequirement:
    requirement = ScreeningRequirement(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        name=f"{screening_type.value} requirement",
        screening_type=screening_type,
        frequency_months=months,
        is_active=True,
    )
    db_session.add(requirement)
    await db_session.flush()
    return requirement


async def _prospect(db_session, org) -> ProspectiveMember:
    """An open applicant with no screenings: not compliant, and not a member."""
    prospect = ProspectiveMember(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        first_name="Pat",
        last_name="Applicant",
        email=f"{uuid.uuid4().hex[:10]}@adminhub.test",
        status=ProspectStatus.ACTIVE,
    )
    db_session.add(prospect)
    await db_session.flush()
    return prospect


async def _queue(db_session, org, user, module_key: str = "members") -> dict:
    """Run one module's attention resolver and key the result by item key.

    Called through the resolver rather than ``get_summary``, which catches
    every exception so one broken query cannot blank the page — exactly the
    behaviour that would turn a failing test green.
    """
    ctx = await AdminHubService(db_session)._context(user)
    spec = MODULE_REGISTRY[module_key]
    items = await spec.attention(ctx)
    # What each row counts, whoever is reading: TestSummaryShape covers which
    # permission shows which rows.
    for _, resolve in spec.extra_attention:
        items.extend(await resolve(ctx))
    return {item.key: item for item in items}


#: Every department here is on UTC, so the resolvers' "today" is this one.
#: date.today() would be the host's, which differs across the dateline for
#: part of the day and would make the day-count assertions flake in CI.
def _clock() -> dict[str, Any]:
    """Read as each test starts (tests/clock_support.py), not at import."""
    today = datetime.now(timezone.utc).date()
    return {"TODAY": today}


(TODAY,) = _clock().values()
_reread_clock = reread_each_test(__name__, _clock)


@pytest.fixture(autouse=True)
def _resolvers_share_todays_date(monkeypatch):
    """Pin the service's "today" to the TODAY these rows are built from.

    TODAY is fixed when the module is imported, and the service reads the
    clock on every call. A run that crosses UTC midnight — CI starting at
    23:57 — built rows against one day and graded them against the next, and
    every age assertion was off by one.
    """
    original = AdminHubService._context

    async def pinned(self, user):
        ctx = await original(self, user)
        ctx.today = TODAY
        ctx.local_midnight = datetime.combine(TODAY, time.min, timezone.utc)
        return ctx

    monkeypatch.setattr(AdminHubService, "_context", pinned)


# ── The members queue ───────────────────────────────────────────────────────


class TestScreeningsCurrent:
    """The Screenings current tile reads the Compliance tab's roster (W71b-3).

    It used to count anyone with one unexpired passed record of any type, so
    it ignored requirements, the frequency rule, position scoping and
    waivers, and read 20% while the Compliance tab had 2 of 20 compliant.
    """

    async def _tile(self, db_session, viewer):
        ctx = await AdminHubService(db_session)._context(viewer)
        current = next(
            m
            for m in MODULE_REGISTRY["members"].metrics
            if m.key == "screening_current"
        )
        return await current.resolve(ctx)

    async def test_no_requirement_grades_nobody(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)
        await _screening(
            db_session,
            org,
            member,
            status=ScreeningStatus.PASSED,
            expires=TODAY + timedelta(days=200),
        )

        assert await self._tile(db_session, member) == (
            "—",
            "no screening requirements",
        )

    async def test_counts_the_members_the_compliance_tab_calls_compliant(
        self, db_session
    ):
        org = await _org(db_session)
        await _requirement(db_session, org, ScreeningType.PHYSICAL_EXAM, months=12)
        await _requirement(db_session, org, ScreeningType.DRUG_SCREENING)
        cleared = await _member(db_session, org)
        missing_one = await _member(db_session, org)
        failed = await _member(db_session, org)
        for person in (cleared, missing_one, failed):
            await _screening(
                db_session,
                org,
                person,
                status=ScreeningStatus.PASSED,
                completed=TODAY - timedelta(days=30),
                expires=TODAY + timedelta(days=300),
            )
        for person in (cleared, failed):
            await _screening(
                db_session,
                org,
                person,
                status=ScreeningStatus.PASSED,
                screening_type=ScreeningType.DRUG_SCREENING,
                completed=TODAY - timedelta(days=400),
            )
        # A newer failure decides (W71b-1).
        await _screening(
            db_session,
            org,
            failed,
            status=ScreeningStatus.FAILED,
            completed=TODAY - timedelta(days=2),
        )

        value, context = await self._tile(db_session, cleared)

        assert (value, context) == ("33%", "1 of 3 compliant")
        roster = await MedicalScreeningService(db_session).get_compliance_roster(org.id)
        assert roster.compliant + roster.expiring_soon == 1

    async def test_a_record_lapsed_by_frequency_is_not_current(self, db_session):
        org = await _org(db_session)
        await _requirement(db_session, org, ScreeningType.PHYSICAL_EXAM, months=12)
        member = await _member(db_session, org)
        await _screening(
            db_session,
            org,
            member,
            status=ScreeningStatus.PASSED,
            completed=TODAY - timedelta(days=420),
        )

        assert await self._tile(db_session, member) == ("0%", "0 of 1 compliant")

    async def test_counts_members_only_never_prospects(self, db_session):
        org = await _org(db_session)
        await _requirement(db_session, org, ScreeningType.DRUG_SCREENING)
        member = await _member(db_session, org)
        await _screening(
            db_session,
            org,
            member,
            status=ScreeningStatus.PASSED,
            screening_type=ScreeningType.DRUG_SCREENING,
            completed=TODAY - timedelta(days=3),
        )
        await _prospect(db_session, org)

        assert await self._tile(db_session, member) == ("100%", "1 of 1 compliant")

    async def test_ignores_someone_off_the_roster_and_other_departments(
        self, db_session
    ):
        org = await _org(db_session)
        await _requirement(db_session, org, ScreeningType.DRUG_SCREENING)
        member = await _member(db_session, org)
        await _screening(
            db_session,
            org,
            member,
            status=ScreeningStatus.PASSED,
            screening_type=ScreeningType.DRUG_SCREENING,
            completed=TODAY - timedelta(days=3),
        )
        await _member(db_session, org, status=UserStatus.DROPPED_VOLUNTARY)
        elsewhere = await _org(db_session)
        await _requirement(db_session, elsewhere, ScreeningType.DRUG_SCREENING)
        await _member(db_session, elsewhere)

        assert await self._tile(db_session, member) == ("100%", "1 of 1 compliant")


class TestNotCompliantMembers:
    """The queue names the members the Compliance tab calls not compliant.

    It used to count expired records only, by `expiration_date`, so a record
    lapsed by frequency, a missing screening and a failed one were all absent
    from it, and it claimed the lapse "blocks duty assignment", which nothing
    does (W71b-3).
    """

    async def test_counts_each_not_compliant_member_once(self, db_session):
        org = await _org(db_session)
        await _requirement(db_session, org, ScreeningType.PHYSICAL_EXAM, months=12)
        await _requirement(db_session, org, ScreeningType.DRUG_SCREENING)
        lapsed = await _member(db_session, org)
        await _screening(
            db_session,
            org,
            lapsed,
            status=ScreeningStatus.PASSED,
            completed=TODAY - timedelta(days=420),
        )
        await _member(db_session, org)  # never screened: both missing

        item = (await _queue(db_session, org, lapsed))["screenings_not_compliant"]

        assert item.count == 2
        assert item.title == "2 members not compliant with medical screening"
        assert item.href == "/medical-screening?tab=compliance"
        assert item.severity == "critical"
        assert "duty" not in item.detail
        roster = await MedicalScreeningService(db_session).get_compliance_roster(org.id)
        assert roster.not_compliant == item.count

    async def test_nothing_when_every_member_is_compliant(self, db_session):
        org = await _org(db_session)
        await _requirement(db_session, org, ScreeningType.DRUG_SCREENING)
        member = await _member(db_session, org)
        await _screening(
            db_session,
            org,
            member,
            status=ScreeningStatus.WAIVED,
            screening_type=ScreeningType.DRUG_SCREENING,
            completed=TODAY - timedelta(days=3),
        )

        assert "screenings_not_compliant" not in await _queue(db_session, org, member)

    async def test_a_prospect_is_not_a_member_to_chase(self, db_session):
        org = await _org(db_session)
        await _requirement(db_session, org, ScreeningType.DRUG_SCREENING)
        member = await _member(db_session, org)
        await _screening(
            db_session,
            org,
            member,
            status=ScreeningStatus.PASSED,
            screening_type=ScreeningType.DRUG_SCREENING,
            completed=TODAY - timedelta(days=3),
        )
        await _prospect(db_session, org)

        assert "screenings_not_compliant" not in await _queue(db_session, org, member)

    async def test_nothing_without_a_requirement(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)

        assert "screenings_not_compliant" not in await _queue(db_session, org, member)

    async def test_nothing_when_the_module_is_off(self, db_session):
        org = await _org(db_session, settings={"modules": {"_user_configured": True}})
        await _requirement(db_session, org, ScreeningType.DRUG_SCREENING)
        member = await _member(db_session, org)

        assert "screenings_not_compliant" not in await _queue(db_session, org, member)


class TestOverdueScreenings:
    async def test_counts_an_appointment_nobody_kept(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)
        await _screening(
            db_session,
            org,
            member,
            status=ScreeningStatus.SCHEDULED,
            scheduled=TODAY - timedelta(days=21),
        )

        item = (await _queue(db_session, org, member))["overdue_screenings"]
        assert item.count == 1
        assert item.oldest_age_days == 21
        assert item.action_label == "Reschedule"
        # The bookings, and Add Record, are on this tab; the page opens on another.
        assert item.href == "/medical-screening?tab=records"

    # The bug this class exists for. The stale SCHEDULED row is never edited —
    # the member's second appointment is a new record — so counting those rows
    # outright reported somebody who rebooked and passed as one who "never
    # completed" it, and kept reporting them forever.
    async def test_ignores_a_member_who_rebooked_and_attended(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)
        await _screening(
            db_session,
            org,
            member,
            status=ScreeningStatus.SCHEDULED,
            scheduled=TODAY - timedelta(days=21),
        )
        await _screening(
            db_session,
            org,
            member,
            status=ScreeningStatus.PASSED,
            completed=TODAY - timedelta(days=7),
            expires=TODAY + timedelta(days=358),
        )

        assert "overdue_screenings" not in await _queue(db_session, org, member)

    # A failed screening is still an appointment the member kept. It is a
    # compliance problem, not a booking nobody turned up for, and the queue
    # already reports it as one under expired cover.
    async def test_a_failed_screening_is_still_an_attended_one(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)
        await _screening(
            db_session,
            org,
            member,
            status=ScreeningStatus.SCHEDULED,
            scheduled=TODAY - timedelta(days=21),
        )
        await _screening(
            db_session,
            org,
            member,
            status=ScreeningStatus.FAILED,
            completed=TODAY - timedelta(days=7),
        )

        assert "overdue_screenings" not in await _queue(db_session, org, member)

    async def test_ignores_a_member_whose_requirement_was_waived(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)
        await _screening(
            db_session,
            org,
            member,
            status=ScreeningStatus.SCHEDULED,
            scheduled=TODAY - timedelta(days=21),
        )
        await _screening(db_session, org, member, status=ScreeningStatus.WAIVED)

        assert "overdue_screenings" not in await _queue(db_session, org, member)

    # Somebody who has already rebooked is not waiting on an administrator.
    async def test_ignores_a_member_holding_a_future_appointment(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)
        await _screening(
            db_session,
            org,
            member,
            status=ScreeningStatus.SCHEDULED,
            scheduled=TODAY - timedelta(days=21),
        )
        await _screening(
            db_session,
            org,
            member,
            status=ScreeningStatus.SCHEDULED,
            scheduled=TODAY + timedelta(days=10),
        )

        assert "overdue_screenings" not in await _queue(db_session, org, member)

    # A screening completed *before* the missed appointment is not an answer
    # to it — it is the cover that ran out and prompted the booking.
    async def test_an_earlier_screening_does_not_answer_a_later_no_show(
        self, db_session
    ):
        org = await _org(db_session)
        member = await _member(db_session, org)
        await _screening(
            db_session,
            org,
            member,
            status=ScreeningStatus.PASSED,
            completed=TODAY - timedelta(days=400),
            expires=TODAY - timedelta(days=35),
        )
        await _screening(
            db_session,
            org,
            member,
            status=ScreeningStatus.SCHEDULED,
            scheduled=TODAY - timedelta(days=21),
        )

        assert (await _queue(db_session, org, member))["overdue_screenings"].count == 1

    # A missed appointment for a different type is its own gap, so two
    # no-shows by one member are two things to reschedule.
    async def test_separates_two_screening_types(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)
        for kind in (ScreeningType.PHYSICAL_EXAM, ScreeningType.DRUG_SCREENING):
            await _screening(
                db_session,
                org,
                member,
                status=ScreeningStatus.SCHEDULED,
                screening_type=kind,
                scheduled=TODAY - timedelta(days=21),
            )

        assert (await _queue(db_session, org, member))["overdue_screenings"].count == 2

    async def test_counts_a_member_and_type_once(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)
        for age in (21, 90):
            await _screening(
                db_session,
                org,
                member,
                status=ScreeningStatus.SCHEDULED,
                scheduled=TODAY - timedelta(days=age),
            )

        item = (await _queue(db_session, org, member))["overdue_screenings"]
        assert item.count == 1
        assert item.oldest_age_days == 90

    # An appointment somebody off the roster missed is history, not work.
    async def test_ignores_someone_off_the_roster(self, db_session):
        org = await _org(db_session)
        officer = await _member(db_session, org)
        departed = await _member(db_session, org, status=UserStatus.DROPPED_VOLUNTARY)
        await _screening(
            db_session,
            org,
            departed,
            status=ScreeningStatus.SCHEDULED,
            scheduled=TODAY - timedelta(days=21),
        )

        assert "overdue_screenings" not in await _queue(db_session, org, officer)

    async def test_ignores_a_deleted_member(self, db_session):
        org = await _org(db_session)
        officer = await _member(db_session, org)
        removed = await _member(db_session, org, deleted=True)
        await _screening(
            db_session,
            org,
            removed,
            status=ScreeningStatus.SCHEDULED,
            scheduled=TODAY - timedelta(days=21),
        )

        assert "overdue_screenings" not in await _queue(db_session, org, officer)

    async def test_ignores_a_booking_that_has_not_come_round_yet(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)
        await _screening(
            db_session,
            org,
            member,
            status=ScreeningStatus.SCHEDULED,
            scheduled=TODAY + timedelta(days=10),
        )

        assert "overdue_screenings" not in await _queue(db_session, org, member)

    async def test_ignores_another_departments_no_show(self, db_session):
        org = await _org(db_session)
        officer = await _member(db_session, org)
        elsewhere = await _org(db_session)
        theirs = await _member(db_session, elsewhere)
        await _screening(
            db_session,
            elsewhere,
            theirs,
            status=ScreeningStatus.SCHEDULED,
            scheduled=TODAY - timedelta(days=21),
        )

        assert "overdue_screenings" not in await _queue(db_session, org, officer)

    # A settled record with no completed_date is not evidence of *when* the
    # member attended, so it answers nothing. Over-reporting a "reschedule
    # this" is the safer direction than hiding a member who never had one.
    async def test_an_undated_completion_does_not_answer_a_no_show(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)
        await _screening(
            db_session,
            org,
            member,
            status=ScreeningStatus.SCHEDULED,
            scheduled=TODAY - timedelta(days=21),
        )
        await _screening(db_session, org, member, status=ScreeningStatus.COMPLETED)

        assert (await _queue(db_session, org, member))["overdue_screenings"].count == 1


# ── The training queue: Course Links ────────────────────────────────────────


async def _library_course(db_session, org, name) -> TrainingCourse:
    course = TrainingCourse(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        name=name,
        training_type=TrainingType.CERTIFICATION,
        active=True,
    )
    db_session.add(course)
    await db_session.flush()
    return course


async def _named_record(db_session, org, user, name, course=None) -> TrainingRecord:
    record = TrainingRecord(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        user_id=user.id,
        course_name=name,
        course_id=course.id if course else None,
        training_type=TrainingType.CONTINUING_EDUCATION,
        completion_date=TODAY - timedelta(days=30),
        hours_completed=2,
        status=TrainingStatus.COMPLETED,
    )
    db_session.add(record)
    await db_session.flush()
    return record


class TestUnlinkedCourseNames:
    """Names the library has a suggestion for, and only those (owner decision
    2026-11-17): a name nothing matches would keep the row open for good."""

    HREF = "/training/admin?page=curriculum&tab=course-links"

    async def test_counts_names_with_a_suggested_course(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)
        await _library_course(db_session, org, "CPR Refresher")
        await _library_course(db_session, org, "Ladder Operations")
        # Two spellings of one name are one name.
        await _named_record(db_session, org, member, "CPR Refresher")
        await _named_record(db_session, org, member, "C.P.R. refresher")
        await _named_record(db_session, org, member, "Ladder Operations")

        item = (await _queue(db_session, org, member, "training"))[
            "unlinked_course_names"
        ]

        assert item.count == 2
        assert item.title == "2 training names can be linked to a course"
        assert item.detail == "across 3 records"
        assert item.href == self.HREF

    async def test_a_name_the_library_cannot_match_is_not_counted(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)
        await _library_course(db_session, org, "CPR Refresher")
        await _named_record(db_session, org, member, "1998 Chili Cook-off Safety")

        queue = await _queue(db_session, org, member, "training")

        assert "unlinked_course_names" not in queue

    async def test_linked_records_and_other_departments_are_not_counted(
        self, db_session
    ):
        org = await _org(db_session)
        member = await _member(db_session, org)
        course = await _library_course(db_session, org, "CPR Refresher")
        await _named_record(db_session, org, member, "CPR Refresher", course=course)
        other = await _org(db_session)
        outsider = await _member(db_session, other)
        await _library_course(db_session, other, "CPR Refresher")
        await _named_record(db_session, other, outsider, "CPR Refresher")

        queue = await _queue(db_session, org, member, "training")

        assert "unlinked_course_names" not in queue

    async def test_a_failing_lookup_leaves_the_rest_of_the_queue(
        self, db_session, monkeypatch
    ):
        org = await _org(db_session)
        member = await _member(db_session, org)
        expired = await _named_record(db_session, org, member, "EMT-B")
        expired.training_type = TrainingType.CERTIFICATION
        expired.expiration_date = TODAY - timedelta(days=5)
        await db_session.flush()

        async def broken(self, organization_id):
            raise RuntimeError("lookup failed")

        monkeypatch.setattr(TrainingCourseLinkService, "unlinked_names", broken)
        queue = await _queue(db_session, org, member, "training")

        assert "unlinked_course_names" not in queue
        assert queue["expired_certifications"].count == 1


class TestExpiringCertificationsTitle:
    """The row's title is a sentence, so its verb follows the count."""

    @pytest.mark.parametrize(
        ("count", "title"),
        [
            (1, "1 certification expires within 60 days"),
            (2, "2 certifications expire within 60 days"),
        ],
    )
    async def test_the_verb_agrees_with_the_count(self, db_session, count, title):
        org = await _org(db_session)
        member = await _member(db_session, org)
        for n in range(count):
            record = await _named_record(db_session, org, member, f"EMT-{n}")
            record.training_type = TrainingType.CERTIFICATION
            record.expiration_date = TODAY + timedelta(days=5)
        await db_session.flush()

        queue = await _queue(db_session, org, member, "training")

        assert queue["expiring_certifications"].title == title


class TestQueueAgreesWithItsMetrics:
    # Two numbers on one page disagreeing about one person is worse than
    # either being absent. Both now come from the Compliance tab's roster,
    # so the tile, the queue and the tab tell one story.
    async def test_tile_queue_and_compliance_tab_agree(self, db_session):
        org = await _org(db_session)
        await _requirement(db_session, org, ScreeningType.PHYSICAL_EXAM, months=12)
        renewed = await _member(db_session, org)
        await _screening(
            db_session,
            org,
            renewed,
            status=ScreeningStatus.PASSED,
            expires=TODAY - timedelta(days=40),
        )
        await _screening(
            db_session,
            org,
            renewed,
            status=ScreeningStatus.PASSED,
            completed=TODAY - timedelta(days=5),
            expires=TODAY + timedelta(days=360),
        )
        await _member(db_session, org)  # never screened

        ctx = await AdminHubService(db_session)._context(renewed)
        current = next(
            m
            for m in MODULE_REGISTRY["members"].metrics
            if m.key == "screening_current"
        )
        value, context = await current.resolve(ctx)
        item = (await _queue(db_session, org, renewed))["screenings_not_compliant"]
        roster = await MedicalScreeningService(db_session).get_compliance_roster(org.id)

        assert (value, context) == ("50%", "1 of 2 compliant")
        assert item.count == roster.not_compliant == 1


# ── Every resolver, against real tables ─────────────────────────────────────


#: Every (module, metric) pair the registry offers. A resolver that names a
#: dropped column or joins two tables the wrong way round compiles fine and
#: fails only when it meets a database — which, before this, was in front of
#: an officer rather than in CI.
ALL_METRICS = [
    (module_key, metric.key)
    for module_key, spec in MODULE_REGISTRY.items()
    for metric in spec.metrics
]


class TestEveryResolverRuns:
    @pytest.mark.parametrize(("module_key", "metric_key"), ALL_METRICS)
    async def test_resolves_against_an_empty_department(
        self, db_session, module_key, metric_key
    ):
        org = await _org(db_session)
        member = await _member(db_session, org)
        ctx = await AdminHubService(db_session)._context(member)
        metric = next(
            m for m in MODULE_REGISTRY[module_key].metrics if m.key == metric_key
        )

        value, context = await metric.resolve(ctx)

        assert isinstance(value, str)
        assert value != ""
        assert isinstance(context, str)

    @pytest.mark.parametrize(("module_key", "metric_key"), ALL_METRICS)
    async def test_resolves_with_a_roster_in_place(
        self, db_session, module_key, metric_key
    ):
        org = await _org(db_session)
        member = await _member(db_session, org)
        await _member(db_session, org, membership_type="probationary")
        await _member(db_session, org, status=UserStatus.DROPPED_VOLUNTARY)
        await _screening(
            db_session,
            org,
            member,
            status=ScreeningStatus.PASSED,
            completed=TODAY - timedelta(days=5),
            expires=TODAY + timedelta(days=360),
        )
        ctx = await AdminHubService(db_session)._context(member)
        metric = next(
            m for m in MODULE_REGISTRY[module_key].metrics if m.key == metric_key
        )

        value, _ = await metric.resolve(ctx)
        assert isinstance(value, str)
        assert value != ""

    @pytest.mark.parametrize(("may_work", "expected"), [(False, "1"), (True, "2")])
    async def test_not_cleared_counts_the_rosters_badges(
        self, db_session, may_work, expected
    ):
        org = await _org(db_session)
        org.settings = {"suspension": {"may_work_shifts": may_work}}
        member = await _member(db_session, org)
        held = await _member(db_session, org)
        # Suspended: badged on the roster only where they may work shifts.
        suspended = await _member(db_session, org, status=UserStatus.SUSPENDED)
        for user in (held, suspended):
            db_session.add(
                StaffingHold(
                    organization_id=str(org.id),
                    user_id=str(user.id),
                    reason=HoldReason.OFFICER_DECISION,
                    state=HoldState.IN_EFFECT,
                    open_key=StaffingHold.open_key_for(
                        str(user.id), HoldReason.OFFICER_DECISION
                    ),
                    effective_at=datetime.now(timezone.utc),
                )
            )
        await db_session.flush()
        ctx = await AdminHubService(db_session)._context(member)
        metric = next(
            m
            for m in MODULE_REGISTRY["members"].metrics
            if m.key == "not_cleared_members"
        )
        assert (await metric.resolve(ctx))[0] == expected

    # The availability gates are queries too, and a broken one is worse than a
    # broken metric: it decides whether the metric can be chosen at all.
    @pytest.mark.parametrize("module_key", sorted(MODULE_REGISTRY))
    async def test_availability_gates_run(self, db_session, module_key):
        org = await _org(db_session)
        member = await _member(db_session, org)
        ctx = await AdminHubService(db_session)._context(member)

        for metric in MODULE_REGISTRY[module_key].metrics:
            if metric.availability is None:
                continue
            reason = await metric.availability(ctx)
            assert reason is None or isinstance(reason, str)


class TestEveryQueueRuns:
    # get_summary swallows a failing queue so one broken query cannot blank
    # the page. Calling the resolver directly is what makes a broken query
    # fail its test instead of silently returning nothing.
    @pytest.mark.parametrize("module_key", sorted(MODULE_REGISTRY))
    async def test_queue_runs_against_an_empty_department(self, db_session, module_key):
        org = await _org(db_session)
        member = await _member(db_session, org)

        assert await _queue(db_session, org, member, module_key) == {}

    @pytest.mark.parametrize("module_key", sorted(MODULE_REGISTRY))
    async def test_every_queue_item_is_actionable(self, db_session, module_key):
        org = await _org(db_session)
        member = await _member(db_session, org)
        await _screening(
            db_session,
            org,
            member,
            status=ScreeningStatus.SCHEDULED,
            scheduled=TODAY - timedelta(days=21),
        )

        for item in (await _queue(db_session, org, member, module_key)).values():
            assert item.title
            assert item.action_label
            assert item.href
            assert item.count > 0


class TestSummaryShape:
    async def test_fills_four_slots_with_the_attention_count_last(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)

        summary = await AdminHubService(db_session).get_summary("members", member)

        assert len(summary.metrics) == OPEN_SLOTS + 1
        assert summary.metrics[-1].key == ATTENTION_METRIC_KEY
        assert summary.metrics[-1].fixed is True
        assert not any(m.fixed for m in summary.metrics[:-1])

    async def test_the_fourth_slot_counts_the_queue_beneath_it(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org, permissions=HUB_ADMIN_PERMISSIONS)
        await _screening(
            db_session,
            org,
            member,
            status=ScreeningStatus.SCHEDULED,
            scheduled=TODAY - timedelta(days=21),
        )

        summary = await AdminHubService(db_session).get_summary("members", member)

        assert summary.metrics[-1].value == str(len(summary.attention))
        assert summary.attention

    async def test_stalled_applications_reach_an_officer_without_medical_access(
        self, db_session
    ):
        org = await _org(
            db_session,
            settings={
                "modules": {
                    "medical_screening": True,
                    "prospective_members": True,
                    "_user_configured": True,
                }
            },
        )
        officer = await _member(db_session, org, permissions=["members.manage"])
        await _requirement(db_session, org, ScreeningType.PHYSICAL_EXAM, 12)
        prospect = await _prospect(db_session, org)
        prospect.created_at = datetime.now(timezone.utc) - timedelta(days=200)
        await db_session.flush()

        summary = await AdminHubService(db_session).get_summary("members", officer)

        # The screening rows stay hidden: their counts are medical data.
        assert [item.key for item in summary.attention] == ["stalled_prospects"]

        medical = await _member(db_session, org, permissions=HUB_ADMIN_PERMISSIONS)
        summary = await AdminHubService(db_session).get_summary("members", medical)
        assert {item.key for item in summary.attention} == {
            "screenings_not_compliant",
            "stalled_prospects",
        }

    # Critical rows come first, so a member not cleared by their medical
    # screening is not pushed under a larger count of softer exceptions.
    async def test_critical_rows_sort_above_warnings(self, db_session):
        org = await _org(db_session)
        # The Compliance tab grades against requirements; without one nobody
        # is not compliant and the critical row this test sorts is absent.
        await _requirement(db_session, org, ScreeningType.PHYSICAL_EXAM, months=12)
        member = await _member(db_session, org, permissions=HUB_ADMIN_PERMISSIONS)
        await _screening(
            db_session,
            org,
            member,
            status=ScreeningStatus.PASSED,
            expires=TODAY - timedelta(days=40),
        )
        for kind in ScreeningType:
            await _screening(
                db_session,
                org,
                member,
                status=ScreeningStatus.SCHEDULED,
                screening_type=kind,
                scheduled=TODAY - timedelta(days=21),
            )

        summary = await AdminHubService(db_session).get_summary("members", member)
        severities = [item.severity for item in summary.attention]

        assert severities[0] == "critical"
        assert severities == sorted(severities, key=lambda s: s != "critical")

    async def test_reports_the_departments_timezone(self, db_session):
        org = await _org(db_session, timezone="America/New_York")
        member = await _member(db_session, org)

        summary = await AdminHubService(db_session).get_summary("members", member)
        assert summary.timezone == "America/New_York"

    # A timezone nobody can resolve must not take the page down; UTC is the
    # honest fallback and the rest of the frame still renders.
    async def test_survives_a_timezone_the_host_does_not_know(self, db_session):
        org = await _org(db_session, timezone="Mars/Olympus_Mons")
        member = await _member(db_session, org)

        summary = await AdminHubService(db_session).get_summary("members", member)
        # The scheduling default every other view falls back to, so the hub
        # and the compliance percentage beside it count the same day.
        assert summary.timezone == "America/New_York"


# ── Which three metrics an admin sees ───────────────────────────────────────


async def _save(db_session, module_key, user, keys, *, everyone=True):
    return await AdminHubService(db_session).save_settings(
        module_key,
        user,
        AdminMetricSettingsUpdate(metric_keys=keys, applies_to_everyone=everyone),
    )


async def _selected(db_session, module_key, user) -> list[str]:
    return (await AdminHubService(db_session).get_settings(module_key, user)).selected


class TestMetricPreferences:
    async def test_a_department_that_has_chosen_nothing_gets_the_built_in_three(
        self, db_session
    ):
        org = await _org(db_session)
        member = await _member(db_session, org)

        settings = await AdminHubService(db_session).get_settings("members", member)

        assert settings.selected == list(MODULE_REGISTRY["members"].default_metrics)
        assert settings.applies_to_everyone is True
        assert settings.is_personal is False

    async def test_a_saved_selection_comes_back(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org, permissions=HUB_ADMIN_PERMISSIONS)
        chosen = ["members_on_leave", "screening_current", "active_members"]

        saved = await _save(db_session, "members", member, chosen)

        assert saved.selected == chosen
        assert await _selected(db_session, "members", member) == chosen

    # The department's choice is the department's: an officer who never opened
    # the settings screen sees what the chief picked.
    async def test_a_department_choice_reaches_every_admin(self, db_session):
        org = await _org(db_session)
        chief = await _member(db_session, org, permissions=HUB_ADMIN_PERMISSIONS)
        # The reader needs the permission as much as the writer: _sanitize
        # drops a metric the caller may not see, so a captain without it would
        # be served the default rather than the chief's choice.
        captain = await _member(db_session, org, permissions=HUB_ADMIN_PERMISSIONS)
        chosen = ["members_on_leave", "screening_current", "active_members"]

        await _save(db_session, "members", chief, chosen)

        assert await _selected(db_session, "members", captain) == chosen

    async def test_a_personal_choice_stays_personal(self, db_session):
        org = await _org(db_session)
        chief = await _member(db_session, org, permissions=HUB_ADMIN_PERMISSIONS)
        captain = await _member(db_session, org, permissions=HUB_ADMIN_PERMISSIONS)
        department = ["active_members", "probationary_members", "not_cleared_members"]
        await _save(db_session, "members", chief, department)

        mine = ["screening_current", "members_on_leave", "active_members"]
        saved = await _save(db_session, "members", captain, mine, everyone=False)

        assert saved.selected == mine
        assert saved.is_personal is True
        assert saved.department_default == department
        assert await _selected(db_session, "members", chief) == department

    # The toggle lives on the department row, so turning personal choice back
    # off has somewhere to be recorded even when nobody edited the
    # department's own four.
    async def test_turning_personal_choice_off_returns_everyone_to_the_department(
        self, db_session
    ):
        org = await _org(db_session)
        chief = await _member(db_session, org, permissions=HUB_ADMIN_PERMISSIONS)
        department = ["active_members", "probationary_members", "not_cleared_members"]
        await _save(db_session, "members", chief, department)
        await _save(
            db_session,
            "members",
            chief,
            ["screening_current", "members_on_leave", "active_members"],
            everyone=False,
        )

        restored = await _save(db_session, "members", chief, department)

        assert restored.applies_to_everyone is True
        assert restored.is_personal is False
        assert restored.selected == department

    async def test_saving_twice_edits_the_row_rather_than_adding_one(self, db_session):
        from sqlalchemy import func, select

        org = await _org(db_session)
        member = await _member(db_session, org)
        await _save(db_session, "members", member, ["active_members"])
        await _save(db_session, "members", member, ["members_on_leave"])

        rows = await db_session.scalar(
            select(func.count(AdminHubMetricPreference.id)).where(
                AdminHubMetricPreference.organization_id == org.id,
                AdminHubMetricPreference.module_key == "members",
            )
        )
        assert rows == 1

    async def test_the_department_row_carries_the_sentinel_scope(self, db_session):
        from sqlalchemy import select

        org = await _org(db_session)
        member = await _member(db_session, org)
        await _save(db_session, "members", member, ["active_members"])

        row = await db_session.scalar(
            select(AdminHubMetricPreference).where(
                AdminHubMetricPreference.organization_id == org.id,
                AdminHubMetricPreference.module_key == "members",
            )
        )
        assert row.scope_key == DEPARTMENT_SCOPE
        assert row.user_id is None

    async def test_a_personal_row_is_scoped_to_its_admin(self, db_session):
        from sqlalchemy import select

        org = await _org(db_session)
        member = await _member(db_session, org)
        await _save(db_session, "members", member, ["active_members"], everyone=False)

        row = await db_session.scalar(
            select(AdminHubMetricPreference).where(
                AdminHubMetricPreference.organization_id == org.id,
                AdminHubMetricPreference.scope_key == member.id,
            )
        )
        assert row.user_id == member.id

    # MySQL treats NULLs as distinct inside a unique index, so a NULL user_id
    # cannot carry the one-row-per-scope rule. scope_key exists for this.
    async def test_a_second_department_row_is_refused(self, db_session):
        from sqlalchemy.exc import IntegrityError

        org = await _org(db_session)
        for _ in range(2):
            db_session.add(
                AdminHubMetricPreference(
                    id=str(uuid.uuid4()),
                    organization_id=org.id,
                    module_key="members",
                    user_id=None,
                    scope_key=DEPARTMENT_SCOPE,
                    metric_keys=["active_members"],
                )
            )
        with pytest.raises(IntegrityError):
            await db_session.flush()

    async def test_two_departments_keep_their_own_choices(self, db_session):
        org = await _org(db_session)
        elsewhere = await _org(db_session)
        ours = await _member(db_session, org)
        theirs = await _member(db_session, elsewhere)

        await _save(db_session, "members", ours, ["members_on_leave"])

        assert await _selected(db_session, "members", theirs) == list(
            MODULE_REGISTRY["members"].default_metrics
        )

    async def test_the_attention_count_cannot_be_moved_into_an_open_slot(
        self, db_session
    ):
        org = await _org(db_session)
        member = await _member(db_session, org)

        with pytest.raises(ValueError, match="slot four"):
            await _save(db_session, "members", member, [ATTENTION_METRIC_KEY])

    async def test_a_metric_the_module_does_not_offer_is_refused(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)

        with pytest.raises(ValueError, match="no metric named"):
            await _save(db_session, "members", member, ["upcoming_events"])

    async def test_one_metric_cannot_fill_two_slots(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)

        with pytest.raises(ValueError, match="one slot"):
            await _save(
                db_session, "members", member, ["active_members", "active_members"]
            )

    async def test_a_metric_whose_module_is_off_is_refused(self, db_session):
        org = await _org(
            db_session,
            settings={"modules": {"prospective_members": False, "training": True}},
        )
        member = await _member(db_session, org)

        # The save guard and the settings list phrase the same fact the same
        # way — the guard used to leak the internal module key instead.
        with pytest.raises(
            ValueError, match=r"'Prospects' cannot be shown — Needs the Prospective"
        ):
            await _save(db_session, "members", member, ["prospective_members"])

    async def test_the_settings_list_and_the_save_guard_agree(self, db_session):
        org = await _org(
            db_session,
            settings={"modules": {"prospective_members": False, "training": True}},
        )
        member = await _member(db_session, org)

        settings = await AdminHubService(db_session).get_settings("members", member)
        listed = next(
            o for o in settings.options if o.key == "prospective_members"
        ).unavailable_reason

        with pytest.raises(ValueError, match="cannot be shown") as caught:
            await _save(db_session, "members", member, ["prospective_members"])

        assert listed in str(caught.value)

    # A stored selection outlives the module that fed it. A department that
    # turns off Prospective Members must not be left with a card that can
    # never render — the slot falls back to the module default.
    async def test_a_selection_survives_its_module_being_turned_off(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)
        await _save(
            db_session,
            "members",
            member,
            ["prospective_members", "active_members", "members_on_leave"],
        )

        org.settings = {"modules": {"prospective_members": False, "training": True}}
        await db_session.flush()

        selected = await _selected(db_session, "members", member)
        assert "prospective_members" not in selected
        assert len(selected) == OPEN_SLOTS

    async def test_a_short_selection_is_topped_up_from_the_default(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)

        saved = await _save(db_session, "members", member, ["members_on_leave"])

        assert saved.selected[0] == "members_on_leave"
        assert len(saved.selected) == OPEN_SLOTS

    async def test_the_settings_screen_lists_the_fixed_fourth_slot(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)

        settings = await AdminHubService(db_session).get_settings("members", member)
        fixed = [o for o in settings.options if o.fixed]

        assert [o.key for o in fixed] == [ATTENTION_METRIC_KEY]

    # A module that is off is shown with its reason rather than hidden, so an
    # admin can see what enabling it would buy them.
    async def test_an_unavailable_metric_is_listed_with_its_reason(self, db_session):
        org = await _org(
            db_session,
            settings={"modules": {"prospective_members": False, "training": True}},
        )
        member = await _member(db_session, org)

        settings = await AdminHubService(db_session).get_settings("members", member)
        option = next(o for o in settings.options if o.key == "prospective_members")

        assert option.unavailable_reason == "Needs the Prospective Members module"
        assert option.value is None

    async def test_a_selectable_metric_previews_its_current_value(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org)

        settings = await AdminHubService(db_session).get_settings("members", member)
        option = next(o for o in settings.options if o.key == "active_members")

        assert option.value == "1"
        assert option.unavailable_reason is None

    @pytest.mark.parametrize("module_key", sorted(MODULE_REGISTRY))
    async def test_every_module_can_save_its_own_defaults(self, db_session, module_key):
        org = await _org(db_session)
        member = await _member(db_session, org)
        defaults = list(MODULE_REGISTRY[module_key].default_metrics)

        saved = await _save(db_session, module_key, member, defaults)

        assert saved.selected == defaults


# ── Who may read a module's frame ───────────────────────────────────────────


class TestModuleAccess:
    async def test_an_admin_sees_the_modules_they_manage(self, db_session):
        org = await _org(db_session)
        officer = await _member(
            db_session, org, permissions=["members.manage", "events.manage"]
        )

        assert sorted(AdminHubService.modules_for(officer)) == ["events", "members"]

    async def test_a_member_with_no_manage_permission_sees_none(self, db_session):
        org = await _org(db_session)
        member = await _member(db_session, org, permissions=["members.view"])

        assert AdminHubService.modules_for(member) == []

    async def test_a_module_wildcard_grants_its_own_frame_only(self, db_session):
        org = await _org(db_session)
        officer = await _member(db_session, org, permissions=["inventory.*"])

        assert AdminHubService.modules_for(officer) == ["inventory"]

    async def test_the_global_wildcard_grants_every_frame(self, db_session):
        org = await _org(db_session)
        owner = await _member(db_session, org, permissions=["*"])

        assert sorted(AdminHubService.modules_for(owner)) == sorted(MODULE_REGISTRY)

    # An unknown module and a forbidden one answer the same 404: a caller who
    # may not administer Training should not learn from this endpoint whether
    # the department runs it.
    async def test_a_forbidden_module_is_indistinguishable_from_an_unknown_one(
        self, db_session
    ):
        from fastapi import HTTPException

        from app.api.v1.endpoints.admin_hub import _require_module_access

        org = await _org(db_session)
        officer = await _member(db_session, org, permissions=["members.manage"])

        statuses = []
        for module_key in ("training", "there_is_no_such_module"):
            with pytest.raises(HTTPException) as caught:
                _require_module_access(module_key, officer)
            statuses.append((caught.value.status_code, caught.value.detail))

        assert statuses[0] == statuses[1]
        assert statuses[0][0] == 404

    async def test_a_permitted_module_passes(self, db_session):
        from app.api.v1.endpoints.admin_hub import _require_module_access

        org = await _org(db_session)
        officer = await _member(db_session, org, permissions=["members.manage"])

        assert _require_module_access("members", officer) is None

    # The module's own router refuses a switched-off module whatever the
    # caller holds; its frame must too, or the totals stay readable here.
    @pytest.mark.parametrize(
        "module_key",
        [key for key, spec in MODULE_REGISTRY.items() if spec.requires_module],
    )
    async def test_a_switched_off_module_is_refused(self, db_session, module_key):
        from fastapi import HTTPException

        from app.api.v1.endpoints.admin_hub import _require_module_access

        org = await _org(db_session)
        officer = await _member(db_session, org, permissions=["*"])
        spec = MODULE_REGISTRY[module_key]

        with pytest.raises(HTTPException) as caught:
            _require_module_access(module_key, officer, frozenset())
        assert caught.value.status_code == 403

        enabled = frozenset({spec.requires_module})
        assert _require_module_access(module_key, officer, enabled) is None

    async def test_an_unknown_module_has_no_spec(self, db_session):
        with pytest.raises(ValueError, match="Unknown administration module"):
            AdminHubService.get_module("there_is_no_such_module")


# ── The other three queues, with a row to find ──────────────────────────────
#
# "The query runs and returns nothing" only proves the SQL parses. One seeded
# row per module proves the joins reach it.


class TestOtherQueuesFindTheirRows:
    async def test_events_reports_a_public_request_nobody_answered(self, db_session):
        from app.models.event_request import EventRequest, EventRequestStatus

        org = await _org(db_session)
        member = await _member(db_session, org)
        db_session.add(
            EventRequest(
                id=str(uuid.uuid4()),
                organization_id=org.id,
                contact_name="Falls Church Elementary",
                contact_email="pta@example.test",
                outreach_type="station_tour",
                description="Second-grade station tour",
                status=EventRequestStatus.SUBMITTED,
            )
        )
        await db_session.flush()

        item = (await _queue(db_session, org, member, "events"))[
            "pending_event_requests"
        ]
        assert item.count == 1
        assert item.href == "/events/admin?tab=requests"

    async def test_events_ignores_another_departments_request(self, db_session):
        from app.models.event_request import EventRequest, EventRequestStatus

        org = await _org(db_session)
        member = await _member(db_session, org)
        elsewhere = await _org(db_session)
        db_session.add(
            EventRequest(
                id=str(uuid.uuid4()),
                organization_id=elsewhere.id,
                contact_name="Someone Else",
                contact_email="them@example.test",
                outreach_type="station_tour",
                description="Their tour",
                status=EventRequestStatus.SUBMITTED,
            )
        )
        await db_session.flush()

        assert "pending_event_requests" not in await _queue(
            db_session, org, member, "events"
        )

    async def test_training_reports_a_submission_awaiting_review(self, db_session):
        from app.models.training import (
            SubmissionStatus,
            TrainingSubmission,
            TrainingType,
        )

        org = await _org(db_session)
        member = await _member(db_session, org)
        db_session.add(
            TrainingSubmission(
                id=str(uuid.uuid4()),
                organization_id=org.id,
                submitted_by=member.id,
                course_name="Vehicle Extrication",
                training_type=TrainingType.SKILLS_PRACTICE,
                completion_date=TODAY - timedelta(days=9),
                hours_completed=4.0,
                status=SubmissionStatus.PENDING_REVIEW,
                # From the pinned TODAY, not the clock: a run crossing UTC
                # midnight would otherwise age it a day short.
                submitted_at=datetime.combine(
                    TODAY - timedelta(days=9), time(12), timezone.utc
                ),
            )
        )
        await db_session.flush()

        item = (await _queue(db_session, org, member, "training"))[
            "pending_submissions"
        ]
        assert item.count == 1
        assert item.oldest_age_days == 9

    async def test_training_ignores_a_submission_already_reviewed(self, db_session):
        from app.models.training import (
            SubmissionStatus,
            TrainingSubmission,
            TrainingType,
        )

        org = await _org(db_session)
        member = await _member(db_session, org)
        db_session.add(
            TrainingSubmission(
                id=str(uuid.uuid4()),
                organization_id=org.id,
                submitted_by=member.id,
                course_name="Vehicle Extrication",
                training_type=TrainingType.SKILLS_PRACTICE,
                completion_date=TODAY - timedelta(days=9),
                hours_completed=4.0,
                status=SubmissionStatus.APPROVED,
                # From the pinned TODAY, not the clock: a run crossing UTC
                # midnight would otherwise age it a day short.
                submitted_at=datetime.combine(
                    TODAY - timedelta(days=9), time(12), timezone.utc
                ),
            )
        )
        await db_session.flush()

        assert "pending_submissions" not in await _queue(
            db_session, org, member, "training"
        )

    async def test_inventory_reports_a_pool_item_at_its_reorder_point(self, db_session):
        from app.models.inventory import InventoryItem, ItemStatus, TrackingType

        org = await _org(db_session)
        member = await _member(db_session, org)
        db_session.add(
            InventoryItem(
                id=str(uuid.uuid4()),
                organization_id=org.id,
                name="Nitrile gloves, large",
                tracking_type=TrackingType.POOL,
                quantity=2,
                reorder_point=6,
                status=ItemStatus.AVAILABLE,
            )
        )
        await db_session.flush()

        item = (await _queue(db_session, org, member, "inventory"))["below_par"]
        assert item.count == 1

    # A retired item is off the books; reordering it is not work anyone owes.
    async def test_inventory_ignores_a_retired_item(self, db_session):
        from app.models.inventory import InventoryItem, ItemStatus, TrackingType

        org = await _org(db_session)
        member = await _member(db_session, org)
        db_session.add(
            InventoryItem(
                id=str(uuid.uuid4()),
                organization_id=org.id,
                name="Nitrile gloves, large",
                tracking_type=TrackingType.POOL,
                quantity=0,
                reorder_point=6,
                status=ItemStatus.RETIRED,
                # Retiring sets both (InventoryService.retire_item).
                active=False,
            )
        )
        await db_session.flush()

        assert "below_par" not in await _queue(db_session, org, member, "inventory")

    # The hub counts what the inventory list's "Low stock" filter lists: stock
    # held in lots is read from the in-date lots, never from `quantity`, which
    # adding a lot does not change (CLAUDE.md pitfall #29).
    async def test_inventory_reads_lot_stock_as_the_low_stock_list_does(
        self, db_session
    ):
        from app.models.inventory import (
            InventoryItem,
            InventoryLot,
            ItemStatus,
            TrackingType,
        )
        from app.services.inventory_service import InventoryService

        org = await _org(db_session)
        member = await _member(db_session, org)
        expired_only = InventoryItem(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            name="Burn dressings",
            tracking_type=TrackingType.POOL,
            quantity=50,
            reorder_point=10,
            status=ItemStatus.AVAILABLE,
        )
        well_stocked = InventoryItem(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            name="Hand warmers",
            tracking_type=TrackingType.POOL,
            quantity=40,
            reorder_point=10,
            status=ItemStatus.AVAILABLE,
        )
        db_session.add_all([expired_only, well_stocked])
        await db_session.flush()
        db_session.add_all(
            [
                InventoryLot(
                    id=str(uuid.uuid4()),
                    organization_id=org.id,
                    inventory_item_id=expired_only.id,
                    lot_number="A1",
                    expiration_date=TODAY - timedelta(days=30),
                    quantity=50,
                ),
                InventoryLot(
                    id=str(uuid.uuid4()),
                    organization_id=org.id,
                    inventory_item_id=well_stocked.id,
                    lot_number="B1",
                    expiration_date=TODAY + timedelta(days=300),
                    quantity=40,
                ),
            ]
        )
        await db_session.flush()

        listed = await InventoryService(db_session).get_low_stock_items_for_alerts(
            org.id
        )
        assert [item.id for item, _, _ in listed] == [expired_only.id]

        item = (await _queue(db_session, org, member, "inventory"))["below_par"]
        assert item.count == 1
        assert item.detail == "1 out of stock entirely"
        # It opens the per-item list this count is, not Reorder Requests,
        # whose suggestions are by category threshold and may not name it.
        assert item.href == "/inventory/admin/items?low_stock=true"

    # An item with no reorder point has no par to be under. Comparing against
    # NULL would either count everything or nothing, and both are wrong.
    async def test_inventory_ignores_an_item_with_no_reorder_point(self, db_session):
        from app.models.inventory import InventoryItem, ItemStatus, TrackingType

        org = await _org(db_session)
        member = await _member(db_session, org)
        db_session.add(
            InventoryItem(
                id=str(uuid.uuid4()),
                organization_id=org.id,
                name="Nitrile gloves, large",
                tracking_type=TrackingType.POOL,
                quantity=0,
                reorder_point=None,
                status=ItemStatus.AVAILABLE,
            )
        )
        await db_session.flush()

        assert "below_par" not in await _queue(db_session, org, member, "inventory")


class TestAgeDaysUsesTheDepartmentsLocalCalendar:
    """`_age_days` took `.date()` on a UTC datetime with no conversion to the
    org's local timezone, then compared it against `ctx.today` — which *is*
    org-local. For a department whose local calendar date runs ahead of
    UTC's, a row created just after local midnight still carried the prior
    UTC date and read as a day older than it actually was.

    Asia/Tokyo (UTC+9) is used because the two dates disagree for nine hours
    of every day, not just across a narrow dateline instant. `ctx.today` is
    built by hand rather than through `_context()`'s real
    `datetime.now(timezone.utc)`, so the assertion is exact regardless of
    when the suite happens to run — subclassing `datetime` to freeze that
    clock was tried and rejected here, because the module's own
    `isinstance(value, datetime)` checks (this one included) then stop
    matching real, unpatched `datetime` instances coming back from the
    database.
    """

    async def test_a_submission_just_after_local_midnight_ages_as_zero_not_one(
        self, db_session
    ):
        from app.models.training import (
            SubmissionStatus,
            TrainingSubmission,
            TrainingType,
        )
        from app.services.admin_hub_service import MetricContext

        org = await _org(db_session, timezone="Asia/Tokyo")
        member = await _member(db_session, org)
        # 00:15 local on Jan 2 = 15:15 UTC on Jan 1 - just after local
        # midnight, and still "today" (Jan 1) by a bare UTC date.
        db_session.add(
            TrainingSubmission(
                id=str(uuid.uuid4()),
                organization_id=org.id,
                submitted_by=member.id,
                course_name="Vehicle Extrication",
                training_type=TrainingType.SKILLS_PRACTICE,
                completion_date=date(2026, 1, 1),
                hours_completed=4.0,
                status=SubmissionStatus.PENDING_REVIEW,
                submitted_at=datetime(2026, 1, 1, 15, 15, tzinfo=timezone.utc),
            )
        )
        await db_session.flush()

        # What `_context()` would compute for this org at 05:00 Tokyo time
        # (20:00 UTC on Jan 1) — Tokyo's calendar has already turned to Jan 2.
        ctx = MetricContext(
            db=db_session,
            organization_id=org.id,
            user=member,
            today=date(2026, 1, 2),
            timezone_name="Asia/Tokyo",
            local_midnight=datetime(2026, 1, 1, 15, 0, tzinfo=timezone.utc),
            enabled_modules={"training"},
        )

        items = await MODULE_REGISTRY["training"].attention(ctx)
        item = {i.key: i for i in items}["pending_submissions"]

        # Pre-fix this read 1 (bare UTC date behind the org-local `today`).
        assert item.oldest_age_days == 0


class TestEventsAttendanceRateOrgScoping:
    """LOC2-32-1: _events_attendance_rate joins EventRSVP to Event and, before
    this fix, filtered organization_id only on the RSVP side — relying on the
    invariant that an RSVP's org always matches its parent Event's org rather
    than verifying it. This constructs the invariant-violating row directly
    (as a future bug elsewhere in the RSVP-creation path could) and asserts
    the metric no longer counts it once Event.organization_id is filtered
    independently."""

    async def _event(self, db_session, org, *, days_ago: int):
        from app.models.event import Event, EventType

        now = datetime.now(timezone.utc)
        event = Event(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            title="Drill Night",
            event_type=EventType.TRAINING,
            start_datetime=now - timedelta(days=days_ago, hours=2),
            end_datetime=now - timedelta(days=days_ago),
        )
        db_session.add(event)
        await db_session.flush()
        return event

    async def _rsvp(self, db_session, org, event, user, *, checked_in: bool):
        from app.models.event import EventRSVP, RSVPStatus

        rsvp = EventRSVP(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            event_id=event.id,
            user_id=user.id,
            status=RSVPStatus.GOING,
            checked_in=checked_in,
        )
        db_session.add(rsvp)
        await db_session.flush()
        return rsvp

    async def test_attendance_rate_ignores_an_rsvp_pointed_at_another_orgs_event(
        self, db_session
    ):
        from app.services.admin_hub_service import _events_attendance_rate

        org = await _org(db_session)
        other_org = await _org(db_session)
        member = await _member(db_session, org)

        own_event = await self._event(db_session, org, days_ago=1)
        await self._rsvp(db_session, org, own_event, member, checked_in=True)

        # An RSVP correctly stamped with org's own organization_id (so the
        # RSVP-side filter alone doesn't catch it), but pointing via event_id
        # at another org's event — a data-integrity violation this metric
        # must not trust blindly via an unscoped join.
        other_event = await self._event(db_session, other_org, days_ago=1)
        await self._rsvp(db_session, org, other_event, member, checked_in=True)

        ctx = await AdminHubService(db_session)._context(member)
        value, context = await _events_attendance_rate(ctx)

        # Only the RSVP for org's own event counts — 1 of 1, not 2 of 2
        # (which is what an unscoped join to Event would report).
        assert value == "100%"
        assert context == "1 of 1, last 90 days"

    async def test_attendance_rate_still_counts_the_normal_case(self, db_session):
        from app.services.admin_hub_service import _events_attendance_rate

        org = await _org(db_session)
        going_only = await _member(db_session, org)
        attended = await _member(db_session, org)

        event = await self._event(db_session, org, days_ago=2)
        await self._rsvp(db_session, org, event, going_only, checked_in=False)
        await self._rsvp(db_session, org, event, attended, checked_in=True)

        ctx = await AdminHubService(db_session)._context(going_only)
        value, context = await _events_attendance_rate(ctx)

        assert value == "50%"
        assert context == "1 of 2, last 90 days"


class TestInventoryIssuedToMembers:
    """The "Issued to members" headline counts what the Members page counts.

    It used to count open pool issuances only, so a department whose gear was
    all permanently assigned read "0, held by 0 members" on the administration
    page while Inventory → Members, one click away, listed every item.
    """

    async def _metric(self, db_session, org, viewer) -> tuple[str, str]:
        ctx = await AdminHubService(db_session)._context(viewer)
        metric = next(
            m
            for m in MODULE_REGISTRY["inventory"].metrics
            if m.key == "issued_to_members"
        )
        return await metric.resolve(ctx)

    async def _item(self, db_session, org, name, tracking_type):
        from app.models.inventory import InventoryItem, ItemStatus

        item = InventoryItem(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            name=name,
            tracking_type=tracking_type,
            quantity=10,
            status=ItemStatus.AVAILABLE,
        )
        db_session.add(item)
        await db_session.flush()
        return item

    async def test_counts_assignments_loans_and_issued_stock(self, db_session):
        from app.models.inventory import (
            CheckOutRecord,
            ItemAssignment,
            ItemIssuance,
            TrackingType,
        )
        from app.services.inventory_service import InventoryService

        org = await _org(db_session)
        viewer = await _member(db_session, org)
        holder = await _member(db_session, org)
        borrower = await _member(db_session, org)
        radio = await self._item(
            db_session, org, "Portable radio", TrackingType.INDIVIDUAL
        )
        light = await self._item(
            db_session, org, "Scene light", TrackingType.INDIVIDUAL
        )
        gloves = await self._item(db_session, org, "Gloves", TrackingType.POOL)
        db_session.add_all(
            [
                ItemAssignment(
                    id=str(uuid.uuid4()),
                    organization_id=org.id,
                    item_id=radio.id,
                    user_id=holder.id,
                    is_active=True,
                ),
                CheckOutRecord(
                    id=str(uuid.uuid4()),
                    organization_id=org.id,
                    item_id=light.id,
                    user_id=borrower.id,
                    checked_out_at=datetime.now(timezone.utc),
                    is_returned=False,
                ),
                ItemIssuance(
                    id=str(uuid.uuid4()),
                    organization_id=org.id,
                    item_id=gloves.id,
                    user_id=holder.id,
                    quantity_issued=2,
                    is_returned=False,
                ),
            ]
        )
        await db_session.flush()

        value, context = await self._metric(db_session, org, viewer)

        assert (value, context) == ("4", "held by 2 members")
        members_page = await InventoryService(db_session).get_members_inventory_summary(
            org.id
        )
        assert sum(m["total_items"] for m in members_page) == 4

    async def test_returned_gear_is_not_counted(self, db_session):
        from app.models.inventory import ItemAssignment, TrackingType

        org = await _org(db_session)
        viewer = await _member(db_session, org)
        radio = await self._item(
            db_session, org, "Portable radio", TrackingType.INDIVIDUAL
        )
        db_session.add(
            ItemAssignment(
                id=str(uuid.uuid4()),
                organization_id=org.id,
                item_id=radio.id,
                user_id=viewer.id,
                is_active=False,
                returned_date=datetime.now(timezone.utc),
            )
        )
        await db_session.flush()

        assert await self._metric(db_session, org, viewer) == (
            "0",
            "held by 0 members",
        )
