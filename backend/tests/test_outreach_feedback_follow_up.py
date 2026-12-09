"""Marking a low outreach feedback rating as followed up.

These pin that only a low rating can be marked (the bottom three-fifths of
the scale, as the coordinator notice flags it), that a mark records who, when
and what was done and can be cleared, that each change is logged in the
request's activity, that the officers' list puts open low ratings ahead of
followed-up ones, and that another department's request is out of reach —
against real rows.
"""

import uuid
from datetime import datetime, timedelta, timezone

import pytest
from pydantic import ValidationError
from sqlalchemy import select

from app.api.dependencies import PermissionChecker
from app.models.event_request import (
    EventRequest,
    EventRequestActivity,
    EventRequestFeedback,
    EventRequestStatus,
    generate_status_token,
)
from app.models.user import Organization, User, UserStatus
from app.schemas.event_request import FeedbackFollowUpMark, FeedbackFollowUpNoteEdit
from app.services.outreach_feedback_service import (
    FeedbackError,
    OutreachFeedbackService,
)

pytestmark = pytest.mark.integration

TZ = "America/New_York"


async def _dept(db_session, label="Follow"):
    """A department with the starter form (a 1-5 rating) and an officer."""
    org = Organization(
        name=f"{label} FD", slug=f"{label.lower()}-{uuid.uuid4().hex[:10]}", timezone=TZ
    )
    db_session.add(org)
    await db_session.flush()
    officer = User(
        organization_id=org.id,
        username=f"{label.lower()}-{org.id[:8]}",
        email=f"{label.lower()}-{org.id[:8]}@example.test",
        first_name="Sarah",
        last_name="Chen",
        status=UserStatus.ACTIVE,
    )
    db_session.add(officer)
    await db_session.flush()
    await OutreachFeedbackService(db_session).create_starter_form(org, str(officer.id))
    return org, officer


@pytest.fixture
async def dept(db_session):
    return await _dept(db_session)


async def _answered(db_session, org, *, rating, days_ago=1):
    req = EventRequest(
        organization_id=org.id,
        contact_name="Priya Natarajan",
        contact_email="priya@example.test",
        organization_name="Willow Creek Preschool",
        outreach_type="station_tour",
        description="A station tour for the preschool",
        status=EventRequestStatus.COMPLETED,
        status_token=generate_status_token(),
    )
    db_session.add(req)
    await db_session.flush()
    db_session.add(
        EventRequestFeedback(
            organization_id=org.id,
            request_id=req.id,
            rating=rating,
            submitted_at=datetime.now(timezone.utc).replace(microsecond=0)
            - timedelta(days=days_ago, minutes=5),
        )
    )
    await db_session.flush()
    return req


async def _activity(db_session, req):
    return (
        (
            await db_session.execute(
                select(EventRequestActivity)
                .where(
                    EventRequestActivity.request_id == req.id,
                    EventRequestActivity.action.like("feedback_%"),
                )
                .order_by(EventRequestActivity.created_at)
            )
        )
        .scalars()
        .all()
    )


