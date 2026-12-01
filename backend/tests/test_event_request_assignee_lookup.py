"""The event-request coordinator is looked up in this department, among its
current members (NOTIF2-21).

``send_request_notification`` emails the assigned coordinator a request's
contact details. The lookup read the user by id alone, so a coordinator who
had left — or an id from another department — was still emailed.
"""

from unittest.mock import AsyncMock, MagicMock

import pytest

from app.services.event_request_service import _load_current_assignee

pytestmark = [pytest.mark.unit]


async def test_the_assignee_is_read_in_org_and_current_only():
    db = MagicMock()
    db.execute = AsyncMock(
        return_value=MagicMock(scalar_one_or_none=MagicMock(return_value=None))
    )

    assert await _load_current_assignee(db, "user-1", "org-1") is None

    sql = str(db.execute.await_args.args[0].compile())
    assert "users.organization_id = " in sql
    assert "users.status IN" in sql
    assert "users.deleted_at IS NULL" in sql
