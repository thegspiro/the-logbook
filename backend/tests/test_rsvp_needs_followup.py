"""What happens to RSVP needs after they are given (owner decisions
2026-12-05 and 2026-12-07).

* Saving the profile's needs updates the member's RSVPs to events not yet
  over, so hosts do not plan from an answer the member has since changed.
* The answers are cleared from RSVPs 30 days after their event ends.
* Exporting the roster is recorded in the audit log.
"""

import re
from datetime import timedelta
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest
from fastapi import HTTPException
from sqlalchemy import select, text, update

from app.api.v1.endpoints.events import record_attendance_export
from app.api.v1.endpoints.users import set_my_event_needs
from app.models.audit import AuditLog
from app.models.event import Event, EventRSVP, RSVPHistory, RSVPStatus
from app.models.user import User
from app.schemas.user import EventNeeds
from app.services.event_service import RSVP_NEEDS_RETENTION_DAYS, EventService
from app.services.scheduled_tasks import (
    SCHEDULE,
    TASK_RUNNERS,
    run_event_rsvp_needs_retention,
)
from tests.waiver_request_support import load, make_member, make_org, make_session, uid
from tests.waiver_request_support import utc as _utc

UPCOMING = _utc(2040, 6, 1, 23)
LONG_AGO = _utc(2020, 6, 1, 23)


@pytest.fixture
async def dept(db_session):
    org = await make_org(db_session)
    member = await make_member(db_session, org, "Pat")
    other = await make_member(db_session, org, "Sam")
    neighbour_org = await make_org(db_session)
    neighbour = await make_member(db_session, neighbour_org, "Pat")
    drill = await make_session(db_session, org, UPCOMING)
    banquet = await make_session(
        db_session, org, UPCOMING + timedelta(days=1), title="Banquet"
    )
    old_banquet = await make_session(db_session, org, LONG_AGO, title="Old Banquet")
    neighbour_banquet = await make_session(db_session, neighbour_org, UPCOMING)
    await db_session.execute(
        update(Event)
        .where(Event.id.in_([banquet, old_banquet, neighbour_banquet]))
        .values(ask_dietary_restrictions=True)
    )
    await db_session.flush()
    return SimpleNamespace(
        org=org,
        member=member,
        other=other,
        neighbour_org=neighbour_org,
        neighbour=neighbour,
        drill=drill,
        banquet=banquet,
        old_banquet=old_banquet,
        neighbour_banquet=neighbour_banquet,
    )


async def _seat(
    db,
    org,
    event_id,
    user_id,
    *,
    status=RSVPStatus.GOING,
    dietary=None,
    access=None,
    answered_by_member=True,
):
    """An RSVP as it stands in the table, whenever its event was.

    A member's own answer leaves a history row with no ``changed_by``; a host
    adding the member to the roster leaves none.
    """
    rsvp_id = uid()
    db.add(
        EventRSVP(
            id=rsvp_id,
            organization_id=org,
            event_id=event_id,
            user_id=user_id,
            status=status,
            dietary_restrictions=dietary,
            accessibility_needs=access,
        )
    )
    await db.flush()
    if answered_by_member:
        db.add(
            RSVPHistory(
                id=uid(),
                rsvp_id=rsvp_id,
                event_id=event_id,
                user_id=user_id,
                old_status=None,
                new_status=status.value,
            )
        )
        await db.flush()


async def _needs(db, event_id, user_id):
    row = (
        await db.execute(
            select(EventRSVP)
            .where(EventRSVP.event_id == event_id, EventRSVP.user_id == user_id)
            .execution_options(populate_existing=True)
        )
    ).scalar_one()
    return row.dietary_restrictions, row.accessibility_needs


async def _save(db, dept, **needs):
    member = await load(db, dept.member)
    await set_my_event_needs(EventNeeds(**needs), current_user=member, db=db)


