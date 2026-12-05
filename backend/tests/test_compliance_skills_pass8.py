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

from app.api.v1.endpoints import skills_testing as endpoint
from app.models.skills_testing import ResultRelease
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
