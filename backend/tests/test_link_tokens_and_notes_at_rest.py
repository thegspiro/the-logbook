"""What is written about people, and links that work without a sign-in, are not
readable from a copy of the database (security review ADV-03)."""

import hashlib
import uuid

import pytest
from sqlalchemy import text

import app.models  # noqa: F401 - importing registers every model on the metadata
from app.core.database import Base
from app.core.encrypted_types import MEDIUMTEXT_LENGTH, EncryptedJSON, EncryptedText
from app.models.event import Event
from app.models.finance import ApprovalStepRecord
from app.models.user import Organization, User
from app.services.scheduling_service import SchedulingService

ENCRYPTED = [
    ("approval_step_records", "approval_token"),
    ("users", "calendar_feed_token"),
    ("events", "guest_check_in_token"),
    ("evaluations", "data_snapshot"),
    ("evaluation_parts", "content"),
    ("evaluation_signatures", "comment"),
    ("evaluation_amendments", "reason"),
    ("evaluation_deletion_records", "reason"),
    ("users", "status_change_reason"),
    ("users", "interest_reason"),
    ("member_service_periods", "notes"),
    ("prospects", "notes"),
    ("prospective_members", "notes"),
    ("prospective_members", "interest_reason"),
    ("prospective_members", "deactivated_reason"),
    ("prospective_members", "withdrawal_reason"),
    ("prospect_interviews", "notes"),
    ("prospect_interviews", "recommendation_notes"),
    ("prospect_election_packages", "coordinator_notes"),
    ("shift_completion_reports", "trainee_comments"),
]


@pytest.mark.unit
@pytest.mark.parametrize(("table", "column"), ENCRYPTED)
def test_the_column_is_encrypted(table, column):
    kind = Base.metadata.tables[table].columns[column].type

    assert isinstance(kind, (EncryptedText, EncryptedJSON))


@pytest.mark.unit
@pytest.mark.parametrize(
    ("table", "column"), [c for c in ENCRYPTED if not c[1].endswith("_token")]
)
def test_text_without_a_limit_has_room_for_its_ciphertext(table, column):
    kind = Base.metadata.tables[table].columns[column].type

    assert kind.impl.length == MEDIUMTEXT_LENGTH


@pytest.mark.unit
@pytest.mark.parametrize(
    ("model", "column"),
    [
        (ApprovalStepRecord, "approval_token"),
        (User, "calendar_feed_token"),
        (Event, "guest_check_in_token"),
    ],
)
def test_the_hash_follows_the_token(model, column):
    row = model(**{column: "first"})
    assert getattr(row, f"{column}_hash") == hashlib.sha256(b"first").hexdigest()

    setattr(row, column, "second")
    assert getattr(row, f"{column}_hash") == hashlib.sha256(b"second").hexdigest()

    # Revoking the link has to stop the lookup finding it too.
    setattr(row, column, None)
    assert getattr(row, f"{column}_hash") is None


@pytest.mark.integration
async def test_a_calendar_feed_works_and_is_not_readable_in_the_database(db_session):
    org_id, user_id = str(uuid.uuid4()), str(uuid.uuid4())
    db_session.add(Organization(id=org_id, name="Test FD", slug=f"fd-{org_id[:8]}"))
    await db_session.flush()
    db_session.add(
        User(
            id=user_id,
            organization_id=org_id,
            username=f"feed-{user_id[:8]}",
            first_name="Feed",
            last_name="Member",
            email=f"feed-{user_id[:8]}@example.test",
        )
    )
    await db_session.flush()
    service = SchedulingService(db_session)

    first = await service.ensure_calendar_token(user_id, org_id)

    assert first
    stored = (
        await db_session.execute(
            text("SELECT calendar_feed_token FROM users WHERE id = :id"),
            {"id": user_id},
        )
    ).scalar_one()
    assert first not in stored
    assert (await service.get_user_by_calendar_token(first)).id == user_id

    second = await service.rotate_calendar_token(user_id, org_id)

    assert await service.get_user_by_calendar_token(first) is None
    assert (await service.get_user_by_calendar_token(second)).id == user_id
