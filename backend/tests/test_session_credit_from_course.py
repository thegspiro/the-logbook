"""The hours a Training event's session credits when the officer gives none.

``build_session_for_event`` (POST /events) and ``_course_fills_blanks``
(POST /training/sessions) are pure: they read the payload and the library
course, so these run on unsaved model instances.
"""

import uuid
from datetime import datetime, timedelta, timezone

import pytest

from app.models.event import Event
from app.models.training import TrainingCourse
from app.schemas.training_session import TrainingSessionAttach, TrainingSessionCreate
from app.services.training_session_service import (
    TrainingSessionService,
    _course_fills_blanks,
)

pytestmark = pytest.mark.unit

START = datetime(2030, 4, 18, 22, 0, tzinfo=timezone.utc)


def _event() -> Event:
    return Event(
        id=str(uuid.uuid4()),
        title="CPR Renewal Night",
        start_datetime=START,
        end_datetime=START + timedelta(hours=3),
    )


def _course(**hours: float | None) -> TrainingCourse:
    return TrainingCourse(
        id=str(uuid.uuid4()), name="CPR/AED Renewal", code="CPR-HCP", **hours
    )


def _credit(course: TrainingCourse, **details: object) -> float:
    session = TrainingSessionService.build_session_for_event(
        _event(),
        TrainingSessionAttach(course_id=course.id, **details),
        course,
        organization_id=str(uuid.uuid4()),
        created_by=None,
    )
    return session.credit_hours


def test_a_course_with_credit_hours_credits_them() -> None:
    assert _credit(_course(credit_hours=2.5, duration_hours=4.0)) == 2.5


def test_a_course_with_only_a_duration_credits_its_duration() -> None:
    # The form already falls back to the duration before sending; an API
    # caller that sends no credit_hours got the event's three hours instead.
    assert _credit(_course(credit_hours=None, duration_hours=4.0)) == 4.0


def test_a_course_with_neither_credits_the_scheduled_length() -> None:
    assert _credit(_course(credit_hours=None, duration_hours=None)) == 3.0


def test_the_officers_figure_wins_over_the_course() -> None:
    assert (
        _credit(_course(credit_hours=2.5, duration_hours=4.0), credit_hours=1.5) == 1.5
    )


def test_the_training_admin_path_credits_a_courses_duration_too() -> None:
    course = _course(credit_hours=None, duration_hours=4.0)
    create = TrainingSessionCreate(
        title="CPR Renewal Night",
        start_datetime=START,
        end_datetime=START + timedelta(hours=3),
        requires_rsvp=False,
        use_existing_course=True,
        course_id=course.id,
    )
    assert _course_fills_blanks(create, course)[0] == 4.0
