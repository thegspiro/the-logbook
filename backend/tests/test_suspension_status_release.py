"""Suspending a member releases their seats only while the saved suspension
settings still forbid them (PR #5328 review).

Each release commits, so a settings save can land between two of them. The
status change hands the release a check that reads the saved policy, and the
member's status, again before each seat.
"""

import uuid
from datetime import date
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from fastapi import BackgroundTasks

from app.api.v1.endpoints import member_status as member_status_endpoint
from app.api.v1.endpoints.member_status import (
    MemberStatusChangeRequest,
    change_member_status,
)
from app.models.user import Organization, User, UserStatus

pytestmark = pytest.mark.integration


async def _org_and_member(db):
    org = Organization(
        id=str(uuid.uuid4()),
        name="Suspension Release Department",
        slug=f"susp-release-{uuid.uuid4().hex[:8]}",
        settings={},
        timezone="UTC",
    )
    db.add(org)
    await db.flush()
    name = f"u{uuid.uuid4().hex[:8]}"
    member = User(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        username=name,
        email=f"{name}@suspension.test",
        first_name="Test",
        last_name=name.title(),
        password_hash="x",
        status=UserStatus.ACTIVE,
        hire_date=date(2015, 1, 1),
    )
    db.add(member)
    await db.flush()
    return org, member


def _caller(org):
    return SimpleNamespace(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        username="secretary",
        rank=None,
        positions=[SimpleNamespace(permissions=["members.manage"])],
    )


@pytest.fixture
def release(monkeypatch):
    mock = AsyncMock()
    monkeypatch.setattr(
        member_status_endpoint, "release_future_shift_commitments", mock
    )
    return mock


class TestSuspendingRechecksBeforeEachRelease:
    async def test_a_later_settings_save_stops_the_release(self, db_session, release):
        org, member = await _org_and_member(db_session)
        org_id = org.id

        await change_member_status(
            member.id,
            MemberStatusChangeRequest(new_status="suspended"),
            BackgroundTasks(),
            db=db_session,
            current_user=_caller(org),
        )

        release.assert_awaited_once()
        still_forbidden = release.await_args.kwargs["still_forbidden"]
        assert still_forbidden is not None
        assert await still_forbidden(False) is True

        saved = await db_session.get(Organization, org_id)
        saved.settings = {
            "suspension": {"may_work_shifts": True, "may_attend_events": True}
        }
        await db_session.flush()
        assert await still_forbidden(False) is False

    async def test_other_statuses_release_without_the_check(self, db_session, release):
        org, member = await _org_and_member(db_session)
        caller = _caller(org)
        # Leaving records who closed the member's service, so they must exist.
        db_session.add(
            User(
                id=caller.id,
                organization_id=org.id,
                username=f"u{uuid.uuid4().hex[:8]}",
                email=f"{caller.id}@suspension.test",
                first_name="Sec",
                last_name="Retary",
                password_hash="x",
                status=UserStatus.ACTIVE,
            )
        )
        await db_session.flush()

        await change_member_status(
            member.id,
            MemberStatusChangeRequest(new_status="deceased"),
            BackgroundTasks(),
            db=db_session,
            current_user=caller,
        )

        release.assert_awaited_once()
        assert release.await_args.kwargs["still_forbidden"] is None
