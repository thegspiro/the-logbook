"""The startup audit check leaves a record of what it found.

The check writes an ``audit_integrity_check`` row into the session it is
given. Startup never committed that session on a clean run, and on a failed
one the repair that follows refuses a tampered row by raising, which took the
record of the failure with it. The one time the row matters is the time it
was lost.
"""

from unittest.mock import AsyncMock, patch

import pytest

import main

pytestmark = pytest.mark.unit


async def _run(result, rehash):
    db = AsyncMock()
    calls = []
    db.commit.side_effect = lambda: calls.append("commit")
    rehash.side_effect = rehash.side_effect or (lambda _db: calls.append("rehash") or 1)
    with (
        patch(
            "app.core.audit.verify_audit_log_integrity",
            AsyncMock(return_value=result),
        ),
        patch("app.core.audit.audit_logger.rehash_chain", rehash),
        patch.object(main, "logger") as logger,
    ):
        await main._check_audit_chain(db)
    return calls, logger


async def test_a_clean_check_is_recorded():
    calls, _ = await _run({"verified": True, "total_checked": 3}, AsyncMock())

    assert calls == ["commit"]


async def test_a_failed_check_is_recorded_before_the_repair():
    calls, _ = await _run({"verified": False, "errors": [{}]}, AsyncMock())

    assert calls == ["commit", "rehash", "commit"]


async def test_a_refused_repair_keeps_the_record_and_is_critical():
    refused = AsyncMock(side_effect=ValueError("Refusing to rehash"))

    calls, logger = await _run({"verified": False, "errors": [{}]}, refused)

    assert calls == ["commit"]
    logger.critical.assert_called_once()