class TestMarking:
    async def test_a_low_rating_records_who_when_and_what(self, db_session, dept):
        org, officer = dept
        req = await _answered(db_session, org, rating=2)
        service = OutreachFeedbackService(db_session)

        assert await service.mark_followed_up(
            org, str(req.id), str(officer.id), "  Called the director.  "
        )

        read = await service.for_request(str(org.id), str(req.id))
        assert read["low_rating"] is True
        assert read["rating_scale_max"] == 5
        assert read["follow_up"]["followed_up_by_name"] == "Sarah Chen"
        assert read["follow_up"]["note"] == "Called the director."
        assert read["follow_up"]["followed_up_at"] is not None
        (logged,) = await _activity(db_session, req)
        assert logged.action == "feedback_followed_up"
        assert logged.notes == "Followed up the low rating: Called the director."
        assert logged.performed_by == str(officer.id)

    async def test_marking_again_replaces_the_note(self, db_session, dept):
        org, officer = dept
        req = await _answered(db_session, org, rating=3)
        service = OutreachFeedbackService(db_session)
        await service.mark_followed_up(org, str(req.id), str(officer.id), "Emailed")

        await service.mark_followed_up(org, str(req.id), str(officer.id), None)

        read = await service.for_request(str(org.id), str(req.id))
        assert read["follow_up"]["note"] is None
        assert len(await _activity(db_session, req)) == 2

    async def test_a_good_rating_cannot_be_marked(self, db_session, dept):
        org, officer = dept
        req = await _answered(db_session, org, rating=4)

        with pytest.raises(FeedbackError, match="Only a low rating"):
            await OutreachFeedbackService(db_session).mark_followed_up(
                org, str(req.id), str(officer.id), "x"
            )

        feedback = await db_session.scalar(
            select(EventRequestFeedback).where(
                EventRequestFeedback.request_id == req.id
            )
        )
        assert feedback.followed_up_at is None
        assert await _activity(db_session, req) == []

    async def test_another_departments_request_is_out_of_reach(self, db_session, dept):
        org, officer = dept
        other, _ = await _dept(db_session, "Other")
        theirs = await _answered(db_session, other, rating=1)
        service = OutreachFeedbackService(db_session)

        assert not await service.mark_followed_up(
            org, str(theirs.id), str(officer.id), "x"
        )
        assert not await service.clear_follow_up(
            str(org.id), str(theirs.id), str(officer.id)
        )
        assert await _activity(db_session, theirs) == []

    def test_the_note_is_capped(self):
        assert FeedbackFollowUpMark(note="x" * 2000).note == "x" * 2000
        with pytest.raises(ValidationError):
            FeedbackFollowUpMark(note="x" * 2001)


class TestClearing:
    async def test_a_mark_made_in_error_is_cleared_and_logged(self, db_session, dept):
        org, officer = dept
        req = await _answered(db_session, org, rating=2)
        service = OutreachFeedbackService(db_session)
        await service.mark_followed_up(org, str(req.id), str(officer.id), "Called")

        assert await service.clear_follow_up(str(org.id), str(req.id), str(officer.id))

        read = await service.for_request(str(org.id), str(req.id))
        assert read["follow_up"] is None
        feedback = await db_session.scalar(
            select(EventRequestFeedback).where(
                EventRequestFeedback.request_id == req.id
            )
        )
        assert (feedback.followed_up_by, feedback.follow_up_note) == (None, None)
        # Both rows land in the same second, so compare without order.
        assert sorted(a.action for a in await _activity(db_session, req)) == [
            "feedback_follow_up_cleared",
            "feedback_followed_up",
        ]

    async def test_clearing_an_unmarked_rating_logs_nothing(self, db_session, dept):
        org, officer = dept
        req = await _answered(db_session, org, rating=2)

        assert await OutreachFeedbackService(db_session).clear_follow_up(
            str(org.id), str(req.id), str(officer.id)
        )

        assert await _activity(db_session, req) == []


