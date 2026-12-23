"""What the department's chat integrations are told.

INT2-11: creating an event announced it to Slack, Discord, Teams and the
generic webhooks even as a draft, and publishing it announced nothing — so a
draft's title went out early, and the published event never did. Drafts are
now skipped at creation and announced when published.

INT2-12: every new training record was announced as "<member> completed
<course>", whatever its status. A record defaults to "scheduled", so a
scheduled, cancelled or failed record posted a false completion about a named
member to a third-party channel. Only a completed record is announced.
"""

import uuid
from datetime import date, datetime, timedelta, timezone

import pytest
from fastapi import BackgroundTasks

from app.api.v1.endpoints import events as events_endpoint
from app.api.v1.endpoints import training as training_endpoint
from app.models.user import User
from app.schemas.event import EventCreate
from app.schemas.training import (
    BulkTrainingRecordCreate,
    BulkTrainingRecordEntry,
    TrainingRecordCreate,
)
from app.services.integration_services.notification_dispatch import (
    notify_entity_created,
    notify_summary,
)

pytestmark = [pytest.mark.integration]


@pytest.fixture
async def member(db_session, setup_org_and_admin) -> str:
    """Whose training it is: an officer may not enter their own."""
    org_id, _ = setup_org_and_admin
    username = f"member-{uuid.uuid4().hex[:8]}"
    user = User(
        organization_id=org_id,
        username=username,
        first_name="Pat",
        last_name="Member",
        email=f"{username}@test.example",
    )
    db_session.add(user)
    await db_session.flush()
    return str(user.id)


def _announcements(tasks: BackgroundTasks) -> list:
    return [t for t in tasks.tasks if t.func is notify_entity_created]


def _summaries(tasks: BackgroundTasks) -> list:
    return [t for t in tasks.tasks if t.func is notify_summary]


async def test_a_draft_is_announced_when_published_not_when_created(
    db_session, setup_org_and_admin
):
    _, admin = setup_org_and_admin
    actor = await db_session.get(User, admin)
    start = (datetime.now(timezone.utc) + timedelta(days=3)).replace(
        second=0, microsecond=0
    )
    created_tasks = BackgroundTasks()

    event = await events_endpoint.create_event(
        event_data=EventCreate(
            title="Not yet announced",
            event_type="business_meeting",
            location="Station 1",
            start_datetime=start,
            end_datetime=start + timedelta(hours=1),
            requires_rsvp=False,
            is_draft=True,
        ),
        background_tasks=created_tasks,
        db=db_session,
        current_user=actor,
    )
    assert _announcements(created_tasks) == []

    published_tasks = BackgroundTasks()
    await events_endpoint.publish_event(
        event_id=event.id,
        background_tasks=published_tasks,
        db=db_session,
        current_user=actor,
    )

    [announcement] = _announcements(published_tasks)
    assert announcement.args[1] == "event"
    assert announcement.args[2]["title"] == "Not yet announced"


@pytest.mark.parametrize(
    ("status", "announced"),
    [("scheduled", False), ("failed", False), ("completed", True)],
)
async def test_only_a_completed_training_record_is_announced(
    db_session, setup_org_and_admin, member, status, announced
):
    _, admin = setup_org_and_admin
    actor = await db_session.get(User, admin)
    tasks = BackgroundTasks()

    await training_endpoint.create_record(
        record=TrainingRecordCreate(
            user_id=member,
            course_name="Pump operations",
            training_type="continuing_education",
            completion_date=date.today(),
            hours_completed=4,
            status=status,
        ),
        background_tasks=tasks,
        db=db_session,
        current_user=actor,
    )

    assert bool(_announcements(tasks)) is announced


def _bulk(member, statuses) -> BulkTrainingRecordCreate:
    return BulkTrainingRecordCreate(
        records=[
            BulkTrainingRecordEntry(
                user_id=member,
                course_name=f"Company drill {index}",
                completion_date=date.today(),
                hours_completed=2,
                status=status,
            )
            for index, status in enumerate(statuses)
        ],
        override_duplicates=True,
    )


async def test_a_bulk_add_announces_its_completed_records_only(
    db_session, setup_org_and_admin, member
):
    """The bulk path follows the rule the single record does (INT2-12).

    It posted "N training record(s) were added." for every record it created,
    so a batch of scheduled or failed records still reached a third-party
    channel. The line now counts the completed ones and says so.
    """
    _, admin = setup_org_and_admin
    actor = await db_session.get(User, admin)
    tasks = BackgroundTasks()

    result = await training_endpoint.create_records_bulk(
        payload=_bulk(member, ["completed", "scheduled", "completed", "failed"]),
        background_tasks=tasks,
        db=db_session,
        current_user=actor,
    )

    assert result.created == 4
    [summary] = _summaries(tasks)
    assert summary.args[2] == "2 completed training record(s) were added."


async def test_a_bulk_add_with_nothing_completed_announces_nothing(
    db_session, setup_org_and_admin, member
):
    _, admin = setup_org_and_admin
    actor = await db_session.get(User, admin)
    tasks = BackgroundTasks()

    result = await training_endpoint.create_records_bulk(
        payload=_bulk(member, ["scheduled", "cancelled"]),
        background_tasks=tasks,
        db=db_session,
        current_user=actor,
    )

    assert result.created == 2
    assert _summaries(tasks) == []
