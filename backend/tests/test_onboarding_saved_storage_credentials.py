"""Setup can tell stored storage credentials from a platform saved without any.

Going back to File Storage opened an empty form over saved credentials
(ONB2-10). The page now asks ``GET /session/data`` first, which said only that
the step was "configured", also true after "I'll add these later".
"""

from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest

from app.api.v1 import onboarding

pytestmark = pytest.mark.unit


async def _save_then_read(config):
    session = SimpleNamespace(
        session_id="setup",
        data={},
        expires_at=datetime(2027, 1, 1, tzinfo=timezone.utc),
    )
    with (
        patch.object(onboarding, "validate_session", AsyncMock(return_value=session)),
        patch.object(
            onboarding.OnboardingService,
            "needs_onboarding",
            AsyncMock(return_value=True),
        ),
    ):
        await onboarding.save_file_storage_config(
            request=SimpleNamespace(),
            data=onboarding.FileStorageConfigRequest(platform="s3", config=config),
            db=AsyncMock(),
        )
        return await onboarding.get_session_data(
            request=SimpleNamespace(), db=AsyncMock()
        )


@pytest.mark.parametrize(
    ("config", "expected"),
    [({"s3BucketName": "dept", "s3SecretAccessKey": "shh"}, True), ({}, False)],
)
async def test_whether_credentials_are_stored_is_reported_without_them(
    config, expected
):
    answer = await _save_then_read(config)

    assert answer["data"]["file_storage"] == {
        "platform": "s3",
        "configured": True,
        "has_credentials": expected,
    }
    assert "shh" not in str(answer)