class TestEditingTheNote:
    async def test_changes_the_note_and_keeps_who_and_when(self, db_session, dept):
        org, officer = dept
        other_officer = User(
            organization_id=org.id,
            username=f"edit-{org.id[:8]}",
            email=f"edit-{org.id[:8]}@example.test",
            first_name="Marcus",
            last_name="Webb",
            status=UserStatus.ACTIVE,
        )
        db_session.add(other_officer)
        await db_session.flush()
        req = await _answered(db_session, org, rating=2)
        service = OutreachFeedbackService(db_session)
        await service.mark_followed_up(org, str(req.id), str(officer.id), "Called")
        before = (await service.for_request(str(org.id), str(req.id)))["follow_up"]

        assert await service.edit_follow_up_note(
            str(org.id), str(req.id), str(other_officer.id), "  Called and visited.  "
        )

        after = (await service.for_request(str(org.id), str(req.id)))["follow_up"]
        assert after["note"] == "Called and visited."
        assert after["followed_up_by_name"] == "Sarah Chen"
        assert after["followed_up_at"] == before["followed_up_at"]
        edited = [
            a
            for a in await _activity(db_session, req)
            if a.action == "feedback_follow_up_note_changed"
        ]
        assert [(a.notes, a.performed_by) for a in edited] == [
            ("Changed the follow-up note: Called and visited.", str(other_officer.id))
        ]

    async def test_an_emptied_note_is_removed(self, db_session, dept):
        org, officer = dept
        req = await _answered(db_session, org, rating=2)
        service = OutreachFeedbackService(db_session)
        await service.mark_followed_up(org, str(req.id), str(officer.id), "Called")

        assert await service.edit_follow_up_note(
            str(org.id), str(req.id), str(officer.id), "   "
        )

        read = await service.for_request(str(org.id), str(req.id))
        assert read["follow_up"] is not None
        assert read["follow_up"]["note"] is None
        assert "Removed the follow-up note" in [
            a.notes for a in await _activity(db_session, req)
        ]

    async def test_saving_the_same_note_logs_nothing(self, db_session, dept):
        org, officer = dept
        req = await _answered(db_session, org, rating=2)
        service = OutreachFeedbackService(db_session)
        await service.mark_followed_up(org, str(req.id), str(officer.id), "Called")

        assert await service.edit_follow_up_note(
            str(org.id), str(req.id), str(officer.id), "Called "
        )

        assert [a.action for a in await _activity(db_session, req)] == [
            "feedback_followed_up"
        ]

    async def test_an_open_rating_has_no_note_to_edit(self, db_session, dept):
        org, officer = dept
        req = await _answered(db_session, org, rating=2)

        with pytest.raises(FeedbackError, match="not been marked as followed up"):
            await OutreachFeedbackService(db_session).edit_follow_up_note(
                str(org.id), str(req.id), str(officer.id), "Called"
            )

        assert await _activity(db_session, req) == []

    async def test_another_departments_request_is_out_of_reach(self, db_session, dept):
        org, officer = dept
        other, other_officer = await _dept(db_session, "Elsewhere")
        theirs = await _answered(db_session, other, rating=1)
        service = OutreachFeedbackService(db_session)
        await service.mark_followed_up(
            other, str(theirs.id), str(other_officer.id), "Theirs"
        )

        assert not await service.edit_follow_up_note(
            str(org.id), str(theirs.id), str(officer.id), "Mine"
        )

        read = await service.for_request(str(other.id), str(theirs.id))
        assert read["follow_up"]["note"] == "Theirs"

    def test_the_edit_must_name_the_note(self):
        # An omitted key means "leave it alone" on an update (CLAUDE.md
        # pitfall #1), so an edit that omits the note is refused rather than
        # read as a clear; an explicit null is the clear.
        with pytest.raises(ValidationError):
            FeedbackFollowUpNoteEdit()
        assert FeedbackFollowUpNoteEdit(note=None).note is None
        assert FeedbackFollowUpNoteEdit(note="x" * 2000).note == "x" * 2000
        with pytest.raises(ValidationError):
            FeedbackFollowUpNoteEdit(note="x" * 2001)

    def test_the_patch_route_takes_the_edit_schema(self):
        from app.api.v1.endpoints import event_requests

        (route,) = [
            r
            for r in event_requests.router.routes
            if getattr(r, "path", "")
            == "/event-requests/{request_id}/feedback/follow-up"
            and "PATCH" in r.methods
        ]
        assert route.body_field.field_info.annotation is FeedbackFollowUpNoteEdit


class TestTheList:
    async def test_open_low_ratings_lead_followed_up_ones(self, db_session, dept):
        org, officer = dept
        followed = await _answered(db_session, org, rating=1, days_ago=1)
        still_open = await _answered(db_session, org, rating=3, days_ago=6)
        good = await _answered(db_session, org, rating=5, days_ago=0)
        service = OutreachFeedbackService(db_session)
        await service.mark_followed_up(org, str(followed.id), str(officer.id), "Met")

        listed = (await service.list_responses(org, "all"))["responses"]

        assert [r["request_id"] for r in listed] == [
            str(still_open.id),
            str(followed.id),
            str(good.id),
        ]
        assert listed[0]["follow_up"] is None
        assert listed[1]["follow_up"]["followed_up_by_name"] == "Sarah Chen"
        assert listed[1]["follow_up"]["note"] == "Met"


class TestTheEndpoints:
    @pytest.mark.parametrize("method", ["PUT", "PATCH", "DELETE"])
    def test_need_events_manage(self, method):
        from app.api.v1.endpoints import event_requests

        (route,) = [
            r
            for r in event_requests.router.routes
            if getattr(r, "path", "")
            == "/event-requests/{request_id}/feedback/follow-up"
            and method in r.methods
        ]
        assert [
            d.call.required_permissions
            for d in route.dependant.dependencies
            if isinstance(d.call, PermissionChecker)
        ] == [["events.manage"]]
