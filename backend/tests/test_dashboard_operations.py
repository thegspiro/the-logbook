from datetime import date
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from app.api.v1.endpoints.dashboard import get_operations_dashboard


def _result(*, scalar=None, row=None):
    result = MagicMock()
    result.scalar_one_or_none.return_value = scalar
    result.scalar.return_value = scalar
    if row is not None:
        result.one.return_value = row
    return result


def _user(*permissions):
    return SimpleNamespace(
        id="leader",
        organization_id="org-a",
        permissions=list(permissions),
        positions=[],
    )


async def _call(user, enabled, results):
    db = MagicMock()
    db.execute = AsyncMock(side_effect=results)
    modules = SimpleNamespace(enabled_modules=enabled)
    granted = set(user.permissions)
    with (
        patch(
            "app.api.v1.endpoints.dashboard.OrganizationService.get_enabled_modules",
            new=AsyncMock(return_value=modules),
        ),
        patch(
            "app.api.v1.endpoints.dashboard.user_has_permission",
            side_effect=lambda _user, permission: permission in granted,
        ),
    ):
        response = await get_operations_dashboard(db, user)
    return response, db


@pytest.mark.asyncio
async def test_partial_permission_returns_one_section_without_other_counts():
    response, db = await _call(
        _user("admin_hours.manage"),
        ["members", "training", "minutes"],
        [_result(scalar=SimpleNamespace(timezone="UTC")), _result(row=(7, None))],
    )
    assert [section.key for section in response.sections] == ["pending_approvals"]
    assert response.sections[0].items[0].count == 7
    assert db.execute.await_count == 2


@pytest.mark.asyncio
async def test_no_total_is_reported():
    """Only counts somebody can act on (owner rule, 2026-12-26).

    A leader of members, events and training used to get how many members,
    events and records there are. None of the three asks for anything.
    """
    response, db = await _call(
        _user("members.manage", "events.manage", "training.manage"),
        ["members", "events", "training"],
        [_result(scalar=SimpleNamespace(timezone="UTC"))],
    )
    assert response.sections == []
    assert db.execute.await_count == 1


@pytest.mark.asyncio
async def test_disabled_module_is_not_queried_or_disclosed():
    response, db = await _call(
        _user("scheduling.manage"),
        ["members"],
        [_result(scalar=SimpleNamespace(timezone="UTC"))],
    )
    assert response.sections == []
    assert db.execute.await_count == 1


@pytest.mark.asyncio
async def test_minutes_count_requires_sensitive_minutes_permission():
    response, _ = await _call(
        _user("meetings.manage"),
        ["minutes"],
        [_result(scalar=SimpleNamespace(timezone="UTC")), _result(row=(2, None))],
    )
    items = response.sections[0].items
    assert [item.key for item in items] == ["overdue_action_items"]


@pytest.mark.asyncio
async def test_every_data_query_is_scoped_to_current_organization():
    response, db = await _call(
        _user("meetings.manage", "admin_hours.manage"),
        ["minutes"],
        [
            _result(scalar=SimpleNamespace(timezone="UTC")),
            _result(row=(1, None)),
            _result(row=(1, None)),
        ],
    )
    assert len(response.sections) == 2
    for call in db.execute.await_args_list[1:]:
        assert "org-a" in call.args[0].compile().params.values()


@pytest.mark.asyncio
async def test_forward_looking_shift_row_carries_no_age():
    # The row counts shifts dated today or later, so an age would always be
    # 0 and the card would read "0 days old". It reports no age instead.
    today = date(2026, 12, 13)
    response, _db = await _call(
        _user("scheduling.manage"),
        ["scheduling"],
        [
            _result(scalar=SimpleNamespace(timezone="UTC")),
            _result(row=(1, today)),
        ],
    )
    items = {item.key: item for s in response.sections for item in s.items}
    assert items["unassigned_shift_officers"].count == 1
    assert items["unassigned_shift_officers"].oldest_age_days is None