@pytest.mark.integration
class TestSavingTheProfileUpdatesUpcomingRsvps:
    async def test_upcoming_rsvps_follow_the_profile(self, db_session, dept):
        await _seat(db_session, dept.org, dept.drill, dept.member, access="Ramp")
        await _seat(
            db_session,
            dept.org,
            dept.banquet,
            dept.member,
            dietary="Vegetarian",
            access="Ramp",
        )

        await _save(
            db_session, dept, dietary_restrictions="Vegan", accessibility_needs="Lift"
        )

        # The drill serves no food, so it still takes no dietary answer.
        assert await _needs(db_session, dept.drill, dept.member) == (None, "Lift")
        assert await _needs(db_session, dept.banquet, dept.member) == ("Vegan", "Lift")

    async def test_a_roster_a_host_put_the_member_on_is_not_told(
        self, db_session, dept
    ):
        await _seat(
            db_session, dept.org, dept.banquet, dept.member, answered_by_member=False
        )

        await _save(
            db_session, dept, dietary_restrictions="Vegan", accessibility_needs="Lift"
        )

        assert await _needs(db_session, dept.banquet, dept.member) == (None, None)

    async def test_an_event_ended_early_keeps_what_its_hosts_planned_from(
        self, db_session, dept
    ):
        await _seat(db_session, dept.org, dept.banquet, dept.member, access="Ramp")
        await db_session.execute(
            update(Event)
            .where(Event.id == dept.banquet)
            .values(actual_end_time=LONG_AGO)
        )

        await _save(db_session, dept, accessibility_needs="Lift")

        assert await _needs(db_session, dept.banquet, dept.member) == (None, "Ramp")

    async def test_clearing_the_profile_clears_them(self, db_session, dept):
        await _seat(
            db_session,
            dept.org,
            dept.banquet,
            dept.member,
            dietary="Vegetarian",
            access="Ramp",
        )

        await _save(db_session, dept)

        assert await _needs(db_session, dept.banquet, dept.member) == (None, None)

    async def test_a_past_event_and_a_declined_one_are_left_alone(
        self, db_session, dept
    ):
        await _seat(
            db_session,
            dept.org,
            dept.old_banquet,
            dept.member,
            dietary="Vegetarian",
            access="Ramp",
        )
        await _seat(
            db_session,
            dept.org,
            dept.banquet,
            dept.member,
            status=RSVPStatus.NOT_GOING,
        )

        await _save(
            db_session, dept, dietary_restrictions="Vegan", accessibility_needs="Lift"
        )

        assert await _needs(db_session, dept.old_banquet, dept.member) == (
            "Vegetarian",
            "Ramp",
        )
        assert await _needs(db_session, dept.banquet, dept.member) == (None, None)

    async def test_nobody_elses_rsvp_is_touched(self, db_session, dept):
        await _seat(db_session, dept.org, dept.banquet, dept.other, access="Ramp")
        await _seat(
            db_session,
            dept.neighbour_org,
            dept.neighbour_banquet,
            dept.neighbour,
            access="Ramp",
        )

        await _save(db_session, dept, accessibility_needs="Lift")

        assert await _needs(db_session, dept.banquet, dept.other) == (None, "Ramp")
        assert await _needs(db_session, dept.neighbour_banquet, dept.neighbour) == (
            None,
            "Ramp",
        )


