"""An officer cannot create, import or edit their own training record (owner
decision 2026-12-15, TR2-8). A record counts as training and may grant a
qualification that clears a shift seat, so a second officer has to enter it."""

import io
from datetime import date
from uuid import UUID

import pytest
from fastapi import BackgroundTasks, HTTPException, UploadFile
from sqlalchemy import select

from app.api.v1.endpoints.training import (
    OWN_TRAINING_RECORD_ERROR,
    confirm_historical_import,
    create_record,
    create_records_bulk,
    import_training_csv,
    update_record,
)
from app.models.training import TrainingRecord, TrainingStatus, TrainingType
from app.schemas.training import (
    BulkTrainingRecordCreate,
    BulkTrainingRecordEntry,
    HistoricalImportConfirmRequest,
    TrainingRecordCreate,
    TrainingRecordUpdate,
)
from app.services.historical_import_service import (
    HistoricalImportNotReady,
    HistoricalImportService,
)
from tests import test_training_import_undated_rows as csv_import
from tests.test_historical_import import TRAINING_HEADER, _world
from tests.test_training_import_undated_rows import _member, _officer, _parse

pytestmark = pytest.mark.integration

_no_malware_scan = csv_import._no_malware_scan


@pytest.fixture
async def people(db_session, setup_org_and_admin):
    org_id, admin_id = setup_org_and_admin
    officer = await _officer(db_session, admin_id)
    return officer, await _member(db_session, org_id)


async def _owners(db, *people) -> list[str]:
    rows = await db.scalars(
        select(TrainingRecord.user_id).where(
            TrainingRecord.user_id.in_([p.id for p in people])
        )
    )
    return sorted(str(r) for r in rows)


async def test_their_own_record_is_refused(db_session, people):
    officer, member = people

    async def create(user_id):
        return await create_record(
            TrainingRecordCreate(
                user_id=UUID(str(user_id)),
                course_name="EVOC",
                training_type="certification",
                hours_completed=4,
                status="completed",
                completion_date=date(2026, 1, 5),
            ),
            background_tasks=BackgroundTasks(),
            db=db_session,
            current_user=officer,
        )

    with pytest.raises(HTTPException) as refused:
        await create(officer.id)
    assert refused.value.status_code == 400
    assert refused.value.detail == OWN_TRAINING_RECORD_ERROR

    await create(member.id)
    assert await _owners(db_session, officer, member) == [str(member.id)]


async def test_a_group_entry_keeps_everyone_but_them(db_session, people):
    officer, member = people
    entries = [
        BulkTrainingRecordEntry(
            user_id=UUID(str(person.id)),
            course_name="Hose drill",
            hours_completed=2,
            completion_date=date(2026, 1, 5),
        )
        for person in (officer, member)
    ]

    result = await create_records_bulk(
        BulkTrainingRecordCreate(records=entries),
        background_tasks=BackgroundTasks(),
        db=db_session,
        current_user=officer,
    )

    assert (result.created, result.failed) == (1, 1)
    assert result.errors == [f"Row 1: {OWN_TRAINING_RECORD_ERROR}"]
    assert await _owners(db_session, officer, member) == [str(member.id)]


async def test_their_own_record_cannot_be_edited(db_session, people):
    officer, _member_ = people
    record = TrainingRecord(
        organization_id=officer.organization_id,
        user_id=officer.id,
        course_name="EVOC",
        completion_date=date(2026, 1, 5),
        hours_completed=2,
        training_type=TrainingType.CONTINUING_EDUCATION,
        status=TrainingStatus.COMPLETED,
    )
    db_session.add(record)
    await db_session.flush()

    with pytest.raises(HTTPException) as refused:
        await update_record(
            UUID(str(record.id)),
            TrainingRecordUpdate(hours_completed=20),
            background_tasks=BackgroundTasks(),
            reason=None,
            db=db_session,
            current_user=officer,
        )

    assert refused.value.status_code == 400
    await db_session.refresh(record)
    assert float(record.hours_completed) == 2


async def test_a_history_file_flags_and_skips_their_rows(db_session, people):
    officer, member = people
    preview = await _parse(
        db_session,
        officer,
        "email,course_name,completion_date,hours\n"
        f"{officer.email},Hazmat,2019-05-01,3\n"
        f"{member.email},Hazmat,2019-05-01,3\n",
    )
    own, other = preview.rows
    assert own.errors == [OWN_TRAINING_RECORD_ERROR]
    assert other.errors == []

    # The rows come back from the browser, so the flag cannot be relied on.
    own.errors = []
    result = await confirm_historical_import(
        HistoricalImportConfirmRequest(rows=[own, other], course_mappings=[]),
        db=db_session,
        current_user=officer,
    )

    assert (result.imported, result.failed) == (1, 1)
    assert await _owners(db_session, officer, member) == [str(member.id)]


async def test_a_plain_csv_skips_their_rows(db_session, people):
    officer, member = people
    text = (
        "memberEmail,courseName,trainingType,completionDate,hoursCompleted\n"
        f"{officer.email},Hazmat,certification,2019-05-01,3\n"
        f"{member.email},Hazmat,certification,2019-05-01,3\n"
    )

    await import_training_csv(
        file=UploadFile(filename="t.csv", file=io.BytesIO(text.encode())),
        db=db_session,
        current_user=officer,
    )

    assert await _owners(db_session, officer, member) == [str(member.id)]


async def test_an_hours_file_leaves_the_importers_rows_for_someone_else(db_session):
    from app.models.user import User

    org, admin = await _world(db_session)
    other = (
        await db_session.scalars(
            select(User).where(User.organization_id == org, User.id != admin).limit(1)
        )
    ).one()
    mine = await db_session.get(User, admin)
    mine.membership_number = "900"
    await db_session.commit()
    service = HistoricalImportService(db_session)
    record = await service.create(
        org,
        admin,
        "training.csv",
        "\n".join(
            [
                TRAINING_HEADER,
                "900,2016-02-01,1900,2100,2.0,8001,Ladders,Smith,0",
                "101,2016-02-01,1900,2100,2.0,8002,Ladders,Smith,0",
            ]
        ),
        "FCVFD Hours DB",
        None,
    )

    counts = await service.commit_training(org, record.id, admin)
    assert (counts["records_created"], counts["own_records_skipped"]) == (1, 1)
    with pytest.raises(HistoricalImportNotReady, match="your own"):
        await service.commit_training(org, record.id, admin)

    counts = await service.commit_training(org, record.id, other.id)
    assert (counts["records_created"], counts["own_records_skipped"]) == (1, 0)
