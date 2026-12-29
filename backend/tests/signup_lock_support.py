"""Leave the sign-up matching lock out of tests that script a mock session.

Writes that change recorded time ask for the department's matching lock before
anything else (``app.utils.org_locks.SIGNUP_MATCHING``). A test whose session
answers ``execute`` from a list, in order, is about the statements after it.
That each write does ask first is ``test_signup_matching_race.py``'s to check,
against a real database.
"""

from typing import Any
from unittest.mock import AsyncMock

import pytest


def without_signup_lock(*services: str) -> Any:
    """An autouse fixture for the module that assigns it, naming the modules
    of ``app.services`` whose writes it calls, or an endpoint's in full::

        _no_signup_lock = without_signup_lock("event_service")
        _no_signup_lock = without_signup_lock("app.api.v1.endpoints.training")
    """

    @pytest.fixture(autouse=True)
    def _unlocked(monkeypatch: pytest.MonkeyPatch) -> None:
        for service in services:
            module = service if "." in service else f"app.services.{service}"
            monkeypatch.setattr(f"{module}.lock_organization_scope", AsyncMock())

    return _unlocked
