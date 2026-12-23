"""What the department's chat integrations are told.

INT2-11: creating an event announced it to Slack, Discord, Teams and the
generic webhooks even as a draft, and publishing it announced nothing — so a
draft's title went out early, and the published event never did. Drafts are
now skipped at creation and announced when published.

INT2-15: training is not announced at all.
"""

import uuid
from datetime import date, datetime, timedelta, timezone
from unittest.mock import AsyncMock, patch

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


async def test_a_training_record_is_never_announced(
    db_session, setup_org_and_admin, member
):
    """INT2-15: the post named the member and the course to a third party."""
    _, admin = setup_org_and_admin
    actor = await db_session.get(User, admin)

    with patch(
        "app.services.integration_services.notification_dispatch"
        ".dispatch_generic_webhooks",
        AsyncMock(),
    ) as sent, patch.object(BackgroundTasks, "add_task") as queued:
        await training_endpoint.create_record(
            record=TrainingRecordCreate(
                user_id=member,
                course_name="Pump operations",
                training_type="continuing_education",
                completion_date=date.today(),
                hours_completed=4,
                status="completed",
            ),
            db=db_session,
            current_user=actor,
        )
        result = await training_endpoint.create_records_bulk(
            payload=BulkTrainingRecordCreate(
                records=[
                    BulkTrainingRecordEntry(
                        user_id=member,
                        course_name="Company drill",
                        completion_date=date.today(),
                        hours_completed=2,
                        status="completed",
                    )
                ],
                override_duplicates=True,
            ),
            db=db_session,
            current_user=actor,
        )

    assert result.created == 1
    queued.assert_not_called()
    sent.assert_not_awaited()
