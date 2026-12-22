"""Finishing setup ends every setup session (ONB2-9).

The session header alone opened each step's route, so a session left in a
browser stayed good for up to a day after the department was running. Every
route behind ``validate_session`` now refuses, whichever step it belongs to.
"""

import uuid
from datetime import datetime, timedelta, timezone

import pytest
from fastapi import HTTPException, Request
from sqlalchemy import func, select

from app.api.v1.onboarding import (
    CompleteOnboardingRequest,
    complete_onboarding,
    validate_session,
)
from app.core.error_codes import ErrorCode
from app.models.onboarding import OnboardingSessionModel, OnboardingStatus

pytestmark = [pytest.mark.integration, pytest.mark.onboarding]


def _request(session_id: str, csrf: str) -> Request:
    return Request(
        {
            "type": "http",
            "method": "POST",
            "path": "/api/v1/onboarding/complete",
            "headers": [
                (b"x-session-id", session_id.encode()),
                (b"x-csrf-token", csrf.encode()),
            ],
            "query_string": b"",
            "client": ("203.0.113.7", 1),
        }
    )


async def _session(db_session) -> tuple[str, str]:
    session_id, csrf = uuid.uuid4().hex, uuid.uuid4().hex
    db_session.add(
        OnboardingSessionModel(
            session_id=session_id,
            data={"csrf_token": csrf},
            ip_address="203.0.113.7",
            expires_at=datetime.now(timezone.utc) + timedelta(minutes=30),
        )
    )
    await db_session.flush()
    return session_id, csrf


async def _status(db_session, *, completed: bool) -> OnboardingStatus:
    row = (await db_session.execute(select(OnboardingStatus))).scalar_one_or_none()
    if row is None:
        row = OnboardingStatus()
        db_session.add(row)
    row.is_completed = completed
    row.steps_completed = {
        step: {"completed": True}
        for step in ("organization", "admin_user", "key_custody")
    }
    await db_session.flush()
    return row


async def test_completing_setup_deletes_every_session(db_session):
    row = await _status(db_session, completed=False)
    finishing, abandoned = await _session(db_session), await _session(db_session)

    await complete_onboarding(
        request=_request(*finishing),
        request_data=CompleteOnboardingRequest(),
        db=db_session,
    )

    assert row.is_completed is True
    left = await db_session.scalar(select(func.count(OnboardingSessionModel.id)))
    assert left == 0
    for session in (finishing, abandoned):
        with pytest.raises(HTTPException) as refused:
            await validate_session(_request(*session), db_session)
        assert refused.value.status_code == 400
        assert refused.value.error_code == ErrorCode.ONBD_ALREADY_COMPLETED


async def test_a_session_stored_as_setup_finished_is_refused(db_session):
    """One being started at that moment is inserted after the others go."""
    await _status(db_session, completed=True)
    late = await _session(db_session)

    with pytest.raises(HTTPException) as refused:
        await validate_session(_request(*late), db_session)

    assert refused.value.error_code == ErrorCode.ONBD_ALREADY_COMPLETED


async def test_an_unknown_session_is_told_to_restart_while_setup_is_open(db_session):
    await _status(db_session, completed=False)

    with pytest.raises(HTTPException) as refused:
        await validate_session(_request(uuid.uuid4().hex, "x"), db_session)

    assert refused.value.status_code == 401
    assert refused.value.error_code == ErrorCode.ONBD_SESSION_INVALID
