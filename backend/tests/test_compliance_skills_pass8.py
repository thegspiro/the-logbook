"""
Compliance & Skills, app review B22 pass 8.

Endpoint-level checks driven through mocked sessions, so this module is
unit-only.
"""

from datetime import datetime, timezone
from types import SimpleNamespace as N
from unittest.mock import AsyncMock
from uuid import UUID, uuid4

import pytest
from sqlalchemy.exc import IntegrityError

from app.api.v1.endpoints import skills_testing as endpoint
from app.models.skills_testing import ResultRelease
from app.schemas.skills_testing import SkillTestViewerCreate
from app.services import skills_testing_service
from tests.test_skill_test_return import QueuedSession, _scalar, _template, _test

pytestmark = pytest.mark.unit

VALIDATED = datetime(2026, 8, 8, 10, 45, tzinfo=timezone.utc)


def _officer(org_id):
    return N(
        id=uuid4(),
        organization_id=org_id,
        username="chief",
        first_name="Dana",
        last_name="Ruiz",
        roles=[],
        positions=[],
    )


async def _release(test, template, monkeypatch):
    """Release ``test`` with the real notification gate, recording each send."""
    sent = AsyncMock(return_value=True)
    monkeypatch.setattr(skills_testing_service, "_log_candidate_notification", sent)
    monkeypatch.setattr(endpoint, "log_audit_event", AsyncMock())
    monkeypatch.setattr(endpoint, "_org_training_config", AsyncMock(return_value=None))
    session = QueuedSession(
        [_scalar(test), _scalar(template), _scalar(None), _scalar(None)]
    )
    await endpoint.release_test_results(
        test_id=UUID(test.id),
        db=session,
        current_user=_officer(test.organization_id),
    )
    return sent, session


class TestReleaseNotifiesOnlyWhenItRevealsTheResult:
    """CS8-1 (CS6-6's second half). Release is accepted under every release
    mode, and it notified whenever the candidate could read the result
    afterwards. Under the default ``on_completion`` mode the candidate could
    already read a validated result, and was told so when the officer completed
    or validated it, so a Release press sent the same notice a second time.

    The notice belongs to the transition that puts the result in front of the
    candidate: release sends it only when the candidate could not read the
    result before it."""

    async def test_release_of_an_already_visible_result_sends_no_second_notice(
        self, monkeypatch
    ):
        test = _test(validated_at=VALIDATED, validated_by=str(uuid4()))
        template = _template()  # inherits on_completion / full

        sent, session = await _release(test, template, monkeypatch)

        assert session.committed is True
        assert test.released_at is not None
        sent.assert_not_awaited()

    async def test_release_under_on_release_still_notifies_once(self, monkeypatch):
        test = _test(validated_at=VALIDATED, validated_by=str(uuid4()))
        template = _template()
        template.result_release = ResultRelease.ON_RELEASE.value

        sent, _session = await _release(test, template, monkeypatch)

        sent.assert_awaited_once()


class _GrantRaceSession(QueuedSession):
    """A session whose insert loses to a concurrent grant of the same viewer."""

    def __init__(self, results):
        super().__init__(results)
        self.added = []

    def add(self, obj):
        self.added.append(obj)

    def begin_nested(self):
        session = self

        class _Savepoint:
            async def __aenter__(self):
                return session

            async def __aexit__(self, *_exc):
                return False

        return _Savepoint()

    async def flush(self):
        if self.added:
            raise IntegrityError(
                "INSERT INTO skill_test_viewers", {}, Exception("1062 Duplicate")
            )

    async def commit(self):
        # The pending insert is flushed at commit, where it collides.
        await self.flush()
        self.committed = True


class TestGrantingAViewerTwiceAtOnce:
    """CS8-3. Two grants of the same viewer at once (a double tap on Add) both
    missed the existing-grant lookup; the loser's insert hit
    ``uq_skill_test_viewer`` and answered 500. It now answers with the grant
    the winner made, as a re-grant does."""

    async def test_the_losing_insert_answers_with_the_winners_grant(self, monkeypatch):
        test = _test()
        officer = _officer(test.organization_id)
        viewer = N(id=str(uuid4()), first_name="Ana", last_name="Lee", username="al")
        winner = N(
            id=str(uuid4()),
            test_id=test.id,
            user_id=viewer.id,
            granted_by=str(uuid4()),
            granted_at=VALIDATED,
        )
        session = _GrantRaceSession(
            [_scalar(test), _scalar(viewer), _scalar(None), _scalar(winner)]
        )
        audit = AsyncMock()
        monkeypatch.setattr(endpoint, "log_audit_event", audit)

        response = await endpoint.add_test_viewer(
            test_id=UUID(test.id),
            viewer_data=SkillTestViewerCreate(user_id=UUID(viewer.id)),
            db=session,
            current_user=officer,
        )

        assert str(response.id) == winner.id
        assert str(response.user_id) == viewer.id
        audit.assert_not_awaited()