@pytest.mark.integration
class TestClearingNeedsAfterTheEvent:
    async def _ended(self, db, org, days_ago, now):
        """An event that ended ``days_ago`` days before ``now``; its id."""
        return await make_session(
            db, org, now - timedelta(days=days_ago, hours=2), title="Ended"
        )

    async def test_clears_past_the_period_and_keeps_inside_it(self, db_session, dept):
        now = _utc(2031, 3, 1, 12)
        expired = await self._ended(db_session, dept.org, 31, now)
        recent = await self._ended(db_session, dept.org, 29, now)
        for event_id in (expired, recent):
            await _seat(
                db_session,
                dept.org,
                event_id,
                dept.member,
                dietary="Vegetarian",
                access="Ramp",
            )

        service = EventService(db_session)
        cleared = await service.clear_expired_rsvp_needs(dept.org, now=now)

        assert cleared == 1
        assert await _needs(db_session, expired, dept.member) == (None, None)
        assert await _needs(db_session, recent, dept.member) == ("Vegetarian", "Ramp")
        # Safe to run twice: nothing is left to clear.
        assert await service.clear_expired_rsvp_needs(dept.org, now=now) == 0

    async def test_an_event_that_ran_late_is_dated_from_its_recorded_finish(
        self, db_session, dept
    ):
        now = _utc(2031, 3, 1, 12)
        ran_late = await self._ended(db_session, dept.org, 31, now)
        await db_session.execute(
            update(Event)
            .where(Event.id == ran_late)
            .values(actual_end_time=now - timedelta(days=29))
        )
        await _seat(db_session, dept.org, ran_late, dept.member, access="Ramp")

        cleared = await EventService(db_session).clear_expired_rsvp_needs(
            dept.org, now=now
        )

        assert cleared == 0
        assert await _needs(db_session, ran_late, dept.member) == (None, "Ramp")

    async def test_keeps_the_rsvp_the_profile_and_other_departments(
        self, db_session, dept
    ):
        now = _utc(2031, 3, 1, 12)
        expired = await self._ended(db_session, dept.org, 40, now)
        theirs = await self._ended(db_session, dept.neighbour_org, 40, now)
        await _seat(db_session, dept.org, expired, dept.member, access="Ramp")
        await _seat(
            db_session, dept.neighbour_org, theirs, dept.neighbour, access="Ramp"
        )
        await db_session.execute(
            update(User)
            .where(User.id == dept.member)
            .values(event_accessibility_needs="Ramp")
        )

        await EventService(db_session).clear_expired_rsvp_needs(dept.org, now=now)

        row = (
            await db_session.execute(
                select(EventRSVP).where(
                    EventRSVP.event_id == expired, EventRSVP.user_id == dept.member
                )
            )
        ).scalar_one()
        assert row.status == RSVPStatus.GOING
        assert (await load(db_session, dept.member)).event_accessibility_needs == "Ramp"
        assert await _needs(db_session, theirs, dept.neighbour) == (None, "Ramp")

    async def test_the_nightly_task_clears_every_department(self, db_session, dept):
        for org, user in (
            (dept.org, dept.member),
            (dept.neighbour_org, dept.neighbour),
        ):
            old = await make_session(db_session, org, LONG_AGO, title="Ended")
            await _seat(db_session, org, old, user, access="Ramp")
            setattr(dept, f"old_{user}", old)

        await run_event_rsvp_needs_retention(db_session)

        for user in (dept.member, dept.neighbour):
            assert await _needs(db_session, getattr(dept, f"old_{user}"), user) == (
                None,
                None,
            )


@pytest.mark.integration
class TestRecordingAnExport:
    async def _host(self, db, dept):
        await db.execute(
            update(Event)
            .where(Event.id == dept.banquet)
            .values(organizer_id=dept.member)
        )
        await db.flush()
        return await load(db, dept.member)

    async def test_the_organizer_export_is_recorded_with_its_counts(
        self, db_session, dept
    ):
        host = await self._host(db_session, dept)
        await _seat(db_session, dept.org, dept.banquet, dept.member, access="Ramp")
        await _seat(db_session, dept.org, dept.banquet, dept.other, dietary="")

        await record_attendance_export(dept.banquet, db=db_session, current_user=host)

        entry = (
            await db_session.execute(
                select(AuditLog).where(
                    AuditLog.event_type == "event_attendance_exported",
                    AuditLog.user_id == dept.member,
                )
            )
        ).scalar_one()
        assert entry.event_data == {
            "event_id": dept.banquet,
            "rsvps": 2,
            "rsvps_with_needs": 1,
        }

    async def test_a_declined_members_old_answer_is_not_counted(self, db_session, dept):
        # EV2-60: the page leaves a declined member's old answer out of the
        # file, so the record of what the file carried must not count it.
        host = await self._host(db_session, dept)
        await _seat(
            db_session,
            dept.org,
            dept.banquet,
            dept.other,
            status=RSVPStatus.NOT_GOING,
            dietary="Halal",
        )

        await record_attendance_export(dept.banquet, db=db_session, current_user=host)

        entry = (
            await db_session.execute(
                select(AuditLog).where(
                    AuditLog.event_type == "event_attendance_exported",
                    AuditLog.user_id == dept.member,
                )
            )
        ).scalar_one()
        assert entry.event_data == {
            "event_id": dept.banquet,
            "rsvps": 1,
            "rsvps_with_needs": 0,
        }

    async def test_an_export_that_cannot_be_recorded_is_refused(self, db_session, dept):
        host = await self._host(db_session, dept)

        # log_audit_event reports a failed insert by returning None.
        with patch(
            "app.api.v1.endpoints.events.log_audit_event", AsyncMock(return_value=None)
        ):
            with pytest.raises(HTTPException) as refused:
                await record_attendance_export(
                    dept.banquet, db=db_session, current_user=host
                )

        assert refused.value.status_code == 503

    async def test_a_member_who_does_not_run_the_event_is_refused(
        self, db_session, dept
    ):
        await self._host(db_session, dept)
        outsider = await load(db_session, dept.other)

        with pytest.raises(HTTPException) as refused:
            await record_attendance_export(
                dept.banquet, db=db_session, current_user=outsider
            )

        assert refused.value.status_code == 403

    async def test_another_departments_event_is_not_found(self, db_session, dept):
        host = await self._host(db_session, dept)

        with pytest.raises(HTTPException) as missing:
            await record_attendance_export(
                dept.neighbour_banquet, db=db_session, current_user=host
            )

        assert missing.value.status_code == 404


