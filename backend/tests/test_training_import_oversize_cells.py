"""A CSV cell longer than the csv module's field limit is a 400, not a 500.

Python's csv reader refuses any field over 131,072 characters by raising
``csv.Error`` while the rows are being read. Neither training CSV upload
caught it, so a file with one such cell failed the request with a server
error. Both now answer 400 and say the file could not be read.
"""

import io
import uuid
from unittest.mock import AsyncMock

import pytest
from fastapi import HTTPException, UploadFile
from sqlalchemy import select

from app.api.v1.endpoints import training as training_endpoints
from app.api.v1.endpoints.training import (
    import_training_csv,
    parse_historical_import,
)
from app.models.training import TrainingRecord
from app.models.user import User, UserStatus

pytestmark = [pytest.mark.integration]

OVERSIZE = "9" * 200_000


@pytest.fixture(autouse=True)
def _no_malware_scan(monkeypatch):
    monkeypatch.setattr(training_endpoints, "reject_if_malicious", AsyncMock())


async def _member(db_session, org_id) -> User:
    member = User(
        id=str(uuid.uuid4()),
        organization_id=org_id,
        username=f"m{uuid.uuid4().hex[:10]}",
        email=f"{uuid.uuid4().hex[:8]}@dept.test",
        first_name="Pat",
        last_name="Member",
        password_hash="x",
        status=UserStatus.ACTIVE,
    )
    db_session.add(member)
    await db_session.flush()
    return member


async def _officer(db_session, admin_id) -> User:
    result = await db_session.execute(select(User).where(User.id == admin_id))
    return result.scalar_one()


def _upload(text: str) -> UploadFile:
    return UploadFile(filename="history.csv", file=io.BytesIO(text.encode()))


class TestOversizeCells:
    async def test_the_historical_preview_refuses_the_file(
        self, db_session, setup_org_and_admin
    ):
        org_id, admin_id = setup_org_and_admin
        member = await _member(db_session, org_id)
        officer = await _officer(db_session, admin_id)

        with pytest.raises(HTTPException) as raised:
            await parse_historical_import(
                file=_upload(
                    "email,course_name,completion_date,hours\n"
                    f"{member.email},Hazmat Awareness,2019-05-01,2\n"
                    f"{member.email},Ladder Operations,2019-05-02,{OVERSIZE}\n"
                ),
                match_by="email",
                db=db_session,
                current_user=officer,
            )

        assert raised.value.status_code == 400
        assert "data row 2" in raised.value.detail

    async def test_the_record_upload_refuses_the_file_and_saves_nothing(
        self, db_session, setup_org_and_admin
    ):
        org_id, admin_id = setup_org_and_admin
        member = await _member(db_session, org_id)
        officer = await _officer(db_session, admin_id)

        with pytest.raises(HTTPException) as raised:
            await import_training_csv(
                file=_upload(
                    "memberEmail,courseName,trainingType,completionDate,"
                    "hoursCompleted\n"
                    f"{member.email},Upload class,continuing_education,"
                    "2019-05-01,2\n"
                    f"{member.email},Second class,continuing_education,"
                    f"2019-05-02,{OVERSIZE}\n"
                ),
                db=db_session,
                current_user=officer,
            )

        assert raised.value.status_code == 400
        saved = await db_session.execute(
            select(TrainingRecord).where(TrainingRecord.user_id == member.id)
        )
        assert saved.scalars().all() == []

    async def test_an_oversize_header_is_named_as_the_header(
        self, db_session, setup_org_and_admin
    ):
        _org_id, admin_id = setup_org_and_admin
        officer = await _officer(db_session, admin_id)

        with pytest.raises(HTTPException) as raised:
            await parse_historical_import(
                file=_upload(f"email,{OVERSIZE}\nsomeone@dept.test,x\n"),
                match_by="email",
                db=db_session,
                current_user=officer,
            )

        assert raised.value.status_code == 400
        assert "at the header" in raised.value.detail
