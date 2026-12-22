import re
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest

from app.core.utils import safe_error_detail
from app.services.equipment_check_service import EquipmentCheckService


def item(name="Radio", check_type="function", **configuration):
    return SimpleNamespace(name=name, check_type=check_type, **configuration)


def compartment(name="Cab", items=None, is_header=False):
    return SimpleNamespace(name=name, items=items or [], is_header=is_header)


@pytest.mark.asyncio
async def test_activation_rejects_incomplete_blocking_configuration():
    db = SimpleNamespace(commit=AsyncMock())
    service = EquipmentCheckService(db)
    template = SimpleNamespace(
        name="",
        is_active=False,
        apparatus_id=None,
        compartments=[
            compartment(name="", items=[]),
            compartment(
                name="Pump panel",
                items=[
                    item(
                        name="",
                        check_type="count",
                        required_quantity=None,
                        expected_quantity=None,
                    ),
                    item(name="Tank", check_type="level", min_level=None),
                ],
            ),
        ],
    )
    service.get_template = AsyncMock(return_value=template)

    with pytest.raises(ValueError, match="Template cannot be activated") as error:
        await service.update_template("template-1", "org-1", {"is_active": True})

    # Every rule is still evaluated in one pass; the message the client sees
    # carries as many as fit safe_error_detail's cap and counts the rest.
    issues = "\n".join(
        EquipmentCheckService._publication_errors(template, template.compartments)
    )
    assert "template name is required" in issues
    assert 'operational compartment "Untitled" has no checkable items' in issues
    assert "every checklist item needs a name" in issues
    assert "needs an expected quantity" in issues
    assert "needs a minimum level" in issues

    detail = str(error.value)
    assert safe_error_detail(error.value) == detail
    assert "template name is required" in detail
    assert detail.endswith("; and 2 more")
    db.commit.assert_not_awaited()


@pytest.mark.asyncio
async def test_a_long_list_of_issues_still_reaches_the_client():
    """A new apparatus whose compartments are not filled in yet produces one
    issue per compartment. Joined whole, that ran past safe_error_detail's
    300-character cap and the builder showed only a generic error."""
    db = SimpleNamespace(commit=AsyncMock())
    service = EquipmentCheckService(db)
    names = [f"Driver Side Compartment {n}" for n in range(1, 9)]
    template = SimpleNamespace(
        name="Engine 1 daily check",
        is_active=False,
        apparatus_id=None,
        compartments=[compartment(name=n, items=[]) for n in names],
    )
    service.get_template = AsyncMock(return_value=template)

    with pytest.raises(ValueError, match="Template cannot be activated") as error:
        await service.update_template("template-1", "org-1", {"is_active": True})

    detail = str(error.value)
    assert safe_error_detail(error.value) == detail
    assert detail.startswith("Template cannot be activated: ")
    assert f'operational compartment "{names[0]}" has no checkable items' in detail
    assert re.search(r"; and \d+ more$", detail)
    db.commit.assert_not_awaited()


@pytest.mark.asyncio
async def test_nested_create_rejects_invalid_publication_before_writing():
    db = SimpleNamespace(add=MagicMock(), flush=AsyncMock(), commit=AsyncMock())
    service = EquipmentCheckService(db)

    with pytest.raises(ValueError, match="at least one operational compartment"):
        await service.create_template(
            "org-1",
            "user-1",
            {"name": "Unfinished", "is_active": True, "compartments": []},
        )

    db.add.assert_not_called()
    db.flush.assert_not_awaited()
    db.commit.assert_not_awaited()


@pytest.mark.asyncio
async def test_activation_succeeds_after_blocking_configuration_is_complete():
    db = SimpleNamespace(commit=AsyncMock(), flush=AsyncMock())
    service = EquipmentCheckService(db)
    service._record_occasions = AsyncMock()
    db.scalars = AsyncMock(return_value=SimpleNamespace(all=lambda: []))
    template = SimpleNamespace(
        id="template-1",
        name="Engine check",
        is_active=False,
        apparatus_id=None,
        compartments=[
            compartment(
                items=[
                    item(
                        check_type="count", required_quantity=None, expected_quantity=2
                    ),
                    item(name="Tank", check_type="level", min_level=0),
                ]
            )
        ],
    )
    service.get_template = AsyncMock(side_effect=[template, template])
    service._record_published_revision = AsyncMock()

    result = await service.update_template("template-1", "org-1", {"is_active": True})

    assert result is template
    assert template.is_active is True
    service._record_published_revision.assert_awaited_once_with(template)
    db.commit.assert_awaited_once()


def test_shift_resolution_visibility_requires_publication():
    draft = SimpleNamespace(is_active=False, assigned_positions=[])
    published = SimpleNamespace(is_active=True, assigned_positions=[])

    assert not EquipmentCheckService._template_visible_to_submitter(draft, {"driver"})
    assert EquipmentCheckService._template_visible_to_submitter(published, {"driver"})


def test_structural_items_do_not_make_a_template_publishable():
    errors = EquipmentCheckService._publication_errors(
        {"name": "Engine check"},
        [compartment(items=[item(check_type="header"), item(check_type="text")])],
    )

    assert errors == ['operational compartment "Cab" has no checkable items']


def test_legacy_reading_requires_a_minimum_level():
    errors = EquipmentCheckService._publication_errors(
        {"name": "Engine check"},
        [compartment(items=[item(check_type="reading", min_level=None)])],
    )

    assert errors == ['level item "Radio" needs a minimum level']


@pytest.mark.asyncio
async def test_published_template_cannot_be_edited_into_an_illegal_state():
    db = SimpleNamespace(commit=AsyncMock())
    service = EquipmentCheckService(db)
    template = SimpleNamespace(
        name="Engine check",
        is_active=True,
        apparatus_id=None,
        compartments=[compartment(items=[item()])],
    )
    service.get_template = AsyncMock(return_value=template)

    with pytest.raises(ValueError, match="template name is required"):
        await service.update_template("template-1", "org-1", {"name": ""})

    assert template.name == "Engine check"
    db.commit.assert_not_awaited()