async def _stored(db, event_id, user_id):
    """The two answers as the database holds them, not as the model reads them."""
    return (
        await db.execute(
            text(
                "SELECT dietary_restrictions, accessibility_needs FROM event_rsvps "
                "WHERE event_id = :event AND user_id = :user"
            ),
            {"event": event_id, "user": user_id},
        )
    ).one()


@pytest.mark.integration
class TestAnswersAreCiphertextAtRest:
    """EV-32 (owner decision 2026-12-14): the RSVP's copies are encrypted like
    the profile's, on every path that writes them."""

    async def test_an_answer_given_on_an_rsvp_is_stored_encrypted(
        self, db_session, dept
    ):
        await _seat(
            db_session,
            dept.org,
            dept.banquet,
            dept.member,
            dietary="Coeliac",
            access="Ramp",
        )

        dietary, access = await _stored(db_session, dept.banquet, dept.member)

        assert dietary.startswith("$gcm2$")
        assert access.startswith("$gcm2$")
        assert "Coeliac" not in dietary
        assert "Ramp" not in access
        assert await _needs(db_session, dept.banquet, dept.member) == (
            "Coeliac",
            "Ramp",
        )

    async def test_the_profile_save_writes_ciphertext_to_upcoming_rsvps(
        self, db_session, dept
    ):
        await _seat(db_session, dept.org, dept.banquet, dept.member)

        await _save(
            db_session, dept, dietary_restrictions="Vegan", accessibility_needs="Ramp"
        )

        dietary, access = await _stored(db_session, dept.banquet, dept.member)
        assert dietary.startswith("$gcm2$")
        assert access.startswith("$gcm2$")
        assert await _needs(db_session, dept.banquet, dept.member) == ("Vegan", "Ramp")

    async def test_a_row_written_before_the_upgrade_still_reads(self, db_session, dept):
        await _seat(db_session, dept.org, dept.banquet, dept.member)
        await db_session.execute(
            text(
                "UPDATE event_rsvps SET accessibility_needs = 'Ramp' "
                "WHERE event_id = :event AND user_id = :user"
            ),
            {"event": dept.banquet, "user": dept.member},
        )

        assert await _needs(db_session, dept.banquet, dept.member) == (None, "Ramp")

    async def test_a_blank_answer_is_not_counted_in_the_export_record(
        self, db_session, dept
    ):
        # A blank is encrypted like any other text, so the database cannot
        # tell it from an answer; the count has to read it.
        await db_session.execute(
            update(Event)
            .where(Event.id == dept.banquet)
            .values(organizer_id=dept.member)
        )
        await _seat(db_session, dept.org, dept.banquet, dept.other, dietary="   ")
        host = await load(db_session, dept.member)

        await record_attendance_export(dept.banquet, db=db_session, current_user=host)

        entry = (
            await db_session.execute(
                select(AuditLog).where(
                    AuditLog.event_type == "event_attendance_exported",
                    AuditLog.user_id == dept.member,
                )
            )
        ).scalar_one()
        assert entry.event_data["rsvps_with_needs"] == 0


@pytest.mark.unit
class TestTheRetentionPeriodIsOneNumber:
    def test_the_task_is_scheduled_and_runnable(self):
        assert "event_rsvp_needs_retention" in SCHEDULE
        assert TASK_RUNNERS["event_rsvp_needs_retention"] is (
            run_event_rsvp_needs_retention
        )

    def test_the_page_tells_members_the_period_the_job_enforces(self):
        config = (
            Path(__file__).resolve().parents[2] / "frontend/src/constants/config.ts"
        ).read_text()
        told = re.search(r"RSVP_NEEDS_RETENTION_DAYS = (\d+);", config)

        assert told is not None
        assert int(told.group(1)) == RSVP_NEEDS_RETENTION_DAYS == 30
        assert (
            f"{RSVP_NEEDS_RETENTION_DAYS} days"
            in SCHEDULE["event_rsvp_needs_retention"]["description"]
        )
